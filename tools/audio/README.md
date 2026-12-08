# Audio research tools

Used to match Nightbloom's guitar (taro patch) and sitar and tanpura (malkauns) to recordings, by measuring the
same things on a recording and on our sound. Not part of the app. Node 20 and headless Chromium
(`/usr/bin/chromium`); scripts that drive Chromium need `node --experimental-websocket`. Run Chromium one
instance at a time.

## `data/` (git-ignored)

Recordings, captures and working files: copyrighted and large, so never committed or published. If it's gone,
download the recordings again:

| file | from |
|---|---|
| `recordings/sanyal-malkauns.m4a` | Joyeeta & Debojyoti Sanyal, *Raag Malkauns*, https://www.youtube.com/watch?v=8hiOzzd29DI (audio format 140) |
| `recordings/kaapana-slack-key.webm` | *Ledward Kaapana: Hawaiian Music* (Library of Congress), https://www.youtube.com/watch?v=OIpbzrJGvO4 |
| `captures/sanyal-3m30-9m30.wav` | 3:30–9:30 of the Sanyal video, 24 kHz mono (file time 0 = 3:30) |
| `captures/kaapana-opening.wav` | the first 6:02 of the Kaapana video, 12 kHz mono |
| `notes/sanyal-4m18-notes.json` | the plucks detected from 4:18 to 4:38 (`notes.mjs`, file time 48–68 s) |
| `notes/sanyal-4m18-bends.json` | the same with each note's pitch movement (`contours.mjs`) |
| `notes/sanyal-4m18-meend275.json` | the bends as 275 ms glides, the version the owner chose (`restyle.mjs`) |
| `yt-dlp/yt-dlp` | the downloader: `data/yt-dlp/yt-dlp -f 140 -o data/recordings/sanyal-malkauns.m4a URL` (`-F` lists formats) |
| `work/` | scratch output |

YouTube's own pages and downloads can't seek in Chromium without a server that supports HTTP Range
(Python's `http.server` doesn't: captures then silently started at 0), hence `serve.mjs`.

## Capturing

- `serve.mjs RECORDING PORT`: serves `cap.html` and the recording, with Range support. Start it with port 8140.
- `cap.mjs FROM SECS RATE OUT.wav`: plays the recording in headless Chromium at RATE times speed (pitch not
  kept) and records it, so a long stretch captures quickly; the WAV is written at 48000/RATE Hz, so it plays at
  the real speed and pitch.

## Analysis (WAV in, text out; `dsp.mjs` reads WAVs and does FFTs)

- `survey.mjs WAV T0`: level and tonality every 2 s (songs vs talk and applause), and overall tuning.
- `zoom.mjs WAV OUT.png T0 T1 FLO FHI [MIDI,...]`: a log-frequency spectrogram, with rows marked at notes.
- `chords.mjs WAV T0 FROM TO`: chord estimates (chroma against templates, with Viterbi).
- `raga.mjs WAV`: pitch-class profile and the best Malkauns root. `melody.mjs WAV T0`: the melody's notes,
  time per note, transitions and glides.
- `timbre.mjs WAV`: plucks' overtone balance at 30 and 300 ms, decay per overtone, brightness over time.
- `notes.mjs WAV T0 T1 OUT.json`: plucks (onset times) and their pitch, snapped to Malkauns on D.
- `contours.mjs WAV T0 NOTES.json OUT.json` (`BS`: smoothing): each note's pitch movement until the next
  pluck. `bends.mjs WAV T0 NOTES.json`: prints them, for comparing a recording with our rebuild.
- `restyle.mjs NOTES.json OUT.json` (`MODE=step|meend|none`, `GLIDE` seconds): bends as steps or glides.
- `bands.mjs WAV T0 SECS LABEL`: balance per octave. `onset.mjs WAV T0 NOTES.json LABEL`: how hard notes start
  (first 15 ms vs the next 100) and how bright.

## Rebuilding a passage on our sitar

- `sitar-model.mjs`: the research model, with every option the listening rounds tried (`sitar.js` in the app
  is the chosen version). `sitar-one.mjs`: measures one note (env `SP`: options as JSON).
- `sitar-track.mjs NOTES.json OUT.f32` (env `SP`): the notes played on it, mono 48 kHz Float32. The chosen
  sound:
  `SP='{"body":[[100,10,0.9],[200,7,1.1],[1100,-11,0.8]],"jaw":7,"jawAt":0.3,"fixed":0.9,"taraf":0.6,"overlap":0.2,"ex":0.16,"attack":0.018,"wah":{"hz":1,"gain":12,"q":3,"from":2600,"peak":2600,"up":0.001,"settle":700,"tau":0.45}}'`
- `render.mjs NOTES.json TRACK.f32 OUTDIR` (env `TANG`): the track at the bells' loudness over the app's
  tanpura, in the app's reverb and echo, as `OUTDIR/mix-tan.f32` (stereo).
- `app-render.mjs MELODY.json SECS OUT.f32 [SEED]`: touch tones played the way the app plays them in malkauns
  (`sitar.js` itself, its meend, one melody string, `SITAR_CHIME`, over the tanpura at `TANPURA_LEVEL`, in the
  app's room), stereo. MELODY.json: `[{ t, midi, vel, pan, bend }]`, `bend` in semitones the note starts away
  from itself (+ above), or 0. Env `OPTS`: `{"sub": {level, at, rise, end}}` adds the touch tone's sine an octave below;
  `SITAR`: a variant copy of sitar.js. `app-render.html` copies those values from audio.js: update them if they change.
- `touch-melody.mjs [SEED] [SECS] > MELODY.json`: touch tones for `app-render.mjs`, cycling through the whole
  touch range, picked and bent as the app does (copies of audio.js values). Seed 7 bends about a quarter of the notes.
- `join.mjs OUT.wav REC.wav T0 SECS PART...`: the recording's excerpt, then each part (`name.f32:st` for
  stereo), at the same RMS. REC `-` for no recording (each part is then SECS long). For example:
  `node join.mjs data/work/test.wav data/captures/sanyal-3m30-9m30.wav 48 20 data/work/mix-tan.f32:st data/work/sitar.f32`

## Loudness and the app

- `loudness/run.mjs`: the guitar against the sitar on the same notes, and the pad against the tanpura, by
  perceived loudness (ITU BS.1770 K-weighting), RMS and a phone-speaker stand-in, dry and with the app's room.
  Plain RMS misleads: the sitar's gourd puts much of its energy below what a phone plays.
- `sitar-pluck.mjs`: how hard the app's sitar notes start across the range, with and without the touch
  tone's sine.
- `apptest.mjs`: loads the app from `localhost:8000` (serve the repo first), starts malkauns, and times
  touches before and after the sitar's worker has the notes; reports errors.

`render.html` and `loudness/index.html` hold copies of parts of audio.js (the reverb and echo, the bells, the
tanpura, the pad) at the levels of the time, with no gain from `TANPURA_LEVEL` or `SITAR_CHIME`: update them if
those parts change.
