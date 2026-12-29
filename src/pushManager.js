import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { addLog } from './logger.js';
import { apiClient } from './api.js';

const NATIVE_NOTIF_ENABLED_KEY = 'rp_native_notifications_enabled';
const NATIVE_SCHEDULED_IDS_KEY = 'rp_native_scheduled_ids';
const SENT_REMINDERS_KEY = 'rp_sent_reminders';
const ANDROID_CHANNEL_ID = 'rodzinny_planer_default';
let channelInitialized = false;
let fcmInitialized = false;

export function markReminderHandledLocally(reminderKey) {
  if (!reminderKey || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(SENT_REMINDERS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const set = new Set(Array.isArray(list) ? list : []);
    if (!set.has(reminderKey)) {
      set.add(reminderKey);
      const next = Array.from(set).slice(-300);
      localStorage.setItem(SENT_REMINDERS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignorujemy błędy localStorage
  }
  window.dispatchEvent(new CustomEvent('rp-reminder-handled', { detail: { key: reminderKey } }));
}

function extractTabFromData(data = {}) {
  if (data?.tab && typeof data.tab === 'string') return data.tab;
  if (data?.url && typeof data.url === 'string') {
    try {
      const parsed = new URL(data.url, 'https://localhost');
      const tab = parsed.searchParams.get('tab');
      if (tab) return tab;
    } catch {
      // Ignorujemy nieprawidłowy URL
    }
  }
  return null;
}

export function isNativeApp() {
  try {
    return Boolean(Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

async function ensureAndroidNotificationChannel() {
  if (!isNativeApp() || channelInitialized) return;
  try {
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'Rodzinny Planer',
      description: 'Przypomnienia o wydarzeniach, zadaniach i zmianach w rodzinie',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
    channelInitialized = true;
  } catch (err) {
    addLog('warn', `Nie udało się utworzyć kanału powiadomień Android: ${err?.message || err}`);
  }
}

function mapCapacitorPerm(display) {
  if (display === 'granted') return 'granted';
  if (display === 'denied') return 'denied';
  return 'default';
}

function nextNotificationId() {
  return Math.floor(Date.now() % 2147483000) + Math.floor(Math.random() * 100);
}

// Domyślny publiczny klucz VAPID (fallback jeśli serwer nie jest dostępny)
export const DEFAULT_VAPID_PUBLIC_KEY = 
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_VAPID_PUBLIC_KEY) ||
  'BO8-dI3zfjiVL76KjpiwgQYNLvDKGqrPyrWUV4RotrVqMPZsHBaegbv-9vxlKHalZmPTYTl2yd17kxPJdauIjI8';

/**
 * Pobiera publiczny klucz VAPID z serwera cosmere (lub zwraca domyślny)
 */
export async function getVapidPublicKey() {
  try {
    const key = await apiClient.push.getVapidPublicKey();
    if (key) return key;
  } catch (err) {
    addLog('warn', `Nie udało się pobrać VAPID z API, użyto fallback: ${err.message}`);
  }
  return DEFAULT_VAPID_PUBLIC_KEY;
}

/**
 * Konwertuje klucz publiczny base64url do Uint8Array dla PushManager.subscribe
 */
export function urlBase64ToUint8Array(base64String) {
  try {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding)
      .replace(/-/g, '+')
      .replace(/_/g, '/');

    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  } catch (e) {
    addLog('error', `Błąd parsowania klucza VAPID: ${e.message}`);
    return new Uint8Array(65);
  }
}

/**
 * Zwraca aktualny stan uprawnień do powiadomień w przeglądarce i systemie operacyjnym
 */
export async function getNotificationPermission() {
  if (typeof window === 'undefined') return 'unsupported';

  if (isNativeApp()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      return mapCapacitorPerm(status?.display);
    } catch (err) {
      addLog('warn', `Błąd sprawdzania uprawnień Android: ${err?.message || err}`);
      return 'unsupported';
    }
  }

  if (typeof Notification !== 'undefined' && 'permission' in Notification) {
    if (Notification.permission === 'granted' || Notification.permission === 'denied') {
      return Notification.permission;
    }
  }

  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'notifications' });
      if (status.state === 'granted') return 'granted';
      if (status.state === 'denied') return 'denied';
      if (status.state === 'prompt') return 'default';
    } catch {}
  }

  if (typeof Notification !== 'undefined' && 'permission' in Notification) {
    return Notification.permission;
  }

  return 'unsupported';
}

/**
 * Bezpiecznie prosi o uprawnienia systemowe do powiadomień
 */
