// Watercolor light painting on black.
// Every frame the painting is resampled slightly smaller (toward a slowly
// drifting vanishing point), rotated, warped by a gentle flow field, diffused
// and faded, so trails recede into the darkness.
'use strict';

(() => {
  const canvas = document.getElementById('c');
  const hint = document.getElementById('hint');
  const muteBtn = document.getElementById('mute');

  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, powerPreference: 'high-performance',
  });
  if (!gl) { hint.innerHTML = 'WebGL2 is not available on this device'; return; }

  // ---- tunables ------------------------------------------------------------
  const MAXP = 10;
  const SHRINK = 0.075;    // per second; how fast trails recede (shrink)
  const ROTATE = 0.035;    // radians per second of slow swirl
  const DECAY = 0.16;      // per second; fade into darkness
  const FLOW = 0.09;       // strength of the watery flow field
  const MAX_SIM_PIXELS = 1.6e6;
  // With no finger down for this long, the painting has faded to black (by
  // about 50 s), so stop rendering until the next touch to save battery.
  const SLEEP_AFTER = 60;
  // A moving finger with no new input for up to this many seconds is waiting
  // for the touchscreen's next report, not stopping (see drawStroke).
  const INPUT_GAP = 0.05;
  // The buttons dim this long after launch, and stay dim.
  const ICON_DIM_AFTER = 60000;
  // Brush size = BRUSH * speed factor * finger contact factor * bloom.
  const BRUSH = 0.034;       // base radius, as a fraction of the screen's short side
  const TAP_SIZE = 0.3;      // a new touch starts at this fraction of the resting size...
  const SETTLE_TIME = 0.3;   // ...and swells to full resting size over this many seconds held still
  const BLOOM_DELAY = 0.35;  // seconds of holding still before paint starts to spread
  const BLOOM_TIME = 3.2;    // seconds to reach full bloom
  const BLOOM_MAX = 3.4;     // full bloom radius multiplier
  // A finger counts as still below STILL_ENTER (net movement, screen heights
  // per second) and stays still until it passes STILL_EXIT. A resting finger
  // creeps and rolls a little: with one threshold (0.06) it could stay
  // "moving", or flicker, and paint a hard blob instead of blooming.
  const STILL_ENTER = 0.09;
  const STILL_EXIT = 0.3;
  // A finger moving off a bloom tapers from the bloom's width to its own over
  // this distance (screen heights), eased in and out, so the tube's walls
  // start parallel and curve into the line. Time counts too, as if moving at
  // TAPER_PACE (screen heights/s), so a slow move still finishes it.
  const TAPER_DIST = 0.45;
  const TAPER_PACE = 0.2;
  const CALM_BELOW = 0.08;   // net movement (screen heights/s) up to which a gliding finger still blooms fully
  const SUBSTAMPS = 12;     // max bloom stamps per segment when a bloom-like brush moves fast (smooths per-frame rims)
  // Flick: lift the finger while it's moving fast, and the light flies on as
  // a shooting star that sheds sparks, bounces off the screen's edges, and
  // slows, curls and fades.
  const FLICK_SPEED = 1.4;   // release speed (screen heights per second) that counts as a flick
  const STAR_LIFE = 1.8;     // seconds a shooting star lasts
  const STAR_DRAG = 1.6;     // per second: how quickly it slows
  const MAX_STARS = 6;
  // Malkauns (a palette's `skirt`): a flicked star, nearly stopped, twirls
  // into a dancer's skirt (a Kathak twirl), seen from the side: a bell of
  // soft fabric in a few colors from its head, opening the way it was
  // heading, flaring out to a wide, ruffled hem, swaying, then fading. (Seen from above, a twirling
  // skirt is a disc of spokes: it looked like a dandelion.)
  const SKIRT_AT = 0.3;       // twirls when down to this share of its starting speed (or fading)
  const SKIRT_LIFE = 2;       // seconds the skirt lasts (1.6 with a 0.6 s flare)
  const SKIRT_FLARE = 1;      // seconds to open from a bud to fully flared (0.6, from part open, was abrupt)
  const SKIRT_IN = 0.4;       // seconds to fade in (0.15 popped)
  const SKIRT_BRAKE = 3;      // the star's drag once it twirls (6 stopped it short)
  const SKIRT_PLEATS = 12;    // folds round the skirt
  const SKIRT_LENGTH = 0.24;  // waist to hem, fully flared (screen heights)
  const SKIRT_ANGLE = 0.72;   // the fabric's angle from the bell's axis, fully flared (radians; 0.9 flared a bit much)
  const SKIRT_TILT = 0.3;     // the hem's ellipse: depth / width (how far we see under it)
  const SKIRT_SPIN = 0.35;    // turns per second (1.3 twisted: the owner wanted it to swoosh)
  const SKIRT_SWAY = 0.7;     // sways per second
  const SKIRT_SCALLOPS = 6;   // waves round the hem
  const SKIRT_WASH = 0.12;    // the fabric: paint per frame
  const SKIRT_HEM = 0.3;      // the hem's edge: paint per frame

  // ---- shaders -------------------------------------------------------------
  const NOISE = `
    // The input is wrapped to small whole numbers first. With large inputs
    // (a stroke's seed plus the finer octaves reach the thousands), the GPU
    // computed a cell corner shared by two cells slightly differently from
    // each side (e.g. (i+1)*k folded into i*k + k), and this hash turns any
    // tiny difference into a different value: the noise jumped at cell
    // borders, drawing straight seams and blocky steps across blooms.
    float hash(vec2 p){ p = mod(p, 256.); p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
    float vnoise(vec2 p){
      vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
      return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
    }
    float fbm(vec2 p){
      float v = 0., a = .5;
      for (int i = 0; i < 4; i++){ v += a*vnoise(p); p = p*2.03 + vec2(17.1, 9.3); a *= .5; }
      return v / .9375;
    }`;

  // The watery flow. It spans only a few noise cells across the screen, so its
  // average isn't zero: left alone it pushed the paint one way (right and up,
  // the same every launch, since time starts at 0). Two tiny passes average the
  // flow weighted by where the paint is (FLOWCELLS_FS, FLOWMEAN_FS), and the
  // feedback pass subtracts that, leaving only local swirls.
  // All run on the GPU from this same code, so they agree even on GPUs whose
  // number conversions differ from JS (a CPU copy of the average went wrong on
  // a phone and made the drift worse).
  const FLOW_GLSL = `
    // Integer hash, kept to well-defined operations: non-negative before the
    // int->uint conversion, and only 24 bits converted to float. Needs highp
    // int: at mediump (16 bits on some GPUs) it overflowed to a near-constant
    // and the flow stopped swirling (a Chromebook).
    float ihash(vec2 p){
      uvec2 q = uvec2(ivec2(p) + 65536) * uvec2(1597334673u, 3812015801u);
      return float(((q.x ^ q.y) * 1597334673u) >> 8u) * (1./16777215.);
    }
    float fnoise(vec2 p){
      vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
      return mix(mix(ihash(i), ihash(i+vec2(1,0)), u.x), mix(ihash(i+vec2(0,1)), ihash(i+vec2(1,1)), u.x), u.y);
    }
    // p: position relative to the vanishing point, in aspect-corrected units
    vec2 flowAt(vec2 p, float time){
      vec2 q = p*2.2;
      vec2 f = vec2(fnoise(q + vec2(0., time*.06)), fnoise(q + vec2(7.3, 2.1) - time*.06)) - .5;
      return f + .5*(vec2(fnoise(q*3.3 + vec2(3., time*.1)), fnoise(q*3.3 + vec2(1.7, 9.) - time*.1)) - .5);
    }`;

  // Net drift removal, in two tiny passes:
  // 1. FLOWCELLS_FS, on a 32x32 grid: the flow at each cell, and how much paint
  //    is in it (16 taps). A faint Gaussian around the vanishing point keeps it
  //    defined on an empty screen.
  // 2. FLOWMEAN_FS, one pixel: the paint-weighted average of the flow.
  // Subtracting that keeps the painting as a whole from sliding anywhere: it
  // still warps and swirls, but its centre stays put. Values are stored as
  // x*.5+.5 so they also fit 8-bit targets.
  const CELLS = 32;
  const FLOWCELLS_FS = `#version 300 es
    precision highp float; precision highp int; // (int defaults to mediump: 16 bits on some GPUs)
    out vec4 o;
    uniform sampler2D paint;
    uniform vec2 center;
    uniform float aspX, time;
    ${FLOW_GLSL}
    void main(){
      vec2 cell = floor(gl_FragCoord.xy), uv = (cell + .5)/${CELLS}.;
      float b = 0.;
      for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++)
        b += dot(texture(paint, (cell + (vec2(i, j) + .5)/4.)/${CELLS}.).rgb, vec3(1.));
      vec2 p = (uv - center) * vec2(aspX, 1.);
      float w = b/16. + .002*exp(-dot(p, p)/(2.*.25*.25));
      o = vec4(flowAt(p, time)*.5 + .5, w, 1.);
    }`;
  const FLOWMEAN_FS = `#version 300 es
    precision highp float; precision highp int; // (int defaults to mediump: 16 bits on some GPUs)
    out vec4 o;
    uniform sampler2D cells;
    void main(){
      vec2 sum = vec2(0.); float sw = 0.;
      for (int j = 0; j < ${CELLS}; j++) for (int i = 0; i < ${CELLS}; i++) {
        vec4 c = texelFetch(cells, ivec2(i, j), 0);
        sum += c.z*(c.xy*2. - 1.); sw += c.z;
      }
      o = vec4(sum/max(sw, 1e-6)*.5 + .5, 0., 1.);
    }`;

  const VS = `#version 300 es
    in vec2 pos; out vec2 uv;
    void main(){ uv = pos*.5+.5; gl_Position = vec4(pos, 0., 1.); }`;

  const FEEDBACK_FS = `#version 300 es
    precision highp float; precision highp int; // (int defaults to mediump: 16 bits on some GPUs)
    in vec2 uv; out vec4 o;
    uniform sampler2D prev;
    uniform vec2 res, center;
    uniform float dt, time, shrink, rot, decay, flowAmt, floorSub;
    uniform sampler2D flowMeanTex;
    ${NOISE}
    ${FLOW_GLSL}
    vec4 sampleCR(sampler2D tex, vec2 uv, vec2 size){
      vec2 sp = uv*size, t1 = floor(sp - .5) + .5, f = sp - t1;
      vec2 w0 = f*(-.5 + f*(1. - .5*f)), w1 = 1. + f*f*(-2.5 + 1.5*f);
      vec2 w2 = f*(.5 + f*(2. - 1.5*f)), w3 = f*f*(-.5 + .5*f);
      vec2 w12 = w1 + w2;
      vec2 t0 = (t1 - 1.)/size, t3 = (t1 + 2.)/size, t12 = (t1 + w2/w12)/size;
      return (texture(tex, vec2(t0.x, t0.y))*w0.x + texture(tex, vec2(t12.x, t0.y))*w12.x + texture(tex, vec2(t3.x, t0.y))*w3.x)*w0.y
           + (texture(tex, vec2(t0.x, t12.y))*w0.x + texture(tex, vec2(t12.x, t12.y))*w12.x + texture(tex, vec2(t3.x, t12.y))*w3.x)*w12.y
           + (texture(tex, vec2(t0.x, t3.y))*w0.x + texture(tex, vec2(t12.x, t3.y))*w12.x + texture(tex, vec2(t3.x, t3.y))*w3.x)*w3.y;
    }
    void main(){
      vec2 asp = vec2(res.x/res.y, 1.);
      vec2 p = (uv - center) * asp;
      float a = rot*dt;
      p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p * exp(shrink*dt);
      vec2 flowMean = texture(flowMeanTex, vec2(.5)).xy*2. - 1.;
      p += (flowAt(p, time) - flowMean) * flowAmt * dt;
      vec2 s = p/asp + center;
      // Bicubic resample: bilinear would soften the painting a little more
      // every frame; Catmull-Rom keeps pigment edges crisp and never amplifies.
      vec4 c = sampleCR(prev, s, res);
      vec2 inb = step(vec2(0.), s) * step(s, vec2(1.));
      c *= inb.x*inb.y * exp(-decay*dt);
      o = max(c - floorSub, 0.);
    }`;

  const SPLAT_FS = `#version 300 es
    precision highp float; precision highp int; // (int defaults to mediump: 16 bits on some GPUs)
    in vec2 uv; out vec4 o;
    uniform vec2 res, a, b, dirS; // dirS: the brush's smoothed direction of travel
    // rA, washA: the brush at the segment's start (a); rB, washB: at its end (b)
    uniform float rA, rB, strength, seed, storeScale, startCap, washA, washB, time;
    uniform float rPlain; // a plain stroke's radius at this speed (no bloom)
    // The least paint a segment leaves on a pixel it crosses, in this frame's
    // strokes: one 60 Hz frame's worth, max(1, 1/(60 dt)) (see segWeight).
    // Also turns a segment's length into a 60 Hz frame's (L*minW) wherever
    // it's compared with the brush size: those thresholds were tuned at 60 fps,
    // and above it every segment is shorter, so the brush would shade and
    // shape itself as if it moved slower.
    uniform float minW;
    uniform vec3 color;
    ${NOISE}
    void main(){
      vec2 asp = vec2(res.x/res.y, 1.);
      vec2 p = uv*asp, pa = a*asp, ba = b*asp - pa;
      // Paint a moving brush as if it were stamped every instant along the
      // segment: each pixel gets paint in proportion to how long the brush
      // overlapped it (its chord across the brush / segment length), exactly like
      // holding still. Segment ends fade in/out over that chord, so consecutive
      // segments add up to one smooth stroke with no beads or seams, even when
      // the painting shifts a little between frames.
      float L = length(ba);
      float r = rB, wash = washB;
      float R = max(rA, rB)*1.9;
      float d, s = 0., w = 1., dCore = -1., bloomShape = 0.;
      float dLine, inv = 1., nz = 0.; int nSub = 1; // bloom stamps (below)
      if (L < 1e-6) {
        d = length(p - pa);                    // finger held still: a dot
      } else {
        // A short segment (slow brush) is shaded along the smoothed direction
        // of travel. Its own direction carries the finger's jitter, and the
        // shading reaches ~2 brush radii along it, so a pixel of jitter
        // swung the walls by a good part of the brush: frills on every slow
        // stroke (hidden on a glide, whose bloom centre is smoothed).
        vec2 dir = ba/L, rel = p - pa;
        if (dot(dirS, dirS) > .5) dir = normalize(mix(dirS, dir, smoothstep(.3, 1., L*minW/max(rA, rB))));
        L = max(dot(ba, dir), 1e-5);
        s = dot(rel, dir);
        d = abs(dir.x*rel.y - dir.y*rel.x);
        // The brush's size and wash blend along the segment (held at the end
        // values past its ends), so overlapping segments agree on them at
        // every point. With one size per segment, a brush changing size
        // quickly (tapering off a bloom) drew each segment's rim at a different
        // width: lace and streaks. (Extrapolating past the ends grew r beyond
        // R on one side, and the cut at R left straight-edged blocks.)
        float f = clamp(s/L, 0., 1.);
        r = mix(rA, rB, f);
        wash = clamp(mix(washA, washB, f), 0., 1.);
        float hw = max(sqrt(max(R*R - d*d, 0.)), 1e-4); // half chord
        float fadeOut = clamp(.5 + (s - L)/(2.*hw), 0., 1.);
        if (startCap > .5) {
          if (s < 0.) d = length(rel);         // round start of a new stroke
          w = (1. - fadeOut) * minW;
        } else {
          // A brush moving less than its chord per frame covers a pixel for
          // 2hw/L frames. Moving faster, it crosses it within one frame, so it
          // gets the minimum: one 60 Hz frame's worth (minW), not one frame's,
          // since strength scales with the frame time. With one frame's worth,
          // fast strokes, stars and sparks got 60/fps as much paint above 60
          // fps (thin, faint lines on a Googlebook running up to 95 fps).
          w = (clamp(.5 + s/(2.*hw), 0., 1.) - fadeOut) * max(minW, 2.*hw/L);
        }
        // Shade by distance across the stroke only when the segment is long
        // enough to be a stroke. A nearly still brush (a finger stopping, before
        // it counts as held) draws tiny segments in jittery directions, and
        // shaded across them each filled a hard-edged disc nearly twice the
        // brush's size. Shade those by distance from the segment instead (from
        // the brush, like the held dab). (The chord above stays across.)
        float dc = s < 0. ? length(rel) : (s > L ? length(rel - ba) : d);
        float dPerp = d;
        d = mix(dc, d, smoothstep(.03, .12, L*minW/max(rA, rB)));
        // Bloom-like: has the bloom's look, or is clearly wider than a plain
        // stroke at this speed (tapering off a bloom)
        bloomShape = max(smoothstep(0., .35, wash), smoothstep(1.3, 2.2, r/max(rPlain, 1e-4)));
        // A bloom-like brush shades by distance from the segment (like the
        // glide it continues), not across the stroke: each segment's paint
        // fades in up to ~2 radii behind its start, and at bloom size that
        // tail, shaded as if the brush had swept there, smeared a blob back
        // over the bloom, opposite to the finger (the owner's recording).
        d = mix(d, dc, bloomShape);
        // A bloom-like brush's white core is much narrower than the brush, so
        // shaded across the stroke it reached ~2 brush radii ahead of the
        // slow, wide brush: a white streak shooting out of a bloom as its
        // glide turned into a stroke (seen replaying the owner's recording).
        // Its core stays around the segment until segments are long enough
        // to join it into a line (many overlapping segments, no beads).
        // (Plain strokes keep their core line: done for them too, slow
        // strokes lost much of it.)
        dCore = mix(d, mix(dc, dPerp, smoothstep(.15, .6, L*minW/R)), bloomShape);
      }
      if (d > R || w <= 0.) discard;
      // ragged watercolor edge
      float dn;
      if (L < 1e-6) {
        // Resting dab / bloom. Its outline is defined by direction around the
        // centre (big lobes + fine frills) and distance relative to the radius,
        // so as a bloom grows it expands smoothly, keeping its irregular shape.
        vec2 rel = p - pa, cs = rel / max(d, 1e-6);
        float lobes = fbm(cs*.9 + seed) - .5;
        // frills vary with relative distance too (stable at the rim, d~r), so
        // they read as a soft cauliflower edge rather than radial rays
        float frill = fbm(cs*3. + seed*1.7 + vec2(d/r*1.4)) - .5;
        dn = d / max(.35, 1. + (lobes*1.3 + frill*.25)*wash);
        dn += (fbm(rel/r*1.75 + seed) - .5)*r*.8*(1. - .6*wash);
        // finer raggedness on top (the owner liked the spiky edge that the
        // hash's old seams used to give; this is the same without the seams)
        dn += (fbm(rel/r*6. + seed*2.3 + 5.1) - .5)*r*.25;
      } else {
        // Ragged edge: noise at a scale set by the brush size. The size varies
        // from pixel to pixel here, so blend two fixed scales by it (one
        // noise scale per pixel drew blocky seams wherever the brush was
        // changing size, e.g. tapering off a bloom).
        float lv = log2(1.75/r), k0 = floor(lv);
        float n = mix(fbm(p*exp2(k0) + seed), fbm(p*exp2(k0 + 1.) + seed + 3.7), lv - k0);
        dLine = d + (n - .5)*r*.8*(1. - .6*wash);
        // A washed brush (tapering off a bloom) is shaped like the bloom
        // instead: outline and noise around the brush (at the segment's end),
        // so they move with it and average into the bloom's smooth walls.
        // With the line's fixed noise at bloom size, the tube's walls broke
        // into froth and the line came out of it.
        vec2 rb = p - b*asp; float db = length(rb); vec2 cs = rb / max(db, 1e-6);
        // The outline moves with the brush, so moving a good part of its size
        // each frame it stamps a new outline every frame and they pile up
        // into froth: calm it down the faster the brush moves for its size
        // (a slow glide keeps the bloom's crisp edge).
        float calmEdge = 1. - .75*smoothstep(.03, .15, L*minW/max(rA, rB));
        float lobes = (fbm(cs*.9 + seed) - .5)*calmEdge;
        float frill = (fbm(cs*3. + seed*1.7 + vec2(d/r*1.4)) - .5)*calmEdge;
        // (round ahead of the brush, like the bloom; across the stroke the
        // distance is d, which left a flat front on a wide brush)
        inv = 1./max(.35, 1. + (lobes*1.3 + frill*.25)*wash);
        nz = (fbm(rb/r*1.75 + seed) - .5)*r*.8*(1. - .6*wash)*calmEdge;
        nz += (fbm(rb/r*6. + seed*2.3 + 5.1) - .5)*r*.25*calmEdge; // (finer, as the dab's)
        float dBloom = (s > L ? db : d)*inv + nz;
        // Moving far for its size in one frame, a bloom-like brush is drawn
        // as several bloom stamps along the segment (below). As one capsule
        // per frame, each frame's round rim showed: rings across the tube
        // when pulling away from a bloom quickly.
        if (bloomShape > .01)
          nSub = int(clamp(ceil(length(b*asp - pa)/(.05*max(rA, rB))), 1., float(${SUBSTAMPS})));
        // Bloom-shaped while it has the bloom's look or is clearly wider than
        // a plain stroke; the line's edge only as it narrows to a line. (By
        // the look alone, a finger that slowed while tapering, so the brush
        // swelled again, got the line's big ragged edge at bloom size: froth.)
        dn = mix(dLine, dBloom, bloomShape);
      }
      float body = 1. - smoothstep(r*.5, r, dn);
      float edge = smoothstep(r*(.45 + .35*wash), r*.9, dn) * (1. - smoothstep(r*.9, r*1.05, dn));
      float halo = exp(-pow(dn/(r*1.3), 2.)) * .12 * (1. - .7*wash);
      if (nSub > 1) {
        // Average the shading of nSub stamps spaced evenly along the segment
        // (the outline's noise stays the one around the brush), so the rims
        // merge into smooth walls like a slow glide's.
        body = edge = halo = 0.;
        vec2 ba0 = b*asp - pa;
        for (int i = 0; i < ${SUBSTAMPS}; i++) {
          if (i >= nSub) break;
          float t = (float(i) + .5)/float(nSub), ri = mix(rA, rB, t);
          float di = mix(dLine, length(p - pa - ba0*t)*inv + nz, bloomShape);
          body += 1. - smoothstep(ri*.5, ri, di);
          edge += smoothstep(ri*(.45 + .35*wash), ri*.9, di) * (1. - smoothstep(ri*.9, ri*1.05, di));
          halo += exp(-pow(di/(ri*1.3), 2.)) * .12 * (1. - .7*wash);
        }
        body /= float(nSub); edge /= float(nSub); halo /= float(nSub);
      }
      // pigment granulation
      float gran = .45 + .55*fbm(p*70. + seed*3.1) * (.6 + .4*vnoise(p*190.));
      float core = exp(-pow((dCore < 0. ? d : dCore)/(r/(1. + ${(BLOOM_MAX - 1).toFixed(3)}*wash)*.33), 2.)); // finger-sized
      // Washes are pale inside with pigment pooled at the spreading rim.
      vec3 col = color*(body*gran*.55*(1. - .8*wash) + edge*(.85 + .9*wash) + halo) + mix(color, vec3(1.), .35)*core*.8;
      // Every term carries some alpha so a spot painted over and over converges
      // to a steady colour instead of piling up light (blooms went white).
      float alpha = clamp(body*.22 + edge*.15 + halo*.5 + core*.3, 0., 1.);
      // Equivalent of stacking the dab w times with this blend mode.
      float a1 = clamp(alpha*strength, 0., .999);
      float aw = 1. - pow(1. - a1, w);
      o = vec4(col*strength*storeScale*(a1 > 1e-4 ? aw/a1 : w), aw);
    }`;

  const DISPLAY_FS = `#version 300 es
    precision highp float; precision highp int; // (int defaults to mediump: 16 bits on some GPUs)
    in vec2 uv; out vec4 o;
    uniform sampler2D sim;
    uniform vec2 res;
    uniform float time, storeScale;
    uniform vec4 ptr[${MAXP}];
    uniform vec3 pcol[${MAXP}];
    uniform int np;
    ${NOISE}
    void main(){
      vec2 asp = vec2(res.x/res.y, 1.);
      vec3 c = texture(sim, uv).rgb;
      vec3 bl = vec3(0.);
      for (int i = 0; i < 8; i++){
        float an = float(i)*.785398 + .4;
        bl += texture(sim, uv + vec2(cos(an), sin(an))*.016/asp).rgb;
        bl += texture(sim, uv + vec2(cos(an+.39), sin(an+.39))*.04/asp).rgb*.6;
      }
      c = (c + bl*.025) / storeScale;
      // living light under the fingers
      vec2 p = uv*asp;
      for (int i = 0; i < ${MAXP}; i++){
        if (i >= np) break;
        vec4 q = ptr[i];
        float d = length(p - q.xy*asp);
        float flick = .9 + .1*sin(time*7. + float(i)*2.);
        float inner = exp(-pow(d/(q.z*.45), 2.));
        float g = exp(-pow(d/(q.z*2.4), 2.))*.7 + exp(-pow(d/(q.z*6.), 2.))*.15 + inner*1.8;
        c += mix(pcol[i], vec3(1.), .5*inner) * g * q.w * flick;
      }
      c = 1. - exp(-c*1.15);
      c *= .94 + .06*vnoise(gl_FragCoord.xy*.6);           // paper grain
      c *= 1. - .4*smoothstep(.35, 1.25, length((uv-.5)*asp)); // vignette
      c += (hash(gl_FragCoord.xy + fract(time*7.)*91.) - .5)/255.;
      o = vec4(c, 1.);
    }`;

  let glLost = false;
  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'pos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  // ---- render targets ------------------------------------------------------
  function makeTarget(w, h, f) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, gl.RGBA, f.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h, ok };
  }
  function freeTarget(t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }

  // Prefer HDR half-float; fall back to 8-bit with scaled storage + a floor
  // subtraction so faint values still fade (8-bit decay otherwise gets stuck).
  const HALF = { internal: gl.RGBA16F, type: gl.HALF_FLOAT, storeScale: 1, floorSub: 0 };
  const BYTE = { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE, storeScale: 0.2, floorSub: 0.5 / 255 };
  let FMT = BYTE;
  let feedback, splat, display, flowCells, flowMean, cellTarget, meanTarget;
  let A = null, B = null, simW = 0, simH = 0;
  let view = { left: 0, top: 0, width: 1, height: 1 };

  // Everything that lives on the GPU: shaders, the fullscreen triangle, the
  // render targets. Built at startup, and again if the browser takes the GPU
  // context away and gives it back (see webglcontextlost below).
  function setupGL() {
    feedback = program(FEEDBACK_FS); splat = program(SPLAT_FS); display = program(DISPLAY_FS);
    flowCells = program(FLOWCELLS_FS); flowMean = program(FLOWMEAN_FS);
    // Fullscreen triangle.
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    FMT = BYTE;
    { const t = makeTarget(4, 4, HALF); if (t.ok) FMT = HALF; freeTarget(t); }
    cellTarget = makeTarget(CELLS, CELLS, FMT); meanTarget = makeTarget(1, 1, FMT);
    A = B = null; simW = simH = 0; // (the painting itself is lost with the context)
    resize();
  }
  try { setupGL(); } catch (e) {
    hint.textContent = 'shader error'; console.error(e); return;
  }

  function resize() {
    if (glLost) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    view = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(view.width * dpr));
    const h = Math.max(1, Math.floor(view.height * dpr));
    canvas.width = w; canvas.height = h;
    const k = Math.min(1, Math.sqrt(MAX_SIM_PIXELS / (w * h)));
    const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
    if (nw === simW && nh === simH) return;
    const nA = makeTarget(nw, nh, FMT), nB = makeTarget(nw, nh, FMT);
    if (A) { // carry the painting over (feedback pass with dt=0 is a copy)
      runFeedback(A, nA, 0, 0, 0.5, 0.5);
      freeTarget(A); freeTarget(B);
    }
    A = nA; B = nB; simW = nw; simH = nh;
  }

  // ---- pointers ------------------------------------------------------------
  const pointers = new Map();
  let hueSeed = Math.random(), strokeCount = 0;

  function hsv(h, s, v) {
    h = ((h % 1) + 1) % 1;
    const f = (n) => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return [f(5), f(3), f(1)];
  }

  // ---- night palettes --------------------------------------------------------
  // A stroke's "hue" is a phase (0..1) that walks and drifts as before; the
  // palette maps it onto its own hues (stops, joined the short way round the
  // color wheel), and sets the range of saturation and brightness for
  // new strokes. Each palette has a matching chord set in audio.js (same key).
  const PALETTES = [
    { key: 'spectrum', name: 'spectrum', hues: null, sat: [0.6, 0.95], val: [0.4, 1] },
    // hidden: kept, but the palette button skips it (and a saved choice of it
    // falls back to spectrum)
    { key: 'moonlight', name: 'moonlight', hidden: true, hues: [0.56, 0.62, 0.68, 0.75], sat: [0.15, 0.55], val: [0.5, 1] },
    { key: 'embers', name: 'embers', hidden: true, hues: [0.97, 0.02, 0.07, 0.12], sat: [0.7, 1], val: [0.45, 1] },
    { key: 'aurora', name: 'aurora', hues: [0.33, 0.42, 0.5, 0.78, 0.86], sat: [0.55, 0.9], val: [0.45, 1] },
    // Taro patch (Hawaiian slack key): turquoise and ocean blue, through dusk, to hibiscus, coral and plumeria gold
    { key: 'taropatch', name: 'taro patch', hues: [0.48, 0.55, 0.93, 0.99, 0.05, 0.12], sat: [0.55, 0.9], val: [0.5, 1] },
    // Raga Malkauns (night): midnight blue (Krishna's color) and indigo, through
    // violet, magenta and crimson, to saffron and marigold. (Holi's festival
    // colors were tried: nearly the same hues as taro patch, and a daytime
    // festival's mood over a midnight raga.)
    { key: 'malkauns', name: 'malkauns', skirt: true, hues: [0.64, 0.7, 0.83, 0.93, 0.99, 0.07, 0.12], sat: [0.65, 0.95], val: [0.45, 1] },
  ];
  let palIdx = 0;
  try {
    let saved = localStorage.getItem('nightbloom-palette');
    if (saved === 'taropatch2') saved = 'taropatch'; // (the plucked trial, now taro patch itself)
    palIdx = Math.max(0, PALETTES.findIndex((q) => !q.hidden && q.key === saved));
  } catch (_) {}
  const hueOf = (phase, hs = PALETTES[palIdx].hues) => {
    phase = ((phase % 1) + 1) % 1;
    if (!hs) return phase;
    // There and back across the stops (not round: from the last stop back to
    // the first the short way could cross hues the palette doesn't have)
    const x = (1 - Math.abs(2 * phase - 1)) * (hs.length - 1);
    const i = Math.min(hs.length - 2, Math.floor(x)), t = x - i;
    const a = hs[i], b = hs[i + 1];
    const d = ((b - a) % 1 + 1.5) % 1 - 0.5; // short way round
    const e = t * t * (3 - 2 * t);           // (lingers on each stop)
    return a + d * e;
  };
  const paint = (phase, sat, val) => hsv(hueOf(phase), sat, val);
  // Map touches through the canvas's actual on-screen box. (Mobile browser
  // toolbars change the visible height; window sizes and 100vh don't track it.)
  const toUV = (e) => [(e.clientX - view.left) / view.width, 1 - (e.clientY - view.top) / view.height];
  const aspect = () => view.width / view.height;

  function firstInteraction() {
    Sound.start('pointerdown');
    clearPlayPrompt();
    if (!hint.classList.contains('gone')) hint.classList.add('gone');
  }

  // Finger contact size. Many phones report the touch ellipse (width/height in
  // CSS px); some report a constant. Compare against a typical size learned from
  // recent touches so it is relative: fingertip = thin, flat pad = thick. A
  // constant report always equals the typical size, so it has no effect.
  let typicalContact = 0;
  const contactOf = (e) => (e.pointerType === 'touch' && e.width + e.height > 3) ? (e.width + e.height) / 2 : 0;
  const contactFactor = (c) => (c && typicalContact)
    ? Math.min(2, Math.max(0.5, Math.pow(c / typicalContact, 1.4))) : 1;

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    wake();
    firstInteraction();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    const [x, y] = toUV(e);
    // Golden-ratio hue walk for distinct colors; brightness varies per stroke.
    const hue = (hueSeed + strokeCount * 0.61803) % 1;
    const pal = PALETTES[palIdx];
    const sat = pal.sat[0] + Math.random() * (pal.sat[1] - pal.sat[0]);
    const val = pal.val[0] + Math.random() * (pal.val[1] - pal.val[0]);
    strokeCount++;
    const contact = contactOf(e);
    if (contact) typicalContact = typicalContact ? typicalContact + (contact - typicalContact) * 0.2 : contact;
    const old = pointers.get(e.pointerId);
    const p = {
      id: e.pointerId, x, y, queue: [[x, y]], down: true, glow: old ? old.glow : 0,
      hue, sat, val, color: paint(hue, sat, val),
      r: 0, speed: 0, frameDist: 0, noteDist: 0, lastNote: 0,
      pen: e.pointerType === 'pen', pressure: 1, seed: Math.random() * 100,
      recent: [[e.timeStamp / 1000, x, y]], contact: contactFactor(contact), contactTarget: contactFactor(contact), dwell: 0, bloom: 1, hist: [[time, x, y]], movedAt: time, anchor: null, age: 0, restFrom: TAP_SIZE, sizeF: TAP_SIZE,
    };
    pointers.set(e.pointerId, p);
    Sound.touch(x, p.color, hue, sat);
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !p.down) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of (evs.length ? evs : [e])) {
      const pt = toUV(ev);
      p.queue.push(pt);
      p.recent.push([ev.timeStamp / 1000, pt[0], pt[1]]);
    }
    dbg.reports += evs.length || 1;
    while (p.recent.length > 2 && p.recent[p.recent.length - 1][0] - p.recent[0][0] > 0.15) p.recent.shift();
    if (p.pen && e.pressure > 0) p.pressure = 0.4 + e.pressure;
    const c = contactOf(e);
    if (c) p.contactTarget = contactFactor(c);
  });

  const end = (e) => {
    const p = pointers.get(e.pointerId);
    if (p && p.down && e.type === 'pointerup') flick(p, e);
    if (p) p.down = false;
    Sound.start(e.type); // iOS sometimes only unlocks audio on touchend
    soundHint();
  };
  // Safari (iPad, iPhone) only lets a tap start the sound: the end of a stroke
  // doesn't count as a gesture. If painting ended and the sound still isn't
  // playing, say so (until it plays).
  let hintedAt = -1e9;
  function soundHint() {
    setTimeout(() => {
      if (Sound.muted || Sound.running || pointers.size && [...pointers.values()].some((q) => q.down)) return;
      const now = performance.now();
      if (now - hintedAt < 8000) return;
      hintedAt = now;
      showToast('tap for sound');
    }, 500);
  }
  // Released while moving fast? Speed over the last 80 ms up to the lift itself,
  // so a finger that stopped before lifting doesn't count.
  function flick(p, e) {
    const up = e.timeStamp / 1000, [ux, uy] = toUV(e);
    const pts = p.recent.filter((s) => up - s[0] <= 0.08);
    pts.push([up, ux, uy]);
    const span = up - pts[0][0];
    if (span < 0.015) return;
    const vx = (ux - pts[0][1]) * aspect() / span, vy = (uy - pts[0][2]) / span;
    const speed = Math.hypot(vx, vy);
    if (speed < FLICK_SPEED) return;
    if (stars.length >= MAX_STARS) stars.shift();
    const k = Math.min(speed, 4) * 0.45 / speed; // (flies on at under half the release speed)
    const base = BRUSH * Math.min(1, aspect());
    stars.push({
      pts: p.queue.slice(), x: p.x, y: p.y, vx: vx * k, vy: vy * k, age: 0, life: STAR_LIFE, nextSpark: 0,
      hue: p.hue, sat: p.sat, val: Math.max(p.val, 0.85), color: p.color, seed: p.seed,
      r0: Math.min(base * 0.6, Math.max(base * 0.3, p.r)),
      curl: (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random()), // radians per second
    });
    if (PALETTES[palIdx].skirt) { const st = stars[stars.length - 1]; st.v0 = Math.hypot(st.vx, st.vy); st.pleats = []; for (let i = 0; i < SKIRT_PLEATS; i++) st.pleats.push({ a: i / SKIRT_PLEATS * 2 * Math.PI, hue: (i / SKIRT_PLEATS - 0.5) * 0.35 }); }
    Sound.flick(ux, uy, speed, Math.sign(vx));
  }
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // A finger held still to bloom is a long press to Android Chrome, which
  // buzzed (its long-press haptic) even with the menu cancelled. Cancelling
  // touchstart takes the touch out of the browser's gesture detection
  // altogether; pointer events still arrive, and a tap still counts as a
  // user gesture for starting the sound.
  // Starting the sound right in the touch handlers too: Safari may count a
  // touchstart or touchend as a gesture where the pointer events aren't.
  canvas.addEventListener('touchstart', (e) => { e.preventDefault(); Sound.start('touchstart'); }, { passive: false });
  canvas.addEventListener('touchend', () => Sound.start('touchend'));
  document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  // Safari (iPad, iPhone) ignores user-scalable=no and treats two-finger
  // painting as a pinch-zoom; its own gesture events can still be cancelled.
  // (iPadOS four- and five-finger multitasking gestures belong to the system:
  // no web page can block those.)
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }

  muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    // Toggle first: muting as the very first action shouldn't start sound (or,
    // on an iPhone, stop the user's music by switching to playback).
    muteBtn.classList.toggle('muted', Sound.toggleMute());
    Sound.start('mute button');
  });
  // Fullscreen toggle (upper right). Works with the standard API or Safari's
  // webkit-prefixed one (older iPads). Shown only where the page can switch
  // fullscreen: not without the API (iPhones), not in a fullscreen installed
  // app (the manifest decides there) unless that app is really in a window,
  // and always while fullscreen is on, so the same button can exit.
  const fsBtn = document.getElementById('fs');
  const fsPath = fsBtn.querySelector('path');
  const fsEnabled = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  // (Promises either way: the prefixed calls return nothing.)
  const requestFS = (el) => {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    return req ? Promise.resolve(req.call(el, { navigationUI: 'hide' })) : Promise.reject(new Error('no fullscreen'));
  };
  const exitFS = () => {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    return exit ? Promise.resolve(exit.call(document)) : Promise.resolve();
  };
  // Only the prefixed event where the plain one doesn't exist (Chrome fires both).
  const FS_CHANGE = 'onfullscreenchange' in document ? 'fullscreenchange' : 'webkitfullscreenchange';
  const appFS = window.matchMedia('(display-mode: fullscreen)');
  // A "fullscreen" installed app that is really in a window (a Googlebook, or a
  // phone's desktop mode): well short of the screen (beyond a strip by a camera
  // cutout), or only as big as the room beside a taskbar (maximized).
  const appInWindow = () => {
    const short = (win, whole, room) => win < whole * 0.9 || (win <= room && room < whole);
    return short(outerWidth, screen.width, screen.availWidth) || short(outerHeight, screen.height, screen.availHeight);
  };
  const canToggleFS = () => {
    if (!fsEnabled()) return false;
    if (fsElement()) return true;
    return !appFS.matches || appInWindow();
  };
  const toggleFS = () => {
    if (!canToggleFS()) return;
    try {
      if (fsElement()) exitFS().catch(() => {});
      else requestFS(document.documentElement).catch(() => {});
    } catch (_) {} // old prefixed versions can throw instead of rejecting
  };
  const updateFSButton = () => {
    const show = canToggleFS(), on = !!fsElement();
    fsBtn.style.display = show ? '' : 'none';
    muteBtn.style.right = show ? '' : 'max(14px, env(safe-area-inset-right))';
    fsBtn.setAttribute('aria-pressed', String(on));
    fsPath.setAttribute('d', on
      ? 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5'   // arrows in: exit
      : 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'); // corners out: enter
  };
  updateFSButton();
  if (appFS.addEventListener) appFS.addEventListener('change', updateFSButton);
  window.addEventListener('resize', updateFSButton);
  fsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    Sound.start('fullscreen button');
    toggleFS();
  });
  document.addEventListener(FS_CHANGE, () => {
    updateFSButton();
    resize();
    setTimeout(resize, 400); // some phones animate in and report the final size late
  });

  // Palette button: the next night palette (and its chords). Its swatch shows
  // the current palette; the name shows briefly in the middle of the screen.
  const palBtn = document.getElementById('palette');
  const toast = document.getElementById('toast');
  let toastTimer = 0;
  function showToast(text, ms = 1600, gentle = false) {
    toast.textContent = text;
    toast.classList.toggle('gentle', gentle); // (fades in slowly)
    toast.classList.add('show');
    clearTimeout(toastTimer);
    if (isFinite(ms)) toastTimer = setTimeout(() => toast.classList.remove('show'), ms); // (Infinity: until cleared)
  }
  // After a palette is chosen on the launch screen, "touch to begin" shows as
  // the choices fade, and stays until the first touch (it used to fade after
  // a few seconds)
  let playPrompt = 0;
  const clearPlayPrompt = () => {
    clearTimeout(playPrompt); playPrompt = 0;
    if (toast.textContent === 'touch to begin') { clearTimeout(toastTimer); toast.classList.remove('gentle', 'show'); }
  };
  // A palette's colors, for its swatch and its name
  const stopsOf = (pal) => [0, 0.2, 0.4, 0.6, 0.8].map((ph) => {
    const [r, g, b] = hsv(hueOf(ph, pal.hues), (pal.sat[0] + pal.sat[1]) / 2, 1).map((c) => Math.round(c * 255));
    return `rgb(${r},${g},${b})`;
  });
  const showPalette = () => {
    const pal = PALETTES[palIdx], stops = stopsOf(pal);
    palBtn.style.setProperty('--swatch', `conic-gradient(${stops.join(',')},${stops[0]})`);
    palBtn.setAttribute('aria-label', `Palette: ${pal.name} (tap for the next)`);
    Sound.setPalette(pal.key);
  };
  showPalette();
  const savePalette = () => { try { localStorage.setItem('nightbloom-palette', PALETTES[palIdx].key); } catch (_) {} };

  // Launch screen: the palettes to choose from, each name in its colors, last
  // time's choice ringed. Tapping one picks it and starts the sound (a tap on a
  // button is a gesture on every browser, iPhones included); touching the
  // canvas instead paints with the ringed one.
  const choices = document.getElementById('choices');
  PALETTES.forEach((pal, i) => {
    if (pal.hidden) return;
    const b = document.createElement('button'), name = document.createElement('span');
    name.textContent = pal.name;
    b.style.setProperty('--names', `linear-gradient(90deg, ${stopsOf(pal).slice(0, 4).join(',')})`);
    if (i === palIdx) { b.classList.add('last'); b.setAttribute('aria-current', 'true'); }
    b.appendChild(name);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      palIdx = i;
      savePalette();
      showPalette();
      Sound.start('palette choice');
      wake();
      hint.classList.add('gone');
      clearTimeout(playPrompt);
      playPrompt = setTimeout(() => showToast('touch to begin', Infinity, true), 1000);
    });
    choices.appendChild(b);
  });
  palBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hint.classList.add('gone');
    do palIdx = (palIdx + 1) % PALETTES.length; while (PALETTES[palIdx].hidden);
    savePalette();
    showPalette();
    Sound.start('palette button');
    showToast(PALETTES[palIdx].name);
  });

  // Dim the buttons once they've been seen for a minute.
  setTimeout(() => document.body.classList.add('dim'), ICON_DIM_AFTER);
  setTimeout(() => document.body.classList.add('dim-settled'), ICON_DIM_AFTER + 3500); // (after the slow first fade)

  // Buttons light up for a moment when touched or clicked, and while a mouse
  // is over them (see .lit and .hover in index.html)
  for (const btn of [palBtn, muteBtn, fsBtn]) {
    let litTimer = 0;
    btn.addEventListener('pointerdown', () => { clearTimeout(litTimer); btn.classList.add('lit'); });
    const off = () => { clearTimeout(litTimer); litTimer = setTimeout(() => btn.classList.remove('lit'), 350); };
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
    // Hover, for a mouse or pen only (a touch has no hover, and :hover sticks after a tap)
    btn.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') btn.classList.add('hover'); });
    btn.addEventListener('pointerleave', () => btn.classList.remove('hover'));
    // (keyboard: Enter or Space, or the M / F / P keys, which click it)
    btn.addEventListener('click', () => { if (!btn.classList.contains('lit')) { btn.classList.add('lit'); off(); } });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'm' || e.key === 'M') muteBtn.click();
    if (e.key === 'f' || e.key === 'F') fsBtn.click();
    if (e.key === 'c' || e.key === 'C') clearAll();
    if (e.key === 'p' || e.key === 'P') palBtn.click();
  });

  function clearAll() {
    for (const t of [A, B]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---- passes --------------------------------------------------------------
  let time = 0;
  // The flow starts at a random point in its pattern each launch, so sessions
  // don't share whatever local drift the pattern has early on.
  const flowT0 = Math.random() * 1000;

  function runFeedback(src, dst, dt, flowAmt, cx, cy) {
    gl.disable(gl.BLEND);
    // Paint-weighted mean flow (see FLOWCELLS_FS).
    gl.bindFramebuffer(gl.FRAMEBUFFER, cellTarget.fbo);
    gl.viewport(0, 0, CELLS, CELLS);
    gl.useProgram(flowCells.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(flowCells.u.paint, 0);
    gl.uniform2f(flowCells.u.center, cx, cy);
    gl.uniform1f(flowCells.u.aspX, dst.w / dst.h);
    gl.uniform1f(flowCells.u.time, time + flowT0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, meanTarget.fbo);
    gl.viewport(0, 0, 1, 1);
    gl.useProgram(flowMean.p);
    gl.bindTexture(gl.TEXTURE_2D, cellTarget.tex);
    gl.uniform1i(flowMean.u.cells, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.w, dst.h);
    gl.disable(gl.BLEND);
    gl.useProgram(feedback.p);
    const u = feedback.u;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(u.prev, 0);
    gl.uniform2f(u.res, dst.w, dst.h);
    gl.uniform2f(u.center, cx, cy);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, meanTarget.tex);
    gl.uniform1i(u.flowMeanTex, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(u.dt, dt);
    gl.uniform1f(u.time, time + flowT0);
    gl.uniform1f(u.shrink, SHRINK);
    gl.uniform1f(u.rot, ROTATE);
    gl.uniform1f(u.decay, DECAY);
    gl.uniform1f(u.flowAmt, flowAmt);
    gl.uniform1f(u.floorSub, dt > 0 ? FMT.floorSub : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // A segment's least weight on a pixel it crosses (the splat shader's minW):
  // one 60 Hz frame's worth of paint whatever the frame rate. Exactly 1 at
  // 60 fps and below; above, strength (which scales with dt) is smaller, so
  // the weight makes up for it.
  const segWeight = (dt) => Math.min(4, Math.max(1, 1 / (dt * 60)));

  function drawStroke(p, dt) {
    const pts = p.queue;
    // A moving stroke with no new points this frame: the screen refreshes
    // faster than the touchscreen reports (e.g. 120 Hz display, 60 Hz touch),
    // not a finger stopping. Wait for the next points and paint them with the
    // time waited. Painting the frame drew a zero-length segment, i.e. a
    // held-still dot, on the line: a thin stroke beaded with bright dots (the
    // owner's Googlebook). A finger really stopping sends no input either; after
    // INPUT_GAP it paints as before.
    if (pts.length === 1 && p.capped && !p.anchor && !p.lead && time - p.movedAt < INPUT_GAP) {
      p.owed = (p.owed || 0) + dt;
      return;
    }
    dt += p.owed || 0; p.owed = 0;
    if (pts.length > 1) p.movedAt = time;
    if (pts.length === 1) pts.push(pts[0]);
    const asp = aspect();
    let dist = 0;
    for (let i = 1; i < pts.length; i++) {
      const dx = (pts[i][0] - pts[i - 1][0]) * asp, dy = pts[i][1] - pts[i - 1][1];
      dist += Math.hypot(dx, dy);
    }
    p.frameDist = dist;
    // Speed is smoothed, but at the start of a stroke it rises quickly so a
    // fast swipe is thin from its first frame instead of starting as a blob.
    p.age += dt;
    const inst = dist / Math.max(dt, 1e-3);
    const rise = (p.age < 0.2 && inst > p.speed) ? 30 : 12;
    p.speed += (inst - p.speed) * Math.min(1, dt * rise);
    // Stillness = little *net* movement over the last ~0.3 s. A resting
    // finger jitters back and forth (high speed, no net travel); even a slow
    // deliberate drag has clear net travel. Once still, it takes a clear move
    // to leave (STILL_EXIT), so a creeping finger keeps blooming.
    const lastPt = pts[pts.length - 1];
    p.hist.push([time, lastPt[0], lastPt[1]]);
    while (p.hist.length > 2 && time - p.hist[1][0] > 0.3) p.hist.shift();
    const h0 = p.hist[0], span = time - h0[0];
    const net = Math.hypot((lastPt[0] - h0[1]) * asp, lastPt[1] - h0[2]) / Math.max(span, 0.1);
    const still = net < (p.anchor ? STILL_EXIT : STILL_ENTER);
    if (still) {
      // bloom centre glides after the finger (smooths jitter, follows slow drift)
      // On stopping, swell from the current size (no pinch when a drag pauses).
      if (!p.anchor) { p.anchor = lastPt; p.restFrom = Math.max(TAP_SIZE, p.sizeF); }
      // (keeps up with a gliding finger, and closes in on it as the bloom
      // fades with speed: it trailed ~half the brush behind when the glide
      // turned into a stroke, and the white core jumped forward to the finger.
      // It follows the current speed too, since net lags a quick start: in the
      // owner's recording it still trailed 0.05 screen heights at the switch.)
      const k = Math.min(1, dt * (2 + 25 * Math.max(net, p.speed)) / Math.max(0.15, p.calm === undefined ? 1 : p.calm));
      p.anchor = [p.anchor[0] + (lastPt[0] - p.anchor[0]) * k, p.anchor[1] + (lastPt[1] - p.anchor[1]) * k];
      p.anchorK = k;
      p.dwell += dt;
      p.lead = null;
    }
    else {
      // Leaving a bloom, the stroke catches up with the finger over ~0.15 s
      // (p.lead) instead of jumping there: the bloom's center trails a
      // gliding finger, and the jump drew the white core as a streak ahead
      // of the bloom (seen replaying the owner's recording).
      if (p.anchor && p.dwell > 0.12) { p.lead = p.anchor; p.leadK = p.anchorK || 0; }
      p.anchor = null; p.dwell = Math.max(0, p.dwell - dt * 8);
      if (p.lead) {
        p.leadK = Math.min(1, p.leadK + dt / 0.15);
        p.lead = [p.lead[0] + (lastPt[0] - p.lead[0]) * p.leadK, p.lead[1] + (lastPt[1] - p.lead[1]) * p.leadK];
        if (p.leadK >= 1) p.lead = null;
      }
    }
    // Brush size:
    //  speed   - slow strokes are fat, quick flicks become fine threads
    //  contact - fingertip vs. flat finger pad (where the device reports it)
    //  bloom   - hold still and the paint soaks outward like ink in wet paper
    const base = BRUSH * Math.min(1, asp);
    // ~1.4 at rest, 0.7 at a gentle drag, 0.35 for a quick swipe, 0.2 for a flick
    // A still finger starts small and swells to the full resting size, so a
    // quick tap leaves a modest dot rather than a wide one.
    // Full bloom up to a slow glide (CALM_BELOW); gliding faster, it blooms
    // less, gently, down to none where the finger turns into a strand. Without
    // this a glide grew to full size and left a big splash, like an explosion,
    // where the finger sped up. It shrinks slowly (~0.5 s) and regrows a bit faster.
    const ce = Math.min(1, Math.max(0, (STILL_EXIT - net) / (STILL_EXIT - CALM_BELOW)));
    const calm = still ? ce * ce * (3 - 2 * ce) : 0;
    if (p.calm === undefined) p.calm = calm;
    p.calm += (calm - p.calm) * Math.min(1, dt * (calm < p.calm ? 2 : 3));
    const settle = Math.min(1, p.dwell / SETTLE_TIME);
    // Gliding faster, the brush also shrinks toward a moving brush's size for
    // that speed, with the bloom (p.calm), so by the time the glide turns into
    // a stroke little narrowing is left. (It kept the full resting size until
    // then, so it narrowed much faster after the switch, leaving the bloom's
    // front ring behind as a puff with the line coming out of it.)
    const glideF = 1 / (1 + net * 2.5);
    p.sizeF = still ? glideF + (p.restFrom + (1 - p.restFrom) * settle * (2 - settle) - glideF) * p.calm : 1 / (1 + p.speed * 2.5);
    const speedF = 0.1 + 1.3 * p.sizeF;
    p.contact += (p.contactTarget - p.contact) * Math.min(1, dt * 10);
    const t = Math.min(1, Math.max(0, (p.dwell - BLOOM_DELAY) / BLOOM_TIME));
    p.bloom = 1 + (BLOOM_MAX - 1) * (1 - (1 - t) * (1 - t));
    p.bloom = 1 + (p.bloom - 1) * p.calm;
    // Moving off a bloom, the brush tapers smoothly into a plain strand, mostly
    // by distance: its width (p.carry: how much wider than plain, starting from
    // the width it had) and its look (p.look: the bloom's pale wash with a
    // bright rim, and its dimmer brightness). The tube's walls carry on and
    // narrow into the line. (Switching the look at once turned a gliding
    // bloom's "tube" into a solid line in one step.)
    const plain = base * p.pressure * p.contact * speedF;
    // (An exponential taper shrank fastest at the start: the walls bent in
    // at a corner, and it was over in about 0.3 s.)
    // The bloom's extra width (over a plain stroke's) tapers on its own and
    // adds to the plain width, which follows the speed, smoothed as on any
    // stroke. (Multiplying the plain width by the bloom's factor magnified
    // every change of speed: in the owner's recording, slowing into a turn
    // and speeding out of it swelled the tube, then cut it 38% in 0.2 s.)
    let taperK = 0;
    if (still) { p.carry = p.look = p.bloom; p.taper = -1; }
    else {
      if (p.wasStill) { p.extra0 = Math.max(0, p.r - plain); p.rp = p.r - p.extra0; p.look0 = p.look || 1; p.taper = 0; }
      if (p.taper >= 0) {
        p.taper += (dist + dt * TAPER_PACE) / TAPER_DIST;
        const u = Math.min(1, p.taper);
        taperK = 1 - u * u * (3 - 2 * u);
        p.look = 1 + (p.look0 - 1) * taperK;
        if (u >= 1) p.taper = -1;
      } else p.look = 1;
    }
    const washed = Math.min(BLOOM_MAX, still ? p.bloom : (p.look || 1));
    if (still) {
      const target = Math.min(0.32, plain * p.bloom);
      p.r = p.r === 0 ? target : p.r + (target - p.r) * Math.min(1, dt * 10);
      p.rp = p.r;
    } else {
      if (p.rp === undefined || p.r === 0) p.rp = plain;
      const kr = (p.age < 0.25 && plain < p.rp) ? 25 : 10; // early flicks thin out fast
      p.rp += (plain - p.rp) * Math.min(1, dt * kr);
      p.r = Math.min(0.32, p.rp + (p.extra0 || 0) * taperK);
    }
    p.carry = p.r / plain; // (how much wider than a plain stroke, for the record)
    p.wasStill = still;
    // Color drifts through the spectrum as you paint.
    p.hue = (p.hue + dt * 0.02 + dist * 0.06) % 1;
    p.color = paint(p.hue, p.sat, p.val);

    const u = splat.u;
    gl.uniform3f(u.color, p.color[0], p.color[1], p.color[2]);
    gl.uniform1f(u.strength, Math.min(1, dt * 60) * 0.9 * Math.pow(washed, -0.9));
    gl.uniform1f(u.minW, segWeight(dt));
    gl.uniform1f(u.seed, p.seed);
    gl.uniform1f(u.rPlain, plain);
    const washNow = (washed - 1) / (BLOOM_MAX - 1);
    const rPrev = p.rPrev === undefined ? p.r : p.rPrev, wPrev = p.washPrev === undefined ? washNow : p.washPrev;
    gl.uniform1f(u.time, time);
    // Resting or gliding finger: paint from where the bloom was last frame to
    // where it is now (the settled point, no jitter), with the same segments
    // as a moving stroke. Held still, that's a dab; tiny segments shade like
    // one, and as a glide speeds up they shade more and more like a stroke.
    // (Stamping a dab each frame while gliding, then switching to segments
    // on leaving the bloom, roughly doubled the paint at once: a puff.)
    // Leaving a bloom, the stroke starts from where the bloom was painted.
    const held = (still && p.dwell > 0.12) ? p.anchor : p.lead;
    const segs = held ? [p.lastAnchor || held, held] : (p.lastAnchor ? [p.lastAnchor, ...pts.slice(1)] : pts);
    p.lastAnchor = held || null;
    for (let i = 1; i < segs.length; i++) {
      // (size and wash blend from last frame's to this frame's along the path)
      const f0 = (i - 1) / (segs.length - 1), f1 = i / (segs.length - 1);
      gl.uniform1f(u.rA, rPrev + (p.r - rPrev) * f0);
      gl.uniform1f(u.rB, rPrev + (p.r - rPrev) * f1);
      gl.uniform1f(u.washA, wPrev + (washNow - wPrev) * f0);
      gl.uniform1f(u.washB, wPrev + (washNow - wPrev) * f1);
      gl.uniform1f(u.startCap, p.capped ? 0 : 1);
      p.capped = true;
      // smoothed direction of travel, averaged over ~half a brush radius of
      // travel (in the shader's aspect-corrected space)
      const vx = (segs[i][0] - segs[i - 1][0]) * asp, vy = segs[i][1] - segs[i - 1][1], vl = Math.hypot(vx, vy);
      if (vl > 1e-6) {
        const keep = Math.exp(-vl / Math.max(1e-3, 0.5 * p.r));
        p.dv = p.dv ? [p.dv[0] * keep + vx, p.dv[1] * keep + vy] : [vx, vy];
      }
      const dl = p.dv ? Math.hypot(p.dv[0], p.dv[1]) : 0;
      if (dl > 1e-6) gl.uniform2f(u.dirS, p.dv[0] / dl, p.dv[1] / dl); else gl.uniform2f(u.dirS, 0, 0);
      gl.uniform2f(u.a, segs[i - 1][0], segs[i - 1][1]);
      gl.uniform2f(u.b, segs[i][0], segs[i][1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    p.rPrev = p.r; p.washPrev = washNow;
    p.x = lastPt[0]; p.y = lastPt[1];
    p.queue = [lastPt];
  }

  // A shooting star: carries on from where the flick's stroke ended (the same
  // chord-weighted segments, so the join is seamless), turning at a steady
  // rate as it slows, so it ends in a curl.
  // Sparks are tiny short-lived stars of their own, without sparks or glow.
  const stars = [], sparks = [];
  function drawStar(s, dt) {
    s.age += dt;
    const f = Math.max(0, 1 - s.age / s.life);
    const a = s.curl * dt, c = Math.cos(a), sn = Math.sin(a), drag = Math.exp(-(s.twirled ? SKIRT_BRAKE : STAR_DRAG) * dt); // (slows to twirl: see the skirt)
    [s.vx, s.vy] = [(s.vx * c - s.vy * sn) * drag, (s.vx * sn + s.vy * c) * drag];
    s.x += s.vx / aspect() * dt; s.y += s.vy * dt;
    // Bounce off the screen's edges (a star, not a spark), with a soft chime
    if (!s.spark) {
      const m = 0.015, bx = s.x < m ? 1 : s.x > 1 - m ? -1 : 0, by = s.y < m ? 1 : s.y > 1 - m ? -1 : 0;
      if (bx && bx * s.vx < 0) { s.vx = -s.vx * 0.85; s.x = bx > 0 ? m : 1 - m; Sound.bounce(s.x, s.y); }
      if (by && by * s.vy < 0) { s.vy = -s.vy * 0.85; s.y = by > 0 ? m : 1 - m; Sound.bounce(s.x, s.y); }
      // Shed sparks while it's bright: drifting off to the sides, slower than the star
      if (s.age > s.nextSpark && f > 0.2 && sparks.length < 80) {
        s.nextSpark = s.age + 0.03 + Math.random() * 0.04;
        const side = (Math.random() < 0.5 ? -1 : 1) * (0.03 + Math.random() * 0.07);
        const v = Math.hypot(s.vx, s.vy) || 1;
        sparks.push({
          spark: true, pts: [[s.x, s.y]], x: s.x, y: s.y, age: 0, life: 0.15 + Math.random() * 0.25,
          vx: s.vx * 0.15 - s.vy / v * side, vy: s.vy * 0.15 + s.vx / v * side,
          hue: (s.hue + (Math.random() - 0.5) * 0.15 + 1) % 1, sat: s.sat * 0.8, val: s.val, seed: s.seed + Math.random() * 10,
          r0: s.r0 * (0.35 + Math.random() * 0.3), curl: (Math.random() - 0.5) * 4,
        });
      }
    }
    s.pts.push([s.x, s.y]);
    s.hue = (s.hue + dt * 0.12) % 1;
    s.color = paint(s.hue, s.sat, s.val);
    s.r = s.r0 * (0.35 + 0.65 * f) * (1 + 0.3 * Math.sin(s.age * 31 + s.seed)); // (twinkles)
    const u = splat.u;
    gl.uniform1f(u.rA, s.r); gl.uniform1f(u.rB, s.r);
    gl.uniform2f(u.dirS, 0, 0); // (a star's own segments are long and smooth)
    gl.uniform1f(u.rPlain, s.r);
    gl.uniform3f(u.color, s.color[0], s.color[1], s.color[2]);
    gl.uniform1f(u.strength, Math.min(1, dt * 60) * 0.9 * f);
    gl.uniform1f(u.minW, segWeight(dt));
    gl.uniform1f(u.seed, s.seed);
    gl.uniform1f(u.washA, 0); gl.uniform1f(u.washB, 0);
    gl.uniform1f(u.time, time);
    gl.uniform1f(u.startCap, 0);
    drawPath(s.pts);
    s.pts = [[s.x, s.y]];
    // Malkauns: nearly stopped, it twirls into a dancer's skirt (see drawSkirt)
    if (s.pleats && !s.twirled && (Math.hypot(s.vx, s.vy) < SKIRT_AT * s.v0 || f < 0.4)) { s.twirled = true; const v = Math.hypot(s.vx, s.vy) || 1; skirts.push({ s, age: 0, dx: s.vx / v, dy: s.vy / v }); }
    s.glow = f;
    return f > 0;
  }
  function drawPath(pts) {
    const u = splat.u;
    for (let i = 1; i < pts.length; i++) {
      gl.uniform2f(u.a, pts[i - 1][0], pts[i - 1][1]);
      gl.uniform2f(u.b, pts[i][0], pts[i][1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
  // The skirt (malkauns): a bell of fabric from the star's head,
  // seen from the side: a wedge from the waist to each fold's point round
  // the hem, painted every frame. It flares out over SKIRT_FLARE, its folds
  // turning and its hem swaying, and fades over SKIRT_LIFE. It stays where
  // the star stopped (it brakes hard as it starts to twirl): painted while
  // the star flew, it smeared along the path into a wing.
  const skirts = [];
  function drawSkirt(k, dt) {
    const s = k.s, u = splat.u;
    k.age += dt;
    const t = k.age / SKIRT_LIFE;
    if (t >= 1) return false;
    const e = Math.min(1, k.age / SKIRT_FLARE), flare = e * e * (3 - 2 * e);
    const a = Math.min(1, k.age / SKIRT_IN), env = a * a * (3 - 2 * a) * (1 - t) * (1 - t);
    // The bell's axis (screen heights; y up): the way the star was heading
    // when it began to twirl, so the skirt carries the line on (hanging
    // down, it just dropped below it), swaying
    const sway = 0.25 * Math.sin(2 * Math.PI * SKIRT_SWAY * k.age + s.seed) * flare;
    const ax = k.dx * Math.cos(sway) - k.dy * Math.sin(sway), ay = k.dx * Math.sin(sway) + k.dy * Math.cos(sway), px = -ay, py = ax;
    // Flare: the fabric's angle from the axis, and its length, opening from a
    // closed bud (it used to start part open, at 60% of its length: abrupt)
    const ang = 0.12 + (SKIRT_ANGLE - 0.12) * flare, len = SKIRT_LENGTH * (0.15 + 0.85 * flare);
    const rho = len * Math.sin(ang), cx = s.x + ax * len * Math.cos(ang) / aspect(), cy = s.y + ay * len * Math.cos(ang);
    const r = s.r0 * 0.2, wide = rho * Math.PI / SKIRT_PLEATS;
    const turn = Math.sign(s.curl) * SKIRT_SPIN * 2 * Math.PI * k.age;
    gl.uniform1f(u.rA, r); gl.uniform1f(u.rB, Math.max(r, wide)); gl.uniform1f(u.rPlain, Math.max(r, wide));
    gl.uniform1f(u.strength, Math.min(1, dt * 60) * SKIRT_WASH * env);
    gl.uniform1f(u.seed, s.seed);
    gl.uniform2f(u.dirS, 0, 0);
    gl.uniform1f(u.minW, segWeight(dt));
    gl.uniform1f(u.washA, 0); gl.uniform1f(u.washB, 0);
    gl.uniform1f(u.time, time);
    gl.uniform1f(u.startCap, 0);
    // a point round the hem: a circle seen from the side (an ellipse
    // SKIRT_TILT as deep as it's wide), scalloped and ruffled
    const hemAt = (th) => {
      const wave = Math.sin(SKIRT_SCALLOPS * th + s.seed + 4 * k.age);
      const h = rho * (1 + 0.1 * wave), along = rho * SKIRT_TILT * Math.sin(th) + 0.1 * rho * wave;
      return [cx + (px * h * Math.cos(th) + ax * along) / aspect(), cy + py * h * Math.cos(th) + ay * along];
    };
    for (const q of s.pleats) {
      const th = q.a + turn, c = paint(s.hue + q.hue, s.sat, s.val);
      const wx = s.x + px * 0.12 * rho * Math.cos(th) / aspect(), wy = s.y + py * 0.12 * rho * Math.cos(th);
      gl.uniform3f(u.color, c[0], c[1], c[2]);
      drawPath([[wx, wy], hemAt(th)]);
    }
    // The hem: a thin, brighter ruffled edge all round, which gives the bell
    // its shape (the fabric alone was a soft blob)
    const n = 36, rh = s.r0 * 0.22;
    gl.uniform1f(u.rA, rh); gl.uniform1f(u.rB, rh); gl.uniform1f(u.rPlain, rh);
    gl.uniform1f(u.strength, Math.min(1, dt * 60) * SKIRT_HEM * env);
    let prev = hemAt(turn);
    for (let i = 1; i <= n; i++) {
      const th = turn + i / n * 2 * Math.PI, pt = hemAt(th), c = paint(s.hue + (i / n - 0.5) * 0.35, s.sat, s.val);
      gl.uniform3f(u.color, c[0], c[1], c[2]);
      drawPath([prev, pt]);
      prev = pt;
    }
    return true;
  }

  const ptrBuf = new Float32Array(MAXP * 4);
  const colBuf = new Float32Array(MAXP * 3);

  let last = performance.now();
  let lastPaint = 0, sleeping = false;

  // ?debug in the address: the frame rate at the top left and, while painting,
  // how often the touchscreen reports and how many frames get no new report
  // (frames with no input used to bead strokes with dots: see drawStroke).
  // Measured over each second.
  const DEBUG = /[?&]debug\b/.test(location.search);
  const dbg = { el: null, since: 0, frames: 0, down: 0, empty: 0, reports: 0, touch: '' };
  function debugFrame(now) {
    if (!dbg.el) {
      dbg.el = document.createElement('pre');
      dbg.el.style.cssText = 'position:fixed;left:6px;top:max(6px, env(safe-area-inset-top));margin:0;z-index:9;pointer-events:none;'
        + 'font:11px/1.35 ui-monospace,monospace;color:#9f9;background:rgba(0,0,0,.6);white-space:pre';
      document.body.appendChild(dbg.el);
    }
    if (!dbg.since) { dbg.since = now; return; } // (starting, or waking from sleep)
    dbg.frames++;
    for (const p of pointers.values()) if (p.down) { dbg.down++; if (p.queue.length === 1) dbg.empty++; break; }
    const span = now - dbg.since;
    if (span < 1000) return;
    if (dbg.down > 10) {
      const touching = span / 1000 * dbg.down / dbg.frames; // seconds with a finger down
      dbg.touch = `\ntouch ${Math.round(dbg.reports / touching)} reports/s, ${Math.round(100 * dbg.empty / dbg.down)}% of frames without one`;
    }
    dbg.el.textContent = `${Math.round(dbg.frames * 1000 / span)} fps (${(span / dbg.frames).toFixed(1)} ms)` + dbg.touch;
    Object.assign(dbg, { since: now, frames: 0, down: 0, empty: 0, reports: 0 });
  }
  // Restart the loop after sleeping (see SLEEP_AFTER).
  function wake() {
    if (!sleeping || glLost) return;
    sleeping = false;
    last = performance.now();
    requestAnimationFrame(frame);
  }
  function frame(now) {
    if (glLost) { sleeping = true; return; } // (until the context is restored)
    if (DEBUG) debugFrame(now);
    const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 20));
    last = now;
    time += dt;
    for (const p of pointers.values()) if (p.down) lastPaint = time;
    if (stars.length || sparks.length || skirts.length) lastPaint = time;
    // Long idle: clear what little is left, draw this last (black) frame, stop.
    const sleepNow = !pointers.size && time - lastPaint > SLEEP_AFTER;
    if (sleepNow) clearAll();

    // Vanishing point wanders slowly.
    const cx = 0.5 + 0.07 * Math.sin(time * 0.071) + 0.03 * Math.sin(time * 0.23);
    const cy = 0.5 + 0.06 * Math.sin(time * 0.053 + 1.3) + 0.03 * Math.cos(time * 0.19);

    runFeedback(A, B, dt, FLOW, cx, cy);

    // Paint into B.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(splat.p);
    gl.uniform2f(splat.u.res, B.w, B.h);
    gl.uniform1f(splat.u.storeScale, FMT.storeScale);
    for (const p of pointers.values()) {
      if (p.down) drawStroke(p, dt);
      else { p.frameDist = 0; p.speed *= Math.exp(-dt * 6); }
    }
    for (let i = stars.length - 1; i >= 0; i--) if (!drawStar(stars[i], dt)) stars.splice(i, 1);
    for (let i = sparks.length - 1; i >= 0; i--) if (!drawStar(sparks[i], dt)) sparks.splice(i, 1);
    for (let i = skirts.length - 1; i >= 0; i--) if (!drawSkirt(skirts[i], dt)) skirts.splice(i, 1);
    gl.disable(gl.BLEND);
    [A, B] = [B, A];

    // Display.
    let np = 0;
    for (const [id, p] of pointers) {
      p.glow += ((p.down ? 1 : 0) - p.glow) * Math.min(1, dt * (p.down ? 10 : 3));
      if (!p.down && p.glow < 0.01) { pointers.delete(id); continue; }
      if (np >= MAXP) continue;
      ptrBuf.set([p.x, p.y, Math.min(p.r || 0.03, 0.07), p.glow], np * 4);
      colBuf.set(p.color, np * 3);
      np++;
    }
    for (const s of stars) {
      if (np >= MAXP) break;
      ptrBuf.set([s.x, s.y, s.r * 1.6, s.glow * 0.9], np * 4);
      colBuf.set(s.color, np * 3);
      np++;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(display.p);
    const u = display.u;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.tex);
    gl.uniform1i(u.sim, 0);
    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform1f(u.time, time);
    gl.uniform1f(u.storeScale, FMT.storeScale);
    gl.uniform4fv(u.ptr, ptrBuf);
    gl.uniform3fv(u.pcol, colBuf);
    gl.uniform1i(u.np, np);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    Sound.update(pointers.values());
    if (sleepNow) {
      sleeping = true;
      if (dbg.el) { dbg.el.textContent += '\nasleep (no frames until a touch)'; Object.assign(dbg, { since: 0, frames: 0, down: 0, empty: 0, reports: 0 }); }
      return;
    }
    requestAnimationFrame(frame);
  }

  // The browser can take the GPU context away (memory pressure on a phone, a
  // driver reset, too many WebGL pages). Asking for it back (preventDefault)
  // and rebuilding when it returns starts a fresh, black painting instead of
  // a canvas that stays dead until a reload.
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); glLost = true; });
  canvas.addEventListener('webglcontextrestored', () => {
    glLost = false;
    try { setupGL(); } catch (e) { console.error(e); return; }
    wake();
  });

  window.addEventListener('resize', wake);
  window.addEventListener('resize', resize);
  if (window.visualViewport) visualViewport.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  requestAnimationFrame(frame);
})();
