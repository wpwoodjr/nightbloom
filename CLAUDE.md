# Nightbloom

A meditative painting toy: paint with light on black. Strokes look like
watercolor, are brightest under the fingers, then recede (shrink, swirl and
fade) into the darkness while generative ambient music plays. Plain HTML, CSS
and JS with WebGL2 and Web Audio. No build step, no dependencies. Installable
as a PWA.

- Live site: https://wpwoodjr.github.io/nightbloom/ (GitHub Pages from `main`, root folder)
- Repo: github.com/wpwoodjr/nightbloom, MIT license
- Deploy: commit and push to `main`. Pages rebuilds in about a minute, and installed apps pick up changes on their next launch.
- The owner plays it on an Android phone, so judge changes on mobile first: touch, performance, browser toolbars.

## Files

- `index.html`: page, CSS, launch screen (fading "nightbloom" title and the "touch to paint" prompt), sound and fullscreen buttons, service worker registration.
- `main.js`: WebGL2 renderer, input and brush logic. Tunables are at the top.
- `audio.js`: `Sound` module: pad chords, FM chimes, reverb and echo, brush noise, touch tones. Starts on the first touch (browsers block audio before a gesture).
- `sw.js`: service worker, based on the `pwa` skill's template (that skill's `test-sw.mjs` passes against it). Network first for every file with `cache: 'no-cache'` (checks with the server past GitHub Pages' 10-minute `max-age`; an unchanged file is a quick 304). Falls back to the saved copy when offline or after `NETWORK_TIMEOUT` (2.5 s). After a timeout, everything but pages comes from the cache for `SLOW_MODE` (30 s), still refreshed in the background. Pages always try the network, so a page and its scripts come from the same version. Responses go to the page marked `no-cache` (`checkEachTime`); otherwise a reload after a deploy could reuse the tab's in-memory old script. Pages are cached without their query string. If you add, rename or remove files, update `APP_SHELL` and bump `CACHE_VERSION`.
- `manifest.webmanifest` and icons: icons were rendered with a canvas script in headless Chromium (spiral trails on black). `icon-maskable-512.png` has extra padding.

## How rendering works (main.js)

Two half-float ping-pong textures hold the painting (RGBA8 fallback with scaled storage). Each frame does three main passes, plus two tiny ones that stop the flow from carrying the painting (see "Flow drift" below):

1. **Feedback**: resample the previous frame slightly smaller (`SHRINK`) and rotated (`ROTATE`) toward a slowly wandering vanishing point, warp it with a noise flow field (`FLOW`), and fade it (`DECAY`). Resampling uses **Catmull-Rom bicubic**. Bilinear blurs a little more every frame until everything turns to mush, and adding a sharpening kernel made the loop unstable (it blew out to white).
2. **Splat**: one draw per stroke segment per finger. Brush features: ragged noise edges, pigment granulation, pooled rim, white-hot core, and an "equivalent stacking" alpha formula.
3. **Display**: cheap bloom, finger glow, tone mapping, paper grain, vignette and dither.

### Stroke deposition: hard-won details, don't regress these

- A held-still finger paints a full dot each frame. A gliding bloom paints from where its center (`p.anchor`) was last frame to where it is now, with the same segments as a stroke: tiny ones shade like a dot (see below), and as the glide speeds up they shade more and more like a stroke. (Stamping a dot each frame while gliding, then switching to segments when it became a stroke, roughly doubled the paint at once: a puff.) A moving finger paints segments **without hard caps**: each segment fades in and out over the brush's chord (half chord `hw = sqrt(R² − d²)`). Adjacent segments add up exactly to one smooth stroke, and the weight is multiplied by `max(1, 2·hw/L)` so a pixel gets paint in proportion to how long the brush covered it.
  - Round overlapping caps caused **beads** (double paint at every joint).
  - Hard flat cuts caused **combing**: the painting shifts each frame, so the seams no longer lined up.
  - Pure one-coverage weighting made moving strokes **far dimmer** than holding still.
- A segment shades by distance across the stroke only when it's long enough (`L` over 0.12 of the brush radius; blended down to 0.03). Shorter ones shade by distance from the segment (a capsule), i.e. from the brush. A finger stopping, before it counts as held, draws tiny segments in jittery directions, and shaded across them they filled a hard-edged disc nearly twice the brush's size (the owner's screenshot: a big circle where a stroke stopped). The chord weighting stays across.
- **Short segments shade along the smoothed direction of travel** (`dirS`, averaged over about half a brush radius of travel, blending to the segment's own direction from 0.3 to 1 brush radius long). A segment's shading reaches ~2 radii along its direction, so at slow speed a pixel of finger jitter swung the walls by a good part of the brush: frills on every slow stroke, which showed most where a smooth glide (its bloom center is smoothed) turned into a stroke. `L` is then the segment's length along that direction. Stars reset `dirS`.
- Weights above 1 go through `aw = 1 − (1 − a)^w`, scaling RGB to match, so the blend (`ONE, ONE_MINUS_SRC_ALPHA`) stays valid.
- Every color term must carry some alpha. Otherwise repeated painting in one spot piles up light without limit (blooms went white).

### Brush size

`BRUSH × speedF × contact × bloom`:

- **speedF**: `0.1 + 1.3 / (1 + 2.5·speed)`. Slow strokes are fat, flicks are thin.
- **Touch start**: a new touch begins at `TAP_SIZE` (0.3) of the resting size and swells to full over `SETTLE_TIME` (0.3 s) of holding still, so quick taps leave small dots. When a moving stroke stops, it swells from its current size instead (no pinch). For the first 0.2–0.25 s of a stroke, speed rises and the radius shrinks faster, so fast swipes are thin from the start. The stillness history is seeded at `pointerdown`; otherwise every touch's first frame counted as still and got the fattest brush.
- **contact**: `PointerEvent` width/height compared with a typical size learned from recent touches (clamped 0.5–2). Devices that report a constant size are unaffected.
- **Bloom**: holding still spreads the dab (`BLOOM_*`). "Still" means **net** movement over the last 0.3 s, not instantaneous speed, because a resting finger jitters constantly. It has hysteresis: still below `STILL_ENTER` (0.09 screen heights/s), moving again only above `STILL_EXIT` (0.3; was 0.2 before the bloom shrank with speed). With a single 0.06 threshold, a finger that crept or rolled after stopping stayed "moving" or flickered, and painted a hard, defined blob instead of blooming (a slow moving brush stamps a full dot each frame). The bloom center (`p.anchor`) glides after the finger.
  - The bloom outline is defined in the dab's own frame (lobes and frills by direction around the center, distance relative to the radius), so it grows smoothly instead of averaging into a disc.
  - The finger glow and the white core stay finger-sized during a bloom.
  - **Bloom shrinks with glide speed**: `p.calm` scales it by net movement, full up to `CALM_BELOW` (0.08 screen heights/s: the owner likes slow blooming glides), a smoothstep down to none at `STILL_EXIT`, shrinking with a ~0.5 s time constant (regrowing ~0.33 s). The brush's own size shrinks with it, from the resting size toward a moving brush's size for the glide's speed (`glideF`), so little narrowing is left when the glide turns into a stroke. It used to keep the full resting size until then and narrow much faster after, leaving the bloom's front ring behind as a puff with the line coming out of it (the owner: "all of a sudden a puff appears and it turns into a line"). A glide used to keep growing to full size, so where the finger sped up it left a big splash that looked like an explosion, with the strand coming out of it (seen in the owner's screenshots). The first try (full only below 0.03, squared down to none at 0.2, ~1/6 s) shrank too early and too fast.
  - **Moving off a bloom** (e.g. a gliding bloom, which paints a pale "tube" with a bright rim, that speeds up), the brush tapers into a plain strand over `TAPER_DIST` (0.45 screen heights; time counts as moving at `TAPER_PACE`, 0.2 screen heights/s, so a slow move finishes it too), eased in and out (smoothstep), so the tube's walls start parallel and curve into the line. An exponential taper (0.15 screen heights plus ~1/3 s) shrank fastest at the start, bending the walls in at a corner, and the owner found it too quick. It tapers its width (`p.carry`, from the width it had) and its look (`p.look`: the bloom's wash and dimmer brightness), and the stroke starts from the bloom's anchor. While gliding, the anchor keeps up with the finger (`dt·(2 + 25·net)`, divided by `p.calm`, at least 0.15), so the tube doesn't trail far behind, and it closes in as the bloom fades with speed. Without the `p.calm` part it trailed about half the brush behind when the glide turned into a stroke, and the white core jumped forward to the finger. (Following a smoothed point for a moment after the switch, to hide jitter, didn't help: see the smoothed direction above.) The tube's walls carry on and narrow into the line.
    - **Segments blend size and wash along their length** (`rA`/`washA` at the start, `rB`/`washB` at the end, from last frame's to this frame's), held at the end values past the ends, so overlapping segments agree at every point. With one size per segment, a brush changing size quickly drew each segment's rim at a different width: lace and streaks. (Extrapolating past the ends grew `r` past the quad's `R`, and the cut left straight-edged blocks.)
    - **A washed segment is shaped like the bloom**: its lobes, frills and edge noise sit around the brush (the segment's end `b`), and it's round ahead of the brush; it blends to the line's shape (screen-fixed noise, flat across) as the wash fades. The bloom and the line used to be drawn two ways: the bloom's noise moves with the finger and averages into smooth tube walls, the line's is fixed on screen, which at bloom size broke the walls into froth that the line came out of (the owner: "the tube suddenly turns into a line"). Now the walls curve in like a horn.
    - The line's edge noise blends two fixed scales by the brush size (`lv`), since `r` varies from pixel to pixel; one scale per pixel drew blocky seams.
    - Tried and rejected: dropping straight to the plain size (a jump); tapering from the whole bloom's width *with one size per segment* (a puff on an abrupt speed-up; a gradual speed-up in tests hid it); switching the look at once (the owner's screenshot: tube, then suddenly a solid line); no rim while tapering (the tube ended in a ring-shaped cap with the line coming out of it, still jarring).

### Flicks: shooting stars

Lift the finger while it's still moving fast (`FLICK_SPEED`, 1.4 screen heights/s, measured over the last 80 ms up to the `pointerup` itself, so stopping before lifting doesn't count; `pointercancel` never counts) and the light flies on as a shooting star (`stars`, `drawStar`):

- it starts from the stroke's last drawn point and undrawn queue with `startCap` 0, so it continues the stroke seamlessly through the same chord-weighted segments.
- it flies at 0.45× the release speed (capped), slows (`STAR_DRAG`), turns at a steady random rate so it ends in a curl, drifts in hue, twinkles in radius, and fades over `STAR_LIFE` (1.8 s). Its head gets a finger glow.
- it bounces off the screen's edges, with a soft high bell (`Sound.bounce`).
- it sheds short-lived sparks (`sparks`, tiny stars without sparks or glow). Longer, faster sparks looked like fern fronds.
- `Sound.flick` plays a rising run of 3–5 bells from the flick's height, panned the way it flies. Up to `MAX_STARS` (6) at once; stars and sparks keep the idle timer awake.

### Other gotchas

- **Flow drift**: the flow field spans only a few noise cells across the screen, so it doesn't average out. It used to carry the whole painting right and up, the same way every launch (since `time` starts at 0). Now:
  - two tiny GPU passes compute the paint-weighted average flow: `FLOWCELLS_FS` on a 32×32 grid, then `FLOWMEAN_FS` into one pixel. The feedback pass subtracts it, so strokes warp and swirl but the painting as a whole doesn't slide.
  - the flow starts at a random point in its pattern each launch (`flowT0`).
  - keep the average on the GPU, computed by the same `FLOW_GLSL` code as the feedback pass. A CPU (JS) copy of the average went wrong on the owner's phone: mobile GPUs can convert large `uint`s to float differently, the average no longer matched, and the drift got much faster. The flow's integer hash also sticks to well-defined conversions (non-negative int→uint, only 24 bits to float).
- **Idle**: after `SLEEP_AFTER` (60 s) with no finger down (the painting fades to black by about 50 s), the frame loop clears the painting, draws one black frame and stops. `wake()` restarts it on `pointerdown` and on resize. Sound keeps running on its own timers. Separately, the buttons dim to 35% (`body.dim`) `ICON_DIM_AFTER` (60 s) after launch and stay dim.
- Clamp `dt` to ≥ 0. The first `requestAnimationFrame` timestamp can be earlier than `performance.now()` taken at startup, which made the brush deposit negative paint.
- The canvas is `inset: 0; width: 100%; height: 100%`, and touches map through `canvas.getBoundingClientRect()`. Using `100vh` or `innerHeight` put touches off near the bottom of the screen on mobile whenever the browser toolbar was showing.
- **Fullscreen button** (follows the `fullscreen-button` skill): shown only when `canToggleFS()`. That means the API exists (iPhones have none), and either fullscreen is on (so the button can exit) or the page isn't a fullscreen installed app, unless `appInWindow()` says that app is really in a window. `display-mode: fullscreen` alone can't be trusted: ChromeOS/Googlebook installed apps report it in a normal window. `appInWindow()` compares `outerWidth`/`outerHeight` with `screen` and `screen.avail*`: less than 90% of the screen, or no bigger than the room beside a taskbar. The 90% leaves room for the black strip by a camera cutout in a phone's fullscreen app. Listen to only one change event (Chrome fires both the plain and webkit ones), and lay out again 400 ms after it, because phones report the final size late.
- **Browser gestures are blocked**: `touch-action: none` on the canvas, `touchmove` cancelled, and Safari's `gesturestart`/`gesturechange`/`gestureend` cancelled, because Safari ignores `user-scalable=no` and would pinch-zoom on two-finger painting. iPadOS four- and five-finger multitasking gestures can't be blocked by a page; the user can turn them off in Settings, or use Guided Access.
- Mobile Chrome's `PointerEvent.width`/`height` are in CSS px. Use `getCoalescedEvents()` for smooth strokes.

## Audio (audio.js)

- D major pentatonic over slowly changing chords (D, Bm, G, A, Em), each held 14–20 s with long crossfades. Sparse ambient chimes play every 2.5–8.5 s.
- **Idle**: when nobody is painting, the music gives way to rustling leaves (times in seconds after the last finger lifts):
  - as the painting fades (`CHIMES_FROM`–`CHIMES_TO`, 12–30 s), ambient chimes get 5× rarer (`IDLE_RARITY`). The chime timer keeps ticking and skips most chimes, so they return within a few seconds of the next touch.
  - later (`LEAVES_FROM`–`LEAVES_TO`, 30–55 s), the pad drops to `IDLE_PAD` (10%), the remaining ambient chimes to `IDLE_CHIME` (half volume), and the leaves rise to `LEAVES_LEVEL`.
  - the leaves are a 9 s stereo loop of tiny noise crackles (denser in gusts), plus band-passed wind, under a wandering "gust" gain. The loop is built the first time it's needed. `idleTick()` runs every 250 ms and drifts into the leaves slowly (time constant 3 s).
  - on a touch, the pad returns with a 1.2 s time constant and the leaves fade out gently (`LEAVES_FADE_OUT`, 4 s: mostly gone in about 9 s). Faster fades (0.4 s, then 2 s) felt too abrupt.
- **iPhone/iPad**: `usePlayback()` sets `navigator.audioSession.type = 'playback'` (Safari's Audio Session API), so Silent mode doesn't mute it. Safari's default for Web Audio is ambient, which the silent switch mutes. Switching stops the user's own music, so it's called only when our sound is about to play: in `start()` when not muted, and on unmute. It's never called at load or while muted; the mute button toggles before calling `start()` for the same reason. Browsers without the API (Chrome) ignore it.
- **Screen off / hidden**: the context is suspended, and its clock stops, but `setTimeout` loops keep firing in the background. `chordLoop` and `ambientChime` skip their notes unless `ctx.state === 'running'`. Otherwise every chord and chime scheduled while hidden started at once on resume (76 oscillators after 40 s hidden), which crackled on a Googlebook.
- **Touch tone**: lower notes for darker colors (luminance picks the octave), hue picks the scale step, and saturation makes the attack more glassy.
- **While painting**: chimes pitched by height on screen, plus band-passed noise whose loudness follows finger speed.
- **Flicks**: `flick()` is a rising bell run (staggered with `chime()`'s `delay`), and `bounce()` a single high bell (at most one per 0.12 s). Both skip while muted or asleep.
- `VOLUME` is the master level, set at once so the first touch's tone is audible; only the pad bus fades in. (A master fade-in made the first touch silent.) `M` mutes.
- **Muted** (`toggleMute`): the master fades to 0, then the context is suspended after 2 s to save battery. Touch tones and `update()` skip their notes while muted or asleep, so nothing piles up for unmute. The visibility handler and `start()` don't resume a muted context; unmuting resumes it (the button is a gesture).
- **Startup**: `build()` creates the whole graph, including the reverb impulse, about 100 ms after page load, paused (`suspended`). `start()` (first touch) only resumes it and starts the chords, so the first tone is quick and has its full reverb. Android doesn't count a touch's `pointerdown` as a gesture, so the resume may only succeed on `pointerup`; main.js calls `Sound.start()` on both.

## Testing without a phone

Use headless Chromium (`/usr/bin/chromium`). Node 20 is available, but there's no PIL or Playwright.

- **Use `--use-angle=gl`.** The default SwiftShader renderer had a bug that reads a uniform (`res` in the splat shader) as zero, turning everything into NaN and a black screen. That was the renderer's bug, not ours.
- `--screenshot` returns white for this WebGL page. Instead, make a test copy with `preserveDrawingBuffer: true`, write `canvas.toDataURL()` into the DOM after a delay, run with `--dump-dom --virtual-time-budget=N`, and decode the PNG.
- Under virtual time `requestAnimationFrame` barely runs. Shim it with `requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16)` in an injected script that loads before `main.js`.
- Simulate touches with `new PointerEvent('pointerdown'|'pointermove'|'pointerup', { pointerId, clientX, clientY, width, height, pointerType: 'touch', bubbles: true })` dispatched on `#c`.
- For service worker and installability checks, drive Chromium over CDP: run with `--remote-debugging-port`, use `node --experimental-websocket`, and call `Page.getInstallabilityErrors`, `Page.getAppManifest`, and `Network.emulateNetworkConditions` for offline. Service workers need `localhost` or HTTPS.
- Keep test files in the session scratchpad, not in the repo.

## Local serving

`python3 -m http.server 8000` in this folder, then open http://localhost:8000. From the same phone, `localhost` works through the Android Linux terminal's port forwarding, and service workers only run on `localhost` or HTTPS, not a LAN IP. The published HTTPS site is the normal way to play and install it.
