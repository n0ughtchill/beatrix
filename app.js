// Beatrix — a tiny step-sequencer drum machine.
// Timing uses a lookahead scheduler: a JS timer queues steps slightly ahead
// of time, and the Web Audio clock decides exactly when they sound.

const STEPS = 16; // one bar of 16th notes
const ACCENT_VELOCITY = 1.5; // louder hit for accented steps

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

let ctx = null;
let master = null;
let noiseBuffer = null;
const trackGains = {};
const volumes = {};
const knobValues = {}; // per-track knob positions, "voiceId:key" -> 0..100

// 0..1 value of a per-voice knob (falls back to the midpoint).
const paramValue = (id, key) => (knobValues[`${id}:${key}`] ?? 50) / 100;

// Map a knob to an arbitrary range. Ranges are chosen so the midpoint
// reproduces the voice's original fixed value.
const mapParam = (id, key, min, max) => min + paramValue(id, key) * (max - min);

const volumeOf = (id) => volumes[id] ?? 0.8;

// Master effect knob positions (0..100), applied to the master chain.
const masterFx = { comp: 30, dist: 0 };
let compressor = null;
let distortion = null;

function ensureContext() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  ctx = new (window.AudioContext || window.webkitAudioContext)();

  master = ctx.createGain();
  master.gain.value = 0.9;

  // Master chain: distortion into a compressor (which also limits peaks).
  distortion = ctx.createWaveShaper();
  distortion.oversample = '4x';
  compressor = ctx.createDynamicsCompressor();
  compressor.knee.value = 10;
  master.connect(distortion).connect(compressor).connect(ctx.destination);
  applyMasterFx();

  noiseBuffer = makeNoiseBuffer(ctx);
  VOICES.forEach((voice) => getTrackGain(voice.id));
}

// Soft-clip curve: 0 is transparent, higher values drive it harder.
function distortionCurve(amount) {
  const drive = amount * 8;
  const samples = 1024;
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = drive < 0.01 ? x : Math.tanh(drive * x) / norm;
  }
  return curve;
}

function applyMasterFx() {
  if (!ctx) return;
  const comp = masterFx.comp / 100;
  compressor.threshold.value = -comp * 50;
  compressor.ratio.value = 1 + comp * 12;
  distortion.curve = distortionCurve(masterFx.dist / 100);
}

function getTrackGain(id) {
  if (!trackGains[id]) {
    const gain = ctx.createGain();
    gain.gain.value = volumeOf(id);
    gain.connect(master);
    trackGains[id] = gain;
  }
  return trackGains[id];
}

// Play a voice at a velocity: accents go through a boost gain.
function playVoice(voice, velocity, time) {
  const out = getTrackGain(voice.id);
  if (velocity === 1) {
    voice.sound(time, out);
    return;
  }
  const boost = ctx.createGain();
  boost.gain.value = velocity;
  boost.connect(out);
  voice.sound(time, boost);
}

function makeNoiseBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

// -- synthesized voices ------------------------------------------------------

function playKick(time, out) {
  const attack = paramValue('kick', 'attack');
  const startHz = mapParam('kick', 'tune', 80, 240);
  const endHz = mapParam('kick', 'tune', 25, 65);
  const decayTime = mapParam('kick', 'decay', 0.05, 0.75);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  // Tune shifts the whole pitch sweep.
  osc.frequency.setValueAtTime(startHz, time);
  osc.frequency.exponentialRampToValueAtTime(endHz, time + 0.12);

  gain.gain.setValueAtTime(1, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decayTime);

  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + decayTime + 0.05);

  // Attack: a short noise transient, louder and snappier as the knob rises.
  const clickLevel = attack * 0.5;
  if (clickLevel > 0.005) {
    const clickLength = mapParam('kick', 'attack', 0.006, 0.03);
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1500;
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(clickLevel, time);
    clickGain.gain.exponentialRampToValueAtTime(0.001, time + clickLength);
    noise.connect(hp).connect(clickGain).connect(out);
    noise.start(time);
    noise.stop(time + clickLength + 0.01);
  }
}

