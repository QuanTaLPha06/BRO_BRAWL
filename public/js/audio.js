// Bro Brawl announcer (Web Speech API) + synthesized SFX (Web Audio API).
// Zero API keys, zero external audio files. Never throws if browser audio is unavailable.

const THROTTLE_MS = 1500;
const ALWAYS_PLAY = new Set(['ko', 'victory']);

const LINES = {
  matchStart: [
    'WELCOME TO BRO BRAWL!',
    'TWO BROS ENTER, ONE BRO LEAVES!',
    'STEP INTO THE ARENA! TIME TO BRAWL!',
  ],
  go: [
    'FIGHT!',
    'BRAWL!',
    'LET IT RIP!',
  ],
  firstHit: [
    'AND THE FIRST HIT CONNECTS!',
    'FIRST BLOOD! WELL, FIRST BONK!',
    'RIGHT OUT OF THE GATE!',
  ],
  lowHealth: [
    'BRO, YOU ARE ONE HIT AWAY!',
    'DANGER ZONE! HANG ON!',
    'RUNNING ON PURE VIBES AND ONE HP!',
  ],
  special: [
    'WHAT WAS THAT?!',
    'OH! SPECIAL ATTACK INCOMING!',
    'SHOWTIME! HUGE MOVE!',
  ],
  ko: [
    'SOMEONE CALL THEIR MOTHER!',
    'KNOCKOUT! ABSOLUTELY DELETED!',
    'K O! SENT STRAIGHT TO THE LOBBY!',
  ],
  victory: [
    'THE ULTIMATE BRO HAS BEEN CROWNED!',
    'VICTORY! UNDISPUTED ARENA CHAMPION!',
    'W SECURED! BOW DOWN TO THE CHAMP!',
  ],
  defeat: [
    'TOUGH LOSS! RUN IT BACK!',
    'DEFEAT! SHAKE IT OFF, BRO!',
    'DOWN, NOT OUT! REMATCH TIME!',
  ],
  draw: [
    'IT IS A DRAW! UNBELIEVABLE!',
    'DOUBLE CHAOS! NOBODY BACKED DOWN!',
    'A DEAD HEAT! RUN IT AGAIN!',
  ],
  chaos_lowgrav: [
    'GRAVITY HAS LEFT THE CHAT!',
    'MOON MODE ACTIVATED! JUMP!',
    'LOW GRAVITY! WATCH THE SKIES!',
  ],
  chaos_surge: [
    'POWER SURGE! EVERY HIT HURTS MORE!',
    'OVERDRIVE! DAMAGE THROUGH THE ROOF!',
    'CHAOS SURGE! DO NOT GET HIT!',
  ],
  comeback: [
    'STOP EVERYTHING! IS THAT A COMEBACK?!',
    'OH NO! THE TABLES ARE TURNING!',
    'BRO JUST WOKE UP! MASSIVE COMEBACK!',
  ],
  swarmHandoff: [
    (agent) => `SWARM HANDOFF! ${agent} TAKES CONTROL!`,
    (agent) => `${agent} JUST TAGGED IN! WATCH OUT!`,
    (agent) => `NEW BRAIN ONLINE: ${agent}!`,
  ],
};

let muted = false;
let audioCtx = null;
let noiseBuffer = null;
let lastAnnounceAt = 0;

function getSynth() {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
      return window.speechSynthesis;
    }
  } catch { /* unavailable */ }
  return null;
}

function getAudioContext() {
  try {
    if (audioCtx) return audioCtx;
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
    return audioCtx;
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.6);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuffer = buffer;
  return buffer;
}

function pickLine(event, data) {
  const pool = LINES[event];
  if (!pool || pool.length === 0) return null;
  const choice = pool[Math.floor(Math.random() * pool.length)];
  if (typeof choice === 'function') {
    const agent = String((data && data.agent) || 'SWARM AGENT')
      .replace(/[^\w \-.]/g, '')
      .trim()
      .slice(0, 28)
      .toUpperCase() || 'SWARM AGENT';
    return choice(agent);
  }
  return choice;
}

function pickVoice(synth) {
  try {
    const voices = synth.getVoices ? synth.getVoices() : [];
    if (!voices || voices.length === 0) return null;
    const english = voices.filter((v) => /^en/i.test(v.lang || ''));
    if (english.length === 0) return null;
    return (
      english.find((v) => /google|david|mark|alex|daniel|fred/i.test(v.name || '')) ||
      english[0]
    );
  } catch {
    return null;
  }
}

/**
 * Unlock/resume Web Audio on the first user gesture. Never throws.
 */
export function unlockAudio() {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      const maybePromise = ctx.resume();
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
      }
    }
    const synth = getSynth();
    if (synth && typeof synth.getVoices === 'function') {
      synth.getVoices();
    }
  } catch { /* ignore */ }
}

/**
 * Mute or unmute both announcer speech and synthesized SFX.
 */
export function setMuted(value) {
  muted = Boolean(value);
  if (muted) {
    try {
      const synth = getSynth();
      if (synth) synth.cancel();
    } catch { /* ignore */ }
  }
}

/**
 * Speak an energetic announcer line for a game event.
 * Cancels overlapping lines and throttles to 1 line per 1.5s (except "ko" and "victory").
 */