export async function requestNotificationPermission() {
  if (typeof window === 'undefined') {
    return 'unsupported';
  }

  if (isNativeApp()) {
    try {
      addLog('info', 'Wywołanie systemowego okna uprawnień powiadomień Android...');
      const status = await LocalNotifications.requestPermissions();
      const mapped = mapCapacitorPerm(status?.display);
      addLog('info', `Wynik uprawnień Android: ${mapped}`);
      return mapped;
    } catch (err) {
      addLog('error', `Błąd żądania uprawnień Android: ${err?.message || err}`);
      return 'denied';
    }
  }

  if (!('Notification' in window)) {
    return 'unsupported';
  }

  try {
    if (Notification.permission === 'granted') {
      return 'granted';
    }

    addLog('info', 'Wywołanie systemowego okna zapytania o uprawnienia powiadomień...');

    let resolvedPerm = null;
    const requestPromise = Notification.requestPermission((callbackResult) => {
      resolvedPerm = callbackResult;
    });

    if (requestPromise && typeof requestPromise.then === 'function') {
      const awaited = await requestPromise;
      const finalPerm = awaited || resolvedPerm || Notification.permission;
      addLog('info', `Użytkownik odpowiedział na prośbę o powiadomienia: ${finalPerm}`);
      return finalPerm;
    }

    const fallbackPerm = resolvedPerm || Notification.permission;
    addLog('info', `Odpowiedź na zapytanie o powiadomienia (callback): ${fallbackPerm}`);
    return fallbackPerm;
  } catch (err) {
    addLog('warn', `Błąd Notification.requestPermission: ${err?.message || err}`);
    return Notification.permission || 'default';
  }
}

/**
 * Rejestruje lub zwraca aktywną rejestrację Service Workera
 */
export async function getOrRegisterServiceWorker() {
  if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
    throw new Error('Natywna aplikacja Android nie używa Web Service Workera.');
  }
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Twoja przeglądarka nie obsługuje Service Workerów.');
  }

  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      addLog('info', 'Rejestrowanie Service Workera /sw.js...');
      reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      addLog('success', 'Service Worker zarejestrowany pomyślnie!', { scope: reg.scope });
    }

    if (navigator.serviceWorker.ready) {
      const readyReg = await navigator.serviceWorker.ready;
      return readyReg || reg;
    }
    return reg;
  } catch (err) {
    addLog('warn', `Błąd rejestracji Service Workera (/sw.js): ${err.message}`);
    throw err;
  }
}

/**
 * Sprawdza, czy to urządzenie ma już aktywną subskrypcję Push w przeglądarce
 */
export async function checkPushSubscription() {
  try {
    if (isNativeApp()) {
      const perm = await getNotificationPermission();
      const manuallyDisabled =
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(NATIVE_NOTIF_ENABLED_KEY) === 'false';
      return {
        supported: true,
        mode: 'native',
        subscribed: perm === 'granted' && !manuallyDisabled,
        subscription: null,
      };
    }

    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return { supported: false, mode: 'web', subscribed: false, subscription: null };
    }
    const reg = await getOrRegisterServiceWorker().catch(() => null);
    if (!reg || !reg.pushManager) {
      return { supported: false, mode: 'web', subscribed: false, subscription: null };
    }

    const sub = await reg.pushManager.getSubscription();
    return {
      supported: true,
      mode: 'web',
      subscribed: !!sub,
      subscription: sub,
    };
  } catch (e) {
    addLog('warn', `Błąd sprawdzania subskrypcji push: ${e.message}`);
    return { supported: false, mode: isNativeApp() ? 'native' : 'web', subscribed: false, subscription: null };
  }
}

/**
 * Zapisuje subskrypcję w przeglądarce i wysyła token do backendu na cosmere
 */