function playSnare(time, out) {
  const hpHz = mapParam('snare', 'tune', 600, 2200);
  const noiseDecay = mapParam('snare', 'decay', 0.06, 0.3);
  const snapHz = mapParam('snare', 'tune', 140, 240);
  const snapDecay = mapParam('snare', 'decay', 0.04, 0.2);

  // Noise body
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = hpHz;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.7, time);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + noiseDecay);
  noise.connect(hp).connect(noiseGain).connect(out);
  noise.start(time);
  noise.stop(time + noiseDecay + 0.02);

  // Tonal snap
  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(snapHz, time);
  osc.frequency.exponentialRampToValueAtTime(snapHz * 0.63, time + 0.08);
  oscGain.gain.setValueAtTime(0.5, time);
  oscGain.gain.exponentialRampToValueAtTime(0.001, time + snapDecay);
  osc.connect(oscGain).connect(out);
  osc.start(time);
  osc.stop(time + snapDecay + 0.03);
}

function playToms(time, out) {
  const startHz = mapParam('toms', 'tune', 60, 240);
  const decay = mapParam('toms', 'decay', 0.14, 0.5);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(startHz, time);
  osc.frequency.exponentialRampToValueAtTime(startHz * 0.5, time + Math.min(0.22, decay * 0.7));
  gain.gain.setValueAtTime(0.9, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + decay + 0.03);
}

function playRimshot(time, out) {
  const oscHz = mapParam('rimshot', 'tune', 400, 1240);
  const bandHz = mapParam('rimshot', 'tune', 2000, 4000);
  const oscDecay = mapParam('rimshot', 'decay', 0.01, 0.05);
  const noiseDecay = mapParam('rimshot', 'decay', 0.02, 0.08);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(oscHz, time);
  gain.gain.setValueAtTime(0.7, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + oscDecay);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + oscDecay + 0.01);

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = bandHz;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.45, time);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + noiseDecay);
  noise.connect(band).connect(noiseGain).connect(out);
  noise.start(time);
  noise.stop(time + noiseDecay + 0.01);
}

function playClap(time, out) {
  const bandHz = mapParam('clap', 'tune', 700, 1500);
  const tail = mapParam('clap', 'decay', 0.02, 0.3);

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = bandHz;
  bp.Q.value = 1.4;
  bp.connect(out);

  // Three quick bursts plus a short tail reads as a hand clap.
  [0, 0.012, 0.024].forEach((offset, i) => {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const gain = ctx.createGain();
    const decay = i === 2 ? tail : 0.012;
    gain.gain.setValueAtTime(0.6, time + offset);
    gain.gain.exponentialRampToValueAtTime(0.001, time + offset + decay);
    noise.connect(gain).connect(bp);
    noise.start(time + offset);
    noise.stop(time + offset + decay + 0.02);
  });
}

// Shared high-passed noise envelope for hats and cymbals.
function playNoise(time, out, { frequency, gain, decay, loop = false }) {
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  noise.loop = loop;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = frequency;
  const env = ctx.createGain();
  env.gain.setValueAtTime(gain, time);
  env.gain.exponentialRampToValueAtTime(0.001, time + decay);
  noise.connect(hp).connect(env).connect(out);
  noise.start(time);
  noise.stop(time + decay + 0.02);
}

function playCrash(time, out) {
  playNoise(time, out, {
    frequency: mapParam('crash', 'tune', 2000, 7000),
    gain: 0.5,
    decay: mapParam('crash', 'decay', 0.4, 2.0),
    loop: true,
  });
}

function playRide(time, out) {
  const decay = mapParam('ride', 'decay', 0.3, 0.9);
  playNoise(time, out, {
    frequency: mapParam('ride', 'tune', 4500, 8500),
    gain: 0.22,
    decay,
    loop: true,
  });

  // Bell ping on top of the wash.
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'square';
  osc.frequency.value = mapParam('ride', 'tune', 1600, 2600);
  gain.gain.setValueAtTime(0.08, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + decay * 0.4);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + decay * 0.4 + 0.03);
}

function playCowbell(time, out) {
  const tune = paramValue('cowbell', 'tune');
  const decay = mapParam('cowbell', 'decay', 0.08, 0.28);

  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 600 + tune * 400;
  band.Q.value = 1.5;
  band.connect(out);

  // The classic two-square-wave clank.
  [540, 800].forEach((base) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = base * (0.75 + tune * 0.5);
    gain.gain.setValueAtTime(0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + decay);
    osc.connect(gain).connect(band);
    osc.start(time);
    osc.stop(time + decay + 0.04);
  });
}

function playHatOpen(time, out) {
  playNoise(time, out, {
    frequency: mapParam('hat-open', 'tune', 3000, 9000),
    gain: 0.3,
    decay: mapParam('hat-open', 'decay', 0.15, 0.55),
    loop: true,
  });
}

