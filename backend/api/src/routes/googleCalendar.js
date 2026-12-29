import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { encryptToken } from '../services/tokenCrypto.js';
import {
  ANDROID_DEEP_LINK,
  CALENDAR_SUMMARY,
  isGoogleConfigured,
  buildAuthUrl,
  verifyOAuthState,
  exchangeCodeForTokens,
  fetchGoogleUserEmail,
  ensureFamilyCalendar,
  syncUserGoogleCalendar,
  disconnectUserGoogleCalendar,
} from '../services/googleCalendar.js';

const router = express.Router();

function renderAndroidRedirectHtml(deepLink, status, message) {
  const isOk = status === 'connected';
  const accent = isOk ? '#4E9A58' : '#E57373';
  const safeHref = deepLink.replace(/"/g, '&quot;');
  const safeMessage = String(message || '').replace(/[<>&"]/g, '');

  return `<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Rodzinny Planer — Kalendarz Google</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #121214;
      color: #F3F3F5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 24px;
      text-align: center;
    }
    .card {
      background: #1E1E22;
      border: 1px solid #33333C;
      border-radius: 20px;
      padding: 28px 24px;
      max-width: 360px;
      width: 100%;
    }
    h1 { font-size: 20px; margin: 0 0 10px; color: ${accent}; }
    p { font-size: 14px; line-height: 1.5; color: #A0A0AB; margin: 0 0 22px; }
    a.btn {
      display: inline-block;
      background: #E2B053;
      color: #121214;
      font-weight: 700;
      text-decoration: none;
      padding: 12px 22px;
      border-radius: 12px;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>${isOk ? 'Połączono z Kalendarzem Google' : 'Nie udało się połączyć'}</h1>
    <p>${safeMessage}</p>
    <a class="btn" href="${safeHref}">Wróć do Rodzinnego Planera</a>
  </div>
  <script>
    setTimeout(function () {
      window.location.replace(${JSON.stringify(deepLink)});
    }, 150);
  </script>
</body>
</html>`;
}

function redirectAfterOAuth(res, platform, status, reason = null) {
  if (platform === 'android') {
    const params = new URLSearchParams({ status });
    if (reason) params.set('reason', reason);
    const deepLink = `${ANDROID_DEEP_LINK}?${params.toString()}`;
    const msg =
      status === 'connected'
        ? 'Autoryzacja zakończona pomyślnie. Za chwilę wrócisz do aplikacji.'
        : `Wystąpił problem: ${reason || 'błąd autoryzacji'}. Możesz wrócić do aplikacji i spróbować ponownie.`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(renderAndroidRedirectHtml(deepLink, status, msg));
  }

  const appUrl = (process.env.APP_URL || '').trim().replace(/\/$/, '') || 'http://localhost:3000';
  const params = new URLSearchParams({ tab: 'settings', gcal: status });
  if (reason) params.set('reason', reason);
  return res.redirect(`${appUrl}/?${params.toString()}`);
}

// GET /api/google-calendar/status
router.get('/status', requireAuth, async (req, res) => {
  try {
    const configured = isGoogleConfigured();
    const connRes = await query(
      `SELECT google_email, calendar_id, sync_enabled, status, last_synced_at, last_error
       FROM google_calendar_connections
       WHERE user_id = $1`,
      [req.userId]
    );

    const row = connRes.rows[0];
    if (!row) {
      return res.json({
        configured,
        connected: false,
        syncEnabled: false,
        status: 'disconnected',
        googleEmail: null,
        calendarName: CALENDAR_SUMMARY,
        calendarId: null,
        lastSyncedAt: null,
        lastError: null,
      });
    }

    res.json({
      configured,
      connected: true,
      syncEnabled: Boolean(row.sync_enabled),
      status: row.status || 'active',
      googleEmail: row.google_email || null,
      calendarName: CALENDAR_SUMMARY,
      calendarId: row.calendar_id || null,
      lastSyncedAt: row.last_synced_at || null,
      lastError: row.last_error || null,
    });
  } catch (err) {
    console.error('[GCal] Status error:', err);
    res.status(500).json({ error: 'Błąd pobierania statusu Kalendarza Google.' });
  }
});

// GET /api/google-calendar/auth-url?platform=android|web
router.get('/auth-url', requireAuth, async (req, res) => {
  try {
    if (!isGoogleConfigured()) {
      return res.status(503).json({
        error: 'Integracja z Kalendarzem Google nie jest jeszcze skonfigurowana na serwerze (brak GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
      });
    }

    const profRes = await query(
      `SELECT family_id FROM profiles WHERE (user_id = $1 OR id = $1) AND family_id IS NOT NULL LIMIT 1`,
      [req.userId]
    );
    const familyId = profRes.rows[0]?.family_id;
    if (!familyId) {
      return res.status(400).json({ error: 'Najpierw dołącz do rodziny, aby połączyć Kalendarz Google.' });
    }

    const platform = req.query.platform === 'android' ? 'android' : 'web';
    const url = buildAuthUrl({ userId: req.userId, familyId, platform });
    res.json({ url });
  } catch (err) {
    console.error('[GCal] Auth URL error:', err);
    res.status(500).json({ error: err.message || 'Błąd generowania linku autoryzacji Google.' });
  }
});

// GET /api/google-calendar/callback
router.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  let oauthState = { platform: 'web' };
  if (state) {
    try {
      oauthState = verifyOAuthState(String(state));
    } catch {
      return redirectAfterOAuth(res, 'web', 'error', 'invalid_state');
    }
  } else {
    return redirectAfterOAuth(res, 'web', 'error', 'missing_state');
  }

  if (error || !code) {
    return redirectAfterOAuth(res, oauthState.platform, 'error', String(error || 'missing_code'));
  }

  try {
    const tokens = await exchangeCodeForTokens(String(code));
    const googleEmail = await fetchGoogleUserEmail(tokens.accessToken);
    const encAccess = encryptToken(tokens.accessToken);
    const encRefresh = tokens.refreshToken ? encryptToken(tokens.refreshToken) : null;

    await query(
      `INSERT INTO google_calendar_connections (
         user_id, family_id, google_email, access_token, refresh_token, expiry_date,
         sync_enabled, status, last_error, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, true, 'active', NULL, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         family_id = EXCLUDED.family_id,
         google_email = COALESCE(EXCLUDED.google_email, google_calendar_connections.google_email),
         access_token = EXCLUDED.access_token,
         refresh_token = COALESCE(EXCLUDED.refresh_token, google_calendar_connections.refresh_token),
         expiry_date = EXCLUDED.expiry_date,
         sync_enabled = true,
         status = 'active',
         last_error = NULL,
         updated_at = NOW()`,
      [
        oauthState.userId,
        oauthState.familyId,
        googleEmail,
        encAccess,
        encRefresh,
        tokens.expiryDate,
      ]
    );

    const connRes = await query(
      `SELECT * FROM google_calendar_connections WHERE user_id = $1`,
      [oauthState.userId]
    );
    const connection = connRes.rows[0];
    if (connection) {
      await ensureFamilyCalendar(connection).catch((calErr) => {
        console.warn('[GCal] Nie udało się od razu utworzyć kalendarza:', calErr.message);
      });
    }

    // Uruchom pierwszą synchronizację asynchronicznie w tle
    setTimeout(() => {
      syncUserGoogleCalendar(oauthState.userId).catch((syncErr) => {
        console.warn('[GCal] Błąd pierwszej synchronizacji:', syncErr.message);
      });
    }, 500);

    return redirectAfterOAuth(res, oauthState.platform, 'connected');
  } catch (err) {
    console.error('[GCal] Callback error:', err);
    return redirectAfterOAuth(res, oauthState.platform, 'error', 'token_exchange_failed');
  }
});

// POST /api/google-calendar/toggle
router.post('/toggle', requireAuth, async (req, res) => {
  const { enabled } = req.body || {};
  try {
    const result = await query(
      `UPDATE google_calendar_connections
       SET sync_enabled = $2, updated_at = NOW()
       WHERE user_id = $1
       RETURNING sync_enabled, status`,
      [req.userId, Boolean(enabled)]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Brak połączenia z Kalendarzem Google.' });
    }
    if (enabled && result.rows[0].status === 'active') {
      setTimeout(() => {
        syncUserGoogleCalendar(req.userId).catch(() => {});
      }, 300);
    }
    res.json({ success: true, syncEnabled: Boolean(result.rows[0].sync_enabled) });
  } catch (err) {
    console.error('[GCal] Toggle error:', err);
    res.status(500).json({ error: 'Błąd zmiany ustawienia synchronizacji.' });
  }
});

// POST /api/google-calendar/sync
router.post('/sync', requireAuth, async (req, res) => {
  try {
    const result = await syncUserGoogleCalendar(req.userId);
    if (result?.skipped && result.reason === 'not_configured') {
      return res.status(503).json({ error: 'Integracja z Google Calendar nie jest skonfigurowana na serwerze.' });
    }
    if (result?.skipped && result.reason === 'disabled_or_missing') {
      return res.status(400).json({ error: 'Połączenie z Kalendarzem Google nie jest aktywne.' });
    }
    if (result?.skipped && result.reason === 'queued') {
      return res.json({ success: true, queued: true });
    }
    if (result?.revoked) {
      return res.status(401).json({ error: result.error, revoked: true });
    }
    if (!result?.success) {
      return res.status(500).json({ error: result?.error || 'Synchronizacja nie powiodła się.' });
    }
    res.json(result);
  } catch (err) {
    console.error('[GCal] Manual sync error:', err);
    res.status(500).json({ error: 'Błąd podczas synchronizacji z Kalendarzem Google.' });
  }
});

// POST /api/google-calendar/disconnect
router.post('/disconnect', requireAuth, async (req, res) => {
  try {
    await disconnectUserGoogleCalendar(req.userId);
    res.json({ success: true });
  } catch (err) {
    console.error('[GCal] Disconnect error:', err);
    res.status(500).json({ error: 'Błąd rozłączania Kalendarza Google.' });
  }
});

export default router;
