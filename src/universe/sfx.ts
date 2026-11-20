// Generative, spatial sound — no audio files.
//  · a slow evolving pad (detuned voices → swept low-pass → long synthetic reverb)
//  · a filtered-noise "solar wind"
//  · bell-like chimes placed in 3D (HRTF) at the direction of real bright stars
//  · each object you lock on has its own note: stars are pitched by surface temperature
import * as THREE from 'three';

let ac: AudioContext | null = null;
let master: GainNode, dry: GainNode, wet: GainNode, rev: ConvolverNode, out: DynamicsCompressorNode;
let started = false, muted = false;
let rushG: GainNode | null = null, rushF: BiquadFilterNode | null = null;

function graph() {
  if (ac) return ac;
  ac = new AudioContext();
  master = ac.createGain(); master.gain.value = 0;
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3; out = comp;
  master.connect(comp).connect(ac.destination);
  dry = ac.createGain(); dry.gain.value = 0.7; dry.connect(master);
  wet = ac.createGain(); wet.gain.value = 0.9;
  rev = ac.createConvolver(); rev.buffer = impulse(ac, 6.5, 2.4);
  wet.connect(rev).connect(master);
  return ac;
}
function impulse(a: AudioContext, seconds: number, decay: number) {
  const len = Math.floor(a.sampleRate * seconds), buf = a.createBuffer(2, len, a.sampleRate);
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return buf;
}
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// ---------------------------------------------------------------- pad
const CHORDS = [[38, 45, 52, 57, 64], [35, 42, 50, 54, 61], [31, 38, 47, 54, 62], [33, 40, 49, 56, 64]]; // D sus · Bm add9 · G maj7 · A add9
function pad(a: AudioContext) {
  const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 0.7;
  const lfo = a.createOscillator(), lfoG = a.createGain(); lfo.frequency.value = 0.027; lfoG.gain.value = 380; lfo.connect(lfoG).connect(lp.frequency); lfo.start();
  const bus = a.createGain(); bus.gain.value = 0.05; lp.connect(bus); bus.connect(dry); bus.connect(wet);
  let k = 0;
  const play = () => {
    const t = a.currentTime, dur = 16;
    for (const n of CHORDS[k % CHORDS.length]) {
      for (const det of [-6, 5]) {
        const o = a.createOscillator(), g = a.createGain();
        o.type = n < 45 ? 'sine' : 'sawtooth'; o.frequency.value = hz(n); o.detune.value = det;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(n < 45 ? 0.5 : 0.14, t + 5); g.gain.setValueAtTime(n < 45 ? 0.5 : 0.14, t + dur - 2); g.gain.linearRampToValueAtTime(0, t + dur + 4);
        o.connect(g).connect(lp); o.start(t); o.stop(t + dur + 4.2);
      }
    }
    k++;
  };
  play(); setInterval(play, 14000);
}
// ---------------------------------------------------------------- solar wind
function wind(a: AudioContext) {
  const len = a.sampleRate * 4, b = a.createBuffer(1, len, a.sampleRate), d = b.getChannelData(0);
  let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; } // brown noise
  const src = a.createBufferSource(); src.buffer = b; src.loop = true;
  const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.6;
  const lfo = a.createOscillator(), lg = a.createGain(); lfo.frequency.value = 0.043; lg.gain.value = 320; lfo.connect(lg).connect(bp.frequency); lfo.start();
  const g = a.createGain(); g.gain.value = 0.06;
  src.connect(bp).connect(g); g.connect(wet); g.connect(dry); src.start();
  // the rush of travel: the same noise, brighter, opened up by speed
  rushF = a.createBiquadFilter(); rushF.type = 'bandpass'; rushF.frequency.value = 300; rushF.Q.value = 0.9;
  rushG = a.createGain(); rushG.gain.value = 0;
  src.connect(rushF).connect(rushG); rushG.connect(wet); rushG.connect(dry);
}

// ---------------------------------------------------------------- spatial chimes
const PENTA = [0, 2, 4, 7, 9];
function quantize(freq: number) { const m = 69 + 12 * Math.log2(freq / 440); const o = Math.floor(m / 12) * 12; let best = o, bd = 99; for (const s of [...PENTA, 12]) { const c = o + s + 2; if (Math.abs(c - m) < bd) { bd = Math.abs(c - m); best = c; } } return hz(best); }
/** Bell at a world-space position (HRTF), so it is heard from that part of the sky. */
function bell(pos: THREE.Vector3, freq: number, gain = 0.12, len = 3.5) {
  if (!ac || muted) return;
  const a = ac, t = a.currentTime;
  const pan = a.createPanner(); pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = 3; pan.rolloffFactor = 0.4;
  pan.positionX.value = pos.x; pan.positionY.value = pos.y; pan.positionZ.value = pos.z;
  const g = a.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  for (const [mul, amp] of [[1, 1], [2.756, 0.35], [5.404, 0.12], [0.5, 0.25]]) {
    const o = a.createOscillator(), og = a.createGain(); o.frequency.value = freq * mul; og.gain.value = amp; o.connect(og).connect(g); o.start(t); o.stop(t + len + 0.1);
  }
  g.connect(pan); pan.connect(dry); pan.connect(wet);
}

