const test = require('node:test');
const assert = require('node:assert/strict');

async function loadPreferencesTools() {
  return import('../public/js/preferences.mjs');
}

function memoryStorage(initialValue) {
  let value = initialValue ?? null;
  return {
    getItem() { return value; },
    setItem(_key, nextValue) { value = nextValue; }
  };
}

test('alert preferences default to disabled and persist only boolean values', async () => {
  const { loadPreferences, savePreferences } = await loadPreferencesTools();
  const storage = memoryStorage();
  assert.deepEqual(loadPreferences(storage), { sounds: false, notifications: false });
  assert.equal(savePreferences({ sounds: true, notifications: 'yes' }, storage), true);
  assert.deepEqual(loadPreferences(storage), { sounds: true, notifications: false });
});

test('invalid or unavailable preference storage falls back safely', async () => {
  const { loadPreferences, savePreferences } = await loadPreferencesTools();
  assert.deepEqual(loadPreferences(memoryStorage('{broken')), { sounds: false, notifications: false });
  assert.deepEqual(loadPreferences(null), { sounds: false, notifications: false });
  assert.equal(savePreferences({ sounds: true }, null), false);
  const failingStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.deepEqual(loadPreferences(failingStorage), { sounds: false, notifications: false });
  assert.equal(savePreferences({ sounds: true }, failingStorage), false);
});

test('alerts ignore join-history messages and messages sent by this client', async () => {
  const { shouldAlertForMessage } = await loadPreferencesTools();
  assert.equal(shouldAlertForMessage({ ready: false, isOwnMessage: false }), false);
  assert.equal(shouldAlertForMessage({ ready: true, isOwnMessage: true }), false);
  assert.equal(shouldAlertForMessage({ ready: true, isOwnMessage: false }), true);
});

test('browser notifications require opt-in, a hidden tab, and granted permission', async () => {
  const { shouldShowBrowserNotification } = await loadPreferencesTools();
  assert.equal(shouldShowBrowserNotification({ enabled: true, hidden: true, permission: 'granted' }), true);
  assert.equal(shouldShowBrowserNotification({ enabled: false, hidden: true, permission: 'granted' }), false);
  assert.equal(shouldShowBrowserNotification({ enabled: true, hidden: false, permission: 'granted' }), false);
  assert.equal(shouldShowBrowserNotification({ enabled: true, hidden: true, permission: 'default' }), false);
});

test('notification permission is requested only from the default state', async () => {
  const { requestNotificationPermission } = await loadPreferencesTools();
  let requests = 0;
  const pending = {
    permission: 'default',
    async requestPermission() { requests += 1; return 'granted'; }
  };
  assert.equal(await requestNotificationPermission(pending, true), 'granted');
  assert.equal(requests, 1);
  assert.equal(await requestNotificationPermission({ permission: 'denied', requestPermission() { requests += 1; } }, true), 'denied');
  assert.equal(requests, 1);
  assert.equal(await requestNotificationPermission(null, true), 'unsupported');
});

test('notification permission is not requested in an insecure context', async () => {
  const { requestNotificationPermission } = await loadPreferencesTools();
  let requests = 0;
  const pending = {
    permission: 'default',
    async requestPermission() { requests += 1; return 'granted'; }
  };

  assert.equal(await requestNotificationPermission(pending, false), 'insecure-context');
  assert.equal(requests, 0);
});

test('incoming message sound is silent until enabled and then plays a short tone', async () => {
  const { enableIncomingMessageSound, playIncomingMessageSound } = await import('../public/js/sound.mjs');
  const contexts = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 2;
      this.destination = {};
      this.starts = [];
      this.stops = [];
      contexts.push(this);
    }
    async resume() { this.state = 'running'; }
    createOscillator() {
      return {
        frequency: { setValueAtTime() {} },
        connect() {},
        start: (time) => this.starts.push(time),
        stop: (time) => this.stops.push(time)
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}
      };
    }
  }

  assert.equal(playIncomingMessageSound(), false);
  assert.equal(await enableIncomingMessageSound(FakeAudioContext), true);
  assert.equal(playIncomingMessageSound(), true);
  assert.deepEqual(contexts[0].starts, [2]);
  assert.deepEqual(contexts[0].stops, [2.19]);
  assert.equal(await enableIncomingMessageSound(undefined), false);
});
