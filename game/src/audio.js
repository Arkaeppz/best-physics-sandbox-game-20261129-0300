// CRASHLAB YARD — synthesized sound, no audio files.
// Every effect is an oscillator or a noise burst shaped in code, so the
// game ships zero audio assets and still thuds, clicks and booms.
// Sound starts on the first user gesture, per browser rules.

let ctx = null;
let muted = false;

export function initAudio() {
  if (ctx) return;
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (err) {
    ctx = null;
  }
}

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function blip(freq, dur, type, gain, slideTo) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(amp).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur);
}

function noiseBurst(dur, gain, lowFreq) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(lowFreq, t);
  filter.frequency.exponentialRampToValueAtTime(60, t + dur);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filter).connect(amp).connect(ctx.destination);
  src.start(t);
}

export function soundPlace() { blip(220, 0.07, 'square', 0.05, 160); }
export function soundClick() { blip(660, 0.04, 'square', 0.04); }
export function soundThud(strength) {
  noiseBurst(0.09, Math.min(0.22, 0.04 + strength * 0.02), 500);
}
export function soundBoom() {
  noiseBurst(0.55, 0.5, 900);
  blip(90, 0.5, 'sine', 0.4, 34);
}
export function soundPop() { blip(520, 0.09, 'sine', 0.12, 980); }
export function soundIgnite() { noiseBurst(0.3, 0.12, 2400); }
export function soundWin() {
  blip(523, 0.12, 'triangle', 0.12);
  setTimeout(() => blip(659, 0.12, 'triangle', 0.12), 90);
  setTimeout(() => blip(784, 0.2, 'triangle', 0.14), 180);
}
