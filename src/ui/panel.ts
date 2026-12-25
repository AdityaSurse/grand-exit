/* Grand Exit panel: createPanel(el, handlers) -> { mode, progress, current, flip, pick }
   handlers: fire(power), back(), capture(), close(), select(id, side), leave(bool) */

import { POWERS, powerSvg, type Power, type PowerId, type Side } from '../effects/powers';

export type PanelMode = 'ready' | 'firing' | 'gone' | 'capture';

export interface PanelHandlers {
  fire?(power: Power): void;
  back?(): void;
  capture?(): void;
  close?(): void;
  select?(id: PowerId, side: Side): void;
  leave?(on: boolean): void;
  /** When false, clicking a tile selects/arms it instead of firing immediately. Default true. */
  tileFires?: boolean;
  /** When false, caller manages keyboard shortcuts externally. Default true. */
  shortcuts?: boolean;
}

export interface PanelController {
  mode(m: PanelMode): void;
  progress(p: number): void;
  current(): Power;
  side(): Side;
  setLeave(on: boolean): void;
  flip(to: Side, i?: number): void;
  pick(i: number): void;
  destroy(): void;
}

const star = (n: number, r1: number, r2: number): string =>
  [...Array(n * 2)]
    .map((_, i) => {
      const a = (i * Math.PI) / n - Math.PI / 2;
      const r = (i % 2 ? r2 : r1) * (i % 4 === 0 ? 1 : 0.94);
      return `${(64 + r * Math.cos(a)).toFixed(1)},${(64 + r * Math.sin(a)).toFixed(1)}`;
    })
    .join(' ');

/* Logo: a door kicked open in a burst */
export const LOGO_SVG = `<svg viewBox="0 0 128 128" aria-hidden="true"><polygon points="${star(12, 63, 46)}" fill="#14110f"/><polygon points="${star(12, 55, 41)}" fill="#ffd400"/><path d="M42 28h44v72H42z" fill="#14110f"/><path d="M49 35h30v58H49z" fill="#fff"/><path d="M79 35 58 45v58l21-10z" fill="#f0302b"/><circle cx="64" cy="73" r="3.6" fill="#14110f"/></svg>`;

const MODE_LABELS: Readonly<Record<PanelMode, string>> = {
  ready: 'Vanish',
  firing: 'Vanishing',
  gone: 'Come back',
  capture: 'Step out of frame'
};