export function announce(event, data) {
  try {
    const line = pickLine(event, data);
    if (!line) return null;
    if (muted) return line;

    const now = Date.now();
    const force = ALWAYS_PLAY.has(event);
    if (!force && now - lastAnnounceAt < THROTTLE_MS) {
      return null;
    }

    const synth = getSynth();
    if (!synth || typeof window === 'undefined' || typeof window.SpeechSynthesisUtterance !== 'function') {
      return line;
    }

    lastAnnounceAt = now;
    synth.cancel();

    const utter = new window.SpeechSynthesisUtterance(line);
    utter.rate = event === 'ko' || event === 'victory' ? 1.1 : 1.18;
    utter.pitch = event === 'ko' ? 0.96 : event === 'victory' ? 1.18 : 1.1;
    utter.volume = 1;
    const voice = pickVoice(synth);
    if (voice) utter.voice = voice;

    synth.speak(utter);
    return line;
  } catch {
    return null;
  }
}

// ---------- Web Audio SFX helpers ----------

function playTone(ctx, { type = 'sine', startFreq, endFreq, duration = 0.12, gain = 0.18, delay = 0 }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, t0);
  if (endFreq !== undefined && endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
  }

  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.linearRampToValueAtTime(gain, t0 + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function playNoise(ctx, { filterType = 'bandpass', startFreq = 1200, endFreq = 400, q = 1.2, duration = 0.12, gain = 0.18, delay = 0 }) {
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(startFreq, t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
  filter.Q.setValueAtTime(q, t0);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.linearRampToValueAtTime(gain, t0 + 0.006);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  src.connect(filter);
  filter.connect(amp);
  amp.connect(ctx.destination);
  src.start(t0);
  src.stop(t0 + duration + 0.02);
}

/**
 * Play a synthesized sound effect by name:
 * hit, heavy, whoosh, projectile, shield, jump, countdown, go, ui_click, ko
 */
export function sfx(name) {
  if (muted) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }

    switch (name) {
      case 'hit':
        playTone(ctx, { type: 'triangle', startFreq: 210, endFreq: 55, duration: 0.1, gain: 0.28 });
        playNoise(ctx, { filterType: 'bandpass', startFreq: 1800, endFreq: 450, q: 1.0, duration: 0.075, gain: 0.18 });
        break;

      case 'heavy':
        playTone(ctx, { type: 'sawtooth', startFreq: 140, endFreq: 34, duration: 0.26, gain: 0.26 });
        playTone(ctx, { type: 'sine', startFreq: 95, endFreq: 28, duration: 0.3, gain: 0.3 });
        playNoise(ctx, { filterType: 'lowpass', startFreq: 1100, endFreq: 180, q: 0.8, duration: 0.22, gain: 0.24 });
        break;

      case 'whoosh':
        playNoise(ctx, { filterType: 'bandpass', startFreq: 320, endFreq: 1650, q: 2.0, duration: 0.16, gain: 0.16 });
        break;

      case 'projectile':
        playTone(ctx, { type: 'sawtooth', startFreq: 920, endFreq: 220, duration: 0.18, gain: 0.13 });
        playTone(ctx, { type: 'sine', startFreq: 1200, endFreq: 360, duration: 0.12, gain: 0.08 });
        break;

      case 'shield':
        playTone(ctx, { type: 'sine', startFreq: 420, endFreq: 840, duration: 0.22, gain: 0.15 });
        playTone(ctx, { type: 'triangle', startFreq: 630, endFreq: 1260, duration: 0.26, gain: 0.08, delay: 0.02 });
        break;

      case 'jump':
        playTone(ctx, { type: 'sine', startFreq: 190, endFreq: 470, duration: 0.14, gain: 0.15 });
        break;

      case 'countdown':
        playTone(ctx, { type: 'square', startFreq: 440, endFreq: 430, duration: 0.14, gain: 0.1 });
        break;

      case 'go':
        playTone(ctx, { type: 'sawtooth', startFreq: 523.25, endFreq: 523.25, duration: 0.11, gain: 0.14 });
        playTone(ctx, { type: 'sawtooth', startFreq: 659.25, endFreq: 659.25, duration: 0.11, gain: 0.14, delay: 0.07 });
        playTone(ctx, { type: 'sawtooth', startFreq: 1046.5, endFreq: 1046.5, duration: 0.34, gain: 0.16, delay: 0.14 });
        break;

      case 'ui_click':
        playTone(ctx, { type: 'triangle', startFreq: 760, endFreq: 520, duration: 0.045, gain: 0.1 });
        break;

      case 'ko':
        playTone(ctx, { type: 'sawtooth', startFreq: 260, endFreq: 36, duration: 0.55, gain: 0.24 });
        playTone(ctx, { type: 'sine', startFreq: 120, endFreq: 28, duration: 0.6, gain: 0.32 });
        playNoise(ctx, { filterType: 'lowpass', startFreq: 1400, endFreq: 120, q: 0.7, duration: 0.45, gain: 0.26 });
        playTone(ctx, { type: 'triangle', startFreq: 520, endFreq: 180, duration: 0.28, gain: 0.14, delay: 0.08 });
        break;

      default:
        break;
    }
  } catch { /* ignore */ }
}
