let audioContext;

export async function enableIncomingMessageSound(AudioContextConstructor) {
  if (typeof AudioContextConstructor !== 'function') return false;

  try {
    audioContext ??= new AudioContextConstructor();
    if (audioContext.state !== 'running') await audioContext.resume();
    return audioContext.state === 'running';
  } catch {
    return false;
  }
}

export async function suspendIncomingMessageSound() {
  if (!audioContext || audioContext.state === 'suspended' || audioContext.state === 'closed') return true;
  if (typeof audioContext.suspend !== 'function') return false;

  try {
    await audioContext.suspend();
    return audioContext.state === 'suspended';
  } catch {
    return false;
  }
}

export function playIncomingMessageSound() {
  if (!audioContext || audioContext.state !== 'running') return false;

  try {
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(740, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.04, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.19);
    return true;
  } catch {
    return false;
  }
}
