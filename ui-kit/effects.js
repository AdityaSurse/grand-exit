/* Grand Exit: 16 exit effects on Canvas 2D.
   Every effect has the same signature:  effect(c, t, s)
     c  output 2D context, already painted with the clean background
     t  0..1 progress. 0-0.3 is the gesture and charge, then the exit. At t = 1 you are gone.
     s  { W, H, cut, hand, hand2, eyes, body, tmp }
        cut    canvas with ONLY the person on transparency (webcam x person mask)
        hand   {x,y} active hand   hand2 {x,y} other hand
        eyes   {x,y} between the eyes
        body   {x,y,w,h} person bounds
        tmp()  a cleared scratch context the size of the frame
   In the extension, feed `cut` and the anchors from MediaPipe. Nothing else changes. */
window.GE = window.GE || {};
{
const { sin, cos, PI, min, max, abs, floor, hypot } = Math, TAU = PI * 2;
const cl = x => max(0, min(1, x)), seg = (t, a, b) => cl((t - a) / (b - a));
const eIn = x => x * x * x, eOut = x => 1 - (1 - x) ** 3, eIO = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2, bump = x => sin(cl(x) * PI);
const R = n => { const v = sin(n * 127.1 + 311.7) * 43758.5453; return v - floor(v); };
const disc = (c, x, y, r) => { c.beginPath(); c.arc(x, y, max(0, r), 0, TAU); c.fill(); };
const glow = (c, x, y, r, col, a = 1) => { if (r <= 0 || a <= 0) return; const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'transparent'); c.save(); c.globalAlpha = a; c.globalCompositeOperation = 'lighter'; c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); c.restore(); };
const fill = (c, s, col, a) => { if (a <= 0) return; c.save(); c.globalAlpha = a; c.fillStyle = col; c.fillRect(0, 0, s.W, s.H); c.restore(); };
const me = (c, s, a = 1, dx = 0, dy = 0, sx = 1, sy = 1, ox = s.body.x + s.body.w / 2, oy = s.body.y + s.body.h) => { if (a <= 0) return; c.save(); c.globalAlpha = a; c.translate(ox + dx, oy + dy); c.scale(sx, sy); c.drawImage(s.cut, -ox, -oy); c.restore(); };
const tint = (s, col, a = 1) => { const x = s.tmp(); x.drawImage(s.cut, 0, 0); x.globalCompositeOperation = 'source-atop'; x.globalAlpha = a; x.fillStyle = col; x.fillRect(0, 0, s.W, s.H); return x; };
const bolt = (c, x0, y0, x1, y1, seed, w, col, j = 46) => { c.save(); c.lineJoin = 'round'; for (const [lw, cc] of [[w * 3, col], [w, '#fff']]) { c.globalAlpha = lw > w ? .55 : 1; c.lineWidth = lw; c.strokeStyle = cc; c.beginPath(); c.moveTo(x0, y0); for (let i = 1; i < 9; i++) { const k = i / 9; c.lineTo(x0 + (x1 - x0) * k + (R(seed + i) - .5) * j * 2, y0 + (y1 - y0) * k + (R(seed + i + 50) - .5) * j); } c.lineTo(x1, y1); c.stroke(); } c.restore(); };
const mid = s => ({ x: s.body.x + s.body.w / 2, y: s.body.y + s.body.h * .52 });

