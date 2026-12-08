// Generative ambient audio: slow evolving pad, sparse chimes, a breath of
// "brush" noise that follows finger speed, and a soft tone on each touch whose
// pitch depends on the stroke's color (darker = lower).
'use strict';

const Sound = (() => {
  let ctx = null, master, padBus, tanBus, gtrBus, gtrTone, sitOut, chimeBus, reverbIn, delayIn, noiseGain, noiseFilter;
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
  const PAD_LEVEL = 0.2, LEAVES_LEVEL = 1.06; // (leaves: 1.5 until the owner asked for 3 dB less)
  const LEAVES_FADE_OUT = 4; // time constant (s): mostly gone ~9 s after a touch, silent by ~16
  let lastActive = 0, idleWas = 0, leaves = null, noiseBuf = null;
  // 0 while painting or recently, easing to 1 between `from` and `to` seconds idle.
  const idleAmount = (from, to) => {
    const x = Math.min(1, Math.max(0, (ctx.currentTime - lastActive - from) / (to - from)));
    return x * x * (3 - 2 * x);
  };

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // One key per night palette (main.js PALETTES): a five-note scale for the
  // melody and touch tones (`root`: its tonic as a MIDI note; `scale`: its
  // steps, a major pentatonic unless given), which sits gently over every
  // chord of its set.
  const KEYS = {
    spectrum: { root: 62, chords: [ // D major
      [38, 50, 57, 64, 66, 69],  // D  add9
      [35, 47, 54, 61, 62, 66],  // Bm add9
      [31, 43, 50, 57, 59, 66],  // G  maj7
      [33, 45, 52, 57, 61, 64],  // A  sus-ish
      [40, 52, 59, 62, 66, 71],  // Em9
    ] },
    // Japanese in scale on E (E F A B C: hushed, wistful), over chords from
    // E Phrygian, which has the same notes plus G and D (no F#, which rubbed
    // against the scale's F)
    moonlight: { root: 64, scale: [0, 1, 5, 7, 8], chords: [
      [40, 52, 59, 62, 67, 71],  // Em7
      [41, 53, 60, 64, 69, 72],  // F  maj7
      [33, 45, 52, 55, 59, 60],  // Am9
      [38, 50, 57, 60, 65, 69],  // Dm7
      [40, 52, 57, 59, 64, 69],  // E  sus4
    ] },
    embers: { root: 65, chords: [ // F major, warm and low
      [41, 53, 60, 64, 67, 69],  // F  maj9
      [38, 50, 57, 60, 64, 65],  // Dm9
      [34, 46, 53, 60, 62, 65],  // Bb add9
      [36, 48, 55, 60, 65, 67],  // C  sus4
      [33, 45, 52, 55, 60, 64],  // Am7
    ] },
    // A Lydian (A B C# D# E F# G#: major with a raised 4th, floating). The
    // tones are its five-note core: A C# D# E G#, the raised 4th and major 7th
    // around the triad. The chords keep returning to A, so the D# is heard
    // against A, not as part of E major.
    aurora: { root: 69, scale: [0, 4, 6, 7, 11], chords: [
      [33, 45, 52, 56, 61, 63],  // A  maj7#11
      [33, 47, 54, 59, 63, 66],  // B/A (Lydian's major II over the root)
      [42, 54, 61, 64, 68, 69],  // F#m9
      [33, 45, 52, 59, 61, 68],  // A  maj9
      [37, 49, 56, 59, 64, 68],  // C#m7
    ] },
    // Hawaiian slack key in Taro Patch (open G: D G D G B D). The chords are
    // that tuning's shapes (open, and barred at the 5th and 7th frets), on the
    // pad. chimeVoice: 'guitar': every note (touch tones, painting chimes,
    // flicks, bounces, ambient chimes) plucked on the steel string (see below)
    // instead of a bell (the owner's choice, tried as "taro patch 2"; remove it
    // for the bells). voice: 'bell', or 'guitar' to also play the chords on
    // the string: an alternating thumb bass and picked treble strings over a
    // quieter pad. tones: 'chord': touch tones, painting chimes and flicks use
    // the notes of the chord that's playing (the others use the key's scale).
    taropatch: { root: 67, voice: 'bell', chimeVoice: 'guitar', tones: 'chord', chords: [
      [38, 43, 50, 55, 59, 62],  // G  (open strings)
      [43, 48, 55, 60, 64, 67],  // C  (barred at the 5th fret)
      [38, 43, 50, 55, 59, 64],  // G6 (open, a Wahine touch)
      [45, 50, 57, 60, 66, 69],  // D7 (was D, barred at the 7th fret: [45, 50, 57, 62, 66, 69])
      [40, 47, 52, 55, 59, 64],  // Em
    ], vamp: {
      // The Hawaiian vamp, as Ledward Kaapana's slack key has it (from a
      // concert recording: long stretches of G and D7, with A7 -> D7 -> G
      // turnarounds of a few seconds a chord). Before coming round to G
      // (chords[0]), sometimes A7 -> D7: after Em, a walk down the circle of
      // fifths (E A D G). Each held a few seconds, with quicker fades than the
      // pad's usual. (Remove `vamp` for none.)
      chance: 0.6, hold: 4, chords: [
        [45, 52, 57, 61, 67, 69],  // A7
        [45, 50, 57, 60, 66, 69],  // D7
      ] } },
    // Raga Malkauns, a late-night raga: Sa ga ma dha ni (D F G Bb C on D), no
    // Re or Pa. Instead of chord changes, a drone on Sa and Ma (as a tanpura is
    // tuned for it), each "chord" adding one or two of the raga's notes.
    // drone: 'tanpura' (plucked, see below; it replaces the pad, and the
    // chords then only pick the ambient chimes' notes) or 'pad' (these chords
    // on the pad). chimeVoice: 'sitar': every note on a sitar (see below; remove
    // it for the bells). tarab: sympathetic strings tuned to the raga, as on a
    // sarod (see below; the sitar has its own); off for now, to try them with
    // the bells add
    //   tarab: [62, 65, 67, 70, 72, 74, 77, 79, 82, 84, 86],
    malkauns: { root: 62, scale: [0, 3, 5, 8, 10], drone: 'tanpura', chimeVoice: 'sitar', chords: [
      [38, 50, 55, 62, 67, 74],  // Sa Ma drone
      [38, 50, 55, 62, 65, 67],  // + ga
      [38, 50, 55, 58, 62, 67],  // + dha
      [38, 50, 55, 62, 67, 72],  // + ni
      [38, 50, 53, 55, 62, 70],  // + ga, dha
    ] },
  };
  const PENTA = [0, 2, 4, 7, 9];
  const scale = (root, steps, lo, hi) => {
    const out = [];
    for (let m = lo; m <= hi; m++) if (steps.includes(((m - root) % 12 + 12) % 12)) out.push(m);
    return out;
  };
  let CHORDS, TOUCH_SCALE, MELODY_SCALE, keyName = '', KEY = null;
  let chordIdx = 0, chordTimer = 0, chordVoices = [];
  let heard = null, heardTimer = 0; // the chord (notes) the notes follow (see hearChord)
  let vampQ = [], sinceKey = 0, quickNext = false, lastNotes = null; // (vamp chords still to play; chords since the key started)
  let STEPS = 5; // notes per octave in TOUCH_SCALE
  function useScale(root, steps) {
    // Touch tones, chosen by color: three octaves from A2. Phone speakers can't
    // play the lowest one, so touch() gives those notes overtones they can.
    TOUCH_SCALE = scale(root, steps, 45, 86);
    MELODY_SCALE = scale(root, steps, 62, 88); // chimes while painting, chosen by height
    STEPS = steps.length;
  }
  function useKey(name) {
    const k = KEYS[name] || KEYS.spectrum;
    CHORDS = k.chords;
    keyName = name;
    KEY = k;
    clearTimeout(heardTimer); heard = null; vampQ = []; sinceKey = 0; quickNext = false; lastNotes = null;
    if (k.tones === 'chord') useChordTones(k.chords[0]);
    else useScale(k.root, k.scale || PENTA);
    if (k.chimeVoice === 'sitar') sitarWarm();
  }
  // The tones follow the chord: its notes (pitch classes) in every octave
  function useChordTones(chord) {
    useScale(0, [...new Set(chord.map((m) => m % 12))]);
  }
  useKey('spectrum');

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
    if (DEBUG) ctx.addEventListener('statechange', () => debug(`state -> ${ctx.state}`));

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
    // Tanpura (malkauns): its own bus, not the pad's lowpass, which would take
    // away the bridge's buzz. Its level follows the pad's (setPad).
    tanBus = ctx.createGain(); tanBus.gain.value = 0;
    // (a gentle roll-off: the recording loses ~7 dB by 1.5-3 kHz, ~22 by 3-5 kHz)
    const tanLP = ctx.createBiquadFilter(); tanLP.type = 'lowpass'; tanLP.frequency.value = 2800; tanLP.Q.value = 0.5;
    tanBus.connect(tanLP).connect(master);
    const tanSend = ctx.createGain(); tanSend.gain.value = 0.35; tanLP.connect(tanSend).connect(reverbIn);

    chimeBus = ctx.createGain(); chimeBus.gain.value = 0.5;
    chimeBus.connect(master); chimeBus.connect(reverbIn); chimeBus.connect(delayIn);
    // Guitar (taro patch): the accompaniment's bus follows the pad's level
    // (setPad). Notes played by touch go through gtrTone (a dark roll-off and
    // the body's resonances, matched to a recording: see stringBuffer) to
    // their own output, at the chimes' level but with lighter reverb and echo
    // sends: a pluck dies in a few seconds, so the bells' sends (all of it to
    // both) left its tail and echoes washing behind it.
    gtrTone = ctx.createBiquadFilter(); gtrTone.type = 'lowpass'; gtrTone.frequency.value = 2200; gtrTone.Q.value = 0.5;
    const gtrOut = ctx.createGain(); gtrOut.gain.value = chimeBus.gain.value;
    let gtrNode = gtrTone;
    for (const [f, dB, Q] of GUITAR_BODY) {
      const b = ctx.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = f; b.gain.value = dB; b.Q.value = Q;
      gtrNode = gtrNode.connect(b);
    }
    gtrNode.connect(gtrOut).connect(master);
    const gtrVerb = ctx.createGain(); gtrVerb.gain.value = GUITAR_VERB; gtrOut.connect(gtrVerb).connect(reverbIn);
    const gtrEcho = ctx.createGain(); gtrEcho.gain.value = GUITAR_ECHO; gtrOut.connect(gtrEcho).connect(delayIn);
    gtrBus = ctx.createGain(); gtrBus.gain.value = 0;
    const gtrLP = ctx.createBiquadFilter(); gtrLP.type = 'lowpass'; gtrLP.frequency.value = 4000; gtrLP.Q.value = 0.5;
    gtrBus.connect(gtrLP).connect(master);
    const gtrSend = ctx.createGain(); gtrSend.gain.value = 0.4; gtrLP.connect(gtrSend).connect(reverbIn);
    // Sitar (malkauns): its notes carry their own tone, so straight out at the
    // chimes' level, with the guitar's lighter reverb and echo
    sitOut = ctx.createGain(); sitOut.gain.value = chimeBus.gain.value;
    sitOut.connect(master);
    const sitVerb = ctx.createGain(); sitVerb.gain.value = GUITAR_VERB; sitOut.connect(sitVerb).connect(reverbIn);
    const sitEcho = ctx.createGain(); sitEcho.gain.value = GUITAR_ECHO; sitOut.connect(sitEcho).connect(delayIn);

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

  // ?debug in the address: a log of what starting the sound did, on screen
  // (for devices without developer tools, like an iPad).
  const DEBUG = /[?&]debug\b/.test(location.search);
  let debugEl = null;
  function debug(msg) {
    if (!DEBUG) return;
    if (!debugEl) {
      debugEl = document.createElement('pre');
      debugEl.style.cssText = 'position:fixed;left:6px;bottom:6px;margin:0;z-index:9;pointer-events:none;'
        + 'font:11px/1.35 ui-monospace,monospace;color:#9f9;background:rgba(0,0,0,.6);max-width:95vw;white-space:pre-wrap';
      document.body.appendChild(debugEl);
    }
    const t = (performance.now() / 1000).toFixed(2);
    const act = navigator.userActivation ? (navigator.userActivation.isActive ? ' gesture' : ' no-gesture') : '';
    debugEl.textContent = (debugEl.textContent + `\n${t} ${msg}${act}`).split('\n').slice(-40).join('\n');
  }

  function start(why) {
    if (!muted) usePlayback();
    build();
    if (!ctx) return;
    // Resume from any state but running: Safari also has 'interrupted', and a
    // context left there by failed attempts was never asked to resume.
    if (ctx.state !== 'running' && ctx.state !== 'closed' && !muted) {
      const was = ctx.state;
      const p = ctx.resume();
      if (DEBUG) {
        debug(`${why || 'start'}: ${was}, resume()`);
        if (p) p.then(() => debug(`  resumed (${why || 'start'}): ${ctx.state}`), (e) => debug(`  resume failed (${why || 'start'}): ${e && e.name}`));
      }
    } else if (DEBUG) debug(`${why || 'start'}: ${ctx.state}${muted ? ' (muted)' : ''}`);
    if (started) return;
    started = true;
    setPad(PAD_LEVEL, 2.5); // slow fade in
    lastActive = ctx.currentTime;
    chordLoop();
    startTanpura();
    setTarab();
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
      setPad(PAD_LEVEL * (1 - (1 - IDLE_PAD) * s), into ? 3 : 1.2);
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

  function setPad(level, tc) {
    padBus.gain.setTargetAtTime(level, ctx.currentTime, tc);
    tanBus.gain.setTargetAtTime(level * TANPURA_LEVEL, ctx.currentTime, tc);
    gtrBus.gain.setTargetAtTime(level * GUITAR_LEVEL, ctx.currentTime, tc);
  }

  // ---- plucked steel string (taro patch) ---------------------------------------
  // Karplus-Strong: a burst of noise circulating in a delay one period long,
  // filtered each time round. Each pitch is computed once (3.5 s at
  // 22.05 kHz, ~300 KB) the first time it's played, then replayed from the
  // buffer, which is cheap.
  // Tuned against a recording of slack key (Ledward Kaapana, Library of
  // Congress), by measuring the same analysis on his playing and on the same
  // notes rebuilt from these plucks: decay rates per band, and the overall
  // balance per octave. The first version's overtones died 2-4x faster than
  // his (the damping filter took 3 dB/s off even the fundamental, much more
  // up high), its notes rang 2-4x longer, and it was ~10 dB brighter above
  // 1.6 kHz with almost nothing below 100 Hz. Now all the overtones die at
  // nearly the string's own rate (within ~3 dB/s of his in every band), the
  // brightness comes from a soft pluck and gtrTone's roll-off instead, and
  // GUITAR_BODY adds the body (within ~4 dB of his balance from 50 Hz to
  // 6.4 kHz). The owner found an exact match too bright and thin in the low
  // end, hence the darker roll-off and low notes ringing longer than his.
  const GUITAR_LEVEL = 5;   // accompaniment, relative to the pad's level (measured: ~4 dB under a full pad, with a half-level pad under it)
  const GUITAR_CHIME = 1.6; // touch tones and chimes, relative to the bells (measured: ~3 dB under them on average; a pluck dies sooner)
  // The guitar's body: resonances of its top (Hz, dB, Q) on the touch notes' path
  const GUITAR_BODY = [[95, 6, 0.9], [200, 2, 1.4]];
  // Reverb and echo sends for the touch notes (the bells send 1 and 1).
  // ?verb=R or ?verb=R,E in the address tries other levels.
  let GUITAR_VERB = 0.5, GUITAR_ECHO = 0.33;
  {
    const m = /[?&]verb=([\d.]+)(?:,([\d.]+))?/.exec(location.search);
    if (m) { GUITAR_VERB = +m[1]; if (m[2] !== undefined) GUITAR_ECHO = +m[2]; }
  }
  const ksCache = new Map();
  function stringBuffer(midi) {
    let buf = ksCache.get(midi);
    if (buf) return buf;
    const sr = 22050, f = mtof(midi), len = Math.floor(sr * 3.5);
    buf = ctx.createBuffer(1, len, sr);
    const y = buf.getChannelData(0);
    // The loop's damping filter, (1 - S)·now + S·before: a plain average
    // (S = 0.5) also damped high strings' fundamentals (at this sample rate a
    // G5 lost ~40 dB in a second), so S is set by pitch to take only 0.1 dB/s
    // off the fundamental, which leaves the overtones ringing almost as long.
    const w = 2 * Math.PI * f / sr;
    const k = Math.min(0.25, 0.1 / (8.686 * f * (1 - Math.cos(w))));
    const S = (1 - Math.sqrt(1 - 4 * k)) / 2;
    // Loop delay = one period: N samples, plus the damping filter's delay, plus
    // an all-pass for the fraction left (linear interpolation for it also cut
    // the highs, up to twice as much at some pitches, which then died early).
    // Both delays are taken at the string's own pitch: their low-pitch values
    // (S and the fraction) left high strings up to 20 cents out.
    const pdF = Math.atan2(S * Math.sin(w), 1 - S + S * Math.cos(w)) / w;
    const N = Math.floor(sr / f - pdF - 0.1), want = sr / f - pdF - N;
    const pdAP = (c) => -Math.atan2(-(1 - c * c) * Math.sin(w), 2 * c + (1 + c * c) * Math.cos(w)) / w;
    let lo = -0.99, hi = 0.99, C = 0;
    for (let i = 0; i < 40; i++) { C = (lo + hi) / 2; if (pdAP(C) > want) lo = C; else hi = C; }
    const T60 = 2.5 + 6 * Math.pow(0.5, (midi - 40) / 12); // (s) low strings ring longer: 8.5 s at E2, 4 at E3, ~3 up high
    const rho = Math.pow(10, -3 / (T60 * f));
    // The pluck: one period of softened noise, minus a delayed copy (plucked a
    // quarter of the way along the string, which hollows out some overtones)
    const P = Math.max(2, Math.ceil(sr / f)), ex = new Float32Array(P);
    for (let n = 0, lp = 0; n < P; n++) { lp += 0.22 * ((Math.random() * 2 - 1) - lp); ex[n] = lp; }
    const q = Math.max(1, Math.round(P * 0.25));
    for (let n = P - 1; n >= q; n--) ex[n] -= ex[n - q];
    const at = (i) => (i >= 0 ? y[i] : 0);
    let peak = 0, zPrev = 0;
    for (let n = 0; n < len; n++) {
      const z = (n < P ? ex[n] : 0) + rho * ((1 - S) * at(n - N) + S * at(n - N - 1));
      y[n] = C * z + zPrev - C * at(n - 1);
      zPrev = z;
      peak = Math.max(peak, Math.abs(y[n]));
    }
    const fade = Math.floor(sr * 0.3);
    for (let n = 0; n < len; n++) y[n] = y[n] / peak * (n > len - fade ? (len - n) / fade : 1);
    ksCache.set(midi, buf);
    return buf;
  }
  // One note at time t into `dest`. Tracked notes (the accompaniment) fade
  // out on a palette change, like the pad's chords.
  function pluckString(midi, vel, pan, t, dest, track) {
    const src = ctx.createBufferSource(); src.buffer = stringBuffer(midi);
    src.detune.value = (Math.random() - 0.5) * 6;
    const g = ctx.createGain(); g.gain.value = vel;
    src.connect(g).connect(panner(pan)).connect(dest);
    src.start(t);
    if (track) chordVoices.push({ g, end: t + 3.5 });
  }
  // Slack key over one chord: a slow rolled strum, then the thumb alternating
  // between two bass strings on the beat while the fingers pick the treble
  // strings between (sometimes resting), until the next chord.
  function slackKey(notes, hold) {
    const t0 = ctx.currentTime + 0.05, step = 0.34; // (eighth notes, unhurried)
    notes.forEach((m, i) => pluckString(m, 0.05, (i / 5) * 0.8 - 0.4, t0 + i * 0.03, gtrBus, true));
    const bass = [notes[1], notes[2]], treble = notes.slice(3);
    for (let k = 4, t = t0 + 4 * step; t < t0 + hold - 0.1; k++, t += step) {
      const jitter = (Math.random() - 0.5) * 0.015;
      if (k % 2 === 0) pluckString(bass[(k / 2) % 2], 0.075 + Math.random() * 0.02, -0.25, t + jitter, gtrBus, true);
      else if (Math.random() < 0.75) {
        const m = treble[[1, 0, 2, 0][((k - 1) / 2) % 4]];
        pluckString(m, 0.04 + Math.random() * 0.025, 0.3, t + jitter, gtrBus, true);
      }
    }
  }

  // ---- sitar (malkauns) ---------------------------------------------------------
  // Each pitch is computed once (sitar.js: the string, its jawari, gourd and
  // vowel, and the sympathetic strings), in a worker as soon as the key is
  // chosen, so they're ready by the first touch; a note needed sooner is
  // computed on the spot. Each is two buffers: the string, stopped by the next
  // note (one melody string), and the sympathetic strings, which ring on.
  const SITAR_CHIME = 1.3;   // relative to the bells: ~2 dB louder than the guitar (the owner's choice, by ear: 1.5 with the earlier sound; this sound with its "aw" and click measures ~1.2 dB louder, by perceived loudness, K-weighted, and on a phone-speaker stand-in)
  const SITAR_SUB = 0.4;     // the touch tone's sine an octave below, under the sitar (the bells' is 0.6: 3.5 dB softer; blunts the pluck by ~0.4 dB)
  const SITAR_OVERLAP = 0.2; // (s) a note fades out over this once the next one is plucked (cut at once it sounded clipped and hurried)
  // Meend: some notes start on the raga's next note above (released down to
  // the note, the recording's most common move: high Sa to dha) or below
  // (pulled up to it), held SITAR_BEND_AT, then glide in SITAR_GLIDE, eased.
  // Faster glides sounded zippy; the recording's fastest moves are fret
  // changes, but steps sounded busier than the owner liked.
  const SITAR_BEND = 0.25, SITAR_BEND_DOWN = 0.6, SITAR_BEND_AT = 0.08, SITAR_GLIDE = 0.275;
  // High notes don't bend, from SITAR_BEND_TOP (D5) up: slides of 2-3
  // semitones up high sounded whiny to the owner, and at half that depth still
  // squirrelly. Below it, bends get shallower from SITAR_BEND_FULL (G4), on
  // the way to half at SITAR_BEND_HALF (C6) (about 0.8 just under D5).
  const SITAR_BEND_TOP = 74, SITAR_BEND_FULL = 67, SITAR_BEND_HALF = 84;
  const sitarNotes = new Map(); // midi -> { s, T } (Float32Arrays), then also its AudioBuffers
  let sitarWorker = null, sitarLast = null;
  function sitarWarm() {
    // The notes this key plays: touch tones, painting chimes and flicks, and
    // the ambient chimes (chord notes an octave or two up)
    const want = new Set([...TOUCH_SCALE, ...MELODY_SCALE]);
    for (const c of CHORDS) for (const m of c.slice(1)) { want.add(m + 12); want.add(m + 24); }
    if (!sitarWorker) {
      try {
        sitarWorker = new Worker('sitar.js');
        sitarWorker.onmessage = (e) => { if (!sitarNotes.has(e.data.midi)) sitarNotes.set(e.data.midi, { s: e.data.s, T: e.data.T }); };
      } catch (e) { return; } // (then each note is computed when it's first played)
    }
    for (const m of want) if (!sitarNotes.has(m)) sitarWorker.postMessage(m);
  }
  function sitarBuffers(midi) {
    let n = sitarNotes.get(midi);
    if (!n) { const [s, T] = self.sitarNote(midi); n = { s, T }; sitarNotes.set(midi, n); }
    if (!n.bs) {
      const mk = (d) => { const b = ctx.createBuffer(1, d.length, self.SITAR_RATE); b.getChannelData(0).set(d); return b; };
      n.bs = mk(n.s); n.bt = mk(n.T); n.s = n.T = null;
    }
    return n;
  }
  function pluckSitar(midi, vel, pan, t, bendable) {
    const n = sitarBuffers(midi), out = panner(pan);
    out.connect(sitOut);
    const src = ctx.createBufferSource(); src.buffer = n.bs;
    const g = ctx.createGain(); g.gain.value = vel;
    src.connect(g).connect(out);
    const tar = ctx.createBufferSource(); tar.buffer = n.bt;
    const tg = ctx.createGain(); tg.gain.value = vel;
    tar.connect(tg).connect(out);
    const cents = (Math.random() - 0.5) * 6;
    src.detune.value = cents;
    if (bendable && midi < SITAR_BEND_TOP && Math.random() < SITAR_BEND) {
      // the raga's next note above or below, within a major third
      const steps = KEY.scale || PENTA, down = Math.random() < SITAR_BEND_DOWN;
      let k = 1;
      while (k <= 4 && !steps.includes((((midi + (down ? k : -k) - KEY.root) % 12) + 12) % 12)) k++;
      if (k <= 4) {
        const high = Math.min(1, Math.max(0, (midi - SITAR_BEND_FULL) / (SITAR_BEND_HALF - SITAR_BEND_FULL)));
        const from = (down ? k : -k) * 100 * (1 - 0.5 * high), curve = new Float32Array(16);
        for (let i = 0; i < 16; i++) { const u = i / 15; curve[i] = cents + from * (1 - u * u * (3 - 2 * u)); }
        src.detune.setValueAtTime(cents + from, t);
        src.detune.setValueCurveAtTime(curve, t + SITAR_BEND_AT, SITAR_GLIDE);
      }
    }
    src.start(t); tar.start(t);
    // one melody string: the note before stops as this one is plucked
    if (sitarLast && sitarLast.t <= t) {
      sitarLast.g.gain.setValueAtTime(sitarLast.vel, t);
      sitarLast.g.gain.linearRampToValueAtTime(0, t + SITAR_OVERLAP);
    }
    sitarLast = { g, t, vel };
  }

  // ---- tanpura ---------------------------------------------------------------
  // The drone for malkauns, in place of the pad: four strings plucked in turn,
  // over and over (Ma, Sa, Sa, low Sa: tuned to Ma, since Malkauns has no Pa).
  // A tanpura's flat bridge (jawari) makes each string buzz, and it's heard as
  // one continuous, shimmering drone, not as plucks: the strings are stroked
  // softly, ring a long time and follow each other evenly. Matched against a
  // recorded tanpura (a 30-minute practice track): its overtones and a grainy
  // sizzle between them stay up the whole time, no single pluck stands out in
  // the treble, the level moves only ~5 dB, and a round takes ~3.7 s. So:
  //  - the buzz is a broad resonance high in the overtones that drifts slowly
  //    over the ring (sweeping it up from each pluck made every pluck a bright
  //    bloom: a pulse at each one, which is what sounded plucked)
  //  - sizzle: noise multiplied by the string's own wave, so it buzzes in time
  //    with it, from the mids up
  //  - the treble rolls off gently (the recording's does, ~9 dB more than a
  //    first try's)
  //  - swells: the buzz rises and falls slowly (over 1 to 10 s; three slow
  //    wobbles shared by all the strings), as the recording's treble does
  //    (~20% that slowly, little faster flicker)
  //  - a soft 0.25 s stroke and a long ring
  const TANPURA_LEVEL = 3.54; // (relative to the pad. By ear the drone is louder than its measure: at 5 it measured ~6 dB under the other palettes' pads (K-weighted, and on a phone-speaker stand-in) yet sounded louder than them to the owner, who asked for 3 dB less. Its buzz sits at 1.7-2.4 kHz, where the ear is keenest and a phone speaker plays, while the pads are low-passed at 650 Hz; and a pluck every second draws the ear more than a slow swell. At 10 it masked the sitar's pluck.)
  const TANPURA_STRINGS = [43, 50, 50, 38]; // (G2 D3 D3 D2: a man's tanpura, Sa near D3 with the low string below; an octave up lacked the recording's bass)
  const TANPURA_STEP = 0.92; // (s) between plucks: a round of four in ~3.7 s
  const TANPURA_RING = 13;   // (s) how long each string sounds
  const TANPURA_SIZZLE = 0.27; // (measured: the recording's floor between the overtones is ~20 dB under them)
  let tanWave = null, tanShimmer = null, tanTimer = 0, tanNext = 0;
  function tanpuraShimmer() {
    const g = ctx.createGain(); // (sums the wobbles; at gain 0 it silenced them)
    for (const [hz, depth] of [[0.13, 0.3], [0.37, 0.25], [0.9, 0.15]]) {
      const o = ctx.createOscillator(); o.frequency.value = hz;
      const d = ctx.createGain(); d.gain.value = depth;
      o.connect(d).connect(g); o.start();
    }
    return g; // (connected to each pluck's buzz level; stops with the page)
  }
  function tanpuraWave() {
    const n = 64, re = new Float32Array(n), im = new Float32Array(n);
    for (let k = 1; k < n; k++) im[k] = Math.pow(k, -0.7) * (k % 2 ? 1 : 0.85);
    return ctx.createPeriodicWave(re, im);
  }
  function pluck(m, t, vel, pan) {
    const f = mtof(m), len = TANPURA_RING;
    const sum = ctx.createGain(); sum.gain.value = 0.5;
    for (const c of [-3, 3]) {
      const o = ctx.createOscillator(); o.setPeriodicWave(tanWave);
      o.frequency.value = f; o.detune.value = c + (Math.random() - 0.5) * 2;
      o.connect(sum); o.start(t); o.stop(t + len + 0.6);
    }
    // Jawari: a broad resonance high in the overtones, drifting slowly
    const buzz = ctx.createBiquadFilter(); buzz.type = 'bandpass'; buzz.Q.value = 2;
    const b0 = 1700 + Math.random() * 700; // (Hz: where the recording's buzz sits, whatever the string)
    buzz.frequency.setValueAtTime(b0, t);
    buzz.frequency.linearRampToValueAtTime(b0 * (0.75 + Math.random() * 0.2), t + len * 0.5);
    buzz.frequency.linearRampToValueAtTime(b0 * (0.9 + Math.random() * 0.25), t + len);
    const bg = ctx.createGain(); bg.gain.value = 1;
    const sh = ctx.createGain(); sh.gain.value = 1; tanShimmer.connect(sh).connect(bg.gain); // (1 ± ~0.6)
    // Body: the string's lower partials
    const body = ctx.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = f * 4; body.Q.value = 0.5;
    // Sizzle: noise times the string's wave, high-passed
    const nz = ctx.createBufferSource(); nz.buffer = noiseBuf; nz.loop = true;
    nz.loopStart = Math.random(); nz.loopEnd = nz.loopStart + 1;
    const mod = ctx.createGain(); mod.gain.value = 0; sum.connect(mod.gain);
    const nzHP = ctx.createBiquadFilter(); nzHP.type = 'highpass'; nzHP.frequency.value = 500; // (the recording's floor reaches the mids)
    const nzG = ctx.createGain(); nzG.gain.value = TANPURA_SIZZLE;
    nz.connect(mod).connect(nzHP).connect(nzG);
    nz.start(t, nz.loopStart); nz.stop(t + len + 0.6);
    // A soft stroke, then a long, slow fade
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.25);
    env.gain.setTargetAtTime(0, t + 0.25, 4.5);
    env.gain.setTargetAtTime(0, t + len, 0.15);
    sum.connect(buzz).connect(bg).connect(env);
    sum.connect(body).connect(env);
    nzG.connect(env);
    env.connect(panner(pan)).connect(tanBus);
  }
  // A round of the four strings, scheduled ahead on the audio clock and
  // following straight on from the last. Like the chords, skipped while the
  // context sleeps (screen off, muted).
  function tanpuraLoop() {
    if (KEY.drone !== 'tanpura') { tanTimer = 0; return; }
    if (ctx.state === 'running') {
      if (!tanWave) { tanWave = tanpuraWave(); tanShimmer = tanpuraShimmer(); }
      const now = ctx.currentTime;
      let t = Math.max(now + 0.05, tanNext);
      TANPURA_STRINGS.forEach((m, i) => {
        pluck(m, t, i === 3 ? 0.11 : 0.08, [-0.25, 0.1, 0.2, -0.1][i]);
        t += TANPURA_STEP + (Math.random() - 0.5) * 0.08;
      });
      tanNext = t;
      tanTimer = setTimeout(tanpuraLoop, (tanNext - now - 0.3) * 1000);
    } else tanTimer = setTimeout(tanpuraLoop, 1000);
  }
  function startTanpura() {
    if (tanTimer || KEY.drone !== 'tanpura' || !started) return;
    tanNext = 0;
    tanpuraLoop();
  }

  // ---- sympathetic strings (tarab) ---------------------------------------------
  // As on a sarod: strings tuned to the raga's notes that nobody plucks. A note
  // that matches one (or an octave of it, or one of its overtones) sets it
  // ringing: a soft metallic halo that swells a moment after the note and dies
  // away slowly. Each string is one always-running voice whose level is
  // nudged up when excited, so a flurry of notes re-excites the same strings
  // instead of piling up new voices. Built while the key has them, stopped
  // when it changes.
  const TARAB_LEVEL = 0.14;      // relative to the note that excites it (measured: the halo ~8 dB under the notes)
  const TARAB_DECAY = 1.6;       // time constant (s) of the ring dying away
  // How strongly a string responds to a note `d` semitones below it (its
  // overtones and the note's line up)
  const TARAB_RESPONSE = { 0: 1, 12: 0.45, 19: 0.25, 24: 0.2, '-12': 0.35, '-19': 0.15, '-24': 0.15 };
  let tarab = null;
  function setTarab() {
    const want = started && ctx && KEY.tarab ? KEY.tarab : null;
    if (tarab && tarab.notes === want) return;
    if (tarab) { // let the ringing die away, then stop
      const t = ctx.currentTime, old = tarab;
      old.out.gain.setTargetAtTime(0, t, 0.8);
      for (const v of old.voices) for (const o of v.oscs) o.stop(t + 5);
      tarab = null;
    }
    if (!want) return;
    const wave = (() => {
      const n = 8, re = new Float32Array(n), im = new Float32Array(n);
      [0, 1, 0.45, 0.3, 0.18, 0.12, 0.07, 0.05].forEach((a, k) => { im[k] = a; });
      return ctx.createPeriodicWave(re, im);
    })();
    const out = ctx.createGain(); out.gain.value = 1;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 250;
    out.connect(hp); hp.connect(master);
    const send = ctx.createGain(); send.gain.value = 0.6; hp.connect(send).connect(reverbIn);
    const voices = want.map((m, i) => {
      const g = ctx.createGain(); g.gain.value = 0;
      g.connect(panner((i / (want.length - 1)) * 1.3 - 0.65)).connect(out);
      // two slightly detuned copies: the slow beating of a metal string
      const oscs = [-2.5, 2.5].map((c) => {
        const o = ctx.createOscillator(); o.setPeriodicWave(wave);
        o.frequency.value = mtof(m); o.detune.value = c;
        const a = ctx.createGain(); a.gain.value = 0.5;
        o.connect(a).connect(g); o.start();
        return o;
      });
      return { m, g, oscs };
    });
    tarab = { notes: want, out, voices };
  }
  function sympathy(midi, vel, t) {
    if (!tarab) return;
    for (const v of tarab.voices) {
      const r = TARAB_RESPONSE[v.m - midi];
      if (!r) continue;
      const peak = Math.min(0.12, vel * TARAB_LEVEL * r + v.g.gain.value * 0.6);
      const p = v.g.gain;
      p.cancelScheduledValues(t);
      p.setValueAtTime(p.value, t);
      p.setTargetAtTime(peak, t, 0.09 + Math.random() * 0.06); // swells a moment after the note
      p.setTargetAtTime(0, t + 0.3, TARAB_DECAY);
    }
  }

  // Fade the chords that are sounding (time constant tc, in s)
  function fadeChords(tc) {
    const now = ctx.currentTime;
    for (const c of chordVoices) {
      if (c.end <= now) continue;
      c.g.gain.cancelScheduledValues(now);
      c.g.gain.setValueAtTime(c.g.gain.value, now);
      c.g.gain.setTargetAtTime(0, now, tc);
    }
  }
  function playChord(notes, hold, scale = 1, rise = 5, fall = 8) {
    const t = ctx.currentTime + 0.05;
    const level = 0.45 / notes.length * scale;
    chordVoices = chordVoices.filter((v) => v.end > ctx.currentTime);
    notes.forEach((m, i) => {
      const g = ctx.createGain();
      chordVoices.push({ g, end: t + hold + fall });
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + rise);
      g.gain.setValueAtTime(level, t + hold);
      g.gain.linearRampToValueAtTime(0, t + hold + fall);
      const p = panner((i / (notes.length - 1)) * 1.2 - 0.6);
      g.connect(p).connect(padBus);
      for (const [type, det, amp] of [['sine', 0, 1], ['triangle', 7, 0.5], ['triangle', -7, 0.5]]) {
        const o = ctx.createOscillator(); o.type = type;
        o.frequency.value = mtof(m);
        o.detune.value = det + (Math.random() - 0.5) * 4;
        const a = ctx.createGain(); a.gain.value = amp;
        o.connect(a).connect(g);
        o.start(t); o.stop(t + hold + fall + 0.5);
      }
    });
  }

  // While the context is suspended (screen off, app hidden) its clock stands
  // still, but these timers keep firing in the background. Notes scheduled
  // then would all start together on resume: dozens of voices at once, which
  // crackled on a Googlebook. So skip them, and check again shortly.
  // At a chord change the old chord's pad holds, then fades over 8 s, while
  // the new one rises over 5 s: they're equally loud about 3 s in, and the
  // ear picks out the new chord's notes a little sooner. Notes that follow
  // the chord (touch tones in a key with tones: 'chord', ambient chimes)
  // switch 2.5 s in (the owner's choice, from 3), to match the chord you hear. Switching at once put the
  // new chord's notes over a pad that was still mostly the old chord: in taro
  // patch, a touch just after G -> C played C against G's B.
  const HEAR_AFTER = 2.5;
  function hearChord(chord, delay) {
    clearTimeout(heardTimer);
    const go = () => { heard = chord; if (KEY.tones === 'chord') useChordTones(chord); };
    if (delay) heardTimer = setTimeout(go, delay * 1000); else go();
  }

  function chordLoop() {
    if (ctx.state !== 'running') { chordTimer = setTimeout(chordLoop, 1000); return; }
    // A vamp (a key's `vamp`: taro patch) before coming round to G: its chords, each for a few
    // seconds, then G
    const v = KEY.vamp;
    // (not straight after a D7: after a skip from D7, the vamp would go D7 A7 D7)
    if (v && !vampQ.length && chordIdx === 0 && sinceKey > 0 && !quickNext && String(lastNotes) !== String(v.chords[v.chords.length - 1]) && Math.random() < v.chance) vampQ = v.chords.slice();
    const inVamp = vampQ.length > 0, quick = inVamp || quickNext;
    const notes = inVamp ? vampQ.shift() : CHORDS[chordIdx];
    const hold = inVamp ? v.hold * (0.9 + Math.random() * 0.2) : 14 + Math.random() * 6;
    // Quick changes (in and out of a vamp): the chord that's playing fades
    // within a couple of seconds and the new one rises in 1.5 s, so its notes
    // are heard after about a second.
    if (quick) fadeChords(0.8);
    // (At once if no chord is sounding: the first, after a palette change, or a
    // tanpura key. And at once with the guitar, which strums the new chord
    // straight away and picks its notes.)
    const sounding = KEY.voice !== 'guitar' && chordVoices.some((c) => c.end > ctx.currentTime + 1);
    hearChord(notes, sounding ? (quick ? 1 : HEAR_AFTER) : 0);
    const rise = quick ? 1.5 : 5, fall = inVamp ? 3 : 8;
    if (KEY.voice === 'guitar') { playChord(notes, hold, 0.5, rise, fall); slackKey(notes, hold); }
    else if (KEY.drone !== 'tanpura') playChord(notes, hold, 1, rise, fall); // (a tanpura is the drone instead)
    sinceKey++; lastNotes = notes;
    quickNext = inVamp; // (G comes in as quickly after a vamp)
    if (!inVamp) chordIdx = (chordIdx + 1 + (Math.random() < 0.3 ? 1 : 0)) % CHORDS.length;
    chordTimer = setTimeout(chordLoop, hold * 1000);
  }

  // A new palette: its key at once. The chord that's playing fades out over a
  // few seconds as the new key's first chord fades in (a long crossfade, like
  // the usual chord changes, only sooner).
  function setPalette(name) {
    if (name === keyName) return;
    useKey(name);
    chordIdx = 0;
    if (!started || !ctx) return; // (chords start from the new key on the first touch)
    fadeChords(1.5);
    chordVoices = [];
    clearTimeout(chordTimer);
    chordLoop();
    startTanpura(); // (to a tanpura key; away, its loop ends itself)
    setTarab();
  }

  // FM bell. brightness 0..1 controls how glassy the attack is. (Or the key's
  // string: the guitar, or the sitar, which bends some notes if `bendable`.)
  function chime(midi, vel, pan, brightness = 0.5, length = 4, delay = 0, bendable = true) {
    if (!started) return;
    if (KEY.voice === 'guitar' || KEY.chimeVoice === 'guitar') { pluckString(midi, vel * GUITAR_CHIME, pan, ctx.currentTime + 0.01 + delay, gtrTone); return; }
    if (KEY.chimeVoice === 'sitar') { pluckSitar(midi, vel * SITAR_CHIME, pan, ctx.currentTime + 0.01 + delay, bendable); return; }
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
    sympathy(midi, vel, t);
  }

  function ambientChime() {
    // Chimes still tick every 2.5-8.5 s but mostly stay silent when idle, so
    // they come back within a few seconds of the next touch.
    const chance = 1 / (1 + (IDLE_RARITY - 1) * idleAmount(CHIMES_FROM, CHIMES_TO));
    if (!muted && ctx.state === 'running' && Math.random() < chance) {
      const chord = heard || CHORDS[0]; // (the chord you hear; "the one before chordIdx" was the skipped one after a skip)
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
    const octaves = Math.floor(TOUCH_SCALE.length / STEPS);
    const oct = Math.min(octaves - 1, Math.floor(Math.max(0, (lum - 0.08) / 0.92) * octaves));
    const degree = Math.floor(((hue % 1) + 1) % 1 * STEPS);
    const midi = TOUCH_SCALE[Math.min(TOUCH_SCALE.length - 1, oct * STEPS + degree)];
    const pan = x * 1.6 - 0.8;
    const vel = 0.1 + 0.06 * (1 - lum); // low notes a touch louder so they're heard
    chime(midi, vel, pan, 0.15 + 0.45 * sat, 3 + 2 * (1 - lum));
    // Warm sine "bloom" an octave below underneath the bell. Softer under the
    // sitar (SITAR_SUB): at the bells' level it blunted the pluck by ~1.2 dB,
    // and the owner missed the pluck; left out, the sitar lacked the bells' depth.
    // (Swelling in after the pluck kept it sharper still, but the owner chose
    // this.)
    const t = ctx.currentTime + 0.01;
    {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(midi - 12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vel * (KEY.chimeVoice === 'sitar' ? SITAR_SUB : 0.6), t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
      o.connect(g).connect(panner(pan)).connect(chimeBus);
      o.start(t); o.stop(t + 2.6);
    }
    // Below A3, add the 2nd to 4th harmonics, more the lower the note. Phone
    // speakers can't play these notes themselves (blue and purple strokes, low
    // in luminance, so always the lowest octave, were silent on a Pixel), but
    // they play the harmonics, and the ear fills in the missing fundamental,
    // so the note still sounds low. (Starting the range an octave higher
    // instead was as loud, but the owner preferred these.)
    // (Not for a string, which has its own: the sitar's low notes lose only
    // ~2 dB more than its middle ones through a phone-speaker stand-in.)
    const low = KEY.voice !== 'guitar' && !KEY.chimeVoice ? Math.min(1, Math.max(0, (57 - midi) / 12)) : 0;
    if (low > 0) {
      const p = panner(pan), f = mtof(midi);
      [[2, 0.55, 2.2], [3, 0.4, 1.6], [4, 0.25, 1.1]].forEach(([k, lvl, len]) => {
        const h = ctx.createOscillator(); h.type = 'sine'; h.frequency.value = f * k;
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.0001, t);
        hg.gain.exponentialRampToValueAtTime(vel * lvl * low, t + 0.015);
        hg.gain.exponentialRampToValueAtTime(0.0001, t + len);
        h.connect(hg).connect(p);
        h.start(t); h.stop(t + len + 0.05);
      });
      p.connect(chimeBus);
    }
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
      chime(MELODY_SCALE[i0 + k], 0.075 * (1 - k * 0.13), pan, 0.55, 3, k * 0.085, false);
    }
  }

  // A shooting star bounces off an edge: one soft, high bell, pitched by height.
  let lastBounce = 0;
  function bounce(x, y) {
    if (!started || muted || ctx.state !== 'running' || ctx.currentTime - lastBounce < 0.12) return;
    lastBounce = ctx.currentTime;
    const i = Math.min(MELODY_SCALE.length - 1, Math.floor(y * MELODY_SCALE.length) + 3);
    chime(MELODY_SCALE[Math.max(0, i)], 0.06, Math.max(-0.9, Math.min(0.9, x * 1.6 - 0.8)), 0.7, 2.5, 0, false);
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

  return { start, touch, flick, bounce, update, toggleMute, setPalette,
    get muted() { return muted; },
    get running() { return !!ctx && ctx.state === 'running'; } };
})();
