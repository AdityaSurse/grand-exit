/* In-Meet Grand Exit panel & draggable edge-snapping floating button.
 * Mounted inside a Shadow DOM from the isolated content-script world so it never leaks into
 * outgoing video or collides with Google Meet's styles.
 */

import { loadBundledFonts } from './fonts';
import { createPanel, LOGO_SVG, type PanelMode } from './panel';
import panelCss from './panel.css?inline';

const ROOT_ID = 'grand-exit-shadow-root';
const FAB_STORAGE_KEY = 'ge.fabPos';

interface FabPosition {
  side: 'left' | 'right';
  /** Vertical ratio [0..1] inside the safe vertical corridor clear of Meet's top/bottom bars. */
  yRatio: number;
}

const DEFAULT_FAB_POS: FabPosition = { side: 'right', yRatio: 0.25 };

// Strip @font-face rules inside Shadow DOM because browsers ignore them there;
// bundled fonts are registered directly on document.fonts via the FontFace API.
const SHADOW_PANEL_CSS = panelCss.replace(/@font-face\{[^}]*\}/g, '');

const HOST_LAYOUT_CSS = `
:host{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font:500 15px/1.35 "Familjen Grotesk",system-ui,sans-serif}
.ge-dock{position:fixed;top:76px;right:16px;width:min(348px,calc(100vw - 24px));max-height:calc(100vh - 172px);overflow-y:auto;pointer-events:auto;filter:drop-shadow(0 12px 32px rgba(0,0,0,.45))}
.ge-dock[data-side=left]{right:auto;left:16px}
.ge-dock[hidden]{display:none}
.ge-fab-wrap{position:fixed;pointer-events:auto;touch-action:none}
.ge-fab-wrap[hidden]{display:none}
.ge-fab-wrap.dragging{cursor:grabbing}
.ge-fab-wrap .ge-fab{display:block}
.ge-say{position:fixed;left:50%;top:78px;transform:translateX(-50%) skewX(-10deg);background:#14110f;color:#ffd400;font:700 15px/1.3 "Familjen Grotesk",system-ui,sans-serif;padding:9px 18px;max-width:min(90vw,560px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
.ge-say[hidden]{display:none}
.ge-count{position:fixed;inset:0;display:grid;place-items:center;font:400 clamp(100px,20vw,240px)/1 "Bowlby One","Arial Black",sans-serif;color:#ffd400;-webkit-text-stroke:10px #14110f;paint-order:stroke fill;pointer-events:none}
.ge-count[hidden]{display:none}
.ge-drift{position:fixed;left:50%;bottom:108px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;background:#14110f;color:#ffd400;border:2px solid #ffd400;border-radius:8px;padding:8px 12px;font:600 13px/1.2 "Familjen Grotesk",system-ui,sans-serif;pointer-events:auto;max-width:90vw}
.ge-drift[hidden]{display:none}
.ge-drift button{font:700 12px/1 "Familjen Grotesk",system-ui,sans-serif;background:#ffd400;color:#14110f;border:0;border-radius:4px;padding:6px 10px;cursor:pointer;flex:none}
@media(max-width:520px){
  .ge-dock{top:64px;right:12px;left:12px;width:auto;max-height:calc(100vh - 156px)}
  .ge-dock[data-side=left]{left:12px;right:12px}
}
@media(prefers-reduced-motion:reduce){
  .ge-fab-wrap{transition:none!important}
}
`;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function loadFabPos(): Promise<FabPosition> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([FAB_STORAGE_KEY], (res) => {
        const saved = res[FAB_STORAGE_KEY] as Partial<FabPosition> | undefined;
        if (
          saved &&
          (saved.side === 'left' || saved.side === 'right') &&
          typeof saved.yRatio === 'number'
        ) {
          resolve({ side: saved.side, yRatio: clamp(saved.yRatio, 0, 1) });
          return;
        }
        resolve(DEFAULT_FAB_POS);
      });
    } catch {
      resolve(DEFAULT_FAB_POS);
    }
  });
}

function saveFabPos(pos: FabPosition): void {
  try {
    chrome.storage.local.set({ [FAB_STORAGE_KEY]: pos });
  } catch {
    // Ignore storage errors.
  }
}