export async function subscribeToPushNotifications(supabaseOrApi, user, familyId) {
  if (isNativeApp()) {
    addLog('info', 'Aktywacja natywnych powiadomień Android...');
    let permission = await getNotificationPermission();
    if (permission !== 'granted') {
      permission = await requestNotificationPermission();
    }
    if (permission !== 'granted') {
      throw new Error(
        permission === 'denied'
          ? 'Powiadomienia są zablokowane w ustawieniach Androida. Włącz je w Ustawienia → Aplikacje → Rodzinny Planer → Powiadomienia.'
          : 'Wymagana jest zgoda na powiadomienia w oknie systemowym.'
      );
    }

    await ensureAndroidNotificationChannel();
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NATIVE_NOTIF_ENABLED_KEY, 'true');
    }

    await initFcmPushIfConfigured(supabaseOrApi || apiClient);

    await sendSystemNotification('Rodzinny Planer 🔔', {
      body: 'Natywne powiadomienia na Androidzie zostały włączone!',
      tab: 'settings',
    });

    addLog('success', 'Natywne powiadomienia Android zostały aktywowane!');
    return { native: true };
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    throw new Error('Notification API nie jest dostępne w tej przeglądarce.');
  }

  addLog('info', 'Rozpoczęcie procedury włączania powiadomień Web Push w tle...');

  // 1. Uprawnienia systemowe
  let permission = await getNotificationPermission();
  if (permission !== 'granted') {
    permission = await requestNotificationPermission();
  }
  addLog('info', `Status uprawnień systemowych: ${permission}`);

  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Zgoda na powiadomienia została zablokowana w systemie lub przeglądarce. Zezwól na powiadomienia w ustawieniach witryny.'
        : 'Wymagana jest akceptacja uprawnień do powiadomień w oknie dialogowym.'
    );
  }

  // 2. Uzyskanie aktywnego Service Workera
  const reg = await getOrRegisterServiceWorker();
  if (!reg.pushManager) {
    throw new Error('PushManager nie jest dostępny w Twojej przeglądarce.');
  }

  // 3. Pobranie klucza VAPID
  const vapidKeyStr = await getVapidPublicKey();

  // 4. Utworzenie subskrypcji w PushManager
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    addLog('info', 'Tworzenie nowej subskrypcji Web Push w PushManager...');
    try {
      const applicationServerKey = urlBase64ToUint8Array(vapidKeyStr);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey.length > 0 ? applicationServerKey : undefined,
      });
      addLog('success', 'Utworzono subskrypcję Web Push w przeglądarce!');
    } catch (subErr) {
      addLog('warn', `Próba subskrypcji z kluczem VAPID: ${subErr.message}. Próba alternatywna...`);
      try {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true });
      } catch (fallbackErr) {
        addLog('error', `Błąd PushManager.subscribe: ${fallbackErr.message}`);
        throw new Error(`Nie udało się utworzyć subskrypcji Push w urządzeniu: ${fallbackErr.message}`);
      }
    }
  }

  // 5. Zapisanie tokenu subskrypcji w backendzie na serwerze cosmere
  try {
    const client = supabaseOrApi || apiClient;
    await client.push.subscribe(sub, familyId);
    addLog('success', 'Token Web Push pomyślnie zarejestrowany na serwerze cosmere!');
  } catch (err) {
    addLog('error', `Błąd zapisu subskrypcji na serwerze: ${err.message}`);
    throw new Error(`Nie udało się zapisać subskrypcji na serwerze: ${err.message}`, { cause: err });
  }

  // 6. Powiadomienie powitalne potwierdzające
  try {
    if (Notification.permission === 'granted' && reg.showNotification) {
      await reg.showNotification('Rodzinny Planer 🔔', {
        body: 'Powiadomienia w tle zostały pomyślnie aktywowane!',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        tag: 'rodzinny-planer-welcome',
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: '/?tab=settings' },
      });
    }
  } catch (notifErr) {
    console.warn('Błąd powiadomienia powitalnego:', notifErr);
  }

  return sub;
}

/**
 * Odłącza subskrypcję Web Push z tego urządzenia
 */
export async function unsubscribeFromPushNotifications(supabaseOrApi) {
  try {
    if (isNativeApp()) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(NATIVE_NOTIF_ENABLED_KEY, 'false');
      }
      addLog('info', 'Wyłączono natywne powiadomienia na tym urządzeniu Android.');
      return true;
    }

    const reg = await getOrRegisterServiceWorker().catch(() => null);
    if (reg && reg.pushManager) {
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe();
        addLog('info', 'Subskrypcja została anulowana w przeglądarce.');

        const client = supabaseOrApi || apiClient;
        await client.push.unsubscribe(endpoint).catch(() => {});
        addLog('info', 'Subskrypcja usunięta z serwera cosmere.');
      }
    }
    return true;
  } catch (e) {
    addLog('error', `Błąd podczas anulowania subskrypcji: ${e.message}`);
    return false;
  }
}

/**
 * Wysyła powiadomienie Push do członków rodziny przez serwer cosmere
 */
export async function recordFamilyNotification(
  supabaseOrApi,
  { familyId, userId, targetPersonIds = null, title, body, type = 'info', url = '/', tag = null }
) {
  if (!familyId) return;

  try {
    const client = supabaseOrApi || apiClient;
    const targetUrl = url && url !== '/' ? url : `/?tab=${type === 'calendar' ? 'calendar' : type === 'tasks' ? 'tasks' : type === 'wall' ? 'wall' : type === 'shopping' ? 'shopping' : 'today'}`;

    await client.push.send({
      familyId,
      title,
      body: body || '',
      url: targetUrl,
    });
    addLog('info', `Wysłano Web Push przez serwer cosmere: "${title}"`);
  } catch (err) {
    addLog('warn', `Błąd wysyłania powiadomienia rodziny: ${err.message}`);
  }
}

