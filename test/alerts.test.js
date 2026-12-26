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

test('incoming message sound can suspend and resume one context around a short tone', async (t) => {
  const { enableIncomingMessageSound, playIncomingMessageSound, suspendIncomingMessageSound } = await import('../public/js/sound.mjs');
  const contexts = [];
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 2;
      this.destination = {};
      this.starts = [];
      this.stops = [];
      this.failSuspend = false;
      contexts.push(this);
    }
    async resume() { this.state = 'running'; }
    async suspend() {
      if (this.failSuspend) throw new Error('suspend unavailable');
      this.state = 'suspended';
    }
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
  assert.equal(await suspendIncomingMessageSound(), true);
  assert.equal(contexts[0].state, 'suspended');
  assert.equal(playIncomingMessageSound(), false);
  assert.equal(await enableIncomingMessageSound(FakeAudioContext), true);
  assert.equal(contexts.length, 1, 'resuming reuses the existing context');
  assert.equal(await enableIncomingMessageSound(undefined), false);

  class FakeControl {
    constructor() {
      this.listeners = new Map();
      this.checked = false;
      this.disabled = false;
      this.textContent = '';
    }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    async dispatch(type, event = {}) { return this.listeners.get(type)?.(event); }
  }
  const controls = new Map(['#messages', '#username', '#sound-toggle', '#notification-toggle', '#alert-status']
    .map((selector) => [selector, new FakeControl()]));
  const storage = memoryStorage();
  const previousGlobals = new Map(['document', 'window', 'localStorage']
    .map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: { hidden: false, querySelector: (selector) => controls.get(selector) }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { isSecureContext: true, AudioContext: FakeAudioContext }
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: storage });
  t.after(() => {
    for (const [name, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  await import('../public/js/alerts.js?suspend-toggle-regression');
  const soundToggle = controls.get('#sound-toggle');
  controls.get('#username').value = 'Ana';
  soundToggle.checked = true;
  await soundToggle.dispatch('change');
  assert.equal(contexts[0].state, 'running');
  soundToggle.checked = false;
  await soundToggle.dispatch('change');
  assert.equal(contexts[0].state, 'suspended');
  assert.equal(soundToggle.disabled, false);
  assert.deepEqual(JSON.parse(storage.getItem()), { sounds: false, notifications: false });

  soundToggle.checked = true;
  await soundToggle.dispatch('change');
  assert.equal(contexts[0].state, 'running');
  contexts[0].failSuspend = true;
  soundToggle.checked = false;
  await soundToggle.dispatch('change');
  assert.equal(contexts[0].state, 'running', 'the fake browser keeps the context active when suspension fails');
  assert.equal(soundToggle.disabled, false);
  assert.match(controls.get('#alert-status').textContent, /não conseguiu suspender o áudio/);
  const messages = controls.get('#messages');
  await messages.dispatch('nearbit:session-start');
  await messages.dispatch('nearbit:chat-entry-added', { detail: { type: 'system' } });
  await messages.dispatch('nearbit:chat-entry-added', {
    detail: { type: 'message', sender: 'Bia', content: 'Nova mensagem' }
  });
  assert.deepEqual(contexts[0].starts, [2], 'disabled sounds remain silent even if the browser did not suspend');
});