function playHatClosed(time, out) {
  playNoise(time, out, {
    frequency: mapParam('hat-closed', 'tune', 4000, 10000),
    gain: 0.35,
    decay: mapParam('hat-closed', 'decay', 0.02, 0.1),
  });
}

// ---------------------------------------------------------------------------
// Voices & pattern
// ---------------------------------------------------------------------------

// `name` is the short row label, `label` is the full name in the voices menu.
const VOICES = [
  { id: 'kick', name: 'Kick', label: 'Bass Drum', sound: playKick },
  { id: 'snare', name: 'Snare', label: 'Snare', sound: playSnare },
  { id: 'toms', name: 'Toms', label: 'Toms', sound: playToms },
  { id: 'rimshot', name: 'Rimshot', label: 'Rimshot', sound: playRimshot },
  { id: 'clap', name: 'Clap', label: 'Clap', sound: playClap },
  { id: 'crash', name: 'Crash', label: 'Crash Cymbal', sound: playCrash },
  { id: 'ride', name: 'Ride', label: 'Ride Cymbal', sound: playRide },
  { id: 'cowbell', name: 'Cowbell', label: 'Cowbell', sound: playCowbell },
  { id: 'hat-open', name: 'HH Open', label: 'Hi-hat Open', sound: playHatOpen },
  { id: 'hat-closed', name: 'HH Closed', label: 'Hi-hat Closed', sound: playHatClosed },
];

const voiceById = Object.fromEntries(VOICES.map((v) => [v.id, v]));

const DEFAULT_VOICES = ['kick', 'snare', 'hat-closed', 'clap'];
const activeVoices = new Set(DEFAULT_VOICES);

// Display order of the active tracks; the user can drag tracks to change it.
let trackOrder = VOICES.filter((v) => activeVoices.has(v.id)).map((v) => v.id);

// Step states: 0 = off, 1 = on, 2 = accent.
const pattern = {};
function getPattern(id) {
  if (!pattern[id]) pattern[id] = Array(STEPS).fill(0);
  return pattern[id];
}

// A starter groove so it plays something right away.
[0, 4, 8, 12].forEach((s) => (getPattern('kick')[s] = 1));
[4, 12].forEach((s) => (getPattern('snare')[s] = 1));
for (let s = 0; s < STEPS; s += 2) getPattern('hat-closed')[s] = 1;

const muted = new Set();
const soloed = new Set();

// ---------------------------------------------------------------------------
// Sequencer
// ---------------------------------------------------------------------------

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.1; // seconds

let isPlaying = false;
let bpm = 120;
let currentStep = 0;
let nextNoteTime = 0;
let timerId = null;
const scheduled = []; // { step, time } queued but not yet reached
let playheadStep = -1;
let lastRenderedPlayhead = -2;

const secondsPerStep = () => 60 / bpm / 4;

function isAudible(id) {
  // Solo wins over mute: while anything is soloed, only soloed tracks play.
  return soloed.size > 0 ? soloed.has(id) : !muted.has(id);
}

function scheduleStep(step, time) {
  VOICES.forEach((voice) => {
    if (!activeVoices.has(voice.id)) return;
    if (!isAudible(voice.id)) return;
    const state = getPattern(voice.id)[step];
    if (state > 0) playVoice(voice, state === 2 ? ACCENT_VELOCITY : 1, time);
  });
}

function scheduler() {
  while (nextNoteTime < ctx.currentTime + SCHEDULE_AHEAD) {
    scheduleStep(currentStep, nextNoteTime);
    scheduled.push({ step: currentStep, time: nextNoteTime });
    nextNoteTime += secondsPerStep();
    currentStep = (currentStep + 1) % STEPS;
  }
}

function play() {
  ensureContext();
  isPlaying = true;
  currentStep = 0;
  scheduled.length = 0;
  nextNoteTime = ctx.currentTime + 0.05;
  timerId = setInterval(scheduler, LOOKAHEAD_MS);
  playBtn.classList.add('playing');
  playBtn.setAttribute('aria-label', 'Stop');
}

function stop() {
  isPlaying = false;
  clearInterval(timerId);
  timerId = null;
  scheduled.length = 0;
  playheadStep = -1;
  renderPlayhead();
  playBtn.classList.remove('playing');
  playBtn.setAttribute('aria-label', 'Play');
}

