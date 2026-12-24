// Beatrix — a tiny step-sequencer drum machine.
// Timing uses a lookahead scheduler: a JS timer queues steps slightly ahead
// of time, and the Web Audio clock decides exactly when they sound.

const STEPS = 16; // one bar of 16th notes

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

let ctx = null;
let master = null;
let noiseBuffer = null;
const trackGains = {};
const volumes = {};

const volumeOf = (id) => volumes[id] ?? 0.8;

function ensureContext() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  ctx = new (window.AudioContext || window.webkitAudioContext)();

  master = ctx.createGain();
  master.gain.value = 0.9;

  // Soft limiter so stacked hits don't clip.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 10;
  limiter.ratio.value = 6;
  master.connect(limiter).connect(ctx.destination);

  noiseBuffer = makeNoiseBuffer(ctx);
  VOICES.forEach((voice) => getTrackGain(voice.id));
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

function makeNoiseBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

// -- synthesized voices ------------------------------------------------------

function playKick(time, out) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(160, time);
  osc.frequency.exponentialRampToValueAtTime(45, time + 0.12);
  gain.gain.setValueAtTime(1, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.4);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + 0.45);
}

function playSnare(time, out) {
  // Noise body
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1400;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.7, time);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
  noise.connect(hp).connect(noiseGain).connect(out);
  noise.start(time);
  noise.stop(time + 0.2);

  // Tonal snap
  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(190, time);
  osc.frequency.exponentialRampToValueAtTime(120, time + 0.08);
  oscGain.gain.setValueAtTime(0.5, time);
  oscGain.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
  osc.connect(oscGain).connect(out);
  osc.start(time);
  osc.stop(time + 0.15);
}

function playToms(time, out) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, time);
  osc.frequency.exponentialRampToValueAtTime(75, time + 0.22);
  gain.gain.setValueAtTime(0.9, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.32);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + 0.35);
}

function playRimshot(time, out) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(820, time);
  gain.gain.setValueAtTime(0.7, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + 0.04);

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 3000;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.45, time);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
  noise.connect(band).connect(noiseGain).connect(out);
  noise.start(time);
  noise.stop(time + 0.06);
}

function playClap(time, out) {
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1100;
  bp.Q.value = 1.4;
  bp.connect(out);

  // Three quick bursts plus a short tail reads as a hand clap.
  [0, 0.012, 0.024].forEach((offset, i) => {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const gain = ctx.createGain();
    const decay = i === 2 ? 0.16 : 0.012;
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
  playNoise(time, out, { frequency: 4500, gain: 0.5, decay: 1.2, loop: true });
}

function playRide(time, out) {
  playNoise(time, out, { frequency: 6500, gain: 0.22, decay: 0.6, loop: true });

  // Bell ping on top of the wash.
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'square';
  osc.frequency.value = 2100;
  gain.gain.setValueAtTime(0.08, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
  osc.connect(gain).connect(out);
  osc.start(time);
  osc.stop(time + 0.25);
}

function playCowbell(time, out) {
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 800;
  band.Q.value = 1.5;
  band.connect(out);

  // The classic two-square-wave clank.
  [540, 800].forEach((frequency) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.3, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    osc.connect(gain).connect(band);
    osc.start(time);
    osc.stop(time + 0.22);
  });
}

function playHatOpen(time, out) {
  playNoise(time, out, { frequency: 6000, gain: 0.3, decay: 0.35, loop: true });
}

function playHatClosed(time, out) {
  playNoise(time, out, { frequency: 7000, gain: 0.35, decay: 0.06 });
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

const pattern = {};
function getPattern(id) {
  if (!pattern[id]) pattern[id] = Array(STEPS).fill(false);
  return pattern[id];
}

// A starter groove so it plays something right away.
[0, 4, 8, 12].forEach((s) => (getPattern('kick')[s] = true));
[4, 12].forEach((s) => (getPattern('snare')[s] = true));
for (let s = 0; s < STEPS; s += 2) getPattern('hat-closed')[s] = true;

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
    if (getPattern(voice.id)[step] && isAudible(voice.id)) {
      voice.sound(time, getTrackGain(voice.id));
    }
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
  playBtn.textContent = 'Stop';
  playBtn.classList.add('playing');
}

function stop() {
  isPlaying = false;
  clearInterval(timerId);
  timerId = null;
  scheduled.length = 0;
  playheadStep = -1;
  renderPlayhead();
  playBtn.textContent = 'Play';
  playBtn.classList.remove('playing');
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
const trackRows = {};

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
    stepBtn.setAttribute('aria-label', `${voice.name} step ${s + 1}`);
    stepBtn.classList.toggle('active', getPattern(voice.id)[s]);
    stepBtn.addEventListener('click', () => {
      const p = getPattern(voice.id);
      const on = (p[s] = !p[s]);
      stepBtn.classList.toggle('active', on);
      if (on) {
        // Preview the hit immediately.
        ensureContext();
        voice.sound(ctx.currentTime, getTrackGain(voice.id));
      }
    });
    stepsEl.append(stepBtn);
  }

  const volume = document.createElement('input');
  volume.type = 'range';
  volume.className = 'volume';
  volume.min = 0;
  volume.max = 100;
  volume.value = volumeOf(voice.id) * 100;
  volume.setAttribute('aria-label', `${voice.name} volume`);
  volume.addEventListener('input', () => {
    const value = Number(volume.value) / 100;
    volumes[voice.id] = value;
    if (trackGains[voice.id]) trackGains[voice.id].gain.value = value;
  });

  row.append(head, stepsEl, volume);
  tracksEl.append(row);
  trackRows[voice.id] = row;

  makeDraggable(row, head);
}

// Reorder tracks by dragging their header (works with mouse, pen and touch).
function makeDraggable(row, head) {
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, input')) return;
    if (e.button !== 0) return;
    e.preventDefault();
    row.classList.add('dragging');
    try {
      head.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events have no real pointer to capture; dragging still works.
    }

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
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', end);
      head.removeEventListener('pointercancel', end);
      trackOrder = [...tracksEl.querySelectorAll('.track')].map((r) => r.dataset.voice);
    };

    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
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
renderTracks();
requestAnimationFrame(draw);
