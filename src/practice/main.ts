import '../ui/panel.css';
import './practice.css';

import { EFFECTS, type EffectState } from '../effects/effects';
import { POWERS, powerSvg, type Power, type PowerId, type Side } from '../effects/powers';
import { loadBundledFonts } from '../ui/fonts';
import { createPanel, LOGO_SVG } from '../ui/panel';
import { drawPerson, drawRoom } from './demo-person';

void loadBundledFonts().catch(() => {
  // @font-face in panel.css covers document context if FontFace fetch is unavailable
});

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

const W = 960;
const H = 540;

const mk = (): CanvasRenderingContext2D => {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D context unavailable');
  return ctx;
};

const cv = $<HTMLCanvasElement>('cv');
const c = cv.getContext('2d');
if (!c) throw new Error('Canvas 2D context unavailable');

const room = mk();
const cut = mk();
const scratch = mk();
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

drawRoom(room, W, H);

type PracticeState = 'here' | 'firing' | 'gone' | 'capture';

let run = 0;
let state: PracticeState = 'here';
let leaveAfter = false;
let stamp = 0;

const s: EffectState = {
  W,
  H,
  cut: cut.canvas,
  hand: { x: 588, y: 570 },
  hand2: { x: 372, y: 570 },
  eyes: { x: 480, y: 214 },
  body: { x: 330, y: 116, w: 300, h: 424 },
  stamp: 0,
  tmp(): CanvasRenderingContext2D {
    scratch.setTransform(1, 0, 0, 1, 0, 0);
    scratch.globalAlpha = 1;
    scratch.globalCompositeOperation = 'source-over';
    scratch.clearRect(0, 0, W, H);
    return scratch;
  }
};

const reset = (): void => {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.drawImage(room.canvas, 0, 0);
};

const pose = (id: PowerId | null, t: number, b: number): void => {
  cut.clearRect(0, 0, W, H);
  Object.assign(s, drawPerson(cut, id, t, b));
};

const still = (dx = 0): void => {
  reset();
  pose(null, 0, 0);
  c.drawImage(cut.canvas, dx, 0);
};

const say = (text: string): void => {
  const el = $('say');
  el.hidden = !text;
  el.textContent = text || '';
};

const shock = (v: boolean): void => {
  $('mates').classList.toggle('shock', v);
};

const eio = (x: number): number =>
  x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;

/* t freezes the pose after the charge so the effect works on a stable cutout */
const HOLD_LONGER: readonly PowerId[] = ['portal', 'crush', 'blur', 'slash'];

const frame = (p: Power, t: number): void => {
  const k = Math.min(1, t / 0.14);
  const hold = HOLD_LONGER.includes(p.id) ? Math.min(t, 0.5) : Math.min(t, 0.33);
  reset();
  pose(p.id, hold, 1 - (1 - k) ** 3);
  EFFECTS[p.id](c, t, s);
  c.globalAlpha = 1;
};

const anim = (ms: number, step: (t: number) => void, done: () => void): void => {
  const me = ++run;
  const t0 = performance.now();
  const go = (n: number): void => {
    if (me !== run) return;
    const t = Math.min(1, (n - t0) / ms);
    step(Math.max(0, t));
    if (t < 1) {
      requestAnimationFrame(go);
    } else {
      done();
    }
  };
  requestAnimationFrame(go);
};

const fire = (p: Power): void => {
  if (state === 'capture') return;
  state = 'firing';
  s.stamp = ++stamp;
  panel.mode('firing');
  shock(false);
  say(p.gesture);

  const end = (): void => {
    state = 'gone';
    reset();
    panel.mode('gone');
    say('');
    shock(true);
    if (leaveAfter) {
      setTimeout(() => {
        if (state === 'gone') $('left').hidden = false;
      }, 900);
    }
  };

  if (calm) {
    end();
    return;
  }

  anim(
    p.ms,
    (t) => {
      frame(p, t);
      panel.progress(t);
      if (t > 0.34) say('');
      if (t > 0.62) shock(true);
    },
    end
  );
};

const back = (): void => {
  if (state !== 'gone') return;
  $('left').hidden = true;
  state = 'here';
  shock(false);
  panel.mode('ready');
  if (calm) {
    still();
    return;
  }
  anim(
    420,
    (t) => {
      const e = 1 - (1 - t) ** 3;
      reset();
      pose(null, 0, 0);
      c.globalAlpha = e;
      c.drawImage(cut.canvas, 0, (1 - e) * 90);
      c.globalAlpha = 1;
    },
    () => still()
  );
};