function togglePlay() {
  isPlaying ? stop() : play();
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

const tracksEl = document.getElementById('tracks');
const playBtn = document.getElementById('play');
const bpmInput = document.getElementById('bpm');
const bpmValue = document.getElementById('bpm-value');
const voicesBtn = document.getElementById('voices-btn');
const voicesPanel = document.getElementById('voices-panel');
const voicesGrid = document.getElementById('voices-grid');
const diceBtn = document.getElementById('dice');
const trackRows = {};

// A rotary knob: drag up/down, arrow keys, Home/End, double-click to reset.
function createKnob({ label, ariaLabel, value = 50, min = 0, max = 100, onChange }) {
  const knob = document.createElement('div');
  knob.className = 'knob';

  const dial = document.createElement('div');
  dial.className = 'knob-dial';
  dial.tabIndex = 0;
  dial.setAttribute('role', 'slider');
  dial.setAttribute('aria-label', ariaLabel);
  dial.setAttribute('aria-valuemin', min);
  dial.setAttribute('aria-valuemax', max);
  dial.innerHTML = `
    <svg class="knob-arc" viewBox="0 0 36 36" aria-hidden="true">
      <circle class="arc-bg" cx="18" cy="18" r="15"></circle>
      <circle class="arc-fg" cx="18" cy="18" r="15"></circle>
    </svg>
    <div class="knob-cap"><span class="knob-tick"></span></div>
  `;

  const arc = dial.querySelector('.arc-fg');
  const cap = dial.querySelector('.knob-cap');
  const ARC_LENGTH = 70.69; // 270° of a r=15 circle
  const CIRCUMFERENCE = 94.25;
  let current = value;

  const render = () => {
    const pct = (current - min) / (max - min);
    arc.style.strokeDasharray = `${pct * ARC_LENGTH} ${CIRCUMFERENCE}`;
    cap.style.transform = `rotate(${-135 + pct * 270}deg)`;
    dial.setAttribute('aria-valuenow', Math.round(current));
  };

  const setValue = (v) => {
    current = Math.min(max, Math.max(min, v));
    render();
    if (onChange) onChange(current);
  };

  dial.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dial.focus();
    const startY = e.clientY;
    const startValue = current;

    const move = (ev) => {
      const delta = ((startY - ev.clientY) * (max - min)) / 150;
      setValue(startValue + delta);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      dial.classList.remove('turning');
    };

    dial.classList.add('turning');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });

  dial.addEventListener('keydown', (e) => {
    const step = (max - min) / 20;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      setValue(current + step);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setValue(current - step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setValue(min);
    } else if (e.key === 'End') {
      e.preventDefault();
      setValue(max);
    }
  });

  dial.addEventListener('dblclick', () => setValue(value));

  const labelEl = document.createElement('span');
  labelEl.className = 'knob-label';
  labelEl.textContent = label;

  render();
  knob.append(dial, labelEl);
  return knob;
}

// Master compression and distortion knobs in the transport bar.
function buildMasterFx() {
  const masterFxEl = document.getElementById('master-fx');
  masterFxEl.append(
    createKnob({
      label: 'Comp',
      ariaLabel: 'Master compression',
      value: masterFx.comp,
      onChange: (v) => {
        masterFx.comp = v;
        applyMasterFx();
      },
    }),
    createKnob({
      label: 'Dist',
      ariaLabel: 'Master distortion',
      value: masterFx.dist,
      onChange: (v) => {
        masterFx.dist = v;
        applyMasterFx();
      },
    })
  );
}

function renderStep(el, voice, index, state) {
  el.classList.toggle('active', state === 1);
  el.classList.toggle('accent', state === 2);
  el.dataset.state = ['off', 'on', 'accent'][state];
  el.setAttribute(
    'aria-label',
    `${voice.name} step ${index + 1}${state === 2 ? ' (accent)' : ''}`
  );
}

