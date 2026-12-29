import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { encryptToken, decryptToken } from './tokenCrypto.js';

export const TIMEZONE = process.env.REMINDER_TIMEZONE || 'Europe/Warsaw';
export const CALENDAR_SUMMARY = 'Rodzinny Planer';
export const ANDROID_DEEP_LINK = 'pl.rodzinnyplaner.app://oauth/google';

const JWT_SECRET = process.env.JWT_SECRET || 'planer-rodzinny-jwt-secret-cosmere-2026';
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

export class GoogleAuthRevokedError extends Error {
  constructor(message = 'Dostęp Google wygasł lub został cofnięty. Połącz konto ponownie.') {
    super(message);
    this.name = 'GoogleAuthRevokedError';
    this.code = 'GOOGLE_AUTH_REVOKED';
  }
}

class GoogleApiError extends Error {
  constructor(message, status, body = null) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.body = body;
  }
}

export function isGoogleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function getRedirectUri() {
  if (process.env.GOOGLE_REDIRECT_URI) {
    return process.env.GOOGLE_REDIRECT_URI.trim();
  }
  const apiUrl = (process.env.API_URL || '').trim().replace(/\/$/, '');
  return apiUrl ? `${apiUrl}/api/google-calendar/callback` : '';
}

export function createOAuthState({ userId, familyId, platform = 'web' }) {
  const safePlatform = platform === 'android' ? 'android' : 'web';
  return jwt.sign(
    { userId, familyId, platform: safePlatform, purpose: 'gcal_oauth' },
    JWT_SECRET,
    { expiresIn: '15m' }
  );
}

export function verifyOAuthState(stateToken) {
  const decoded = jwt.verify(stateToken, JWT_SECRET);
  if (decoded?.purpose !== 'gcal_oauth' || !decoded.userId || !decoded.familyId) {
    throw new Error('Nieprawidłowy parametr state OAuth.');
  }
  return {
    userId: decoded.userId,
    familyId: decoded.familyId,
    platform: decoded.platform === 'android' ? 'android' : 'web',
  };
}

export function buildAuthUrl({ userId, familyId, platform = 'web' }) {
  if (!isGoogleConfigured()) {
    throw new Error('Integracja z Google Calendar nie jest skonfigurowana na serwerze.');
  }
  const redirectUri = getRedirectUri();
  if (!redirectUri) {
    throw new Error('Brak konfiguracji GOOGLE_REDIRECT_URI / API_URL na serwerze.');
  }

  const state = createOAuthState({ userId, familyId, platform });
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });

  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeCodeForTokens(code) {
  const redirectUri = getRedirectUri();
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new GoogleApiError(
      data.error_description || data.error || 'Nie udało się wymienić kodu OAuth na tokeny.',
      res.status,
      data
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || null,
    expiryDate: data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : null,
  };
}

export async function fetchGoogleUserEmail(accessToken) {
  try {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.email || null;
  } catch {
    return null;
  }
}

async function markConnectionExpired(userId, message) {
  try {
    await query(
      `UPDATE google_calendar_connections
       SET status = 'expired', sync_enabled = false, last_error = $2, updated_at = NOW()
       WHERE user_id = $1`,
      [userId, message]
    );
  } catch (err) {
    console.warn('[GCal] Nie udało się oznaczyć połączenia jako wygasłe:', err.message);
  }
}

export async function getValidAccessToken(connection, forceRefresh = false) {
  const now = Date.now();
  const existingAccess = decryptToken(connection.access_token);
  const expiry = connection.expiry_date ? Number(connection.expiry_date) : 0;

  if (!forceRefresh && existingAccess && expiry > now + 60_000) {
    return existingAccess;
  }

  const refreshToken = decryptToken(connection.refresh_token);
  if (!refreshToken) {
    const msg = 'Dostęp Google wygasł lub został cofnięty. Połącz konto ponownie.';
    await markConnectionExpired(connection.user_id, msg);
    throw new GoogleAuthRevokedError(msg);
  }

  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    if (
      res.status === 400 ||
      res.status === 401 ||
      data.error === 'invalid_grant'
    ) {
      const msg = 'Dostęp Google wygasł lub został cofnięty. Połącz konto ponownie.';
      await markConnectionExpired(connection.user_id, msg);
      throw new GoogleAuthRevokedError(msg);
    }
    throw new GoogleApiError(
      data.error_description || data.error || 'Błąd odświeżania tokenu Google.',
      res.status,
      data
    );
  }

  const nextExpiry = data.expires_in ? Date.now() + Number(data.expires_in) * 1000 : null;
  const nextRefresh = data.refresh_token || refreshToken;

  connection.access_token = encryptToken(data.access_token);
  connection.refresh_token = encryptToken(nextRefresh);
  connection.expiry_date = nextExpiry;

  await query(
    `UPDATE google_calendar_connections
     SET access_token = $2, refresh_token = $3, expiry_date = $4, status = 'active', updated_at = NOW()
     WHERE user_id = $1`,
    [connection.user_id, connection.access_token, connection.refresh_token, nextExpiry]
  );

  return data.access_token;
}

