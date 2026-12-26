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

function createFakeDocument(controls) {
  const listeners = new Map();
  return {
    hidden: false,
    querySelector: (selector) => controls.get(selector),
    addEventListener(type, listener) {
      const handlers = listeners.get(type) ?? new Set();
      handlers.add(listener);
      listeners.set(type, handlers);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    async dispatch(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        await listener({ type, isTrusted: true, ...event });
      }
    }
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
      this.failResume = false;
      this.resumeGate = null;
      this.suspendGate = null;
      contexts.push(this);
    }
    async resume() {
      if (this.failResume) throw new Error('resume unavailable');
      if (this.resumeGate) await this.resumeGate;
      this.state = 'running';
    }
    async suspend() {
      if (this.failSuspend) throw new Error('suspend unavailable');
      if (this.suspendGate) await this.suspendGate;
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
  const soundLabelText = {};
  const soundLabel = { contains: (target) => target === soundLabelText };
  controls.get('#sound-toggle').closest = (selector) => selector === 'label' ? soundLabel : null;
  const storage = memoryStorage(JSON.stringify({ sounds: true, notifications: false }));
  const fakeDocument = createFakeDocument(controls);
  const previousGlobals = new Map(['document', 'window', 'localStorage']
    .map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: fakeDocument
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
  assert.equal(soundToggle.checked, true, 'the saved sound preference is restored in the UI');
  assert.equal(contexts.length, 0, 'loading a saved preference does not autoplay audio');
  assert.equal(playIncomingMessageSound(), false);
  await fakeDocument.dispatch('click', { isTrusted: false, target: controls.get('#messages') });
  assert.equal(contexts.length, 0, 'synthetic events do not consume the user-gesture activation');
  await fakeDocument.dispatch('click', { target: soundToggle });
  assert.equal(contexts.length, 0, 'interacting with the sound toggle itself does not resume sound');
  await fakeDocument.dispatch('click', { target: soundLabelText });
  assert.equal(contexts.length, 0, 'clicking the sound label text does not consume the gesture');
  await fakeDocument.dispatch('click', { target: controls.get('#messages') });
  assert.equal(contexts[0].state, 'running', 'the saved sound resumes on the first trusted page interaction');
  assert.equal(playIncomingMessageSound(), true);
  assert.deepEqual(contexts[0].starts, [2]);
  assert.deepEqual(contexts[0].stops, [2.19]);
  assert.equal(await suspendIncomingMessageSound(), true);
  assert.equal(contexts[0].state, 'suspended');
  assert.equal(playIncomingMessageSound(), false);
  assert.equal(await enableIncomingMessageSound(FakeAudioContext), true);
  assert.equal(contexts.length, 1, 'resuming reuses the existing context');
  assert.equal(await enableIncomingMessageSound(undefined), false);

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

  contexts[0].failSuspend = false;
  contexts[0].state = 'suspended';
  let releaseResume;
  let releaseSuspend;
  contexts[0].resumeGate = new Promise((resolve) => { releaseResume = resolve; });
  contexts[0].suspendGate = new Promise((resolve) => { releaseSuspend = resolve; });
  const raceControls = new Map(['#messages', '#username', '#sound-toggle', '#notification-toggle', '#alert-status']
    .map((selector) => [selector, new FakeControl()]));
  const raceStorage = memoryStorage(JSON.stringify({ sounds: true, notifications: false }));
  const raceDocument = createFakeDocument(raceControls);
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: raceDocument });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: raceStorage });
  await import('../public/js/alerts.js?saved-sound-resume-disable-race-regression');
  const raceSoundToggle = raceControls.get('#sound-toggle');
  const pendingResume = raceDocument.dispatch('click', { target: raceControls.get('#messages') });
  raceSoundToggle.checked = false;
  const pendingDisable = raceSoundToggle.dispatch('change');
  assert.equal(raceSoundToggle.disabled, true);
  releaseResume();
  await new Promise(setImmediate);
  assert.equal(raceSoundToggle.disabled, true, 'the toggle stays disabled through the compensating suspension');
  releaseSuspend();
  await Promise.all([pendingResume, pendingDisable]);
  assert.equal(raceSoundToggle.checked, false, 'an in-flight resume cannot re-enable a disabled sound preference');
  assert.equal(contexts[0].state, 'suspended', 'the in-flight resume is suspended again after it settles');
  assert.deepEqual(JSON.parse(raceStorage.getItem()), { sounds: false, notifications: false });

  contexts[0].resumeGate = null;
  contexts[0].suspendGate = null;
  raceSoundToggle.checked = true;
  await raceSoundToggle.dispatch('change');
  assert.equal(contexts[0].state, 'running', 'sound can be re-enabled after the pending disable settles');

  contexts[0].state = 'suspended';
  contexts[0].failResume = true;
  const failedControls = new Map(['#messages', '#username', '#sound-toggle', '#notification-toggle', '#alert-status']
    .map((selector) => [selector, new FakeControl()]));
  const failedStorage = memoryStorage(JSON.stringify({ sounds: true, notifications: false }));
  const failedDocument = createFakeDocument(failedControls);
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: failedDocument });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: failedStorage });
  await import('../public/js/alerts.js?saved-sound-resume-failure-regression');
  const failedSoundToggle = failedControls.get('#sound-toggle');
  assert.equal(failedSoundToggle.checked, true);
  await failedDocument.dispatch('keydown', { target: failedControls.get('#messages') });
  assert.equal(failedSoundToggle.checked, false, 'failed resume clears the active preference');
  assert.deepEqual(JSON.parse(failedStorage.getItem()), { sounds: false, notifications: false });
  assert.match(failedControls.get('#alert-status').textContent, /Não foi possível retomar o som/);
});
