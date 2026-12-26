import {
  loadPreferences,
  requestNotificationPermission,
  savePreferences,
  shouldAlertForMessage,
  shouldShowBrowserNotification
} from './preferences.mjs';
import { enableIncomingMessageSound, playIncomingMessageSound, suspendIncomingMessageSound } from './sound.mjs';

const messages = document.querySelector('#messages');
const usernameInput = document.querySelector('#username');
const soundToggle = document.querySelector('#sound-toggle');
const notificationToggle = document.querySelector('#notification-toggle');
const alertStatus = document.querySelector('#alert-status');

if (messages && usernameInput && soundToggle && notificationToggle && alertStatus) {
  const notificationApi = typeof window.Notification === 'function' ? window.Notification : null;
  const secureContext = window.isSecureContext === true;
  const insecureContextStatus = 'O navegador só permite solicitar notificações do sistema em HTTPS ou localhost/loopback. As mensagens continuam visíveis nesta conversa enquanto a página estiver aberta.';
  const preferences = loadPreferences();
  let alertsReady = false;

  if (preferences.notifications && (!secureContext || notificationApi?.permission !== 'granted')) {
    preferences.notifications = false;
    savePreferences(preferences);
  }

  soundToggle.checked = preferences.sounds;
  notificationToggle.checked = preferences.notifications;

  function showStatus(message) {
    alertStatus.textContent = message;
  }

  function persistStatus(message) {
    const saved = savePreferences(preferences);
    showStatus(saved
      ? message
      : `${message} A preferência vale apenas até esta página ser fechada.`);
    return saved;
  }

  let savedSoundResumePending = preferences.sounds;
  function removeSavedSoundResumeListeners() {
    document.removeEventListener('click', resumeSavedSoundOnGesture);
    document.removeEventListener('keydown', resumeSavedSoundOnGesture);
  }

  function cancelSavedSoundResume() {
    if (!savedSoundResumePending) return;
    savedSoundResumePending = false;
    removeSavedSoundResumeListeners();
  }

  let soundContextSync = null;
  function reconcileSoundContext() {
    if (soundContextSync) return soundContextSync;
    soundContextSync = (async () => {
      while (true) {
        const soundsEnabled = preferences.sounds;
        const synchronized = soundsEnabled
          ? await enableIncomingMessageSound(window.AudioContext || window.webkitAudioContext)
          : await suspendIncomingMessageSound();
        if (soundsEnabled === preferences.sounds) return synchronized;
      }
    })().finally(() => {
      soundContextSync = null;
    });
    return soundContextSync;
  }

  function isSoundToggleInteraction(event) {
    const label = soundToggle.closest?.('label');
    return event.composedPath?.().includes(soundToggle)
      || event.target === soundToggle
      || Boolean(label?.contains(event.target));
  }

  async function resumeSavedSoundOnGesture(event) {
    if (!savedSoundResumePending || event?.isTrusted !== true || isSoundToggleInteraction(event)) return;
    savedSoundResumePending = false;
    removeSavedSoundResumeListeners();

    const enabled = await reconcileSoundContext();
    if (!preferences.sounds) return;
    if (!enabled) {
      soundToggle.checked = false;
      preferences.sounds = false;
      persistStatus('Não foi possível retomar o som neste navegador.');
    }
  }

  if (savedSoundResumePending) {
    document.addEventListener('click', resumeSavedSoundOnGesture);
    document.addEventListener('keydown', resumeSavedSoundOnGesture);
  }

  if (!secureContext) showStatus(insecureContextStatus);

  soundToggle.addEventListener('change', async () => {
    if (!soundToggle.checked) {
      cancelSavedSoundResume();
      soundToggle.disabled = true;
      preferences.sounds = false;
      const preferenceSaved = persistStatus('Som desativado.');
      const suspended = await reconcileSoundContext();
      soundToggle.disabled = false;
      if (!suspended) {
        showStatus(`Som desativado, mas o navegador não conseguiu suspender o áudio.${preferenceSaved ? '' : ' A preferência vale apenas até esta página ser fechada.'}`);
      }
      return;
    }

    soundToggle.disabled = true;
    preferences.sounds = true;
    const enabled = await reconcileSoundContext();
    soundToggle.disabled = false;
    if (!enabled) {
      soundToggle.checked = false;
      preferences.sounds = false;
      persistStatus('Não foi possível ativar o som neste navegador.');
      return;
    }

    persistStatus('Som ativado.');
  });

  notificationToggle.addEventListener('change', async () => {
    if (!notificationToggle.checked) {
      preferences.notifications = false;
      persistStatus('Notificações desativadas.');
      return;
    }

    notificationToggle.disabled = true;
    const permission = await requestNotificationPermission(notificationApi, secureContext);
    notificationToggle.disabled = false;
    if (permission !== 'granted') {
      notificationToggle.checked = false;
      preferences.notifications = false;
      persistStatus(permission === 'denied'
        ? 'Permita notificações nas configurações do navegador para ativá-las.'
        : permission === 'insecure-context'
          ? insecureContextStatus
          : 'Notificações não estão disponíveis neste navegador.');
      return;
    }

    preferences.notifications = true;
    persistStatus('Notificações ativadas.');
  });

  messages.addEventListener('nearbit:session-start', () => {
    alertsReady = false;
  });

  messages.addEventListener('nearbit:chat-entry-added', (event) => {
    const message = event.detail;
    if (message?.type === 'system') {
      alertsReady = true;
      return;
    }
    if (message?.type !== 'message' || !shouldAlertForMessage({
      ready: alertsReady,
      isOwnMessage: message.sender === usernameInput.value.trim()
    })) return;

    if (preferences.sounds) playIncomingMessageSound();
    if (shouldShowBrowserNotification({
      enabled: preferences.notifications,
      hidden: document.hidden,
      permission: notificationApi?.permission
    })) {
      try {
        new notificationApi(message.sender, { body: message.content });
      } catch {
        showStatus('Não foi possível exibir a notificação neste momento.');
      }
    }
  });
}