async function googleCalendarFetch(connection, path, options = {}, retried = false) {
  const accessToken = await getValidAccessToken(connection, retried);
  const url = path.startsWith('http') ? path : `${GOOGLE_CALENDAR_API}${path}`;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(url, {
    ...options,
    headers,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });

  if (res.status === 401 && !retried) {
    return googleCalendarFetch(connection, path, options, true);
  }

  if (res.status === 204) {
    return null;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Błąd Google Calendar API (${res.status})`;
    throw new GoogleApiError(errMsg, res.status, data);
  }

  return data;
}

export async function ensureFamilyCalendar(connection) {
  if (connection.calendar_id) {
    try {
      const existing = await googleCalendarFetch(
        connection,
        `/calendars/${encodeURIComponent(connection.calendar_id)}`
      );
      if (existing?.id) {
        return existing.id;
      }
    } catch (err) {
      if (err.status !== 404 && err.status !== 410) {
        throw err;
      }
    }
  }

  const list = await googleCalendarFetch(
    connection,
    '/users/me/calendarList?minAccessRole=owner&maxResults=250'
  );
  const found = (list?.items || []).find(
    (cal) => cal?.summary === CALENDAR_SUMMARY && !cal.deleted
  );

  let calendarId = found?.id || null;
  if (!calendarId) {
    const created = await googleCalendarFetch(connection, '/calendars', {
      method: 'POST',
      body: {
        summary: CALENDAR_SUMMARY,
        description: 'Jednokierunkowa synchronizacja z aplikacji Rodzinny Planer',
        timeZone: TIMEZONE,
      },
    });
    calendarId = created?.id;
  }

  if (!calendarId) {
    throw new Error('Nie udało się utworzyć kalendarza Google "Rodzinny Planer".');
  }

  connection.calendar_id = calendarId;
  await query(
    `UPDATE google_calendar_connections
     SET calendar_id = $2, updated_at = NOW()
     WHERE user_id = $1`,
    [connection.user_id, calendarId]
  );

  return calendarId;
}

// ==========================================
// Helpery dat, strefy czasowej i mapowania
// ==========================================

function parseYmd(dateStr) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  return { y, m, d };
}

function formatUtcYmd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysYmd(dateStr, n) {
  const { y, m, d } = parseYmd(dateStr);
  return formatUtcYmd(new Date(Date.UTC(y, m - 1, d + n)));
}

function weekdayIdx(dateStr) {
  const { y, m, d } = parseYmd(dateStr);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function getMonday(dateStr) {
  return addDaysYmd(dateStr, -weekdayIdx(dateStr));
}

export function getZonedTodayYmd(timeZone = TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function getPeriodKey(freq, dateStr) {
  if (freq === 'daily') return dateStr;
  if (freq === 'weekly') return getMonday(dateStr);
  if (freq === 'biweekly') {
    const { y, m, d } = parseYmd(getMonday(dateStr));
    const biweekIdx = Math.floor(Date.UTC(y, m - 1, d) / (1000 * 60 * 60 * 24 * 14));
    return `biweek_${biweekIdx}`;
  }
  if (freq === 'quadweekly') {
    const { y, m, d } = parseYmd(getMonday(dateStr));
    const quadweekIdx = Math.floor(Date.UTC(y, m - 1, d) / (1000 * 60 * 60 * 24 * 28));
    return `quadweek_${quadweekIdx}`;
  }
  if (freq === 'monthly') return String(dateStr).slice(0, 7);
  return 'once';
}

function addOneHourToLocalDateTime(dateStr, timeStr) {
  const { y, m, d } = parseYmd(dateStr);
  const [hh, mm] = String(timeStr).split(':').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, (hh || 0) + 1, mm || 0, 0));
  const outDate = formatUtcYmd(dt);
  const outTime = `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;
  return { date: outDate, time: outTime };
}

function extractInlineText(nodes) {
  if (!Array.isArray(nodes)) return '';
  return nodes
    .map((node) => {
      if (!node) return '';
      if (node.type === 'text') return node.text || '';
      if (node.type === 'hardBreak') return '\n';
      if (Array.isArray(node.content)) return extractInlineText(node.content);
      return '';
    })
    .join('');
}

function extractTipTapBlocks(nodes, outLines) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node) continue;
    switch (node.type) {
      case 'paragraph':
      case 'heading': {
        outLines.push(extractInlineText(node.content));
        break;
      }
      case 'bulletList': {
        for (const li of node.content || []) {
          const text = extractInlineText(li.content).trim();
          if (text) outLines.push(`• ${text}`);
        }
        break;
      }
      case 'orderedList': {
        (node.content || []).forEach((li, idx) => {
          const text = extractInlineText(li.content).trim();
          if (text) outLines.push(`${idx + 1}. ${text}`);
        });
        break;
      }
      case 'taskList': {
        for (const ti of node.content || []) {
          const mark = ti.attrs?.checked ? '[x]' : '[ ]';
          const text = extractInlineText(ti.content).trim();
          if (text) outLines.push(`${mark} ${text}`);
        }
        break;
      }
      case 'blockquote': {
        const inner = [];
        extractTipTapBlocks(node.content, inner);
        for (const line of inner) {
          outLines.push(line ? `> ${line}` : '');
        }
        break;
      }
      case 'codeBlock': {
        outLines.push(extractInlineText(node.content));
        break;
      }
      case 'horizontalRule': {
        outLines.push('---');
        break;
      }
      default: {
        if (Array.isArray(node.content)) {
          extractTipTapBlocks(node.content, outLines);
        }
        break;
      }
    }
  }
}

