const pendingAudios = new Set<HTMLAudioElement>();
let listenersAttached = false;
let audioUnlocked = false;
let sharedAudioCtx: AudioContext | null = null;

function unlockAudioContext() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
      audioUnlocked = true;
    }
  } catch {
    // Ignore AudioContext restriction errors
  }

  if (pendingAudios.size > 0) {
    const queue = Array.from(pendingAudios);
    pendingAudios.clear();
    for (const audio of queue) {
      if (audio.dataset.bricklaStopped === '1' || !audio.src) continue;
      audio.play().catch(() => {
        // Re-queue if this specific gesture wasn't sufficient
        if (audio.dataset.bricklaStopped !== '1' && audio.src) {
          pendingAudios.add(audio);
        }
      });
    }
  }
}

export function ensureAudioUnlockListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  const handler = () => unlockAudioContext();
  window.addEventListener('pointerdown', handler, { capture: true, passive: true });
  window.addEventListener('keydown', handler, { capture: true, passive: true });
  window.addEventListener('touchstart', handler, { capture: true, passive: true });
}

export function cancelPendingAudio(audio: HTMLAudioElement | null | undefined) {
  if (!audio) return;
  audio.dataset.bricklaStopped = '1';
  pendingAudios.delete(audio);
}

export function cancelAllPendingAudio() {
  if (pendingAudios.size === 0) return;
  const queue = Array.from(pendingAudios);
  pendingAudios.clear();
  for (const audio of queue) {
    try {
      audio.dataset.bricklaStopped = '1';
      audio.pause();
      audio.currentTime = 0;
      audio.removeAttribute('src');
    } catch {}
  }
}

export async function playAudioWithUnlock(audio: HTMLAudioElement | null | undefined): Promise<boolean> {
  if (!audio || !audio.src) return false;
  ensureAudioUnlockListeners();
  audio.dataset.bricklaStopped = '0';

  if (audioUnlocked && sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }

  try {
    await audio.play();
    pendingAudios.delete(audio);
    return true;
  } catch (err: any) {
    // Queue for immediate retry on first user interaction when blocked by browser autoplay policy
    if (audio.dataset.bricklaStopped !== '1' && audio.src) {
      pendingAudios.add(audio);
    }
    return false;
  }
}
