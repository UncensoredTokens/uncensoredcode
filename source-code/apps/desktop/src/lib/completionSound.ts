let context: AudioContext | undefined;
let lastPlayedAt = 0;

function audioContext(): AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  if (context) return context;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return undefined;
  try {
    context = new Ctor();
  } catch {
    context = undefined;
  }
  return context;
}

function unlock(): void {
  const ctx = audioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
}

export function initCompletionSound(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onGesture = () => unlock();
  window.addEventListener("pointerdown", onGesture, { passive: true });
  window.addEventListener("keydown", onGesture);
  return () => {
    window.removeEventListener("pointerdown", onGesture);
    window.removeEventListener("keydown", onGesture);
  };
}

export function playCompletionSound(now = Date.now()): void {
  if (now - lastPlayedAt < 350) return;
  lastPlayedAt = now;
  const ctx = audioContext();
  if (!ctx) return;
  unlock();
  try {
    const start = ctx.currentTime;
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = "sine";
    body.frequency.setValueAtTime(105, start);
    body.frequency.exponentialRampToValueAtTime(52, start + 0.16);
    bodyGain.gain.setValueAtTime(0.0001, start);
    bodyGain.gain.exponentialRampToValueAtTime(0.16, start + 0.012);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
    body.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    body.start(start);
    body.stop(start + 0.26);

    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = "triangle";
    click.frequency.setValueAtTime(210, start);
    clickGain.gain.setValueAtTime(0.035, start);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.035);
    click.connect(clickGain);
    clickGain.connect(ctx.destination);
    click.start(start);
    click.stop(start + 0.04);
  } catch {
    void 0;
  }
}