function buildTrack(voice) {
  const row = document.createElement('div');
  row.className = 'track';
  row.dataset.voice = voice.id;

  const head = document.createElement('div');
  head.className = 'track-head';
  head.title = 'Drag to reorder';

  const grip = document.createElement('span');
  grip.className = 'grip';
  grip.textContent = '⠿';
  grip.setAttribute('aria-hidden', 'true');

  const name = document.createElement('span');
  name.className = 'track-name';
  name.textContent = voice.name;

  const muteBtn = document.createElement('button');
  muteBtn.className = 'mute';
  muteBtn.textContent = 'M';
  muteBtn.title = `Mute ${voice.name}`;
  muteBtn.setAttribute('aria-label', `Mute ${voice.name}`);
  muteBtn.classList.toggle('muted', muted.has(voice.id));
  muteBtn.addEventListener('click', () => {
    muted.has(voice.id) ? muted.delete(voice.id) : muted.add(voice.id);
    muteBtn.classList.toggle('muted', muted.has(voice.id));
  });

  const soloBtn = document.createElement('button');
  soloBtn.className = 'solo';
  soloBtn.textContent = 'S';
  soloBtn.title = `Solo ${voice.name}`;
  soloBtn.setAttribute('aria-label', `Solo ${voice.name}`);
  soloBtn.classList.toggle('soloed', soloed.has(voice.id));
  soloBtn.addEventListener('click', () => {
    soloed.has(voice.id) ? soloed.delete(voice.id) : soloed.add(voice.id);
    soloBtn.classList.toggle('soloed', soloed.has(voice.id));
    updateTrackStates();
  });

  head.append(grip, name, muteBtn, soloBtn);

  const stepsEl = document.createElement('div');
  stepsEl.className = 'steps';

  for (let s = 0; s < STEPS; s++) {
    const stepBtn = document.createElement('button');
    stepBtn.className = 'step' + (s % 4 === 0 ? ' beat' : '');
    stepBtn.dataset.step = s;
    renderStep(stepBtn, voice, s, getPattern(voice.id)[s]);

    const setStep = (state) => {
      const p = getPattern(voice.id);
      if (p[s] === state) return;
      p[s] = state;
      renderStep(stepBtn, voice, s, state);
      if (state > 0) {
        // Preview the hit immediately.
        ensureContext();
        playVoice(voice, state === 2 ? ACCENT_VELOCITY : 1, ctx.currentTime);
      }
    };

    // Press cycles off -> on -> accent and paints neighbours while dragging.
    stepBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const state = (getPattern(voice.id)[s] + 1) % 3;
      setStep(state);
      startPaint(e, state);
    });

    // Keyboard activation still arrives as a click (no pointer involved).
    stepBtn.addEventListener('click', (e) => {
      if (e.detail !== 0 || e.pointerType) return;
      setStep((getPattern(voice.id)[s] + 1) % 3);
    });

    stepsEl.append(stepBtn);
  }

  const knobs = document.createElement('div');
  knobs.className = 'knobs';
  knobs.append(
    createKnob({
      label: 'Vol',
      ariaLabel: `${voice.name} volume`,
      value: volumeOf(voice.id) * 100,
      onChange: (v) => {
        volumes[voice.id] = v / 100;
        if (trackGains[voice.id]) trackGains[voice.id].gain.value = v / 100;
      },
    })
  );

  // Every parameter knob is wired into its voice's synthesis.
  const paramKeys = voice.id === 'kick' ? ['tune', 'attack', 'decay'] : ['tune', 'decay'];
  paramKeys.forEach((key) => {
    knobs.append(
      createKnob({
        label: key === 'attack' ? 'Atk' : key[0].toUpperCase() + key.slice(1),
        ariaLabel: `${voice.name} ${key}`,
        value: knobValues[`${voice.id}:${key}`] ?? 50,
        onChange: (v) => (knobValues[`${voice.id}:${key}`] = v),
      })
    );
  });

  row.append(head, stepsEl, knobs);
  tracksEl.append(row);
  trackRows[voice.id] = row;

  makeDraggable(row, head);
}

