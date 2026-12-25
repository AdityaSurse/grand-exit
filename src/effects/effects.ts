/* Grand Exit: 16 exit effects on Canvas 2D.
   Every effect has the same signature:  effect(c, t, s)
     c  output 2D context, already painted with the clean background
     t  0..1 progress. 0-0.3 is the gesture and charge, then the exit. At t = 1 you are gone.
     s  { W, H, cut, hand, hand2, eyes, body, stamp, tmp }
        cut    canvas with ONLY the person on transparency (webcam x person mask)
        hand   {x,y} active hand   hand2 {x,y} other hand
        eyes   {x,y} between the eyes
        body   {x,y,w,h} person bounds
        stamp  number that changes on every firing (Ash snap uses it to resample the person)
        tmp()  a cleared scratch context the size of the frame
   In the extension, feed `cut` and the anchors from MediaPipe. Nothing else changes. */

import type { PowerId } from './powers';

export interface Anchor {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type AshParticle = [
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  n: number,
  d: number,
  sz: number,
  drift: number
];

export interface AshCache {
  cut: number;
  step: number;
  L: AshParticle[];
}

export interface EffectState {
  W: number;
  H: number;
  cut: HTMLCanvasElement;
  hand: Anchor;
  hand2: Anchor;
  eyes: Anchor;
  body: Bounds;
  stamp: number;
  /** Optional center/radius of the drawn circle for Spark portal (in effect coordinates). */
  portalCenter?: Anchor;
  portalRadius?: number;
  /** Optional live face eye anchors & head direction for Optic burn. */
  leftEye?: Anchor;
  rightEye?: Anchor;
  headDirection?: { yaw: number; pitch: number; roll: number } | null;
  /** Latched white-burn progress [0..1] when user looks into the lens during Optic burn. */
  opticBurn?: number;
  /** Optional delayed live-video cutouts [~180ms behind, ~360ms behind] for False copies. */
  delayedCuts?: readonly HTMLCanvasElement[];
  /** Optional outward-pointing silhouette edge anchors extracted from the mask for Black tide. */
  maskEdges?: readonly { x: number; y: number; nx: number; ny: number }[];
  /** Optional quality scale [0.4..1]. Drops below 1 when FPS < 24 to simplify particles. */
  quality?: number;
  tmp(): CanvasRenderingContext2D;
  _ash?: AshCache | 0;
}

export type EffectFn = (c: CanvasRenderingContext2D, t: number, s: EffectState) => void;

const { sin, cos, PI, min, max, abs, floor, hypot } = Math;
const TAU = PI * 2;
const cl = (x: number): number => max(0, min(1, x));
const seg = (t: number, a: number, b: number): number => cl((t - a) / (b - a));
const eIn = (x: number): number => x * x * x;
const eOut = (x: number): number => 1 - (1 - x) ** 3;
const eIO = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const bump = (x: number): number => sin(cl(x) * PI);
const R = (n: number): number => {
  const v = sin(n * 127.1 + 311.7) * 43758.5453;
  return v - floor(v);
};

// Smooth 2D value noise for organic dissolve edges (no blocky grid artifacts).
const hash2 = (ix: number, iy: number): number => {
  const v = sin(ix * 127.1 + iy * 311.7) * 43758.5453;
  return v - floor(v);
};

const noise2 = (x: number, y: number): number => {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
};

const fbm = (x: number, y: number): number =>
  noise2(x, y) * 0.58 + noise2(x * 2.13 + 7.4, y * 2.13 - 3.1) * 0.28 + noise2(x * 4.3, y * 4.3) * 0.14;

const disc = (c: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  c.beginPath();
  c.arc(x, y, max(0, r), 0, TAU);
  c.fill();
};

const glow = (
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  col: string,
  a = 1
): void => {
  if (r <= 0 || a <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, 'transparent');
  c.save();
  c.globalAlpha = a;
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
  c.restore();
};

const fill = (c: CanvasRenderingContext2D, s: EffectState, col: string, a: number): void => {
  if (a <= 0) return;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = col;
  c.fillRect(0, 0, s.W, s.H);
  c.restore();
};

const me = (
  c: CanvasRenderingContext2D,
  s: EffectState,
  a = 1,
  dx = 0,
  dy = 0,
  sx = 1,
  sy = 1,
  ox = s.body.x + s.body.w / 2,
  oy = s.body.y + s.body.h
): void => {
  if (a <= 0) return;
  c.save();
  c.globalAlpha = a;
  c.translate(ox + dx, oy + dy);
  c.scale(sx, sy);
  c.drawImage(s.cut, -ox, -oy);
  c.restore();
};

const tint = (s: EffectState, col: string, a = 1): CanvasRenderingContext2D => {
  const x = s.tmp();
  x.drawImage(s.cut, 0, 0);
  x.globalCompositeOperation = 'source-atop';
  x.globalAlpha = a;
  x.fillStyle = col;
  x.fillRect(0, 0, s.W, s.H);
  return x;
};

const bolt = (
  c: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  seed: number,
  w: number,
  col: string,
  j = 46
): void => {
  c.save();
  c.lineJoin = 'round';
  const passes: readonly [number, string][] = [
    [w * 3, col],
    [w, '#fff']
  ];
  for (const [lw, cc] of passes) {
    c.globalAlpha = lw > w ? 0.55 : 1;
    c.lineWidth = lw;
    c.strokeStyle = cc;
    c.beginPath();
    c.moveTo(x0, y0);
    for (let i = 1; i < 9; i++) {
      const k = i / 9;
      c.lineTo(
        x0 + (x1 - x0) * k + (R(seed + i) - 0.5) * j * 2,
        y0 + (y1 - y0) * k + (R(seed + i + 50) - 0.5) * j
      );
    }
    c.lineTo(x1, y1);
    c.stroke();
  }
  c.restore();
};

const mid = (s: EffectState): Anchor => ({
  x: s.body.x + s.body.w / 2,
  y: s.body.y + s.body.h * 0.52
});

export const EFFECTS: Readonly<Record<PowerId, EffectFn>> = {
  optic(c, t, s) {
    const ch = seg(t, 0.1, 0.3);
    const f = seg(t, 0.24, 0.62);
    const hasLiveHead = s.headDirection !== undefined && s.headDirection !== null;
    // Live mode burns white ONLY when the user looks at the lens (driven by s.opticBurn).
    // Demo mode keeps the original timed burn at t = 0.55..0.68.
    const wh = hasLiveHead
      ? cl(s.opticBurn ?? 0)
      : seg(t, 0.55, 0.68);
    const out = hasLiveHead
      ? seg(s.opticBurn ?? 0, 0.55, 1)
      : seg(t, 0.72, 1);
    const endClean = seg(t, 0.96, 1);
    const e = s.eyes;
    const eyeL = s.leftEye ?? { x: e.x - 18, y: e.y };
    const eyeR = s.rightEye ?? { x: e.x + 18, y: e.y };
    const qScale = max(0.4, min(1, s.quality ?? 1));

    // Direction vector follows live head yaw/pitch when available, else original sweep.
    let dirX: number;
    let dirY: number;
    let beamLen = s.W * 1.15;
    let lensFocus = 0;

    if (hasLiveHead && s.headDirection) {
      const deg = PI / 180;
      const yawRad = s.headDirection.yaw * deg;
      const pitchRad = s.headDirection.pitch * deg;
      const rawX = sin(yawRad);
      const rawY = -sin(pitchRad);
      const mag = hypot(rawX, rawY);
      // Small gaze angle = aiming directly at the camera lens -> widen flare!
      lensFocus = 1 - cl(hypot(s.headDirection.yaw, s.headDirection.pitch) / 18);
      if (mag > 0.04) {
        dirX = rawX / mag;
        dirY = rawY / mag;
        beamLen = s.W * (0.45 + 0.7 * cl(mag * 2.2));
      } else {
        dirX = 0;
        dirY = 0;
        beamLen = 40;
      }
    } else {
      const a = -0.5 + eIO(f) * 1.35;
      dirX = cos(a);
      dirY = sin(a);
      beamLen = s.W * 1.2 * (1 - f * 0.4);
    }

    const burnAlpha = hasLiveHead ? seg(wh, 0.25, 0.65) : wh;
    const personGone = burnAlpha >= 1 || endClean >= 1;

    // 1. Back depth layer: ambient red bounce glow BEHIND the person mask.
    if (ch > 0 && !personGone) {
      glow(c, e.x, e.y, 260 * ch, '#ff220e', 0.34 * (1 - burnAlpha));
    }

    // 2. Person layer with subtle warm red cheek/shoulder rim light.
    if (!personGone) {
      me(c, s, 1 - eIn(burnAlpha));
      if (ch > 0) {
        const rim = tint(s, '#ff3a1f', 0.28 * ch).canvas;
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.55 * (1 - burnAlpha);
        c.drawImage(rim, 0, 0);
        c.restore();
      }
    }

    // 3. Front depth layer: twin eye charge + head-tracked optic beam + sparks.
    if (ch > 0 && !personGone) {
      const pulse = 18 * sin(t * 90);
      glow(c, eyeL.x, eyeL.y, 82 * ch + pulse * 0.5, '#ff2a1a', 1 - burnAlpha);
      glow(c, eyeR.x, eyeR.y, 82 * ch + pulse * 0.5, '#ff2a1a', 1 - burnAlpha);
      glow(c, e.x, e.y, 120 * ch + pulse, '#ff2a1a', 0.85 * (1 - burnAlpha));
    }

    if (f > 0 && !personGone) {
      const w = 13 + 58 * eIn(f) + 52 * lensFocus;
      const x1 = e.x + dirX * beamLen;
      const y1 = e.y + dirY * beamLen;
      const nx = -dirY;
      const ny = dirX;

      c.save();
      c.lineCap = 'round';
      c.globalCompositeOperation = 'lighter';

      if (lensFocus > 0.55 && hasLiveHead) {
        // Looking straight at the lens: blazing concentric lens flare burst!
        glow(c, eyeL.x, eyeL.y, 180 + 160 * lensFocus, '#ff3b1f', 0.95);
        glow(c, eyeR.x, eyeR.y, 180 + 160 * lensFocus, '#ff3b1f', 0.95);
        glow(c, e.x, e.y, 260 + 260 * lensFocus, '#fff2e0', 0.85 * lensFocus);
      } else {
        const layers: readonly [number, string][] = [
          [3.2, 'rgba(255,30,10,.28)'],
          [1.7, 'rgba(255,60,30,.7)'],
          [0.7, '#fff2e0']
        ];
        for (const [k, col] of layers) {
          c.fillStyle = col;
          const h = 4.5 * k;
          const H = w * k;
          for (const eye of [eyeL, eyeR]) {
            c.beginPath();
            c.moveTo(eye.x + nx * h, eye.y + ny * h);
            c.lineTo(x1 + nx * H, y1 + ny * H);
            c.lineTo(x1 - nx * H, y1 - ny * H);
            c.lineTo(eye.x - nx * h, eye.y - ny * h);
            c.fill();
          }
        }
      }
      c.restore();

      const sparkCount = max(8, floor(26 * qScale));
      for (let i = 0; i < sparkCount; i++) {
        const k = R(i) * beamLen * 0.82;
        const q = (t * 9 + R(i + 9)) % 1;
        c.fillStyle = i % 2 ? '#ffb199' : '#ff4a2e';
        c.globalAlpha = (1 - q) * (1 - burnAlpha);
        disc(
          c,
          e.x + dirX * k + (R(i + 3) - 0.5) * 120 * q,
          e.y + dirY * k + (R(i + 5) - 0.5) * 140 * q,
          3.5
        );
      }
      c.globalAlpha = 1;
    }

    // 4. White burn-out reveals empty room cleanly with zero leftover pixels.
    if (wh > 0 && endClean < 1) {
      const glowAlpha = (1 - out) * (1 - endClean);
      const whiteAlpha = (hasLiveHead ? bump(wh) : wh * (1 - eOut(out))) * (1 - endClean);
      glow(c, e.x, e.y, s.W * 1.1 * wh, '#ff5a3a', glowAlpha);
      fill(c, s, '#fff', whiteAlpha);
    }
  },

  portal(c, t, s) {
    const m = mid(s);
    const origin = s.portalCenter ?? s.hand;
    const baseRx = max(62, min(124, s.portalRadius ?? 92));
    const baseRy = baseRx * 1.13;
    const g = eOut(seg(t, 0.08, 0.34));
    const mv = eIO(seg(t, 0.34, 0.64));
    const swallow = eIO(seg(t, 0.42, 0.72));
    const cz = eIn(seg(t, 0.74, 0.94));
    const endFade = 1 - seg(t, 0.94, 0.99);

    const x = origin.x + (m.x - origin.x) * mv;
    const y = origin.y + (m.y - 10 - origin.y) * mv;
    const rx = (baseRx * g + (268 - baseRx) * mv) * (1 - cz);
    const ry = (baseRy * g + (342 - baseRy) * mv) * (1 - cz);

    const qScale = max(0.4, min(1, s.quality ?? 1));
    const sparkCount = max(36, floor(190 * qScale));
    const drawSparks = (front: boolean): void => {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.lineCap = 'round';
      for (let i = 0; i < sparkCount; i++) {
        const a = R(i + 200) * TAU + t * 16;
        // Split sparks between back (behind person) and front (across person).
        if ((sin(a) >= 0) !== front) continue;
        const q = (t * 7 + R(i)) % 1;
        const X = x + cos(a) * rx;
        const Y = y + sin(a) * ry;
        const l = 14 + 62 * R(i + 7);
        const vx = cos(a) * 0.55 - sin(a);
        const vy = sin(a) * 0.55 + cos(a) + q * 0.8;
        c.globalAlpha = (1 - q) * (1 - cz * 0.5) * endFade;
        c.strokeStyle = i % 3 ? '#ffb347' : '#fff3c4';
        c.lineWidth = 1 + 2.4 * R(i + 4);
        c.beginPath();
        c.moveTo(X + vx * l * q, Y + vy * l * q);
        c.lineTo(X + vx * l * (q + 0.28), Y + vy * l * (q + 0.28));
        c.stroke();
      }
      c.restore();
    };

    const drawRingArc = (front: boolean): void => {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.lineCap = 'round';
      const ringPasses: readonly [number, number][] = [
        [22, 0.22],
        [10, 0.55],
        [4, 1]
      ];
      for (const [w, a] of ringPasses) {
        c.lineWidth = w;
        c.globalAlpha = a * endFade;
        c.strokeStyle = w === 4 ? '#fff0b8' : '#ff8a1c';
        c.beginPath();
        c.ellipse(x, y, rx, ry, 0, front ? 0 : PI, front ? PI : TAU);
        c.stroke();
      }
      c.restore();
    };

    if (rx < 2) {
      if (endFade > 0) glow(c, m.x, m.y, 160 * endFade, '#ff9a2a', endFade);
      return;
    }

    // 1. Back depth layer: ambient warm glow + back half of spark ring/sparks BEHIND the person.
    glow(c, x, y, max(rx, ry) * 1.45, '#ff7d1a', 0.28 * g * endFade);
    drawRingArc(false);
    drawSparks(false);

    // 2. Person layer with progressive rim lighting and clean slide-swallow (gone by t = 0.72).
    if (swallow < 1) {
      const sideSign = origin.x >= m.x ? -1 : 1;
      c.save();
      // Gradually clip away the portion of the person already swallowed by the closing portal.
      if (mv > 0.05) {
        c.beginPath();
        const cutX =
          sideSign < 0
            ? x - rx * (1 - swallow * 1.05)
            : x + rx * (1 - swallow * 1.05);
        if (sideSign < 0) {
          c.rect(0, 0, max(0, cutX + rx * 0.65), s.H);
        } else {
          c.rect(min(s.W, cutX - rx * 0.65), 0, s.W, s.H);
        }
        c.clip();
      }
      me(c, s, 1 - eIn(seg(swallow, 0.55, 1)));
      if (mv > 0.08) {
        const rim = tint(s, '#ff9d3b', 0.38 * bump(seg(t, 0.25, 0.72))).canvas;
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.45 * (1 - swallow);
        c.drawImage(rim, 0, 0);
      }
      c.restore();
    }

    // 3. Portal sunset interior (sits over the swallowed edge).
    c.save();
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.clip();
    const k = c.createLinearGradient(0, y - ry, 0, y + ry);
    k.addColorStop(0, '#12306b');
    k.addColorStop(0.55, '#ff8f6b');
    k.addColorStop(1, '#ffd9a0');
    c.fillStyle = k;
    c.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    c.fillStyle = '#fff6df';
    disc(c, x + rx * 0.25, y + ry * 0.05, 30 * (1 - cz * 0.5));

    const ridges: readonly [number, string, number][] = [
      [0.12, '#6b4a86', 0.34],
      [0.34, '#43306a', 0.26],
      [0.6, '#261c4a', 0.2]
    ];
    for (const [dy, col, a] of ridges) {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(x - rx, y + ry);
      for (let i = 0; i <= 12; i++) {
        c.lineTo(
          x - rx + (rx * 2 * i) / 12,
          y + ry * (dy + (i % 2 ? -a : a * 0.4) * (0.5 + R(i + dy * 90)))
        );
      }
      c.lineTo(x + rx, y + ry);
      c.fill();
    }
    c.restore();

    // 4. Front depth layer: leading spark arc + foreground orbiting sparks IN FRONT of the person.
    drawRingArc(true);
    drawSparks(true);
  },

  fade(c, t, s) {
    const f = seg(t, 0.2, 0.94);
    const a = 1 - eIO(seg(t, 0.45, 0.94));
    const endFade = 1 - seg(t, 0.92, 0.99);
    const e = s.eyes;
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const h = qScale >= 0.75 ? 6 : 10;
    const ringCount = max(4, floor(7 * qScale));
    const waveFade = bump(seg(t, 0.08, 0.99)) * endFade;

    const drawRipples = (front: boolean): void => {
      if (waveFade <= 0) return;
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < ringCount; i++) {
        if ((i % 2 === 1) !== front) continue;
        const q = (t * 2.2 + i / ringCount) % 1;
        c.globalAlpha = (1 - q) * (front ? 0.75 : 0.42) * waveFade;
        c.strokeStyle = i % 2 ? '#a8c4ff' : '#fff';
        c.lineWidth = (front ? 9 : 6) * (1 - q) + 1;
        c.beginPath();
        c.ellipse(e.x, e.y, 60 + q * 520, 50 + q * 400, 0, 0, TAU);
        c.stroke();
      }
      c.restore();
    };

    // 1. Back depth layer: ambient psychic glow + rear ripple rings BEHIND the person mask.
    if (waveFade > 0) {
      glow(c, e.x, e.y, 260 * (0.6 + 0.5 * f), '#a8c4ff', 0.25 * waveFade);
      drawRipples(false);
    }

    // 2. Person layer: horizontal thought-ripple bend + ghostly echo fading cleanly to zero.
    if (a > 0.005) {
      for (let y = 0; y < s.H; y += h) {
        const o = sin(y * 0.035 + t * 34) * 46 * f * f + sin(y * 0.11 - t * 50) * 14 * f;
        c.globalAlpha = a;
        c.drawImage(s.cut, 0, y, s.W, h, o, y, s.W, h);
        if (f > 0.1) {
          c.globalAlpha = a * 0.3;
          c.drawImage(s.cut, 0, y, s.W, h, -o * 1.8, y, s.W, h);
        }
      }
      c.globalAlpha = 1;
    }

    // 3. Front depth layer: crisp expanding psychic rings + subtle temple glints IN FRONT.
    if (waveFade > 0 && t < 0.55) {
      const l = s.leftEye ?? { x: e.x - 20, y: e.y };
      const r = s.rightEye ?? { x: e.x + 20, y: e.y };
      const d = max(24, hypot(r.x - l.x, r.y - l.y));
      const tGlow = 0.55 * bump(seg(t, 0.06, 0.55));
      glow(c, l.x - d * 0.65, l.y, 52, '#a8c4ff', tGlow);
      glow(c, r.x + d * 0.65, r.y, 52, '#a8c4ff', tGlow);
    }
    drawRipples(true);
  },

