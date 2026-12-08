import {
  DEFAULT_VAPID_PUBLIC_KEY,
  isNativeApp,
  urlBase64ToUint8Array,
  getOrRegisterServiceWorker,
  getNotificationPermission,
  requestNotificationPermission,
  checkPushSubscription,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  recordFamilyNotification,
  sendSystemNotification,
  initNotificationListeners,
  scheduleNativeReminders,
  initFcmPushIfConfigured,
  syncWebPushSubscription,
} from '../pushManager.js';

export function getInitialSentReminders() {
  try {
    const raw = localStorage.getItem('rp_sent_reminders');
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

export {
  DEFAULT_VAPID_PUBLIC_KEY,
  isNativeApp,
  urlBase64ToUint8Array,
  getOrRegisterServiceWorker,
  getNotificationPermission,
  requestNotificationPermission,
  checkPushSubscription,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  recordFamilyNotification,
  sendSystemNotification,
  initNotificationListeners,
  scheduleNativeReminders,
  initFcmPushIfConfigured,
  syncWebPushSubscription,
};
