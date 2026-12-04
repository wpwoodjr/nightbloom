// Generative ambient audio: slow evolving pad, sparse chimes, a breath of
// "brush" noise that follows finger speed, and a soft tone on each touch whose
// pitch depends on the stroke's color (darker = lower).
'use strict';

const Sound = (() => {
  let ctx = null, master, padBus, chimeBus, reverbIn, delayIn, noiseGain, noiseFilter;
  let started = false, muted = false;
  const VOLUME = 0.55;
  // When nobody is painting, the music gives way to rustling leaves until the
  // next touch (times are seconds after the last finger lifts):
  //  - as the painting fades to black (CHIMES_FROM..CHIMES_TO), ambient chimes
  //    get IDLE_RARITY times rarer
  //  - later (LEAVES_FROM..LEAVES_TO), the pad drops to IDLE_PAD of its level,
  //    the remaining ambient chimes to IDLE_CHIME of their volume,
  //    and leaves rise to LEAVES_LEVEL
  const CHIMES_FROM = 12, CHIMES_TO = 30, IDLE_RARITY = 5;
  const LEAVES_FROM = 30, LEAVES_TO = 55, IDLE_PAD = 0.1, IDLE_CHIME = 0.5;
  const PAD_LEVEL = 0.2, LEAVES_LEVEL = 1.5;
  const LEAVES_FADE_OUT = 4; // time constant (s): mostly gone ~9 s after a touch, silent by ~16
  let lastActive = 0, idleWas = 0, leaves = null, noiseBuf = null;
  // 0 while painting or recently, easing to 1 between `from` and `to` seconds idle.
  const idleAmount = (from, to) => {
    const x = Math.min(1, Math.max(0, (ctx.currentTime - lastActive - from) / (to - from)));
    return x * x * (3 - 2 * x);
  };

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // D major pentatonic, which sits gently over every chord below.
  const PENTA = [0, 2, 4, 7, 9];
  const scale = (lo, hi) => {
    const out = [];
    for (let m = lo; m <= hi; m++) if (PENTA.includes(((m - 62) % 12 + 12) % 12)) out.push(m);
    return out;
  };
  const TOUCH_SCALE = scale(45, 86);  // touch tones, chosen by color
  const MELODY_SCALE = scale(62, 88); // chimes while painting, chosen by height

  const CHORDS = [
    [38, 50, 57, 64, 66, 69],  // D  add9
    [35, 47, 54, 61, 62, 66],  // Bm add9
    [31, 43, 50, 57, 59, 66],  // G  maj7
    [33, 45, 52, 57, 61, 64],  // A  sus-ish
    [40, 52, 59, 62, 66, 71],  // Em9
  ];
  let chordIdx = 0;

  function impulse(seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  function panner(v) {
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, v)); return p; }
    return ctx.createGain();
  }

  // Build the whole graph at launch, paused: browsers allow creating an audio
  // context before any gesture (it just can't play yet). The slow parts, like
  // the reverb's 6 s impulse, are then ready, so the first touch only has to
  // resume it and its tone already has the full reverb.
  function build() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    // Some browsers let it run without a gesture; keep it quiet until a touch.
    if (ctx.state === 'running') ctx.suspend();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.ratio.value = 3; comp.attack.value = 0.05; comp.release.value = 0.6;
    master = ctx.createGain();
    // Full level at once so the first touch's tone is heard; only the pad fades in.
    master.gain.value = muted ? 0 : VOLUME;
    master.connect(comp).connect(ctx.destination);

    // Long, dark reverb.
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse(6, 3);
    const rvTone = ctx.createBiquadFilter(); rvTone.type = 'lowpass'; rvTone.frequency.value = 4000;
    const rvOut = ctx.createGain(); rvOut.gain.value = 0.8;
    reverbIn = ctx.createGain();
    reverbIn.connect(reverb).connect(rvTone).connect(rvOut).connect(master);

    // Soft feedback echo feeding the reverb.
    delayIn = ctx.createGain();
    const delay = ctx.createDelay(2); delay.delayTime.value = 0.62;
    const fb = ctx.createGain(); fb.gain.value = 0.38;
    const dTone = ctx.createBiquadFilter(); dTone.type = 'lowpass'; dTone.frequency.value = 2200;
    delayIn.connect(delay).connect(dTone).connect(fb).connect(delay);
    dTone.connect(reverbIn);
    const dOut = ctx.createGain(); dOut.gain.value = 0.25; dTone.connect(dOut).connect(master);

    // Pad bus with a slowly breathing lowpass.
    padBus = ctx.createGain(); padBus.gain.value = 0; // fades in on start()
    const padLP = ctx.createBiquadFilter(); padLP.type = 'lowpass'; padLP.frequency.value = 650; padLP.Q.value = 0.8;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.045;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 320;
    lfo.connect(lfoAmt).connect(padLP.frequency); lfo.start();
    padBus.connect(padLP);
    padLP.connect(master);
    const padSend = ctx.createGain(); padSend.gain.value = 0.7; padLP.connect(padSend).connect(reverbIn);

    chimeBus = ctx.createGain(); chimeBus.gain.value = 0.5;
    chimeBus.connect(master); chimeBus.connect(reverbIn); chimeBus.connect(delayIn);

    // Brush "breath": band-passed noise whose level follows painting speed.
    const nbuf = noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nbuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = nbuf; noise.loop = true;
    noiseFilter = ctx.createBiquadFilter(); noiseFilter.type = 'bandpass'; noiseFilter.frequency.value = 800; noiseFilter.Q.value = 1.4;
    noiseGain = ctx.createGain(); noiseGain.gain.value = 0;
    noise.connect(noiseFilter).connect(noiseGain);
    noiseGain.connect(master); noiseGain.connect(reverbIn);
    noise.start();

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) ctx.suspend(); else if (started && !muted) ctx.resume();
    });
  }
  // Just after the page has painted, so it doesn't hold up the first frame.
  window.addEventListener('load', () => setTimeout(build, 100));

  // On a touch: resume the context. A touch's pointerdown doesn't count as a
  // user gesture on Android, so this can fail then; main.js calls it again on
  // pointerup, and anything scheduled in between plays as soon as it resumes.
  // iPhone/iPad (Safari's Audio Session API): play as media, so Silent mode
  // doesn't mute it. (Safari's default for Web Audio is "ambient", which the
  // silent switch mutes.) Switching stops the user's own music, so only when
  // our sound is about to play: on a touch or unmute, never at load or while
  // muted.
  function usePlayback() {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
      try { navigator.audioSession.type = 'playback'; } catch (_) {}
    }
  }

  function start() {
    if (!muted) usePlayback();
    build();
    if (!ctx) return;
    if (ctx.state === 'suspended' && !muted) ctx.resume();
    if (started) return;
    started = true;
    padBus.gain.setTargetAtTime(PAD_LEVEL, ctx.currentTime, 2.5); // slow fade in
    lastActive = ctx.currentTime;
    chordLoop();
    setTimeout(ambientChime, 4000);
    setInterval(idleTick, 250);
  }

  // Rustling leaves: a loop of tiny crackles (dry leaves brushing), denser and
  // louder in gusts, over a soft breathy wind. Built the first time it's needed
  // (the user is idle then, so the brief work goes unnoticed).
  function rustleBuffer(seconds) {
    const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    // Activity rises and falls a few times per loop (whole cycles, so it loops cleanly).
    const ph = [0, 1, 2].map(() => Math.random() * 6.283);
    const activity = (u) => 0.5 + 0.25 * Math.sin(6.283 * u + ph[0]) + 0.15 * Math.sin(6.283 * 3 * u + ph[1]) + 0.1 * Math.sin(6.283 * 7 * u + ph[2]);
    // Each grain is placed somewhere across the stereo field (the same sound in
    // both channels, louder on one side). Separate grains per channel put every
    // crackle hard left or hard right.
    for (let t = 0; ;) {
      const act = activity(t / seconds);
      t += -Math.log(1 - Math.random()) / (24 + 520 * act * act); // grains per second (both sides)
      if (t >= seconds) break;
      const start = Math.floor(t * sr);
      const dur = Math.floor(sr * (0.0015 + 0.02 * Math.random() ** 2));
      const amp = (0.1 + 0.9 * Math.random() ** 3) * (0.3 + 0.7 * act);
      const a = (0.5 + (Math.random() - 0.5) * 0.3) * Math.PI / 2; // pan: near the middle (at most ~4 dB to one side)
      const gl = Math.cos(a) * amp, gr = Math.sin(a) * amp;
      for (let k = 0; k < dur; k++) {
        const x = (Math.random() * 2 - 1) * Math.exp(-5 * k / dur), i = (start + k) % len;
        L[i] += x * gl; R[i] += x * gr;
      }
    }
    for (const d of [L, R]) for (let i = 0, prev = 0; i < len; i++) { const x = d[i]; d[i] = x - 0.5 * prev; prev = x; } // crisp
    return buf;
  }

  function makeLeaves() {
    const level = ctx.createGain(); level.gain.value = 0;   // follows idleness
    const gust = ctx.createGain(); gust.gain.value = 0.6;   // wanders: gusts and lulls
    gust.connect(level);
    level.connect(master);
    const send = ctx.createGain(); send.gain.value = 0.25; level.connect(send).connect(reverbIn);

    const crackle = ctx.createBufferSource(); crackle.buffer = rustleBuffer(9); crackle.loop = true;
    const cHP = ctx.createBiquadFilter(); cHP.type = 'highpass'; cHP.frequency.value = 600;
    const cLP = ctx.createBiquadFilter(); cLP.type = 'lowpass'; cLP.frequency.value = 7000;
    const cGain = ctx.createGain(); cGain.gain.value = 0.35;
    crackle.connect(cHP).connect(cLP).connect(cGain).connect(gust);

    const wind = ctx.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true; wind.playbackRate.value = 0.93;
    const wBP = ctx.createBiquadFilter(); wBP.type = 'bandpass'; wBP.frequency.value = 1100; wBP.Q.value = 0.5;
    const wGain = ctx.createGain(); wGain.gain.value = 0.05;
    wind.connect(wBP).connect(wGain).connect(gust);
    // A low, soft rush under it, following the gusts too (body, not rumble)
    const low = ctx.createBufferSource(); low.buffer = noiseBuf; low.loop = true; low.playbackRate.value = 0.71;
    const lLP = ctx.createBiquadFilter(); lLP.type = 'lowpass'; lLP.frequency.value = 350; lLP.Q.value = 0.6;
    const lHP = ctx.createBiquadFilter(); lHP.type = 'highpass'; lHP.frequency.value = 70;
    const lGain = ctx.createGain(); lGain.gain.value = 0.05;
    low.connect(lHP).connect(lLP).connect(lGain).connect(gust);

    const t = ctx.currentTime;
    crackle.start(t); wind.start(t); low.start(t);
    return { level, gust, wBP, lLP, nextGust: 0 };
  }

  function idleTick() {
    if (ctx.state !== 'running') return;
    const now = ctx.currentTime, s = idleAmount(LEAVES_FROM, LEAVES_TO);
    if (s > 0 && !leaves) leaves = makeLeaves();
    if (Math.abs(s - idleWas) > 0.002) {
      // Drift into the leaves slowly. When a finger lands, the music swells back
      // fairly soon while the leaves fade out gently over several seconds.
      const into = s > idleWas;
      padBus.gain.setTargetAtTime(PAD_LEVEL * (1 - (1 - IDLE_PAD) * s), now, into ? 3 : 1.2);
      if (leaves) leaves.level.gain.setTargetAtTime(LEAVES_LEVEL * s, now, into ? 3 : LEAVES_FADE_OUT);
      idleWas = s;
    }
    if (leaves && s > 0 && now > leaves.nextGust) {
      const g = 0.25 + 0.75 * Math.random() ** 1.5;
      leaves.gust.gain.setTargetAtTime(g, now, 0.7 + Math.random() * 1.5);
      leaves.wBP.frequency.setTargetAtTime(800 + g * 900, now, 1.5);
      leaves.lLP.frequency.setTargetAtTime(250 + g * 250, now, 1.5);
      leaves.nextGust = now + 1.2 + Math.random() * 4;
    }
  }

  function playChord(notes, hold) {
    const t = ctx.currentTime + 0.05;
    const level = 0.45 / notes.length;
    notes.forEach((m, i) => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + 5);
      g.gain.setValueAtTime(level, t + hold);
      g.gain.linearRampToValueAtTime(0, t + hold + 8);
      const p = panner((i / (notes.length - 1)) * 1.2 - 0.6);
      g.connect(p).connect(padBus);
      for (const [type, det, amp] of [['sine', 0, 1], ['triangle', 7, 0.5], ['triangle', -7, 0.5]]) {
        const o = ctx.createOscillator(); o.type = type;
        o.frequency.value = mtof(m);
        o.detune.value = det + (Math.random() - 0.5) * 4;
        const a = ctx.createGain(); a.gain.value = amp;
        o.connect(a).connect(g);
        o.start(t); o.stop(t + hold + 8.5);
      }
    });
  }

  // While the context is suspended (screen off, app hidden) its clock stands
  // still, but these timers keep firing in the background. Notes scheduled
  // then would all start together on resume: dozens of voices at once, which
  // crackled on a Googlebook. So skip them, and check again shortly.
  function chordLoop() {
    if (ctx.state !== 'running') { setTimeout(chordLoop, 1000); return; }
    const hold = 14 + Math.random() * 6;
    playChord(CHORDS[chordIdx], hold);
    chordIdx = (chordIdx + 1 + (Math.random() < 0.3 ? 1 : 0)) % CHORDS.length;
    setTimeout(chordLoop, hold * 1000);
  }

  // FM bell. brightness 0..1 controls how glassy the attack is.
  function chime(midi, vel, pan, brightness = 0.5, length = 4, delay = 0) {
    if (!started) return;
    const t = ctx.currentTime + 0.01 + delay, f = mtof(midi);
    const car = ctx.createOscillator(); car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.frequency.value = f * 3.5;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(f * (0.2 + 1.3 * brightness), t);
    mg.gain.exponentialRampToValueAtTime(f * 0.005, t + 1.2);
    mod.connect(mg).connect(car.frequency);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(vel, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t + length);
    car.connect(env).connect(panner(pan)).connect(chimeBus);
    car.start(t); mod.start(t); car.stop(t + length + 0.1); mod.stop(t + length + 0.1);
  }

  function ambientChime() {
    // Chimes still tick every 2.5-8.5 s but mostly stay silent when idle, so
    // they come back within a few seconds of the next touch.
    const chance = 1 / (1 + (IDLE_RARITY - 1) * idleAmount(CHIMES_FROM, CHIMES_TO));
    if (!muted && ctx.state === 'running' && Math.random() < chance) {
      const chord = CHORDS[(chordIdx + CHORDS.length - 1) % CHORDS.length];
      const m = chord[1 + Math.floor(Math.random() * (chord.length - 1))] + 12 * (1 + Math.floor(Math.random() * 2));
      const quiet = 1 - (1 - IDLE_CHIME) * idleAmount(LEAVES_FROM, LEAVES_TO);
      chime(m, (0.06 + Math.random() * 0.08) * quiet, Math.random() * 1.4 - 0.7, 0.25, 5);
    }
    setTimeout(ambientChime, 2500 + Math.random() * 6000);
  }

  // Soft tone when a finger lands. Darker colors -> lower notes, hue picks the
  // scale degree, saturation adds a bit of glassiness to the attack.
  function touch(x, rgb, hue, sat) {
    // (Not while muted: the context sleeps then, and tones would queue up and
    // all play together on unmute.)
    if (!started || muted) return;
    const lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]; // ~0.1..1
    const octaves = Math.floor(TOUCH_SCALE.length / 5);
    const oct = Math.min(octaves - 1, Math.floor(Math.max(0, (lum - 0.08) / 0.92) * octaves));
    const degree = Math.floor(((hue % 1) + 1) % 1 * 5);
    const midi = TOUCH_SCALE[Math.min(TOUCH_SCALE.length - 1, oct * 5 + degree)];
    const pan = x * 1.6 - 0.8;
    const vel = 0.1 + 0.06 * (1 - lum); // low notes a touch louder so they're heard
    chime(midi, vel, pan, 0.15 + 0.45 * sat, 3 + 2 * (1 - lum));
    // Warm sine "bloom" an octave below underneath the bell.
    const t = ctx.currentTime + 0.01;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(midi - 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel * 0.6, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    o.connect(g).connect(panner(pan)).connect(chimeBus);
    o.start(t); o.stop(t + 2.6);
  }

  // Shooting star (a flick): a quick rising run of bells from the flick's
  // height, longer for faster flicks, panning the way it flies.
  function flick(x, y, speed, dir) {
    if (!started || muted || ctx.state !== 'running') return;
    lastActive = ctx.currentTime;
    const n = Math.min(5, 3 + Math.floor(speed - 1.4));
    const i0 = Math.max(0, Math.min(MELODY_SCALE.length - n, Math.floor(y * MELODY_SCALE.length)));
    for (let k = 0; k < n; k++) {
      const pan = Math.max(-0.9, Math.min(0.9, x * 1.6 - 0.8 + dir * k * 0.12));
      chime(MELODY_SCALE[i0 + k], 0.075 * (1 - k * 0.13), pan, 0.55, 3, k * 0.085);
    }
  }

  // A shooting star bounces off an edge: one soft, high bell, pitched by height.
  let lastBounce = 0;
  function bounce(x, y) {
    if (!started || muted || ctx.state !== 'running' || ctx.currentTime - lastBounce < 0.12) return;
    lastBounce = ctx.currentTime;
    const i = Math.min(MELODY_SCALE.length - 1, Math.floor(y * MELODY_SCALE.length) + 3);
    chime(MELODY_SCALE[Math.max(0, i)], 0.06, Math.max(-0.9, Math.min(0.9, x * 1.6 - 0.8)), 0.7, 2.5);
  }

  // Called every frame with the pointer list.
  function update(pointers) {
    if (!started || ctx.state !== 'running') return; // (asleep: muted or hidden)
    const now = ctx.currentTime;
    let energy = 0, ySum = 0, n = 0;
    for (const p of pointers) {
      if (!p.down) continue;
      lastActive = now;
      energy += p.speed; ySum += p.y; n++;
      p.noteDist += p.frameDist;
      if (p.noteDist > 0.3 && now - p.lastNote > 0.18) {
        p.noteDist = 0; p.lastNote = now;
        const i = Math.min(MELODY_SCALE.length - 1, Math.floor(p.y * MELODY_SCALE.length));
        chime(MELODY_SCALE[Math.max(0, i)], 0.05 + Math.min(0.1, p.speed * 0.03), p.x * 1.6 - 0.8, 0.3, 3.5);
      }
    }
    noiseGain.gain.setTargetAtTime(Math.min(0.07, energy * 0.025), now, 0.12);
    if (n) noiseFilter.frequency.setTargetAtTime(350 + (ySum / n) * 2200, now, 0.2);
  }

  // Muted, the context also sleeps once the fade is done: a running context
  // keeps the audio hardware busy (and the battery draining) even when silent.
  // The schedulers and touch tones skip their notes while it sleeps.
  let sleepTimer = 0;
  function toggleMute() {
    muted = !muted;
    clearTimeout(sleepTimer);
    if (ctx) {
      master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.4);
      if (muted) sleepTimer = setTimeout(() => { if (muted) ctx.suspend(); }, 2000);
      else if (started && !document.hidden) { usePlayback(); ctx.resume(); lastActive = ctx.currentTime; } // (the button is a gesture)
    }
    return muted;
  }

  return { start, touch, flick, bounce, update, toggleMute, get muted() { return muted; } };
})();
