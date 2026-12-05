import fs from 'fs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

let fcmInitialized = false;

function loadServiceAccount() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson && rawJson.trim()) {
    const trimmed = rawJson.trim();
    const decoded = trimmed.startsWith('{')
      ? trimmed
      : Buffer.from(trimmed, 'base64').toString('utf8');
    return JSON.parse(decoded);
  }

  const filePath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (filePath && fs.existsSync(filePath)) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }

  return null;
}

export function initFcm() {
  if (fcmInitialized) return true;

  try {
    const serviceAccount = loadServiceAccount();
    if (!serviceAccount) {
      console.warn('[FCM] Brak konfiguracji Firebase (FIREBASE_SERVICE_ACCOUNT_JSON / FIREBASE_SERVICE_ACCOUNT_PATH) – FCM dla Androida wyłączony.');
      return false;
    }

    if (getApps().length === 0) {
      initializeApp({
        credential: cert(serviceAccount),
      });
    }
    fcmInitialized = true;
    console.log(`[FCM] Firebase Admin SDK skonfigurowany dla projektu: ${serviceAccount.project_id}`);
    return true;
  } catch (err) {
    console.error('[FCM] Błąd inicjalizacji Firebase Admin SDK:', err.message);
    return false;
  }
}

export function isFcmInitialized() {
  return fcmInitialized;
}

function buildFcmMessagePayload(payload = {}) {
  const url = payload.url || '/';
  let tab = payload.tab || 'today';
  try {
    const match = /[?&]tab=([^&]+)/.exec(url);
    if (match?.[1]) tab = match[1];
  } catch {
    // ignore
  }

  return {
    notification: {
      title: payload.title || 'Rodzinny Planer 🔔',
      body: payload.body || '',
    },
    data: {
      title: String(payload.title || 'Rodzinny Planer 🔔'),
      body: String(payload.body || ''),
      url: String(url),
      tab: String(tab),
    },
    android: {
      priority: 'high',
      notification: {
        channelId: 'rodzinny_planer_default',
        sound: 'default',
      },
    },
  };
}

/**
 * Wysyła powiadomienie FCM do pojedynczego tokenu urządzenia Android.
 * @returns {Promise<{ ok: boolean, stale: boolean }>}
 */
export async function sendFcmNotification(token, payload) {
  if (!fcmInitialized || !token) return { ok: false, stale: false };

  try {
    await getMessaging().send({
      token,
      ...buildFcmMessagePayload(payload),
    });
    return { ok: true, stale: false };
  } catch (err) {
    const code = err?.code || '';
    const stale =
      code === 'messaging/registration-token-not-registered' ||
      code === 'messaging/invalid-registration-token';
    console.error('[FCM] Błąd pojedynczego FCM:', code || err.message);
    return { ok: false, stale };
  }
}

/**
 * Wysyła powiadomienie FCM do wielu tokenów Androida naraz.
 * @param {string[]} tokens
 * @param {object} payload
 * @returns {Promise<{ sent: number, staleTokens: string[] }>}
 */
export async function sendFcmMulticast(tokens, payload) {
  if (!fcmInitialized || !Array.isArray(tokens) || tokens.length === 0) {
    return { sent: 0, staleTokens: [] };
  }

  try {
    const response = await getMessaging().sendEachForMulticast({
      tokens,
      ...buildFcmMessagePayload(payload),
    });

    const staleTokens = [];
    response.responses.forEach((res, idx) => {
      if (!res.success) {
        const code = res.error?.code || '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          staleTokens.push(tokens[idx]);
        }
      }
    });

    return { sent: response.successCount, staleTokens };
  } catch (err) {
    console.error('[FCM] Błąd wysyłki multicast FCM:', err.message);
    return { sent: 0, staleTokens: [] };
  }
}
