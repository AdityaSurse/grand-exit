/* Grand Exit: power data and icons. Icons are 48x48 and use currentColor. */

export type HeroPowerId =
  | 'optic'
  | 'portal'
  | 'fade'
  | 'slash'
  | 'strike'
  | 'rings'
  | 'yank'
  | 'blast';

export type VillainPowerId =
  | 'pyre'
  | 'ash'
  | 'crush'
  | 'copies'
  | 'tide'
  | 'smoke'
  | 'cards'
  | 'blur';

export type PowerId = HeroPowerId | VillainPowerId;
export type Side = 'heroes' | 'villains';

export interface Power {
  readonly id: PowerId;
  readonly name: string;
  readonly gesture: string;
  readonly exit: string;
  readonly ms: number;
}

const S = (d: string, w = 5, x = ''): string =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${x}/>`;
const P = (d: string, x = ''): string => `<path d="${d}" fill="currentColor" ${x}/>`;
const C = (x: number, y: number, r: number): string =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;

const rays = [...Array(8)]
  .map((_, i) => {
    const a = (i * Math.PI) / 4;
    const k = Math.cos(a);
    const s = Math.sin(a);
    return `M${(24 + 15 * k).toFixed(1)} ${(24 + 15 * s).toFixed(1)}L${(24 + 21 * k).toFixed(1)} ${(24 + 21 * s).toFixed(1)}`;
  })
  .join('');

export const ICONS: Readonly<Record<PowerId, string>> = {
  optic:
    S('M4 24C10 14 17 10 24 10s14 4 20 14c-6 10-13 14-20 14S10 34 4 24Z', 5) +
    P('M20 20h28v8H20z') +
    C(21, 24, 7),
  portal:
    `<circle cx="24" cy="24" r="18" fill="none" stroke="currentColor" stroke-width="6" stroke-dasharray="10 4.14"/>` +
    S('M24 14c7 0 10 5 10 10s-4 9-10 9-8-4-8-8 4-6 7-4', 4),
  fade: C(24, 33, 9) + S('M11 26a14 14 0 0 1 26 0M4 19a22 22 0 0 1 40 0'),
  slash: P('M16 3 3 45h4L21 5ZM29 3 16 45h4L34 5ZM42 3 29 45h4L47 5Z'),
  strike: P('M29 2 8 27h13l-5 19 24-28H26Z'),
  rings: [
    'M6 12a18 6.5 0 1 0 36 0a18 6.5 0 1 0-36 0',
    'M6 24a18 6.5 0 1 0 36 0a18 6.5 0 1 0-36 0',
    'M6 36a18 6.5 0 1 0 36 0a18 6.5 0 1 0-36 0'
  ]
    .map((d) => S(d, 4))
    .join(''),
  yank: P('M24 2 37 18H11Z') + S('M24 16v20', 5) + C(24, 39, 7),
  blast: C(24, 24, 9) + S(rays),
  pyre: P(
    'M26 2c1 9 14 14 14 27a16 16 0 0 1-32 0c0-7 4-11 7-15 1 4 3 6 5 6 3-5 2-11 6-18Z'
  ),
  ash: P(
    'M24 5a19 19 0 0 0 0 38ZM28 8h6v6h-6zM28 18h7v7h-7zM28 30h6v6h-6zM38 13h5v5h-5zM39 26h5v5h-5zM36 38h4v4h-4z'
  ),
  crush: P(
    'M24 14 34 24 24 34 14 24ZM2 2l15 6-9 9ZM46 2l-6 15-9-9ZM46 46l-15-6 9-9ZM2 46l6-15 9 9Z'
  ),
  copies:
    C(24, 15, 8) +
    P('M10 44c0-11 6-17 14-17s14 6 14 17Z') +
    S('M8 12a6 6 0 0 0 0 11M3 41c0-6 1-9 4-11M40 12a6 6 0 0 1 0 11M45 41c0-6-1-9-4-11', 4),
  tide: P(
    'M2 3h44v16c0 5-6 5-6 0 0-3-5-3-5 0v20c0 6-8 6-8 0V24c0-4-5-4-5 0v5c0 5-7 5-7 0v-9c0-3-5-3-5 0v7c0 5-8 5-8 0Z'
  ),
  smoke:
    C(15, 27, 11) +
    C(28, 18, 13) +
    C(37, 30, 9) +
    C(25, 34, 10) +
    C(8, 41, 4) +
    C(42, 43, 3),
  cards:
    P('M4 13 21 7l3 9-9 25-3 1Z') +
    P('M24 6 44 13 32 45 12 38Zm4 11-6 9 6 9 6-9Z', 'fill-rule="evenodd"'),
  blur: S('M27 7 43 24 27 41', 7) + S('M5 13h14M3 24h24M9 35h10')
};

const p = (id: PowerId, name: string, gesture: string, exit: string, ms: number): Power => ({
  id,
  name,
  gesture,
  exit,
  ms
});

export const POWERS: Readonly<Record<Side, readonly Power[]>> = {
  heroes: [
    p('optic', 'Optic burn', 'Two fingers on your temple', 'Your stare burns the frame white', 3400),
    p('portal', 'Spark portal', 'Draw circles with one hand', 'A ring of sparks swallows you', 4000),
    p('fade', 'Mind fade', 'Both hands on your temples', 'You ripple away like a thought', 3400),
    p('slash', 'Triple slash', 'Swipe a fist across the frame', 'The picture is cut and you fall apart', 3200),
    p('strike', 'Sky strike', 'One arm straight up', 'A beam lifts you out of the call', 3600),
    p('rings', 'Ring orbit', 'Both fists together', 'Golden rings spin in and take you', 3800),
    p('yank', 'Line yank', 'Palm up, little finger out', 'A line goes tight and pulls you up', 3000),
    p('blast', 'Palm blast', 'Push your palm at the camera', 'One flash and you launch', 3200)
  ],
  villains: [
    p('pyre', 'Green pyre', 'Hold up an open palm', 'Green fire closes over you', 3800),
    p('ash', 'Ash snap', 'Snap your fingers', 'You crumble and blow away', 4200),
    p('crush', 'Metal crush', 'Raise both hands slowly', 'Shards seal you in and shrink', 3800),
    p('copies', 'False copies', 'Hand on chest, flick outward', 'Three of you, then none', 3600),
    p('tide', 'Black tide', 'Cross your arms', 'Living ink climbs up and drains off', 3800),
    p('smoke', 'Smoke toss', 'Toss something underarm', 'Smoke bursts, the chair is empty', 3600),
    p('cards', 'Card storm', 'Draw a smile with two fingers', 'A whirl of cards hides you', 4000),
    p('blur', 'Red blur', 'Shake both hands fast', 'You leave faster than the video', 3000)
  ]
};

export function powerSvg(id: PowerId, cls = ''): string {
  return `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true">${ICONS[id]}</svg>`;
}
