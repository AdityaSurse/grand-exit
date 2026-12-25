/* Practice page only: a drawn room and a stand-in person who acts out each gesture.
   The live Google Meet extension replaces this with the webcam, the saved background and MediaPipe. */

import type { Anchor, Bounds } from '../effects/effects';
import type { PowerId } from '../effects/powers';

type ArmCoords = readonly [ex: number, ey: number, hx: number, hy: number];
type PoseResult = readonly [left: ArmCoords, right: ArmCoords];

export interface PersonAnchors {
  hand: Anchor;
  hand2: Anchor;
  eyes: Anchor;
  body: Bounds;
}

const { sin, cos, PI, min, max } = Math;
const TAU = PI * 2;
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

export function drawRoom(c: CanvasRenderingContext2D, W: number, H: number): void {
  c.fillStyle = '#d98f6c';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#c67a58';
  c.fillRect(0, H - 96, W, 96);
  c.fillStyle = '#f1c3a4';
  c.fillRect(0, H - 100, W, 6);

  c.fillStyle = '#f7e6d2';
  c.fillRect(60, 60, 230, 270);
  c.fillStyle = '#7fb6cf';
  c.fillRect(74, 74, 202, 242);
  c.fillStyle = '#a9d3df';
  c.fillRect(74, 210, 202, 106);
  c.fillStyle = '#5d8f78';
  c.beginPath();
  c.moveTo(74, 316);
  c.lineTo(74, 270);
  c.quadraticCurveTo(140, 232, 190, 268);
  c.quadraticCurveTo(240, 246, 276, 262);
  c.lineTo(276, 316);
  c.fill();
  c.fillStyle = '#f7e6d2';
  c.fillRect(170, 60, 9, 270);
  c.fillRect(60, 190, 230, 9);

  c.fillStyle = '#8a4b35';
  c.fillRect(676, 150, 236, 12);
  c.fillRect(676, 282, 236, 12);
  const books: readonly [string, number, number][] = [
    ['#2447ff', 26, 84],
    ['#f7e6d2', 18, 70],
    ['#f0302b', 30, 92],
    ['#264b3c', 20, 76],
    ['#ffd400', 24, 88]
  ];
  books.reduce((x, [f, w, h]) => {
    c.fillStyle = f;
    c.fillRect(x, 150 - h, w, h);
    return x + w + 3;
  }, 694);

  c.fillStyle = '#264b3c';
  for (const a of [-1, -0.5, 0, 0.5, 1]) {
    c.save();
    c.translate(864, 118);
    c.rotate(a * 0.8);
    c.beginPath();
    c.ellipse(0, -34, 9, 38, 0, 0, TAU);
    c.fill();
    c.restore();
  }
  c.fillStyle = '#f7e6d2';
  c.fillRect(844, 112, 40, 38);

  c.fillStyle = '#23304d';
  c.fillRect(700, 206, 76, 76);
  c.fillStyle = '#ffd400';
  c.beginPath();
  c.arc(738, 244, 22, 0, TAU);
  c.fill();
  c.fillStyle = '#5b1f8c';
  c.fillRect(796, 226, 22, 56);
  c.fillStyle = '#7fb6cf';
  c.fillRect(822, 214, 26, 68);

  c.fillStyle = '#3a2a3a';
  c.beginPath();
  c.roundRect(392, 236, 176, 320, 44);
  c.fill();
  c.fillStyle = '#4d394c';
  c.beginPath();
  c.roundRect(408, 252, 144, 290, 34);
  c.fill();
}

const L0: ArmCoords = [345, 470, 372, 570];
const R0: ArmCoords = [615, 470, 588, 570];

const poses: Readonly<Record<PowerId, (t: number) => PoseResult>> = {
  optic: () => [L0, [650, 392, 548, 214]],
  portal: (t) => [L0, [668, 402, 668 + 52 * cos(t * 46), 268 + 52 * sin(t * 46)]],
  fade: () => [
    [310, 392, 412, 214],
    [650, 392, 548, 214]
  ],
  slash: (t) => {
    const k = max(0, min(1, (t - 0.2) / 0.16));
    return [L0, [lerp(690, 520, k), lerp(330, 470, k), lerp(735, 330, k), lerp(190, 430, k)]];
  },
  strike: () => [L0, [628, 236, 604, 92]],
  rings: () => [
    [352, 452, 452, 418],
    [608, 452, 508, 418]
  ],
  yank: () => [L0, [676, 402, 700, 270]],
  blast: () => [L0, [640, 432, 620, 322]],
  pyre: () => [L0, [672, 412, 664, 262]],
  ash: (t) => [L0, [668, 412, 652, 272 + (t > 0.26 && t < 0.32 ? 16 : 0)]],
  crush: (t) => {
    const y = 400 - 170 * min(1, t / 0.34);
    return [
      [290, 440, 276, y],
      [670, 440, 684, y]
    ];
  },
  copies: (t) => {
    const k = max(0, min(1, (t - 0.2) / 0.1));
    return [L0, [lerp(610, 690, k), lerp(462, 400, k), lerp(500, 752, k), lerp(410, 330, k)]];
  },
  tide: () => [
    [372, 468, 548, 402],
    [588, 468, 412, 420]
  ],
  smoke: (t) => {
    const k = max(0, min(1, (t - 0.12) / 0.14));
    return [L0, [lerp(650, 690, k), lerp(470, 400, k), lerp(668, 742, k), lerp(540, 300, k)]];
  },
  cards: (t) => {
    const k = min(1, t / 0.26);
    return [
      [350, 402, lerp(466, 436, k), lerp(262, 240, k)],
      [610, 402, lerp(494, 524, k), lerp(262, 240, k)]
    ];
  },
  blur: (t) => [
    [330, 430, 330 + 22 * sin(t * 300), 300],
    [630, 430, 630 + 22 * sin(t * 310 + 1), 300]
  ]
};

