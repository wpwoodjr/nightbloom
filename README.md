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
- **Sound:** a slowly changing pad and distant chimes play in the background.
  Each touch rings a soft note pitched by its color (darker colors are lower),
  and strokes add chimes and a breath of sound that follows your speed.

Controls: the buttons in the upper right toggle sound and fullscreen.
On a keyboard, `M` mutes, `F` toggles fullscreen and `C` clears the canvas.

## How it works

- `main.js`: WebGL2 renderer. Every frame the painting is redrawn slightly
  smaller and rotated toward a slowly wandering vanishing point, warped by a
  gentle flow field, and faded. Strokes are watercolor dabs with ragged edges,
  pigment granulation and pooled rims.
- `audio.js`: Web Audio generative music (pad, FM chimes, reverb, echo) and
  touch sounds. No audio files.
- `sw.js`: service worker. Always fetches the latest files, falling back to the
  saved copy when offline or when the server takes longer than 2.5 seconds.

There is no build step and there are no dependencies. To run it locally, serve the
folder over HTTP, for example `python3 -m http.server 8000`, then open
http://localhost:8000. Requires a browser with WebGL2.

## License

[MIT](LICENSE)
