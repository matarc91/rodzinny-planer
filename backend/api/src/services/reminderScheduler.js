import { query } from '../db.js';
import { isWebPushInitialized, sendPushNotification } from './webpush.js';

const REMINDER_TIMEZONE = process.env.REMINDER_TIMEZONE || 'Europe/Warsaw';
const CHECK_INTERVAL_MS = 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;

let intervalId = null;
let initialTimeoutId = null;
let isRunning = false;
let lastCleanupAt = 0;

function parseYmd(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { y, m, d };
}

function formatUtcYmd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysStr(dateStr, n) {
  const { y, m, d } = parseYmd(dateStr);
  return formatUtcYmd(new Date(Date.UTC(y, m - 1, d + n)));
}

function weekdayIdx(dateStr) {
  const { y, m, d } = parseYmd(dateStr);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

function getMonday(dateStr) {
  return addDaysStr(dateStr, -weekdayIdx(dateStr));
}

function getZonedDateStr(ms, timeZone = REMINDER_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function zonedDateTimeToUtcMs(dateStr, timeStr = '09:00', timeZone = REMINDER_TIMEZONE) {
  const { y, m, d } = parseYmd(dateStr);
  const [hh, mm] = (timeStr || '09:00').split(':').map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(utcGuess));

  const map = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  const hour = map.hour === 24 ? 0 : map.hour;
  const tzAsUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  const offsetMs = tzAsUtc - utcGuess;
  return utcGuess - offsetMs;
}

function occursOnDate(event, dateStr) {
  if (!event?.date || dateStr < event.date) return false;
  if (Array.isArray(event.excludedDates) && event.excludedDates.includes(dateStr)) {
    return false;
  }

  const freq = event.recurrence?.freq || 'none';
  if (freq === 'none') {
    if (event.endDate && event.endDate >= event.date) {
      return dateStr >= event.date && dateStr <= event.endDate;
    }
    return dateStr === event.date;
  }
  if (freq === 'daily') return true;
  if (freq === 'weekly') return weekdayIdx(dateStr) === weekdayIdx(event.date);
  if (freq === 'biweekly' || freq === 'quadweekly') {
    const step = freq === 'biweekly' ? 14 : 28;
    const p1 = parseYmd(event.date);
    const p2 = parseYmd(dateStr);
    const diffDays = Math.round(
      (Date.UTC(p2.y, p2.m - 1, p2.d) - Date.UTC(p1.y, p1.m - 1, p1.d)) / (1000 * 60 * 60 * 24)
    );
    return diffDays >= 0 && diffDays % step === 0;
  }
  if (freq === 'monthly') {
    return parseYmd(dateStr).d === parseYmd(event.date).d;
  }
  return false;
}

function getPeriodKey(freq, dateStr) {
  if (freq === 'daily') return dateStr;
  if (freq === 'weekly') return getMonday(dateStr);
  if (freq === 'biweekly' || freq === 'quadweekly') {
    const step = freq === 'biweekly' ? 14 : 28;
    const prefix = freq === 'biweekly' ? 'biweek' : 'quadweek';
    const { y, m, d } = parseYmd(getMonday(dateStr));
    const idx = Math.floor(Date.UTC(y, m - 1, d) / (1000 * 60 * 60 * 24 * step));
    return `${prefix}_${idx}`;
  }
  if (freq === 'monthly') return dateStr.slice(0, 7);
  return 'once';
}

function isTaskDoneForPeriod(task, dateStr) {
  const freq = task.recurrence?.freq || 'none';
  return !!(task.completions && task.completions[getPeriodKey(freq, dateStr)]);
}

function formatLeadLabel(reminderHours, defaultLabel) {
  if (reminderHours === 1) return 'Za 1 godz.';
  if (reminderHours === 2) return 'Za 2 godz.';
  if (reminderHours === 24) return 'Jutro';
  return defaultLabel;
}

async function claimReminderKey(reminderKey) {
  const res = await query(
    `INSERT INTO sent_reminders (reminder_key)
     VALUES ($1)
     ON CONFLICT (reminder_key) DO NOTHING
     RETURNING reminder_key`,
    [reminderKey]
  );
  return res.rows.length > 0;
}

async function dispatchReminderToSubs(subs, payload) {
  await Promise.allSettled(
    subs.map((sub) =>
      sendPushNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload
      )
    )
  );
}

/**
 * Sprawdza nadchodzące przypomnienia dla wszystkich rodzin posiadających subskrypcje Web Push (PWA)
 * i wysyła powiadomienia nawet wtedy, gdy aplikacja PWA jest zamknięta lub w tle.
 */