  slash(c, t, s) {
    const cut = seg(t, 0.28, 0.4);
    const fall = seg(t, 0.46, 0.96);
    const m = mid(s);
    const A = -0.5;
    const sweepSign = s.hand.x >= m.x ? 1 : -1;
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const slashFade = 1 - seg(t, 0.46, 0.66);

    // 1. Back depth layer: hot golden slice bloom BEHIND the person mask.
    if (cut > 0 && slashFade > 0) {
      glow(c, m.x, m.y, max(s.body.w, s.body.h) * 0.72, '#ffcf1a', 0.32 * bump(cut) * slashFade);
    }

    // 2. Person layer: whole before cut, then 4 angled slices separating and falling cleanly away.
    if (cut < 1) {
      me(c, s);
    } else if (fall < 1) {
      const b = [-900, -85, 5, 95, 900];
      const sliceAlpha = 1 - seg(fall, 0.78, 1);
      for (let i = 0; i < 4; i++) {
        const g = eIn(fall) * (1 + i * 0.12);
        c.save();
        c.globalAlpha = sliceAlpha;
        c.translate(m.x, m.y);
        c.translate((i - 1.5) * 74 * eOut(fall), 760 * g);
        c.rotate((i - 1.5) * 0.34 * fall);
        c.rotate(A);
        c.beginPath();
        c.rect(-900, b[i], 1800, b[i + 1] - b[i]);
        c.clip();
        c.rotate(-A);
        c.drawImage(s.cut, -m.x, -m.y);
        c.restore();
      }
    }

    // 3. Front depth layer: 3 tapered claw streaks + flying sparks across the front.
    const sparkCount = max(8, floor(24 * qScale));
    for (let i = 0; i < 3; i++) {
      const q = seg(cut, i * 0.2, i * 0.2 + 0.55);
      if (q <= 0 || slashFade <= 0) continue;
      c.save();
      c.globalAlpha = slashFade;
      c.translate(m.x, m.y);
      c.rotate(A);
      c.translate(0, -85 + i * 90);
      const x0 = 520 * sweepSign;
      const x1 = x0 - 1040 * sweepSign * eOut(q);
      const bladePasses: readonly [number, string][] = [
        [17, '#ffcf1a'],
        [8, '#fff']
      ];
      for (const [w, col] of bladePasses) {
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(x0, 0);
        c.quadraticCurveTo((x0 + x1) / 2, -w, x1, 0);
        c.quadraticCurveTo((x0 + x1) / 2, w, x0, 0);
        c.fill();
      }
      c.restore();
    }

    if (cut > 0.15 && slashFade > 0) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < sparkCount; i++) {
        const sp = seg(t, 0.28 + R(i) * 0.1, 0.65);
        if (sp <= 0 || sp >= 1) continue;
        const lane = (i % 3) - 1;
        const u = (R(i + 20) - 0.5) * 420;
        const px = m.x + u * cos(A) - lane * 90 * sin(A) + (R(i + 5) - 0.5) * 140 * sp;
        const py = m.y + u * sin(A) + lane * 90 * cos(A) + 90 * sp * sp - (R(i + 9) * 80) * sp;
        c.globalAlpha = (1 - sp) * slashFade;
        c.fillStyle = i % 2 ? '#ffcf1a' : '#fff';
        disc(c, px, py, 2.5 + 2.5 * (1 - sp));
      }
      c.restore();
    }

    fill(c, s, '#fff', 0.5 * bump(seg(t, 0.36, 0.46)));
  },

  strike(c, t, s) {
    const h = s.hand;
    const on = seg(t, 0.24, 0.3);
    const b = eOut(seg(t, 0.38, 0.5));
    const up = eIn(seg(t, 0.5, 0.84));
    const off = seg(t, 0.84, 0.99);
    const m = mid(s);
    const w = 250 * b * (1 - eIn(off));
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const streakCount = max(14, floor(40 * qScale));
    const beamColors = ['#ff5148', '#ffb52e', '#fff36b', '#6be88a', '#4fb4ff', '#8a6bff'];

    // 1. Back depth layer: electric sky glow + full rainbow column BEHIND the person.
    if (on > 0 && off < 1) {
      glow(c, m.x, m.y, 340 * (1 - off), '#58a6ff', 0.26 * on * (1 - off));
    }
    if (b > 0 && w > 1) {
      c.save();
      beamColors.forEach((col, i) => {
        c.globalAlpha = 0.58 * (1 - off * 0.25);
        c.fillStyle = col;
        c.fillRect(m.x - w + (i * w) / 3, 0, w / 3 + 1, s.H);
      });
      c.restore();
    }

    // 2. Person layer with electric blue rim highlight, lifting straight up inside the beam.
    if (up < 1) {
      me(c, s, 1 - seg(up, 0.85, 1), 0, -up * 780, 1 - 0.3 * up, 1 + 0.5 * up);
      if (on > 0 && up < 0.35) {
        const rim = tint(s, '#7cc0ff', 0.38 * on).canvas;
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.55 * (1 - up * 2.8);
        c.drawImage(rim, 0, -up * 780);
        c.restore();
      }
    }

    // 3. Front depth layer: rising beam streaks + crackling lightning bolts hitting the raised hand.
    if (b > 0 && w > 1) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < streakCount; i++) {
        const q = (R(i) - t * 3 * (0.6 + R(i + 5)) + 9) % 1;
        c.globalAlpha = 0.72 * (1 - off);
        c.fillStyle = '#fff';
        c.fillRect(m.x - w + R(i + 80) * w * 2, q * s.H, 3, 60);
      }
      c.restore();
    }

    if (on > 0 && t < 0.6) {
      const k = floor((t * 60) / 3);
      bolt(c, h.x + (R(k) - 0.5) * 300, -10, h.x, h.y, k, 6, '#58a6ff');
      bolt(c, h.x + (R(k + 7) - 0.5) * 700, -10, h.x, h.y, k + 40, 3, '#58a6ff');
      glow(c, h.x, h.y, 190, '#7cc0ff');
      fill(c, s, '#dcebff', 0.34 * R(k + 3));
    }

    if (b > 0 && off < 1) {
      glow(c, m.x, s.H, 330 * b * (1 - off), '#fff', 0.8 * (1 - off));
    }
  },

  rings(c, t, s) {
    const g = eOut(seg(t, 0.14, 0.4));
    const mv = eIO(seg(t, 0.18, 0.48));
    const k = eIn(seg(t, 0.6, 0.9));
    const endFade = 1 - seg(t, 0.92, 0.99);
    const m = mid(s);
    const originX = (s.hand.x + s.hand2.x) * 0.5;
    const originY = (s.hand.y + s.hand2.y) * 0.5;
    const cx = originX + (m.x - originX) * mv;
    const cy = originY + (m.y - originY) * mv;
    const baseR = max(165, min(230, s.body.w * 0.64));
    const sp = t * 15 + k * 12;
    const q = 1 - k;
    const qScale = max(0.4, min(1, s.quality ?? 1));

    const ring = (front: boolean): void => {
      if (g <= 0 || q <= 0.01) return;
      for (let i = 0; i < 10; i++) {
        const y = cy + (-215 + i * 48) * q;
        const r = (baseR + 46 * sin(i * 1.9 + sp * 0.5)) * g * q;
        const tl = 0.22 * sin(i * 2.3 + sp * 0.4);
        c.save();
        c.translate(cx + 14 * sin(sp + i), y);
        c.rotate(tl);
        c.globalAlpha = g * endFade;
        c.beginPath();
        c.ellipse(0, 0, r, r * 0.24, 0, front ? 0 : PI, front ? PI : TAU);
        c.lineWidth = 15;
        c.strokeStyle = front ? '#e79a12' : '#9c5f05';
        c.stroke();
        c.lineWidth = 6;
        c.strokeStyle = front ? '#ffe27a' : '#c98812';
        c.stroke();
        if (qScale >= 0.7 || i % 2 === 0) {
          const a = sp + i * 1.4;
          if ((sin(a) > 0) === front) glow(c, cos(a) * r, sin(a) * r * 0.24, 34, '#fff2b0');
        }
        c.restore();
      }
    };

    if (t < 0.9) {
      // 1. Back depth layer: ambient golden glow + rear half of all 10 rings BEHIND the person.
      glow(c, cx, cy, baseR * 1.4 * g * q, '#ffc83a', 0.25 * g * q);
      ring(false);

      // 2. Person layer: warm gold rim light + inward spin collapse.
      c.save();
      c.translate(m.x, m.y);
      c.rotate(k * 2.4);
      c.scale(q, q);
      c.drawImage(s.cut, -m.x, -m.y);
      if (g > 0.15) {
        const rim = tint(s, '#ffd566', 0.28 * g + 0.35 * k).canvas;
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.48 * g;
        c.drawImage(rim, -m.x, -m.y);
      }
      c.restore();

      // 3. Front depth layer: front half of all 10 rings + glint highlights IN FRONT of the person.
      ring(true);
    }

    if (endFade > 0) {
      glow(c, cx, cy, 420 * bump(seg(t, 0.8, 0.99)) * endFade, '#ffc83a', endFade);
    }
  },

  yank(c, t, s) {
    const sh = eOut(seg(t, 0.28, 0.42));
    const sq = bump(seg(t, 0.46, 0.62));
    const up = eIn(seg(t, 0.6, 0.82));
    const h = s.hand;
    const m = mid(s);
    const leanSign = h.x >= m.x ? 1 : -1;
    const dy = -up * 920;
    const p = seg(t, 0.6, 0.95);
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const lineCount = max(8, floor(22 * qScale));

    const drawSpeedLines = (front: boolean): void => {
      if (p <= 0 || p >= 1) return;
      c.save();
      c.strokeStyle = '#fff';
      c.lineCap = 'round';
      for (let i = 0; i < lineCount; i++) {
        if ((i % 2 === 0) !== front) continue;
        c.globalAlpha = (1 - p) * (front ? 0.82 : 0.48);
        c.lineWidth = (front ? 2.5 : 1.5) + 4.5 * R(i);
        const x = s.body.x + R(i + 6) * s.body.w;
        const y = s.H * (1 - p * 1.15) + R(i + 2) * 240;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x, y + 60 + 130 * R(i + 1));
        c.stroke();
      }
      c.restore();
    };

    // 1. Back depth layer: wind speed lines rushing BEHIND the ascending cutout.
    drawSpeedLines(false);

    // 2. Person layer: anticipation squash when line snaps taut, then vertical launch stretch.
    if (up < 1) {
      me(
        c,
        s,
        1 - seg(up, 0.86, 1),
        sin(t * 130) * 3 * sq,
        dy,
        1 + 0.1 * sq - 0.28 * up,
        1 - 0.14 * sq + 0.55 * up
      );
    }

    // 3. Front depth layer: shot line anchored to live hand + foreground speed lines.
    if (sh > 0 && t < 0.84) {
      const hy = h.y + dy * (1 + 0.4 * up) + 60 * sq;
      const ty = h.y - (h.y + 20) * sh;
      const wob = (1 - seg(t, 0.42, 0.5)) * 26;
      const lineFade = 1 - seg(t, 0.78, 0.84);
      c.save();
      c.globalAlpha = lineFade;
      c.lineCap = 'round';
      const linePasses: readonly [number, string][] = [
        [9, '#23304d'],
        [5, '#fff']
      ];
      for (const [w, col] of linePasses) {
        c.lineWidth = w;
        c.strokeStyle = col;
        c.beginPath();
        c.moveTo(h.x, hy);
        for (let i = 1; i <= 14; i++) {
          c.lineTo(
            h.x + (60 * leanSign * i) / 14 * sh + sin(i * 1.3 + t * 70) * wob * (1 - i / 14),
            hy + ((ty - hy) * i) / 14
          );
        }
        c.stroke();
      }
      if (sh < 0.9) {
        glow(c, h.x, hy, 54 * (1 - sh), '#fff', 0.85);
      }
      c.restore();
    }

    drawSpeedLines(true);
  },

  blast(c, t, s) {
    const h = s.hand;
    const ch = seg(t, 0.12, 0.42);
    const fl = seg(t, 0.42, 0.52);
    const up = eIn(seg(t, 0.52, 0.8));
    const endFade = 1 - seg(t, 0.95, 0.995);
    const m = mid(s);
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const smokeCount = max(20, floor(80 * qScale));
    const streakCount = max(12, floor(36 * qScale));

    const drawPlume = (front: boolean): void => {
      if (up <= 0 || endFade <= 0) return;
      for (let i = 0; i < smokeCount; i++) {
        if ((i % 3 === 0) !== front) continue;
        const b = R(i) * 0.7;
        const q = seg(seg(t, 0.52, 1), b * 0.6, b * 0.6 + 0.42);
        if (q <= 0 || q >= 1) continue;
        c.globalAlpha = (1 - q) * 0.85 * endFade;
        c.fillStyle = q < 0.25 ? '#fff1b0' : q < 0.45 ? '#ff9f3a' : '#d9dde6';
        disc(
          c,
          m.x + (R(i + 4) - 0.5) * (120 + 460 * q),
          s.H + 20 - b * 560 + q * 70,
          14 + 62 * q * R(i + 8)
        );
      }
      c.globalAlpha = 1;
    };

    // 1. Back depth layer: ambient cyan bounce glow + rear thruster smoke BEHIND the person.
    if (ch > 0 && fl < 1) {
      glow(c, h.x, h.y, 180 + 180 * ch, '#48cfff', 0.3 * ch);
    }
    drawPlume(false);

    // 2. Person layer with cool cyan rim light during charge + upward launch stretch.
    if (up < 1) {
      me(c, s, 1 - seg(up, 0.85, 1), 0, -up * 880, 1 - 0.14 * up, 1 + 0.22 * up);
      if (ch > 0 && up < 0.25) {
        const rim = tint(s, '#7fe3ff', 0.32 * ch).canvas;
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.5 * (1 - up * 4);
        c.drawImage(rim, 0, -up * 880);
        c.restore();
      }
    }

    // 3. Front depth layer: foreground exhaust puffs, converging energy streaks, core & shockwave.
    drawPlume(true);

    if (ch > 0 && fl < 1) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < streakCount; i++) {
        const q = (t * 5 + R(i)) % 1;
        const a = R(i + 60) * TAU;
        const r = 210 * (1 - q);
        c.globalAlpha = q * ch;
        c.strokeStyle = '#a5ecff';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(h.x + cos(a) * r, h.y + sin(a) * r);
        c.lineTo(h.x + cos(a) * r * 0.82, h.y + sin(a) * r * 0.82);
        c.stroke();
      }
      c.restore();
      glow(c, h.x, h.y, 60 + 150 * ch, '#7fe3ff');
      c.fillStyle = '#fff';
      disc(c, h.x, h.y, 26 * ch + 3 * sin(t * 160));
    }

    if (fl > 0 && endFade > 0) {
      const o = seg(t, 0.52, 0.74);
      if (o < 1) {
        c.save();
        c.globalAlpha = (1 - o) * endFade;
        c.lineWidth = 34 * (1 - o) + 1;
        c.strokeStyle = '#c9f5ff';
        c.beginPath();
        c.arc(h.x, h.y, 60 + 900 * eOut(seg(t, 0.42, 0.74)), 0, TAU);
        c.stroke();
        c.restore();
      }
      fill(c, s, '#eafcff', bump(seg(t, 0.42, 0.66)) * endFade);
    }
  },

  pyre(c, t, s) {
    const g = eOut(seg(t, 0.14, 0.56));
    const pl = eIO(seg(t, 0.28, 0.64));
    const close = eIO(seg(t, 0.54, 0.76));
    const out = eIn(seg(t, 0.74, 0.98));
    const endFade = 1 - seg(t, 0.94, 0.995);
    const m = mid(s);
    const b = s.body;
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const fireCount = max(40, floor(230 * qScale));
    const darkMood = bump(seg(t, 0.1, 0.98)) * 0.42 * endFade;

    const drawFlames = (front: boolean): void => {
      if (g <= 0 || endFade <= 0) return;
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < fireCount; i++) {
        const a = R(i) * TAU;
        // Depth split: rear half behind body mask, front half engulfing in front.
        if ((sin(a) >= 0) !== front) continue;
        const q = (t * 4.2 * (0.7 + 0.6 * R(i + 1)) + R(i + 2)) % 1;
        const rx = max(165, b.w * 0.78) * (1 - close * 0.36) * g;
        const X = m.x + cos(a) * rx;
        const Y = s.H - 22 + sin(a) * 38 - q * (175 + 420 * close) * g;
        const r = (48 * (1 - q) + 9) * g * (1 - out);
        c.globalAlpha = (front ? 0.23 : 0.17) * (1 - q) * endFade;
        c.fillStyle = q < 0.2 ? '#a6e84a' : q < 0.6 ? '#22d63c' : '#067a38';
        c.beginPath();
        c.ellipse(X + sin(q * 9 + i) * 14, Y, r * 0.6, r * 1.35, 0, 0, TAU);
        c.fill();
      }
      c.restore();
    };

    // 1. Heavy villain atmosphere: darkened emerald-black frame vignette + rear flame wall BEHIND person.
    fill(c, s, '#051209', darkMood);
    glow(c, m.x, s.H - 120, 480 * g * (1 - out), '#1fd650', 0.34 * endFade);
    drawFlames(false);

    // 2. Person layer with body-contoured riveted steel plates climbing from bottom up.
    if (t < 0.72) {
      const personFade = 1 - eIn(seg(t, 0.62, 0.72));
      me(c, s, personFade);
      if (pl > 0) {
        const climbTop = b.y + b.h * (1 - pl) - 16 * (1 - pl);
        const x = s.tmp();
        x.drawImage(s.cut, 0, 0);
        x.globalCompositeOperation = 'source-in';
        // Cylindrical metallic gradient centered on live body outline gives curved 3D armor feel.
        const metal = x.createLinearGradient(b.x, 0, b.x + b.w, 0);
        metal.addColorStop(0, '#3e4852');
        metal.addColorStop(0.28, '#9aa7b3');
        metal.addColorStop(0.5, '#c7d2dc');
        metal.addColorStop(0.75, '#7e8c99');
        metal.addColorStop(1, '#39434d');
        x.fillStyle = metal;
        x.fillRect(0, 0, s.W, s.H);

        x.globalCompositeOperation = 'source-atop';
        const bandH = max(36, floor(b.h / 8));
        for (let y = b.y + b.h; y >= b.y - bandH; y -= bandH) {
          // Slight arc curvature across body width follows shoulders/torso/head contour.
          const arch = 10 + 8 * sin(((y - b.y) / max(1, b.h)) * PI);
          x.strokeStyle = 'rgba(30, 38, 46, 0.78)';
          x.lineWidth = 4;
          x.beginPath();
          x.moveTo(b.x - 20, y);
          x.quadraticCurveTo(m.x, y - arch, b.x + b.w + 20, y);
          x.stroke();

          x.strokeStyle = 'rgba(225, 236, 245, 0.45)';
          x.lineWidth = 2;
          x.beginPath();
          x.moveTo(b.x - 20, y + 3);
          x.quadraticCurveTo(m.x, y - arch + 3, b.x + b.w + 20, y + 3);
          x.stroke();

          // Rivets seated proportionally across the body silhouette.
          x.fillStyle = '#434f5b';
          for (let j = 0; j < 7; j++) {
            const u = (j + 0.5) / 7;
            const rx = b.x + u * b.w;
            const ry = y + 12 - arch * (1 - abs(u - 0.5) * 1.9);
            disc(x, rx, ry, 3.2);
          }
        }

        // Clip climbing armor smoothly along a gently arched contour edge.
        x.globalCompositeOperation = 'destination-in';
        x.fillStyle = '#000';
        x.beginPath();
        x.moveTo(0, s.H);
        x.lineTo(0, climbTop + 26);
        x.quadraticCurveTo(m.x, climbTop - 22, s.W, climbTop + 26);
        x.lineTo(s.W, s.H);
        x.closePath();
        x.fill();

        c.save();
        c.globalAlpha = personFade;
        c.drawImage(x.canvas, 0, 0);
        c.restore();

        // Molten emerald seam glow climbing up the armor edge.
        const seamFade = (1 - seg(pl, 0.9, 1)) * personFade;
        if (seamFade > 0) {
          glow(c, m.x, climbTop, max(180, b.w * 0.72), '#5cff5a', 0.85 * seamFade);
        }
      }
    }

    // 3. Front depth layer: engulfing foreground emerald flames + heavy ignition impact flash.
    drawFlames(true);
    fill(c, s, '#7dff6a', 0.32 * bump(seg(t, 0.62, 0.76)) * endFade);
  },

  ash(c, t, s) {
    const qScale = max(0.4, min(1, s.quality ?? 1));
    // Finer 3px particles at full quality; steps up to 5-7px when FPS drops below 24.
    const z = qScale >= 0.8 ? 3 : qScale >= 0.55 ? 5 : 7;
    const m = s.body;
    const bw = max(1, m.w);
    const bh = max(1, m.h);
    const st = seg(t, 0.28, 0.36);

    if (t < 0.3) {
      me(c, s);
      s._ash = 0;
    } else {
      if (!s._ash || s._ash.cut !== s.stamp || s._ash.step !== z) {
        const cutCtx = s.cut.getContext('2d', { willReadFrequently: true });
        const d = cutCtx ? cutCtx.getImageData(0, 0, s.W, s.H).data : new Uint8ClampedArray();
        // Blow away from the side nearest the snapping hand.
        const snapRight = s.hand.x >= m.x + bw * 0.5;
        const xMin = max(0, floor(m.x / z) * z - z * 4);
        const xMax = min(s.W, m.x + bw + z * 4);
        const yMin = max(0, floor(m.y / z) * z - z * 4);
        const yMax = min(s.H, m.y + bh + z * 4);
        const L: AshParticle[] = [];

        for (let y = yMin; y < yMax; y += z) {
          const sy = min(s.H - 1, y + (z >> 1));
          for (let x = xMin; x < xMax; x += z) {
            const sx = min(s.W - 1, x + (z >> 1));
            const i = (sy * s.W + sx) * 4;
            if (d[i + 3] > 96) {
              const n = R(x * 0.41 + y * 1.93);
              const edgeNoise = fbm(x * 0.028, y * 0.028);
              const nx = (x - m.x) / bw;
              // Sweep organically across the body starting from the snapping side.
              const dirSweep = snapRight ? 1 - nx : nx;
              const delay = dirSweep * 0.52 + edgeNoise * 0.34 + n * 0.14;
              const sz = z * (0.72 + n * 0.85);
              const drift = 0.55 + n * 1.25;
              L.push([x, y, d[i], d[i + 1], d[i + 2], n, delay, sz, drift]);
            }
          }
        }
        s._ash = { cut: s.stamp, step: z, L };
      }

      const windSign = s.hand.x >= m.x + bw * 0.5 ? 1 : -1;
      const T = seg(t, 0.31, 1);
      const list = s._ash.L;

      for (let idx = 0; idx < list.length; idx++) {
        const [x, y, r, g, b, n, delay, sz, drift] = list[idx];
        const q = (T - delay * 0.72) / 0.48;
        if (q <= 0) {
          c.fillStyle = `rgb(${r},${g},${b})`;
          c.fillRect(x, y, z + 0.6, z + 0.6);
        } else if (q < 1) {
          // Brief warm char rim right at the dissolve front, cooling into dusty ash.
          const ember = bump(seg(q, 0, 0.24));
          const cool = min(1, q * 2.2);
          const ar = (r + (64 - r) * cool + 115 * ember * 0.45) | 0;
          const ag = (g + (56 - g) * cool + 58 * ember * 0.35) | 0;
          const ab = (b + (58 - b) * cool) | 0;

          const e = q * q;
          const curlX = sin(n * 38 + q * 11 + y * 0.015) * (18 + 24 * q);
          const curlY = sin(n * 23 + q * 9 + x * 0.018) * 18 * q;
          const px = x + windSign * (390 * e * drift) + curlX;
          const py = y - 165 * e * (0.35 + n) + 42 * q * (n - 0.5) + curlY;
          const sNow = sz * (1 - q * 0.62);

          c.globalAlpha = (1 - q) * (1 - q * 0.35);
          c.fillStyle = `rgb(${min(255, ar)},${min(255, ag)},${min(255, ab)})`;
          c.fillRect(px, py, sNow, sNow);
        }
      }
      c.globalAlpha = 1;
    }

    const p = seg(t, 0.27, 0.46);
    if (p > 0 && p < 1) {
      c.save();
      c.globalAlpha = 1 - p;
      c.strokeStyle = '#fff';
      c.lineWidth = 10 * (1 - p);
      c.beginPath();
      c.arc(s.hand.x, s.hand.y, 680 * eOut(p), 0, TAU);
      c.stroke();
      c.restore();
      glow(c, s.hand.x, s.hand.y, 180 * (1 - p), '#f6ddff', 0.85);
      fill(c, s, '#f2dcff', 0.42 * bump(st));
    }
  },

  crush(c, t, s) {
    const a = seg(t, 0.14, 0.6);
    const k = eIn(seg(t, 0.68, 0.92));
    const endFade = 1 - seg(t, 0.94, 0.995);
    const m = mid(s);
    const q = 1 - k;
    const jit = seg(t, 0.58, 0.7) * (1 - k) * 6;
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const shardCount = max(32, floor(74 * qScale));
    const colors = ['#7f8894', '#a4adb8', '#5d6672', '#c2c9d1'];

    // 1. Heavy villain atmosphere: darkened plum-black vignette.
    fill(c, s, '#140412', bump(seg(t, 0.08, 0.98)) * 0.45 * endFade);

    const drawShards = (front: boolean): void => {
      if (t >= 0.92 || a <= 0) return;
      c.save();
      c.translate(m.x + sin(t * 300) * jit, m.y + cos(t * 270) * jit);
      c.scale(q, q);
      c.rotate(k * 1.3);
      for (let i = 0; i < shardCount; i++) {
        // Alternate shards into back (behind person) and front (sealing in front of person).
        if ((i % 2 === 1) !== front) continue;
        const col = i % 8;
        const row = floor(i / 8);
        const hx = (col - 3.5) * 46 + (row % 2 ? 20 : 0);
        const hy = -250 + row * 60;
        if (hypot(hx / 210, hy / 300) > 1.12) continue;
        const u = eIO(seg(a, R(i) * 0.45, R(i) * 0.45 + 0.55));
        const an = R(i + 30) * TAU;
        const r0 = 720;
        const x = hx * u + cos(an + t * 2) * r0 * (1 - u);
        const y = hy * u + sin(an + t * 2) * r0 * (1 - u);
        c.save();
        c.translate(x, y);
        c.rotate((1 - u) * 9 * (R(i + 3) - 0.5) + (R(i + 9) - 0.5) * 0.5);
        c.fillStyle = front ? colors[i % 4] : '#454d58';
        c.beginPath();
        c.moveTo(-40, -28);
        c.lineTo(34, -40);
        c.lineTo(44, 24);
        c.lineTo(-8, 44);
        c.lineTo(-44, 18);
        c.fill();
        if (front) {
          c.fillStyle = 'rgba(255,255,255,.35)';
          c.beginPath();
          c.moveTo(-40, -28);
          c.lineTo(34, -40);
          c.lineTo(-20, -4);
          c.fill();
        }
        c.restore();
      }
      c.restore();
    };

    // Back shards BEHIND the person mask.
    drawShards(false);

    // Person layer sealed inside the closing cocoon.
    me(c, s, (1 - seg(t, 0.52, 0.62)) * endFade);

    // Front shards sweeping & locking IN FRONT of the person mask.
    drawShards(true);

    // Magnetic rings pulsing from both live hands.
    c.save();
    c.strokeStyle = '#e0218a';
    for (let i = 0; i < 6; i++) {
      const z = (t * 2 + i / 6) % 1;
      const alpha = bump(z) * 0.85 * seg(t, 0.1, 0.2) * (1 - seg(t, 0.64, 0.78)) * endFade;
      if (alpha <= 0) continue;
      c.globalAlpha = alpha;
      c.lineWidth = 4;
      for (const h of [s.hand, s.hand2]) {
        c.beginPath();
        c.arc(h.x, h.y, 20 + z * 124, 0, TAU);
        c.stroke();
      }
    }
    c.restore();

    // Heavy magenta implosion impact burst fading cleanly to zero.
    const imp = bump(seg(t, 0.86, 0.995)) * endFade;
    if (imp > 0) {
      glow(c, m.x, m.y, 400 * imp, '#ff6ab8', imp);
      fill(c, s, '#ff6ab8', 0.26 * imp);
    }
  },

  copies(c, t, s) {
    const sp = eOut(seg(t, 0.24, 0.56));
    const endFade = 1 - seg(t, 0.93, 0.995);
    const d = [-300, 300, 0];
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const sliceH = qScale >= 0.7 ? 9 : 14;
    const moteCount = max(24, floor(90 * qScale));
    const m = mid(s);

    // Heavy villain atmosphere: darkened emerald-black vignette.
    fill(c, s, '#071409', bump(seg(t, 0.1, 0.98)) * 0.4 * endFade);

    if (sp <= 0) {
      me(c, s);
      return;
    }

    // Back ambient green glow behind the trio.
    glow(c, m.x, m.y, 380 * sp * endFade, '#2fbf5a', 0.28 * endFade);

    // Draw side clones (using delayed live video frames when available) behind center copy.
    const order = [0, 1, 2];
    for (const i of order) {
      const g = seg(t, 0.56 + i * 0.11, 0.74 + i * 0.11);
      if (g >= 1) continue;
      const sourceCanvas =
        i === 2
          ? s.cut
          : s.delayedCuts?.[i] ?? s.cut;

      const x = s.tmp();
      x.drawImage(sourceCanvas, 0, 0, s.W, s.H);
      x.globalCompositeOperation = 'source-atop';
      x.globalAlpha = i === 2 ? 0.14 * sp + 0.7 * g : 0.34 + 0.55 * g;
      x.fillStyle = i === 2 ? '#7df03a' : '#2fbf5a';
      x.fillRect(0, 0, s.W, s.H);
      x.globalCompositeOperation = 'source-over';

      for (let y = 0; y < s.H; y += sliceH) {
        const n = R(y * 0.7 + i * 13);
        if (n < g) continue;
        c.globalAlpha = (1 - g * 0.65) * endFade * (i === 2 ? 1 : 0.92);
        c.drawImage(
          x.canvas,
          0,
          y,
          s.W,
          sliceH,
          d[i] * sp + (n - 0.5) * 270 * g * g,
          y,
          s.W,
          sliceH
        );
      }

      // Sharp impact flash pulse right as each copy begins dissolving.
      const pop = bump(seg(t, 0.55 + i * 0.11, 0.63 + i * 0.11));
      if (pop > 0) {
        glow(c, m.x + d[i] * sp, m.y, 190, '#7df03a', 0.42 * pop * endFade);
      }
    }
    c.globalAlpha = 1;

    // Foreground glowing illusion motes drifting across all three copies.
    if (endFade > 0) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = '#baff7a';
      for (let i = 0; i < moteCount; i++) {
        const q = (t * 3 + R(i)) % 1;
        const x = d[i % 3] * sp + s.body.x + R(i + 40) * s.body.w;
        c.globalAlpha = bump(q) * bump(seg(t, 0.24, 0.99)) * endFade;
        disc(c, x, s.H * R(i + 9) - q * 84, 2 + 4 * R(i + 2));
      }
      c.restore();
    }
  },

  tide(c, t, s) {
    const r = eIO(seg(t, 0.16, 0.66));
    const dr = eIn(seg(t, 0.72, 0.96));
    const endFade = 1 - seg(t, 0.94, 0.995);
    const b = s.body;
    const cx = b.x + b.w / 2;
    const top = s.H - (s.H - b.y + 44) * r;
    const qScale = max(0.4, min(1, s.quality ?? 1));

    // 1. Heavy villain atmosphere: darkened obsidian-violet vignette.
    fill(c, s, '#07020e', bump(seg(t, 0.08, 0.98)) * 0.46 * endFade);

    // Prepare fallback anchors along body silhouette if maskEdges weren't extracted yet.
    const edges = s.maskEdges && s.maskEdges.length > 0
      ? s.maskEdges
      : Array.from({ length: 14 }, (_, i) => {
          const leftSide = i % 2 === 0;
          const u = (floor(i / 2) + 0.5) / 7;
          return {
            x: leftSide ? b.x + b.w * 0.14 : b.x + b.w * 0.86,
            y: b.y + u * b.h,
            nx: leftSide ? -1 : 1,
            ny: -0.35 - 0.35 * (1 - u)
          };
        });

    const tendrilCount = max(8, floor(min(edges.length, 18) * qScale));

    const drawTendrils = (front: boolean): void => {
      if (endFade <= 0) return;
      c.save();
      c.lineCap = 'round';
      for (let i = 0; i < tendrilCount; i++) {
        if ((i % 3 === 0) !== front) continue;
        const idx = floor((i / max(1, tendrilCount)) * edges.length);
        const anchor = edges[idx];
        const q = bump(seg(t, 0.14 + R(i) * 0.18, 0.84));
        if (q <= 0) continue;
        const reach = (110 + 130 * R(i + 4)) * q * (1 - dr * 0.7);
        const nLen = max(0.01, hypot(anchor.nx, anchor.ny));
        const ox = anchor.nx / nLen;
        const oy = anchor.ny / nLen;
        // Perpendicular tangent for writhing curl.
        const tx = -oy;
        const ty = ox;

        let px = anchor.x;
        let py = anchor.y + dr * (s.H - anchor.y) * 0.9;
        for (let k = 1; k <= 10; k++) {
          const u = k / 10;
          const wave = sin(u * 6.5 + t * 19 + i * 1.7) * 28 * u;
          const nx = anchor.x + ox * reach * u + tx * wave;
          const ny =
            anchor.y +
            dr * (s.H - anchor.y) * 0.9 +
            oy * reach * u +
            ty * wave -
            34 * u * u;
          c.strokeStyle = '#0b0611';
          c.lineWidth = (20 * (1 - u) + 3) * (0.7 + 0.3 * q);
          c.globalAlpha = endFade;
          c.beginPath();
          c.moveTo(px, py);
          c.lineTo(nx, ny);
          c.stroke();

          if (k % 3 === 0 && u < 0.75) {
            c.strokeStyle = 'rgba(185, 130, 255, 0.28)';
            c.lineWidth = max(1.5, 4 * (1 - u));
            c.beginPath();
            c.moveTo(px, py);
            c.lineTo(nx, ny);
            c.stroke();
          }
          px = nx;
          py = ny;
        }
      }
      c.restore();
    };

    // 2. Back depth layer: tendrils erupting outward from the real body mask edge BEHIND you.
    drawTendrils(false);

    // 3. Person layer coated by rising glossy black living ink, then draining into the floor.
    const x = s.tmp();
    x.drawImage(s.cut, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = '#0b0611';
    x.beginPath();
    x.moveTo(0, s.H);
    for (let i = 0; i <= 60; i++) {
      const X = (i * s.W) / 60;
      x.lineTo(
        X,
        top + 34 * sin(i * 1.1 + t * 14) + 40 * sin(i * 0.47 - t * 9) - 40 * R(i) * r
      );
    }
    x.lineTo(s.W, s.H);
    x.fill();
    for (let i = 0; i < 18; i++) {
      x.fillStyle = 'rgba(190,150,255,.36)';
      const X = b.x + R(i) * b.w;
      const Y = top + 40 + R(i + 7) * (s.H - top);
      x.beginPath();
      x.ellipse(X, Y, 5 + 9 * R(i + 1), 18 + 34 * R(i + 2), 0.3, 0, TAU);
      x.fill();
    }
    if (dr < 1) {
      c.save();
      c.globalAlpha = endFade;
      c.translate(cx, s.H);
      c.scale(1 + 0.92 * dr, 1 - dr);
      c.drawImage(x.canvas, -cx, -s.H);
      c.restore();
    }

    // Expanding floor ink puddle draining to zero.
    const pud = r * (1 - eIn(seg(t, 0.88, 0.995)));
    if (pud > 0.01) {
      c.save();
      c.globalAlpha = endFade;
      c.fillStyle = '#0b0611';
      c.beginPath();
      c.ellipse(cx, s.H + 6, (b.w * 0.72 + 280 * dr) * pud, 46 * pud, 0, 0, TAU);
      c.fill();
      c.restore();
    }

    // 4. Front depth layer: writhing glossy tendrils whipping across the front of your silhouette.
    drawTendrils(true);
    // Heavy impact surge pulse right as ink completely consumes the head.
    fill(c, s, '#1a0729', 0.28 * bump(seg(t, 0.62, 0.76)) * endFade);
  },

  smoke(c, t, s) {
    const m = mid(s);
    const th = seg(t, 0.22, 0.48);
    const b = seg(t, 0.48, 0.995);
    const endFade = 1 - seg(t, 0.93, 0.995);
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const smokeCount = max(24, floor(110 * qScale));
    const colors = ['#3f8f2a', '#6fce35', '#a7ee5a', '#2a6424', '#57b32f'];

    // 1. Heavy villain atmosphere: darkened forest-black vignette.
    fill(c, s, '#071206', bump(seg(t, 0.08, 0.98)) * 0.42 * endFade);

    const drawSmoke = (front: boolean): void => {
      if (b <= 0 || endFade <= 0) return;
      for (let i = 0; i < smokeCount; i++) {
        // Dark dense plumes expand behind; brighter lime billows wrap across the front.
        const isFront = i % 5 !== 0 && i % 5 !== 3;
        if (isFront !== front) continue;
        const d = R(i) * 0.16;
        const q = seg(b, d, d + 0.84);
        const a = R(i + 20) * TAU;
        const r = eOut(min(1, q * 1.5));
        if (q <= 0 || q >= 1) continue;
        c.globalAlpha = (front ? 0.84 : 0.72) * (1 - eIn(q)) * endFade;
        c.fillStyle = colors[i % 5];
        disc(
          c,
          m.x + cos(a) * r * 310 * R(i + 3),
          m.y + 90 + sin(a) * r * 290 * R(i + 5) - 155 * q * R(i + 2),
          34 + 108 * r * (0.4 + 0.6 * R(i + 6))
        );
      }
      c.globalAlpha = 1;
    };

    // 2. Back depth layer: dark outer billows BEHIND the person mask.
    drawSmoke(false);

    // 3. Person layer with warm toss rim & green detonation bounce, hidden cleanly inside the peak cloud.
    if (t < 0.64) {
      const personFade = 1 - eIn(seg(t, 0.56, 0.64));
      me(c, s, personFade);
      if (th > 0 && th < 1) {
        const rim = tint(s, '#ff9a1f', 0.22 * bump(th)).canvas;
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = 0.45 * personFade;
        c.drawImage(rim, 0, 0);
        c.restore();
      }
    }

    // 4. Front depth layer: tossed glowing orb, heavy impact flash/ring, and foreground billows.
    if (th > 0 && th < 1) {
      const x = s.hand.x + (m.x - s.hand.x) * th;
      const y = s.hand.y + (s.H - 60 - s.hand.y) * th - 190 * bump(th);
      c.save();
      c.translate(x, y);
      c.rotate(th * 14);
      glow(c, 0, 0, 96, '#ff9a1f');
      c.fillStyle = '#ff8a14';
      disc(c, 0, 0, 24);
      c.fillStyle = '#ffe27a';
      c.fillRect(-12, -5, 24, 10);
      c.restore();
    }

    if (b > 0 && endFade > 0) {
      const imp = bump(seg(t, 0.47, 0.64)) * endFade;
      if (imp > 0) {
        glow(c, m.x, s.H - 80, 680 * imp, '#c8ff5a', imp);
        fill(c, s, '#b8ff52', 0.26 * imp);
        const ring = seg(t, 0.47, 0.68);
        if (ring < 1) {
          c.save();
          c.globalAlpha = (1 - ring) * 0.75 * endFade;
          c.strokeStyle = '#c8ff5a';
          c.lineWidth = 18 * (1 - ring) + 2;
          c.beginPath();
          c.arc(m.x, s.H - 60, 40 + 620 * eOut(ring), 0, TAU);
          c.stroke();
          c.restore();
        }
      }
      drawSmoke(true);
    }
  },

  cards(c, t, s) {
    const m = mid(s);
    const g = seg(t, 0.14, 0.56);
    const fall = seg(t, 0.68, 0.99);
    const endFade = 1 - seg(t, 0.93, 0.995);
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const N = max(72, floor(330 * qScale));
    const orbitR = max(210, min(280, s.body.w * 0.82));

    // 1. Heavy villain atmosphere: darkened purple-black vignette.
    fill(c, s, '#12041c', bump(seg(t, 0.08, 0.98)) * 0.44 * endFade);

    const lay = (front: boolean): void => {
      if (endFade <= 0) return;
      for (let i = 0; i < N; i++) {
        const on = seg(g, R(i) * 0.7, R(i) * 0.7 + 0.3);
        if (on <= 0) continue;
        const a = R(i + 5) * TAU + t * 22 * (0.7 + 0.5 * R(i + 1));
        if ((sin(a) > 0) !== front) continue;
        const r = (20 + orbitR * R(i + 9)) * (0.4 + 0.6 * on) + 170 * fall * R(i + 3);
        const y0 = m.y - 260 + 520 * R(i + 2);
        const x = m.x + cos(a) * r;
        const y =
          y0 +
          sin(a) * 30 +
          960 * eIn(seg(fall, R(i + 6) * 0.3, 0.7 + R(i + 6) * 0.3)) +
          (1 - on) * 300;
        if (y > s.H + 100) continue;
        c.save();
        c.globalAlpha = (front ? 1 : 0.82) * endFade;
        c.translate(x, y);
        c.rotate(a * 1.3 + i);
        c.scale(0.35 + 0.65 * abs(cos(a * 2 + i)), 1);
        c.fillStyle = i % 3 ? (front ? '#fff' : '#d8d2e2') : '#5b1f8c';
        c.fillRect(-27, -38, 54, 76);
        c.fillStyle = i % 3 ? (i % 2 ? '#e0218a' : '#160a22') : '#7df03a';
        c.beginPath();
        c.moveTo(0, -17);
        c.lineTo(12, 0);
        c.lineTo(0, 17);
        c.lineTo(-12, 0);
        c.fill();
        c.restore();
      }
    };

    // 2. Back cards orbiting BEHIND the person mask.
    lay(false);

    // 3. Person layer hidden completely inside the densest vortex.
    if (t < 0.66) {
      me(c, s, (1 - eIn(seg(t, 0.56, 0.66))) * endFade);
    }

    // Peak impact surge as the vortex fully swallows you.
    const surge = bump(seg(t, 0.56, 0.7)) * endFade;
    if (surge > 0) {
      glow(c, m.x, m.y, 380 * surge, '#e0218a', 0.45 * surge);
      fill(c, s, '#7df03a', 0.16 * surge);
    }

    // 4. Front cards whipping IN FRONT of the person mask, then dropping away.
    lay(true);
  },

  blur(c, t, s) {
    const v = seg(t, 0.1, 0.56);
    const go = eIn(seg(t, 0.56, 0.74));
    const aft = seg(t, 0.72, 0.99);
    const endFade = 1 - seg(t, 0.94, 0.995);
    const k = floor(t * 90);
    const b = s.body;
    const m = mid(s);
    const qScale = max(0.4, min(1, s.quality ?? 1));
    const ghostCount = max(3, floor(6 * qScale));
    const streakCount = max(16, floor(46 * qScale));

    // 1. Heavy villain atmosphere: darkened crimson-black vignette.
    fill(c, s, '#170204', bump(seg(t, 0.08, 0.98)) * 0.45 * endFade);

    if (go < 1) {
      // Back depth layer: ambient red aura + trailing afterimages + rear bolts BEHIND person.
      if (v > 0) {
        glow(c, m.x, m.y, max(b.w, b.h) * 0.75 * v, '#ff1f2e', 0.34 * v * endFade);
      }
      const red = tint(s, '#ff1f2e', 0.78).canvas;
      for (let i = ghostCount; i > 0; i--) {
        c.globalAlpha = 0.17 * v * endFade;
        c.drawImage(red, sin(t * 260 + i) * i * 11 * v - go * i * 65, 0);
      }
      c.globalAlpha = 1;

      if (v > 0) {
        for (let i = 0; i < 2; i++) {
          bolt(
            c,
            b.x + R(k + i) * b.w + go * 900,
            b.y + R(k + i + 9) * b.h,
            b.x + R(k + i + 4) * b.w + go * 900,
            b.y + R(k + i + 14) * b.h,
            k + i * 20,
            2.8 * v,
            '#ff2436',
            32
          );
        }
      }

      // Person layer vibrating rapidly then streaking out sideways.
      me(
        c,
        s,
        (1 - 0.35 * v) * (1 - seg(go, 0.85, 1)) * endFade,
        sin(t * 420) * 10 * v + go * 1180,
        0,
        1 + go * 1.65,
        1 - 0.1 * go
      );

      // Front depth layer: crackling red lightning arcing across your front.
      if (v > 0) {
        for (let i = 2; i < 4; i++) {
          bolt(
            c,
            b.x + R(k + i) * b.w + go * 900,
            b.y + R(k + i + 9) * b.h,
            b.x + R(k + i + 4) * b.w + go * 900,
            b.y + R(k + i + 14) * b.h,
            k + i * 20,
            2.6 * v,
            '#ff2436',
            30
          );
        }
      }
    }

    if (go > 0 && aft < 1 && endFade > 0) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 0; i < streakCount; i++) {
        const y = b.y + R(i) * (s.H - b.y);
        const x0 = b.x + aft * 920 * R(i + 3);
        c.globalAlpha = (1 - aft) * 0.82 * endFade;
        c.fillStyle = i % 3 ? '#ff3040' : '#ffd23a';
        c.fillRect(x0, y, (s.W - x0) * go, 2 + 9 * R(i + 5) * (1 - aft));
      }
      c.restore();
    }

    // Strong crimson shock flash right on exit snap.
    fill(c, s, '#ff2436', 0.38 * bump(seg(t, 0.58, 0.82)) * endFade);
  },
};