const capture = (): void => {
  if (state === 'firing' || state === 'capture') return;
  state = 'capture';
  run++;
  shock(false);
  panel.mode('capture');
  say('Step out of frame so we can save the empty room');

  let n = 3;
  const cnt = $('count');
  cnt.hidden = false;
  cnt.textContent = String(n);
  still();
  anim(
    1400,
    (t) => still(eio(t) * 900),
    () => reset()
  );

  const iv = setInterval(() => {
    if (--n) {
      cnt.textContent = String(n);
      return;
    }
    clearInterval(iv);
    cnt.hidden = true;
    say('Room saved');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    setTimeout(reset, 140);
    setTimeout(() => {
      anim(
        900,
        (t) => still((1 - eio(t)) * 900),
        () => {
          still();
          state = 'here';
          panel.mode('ready');
          say('');
        }
      );
    }, 900);
  }, 800);
};

const shut = (v: boolean): void => {
  $('call').classList.toggle('shut', v);
  $('fab').hidden = !v;
  if (v) $('fab').focus({ preventScroll: true });
};

const panel = createPanel($('panel'), {
  fire,
  back,
  capture,
  leave: (v) => {
    leaveAfter = v;
  },
  close: () => shut(true)
});

const fab = $('fab');
fab.innerHTML = LOGO_SVG;
fab.onclick = () => shut(false);
$('rejoin').onclick = back;

const mate = (
  n: string,
  bg: string,
  skin: string,
  hair: readonly [string, string],
  top: string,
  extra: string
): string =>
  `<div class="mate" style="background:${bg}"><svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${n}"><g class="f"><path d="M92 170c0-44 26-62 68-62s68 18 68 62Z" fill="${top}"/>${extra}<rect x="147" y="88" width="26" height="30" fill="${skin}"/><ellipse cx="160" cy="70" rx="31" ry="37" fill="${skin}"/><path d="${hair[0]}" fill="${hair[1]}"/><g class="ok"><path d="M144 70h9M167 70h9" stroke="#1d1520" stroke-width="4" stroke-linecap="round"/><path d="M150 88h20" stroke="#5a2418" stroke-width="4" stroke-linecap="round"/></g><g class="oh"><circle cx="148" cy="69" r="7" fill="#fff"/><circle cx="172" cy="69" r="7" fill="#fff"/><circle cx="148" cy="69" r="3" fill="#1d1520"/><circle cx="172" cy="69" r="3" fill="#1d1520"/><ellipse cx="160" cy="92" rx="7" ry="9" fill="#5a2418"/></g></g></svg><span class="tag">${n}</span></div>`;

$('mates').innerHTML =
  mate(
    'Meera',
    '#7fb6cf',
    '#a86b48',
    ['M126 74c-6-52 74-54 68 0 0-20-14-30-32-28-18 0-34 6-36 28Z', '#2a1a22'],
    '#e0218a',
    '<path d="M124 60c-10 40-8 60-2 74h76c6-14 8-34-2-74Z" fill="#2a1a22"/>'
  ) +
  mate(
    'Kabir',
    '#c9b27c',
    '#8d5638',
    ['M127 62c0-40 66-42 66 0-10-14-56-14-66 0Z', '#1d1520'],
    '#2447ff',
    ''
  ) +
  mate(
    'Prof. Rao',
    '#9fae8c',
    '#b57d58',
    [
      'M128 66c-4-14 0-26 8-30-4 12-4 20-8 30ZM192 66c4-14 0-26-8-30 4 12 4 20 8 30Z',
      '#d8d8d8'
    ],
    '#4a3a52',
    ''
  );

const lists: readonly [string, Side][] = [
  ['hl', 'heroes'],
  ['vl', 'villains']
];
for (const [id, k] of lists) {
  $(id).innerHTML = POWERS[k]
    .map((p) => `<li>${powerSvg(p.id)}<div><b>${p.name}</b>${p.gesture}</div></li>`)
    .join('');
}

still();
if (!calm && !location.hash) {
  setTimeout(() => {
    if (state === 'here') fire(panel.current());
  }, 900);
}