export async function checkAllFamilyReminders() {
  if (!isWebPushInitialized() || isRunning) return;
  isRunning = true;

  try {
    const nowMs = Date.now();
    const today = getZonedDateStr(nowMs);
    const tomorrow = addDaysStr(today, 1);

    if (nowMs - lastCleanupAt > 6 * 60 * 60 * 1000) {
      lastCleanupAt = nowMs;
      await query(`DELETE FROM sent_reminders WHERE sent_at < NOW() - INTERVAL '7 days'`).catch(() => {});
    }

    const { rows: families } = await query(
      `SELECT fs.family_id, fs.data
       FROM family_state fs
       WHERE EXISTS (
         SELECT 1 FROM push_subscriptions ps
         WHERE ps.family_id = fs.family_id
           AND ps.endpoint NOT LIKE 'fcm://%'
       )`
    );

    if (families.length === 0) return;

    for (const fam of families) {
      const data = fam.data || {};
      const events = Array.isArray(data.events) ? data.events : [];
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      if (events.length === 0 && tasks.length === 0) continue;

      const { rows: subs } = await query(
        `SELECT DISTINCT ps.endpoint, ps.p256dh, ps.auth, p.person_id
         FROM push_subscriptions ps
         JOIN profiles p ON p.family_id = ps.family_id AND (p.user_id = ps.user_id OR p.id = ps.user_id)
         WHERE ps.family_id = $1
           AND ps.endpoint NOT LIKE 'fcm://%'
           AND p.person_id IS NOT NULL`,
        [fam.family_id]
      );

      if (subs.length === 0) continue;

      for (const ev of events) {
        const reminderHours = ev.reminder?.hours ?? ev.reminderHours;
        if (reminderHours === null || reminderHours === undefined) continue;
        if (!Array.isArray(ev.personIds) || ev.personIds.length === 0) continue;

        const targetSubs = subs.filter((s) => ev.personIds.includes(s.person_id));
        if (targetSubs.length === 0) continue;

        for (const dateStr of [today, tomorrow]) {
          if (!occursOnDate(ev, dateStr)) continue;

          const timeStr = ev.time || '09:00';
          const eventMs = zonedDateTimeToUtcMs(dateStr, timeStr);
          const reminderMs = eventMs - Number(reminderHours) * 60 * 60 * 1000;
          const diffMs = nowMs - reminderMs;

          if (diffMs >= 0 && diffMs < WINDOW_MS) {
            const tag = `event_${ev.id}_${dateStr}_${reminderHours}_${timeStr}`;
            const key = `fam_${fam.family_id}_${tag}`;
            const claimed = await claimReminderKey(key);
            if (!claimed) continue;

            const labelText = formatLeadLabel(Number(reminderHours), 'O czasie wydarzenia');
            const body =
              Number(reminderHours) === 0
                ? `Nadszedł czas wydarzenia: "${ev.title}"${ev.time ? ' (' + ev.time + ')' : ''} 🔔`
                : `Przypomnienie (${labelText}): "${ev.title}"${ev.time ? ' o ' + ev.time : ''} 🔔`;

            await dispatchReminderToSubs(targetSubs, {
              title: 'Nadchodzące wydarzenie 🔔',
              body,
              url: '/?tab=calendar',
              tag,
            });
          }
        }
      }

      for (const t of tasks) {
        const reminderHours = t.reminder?.hours ?? t.reminderHours;
        if (reminderHours === null || reminderHours === undefined) continue;
        if (!Array.isArray(t.personIds) || t.personIds.length === 0) continue;
        if (isTaskDoneForPeriod(t, today)) continue;

        const targetSubs = subs.filter((s) => t.personIds.includes(s.person_id));
        if (targetSubs.length === 0) continue;

        const dateStr = t.dueDate || today;
        const timeStr = t.time || '09:00';
        const taskMs = zonedDateTimeToUtcMs(dateStr, timeStr);
        const reminderMs = taskMs - Number(reminderHours) * 60 * 60 * 1000;
        const diffMs = nowMs - reminderMs;

        if (diffMs >= 0 && diffMs < WINDOW_MS) {
          const tag = `task_${t.id}_${dateStr}_${reminderHours}_${timeStr}`;
          const key = `fam_${fam.family_id}_${tag}`;
          const claimed = await claimReminderKey(key);
          if (!claimed) continue;

          const labelText = formatLeadLabel(Number(reminderHours), 'Termin zadania');
          const body =
            Number(reminderHours) === 0
              ? `Nadszedł czas na zadanie: "${t.title}"! 📝`
              : `Przypomnienie o zadaniu (${labelText}): "${t.title}" 📝`;

          await dispatchReminderToSubs(targetSubs, {
            title: 'Przypomnienie o zadaniu 📝',
            body,
            url: '/?tab=tasks',
            tag,
          });
        }
      }
    }
  } catch (err) {
    console.error('[REMINDER] Błąd sprawdzania przypomnień w tle:', err.message);
  } finally {
    isRunning = false;
  }
}

export function startReminderScheduler() {
  if (intervalId) return;
  console.log(`[REMINDER] Uruchomiono serwerowy harmonogram przypomnień PWA (strefa: ${REMINDER_TIMEZONE}).`);
  initialTimeoutId = setTimeout(() => {
    checkAllFamilyReminders();
  }, 10 * 1000);
  intervalId = setInterval(checkAllFamilyReminders, CHECK_INTERVAL_MS);
}

export function stopReminderScheduler() {
  if (initialTimeoutId) {
    clearTimeout(initialTimeoutId);
    initialTimeoutId = null;
  }
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
