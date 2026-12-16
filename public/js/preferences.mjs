const STORAGE_KEY = 'nearbit.alert-preferences';
const DEFAULT_PREFERENCES = Object.freeze({ sounds: false, notifications: false });

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadPreferences(storage) {
  const target = resolveStorage(storage);
  if (!target) return { ...DEFAULT_PREFERENCES };

  try {
    const saved = JSON.parse(target.getItem(STORAGE_KEY) || '{}');
    return {
      sounds: saved?.sounds === true,
      notifications: saved?.notifications === true
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(preferences, storage) {
  const target = resolveStorage(storage);
  if (!target) return false;

  try {
    target.setItem(STORAGE_KEY, JSON.stringify({
      sounds: preferences.sounds === true,
      notifications: preferences.notifications === true
    }));
    return true;
  } catch {
    return false;
  }
}

export function shouldAlertForMessage({ ready, isOwnMessage }) {
  return ready === true && isOwnMessage !== true;
}

export function shouldShowBrowserNotification({ enabled, hidden, permission }) {
  return enabled === true && hidden === true && permission === 'granted';
}

export async function requestNotificationPermission(notificationApi, isSecureContext) {
  if (isSecureContext !== true) return 'insecure-context';
  if (!notificationApi) return 'unsupported';

  try {
    if (notificationApi.permission === 'granted' || notificationApi.permission === 'denied') {
      return notificationApi.permission;
    }
    if (typeof notificationApi.requestPermission !== 'function') return 'unsupported';
    const permission = await notificationApi.requestPermission();
    if (permission === 'granted' || permission === 'denied') return permission;
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