/**
 * Bezpośrednie wyświetlenie lokalnego powiadomienia systemowego (działa offline!)
 * z obsługą przekierowania po kliknięciu
 */
export async function sendSystemNotification(title, options = {}) {
  const targetTab = options.tab || 'today';
  const targetUrl = options.url || `/?tab=${targetTab}`;

  if (isNativeApp()) {
    try {
      const perm = await getNotificationPermission();
      const manuallyDisabled =
        typeof localStorage !== 'undefined' &&
        localStorage.getItem(NATIVE_NOTIF_ENABLED_KEY) === 'false';
      if (perm !== 'granted' || manuallyDisabled) return false;

      await ensureAndroidNotificationChannel();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nextNotificationId(),
            title: title || 'Rodzinny Planer',
            body: options.body || '',
            channelId: ANDROID_CHANNEL_ID,
            smallIcon: 'ic_launcher',
            extra: {
              tab: targetTab,
              url: targetUrl,
              ...(options.data || {}),
            },
          },
        ],
      });
      return true;
    } catch (err) {
      addLog('warn', `Błąd wyświetlania natywnego powiadomienia Android: ${err?.message || err}`);
      return false;
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const reg = await getOrRegisterServiceWorker().catch(() => null);
    const finalOptions = {
      body: options.body || '',
      icon: options.icon || '/icon-192.png',
      badge: options.badge || '/badge-72.png',
      tag: options.tag || `local_${Date.now()}`,
      renotify: true,
      vibrate: [200, 100, 200],
      data: {
        url: targetUrl,
        tab: targetTab,
        dateOfArrival: Date.now(),
        ...(options.data || {}),
      },
      actions: [
        { action: 'open', title: 'Otwórz' },
        { action: 'dismiss', title: 'Zamknij' },
      ],
    };

    if (reg && reg.showNotification) {
      await reg.showNotification(title, finalOptions);
      return true;
    }
    new Notification(title, finalOptions);
    return true;
  } catch (err) {
    console.warn('Błąd wyświetlania lokalnego powiadomienia:', err);
  }
  return false;
}

/**
 * Rejestruje nasłuchiwanie odbioru i kliknięcia w natywne powiadomienia Android (Local + FCM)
 */
export function initNotificationListeners(onNavigateTab, onNotificationOpened) {
  if (!isNativeApp()) return () => {};
  const handles = [];

  LocalNotifications.addListener('localNotificationReceived', (notification) => {
    const reminderKey = notification?.extra?.reminderKey;
    if (reminderKey) {
      markReminderHandledLocally(reminderKey);
    }
  })
    .then((h) => handles.push(h))
    .catch(() => {});

  LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const extra = event?.notification?.extra || {};
    const tab = extractTabFromData(extra);
    const reminderKey = extra.reminderKey || null;
    if (reminderKey) {
      markReminderHandledLocally(reminderKey);
    }
    if (typeof onNotificationOpened === 'function') {
      onNotificationOpened({ tab, reminderKey });
    }
    if (tab && typeof onNavigateTab === 'function') {
      onNavigateTab(tab);
    }
  })
    .then((h) => handles.push(h))
    .catch(() => {});

  PushNotifications.addListener('pushNotificationActionPerformed', (event) => {
    const data = event?.notification?.data || {};
    const tab = extractTabFromData(data);
    const reminderKey = data.tag || data.reminderKey || null;
    if (reminderKey) {
      markReminderHandledLocally(reminderKey);
    }
    if (typeof onNotificationOpened === 'function') {
      onNotificationOpened({ tab, reminderKey });
    }
    if (tab && typeof onNavigateTab === 'function') {
      onNavigateTab(tab);
    }
  })
    .then((h) => handles.push(h))
    .catch(() => {});

  return () => {
    handles.forEach((h) => {
      if (h && typeof h.remove === 'function') {
        h.remove().catch(() => {});
      }
    });
  };
}

/**
 * Planuje natywne przypomnienia w AlarmManager Androida,
 * dzięki czemu powiadomienia przychodzą także po ubiciu aplikacji.
 * @param {Array<{ title: string, body: string, at: number, tab?: string }>} reminders
 */