export const sfx = {
  unlock() { const a = graph(); a.resume(); if (!started) { started = true; pad(a); wind(a); master.gain.linearRampToValueAtTime(0.9, a.currentTime + 6); } },
  toggle() { if (!ac) return false; muted = !muted; master.gain.cancelScheduledValues(ac.currentTime); master.gain.linearRampToValueAtTime(muted ? 0 : 0.9, ac.currentTime + 0.6); return !muted; },
  get muted() { return muted; },
  /** Send a voice clip through the final mix too (so a recording of the mix includes it); only once the sound is running. */
  route(el: HTMLMediaElement) { if (!ac || !started || ac.state !== 'running') return; try { ac.createMediaElementSource(el).connect(out); } catch { /* already routed */ } },
  /** Fade the whole mix (music, ambience, voice) to `to` over `s` seconds: endings. */
  fadeAll(to: number, s: number) { if (!ac) return; const t = ac.currentTime; master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(to, t + s); },
  /** for recording a demo video: the final mix as a MediaStream */
  tap() { const a = graph(); const d = a.createMediaStreamDestination(); out.connect(d); return d.stream; },
  /** for checks: is the music actually running? */
  get state() { return ac ? `${ac.state} ${started ? 'started' : 'idle'} gain ${master.gain.value.toFixed(2)}` : 'no context'; },
  /** 0..1: the whoosh of moving through the stars */
  rush(k: number) { if (!ac || !rushG || !rushF) return; const t = ac.currentTime; rushG.gain.setTargetAtTime(muted ? 0 : 0.22 * k, t, 0.15); rushF.frequency.setTargetAtTime(300 + 1500 * k, t, 0.2); },
  /** entering an immersive session can suspend Web Audio (music, ambience); voice clips use <audio> and keep playing */
  resume() { if (ac && started && ac.state !== 'running') ac.resume().catch(() => {}); },
  /** Lower the music under the narrator, then bring it back. */
  duck(on: boolean) { if (!ac || muted) return; const t = ac.currentTime; master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(on ? 0.4 : 0.9, t + (on ? 0.4 : 1.6)); },
  /** Keep the listener on your head so chimes stay pinned to the sky. */
  listener(pos: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3) {
    if (!ac) return; const l = ac.listener, t = ac.currentTime;
    if (l.positionX) { l.positionX.setValueAtTime(pos.x, t); l.positionY.setValueAtTime(pos.y, t); l.positionZ.setValueAtTime(pos.z, t); l.forwardX.setValueAtTime(fwd.x, t); l.forwardY.setValueAtTime(fwd.y, t); l.forwardZ.setValueAtTime(fwd.z, t); l.upX.setValueAtTime(up.x, t); l.upY.setValueAtTime(up.y, t); l.upZ.setValueAtTime(up.z, t); }
  },
  /** A star rings from its direction. Hot stars ring high, cool stars low. */
  star(pos: THREE.Vector3, tempK: number, gain = 0.09) { const f = 180 * Math.pow(Math.min(30000, Math.max(2800, tempK)) / 2800, 0.95); bell(pos, quantize(f), gain, 4.5); },
  note(pos: THREE.Vector3, freq: number, gain = 0.1) { bell(pos, quantize(freq), gain, 3.5); },
  tick: () => { if (!ac || muted) return; const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 2200; g.gain.setValueAtTime(0.025, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05); o.connect(g).connect(dry); o.start(t); o.stop(t + 0.06); },
  lock: () => {},
  trace: () => { if (!ac || muted) return; const a = ac, t = a.currentTime, o = a.createOscillator(), g = a.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(900, t + 1.2); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4); o.connect(g); g.connect(wet); g.connect(dry); o.start(t); o.stop(t + 1.5); },
  open: () => { if (!ac || muted) return; const a = ac, t = a.currentTime; for (const [f, d] of [[hz(62), 0], [hz(69), 0.08], [hz(74), 0.16]]) { const o = a.createOscillator(), g = a.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.04, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 1.6); o.connect(g); g.connect(wet); g.connect(dry); o.start(t + d); o.stop(t + d + 1.7); } },
  /** A deep swell for the "bring it closer" moment: noise sweeping open over a rising sub tone. */
  swell: () => { if (!ac || muted) return; const a = ac, t = a.currentTime;
    const len = a.sampleRate * 3, b = a.createBuffer(1, len, a.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = a.createBufferSource(); src.buffer = b; const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 4; lp.frequency.setValueAtTime(150, t); lp.frequency.exponentialRampToValueAtTime(2400, t + 1.6); lp.frequency.exponentialRampToValueAtTime(300, t + 2.9);
    const g = a.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 1.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.9);
    src.connect(lp).connect(g); g.connect(wet); g.connect(dry); src.start(t); src.stop(t + 3);
    const o = a.createOscillator(), og = a.createGain(); o.frequency.setValueAtTime(41, t); o.frequency.exponentialRampToValueAtTime(55, t + 2); og.gain.setValueAtTime(0, t); og.gain.linearRampToValueAtTime(0.22, t + 1.4); og.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    o.connect(og); og.connect(dry); og.connect(wet); o.start(t); o.stop(t + 4.1); },
  close: () => { if (!ac || muted) return; const a = ac, t = a.currentTime, o = a.createOscillator(), g = a.createGain(); o.frequency.setValueAtTime(660, t); o.frequency.exponentialRampToValueAtTime(330, t + 0.3); g.gain.setValueAtTime(0.03, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4); o.connect(g); g.connect(wet); o.start(t); o.stop(t + 0.45); },
};