GE.effects = {
  optic(c, t, s) {
    const ch = seg(t, .12, .3), f = seg(t, .3, .62), wh = seg(t, .55, .68), out = seg(t, .72, 1), e = s.eyes;
    if (wh < 1) me(c, s);
    if (ch > 0 && wh < 1) { glow(c, e.x, e.y, 120 * ch + 20 * sin(t * 90), '#ff2a1a'); }
    if (f > 0 && wh < 1) {
      const a = -.5 + eIO(f) * 1.35, L = s.W * 1.2, w = 13 + 70 * eIn(f), x1 = e.x + cos(a) * L * (1 - f * .4), y1 = e.y + sin(a) * L * (1 - f * .4);
      c.save(); c.lineCap = 'round'; c.globalCompositeOperation = 'lighter';
      for (const [k, col] of [[3.2, 'rgba(255,30,10,.28)'], [1.7, 'rgba(255,60,30,.7)'], [.7, '#fff2e0']]) { c.fillStyle = col; const nx = -sin(a), ny = cos(a), h = 5 * k, H = w * k; c.beginPath(); c.moveTo(e.x + nx * h, e.y + ny * h); c.lineTo(x1 + nx * H, y1 + ny * H); c.lineTo(x1 - nx * H, y1 - ny * H); c.lineTo(e.x - nx * h, e.y - ny * h); c.fill(); }
      c.restore();
      for (let i = 0; i < 26; i++) { const k = R(i) * L * .8, q = (t * 9 + R(i + 9)) % 1; c.fillStyle = i % 2 ? '#ffb199' : '#ff4a2e'; c.globalAlpha = 1 - q; disc(c, e.x + cos(a) * k + (R(i + 3) - .5) * 120 * q, e.y + sin(a) * k + (R(i + 5) - .5) * 140 * q, 3.5); } c.globalAlpha = 1;
    }
    if (wh > 0) { glow(c, e.x, e.y, s.W * 1.1 * wh, '#ff5a3a', 1 - out); fill(c, s, '#fff', wh * (1 - eOut(out))); }
  },
  portal(c, t, s) {
    const m = mid(s), g = eOut(seg(t, .1, .34)), mv = eIO(seg(t, .34, .62)), cz = eIn(seg(t, .74, .94));
    const x = s.hand.x + (m.x - s.hand.x) * mv, y = s.hand.y + (m.y - 10 - s.hand.y) * mv, rx = (92 * g + 175 * mv) * (1 - cz), ry = (104 * g + 236 * mv) * (1 - cz);
    if (t < .66) me(c, s);
    if (rx < 2) return glow(c, m.x, m.y, 160 * (1 - seg(t, .94, 1)), '#ff9a2a');
    c.save(); c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.clip();
    const k = c.createLinearGradient(0, y - ry, 0, y + ry); k.addColorStop(0, '#12306b'); k.addColorStop(.55, '#ff8f6b'); k.addColorStop(1, '#ffd9a0'); c.fillStyle = k; c.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    c.fillStyle = '#fff6df'; disc(c, x + rx * .25, y + ry * .05, 30);
    for (const [dy, col, a] of [[.12, '#6b4a86', .34], [.34, '#43306a', .26], [.6, '#261c4a', .2]]) { c.fillStyle = col; c.beginPath(); c.moveTo(x - rx, y + ry); for (let i = 0; i <= 12; i++) c.lineTo(x - rx + rx * 2 * i / 12, y + ry * (dy + (i % 2 ? -a : a * .4) * (.5 + R(i + dy * 90)))); c.lineTo(x + rx, y + ry); c.fill(); }
    c.restore();
    c.save(); c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
    for (const [w, a] of [[22, .22], [10, .55], [4, 1]]) { c.lineWidth = w; c.globalAlpha = a; c.strokeStyle = w === 4 ? '#fff0b8' : '#ff8a1c'; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.stroke(); }
    for (let i = 0; i < 190; i++) { const q = (t * 7 + R(i)) % 1, a = R(i + 200) * TAU + t * 16, X = x + cos(a) * rx, Y = y + sin(a) * ry, l = 14 + 62 * R(i + 7), vx = cos(a) * .55 - sin(a), vy = sin(a) * .55 + cos(a) + q * .8; c.globalAlpha = (1 - q) * (1 - cz * .5); c.strokeStyle = i % 3 ? '#ffb347' : '#fff3c4'; c.lineWidth = 1 + 2.4 * R(i + 4); c.beginPath(); c.moveTo(X + vx * l * q, Y + vy * l * q); c.lineTo(X + vx * l * (q + .28), Y + vy * l * (q + .28)); c.stroke(); }
    c.restore();
  },
  fade(c, t, s) {
    const f = seg(t, .22, .95), h = 6, a = 1 - eIO(seg(t, .45, .95)), e = s.eyes;
    for (let y = 0; y < s.H; y += h) { const o = sin(y * .035 + t * 34) * 46 * f * f + sin(y * .11 - t * 50) * 14 * f; c.globalAlpha = a; c.drawImage(s.cut, 0, y, s.W, h, o, y, s.W, h); if (f > .1) { c.globalAlpha = a * .3; c.drawImage(s.cut, 0, y, s.W, h, -o * 1.8, y, s.W, h); } }
    c.globalAlpha = 1; c.save(); c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) { const q = (t * 2.2 + i / 7) % 1; c.globalAlpha = (1 - q) * .75 * bump(seg(t, .08, 1)); c.strokeStyle = i % 2 ? '#a8c4ff' : '#fff'; c.lineWidth = 9 * (1 - q) + 1; c.beginPath(); c.ellipse(e.x, e.y, 60 + q * 520, 50 + q * 400, 0, 0, TAU); c.stroke(); } c.restore();
  },
  slash(c, t, s) {
    const cut = seg(t, .28, .4), fall = seg(t, .46, .96), m = mid(s), A = -.5;
    if (cut < 1) me(c, s);
    else for (let i = 0; i < 4; i++) { const b = [-900, -85, 5, 95, 900], g = eIn(fall) * (1 + i * .12); c.save(); c.globalAlpha = 1 - seg(fall, .8, 1); c.translate(m.x, m.y); c.translate((i - 1.5) * 74 * eOut(fall), 720 * g); c.rotate((i - 1.5) * .34 * fall); c.rotate(A); c.beginPath(); c.rect(-900, b[i], 1800, b[i + 1] - b[i]); c.clip(); c.rotate(-A); c.drawImage(s.cut, -m.x, -m.y); c.restore(); }
    for (let i = 0; i < 3; i++) { const q = seg(cut, i * .2, i * .2 + .55), a = 1 - seg(t, .46, .66); if (q <= 0 || a <= 0) continue; c.save(); c.globalAlpha = a; c.translate(m.x, m.y); c.rotate(A); c.translate(0, -85 + i * 90); const x0 = 520, x1 = 520 - 1040 * eOut(q); for (const [w, col] of [[17, '#ffcf1a'], [8, '#fff']]) { c.fillStyle = col; c.beginPath(); c.moveTo(x0, 0); c.quadraticCurveTo((x0 + x1) / 2, -w, x1, 0); c.quadraticCurveTo((x0 + x1) / 2, w, x0, 0); c.fill(); } c.restore(); }
    fill(c, s, '#fff', .5 * bump(seg(t, .36, .46)));
  },
  strike(c, t, s) {
    const h = s.hand, on = seg(t, .24, .3), b = eOut(seg(t, .38, .5)), up = eIn(seg(t, .5, .84)), off = seg(t, .84, 1), m = mid(s), w = 250 * b * (1 - eIn(off));
    if (b > 0) { c.save(); ['#ff5148', '#ffb52e', '#fff36b', '#6be88a', '#4fb4ff', '#8a6bff'].forEach((col, i) => { c.globalAlpha = .62; c.fillStyle = col; c.fillRect(m.x - w + i * w / 3, 0, w / 3 + 1, s.H); }); c.globalCompositeOperation = 'lighter'; for (let i = 0; i < 40; i++) { const q = (R(i) - t * 3 * (.6 + R(i + 5)) + 9) % 1; c.globalAlpha = .7; c.fillStyle = '#fff'; c.fillRect(m.x - w + R(i + 80) * w * 2, q * s.H, 3, 60); } c.restore(); }
    if (up < 1) me(c, s, 1, 0, -up * 760, 1 - .3 * up, 1 + .5 * up);
    if (on > 0 && t < .6) { const k = floor(t * 60 / 3); bolt(c, h.x + (R(k) - .5) * 300, -10, h.x, h.y, k, 6, '#58a6ff'); bolt(c, h.x + (R(k + 7) - .5) * 700, -10, h.x, h.y, k + 40, 3, '#58a6ff'); glow(c, h.x, h.y, 190, '#7cc0ff'); fill(c, s, '#dcebff', .34 * R(k + 3)); }
    if (b > 0) glow(c, m.x, s.H, 330 * b * (1 - off), '#fff', .8);
  },
  rings(c, t, s) {
    const g = eOut(seg(t, .16, .4)), k = eIn(seg(t, .6, .9)), m = mid(s), sp = t * 15 + k * 12, q = 1 - k;
    const ring = front => { for (let i = 0; i < 10; i++) { const y = m.y + (-215 + i * 48) * q, r = (190 + 46 * sin(i * 1.9 + sp * .5)) * g * q, tl = .22 * sin(i * 2.3 + sp * .4); c.save(); c.translate(m.x + 14 * sin(sp + i), y); c.rotate(tl); c.globalAlpha = g; c.beginPath(); c.ellipse(0, 0, r, r * .24, 0, front ? 0 : PI, front ? PI : TAU); c.lineWidth = 15; c.strokeStyle = front ? '#e79a12' : '#9c5f05'; c.stroke(); c.lineWidth = 6; c.strokeStyle = front ? '#ffe27a' : '#c98812'; c.stroke(); const a = sp + i * 1.4; if ((sin(a) > 0) === front) glow(c, cos(a) * r, sin(a) * r * .24, 34, '#fff2b0'); c.restore(); } };
    if (t < .9) { ring(false); c.save(); c.translate(m.x, m.y); c.rotate(k * 2.4); c.scale(q, q); c.drawImage(s.cut, -m.x, -m.y); c.restore(); ring(true); }
    glow(c, m.x, m.y, 420 * bump(seg(t, .8, 1)), '#ffc83a');
  },
  yank(c, t, s) {
    const sh = eOut(seg(t, .28, .42)), sq = bump(seg(t, .46, .62)), up = eIn(seg(t, .6, .82)), h = s.hand, dy = -up * 900;
    if (up < 1) me(c, s, 1, sin(t * 130) * 3 * sq, dy, 1 + .1 * sq - .28 * up, 1 - .14 * sq + .55 * up);
    if (sh > 0 && t < .84) { const hy = h.y + dy * (1 + .4 * up) + 60 * sq, ty = h.y - (h.y + 20) * sh, wob = (1 - seg(t, .42, .5)) * 26; c.save(); c.lineCap = 'round'; for (const [w, col] of [[9, '#23304d'], [5, '#fff']]) { c.lineWidth = w; c.strokeStyle = col; c.beginPath(); c.moveTo(h.x, hy); for (let i = 1; i <= 14; i++) c.lineTo(h.x + 60 * i / 14 * sh + sin(i * 1.3 + t * 70) * wob * (1 - i / 14), hy + (ty - hy) * i / 14); c.stroke(); } c.restore(); }
    const p = seg(t, .6, .95); if (p > 0 && p < 1) { c.save(); c.strokeStyle = '#fff'; c.lineCap = 'round'; for (let i = 0; i < 22; i++) { c.globalAlpha = (1 - p) * .85; c.lineWidth = 2 + 5 * R(i); const x = s.body.x + R(i + 6) * s.body.w, y = s.H * (1 - p * 1.1) + R(i + 2) * 240; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 60 + 130 * R(i + 1)); c.stroke(); } c.restore(); }
  },
  blast(c, t, s) {
    const h = s.hand, ch = seg(t, .14, .42), fl = seg(t, .42, .52), up = eIn(seg(t, .52, .8)), m = mid(s);
    if (up < 1) me(c, s, 1, 0, -up * 860);
    if (up > 0) for (let i = 0; i < 80; i++) { const b = R(i) * .7, q = seg(seg(t, .52, 1), b * .6, b * .6 + .42); if (q <= 0 || q >= 1) continue; c.globalAlpha = (1 - q) * .85; c.fillStyle = q < .25 ? '#fff1b0' : q < .45 ? '#ff9f3a' : '#d9dde6'; disc(c, m.x + (R(i + 4) - .5) * (120 + 460 * q), s.H + 20 - b * 560 + q * 70, 14 + 62 * q * R(i + 8)); } c.globalAlpha = 1;
    if (ch > 0 && fl < 1) { c.save(); c.globalCompositeOperation = 'lighter'; for (let i = 0; i < 36; i++) { const q = (t * 5 + R(i)) % 1, a = R(i + 60) * TAU, r = 210 * (1 - q); c.globalAlpha = q * ch; c.strokeStyle = '#a5ecff'; c.lineWidth = 3; c.beginPath(); c.moveTo(h.x + cos(a) * r, h.y + sin(a) * r); c.lineTo(h.x + cos(a) * r * .82, h.y + sin(a) * r * .82); c.stroke(); } c.restore(); glow(c, h.x, h.y, 60 + 150 * ch, '#7fe3ff'); c.fillStyle = '#fff'; disc(c, h.x, h.y, 26 * ch + 3 * sin(t * 160)); }
    if (fl > 0) { const o = seg(t, .52, .74); c.save(); c.globalAlpha = 1 - o; c.lineWidth = 34 * (1 - o) + 1; c.strokeStyle = '#c9f5ff'; c.beginPath(); c.arc(h.x, h.y, 60 + 900 * eOut(seg(t, .42, .74)), 0, TAU); c.stroke(); c.restore(); fill(c, s, '#eafcff', bump(seg(t, .42, .66))); }
  },
  pyre(c, t, s) {
    const g = eOut(seg(t, .18, .5)), pl = eIO(seg(t, .3, .58)), out = eIn(seg(t, .7, .98)), m = mid(s);
    if (t < .68) { me(c, s); if (pl > 0) { const x = s.tmp(); x.drawImage(s.cut, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#8b98a5'; x.fillRect(0, 0, s.W, s.H); x.globalCompositeOperation = 'source-atop'; for (let i = 0; i < 9; i++) { x.fillStyle = i % 2 ? '#aab6c1' : '#717f8d'; x.fillRect(0, i * 62, s.W, 58); x.fillStyle = '#4a5662'; for (let j = 0; j < 14; j++) disc(x, 30 + j * 72, i * 62 + 12, 4); } x.globalCompositeOperation = 'destination-in'; x.fillStyle = '#000'; x.beginPath(); x.rect(0, s.H - s.H * pl, s.W, s.H); x.fill(); c.drawImage(x.canvas, 0, 0); c.save(); c.globalAlpha = 1 - seg(pl, .9, 1); glow(c, m.x, s.H - s.H * pl, 220, '#5cff5a'); c.restore(); } }
    c.save(); c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 230; i++) { const a = R(i) * TAU, q = (t * 4.5 * (.7 + .6 * R(i + 1)) + R(i + 2)) % 1, close = eIO(seg(t, .5, .7)), rx = 235 * (1 - close * .35) * g, X = m.x + cos(a) * rx, Y = s.H - 26 + sin(a) * 40 - q * (170 + 400 * close) * g, r = (46 * (1 - q) + 8) * g * (1 - out); c.globalAlpha = .2 * (1 - q); c.fillStyle = q < .2 ? '#a6e84a' : q < .6 ? '#22d63c' : '#067a38'; c.beginPath(); c.ellipse(X + sin(q * 9 + i) * 14, Y, r * .6, r * 1.3, 0, 0, TAU); c.fill(); }
    c.restore(); glow(c, m.x, s.H - 120, 460 * g * (1 - out), '#1fd650', .3);
  },
  ash(c, t, s) {
    const z = 6, m = s.body, st = seg(t, .3, .36);
    if (t < .3) { me(c, s); s._ash = 0; }
    else {
      if (!s._ash || s._ash.cut !== s.stamp) { const d = s.cut.getContext('2d').getImageData(0, 0, s.W, s.H).data, L = []; for (let y = 0; y < s.H; y += z) for (let x = 0; x < s.W; x += z) { const i = ((y + 3) * s.W + x + 3) * 4; if (d[i + 3] > 120) L.push([x, y, d[i], d[i + 1], d[i + 2], R(x * .37 + y * 1.7)]); } s._ash = { cut: s.stamp, L }; }
      const T = seg(t, .33, 1);
      for (const [x, y, r, g, b, n] of s._ash.L) { const w = .5 + .5 * sin(x * .031 + y * .043) * sin(y * .021 - x * .017), d = .5 * (1 - (x - m.x) / m.w) * .55 + .22 * w + .12 * n, q = (T - d) / .46; if (q <= 0) { c.fillStyle = `rgb(${r},${g},${b})`; c.fillRect(x, y, z + .5, z + .5); } else if (q < 1) { const k = 1 - q * .75, f = min(1, q * 3); c.globalAlpha = 1 - q; c.fillStyle = `rgb(${r + (70 - r) * f | 0},${g + (60 - g) * f | 0},${b + (62 - b) * f | 0})`; const e = q * q; c.fillRect(x + 430 * e * (.5 + n) + 26 * q * sin(n * 40 + q * 8), y - 210 * e * n + 70 * q * (n - .4) + 18 * sin(q * 7 + x * .02) * q, z * k * 1.25, z * k * 1.25); c.globalAlpha = 1; } }
    }
    const p = seg(t, .28, .46); if (p > 0 && p < 1) { c.save(); c.globalAlpha = 1 - p; c.strokeStyle = '#fff'; c.lineWidth = 12 * (1 - p); c.beginPath(); c.arc(s.hand.x, s.hand.y, 700 * eOut(p), 0, TAU); c.stroke(); c.restore(); fill(c, s, '#f2dcff', .5 * bump(st)); }
  },
  crush(c, t, s) {
    const a = seg(t, .14, .55), k = eIn(seg(t, .64, .9)), m = mid(s), q = 1 - k, jit = seg(t, .55, .66) * (1 - k) * 5;
    me(c, s, 1 - seg(t, .48, .58));
    if (t < .9) { c.save(); c.translate(m.x + sin(t * 300) * jit, m.y + cos(t * 270) * jit); c.scale(q, q); c.rotate(k * 1.2);
      for (let i = 0; i < 74; i++) { const col = i % 8, row = floor(i / 8), hx = (col - 3.5) * 46 + (row % 2 ? 20 : 0), hy = -250 + row * 60, u = eIO(seg(a, R(i) * .45, R(i) * .45 + .55)), an = R(i + 30) * TAU, r0 = 720, x = hx * u + cos(an + t * 2) * r0 * (1 - u), y = hy * u + sin(an + t * 2) * r0 * (1 - u); if (a <= 0 || hypot(hx / 210, hy / 300) > 1.12) continue; c.save(); c.translate(x, y); c.rotate((1 - u) * 9 * (R(i + 3) - .5) + (R(i + 9) - .5) * .5); c.fillStyle = ['#7f8894', '#a4adb8', '#5d6672', '#c2c9d1'][i % 4]; c.beginPath(); c.moveTo(-40, -28); c.lineTo(34, -40); c.lineTo(44, 24); c.lineTo(-8, 44); c.lineTo(-44, 18); c.fill(); c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.moveTo(-40, -28); c.lineTo(34, -40); c.lineTo(-20, -4); c.fill(); c.restore(); } c.restore(); }
    c.save(); c.strokeStyle = '#e0218a'; for (let i = 0; i < 6; i++) { const z = (t * 2 + i / 6) % 1; c.globalAlpha = bump(z) * .8 * seg(t, .1, .2) * (1 - seg(t, .6, .75)); c.lineWidth = 4; for (const h of [s.hand, s.hand2]) { c.beginPath(); c.arc(h.x, h.y, 20 + z * 120, 0, TAU); c.stroke(); } } c.restore();
    glow(c, m.x, m.y, 360 * bump(seg(t, .84, 1)), '#ff6ab8');
  },
  copies(c, t, s) {
    const sp = eOut(seg(t, .28, .5)), d = [-300, 300, 0];
    if (sp <= 0) return me(c, s);
    d.forEach((x, i) => { const g = seg(t, .56 + i * .1, .72 + i * .1); if (g >= 1) return; const src = tint(s, i === 2 ? '#7df03a' : '#2fbf5a', i === 2 ? .12 * sp + .7 * g : .3 + .55 * g).canvas; for (let y = 0; y < s.H; y += 9) { const n = R(y * .7 + i * 13); if (n < g) continue; c.globalAlpha = (1 - g * .6); c.drawImage(src, 0, y, s.W, 9, x * sp + (n - .5) * 260 * g * g, y, s.W, 9); } });
    c.globalAlpha = 1; c.save(); c.globalCompositeOperation = 'lighter'; c.fillStyle = '#baff7a'; for (let i = 0; i < 90; i++) { const q = (t * 3 + R(i)) % 1, x = d[i % 3] * sp + s.body.x + R(i + 40) * s.body.w; c.globalAlpha = bump(q) * bump(seg(t, .28, 1)); disc(c, x, s.H * R(i + 9) - q * 80, 2 + 4 * R(i + 2)); } c.restore();
  },
  tide(c, t, s) {
    const r = eIO(seg(t, .18, .62)), dr = eIn(seg(t, .68, .96)), b = s.body, top = s.H - (s.H - b.y + 40) * r;
    const x = s.tmp(); x.drawImage(s.cut, 0, 0); x.globalCompositeOperation = 'source-atop'; x.fillStyle = '#0b0611'; x.beginPath(); x.moveTo(0, s.H); for (let i = 0; i <= 60; i++) { const X = i * s.W / 60; x.lineTo(X, top + 34 * sin(i * 1.1 + t * 14) + 40 * sin(i * .47 - t * 9) - 40 * R(i) * r); } x.lineTo(s.W, s.H); x.fill();
    for (let i = 0; i < 16; i++) { x.fillStyle = 'rgba(190,150,255,.32)'; const X = b.x + R(i) * b.w, Y = top + 40 + R(i + 7) * (s.H - top); x.beginPath(); x.ellipse(X, Y, 5 + 9 * R(i + 1), 18 + 34 * R(i + 2), .3, 0, TAU); x.fill(); }
    if (dr < 1) { const cx = b.x + b.w / 2; c.save(); c.translate(cx, s.H); c.scale(1 + .9 * dr, 1 - dr); c.drawImage(x.canvas, -cx, -s.H); c.restore(); }
    c.fillStyle = '#0b0611'; const pud = r * (1 - eIn(seg(t, .86, 1))); c.beginPath(); c.ellipse(b.x + b.w / 2, s.H + 6, (b.w * .7 + 260 * dr) * pud, 46 * pud, 0, 0, TAU); c.fill();
    c.save(); c.lineCap = 'round'; c.strokeStyle = '#0b0611'; for (let i = 0; i < 12; i++) { const q = bump(seg(t, .16 + R(i) * .12, .74)), a = i % 2 ? 1 : -1, X = b.x + b.w / 2 + a * (b.w * .42 + 30 * R(i + 2)), L = 230 * q * (.5 + R(i + 4)); if (q <= 0) continue; let px = X, py = s.H; for (let k = 1; k <= 12; k++) { const u = k / 12, nx = X + a * (90 * sin(u * 3 + i) - 60 * u) + 26 * sin(u * 7 + t * 22 + i), ny = s.H - L * u * 1.7; c.lineWidth = 26 * (1 - u) + 3; c.beginPath(); c.moveTo(px, py); c.lineTo(nx, ny); c.stroke(); px = nx; py = ny; } } c.restore();
  },
  smoke(c, t, s) {
    const m = mid(s), th = seg(t, .24, .46), b = seg(t, .46, 1);
    if (t < .63) me(c, s);
    if (th > 0 && th < 1) { const x = s.hand.x + (m.x - s.hand.x) * th, y = s.hand.y + (s.H - 60 - s.hand.y) * th - 190 * bump(th); c.save(); c.translate(x, y); c.rotate(th * 14); glow(c, 0, 0, 90, '#ff9a1f'); c.fillStyle = '#ff8a14'; disc(c, 0, 0, 24); c.fillStyle = '#ffe27a'; c.fillRect(-12, -5, 24, 10); c.restore(); }
    if (b > 0) { glow(c, m.x, s.H - 80, 640 * bump(seg(t, .45, .6)), '#c8ff5a'); for (let i = 0; i < 110; i++) { const d = R(i) * .16, q = seg(b, d, d + .84), a = R(i + 20) * TAU, r = eOut(min(1, q * 1.5)); if (q <= 0 || q >= 1) continue; c.globalAlpha = .82 * (1 - eIn(q)); c.fillStyle = ['#3f8f2a', '#6fce35', '#a7ee5a', '#2a6424', '#57b32f'][i % 5]; disc(c, m.x + cos(a) * r * 300 * R(i + 3), m.y + 90 + sin(a) * r * 290 * R(i + 5) - 150 * q * R(i + 2), 34 + 104 * r * (.4 + .6 * R(i + 6))); } c.globalAlpha = 1; }
  },
  cards(c, t, s) {
    const m = mid(s), g = seg(t, .16, .5), fall = seg(t, .66, 1), N = 330;
    const lay = front => { for (let i = 0; i < N; i++) { const on = seg(g, R(i) * .7, R(i) * .7 + .3); if (on <= 0) continue; const a = R(i + 5) * TAU + t * 24 * (.7 + .5 * R(i + 1)); if ((sin(a) > 0) !== front) continue; const r = (20 + 240 * R(i + 9)) * (.4 + .6 * on) + 160 * fall * R(i + 3), y0 = m.y - 260 + 520 * R(i + 2), x = m.x + cos(a) * r, y = y0 + sin(a) * 30 + 900 * eIn(seg(fall, R(i + 6) * .3, .7 + R(i + 6) * .3)) + (1 - on) * 300; c.save(); c.translate(x, y); c.rotate(a * 1.3 + i); c.scale(.35 + .65 * abs(cos(a * 2 + i)), 1); c.fillStyle = i % 3 ? '#fff' : '#5b1f8c'; c.fillRect(-27, -38, 54, 76); c.fillStyle = i % 3 ? (i % 2 ? '#e0218a' : '#160a22') : '#7df03a'; c.beginPath(); c.moveTo(0, -17); c.lineTo(12, 0); c.lineTo(0, 17); c.lineTo(-12, 0); c.fill(); c.restore(); } };
    lay(false); if (t < .64) me(c, s); lay(true);
  },
  blur(c, t, s) {
    const v = seg(t, .12, .5), go = eIn(seg(t, .54, .72)), aft = seg(t, .7, 1), k = floor(t * 90);
    if (go < 1) { for (let i = 6; i > 0; i--) { const red = tint(s, '#ff1f2e', .75).canvas; c.globalAlpha = .16 * v; c.drawImage(red, sin(t * 260 + i) * i * 11 * v - go * i * 60, 0); } c.globalAlpha = 1; me(c, s, 1 - .35 * v, sin(t * 420) * 9 * v + go * 1150, 0, 1 + go * 1.6, 1 - .1 * go); }
    if (v > 0 && go < 1) { const b = s.body; for (let i = 0; i < 4; i++) bolt(c, b.x + R(k + i) * b.w + go * 900, b.y + R(k + i + 9) * b.h, b.x + R(k + i + 4) * b.w + go * 900, b.y + R(k + i + 14) * b.h, k + i * 20, 2.5 * v, '#ff2436', 30); }
    if (go > 0 && aft < 1) { c.save(); c.globalCompositeOperation = 'lighter'; for (let i = 0; i < 46; i++) { const y = s.body.y + R(i) * (s.H - s.body.y), x0 = s.body.x + aft * 900 * R(i + 3); c.globalAlpha = (1 - aft) * .8; c.fillStyle = i % 3 ? '#ff3040' : '#ffd23a'; c.fillRect(x0, y, (s.W - x0) * go, 2 + 9 * R(i + 5) * (1 - aft)); } c.restore(); }
    fill(c, s, '#ff2436', .3 * bump(seg(t, .6, .8)));
  }
};
}