export async function scheduleNativeReminders(reminders = []) {
  if (!isNativeApp()) return;

  try {
    const perm = await getNotificationPermission();
    const manuallyDisabled =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(NATIVE_NOTIF_ENABLED_KEY) === 'false';
    if (perm !== 'granted' || manuallyDisabled) return;

    await ensureAndroidNotificationChannel();

    // Anuluj poprzednio zaplanowane przypomnienia, aby uniknąć duplikatów
    let prevIds = [];
    try {
      const raw = localStorage.getItem(NATIVE_SCHEDULED_IDS_KEY);
      prevIds = raw ? JSON.parse(raw) : [];
    } catch {
      prevIds = [];
    }
    if (Array.isArray(prevIds) && prevIds.length > 0) {
      await LocalNotifications.cancel({
        notifications: prevIds.map((id) => ({ id })),
      }).catch(() => {});
    }

    const now = Date.now();
    const upcoming = reminders
      .filter((r) => r.at > now + 5000)
      .sort((a, b) => a.at - b.at)
      .slice(0, 50);

    if (upcoming.length === 0) {
      localStorage.setItem(NATIVE_SCHEDULED_IDS_KEY, '[]');
      return;
    }

    const notifications = upcoming.map((r, index) => {
      const id = 100000 + index;
      const tab = r.tab || 'today';
      return {
        id,
        title: r.title,
        body: r.body,
        channelId: ANDROID_CHANNEL_ID,
        smallIcon: 'ic_launcher',
        schedule: { at: new Date(r.at), allowWhileIdle: true },
        extra: { tab, url: `/?tab=${tab}`, reminderKey: r.key || null },
      };
    });

    await LocalNotifications.schedule({ notifications });
    localStorage.setItem(
      NATIVE_SCHEDULED_IDS_KEY,
      JSON.stringify(notifications.map((n) => n.id))
    );
  } catch (err) {
    addLog('warn', `Błąd planowania przypomnień w tle (Android): ${err?.message || err}`);
  }
}

/**
 * Synchronizuje istniejącą subskrypcję Web Push (PWA) z backendem po starcie/logowaniu.
 * Zapobiega sytuacji, gdy wylogowanie usunęło rekord z bazy, a przeglądarka nadal trzyma starą subskrypcję.
 */
export async function syncWebPushSubscription(client = apiClient, familyId = null) {
  if (isNativeApp() || typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;

  try {
    const reg = await getOrRegisterServiceWorker().catch(() => null);
    if (!reg || !reg.pushManager) return false;

    const sub = await reg.pushManager.getSubscription();
    if (!sub) return false;

    await (client || apiClient).push.subscribe(sub, familyId);
    addLog('info', 'Zsynchronizowano subskrypcję Web Push (PWA) z serwerem.');
    return true;
  } catch (err) {
    addLog('warn', `Nie udało się zsynchronizować subskrypcji Web Push: ${err?.message || err}`);
    return false;
  }
}

/**
 * Bezpieczna rejestracja FCM (Firebase Cloud Messaging) dla zdalnych powiadomień przy ubitej aplikacji.
 * Działa automatycznie po dodaniu android/app/google-services.json; bez niego nie powoduje błędu aplikacji.
 */
export async function initFcmPushIfConfigured(client = apiClient) {
  if (!isNativeApp() || fcmInitialized) return;
  fcmInitialized = true;

  try {
    const perm = await PushNotifications.checkPermissions();
    if (perm?.receive !== 'granted') {
      const req = await PushNotifications.requestPermissions();
      if (req?.receive !== 'granted') return;
    }

    await PushNotifications.addListener('registration', async (token) => {
      try {
        if (token?.value && client?.push?.subscribe) {
          await client.push.subscribe({
            endpoint: `fcm://${token.value}`,
            keys: { p256dh: 'fcm', auth: 'fcm' },
          });
          addLog('success', 'Zarejestrowano token FCM na serwerze cosmere.');
        }
      } catch (err) {
        addLog('warn', `Błąd zapisu tokenu FCM: ${err?.message || err}`);
      }
    });

    await PushNotifications.addListener('registrationError', (err) => {
      addLog('info', `FCM nieaktywne (brak google-services.json lub usług Google): ${err?.error || ''}`);
    });

    await PushNotifications.addListener('pushNotificationReceived', async (notif) => {
      const reminderKey = notif?.data?.tag || notif?.data?.reminderKey || null;
      if (reminderKey) {
        markReminderHandledLocally(reminderKey);
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        return;
      }
      await sendSystemNotification(notif.title || 'Rodzinny Planer 🔔', {
        body: notif.body || '',
        tab: extractTabFromData(notif.data) || 'today',
      });
    });

    await PushNotifications.register();
  } catch (err) {
    addLog('info', `FCM pominięte: ${err?.message || err}`);
  }
}