export function extractPlainText(note, legacyItems = []) {
  const lines = [];

  if (typeof note === 'string') {
    if (note.trim()) lines.push(note.trim());
  } else if (note && typeof note === 'object') {
    if (note.type === 'doc' && Array.isArray(note.content)) {
      extractTipTapBlocks(note.content, lines);
    } else if (note.content?.type === 'doc' && Array.isArray(note.content.content)) {
      extractTipTapBlocks(note.content.content, lines);
    } else if (typeof note.text === 'string' && note.text.trim()) {
      lines.push(note.text.trim());
    }
  }

  if (Array.isArray(legacyItems) && legacyItems.length > 0) {
    for (const item of legacyItems) {
      const label = item?.text || item?.title;
      if (label) {
        lines.push(`${item.done ? '[x]' : '[ ]'} ${String(label).trim()}`);
      }
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatTitleForUser(baseTitle, itemPersonIds, userPersonId, peopleById) {
  const cleanTitle = String(baseTitle || '').trim();
  const ids = Array.isArray(itemPersonIds) ? itemPersonIds.filter(Boolean) : [];
  if (ids.length === 0) {
    return cleanTitle;
  }
  if (userPersonId && ids.includes(userPersonId)) {
    return cleanTitle;
  }
  const names = ids
    .map((id) => peopleById.get(id)?.name?.trim())
    .filter(Boolean);
  if (names.length === 0) {
    return cleanTitle;
  }
  return `${names.join(', ')}: ${cleanTitle}`;
}

export function buildRRule(freq) {
  switch (freq) {
    case 'daily':
      return 'RRULE:FREQ=DAILY';
    case 'weekly':
      return 'RRULE:FREQ=WEEKLY';
    case 'biweekly':
      return 'RRULE:FREQ=WEEKLY;INTERVAL=2';
    case 'quadweekly':
      return 'RRULE:FREQ=WEEKLY;INTERVAL=4';
    case 'monthly':
      return 'RRULE:FREQ=MONTHLY';
    default:
      return null;
  }
}

export function buildGoogleEventPayload(ev, userPersonId, peopleById) {
  if (!ev?.id || !ev?.date || !ev?.title || !String(ev.title).trim()) {
    return null;
  }

  const dateStr = String(ev.date).slice(0, 10);
  const endDateStr = ev.endDate ? String(ev.endDate).slice(0, 10) : null;
  const hasTime = typeof ev.time === 'string' && /^\d{2}:\d{2}$/.test(ev.time.trim());
  const timeStr = hasTime ? ev.time.trim() : null;

  const summary = formatTitleForUser(ev.title, ev.personIds, userPersonId, peopleById);
  const description = extractPlainText(ev.note, ev.items);

  let start;
  let end;
  if (hasTime) {
    start = { dateTime: `${dateStr}T${timeStr}:00`, timeZone: TIMEZONE };
    if (endDateStr && endDateStr > dateStr) {
      end = { dateTime: `${endDateStr}T${timeStr}:00`, timeZone: TIMEZONE };
    } else {
      const next = addOneHourToLocalDateTime(dateStr, timeStr);
      end = { dateTime: `${next.date}T${next.time}:00`, timeZone: TIMEZONE };
    }
  } else {
    const inclusiveEnd = endDateStr && endDateStr >= dateStr ? endDateStr : dateStr;
    start = { date: dateStr };
    end = { date: addDaysYmd(inclusiveEnd, 1) };
  }

  const payload = {
    summary,
    description,
    start,
    end,
    extendedProperties: {
      private: {
        rpSource: 'rodzinny-planer',
        rpType: 'event',
        rpId: String(ev.id),
      },
    },
  };

  const rrule = buildRRule(ev.recurrence?.freq);
  if (rrule) {
    const recurrence = [rrule];
    if (Array.isArray(ev.excludedDates) && ev.excludedDates.length > 0) {
      const uniqueDates = Array.from(
        new Set(
          ev.excludedDates
            .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d))
            .map((d) => d.slice(0, 10))
        )
      ).sort();
      for (const exDate of uniqueDates) {
        const compact = exDate.replace(/-/g, '');
        if (hasTime) {
          const compactTime = timeStr.replace(':', '');
          recurrence.push(`EXDATE;TZID=${TIMEZONE}:${compact}T${compactTime}00`);
        } else {
          recurrence.push(`EXDATE;VALUE=DATE:${compact}`);
        }
      }
    }
    payload.recurrence = recurrence;
  }

  return payload;
}

export function shouldSyncTaskForUser(task, userPersonId) {
  if (!task || !userPersonId) return false;
  return Array.isArray(task.personIds) && task.personIds.includes(userPersonId);
}

export function buildGoogleTaskPayload(task, userPersonId, peopleById, todayYmd = getZonedTodayYmd()) {
  if (!task?.id || !task?.dueDate || !task?.title || !String(task.title).trim()) {
    return null;
  }

  const dateStr = String(task.dueDate).slice(0, 10);
  const freq = task.recurrence?.freq || 'none';
  const periodKey = getPeriodKey(freq, todayYmd);
  const isDone =
    freq === 'none'
      ? Boolean(task.completions?.once)
      : Boolean(task.completions && task.completions[periodKey]);

  const prefix = isDone ? '☑ ' : '☐ ';
  const summary = `${prefix}${formatTitleForUser(task.title, task.personIds, userPersonId, peopleById)}`;

  const baseDesc = extractPlainText(task.note, task.items);
  const hasTime = typeof task.time === 'string' && /^\d{2}:\d{2}$/.test(task.time.trim());
  const descParts = [];
  if (hasTime) descParts.push(`Godzina: ${task.time.trim()}`);
  if (baseDesc) descParts.push(baseDesc);

  const payload = {
    summary,
    description: descParts.join('\n\n'),
    start: { date: dateStr },
    end: { date: addDaysYmd(dateStr, 1) },
    extendedProperties: {
      private: {
        rpSource: 'rodzinny-planer',
        rpType: 'task',
        rpId: String(task.id),
      },
    },
  };

  const rrule = buildRRule(freq);
  if (rrule) {
    payload.recurrence = [rrule];
  }

  return payload;
}

export function computePayloadHash(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

// ==========================================
// Synchronizacja diff + kolejka / debounce
// ==========================================

const activeUserSyncs = new Set();
const pendingUserReruns = new Map();
const familySyncTimers = new Map();

export async function syncUserGoogleCalendar(userId, familyDataOverride = null) {
  if (!isGoogleConfigured()) {
    return { skipped: true, reason: 'not_configured' };
  }

  if (activeUserSyncs.has(userId)) {
    pendingUserReruns.set(userId, familyDataOverride);
    return { skipped: true, reason: 'queued' };
  }

  activeUserSyncs.add(userId);
  try {
    const connRes = await query(
      `SELECT * FROM google_calendar_connections WHERE user_id = $1`,
      [userId]
    );
    const connection = connRes.rows[0];
    if (!connection || !connection.sync_enabled || connection.status !== 'active') {
      return { skipped: true, reason: 'disabled_or_missing' };
    }

    const profRes = await query(
      `SELECT person_id FROM profiles WHERE (user_id = $1 OR id = $1) AND family_id = $2 LIMIT 1`,
      [userId, connection.family_id]
    );
    const userPersonId = profRes.rows[0]?.person_id || null;

    let familyData = familyDataOverride;
    if (!familyData) {
      const stateRes = await query(
        `SELECT data FROM family_state WHERE family_id = $1`,
        [connection.family_id]
      );
      familyData = stateRes.rows[0]?.data || {};
    }

    const calendarId = await ensureFamilyCalendar(connection);
    const encodedCalId = encodeURIComponent(calendarId);

    const peopleById = new Map(
      (Array.isArray(familyData?.people) ? familyData.people : []).map((p) => [p.id, p])
    );
    const todayYmd = getZonedTodayYmd();

    const desiredItems = new Map();
    for (const ev of Array.isArray(familyData?.events) ? familyData.events : []) {
      const payload = buildGoogleEventPayload(ev, userPersonId, peopleById);
      if (!payload) continue;
      const mapKey = `event:${ev.id}`;
      desiredItems.set(mapKey, {
        itemType: 'event',
        localId: String(ev.id),
        payload,
        hash: computePayloadHash(payload),
      });
    }

    for (const task of Array.isArray(familyData?.tasks) ? familyData.tasks : []) {
      if (!shouldSyncTaskForUser(task, userPersonId)) continue;
      const payload = buildGoogleTaskPayload(task, userPersonId, peopleById, todayYmd);
      if (!payload) continue;
      const mapKey = `task:${task.id}`;
      desiredItems.set(mapKey, {
        itemType: 'task',
        localId: String(task.id),
        payload,
        hash: computePayloadHash(payload),
      });
    }

    const mapRes = await query(
      `SELECT local_id, item_type, google_event_id, payload_hash
       FROM google_sync_map
       WHERE user_id = $1`,
      [userId]
    );
    const existingMap = new Map(
      mapRes.rows.map((row) => [`${row.item_type}:${row.local_id}`, row])
    );

    const stats = { created: 0, updated: 0, deleted: 0, unchanged: 0 };

    // Tworzenie i aktualizacja zmienionych wpisów
    for (const [mapKey, item] of desiredItems.entries()) {
      const prev = existingMap.get(mapKey);
      if (prev && prev.payload_hash === item.hash) {
        stats.unchanged++;
        continue;
      }

      if (!prev) {
        const created = await googleCalendarFetch(
          connection,
          `/calendars/${encodedCalId}/events`,
          { method: 'POST', body: item.payload }
        );
        if (created?.id) {
          await query(
            `INSERT INTO google_sync_map (user_id, local_id, item_type, google_event_id, payload_hash, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (user_id, item_type, local_id) DO UPDATE
             SET google_event_id = EXCLUDED.google_event_id,
                 payload_hash = EXCLUDED.payload_hash,
                 updated_at = NOW()`,
            [userId, item.localId, item.itemType, created.id, item.hash]
          );
          stats.created++;
        }
      } else {
        try {
          await googleCalendarFetch(
            connection,
            `/calendars/${encodedCalId}/events/${encodeURIComponent(prev.google_event_id)}`,
            { method: 'PATCH', body: item.payload }
          );
          await query(
            `UPDATE google_sync_map
             SET payload_hash = $4, updated_at = NOW()
             WHERE user_id = $1 AND item_type = $2 AND local_id = $3`,
            [userId, item.itemType, item.localId, item.hash]
          );
          stats.updated++;
        } catch (patchErr) {
          if (patchErr.status === 404 || patchErr.status === 410) {
            const recreated = await googleCalendarFetch(
              connection,
              `/calendars/${encodedCalId}/events`,
              { method: 'POST', body: item.payload }
            );
            if (recreated?.id) {
              await query(
                `UPDATE google_sync_map
                 SET google_event_id = $4, payload_hash = $5, updated_at = NOW()
                 WHERE user_id = $1 AND item_type = $2 AND local_id = $3`,
                [userId, item.itemType, item.localId, recreated.id, item.hash]
              );
              stats.created++;
            }
          } else {
            throw patchErr;
          }
        }
      }
    }

    // Usuwanie wpisów, których nie ma już w family_state
    for (const [mapKey, prev] of existingMap.entries()) {
      if (desiredItems.has(mapKey)) continue;
      try {
        await googleCalendarFetch(
          connection,
          `/calendars/${encodedCalId}/events/${encodeURIComponent(prev.google_event_id)}`,
          { method: 'DELETE' }
        );
      } catch (delErr) {
        if (delErr.status !== 404 && delErr.status !== 410) {
          throw delErr;
        }
      }
      await query(
        `DELETE FROM google_sync_map WHERE user_id = $1 AND item_type = $2 AND local_id = $3`,
        [userId, prev.item_type, prev.local_id]
      );
      stats.deleted++;
    }

    const syncedRes = await query(
      `UPDATE google_calendar_connections
       SET status = 'active', last_synced_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE user_id = $1
       RETURNING last_synced_at`,
      [userId]
    );

    return {
      success: true,
      stats,
      lastSyncedAt: syncedRes.rows[0]?.last_synced_at || new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof GoogleAuthRevokedError) {
      console.warn(`[GCal] Token wygasł/cofnięty dla użytkownika ${userId}`);
      return { success: false, revoked: true, error: err.message };
    }
    console.error(`[GCal] Błąd synchronizacji dla użytkownika ${userId}:`, err.message);
    await query(
      `UPDATE google_calendar_connections
       SET last_error = $2, updated_at = NOW()
       WHERE user_id = $1`,
      [userId, err.message]
    ).catch(() => {});
    return { success: false, error: err.message };
  } finally {
    activeUserSyncs.delete(userId);
    if (pendingUserReruns.has(userId)) {
      const nextData = pendingUserReruns.get(userId);
      pendingUserReruns.delete(userId);
      syncUserGoogleCalendar(userId, nextData).catch((err) => {
        console.warn('[GCal] Błąd powtórnej synchronizacji:', err.message);
      });
    }
  }
}

export function scheduleGoogleSyncForFamily(familyId, familyData = null, delayMs = 2500) {
  if (!isGoogleConfigured() || !familyId) return;

  const existingTimer = familySyncTimers.get(familyId);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(async () => {
    familySyncTimers.delete(familyId);
    try {
      const usersRes = await query(
        `SELECT user_id FROM google_calendar_connections
         WHERE family_id = $1 AND sync_enabled = true AND status = 'active'`,
        [familyId]
      );
      if (usersRes.rows.length === 0) return;

      await Promise.allSettled(
        usersRes.rows.map((row) => syncUserGoogleCalendar(row.user_id, familyData))
      );
    } catch (err) {
      console.warn(`[GCal] Błąd harmonogramu sync dla rodziny ${familyId}:`, err.message);
    }
  }, delayMs);

  familySyncTimers.set(familyId, timer);
}

export async function disconnectUserGoogleCalendar(userId) {
  const connRes = await query(
    `SELECT access_token, refresh_token FROM google_calendar_connections WHERE user_id = $1`,
    [userId]
  );
  const row = connRes.rows[0];
  if (row) {
    const tokenToRevoke = decryptToken(row.refresh_token) || decryptToken(row.access_token);
    if (tokenToRevoke) {
      fetch(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokenToRevoke }),
      }).catch(() => {});
    }
  }

  await query(`DELETE FROM google_sync_map WHERE user_id = $1`, [userId]);
  await query(`DELETE FROM google_calendar_connections WHERE user_id = $1`, [userId]);
}