export function createPanel(el: HTMLElement, on: PanelHandlers = {}): PanelController {
  let side: Side = 'heroes';
  const sel: Record<Side, number> = { heroes: 1, villains: 1 };
  let mode: PanelMode = 'ready';

  el.className = 'ge heroes';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Grand Exit');
  el.innerHTML = `<div class="ge-top">${LOGO_SVG}<b>Grand Exit</b><button data-x="close" aria-label="Close panel"><svg viewBox="0 0 20 20"><path d="M3 3l14 14M17 3 3 17" stroke="currentColor" stroke-width="4"/></svg></button></div>
  <div class="ge-sides"><button data-side="heroes"><span>Heroes</span></button><button data-side="villains"><span>Villains</span></button></div>
  <div class="ge-grid"></div><div class="ge-info" aria-live="polite"><h3></h3><p></p><p></p></div>
  <button class="ge-go" data-x="go"><i></i><span></span></button>
  <div class="ge-row"><button data-x="dice">Surprise me</button><button data-x="capture">Retake room</button></div>
  <label class="ge-opt">Leave the call after I vanish<input type="checkbox" id="ge-leave"></label><div class="ge-wipe"></div>`;

  const $ = <T extends HTMLElement = HTMLElement>(q: string): T => {
    const node = el.querySelector<T>(q);
    if (!node) throw new Error(`Missing panel element: ${q}`);
    return node;
  };

  const cur = (): Power => POWERS[side][sel[side]];

  const info = (): void => {
    const p = cur();
    const h = el.querySelectorAll('.ge-info h3,.ge-info p');
    h[0].textContent = p.name;
    h[1].textContent = p.gesture;
    h[2].textContent = p.exit;
    $('.ge-go span').textContent = MODE_LABELS[mode];
    const goBtn = $<HTMLButtonElement>('.ge-go');
    goBtn.disabled = mode === 'firing' || mode === 'capture';
    if (mode !== 'firing') goBtn.style.setProperty('--p', '0');
  };

  const draw = (): void => {
    el.classList.toggle('villains', side === 'villains');
    el.classList.toggle('heroes', side === 'heroes');
    el.querySelectorAll<HTMLButtonElement>('[data-side]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.side === side))
    );
    $('.ge-grid').innerHTML = POWERS[side]
      .map(
        (p, i) =>
          `<button class="ge-tile" data-i="${i}" aria-label="${p.name}" title="${p.name}" aria-pressed="${i === sel[side]}"><span>${powerSvg(p.id)}</span><kbd>${i + 1}</kbd></button>`
      )
      .join('');
    info();
  };

  const pick = (i: number): void => {
    sel[side] = i;
    el.querySelectorAll<HTMLButtonElement>('.ge-tile').forEach((b, j) =>
      b.setAttribute('aria-pressed', String(j === i))
    );
    info();
    on.select?.(cur().id, side);
  };

  const flip = (to: Side, i?: number): void => {
    if (to === side) {
      if (i != null) pick(i);
      return;
    }
    const w = $('.ge-wipe');
    w.style.background = to === 'villains' ? '#7df03a' : '#f0302b';
    w.classList.remove('run');
    void w.offsetWidth;
    w.classList.add('run');
    setTimeout(
      () => {
        side = to;
        if (i != null) sel[side] = i;
        draw();
        on.select?.(cur().id, side);
      },
      matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 230
    );
  };

  el.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const b = target?.closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.side === 'heroes' || b.dataset.side === 'villains') {
      flip(b.dataset.side);
      return;
    }
    if (b.dataset.i !== undefined) {
      if (mode === 'firing' || mode === 'capture') return;
      pick(+b.dataset.i);
      if (on.tileFires !== false) on.fire?.(cur());
      return;
    }
    const x = b.dataset.x;
    if (x === 'go') {
      if (mode === 'gone') on.back?.();
      else on.fire?.(cur());
    }
    if (x === 'capture') on.capture?.();
    if (x === 'close') on.close?.();
    if (x === 'dice' && mode !== 'firing' && mode !== 'capture') {
      const n = Math.floor(Math.random() * 16);
      const s: Side = n < 8 ? 'heroes' : 'villains';
      const same = s === side;
      flip(s, n % 8);
      setTimeout(() => on.fire?.(cur()), same ? 60 : 420);
    }
  });

  $<HTMLInputElement>('#ge-leave').addEventListener('change', (e) => {
    on.leave?.((e.currentTarget as HTMLInputElement).checked);
  });

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!e.altKey || !e.shiftKey) return;
    const n = /^Digit(\d)$/.exec(e.code)?.[1];
    if (n === '0') {
      on.back?.();
    } else if (n && +n < 9) {
      if (mode !== 'firing' && mode !== 'capture') {
        pick(+n - 1);
        on.fire?.(cur());
      }
    } else if (e.code === 'KeyV') {
      flip(side === 'heroes' ? 'villains' : 'heroes');
    } else if (e.code === 'KeyB') {
      on.capture?.();
    } else {
      return;
    }
    e.preventDefault();
  };

  if (on.shortcuts !== false) {
    addEventListener('keydown', onKeyDown);
  }

  draw();

  return {
    mode(m: PanelMode): void {
      mode = m;
      info();
    },
    progress(p: number): void {
      $('.ge-go').style.setProperty('--p', String(p));
    },
    current: cur,
    side: () => side,
    setLeave(on: boolean): void {
      $<HTMLInputElement>('#ge-leave').checked = on;
    },
    flip,
    pick,
    destroy(): void {
      if (on.shortcuts !== false) {
        removeEventListener('keydown', onKeyDown);
      }
    }
  };
}