function clickMeetLeaveButton(): void {
  const selectors = [
    'button[aria-label*="Leave call" i]',
    'button[aria-label*="Hang up" i]',
    'button[data-tooltip*="Leave call" i]',
    'button[aria-label*="End call" i]'
  ];
  for (const sel of selectors) {
    const btn = document.querySelector<HTMLButtonElement>(sel);
    if (btn && btn.offsetParent !== null) {
      btn.click();
      return;
    }
  }
}

function sendCmd(payload: Record<string, unknown>): void {
  window.postMessage({ source: 'ge-panel', ...payload }, window.location.origin);
}

export function mountMeetPanel(): void {
  if (document.getElementById(ROOT_ID)) return;

  void loadBundledFonts().catch(() => {
    // Keep going cleanly if fonts fail to load.
  });

  const host = document.createElement('div');
  host.id = ROOT_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = SHADOW_PANEL_CSS + '\n' + HOST_LAYOUT_CSS;
  shadow.appendChild(style);

  const dock = document.createElement('aside');
  dock.className = 'ge-dock';
  dock.hidden = true;
  shadow.appendChild(dock);

  const fabWrap = document.createElement('div');
  fabWrap.className = 'ge-fab-wrap';
  const fabBtn = document.createElement('button');
  fabBtn.className = 'ge-fab';
  fabBtn.type = 'button';
  fabBtn.setAttribute('aria-label', 'Open Grand Exit');
  fabBtn.innerHTML = LOGO_SVG;
  fabWrap.appendChild(fabBtn);
  shadow.appendChild(fabWrap);

  const sayEl = document.createElement('p');
  sayEl.className = 'ge-say';
  sayEl.hidden = true;
  shadow.appendChild(sayEl);

  const countEl = document.createElement('div');
  countEl.className = 'ge-count';
  countEl.hidden = true;
  shadow.appendChild(countEl);

  const driftEl = document.createElement('div');
  driftEl.className = 'ge-drift';
  driftEl.setAttribute('role', 'status');
  driftEl.hidden = true;
  const driftText = document.createElement('span');
  const driftBtn = document.createElement('button');
  driftBtn.type = 'button';
  driftBtn.textContent = 'Retake room';
  driftBtn.onclick = () => sendCmd({ cmd: 'capture' });
  driftEl.append(driftText, driftBtn);
  shadow.appendChild(driftEl);

  let panelOpen = false;
  let fabPos: FabPosition = { ...DEFAULT_FAB_POS };
  let mode: PanelMode = 'ready';

  const panel = createPanel(dock, {
    tileFires: false, // Picking a tile arms the power for its gesture.
    shortcuts: false, // Managed externally via event.code below (even when collapsed).
    select: (id) => {
      sendCmd({ cmd: 'select', powerId: id, ms: panel.current().ms });
    },
    fire: (power) => {
      sendCmd({ cmd: 'fire', powerId: power.id, ms: power.ms });
    },
    back: () => {
      sendCmd({ cmd: 'back' });
    },
    capture: () => {
      sendCmd({ cmd: 'capture' });
    },
    leave: (on) => {
      sendCmd({ cmd: 'leave', enabled: on });
    },
    close: () => {
      setOpen(false);
    }
  });

  const applyFabPosition = (topPx?: number): void => {
    const fabSize = 68;
    const edgePad = 14;
    // Keep clear of Meet's top header (~76px) and bottom call bar (~108px).
    const minY = 76;
    const maxY = Math.max(minY, window.innerHeight - 108 - fabSize);
    const y = topPx !== undefined ? clamp(topPx, minY, maxY) : minY + fabPos.yRatio * (maxY - minY);
    const x = fabPos.side === 'left' ? edgePad : Math.max(edgePad, window.innerWidth - edgePad - fabSize);

    fabWrap.style.left = `${x}px`;
    fabWrap.style.top = `${y}px`;
    dock.dataset.side = fabPos.side;
  };

  const setOpen = (open: boolean): void => {
    panelOpen = open;
    dock.hidden = !open;
    fabWrap.hidden = open;
    if (open) {
      sendCmd({ cmd: 'select', powerId: panel.current().id, ms: panel.current().ms });
      const firstBtn = dock.querySelector<HTMLButtonElement>('button[data-side], button');
      firstBtn?.focus({ preventScroll: true });
    } else {
      fabBtn.focus({ preventScroll: true });
    }
  };

  // Draggable FAB with click vs drag detection and edge snapping.
  let dragging = false;
  let moved = false;
  let pointerId = -1;
  let startX = 0;
  let startY = 0;
  let offsetX = 0;
  let offsetY = 0;

  fabBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    pointerId = e.pointerId;
    const rect = fabWrap.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    fabBtn.setPointerCapture(pointerId);
    fabWrap.classList.add('dragging');
  });

  fabBtn.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
    moved = true;
    const fabSize = 68;
    const x = clamp(e.clientX - offsetX, 8, Math.max(8, window.innerWidth - fabSize - 8));
    const y = clamp(e.clientY - offsetY, 76, Math.max(76, window.innerHeight - 108 - fabSize));
    fabWrap.style.left = `${x}px`;
    fabWrap.style.top = `${y}px`;
  });

  const finishDrag = (e: PointerEvent): void => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    fabWrap.classList.remove('dragging');
    try {
      fabBtn.releasePointerCapture(pointerId);
    } catch {
      // Ignore release errors.
    }
    if (!moved) {
      setOpen(true);
      return;
    }
    const rect = fabWrap.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const minY = 76;
    const maxY = Math.max(minY, window.innerHeight - 108 - rect.height);
    const yRatio = maxY > minY ? clamp((rect.top - minY) / (maxY - minY), 0, 1) : 0;
    fabPos = {
      side: centerX < window.innerWidth / 2 ? 'left' : 'right',
      yRatio
    };
    saveFabPos(fabPos);
    const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
    fabWrap.style.transition = reduced ? 'none' : 'left 180ms cubic-bezier(.3,1.4,.5,1)';
    applyFabPosition(rect.top);
    if (!reduced) {
      setTimeout(() => {
        fabWrap.style.transition = '';
      }, 200);
    }
  };

  fabBtn.addEventListener('pointerup', finishDrag);
  fabBtn.addEventListener('pointercancel', finishDrag);
  fabBtn.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      setOpen(true);
    }
  });

  window.addEventListener('resize', () => applyFabPosition());

  // Mac Option-safe keyboard shortcuts using event.code (works even when panel is collapsed).
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.code === 'Escape' && panelOpen) {
        if (mode === 'firing') {
          sendCmd({ cmd: 'cancel' });
        } else {
          setOpen(false);
        }
        return;
      }

      if (!e.altKey || !e.shiftKey) return;
      const n = /^Digit(\d)$/.exec(e.code)?.[1];
      if (n === '0') {
        sendCmd({ cmd: 'back' });
      } else if (n && +n >= 1 && +n <= 8) {
        if (mode !== 'firing' && mode !== 'capture') {
          panel.pick(+n - 1);
          const p = panel.current();
          sendCmd({ cmd: 'fire', powerId: p.id, ms: p.ms });
        }
      } else if (e.code === 'KeyV') {
        panel.flip(panel.side() === 'heroes' ? 'villains' : 'heroes');
      } else if (e.code === 'KeyB') {
        sendCmd({ cmd: 'capture' });
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );

  // Sync engine events back from MAIN-world camera-hook.js.
  window.addEventListener('message', (ev: MessageEvent<Record<string, unknown>>) => {
    if (ev.source !== window || ev.data?.source !== 'ge-engine') return;
    const event = ev.data.event;
    if (event === 'mode') {
      const m = ev.data.mode as PanelMode;
      mode = m;
      panel.mode(m);
    } else if (event === 'progress') {
      panel.progress(Number(ev.data.value) || 0);
    } else if (event === 'say') {
      const text = String(ev.data.text ?? '');
      sayEl.hidden = !text;
      sayEl.textContent = text;
    } else if (event === 'count') {
      const v = Number(ev.data.value) || 0;
      countEl.hidden = v <= 0;
      countEl.textContent = v > 0 ? String(v) : '';
    } else if (event === 'drift') {
      const warn = ev.data.warning ? String(ev.data.warning) : '';
      driftEl.hidden = !warn;
      driftText.textContent = warn;
    } else if (event === 'leave_call') {
      clickMeetLeaveButton();
    }
  });

  void loadFabPos().then((pos) => {
    fabPos = pos;
    applyFabPosition();
  });

  applyFabPosition();
  document.body.appendChild(host);
}
