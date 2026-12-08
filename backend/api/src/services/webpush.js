import webpush from 'web-push';
import { query } from '../db.js';
import { isFcmInitialized, sendFcmNotification, sendFcmMulticast } from './fcm.js';

let initialized = false;

export function isWebPushInitialized() {
  return initialized;
}

export function initWebPush() {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;

  if (!pub || !priv || !subject) {
    console.warn('[PUSH] Brak pełnej konfiguracji VAPID (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT) – Web Push wyłączony.');
    return;
  }

  try {
    webpush.setVapidDetails(subject.trim(), pub.trim(), priv.trim());
    initialized = true;
    console.log('[PUSH] Web Push VAPID pomyślnie skonfigurowany.');
  } catch (err) {
    console.error('[PUSH] Błąd konfiguracji VAPID:', err.message);
  }
}

/**
 * Wysyła powiadomienie do pojedynczej subskrypcji
 * @param {{ endpoint: string, keys: { p256dh: string, auth: string } }} subscription
 * @param {{ title: string, body: string, url: string, tag?: string }} payload
 * @returns {Promise<boolean>}
 */
export async function sendPushNotification(subscription, payload) {
  if (subscription?.endpoint?.startsWith('fcm://')) {
    if (!isFcmInitialized()) return false;
    const token = subscription.endpoint.slice(6);
    const res = await sendFcmNotification(token, payload);
    if (res.stale) {
      await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [subscription.endpoint]).catch(() => {});
    }
    return res.ok;
  }

  if (!initialized) return false;
  try {
    const notification = JSON.stringify({
      title: payload.title || 'Rodzinny Planer 🔔',
      body: payload.body || '',
      icon: payload.icon || '/icon-192.png',
      badge: payload.badge || '/badge-72.png',
      tag: payload.tag || `rp_${Date.now()}`,
      data: { url: payload.url || '/' },
    });

    await webpush.sendNotification(subscription, notification, { TTL: 60 * 60 * 24 });
    return true;
  } catch (err) {
    if ((err?.statusCode === 410 || err?.statusCode === 404) && subscription?.endpoint) {
      await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [subscription.endpoint]).catch(() => {});
    }
    console.error('[PUSH] Błąd pojedynczego Web Push:', err?.statusCode || '', err.message);
    return false;
  }
}

/**
 * Wysyła Web Push do wszystkich urządzeń rodziny poza autorem akcji.
 * @param {string} familyId
 * @param {string|null} excludeUserId - ID użytkownika który wywołał akcję (nie dostaje powiadomienia)
 * @param {{ title: string, body: string, url: string, tag?: string }} payload
 */
export async function sendPushToFamily(familyId, excludeUserId, payload) {
  if (!initialized && !isFcmInitialized()) return 0;

  try {
    const { rows } = await query(
      `SELECT endpoint, p256dh, auth
       FROM push_subscriptions
       WHERE family_id = $1
         AND ($2::uuid IS NULL OR user_id != $2)`,
      [familyId, excludeUserId || null]
    );

    if (rows.length === 0) return 0;

    const webPushRows = rows.filter((sub) => !sub.endpoint.startsWith('fcm://'));
    const fcmRows = rows.filter((sub) => sub.endpoint.startsWith('fcm://'));

    let webSent = 0;
    let fcmSent = 0;
    const staleEndpoints = [];

    if (initialized && webPushRows.length > 0) {
      const notification = JSON.stringify({
        title: payload.title || 'Rodzinny Planer 🔔',
        body: payload.body || '',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        tag: payload.tag || `rp_${Date.now()}`,
        data: { url: payload.url || '/' },
      });

      const results = await Promise.allSettled(
        webPushRows.map((sub) =>
          webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            notification,
            { TTL: 60 * 60 * 24 } // 24h
          )
        )
      );

      webPushRows.forEach((sub, i) => {
        if (results[i].status === 'fulfilled') {
          webSent++;
        } else {
          const reason = results[i].reason;
          if (reason?.statusCode === 410 || reason?.statusCode === 404) {
            staleEndpoints.push(sub.endpoint);
          } else {
            console.error(
              `[PUSH] Błąd Web Push (${reason?.statusCode || 'unknown'}) dla ${sub.endpoint.slice(0, 50)}...:`,
              reason?.body || reason?.message || reason
            );
          }
        }
      });
    }

    if (isFcmInitialized() && fcmRows.length > 0) {
      const tokens = fcmRows.map((sub) => sub.endpoint.slice(6));
      const fcmResult = await sendFcmMulticast(tokens, payload);
      fcmSent = fcmResult.sent;
      fcmResult.staleTokens.forEach((t) => staleEndpoints.push(`fcm://${t}`));
    }

    if (staleEndpoints.length > 0) {
      await query(
        `DELETE FROM push_subscriptions WHERE endpoint = ANY($1)`,
        [staleEndpoints]
      );
      console.log(`[PUSH] Usunięto ${staleEndpoints.length} wygasłych subskrypcji.`);
    }

    const totalSent = webSent + fcmSent;
    console.log(`[PUSH] Wysłano powiadomienie do ${totalSent}/${rows.length} urządzeń rodziny ${familyId} (Web: ${webSent}, FCM: ${fcmSent}).`);
    return totalSent;
  } catch (err) {
    console.error('[PUSH] Błąd wysyłania powiadomień do rodziny:', err.message);
    return 0;
  }
}