// Paint steps while dragging across the grid (across tracks too).
let paintPointer = null;
function startPaint(e, paintState) {
  if (paintPointer !== null) return;
  paintPointer = e.pointerId;

  const paint = (ev) => {
    if (ev.pointerId !== paintPointer) return;
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const target = el && el.closest('.step');
    if (!target) return;
    const row = target.closest('.track');
    if (!row) return;

    const p = getPattern(row.dataset.voice);
    const index = Number(target.dataset.step);
    if (p[index] === paintState) return;
    p[index] = paintState;
    target.classList.toggle('active', paintState === 1);
    target.classList.toggle('accent', paintState === 2);
  };

  const end = () => {
    paintPointer = null;
    window.removeEventListener('pointermove', paint);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };

  window.addEventListener('pointermove', paint);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

// Reorder tracks by dragging their header (works with mouse, pen and touch).
// Listeners live on window: the row moves in the DOM while dragging, which
// drops pointer capture, so it can't keep receiving the events itself.
function makeDraggable(row, head) {
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, input')) return;
    if (e.button !== 0) return;
    e.preventDefault();
    row.classList.add('dragging');
    document.body.classList.add('dragging-track');

    const move = (ev) => {
      const others = [...tracksEl.querySelectorAll('.track')].filter((r) => r !== row);
      const y = ev.clientY;

      for (const other of others) {
        const rect = other.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          if (row.nextElementSibling !== other) tracksEl.insertBefore(row, other);
          return;
        }
      }

      const last = others[others.length - 1];
      if (last && row.previousElementSibling !== last) {
        tracksEl.insertBefore(row, last.nextSibling);
      }
    };

    const end = () => {
      row.classList.remove('dragging');
      document.body.classList.remove('dragging-track');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      trackOrder = [...tracksEl.querySelectorAll('.track')].map((r) => r.dataset.voice);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
}

// Roll a fresh beat: mostly off, some hits, the odd accent.
function randomizeBeat() {
  activeVoices.forEach((id) => {
    const p = getPattern(id);
    for (let s = 0; s < STEPS; s++) {
      const roll = Math.random();
      p[s] = roll < 0.08 ? 2 : roll < 0.38 ? 1 : 0;
    }
  });

  tracksEl.querySelectorAll('.track').forEach((row) => {
    const voice = voiceById[row.dataset.voice];
    const p = getPattern(voice.id);
    row.querySelectorAll('.step').forEach((el, i) => renderStep(el, voice, i, p[i]));
  });
}

function renderTracks() {
  tracksEl.innerHTML = '';
  Object.keys(trackRows).forEach((id) => delete trackRows[id]);
  trackOrder.forEach((id) => buildTrack(voiceById[id]));
  updateTrackStates();
  lastRenderedPlayhead = -2;
  renderPlayhead();
}

// Dim the rows that solo silences.
function updateTrackStates() {
  Object.entries(trackRows).forEach(([id, row]) => {
    row.classList.toggle('dimmed', soloed.size > 0 && !soloed.has(id));
  });
}

function buildVoicesMenu() {
  VOICES.forEach((voice) => {
    const option = document.createElement('label');
    option.className = 'voice-option';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = activeVoices.has(voice.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        activeVoices.add(voice.id);
        if (!trackOrder.includes(voice.id)) trackOrder.push(voice.id);
      } else {
        activeVoices.delete(voice.id);
        trackOrder = trackOrder.filter((id) => id !== voice.id);
        muted.delete(voice.id);
        soloed.delete(voice.id);
      }
      renderTracks();
    });

    const label = document.createElement('span');
    label.textContent = voice.label;

    option.append(checkbox, label);
    voicesGrid.append(option);
  });
}

function renderPlayhead() {
  if (playheadStep === lastRenderedPlayhead) return;
  document.querySelectorAll('.step.playhead').forEach((el) => el.classList.remove('playhead'));
  if (playheadStep >= 0) {
    document
      .querySelectorAll(`.step[data-step="${playheadStep}"]`)
      .forEach((el) => el.classList.add('playhead'));
  }
  lastRenderedPlayhead = playheadStep;
}

// Keep the playhead in sync with the audio clock.
function draw() {
  if (isPlaying && ctx) {
    const now = ctx.currentTime;
    while (scheduled.length && scheduled[0].time <= now) {
      playheadStep = scheduled.shift().step;
    }
    renderPlayhead();
  }
  requestAnimationFrame(draw);
}

// ---------------------------------------------------------------------------
// Wiring & start
// ---------------------------------------------------------------------------

playBtn.addEventListener('click', togglePlay);
diceBtn.addEventListener('click', randomizeBeat);

bpmInput.addEventListener('input', () => {
  bpm = Number(bpmInput.value);
  bpmValue.textContent = bpm;
});

voicesBtn.addEventListener('click', () => {
  const open = voicesPanel.hidden;
  voicesPanel.hidden = !open;
  voicesBtn.setAttribute('aria-expanded', String(open));
});

document.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !voicesPanel.hidden) {
    voicesPanel.hidden = true;
    voicesBtn.setAttribute('aria-expanded', 'false');
    return;
  }
  if (e.code !== 'Space') return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON') return;
  e.preventDefault();
  togglePlay();
});

buildVoicesMenu();
buildMasterFx();
renderTracks();
requestAnimationFrame(draw);
