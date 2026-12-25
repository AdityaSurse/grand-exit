/* Prototype only: a drawn room and a stand-in person who acts out each gesture.
   The real extension replaces this with the webcam, the saved background and MediaPipe. */
window.GE = window.GE || {};
{
const { sin, cos, PI, min, max } = Math, TAU = PI * 2, lerp = (a, b, k) => a + (b - a) * k;
GE.room = (c, W, H) => {
  c.fillStyle = '#d98f6c'; c.fillRect(0, 0, W, H); c.fillStyle = '#c67a58'; c.fillRect(0, H - 96, W, 96); c.fillStyle = '#f1c3a4'; c.fillRect(0, H - 100, W, 6);
  c.fillStyle = '#f7e6d2'; c.fillRect(60, 60, 230, 270); c.fillStyle = '#7fb6cf'; c.fillRect(74, 74, 202, 242); c.fillStyle = '#a9d3df'; c.fillRect(74, 210, 202, 106); c.fillStyle = '#5d8f78'; c.beginPath(); c.moveTo(74, 316); c.lineTo(74, 270); c.quadraticCurveTo(140, 232, 190, 268); c.quadraticCurveTo(240, 246, 276, 262); c.lineTo(276, 316); c.fill(); c.fillStyle = '#f7e6d2'; c.fillRect(170, 60, 9, 270); c.fillRect(60, 190, 230, 9);
  c.fillStyle = '#8a4b35'; c.fillRect(676, 150, 236, 12); c.fillRect(676, 282, 236, 12);
  [['#2447ff', 26, 84], ['#f7e6d2', 18, 70], ['#f0302b', 30, 92], ['#264b3c', 20, 76], ['#ffd400', 24, 88]].reduce((x, [f, w, h]) => { c.fillStyle = f; c.fillRect(x, 150 - h, w, h); return x + w + 3; }, 694);
  c.fillStyle = '#264b3c'; for (const a of [-1, -.5, 0, .5, 1]) { c.save(); c.translate(864, 118); c.rotate(a * .8); c.beginPath(); c.ellipse(0, -34, 9, 38, 0, 0, TAU); c.fill(); c.restore(); } c.fillStyle = '#f7e6d2'; c.fillRect(844, 112, 40, 38);
  c.fillStyle = '#23304d'; c.fillRect(700, 206, 76, 76); c.fillStyle = '#ffd400'; c.beginPath(); c.arc(738, 244, 22, 0, TAU); c.fill(); c.fillStyle = '#5b1f8c'; c.fillRect(796, 226, 22, 56); c.fillStyle = '#7fb6cf'; c.fillRect(822, 214, 26, 68);
  c.fillStyle = '#3a2a3a'; c.beginPath(); c.roundRect(392, 236, 176, 320, 44); c.fill(); c.fillStyle = '#4d394c'; c.beginPath(); c.roundRect(408, 252, 144, 290, 34); c.fill();
};
const L0 = [345, 470, 372, 570], R0 = [615, 470, 588, 570];
const poses = {
  optic: () => [L0, [650, 392, 548, 214]], portal: t => [L0, [668, 402, 668 + 52 * cos(t * 46), 268 + 52 * sin(t * 46)]], fade: () => [[310, 392, 412, 214], [650, 392, 548, 214]],
  slash: t => { const k = max(0, min(1, (t - .2) / .16)); return [L0, [lerp(690, 520, k), lerp(330, 470, k), lerp(735, 330, k), lerp(190, 430, k)]]; },
  strike: () => [L0, [628, 236, 604, 92]], rings: () => [[352, 452, 452, 418], [608, 452, 508, 418]], yank: () => [L0, [676, 402, 700, 270]], blast: () => [L0, [640, 432, 620, 322]],
  pyre: () => [L0, [672, 412, 664, 262]], ash: t => [L0, [668, 412, 652, 272 + (t > .26 && t < .32 ? 16 : 0)]], crush: t => { const y = 400 - 170 * min(1, t / .34); return [[290, 440, 276, y], [670, 440, 684, y]]; },
  copies: t => { const k = max(0, min(1, (t - .2) / .1)); return [L0, [lerp(610, 690, k), lerp(462, 400, k), lerp(500, 752, k), lerp(410, 330, k)]]; },
  tide: () => [[372, 468, 548, 402], [588, 468, 412, 420]], smoke: t => { const k = max(0, min(1, (t - .12) / .14)); return [L0, [lerp(650, 690, k), lerp(470, 400, k), lerp(668, 742, k), lerp(540, 300, k)]]; },
  cards: t => { const k = min(1, t / .26); return [[350, 402, lerp(466, 436, k), lerp(262, 240, k)], [610, 402, lerp(494, 524, k), lerp(262, 240, k)]]; },
  blur: t => [[330, 430, 330 + 22 * sin(t * 300), 300], [630, 430, 630 + 22 * sin(t * 310 + 1), 300]]
};
/* pose 0..1 blends from rest to the gesture. Returns hand anchors. */
GE.person = (c, id, t, blend, shock) => {
  const tgt = id ? poses[id](t) : [L0, R0], mix = (a, b) => a.map((v, i) => lerp(v, b[i], blend)), l = mix(L0, tgt[0]), r = mix(R0, tgt[1]);
  const skin = '#8d5638', dark = '#74432a', hood = '#2f6f73', hood2 = '#245a5e';
  c.fillStyle = hood; c.beginPath(); c.moveTo(362, 560); c.quadraticCurveTo(352, 366, 428, 340); c.lineTo(532, 340); c.quadraticCurveTo(608, 366, 598, 560); c.fill();
  c.fillStyle = hood2; c.beginPath(); c.ellipse(480, 342, 74, 32, 0, 0, TAU); c.fill();
  c.fillStyle = dark; c.fillRect(452, 268, 56, 70); c.beginPath(); c.ellipse(480, 336, 28, 16, 0, 0, TAU); c.fill();
  c.fillStyle = '#e9f2ef'; c.fillRect(452, 356, 5, 62); c.fillRect(503, 356, 5, 62);
  c.fillStyle = '#1d1520'; c.beginPath(); c.ellipse(480, 186, 74, 70, 0, 0, TAU); c.fill();
  c.fillStyle = skin; for (const x of [412, 548]) { c.beginPath(); c.ellipse(x, 224, 12, 18, 0, 0, TAU); c.fill(); } c.beginPath(); c.ellipse(480, 216, 64, 78, 0, 0, TAU); c.fill();
  c.fillStyle = '#1d1520'; c.beginPath(); c.moveTo(412, 196); c.quadraticCurveTo(420, 124, 486, 126); c.quadraticCurveTo(552, 128, 548, 200); c.quadraticCurveTo(530, 158, 494, 164); c.quadraticCurveTo(444, 174, 412, 196); c.fill();
  c.lineCap = 'round'; c.strokeStyle = '#1d1520'; c.lineWidth = 6; const by = shock ? 186 : 194; c.beginPath(); c.moveTo(440, by + 2); c.lineTo(464, by); c.moveTo(498, by); c.lineTo(522, by + 2); c.stroke();
  c.fillStyle = '#fff'; for (const x of [453, 509]) { c.beginPath(); c.ellipse(x, 214, 10, 8, 0, 0, TAU); c.fill(); } c.fillStyle = '#1d1520'; for (const x of [454, 508]) { c.beginPath(); c.arc(x, 214, 5, 0, TAU); c.fill(); }
  c.strokeStyle = dark; c.lineWidth = 5; c.beginPath(); c.moveTo(481, 220); c.lineTo(476, 240); c.lineTo(486, 242); c.stroke();
  c.strokeStyle = '#4a2015'; c.beginPath(); c.moveTo(460, 262); c.quadraticCurveTo(482, 262 + 16, 506, 256); c.stroke();
  const arm = (sx, sy, [ex, ey, hx, hy], big) => { const wx = lerp(hx, ex, .22), wy = lerp(hy, ey, .22); c.lineJoin = 'round'; c.strokeStyle = hood2; c.lineWidth = 58; c.beginPath(); c.moveTo(sx, sy); c.lineTo(ex, ey); c.lineTo(wx, wy); c.stroke(); c.strokeStyle = hood; c.lineWidth = 48; c.stroke(); c.strokeStyle = skin; c.lineWidth = 26; c.beginPath(); c.moveTo(wx, wy); c.lineTo(hx, hy); c.stroke(); c.fillStyle = skin; const q = big ? 34 : 22; c.beginPath(); c.arc(hx, hy, q, 0, TAU); c.fill(); if (big || ['pyre', 'strike', 'crush', 'blur', 'yank'].includes(id) && blend > .4) { c.lineWidth = big ? 15 : 10; for (const a of id === 'yank' ? [-1.1, .5] : [-.62, -.22, .18, .58]) { c.beginPath(); c.moveTo(hx, hy); c.lineTo(hx + sin(a) * q * 2, hy - cos(a) * q * 2); c.stroke(); } } else if (blend > .4 && id === 'optic') { c.lineWidth = 10; c.beginPath(); c.moveTo(hx, hy); c.lineTo(hx - 12, hy - 34); c.moveTo(hx + 4, hy); c.lineTo(hx + 4, hy - 36); c.stroke(); } };
  arm(396, 392, l, false); arm(564, 392, r, id === 'blast' && blend > .4);
  return { hand: { x: r[2], y: r[3] }, hand2: { x: l[2], y: l[3] }, eyes: { x: 480, y: 214 }, body: { x: 330, y: 116, w: 300, h: 424 } };
};
}