/* blend 0..1 interpolates from rest to the gesture. Returns hand, eye and body anchors. */
export function drawPerson(
  c: CanvasRenderingContext2D,
  id: PowerId | null,
  t: number,
  blend: number,
  shock = false
): PersonAnchors {
  const tgt: PoseResult = id ? poses[id](t) : [L0, R0];
  const mix = (a: ArmCoords, b: ArmCoords): ArmCoords => [
    lerp(a[0], b[0], blend),
    lerp(a[1], b[1], blend),
    lerp(a[2], b[2], blend),
    lerp(a[3], b[3], blend)
  ];
  const l = mix(L0, tgt[0]);
  const r = mix(R0, tgt[1]);

  const skin = '#8d5638';
  const dark = '#74432a';
  const hood = '#2f6f73';
  const hood2 = '#245a5e';

  c.fillStyle = hood;
  c.beginPath();
  c.moveTo(362, 560);
  c.quadraticCurveTo(352, 366, 428, 340);
  c.lineTo(532, 340);
  c.quadraticCurveTo(608, 366, 598, 560);
  c.fill();

  c.fillStyle = hood2;
  c.beginPath();
  c.ellipse(480, 342, 74, 32, 0, 0, TAU);
  c.fill();

  c.fillStyle = dark;
  c.fillRect(452, 268, 56, 70);
  c.beginPath();
  c.ellipse(480, 336, 28, 16, 0, 0, TAU);
  c.fill();

  c.fillStyle = '#e9f2ef';
  c.fillRect(452, 356, 5, 62);
  c.fillRect(503, 356, 5, 62);

  c.fillStyle = '#1d1520';
  c.beginPath();
  c.ellipse(480, 186, 74, 70, 0, 0, TAU);
  c.fill();

  c.fillStyle = skin;
  for (const x of [412, 548]) {
    c.beginPath();
    c.ellipse(x, 224, 12, 18, 0, 0, TAU);
    c.fill();
  }
  c.beginPath();
  c.ellipse(480, 216, 64, 78, 0, 0, TAU);
  c.fill();

  c.fillStyle = '#1d1520';
  c.beginPath();
  c.moveTo(412, 196);
  c.quadraticCurveTo(420, 124, 486, 126);
  c.quadraticCurveTo(552, 128, 548, 200);
  c.quadraticCurveTo(530, 158, 494, 164);
  c.quadraticCurveTo(444, 174, 412, 196);
  c.fill();

  c.lineCap = 'round';
  c.strokeStyle = '#1d1520';
  c.lineWidth = 6;
  const by = shock ? 186 : 194;
  c.beginPath();
  c.moveTo(440, by + 2);
  c.lineTo(464, by);
  c.moveTo(498, by);
  c.lineTo(522, by + 2);
  c.stroke();

  c.fillStyle = '#fff';
  for (const x of [453, 509]) {
    c.beginPath();
    c.ellipse(x, 214, 10, 8, 0, 0, TAU);
    c.fill();
  }
  c.fillStyle = '#1d1520';
  for (const x of [454, 508]) {
    c.beginPath();
    c.arc(x, 214, 5, 0, TAU);
    c.fill();
  }

  c.strokeStyle = dark;
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(481, 220);
  c.lineTo(476, 240);
  c.lineTo(486, 242);
  c.stroke();

  c.strokeStyle = '#4a2015';
  c.beginPath();
  c.moveTo(460, 262);
  c.quadraticCurveTo(482, 262 + 16, 506, 256);
  c.stroke();

  const arm = (sx: number, sy: number, [ex, ey, hx, hy]: ArmCoords, big: boolean): void => {
    const wx = lerp(hx, ex, 0.22);
    const wy = lerp(hy, ey, 0.22);
    c.lineJoin = 'round';
    c.strokeStyle = hood2;
    c.lineWidth = 58;
    c.beginPath();
    c.moveTo(sx, sy);
    c.lineTo(ex, ey);
    c.lineTo(wx, wy);
    c.stroke();
    c.strokeStyle = hood;
    c.lineWidth = 48;
    c.stroke();
    c.strokeStyle = skin;
    c.lineWidth = 26;
    c.beginPath();
    c.moveTo(wx, wy);
    c.lineTo(hx, hy);
    c.stroke();
    c.fillStyle = skin;
    const q = big ? 34 : 22;
    c.beginPath();
    c.arc(hx, hy, q, 0, TAU);
    c.fill();

    if (big || (id !== null && ['pyre', 'strike', 'crush', 'blur', 'yank'].includes(id) && blend > 0.4)) {
      c.lineWidth = big ? 15 : 10;
      const fingers = id === 'yank' ? [-1.1, 0.5] : [-0.62, -0.22, 0.18, 0.58];
      for (const a of fingers) {
        c.beginPath();
        c.moveTo(hx, hy);
        c.lineTo(hx + sin(a) * q * 2, hy - cos(a) * q * 2);
        c.stroke();
      }
    } else if (blend > 0.4 && id === 'optic') {
      c.lineWidth = 10;
      c.beginPath();
      c.moveTo(hx, hy);
      c.lineTo(hx - 12, hy - 34);
      c.moveTo(hx + 4, hy);
      c.lineTo(hx + 4, hy - 36);
      c.stroke();
    }
  };

  arm(396, 392, l, false);
  arm(564, 392, r, id === 'blast' && blend > 0.4);

  return {
    hand: { x: r[2], y: r[3] },
    hand2: { x: l[2], y: l[3] },
    eyes: { x: 480, y: 214 },
    body: { x: 330, y: 116, w: 300, h: 424 }
  };
}
