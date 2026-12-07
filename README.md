# Nightbloom

Paint with light in the dark. Touch the screen and colors bloom under your
fingers like watercolor, then the trails slowly drift into the darkness,
shrinking and fading as they go, to a soft generative ambient score.

**Play it:** https://wpwoodjr.github.io/nightbloom/

It runs in the browser and installs as an app (PWA) that works offline.

## How it plays

- **Paint** with one finger or several at once. Each stroke gets its own color,
  and the hue drifts as you paint.
- **Line width** follows how you paint: slow strokes are broad, quick flicks
  are fine threads, and a flat finger paints wider than a fingertip (on
  devices that report touch size).
- **Hold still** and the paint spreads outward into a watercolor bloom.
- **Flick** (lift your finger while it's still moving fast) and the light flies
  on as a shooting star, shedding sparks, bouncing off the edges with a soft
  bell, and curling to a stop.
- **Palettes:** choose one at launch, or switch with the palette button. Each
  has its own colors and its own music:
  - **spectrum**: the full rainbow, over D major pentatonic chords.
  - **aurora**: greens, teals, violet and magenta, in A Lydian.
  - **taro patch**: Hawaiian slack key guitar in open G, every note plucked,
    with the A7 → D7 → G vamp.
  - **malkauns**: the late-night raga on sitar, over a tanpura drone. A flicked
    star ends in a dancer's twirling skirt.
- **Sound:** a slowly changing pad (or drone) and distant chimes play in the
  background. Each touch rings a soft note pitched by its color (darker colors
  are lower), and strokes add chimes and a breath of sound that follows your
  speed. Left alone, the music gives way to rustling leaves.

Controls: the buttons in the upper right switch palettes and toggle sound and
fullscreen. On a keyboard, `P` switches palettes, `M` mutes, `F` toggles
fullscreen and `C` clears the canvas.

## How it works

- `main.js`: WebGL2 renderer. Every frame the painting is redrawn slightly
  smaller and rotated toward a slowly wandering vanishing point, warped by a
  gentle flow field, and faded. Strokes are watercolor dabs with ragged edges,
  pigment granulation and pooled rims.
- `audio.js`: Web Audio generative music (pad, FM chimes, reverb, echo, a
  Karplus–Strong guitar string, a tanpura) and touch sounds. No audio files.
- `sitar.js`: the sitar's notes (a string with the buzz of its flat bridge,
  its vowel and sympathetic strings), computed in a Web Worker in the
  background. The guitar and the sitar were matched by ear and measurement to
  recordings, with the tools in `tools/audio/`.
- `sw.js`: service worker. Always fetches the latest files, falling back to the
  saved copy when offline or when the server takes longer than 2.5 seconds.

There is no build step and there are no dependencies. To run it locally, serve the
folder over HTTP, for example `python3 -m http.server 8000`, then open
http://localhost:8000. Requires a browser with WebGL2.

## License

[MIT](LICENSE)
