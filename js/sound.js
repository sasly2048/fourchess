// Short synthesised sounds; no audio files to load.
let ctx;
export const sound = { on: true };
function tone(freq, start, length, type = 'sine', volume = 0.12, slide = 1) {
  const t = ctx.currentTime + start, o = ctx.createOscillator(), v = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * slide, t + length);
  v.gain.setValueAtTime(volume, t);
  v.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(v).connect(ctx.destination);
  o.start(t); o.stop(t + length);
}
const SOUNDS = {
  move: () => { tone(330, 0, 0.07, 'triangle', 0.2, 0.6); },
  capture: () => { tone(220, 0, 0.09, 'square', 0.07, 0.5); tone(130, 0.02, 0.12, 'triangle', 0.22, 0.6); },
  check: () => { tone(660, 0, 0.09); tone(880, 0.08, 0.14); },
  out: () => { tone(392, 0, 0.16, 'triangle'); tone(294, 0.14, 0.16, 'triangle'); tone(196, 0.28, 0.3, 'triangle'); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.28, 'triangle', 0.14)),
};
export function playSound(name) {
  if (!sound.on || document.hidden) return;
  try {
    ctx ||= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    SOUNDS[name]();
  } catch { /* no audio: carry on silently */ }
}
