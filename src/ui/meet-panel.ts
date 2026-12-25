/* In-Meet Grand Exit panel, draggable FAB, 3-step onboarding & settings drawer.
 * Mounted inside a Shadow DOM from the isolated content-script world so it never leaks into
 * outgoing video or collides with Google Meet's styles.
 */

import { loadBundledFonts } from './fonts';
import { tryClickMeetLeaveButton } from './meet-leave';
import { createPanel, LOGO_SVG, type PanelMode } from './panel';
import panelCss from './panel.css?inline';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type EffectQuality,
  type GrandExitSettings
} from './settings';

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
.ge-dock{position:fixed;top:76px;right:16px;width:min(348px,calc(100vw - 24px));max-height:calc(100vh - 172px);overflow-y:auto;pointer-events:auto;filter:drop-shadow(0 12px 32px rgba(0,0,0,.45));display:flex;flex-direction:column;gap:8px}
.ge-dock[data-side=left]{right:auto;left:16px}
.ge-dock[hidden]{display:none}
.ge-fab-wrap{position:fixed;pointer-events:auto;touch-action:none}
.ge-fab-wrap[hidden]{display:none}
.ge-fab-wrap.dragging{cursor:grabbing}
.ge-fab-wrap .ge-fab{display:block}
.ge-say{position:fixed;left:50%;top:78px;transform:translateX(-50%) skewX(-10deg);background:#14110f;color:#ffd400;font:700 14px/1.3 "Familjen Grotesk",system-ui,sans-serif;padding:9px 18px;max-width:min(92vw,600px);text-align:center;pointer-events:none}
.ge-say[hidden]{display:none}
.ge-count{position:fixed;inset:0;display:grid;place-items:center;font:400 clamp(100px,20vw,240px)/1 "Bowlby One","Arial Black",sans-serif;color:#ffd400;-webkit-text-stroke:10px #14110f;paint-order:stroke fill;pointer-events:none}
.ge-count[hidden]{display:none}
.ge-drift{position:fixed;left:50%;bottom:108px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;background:#14110f;color:#ffd400;border:2px solid #ffd400;border-radius:8px;padding:8px 12px;font:600 13px/1.2 "Familjen Grotesk",system-ui,sans-serif;pointer-events:auto;max-width:90vw}
.ge-drift[hidden]{display:none}
.ge-drift button{font:700 12px/1 "Familjen Grotesk",system-ui,sans-serif;background:#ffd400;color:#14110f;border:0;border-radius:4px;padding:6px 10px;cursor:pointer;flex:none}
/* First-run 3-step onboarding & settings card matching panel comic-print style */
.ge-card{background:#14110f;color:#f4f2ee;border:3px solid #ffd400;border-radius:6px 18px 6px 18px;padding:12px 14px;display:grid;gap:10px;font-size:13px}
.ge-card[hidden]{display:none}
.ge-card h4{margin:0;font:400 16px/1.1 "Bowlby One","Arial Black",sans-serif;color:#ffd400;display:flex;justify-content:space-between;align-items:center}
.ge-steps{list-style:none;margin:0;padding:0;display:grid;gap:7px}
.ge-steps li{display:grid;grid-template-columns:22px 1fr;gap:8px;align-items:start}
.ge-steps i{display:grid;place-items:center;width:22px;height:22px;font:400 12px/1 "Bowlby One",sans-serif;font-style:normal;background:#2f2d32;color:#ffd400;transform:skewX(-10deg)}
.ge-steps li.done i{background:#7df03a;color:#14110f}
.ge-steps b{display:block;font-weight:700;color:#fff}
.ge-steps span{opacity:.82}
.ge-card-actions{display:flex;gap:6px;flex-wrap:wrap}
.ge-card button{font:700 12px/1 "Familjen Grotesk",system-ui,sans-serif;background:#ffd400;color:#14110f;border:0;padding:8px 10px;cursor:pointer;transform:skewX(-8deg)}
.ge-card button.alt{background:transparent;color:#ffd400;box-shadow:inset 0 0 0 2px #ffd400}
.ge-meta{display:flex;gap:6px}
.ge-meta button{flex:1;font:700 12px/1 "Familjen Grotesk",system-ui,sans-serif;background:#14110f;color:#ffd400;border:2px solid #ffd400;padding:8px 10px;cursor:pointer;transform:skewX(-8deg)}
.ge-meta button[aria-pressed=true]{background:#ffd400;color:#14110f}
.ge-meta button.off[aria-pressed=true]{background:#f0302b;border-color:#f0302b;color:#fff}
.ge-set-row{display:grid;gap:4px}
.ge-set-row label{display:flex;justify-content:space-between;font-weight:700;font-size:12px;color:#ffd400}
.ge-set-row input[type=range]{width:100%;accent-color:#ffd400;margin:0;cursor:pointer}
.ge-qual{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
.ge-qual button{background:transparent;color:#f4f2ee;box-shadow:inset 0 0 0 2px #555;padding:7px 4px}
.ge-qual button[aria-pressed=true]{background:#ffd400;color:#14110f;box-shadow:none}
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

function sendCmd(payload: Record<string, unknown>): void {
  window.postMessage({ source: 'ge-panel', ...payload }, window.location.origin);
}

function sensitivityLabel(v: number): string {
  if (v < 0.42) return 'Strict';
  if (v > 0.72) return 'Easy';
  return 'Balanced';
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

  const panelSlot = document.createElement('div');
  dock.appendChild(panelSlot);

  // Compact footer strip right under the exact ui-kit panel for Settings & Off-for-this-call.
  const metaBar = document.createElement('div');
  metaBar.className = 'ge-meta';
  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.textContent = 'Settings';
  settingsBtn.setAttribute('aria-pressed', 'false');
  const offBtn = document.createElement('button');
  offBtn.type = 'button';
  offBtn.className = 'off';
  offBtn.textContent = 'Off for this call';
  offBtn.setAttribute('aria-pressed', 'false');
  metaBar.append(settingsBtn, offBtn);
  dock.appendChild(metaBar);

  // 3-step first-run onboarding card.
  const onboardCard = document.createElement('section');
  onboardCard.className = 'ge-card';
  onboardCard.hidden = true;
  onboardCard.innerHTML = `
    <h4>First run in Meet</h4>
    <ol class="ge-steps">
      <li data-step="room"><i>1</i><div><b>Capture your room</b><span>Step out for 3 seconds so we save your empty chair.</span></div></li>
      <li data-step="pick"><i>2</i><div><b>Pick a power</b><span>Click any hero or villain tile to arm it.</span></div></li>
      <li data-step="try"><i>3</i><div><b>Try the gesture</b><span>Hold the pose to charge, or click Vanish.</span></div></li>
    </ol>
    <div class="ge-card-actions">
      <button type="button" data-act="capture">Capture room</button>
      <button type="button" class="alt" data-act="done">Got it</button>
    </div>`;
  dock.appendChild(onboardCard);

  // Settings drawer.
  const settingsCard = document.createElement('section');
  settingsCard.className = 'ge-card';
  settingsCard.hidden = true;
  settingsCard.innerHTML = `
    <h4>Settings</h4>
    <div class="ge-set-row">
      <label for="ge-sens">Gesture sensitivity <span id="ge-sens-lbl">Balanced</span></label>
      <input type="range" id="ge-sens" min="0.2" max="1" step="0.05" value="0.55">
    </div>
    <div class="ge-set-row">
      <label>Effect quality</label>
      <div class="ge-qual">
        <button type="button" data-q="auto">Auto</button>
        <button type="button" data-q="high">High</button>
        <button type="button" data-q="low">Low</button>
      </div>
    </div>
    <div class="ge-card-actions">
      <button type="button" class="alt" data-act="walkthrough">Show walkthrough</button>
    </div>`;
  dock.appendChild(settingsCard);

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
  let settings: GrandExitSettings = { ...DEFAULT_SETTINGS };
  let disabledForCall = false;
  let sayTimer: ReturnType<typeof setTimeout> | null = null;
  const stepDone = { room: false, pick: false, try: false };

  const setSay = (text: string, autoHideMs = 0): void => {
    if (sayTimer !== null) {
      clearTimeout(sayTimer);
      sayTimer = null;
    }
    sayEl.hidden = !text;
    sayEl.textContent = text;
    if (text && autoHideMs > 0) {
      sayTimer = setTimeout(() => {
        sayTimer = null;
        sayEl.hidden = true;
      }, autoHideMs);
    }
  };

  const syncOnboardingUi = (): void => {
    onboardCard.hidden = settings.onboardingDone;
    for (const k of ['room', 'pick', 'try'] as const) {
      const li = onboardCard.querySelector<HTMLLIElement>(`[data-step="${k}"]`);
      if (!li) continue;
      li.classList.toggle('done', stepDone[k]);
      const icon = li.querySelector('i');
      if (icon) icon.textContent = stepDone[k] ? '✓' : k === 'room' ? '1' : k === 'pick' ? '2' : '3';
    }
  };

  const syncSettingsUi = (): void => {
    const sensInput = settingsCard.querySelector<HTMLInputElement>('#ge-sens');
    const sensLbl = settingsCard.querySelector<HTMLElement>('#ge-sens-lbl');
    if (sensInput) sensInput.value = String(settings.sensitivity);
    if (sensLbl) sensLbl.textContent = sensitivityLabel(settings.sensitivity);
    settingsCard.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.q === settings.quality));
    });
    panel.setLeave(settings.leaveAfterVanish);
  };

  const pushSettingsToEngine = (): void => {
    sendCmd({
      cmd: 'settings',
      sensitivity: settings.sensitivity,
      quality: settings.quality,
      enabled: settings.leaveAfterVanish
    });
  };

  const markStep = (step: 'room' | 'pick' | 'try'): void => {
    if (stepDone[step]) return;
    stepDone[step] = true;
    syncOnboardingUi();
    if (stepDone.room && stepDone.pick && stepDone.try && !settings.onboardingDone) {
      void saveSettings({ onboardingDone: true }).then((next) => {
        settings = next;
        syncOnboardingUi();
      });
    }
  };

  const panel = createPanel(panelSlot, {
    tileFires: false, // Picking a tile arms the power for its gesture.
    shortcuts: false, // Managed externally via event.code below (even when collapsed).
    select: (id) => {
      markStep('pick');
      sendCmd({ cmd: 'select', powerId: id, ms: panel.current().ms });
    },
    fire: (power) => {
      markStep('try');
      sendCmd({ cmd: 'fire', powerId: power.id, ms: power.ms });
    },
    back: () => {
      sendCmd({ cmd: 'back' });
    },
    capture: () => {
      sendCmd({ cmd: 'capture' });
    },
    leave: (on) => {
      settings = { ...settings, leaveAfterVanish: on };
      void saveSettings({ leaveAfterVanish: on });
      sendCmd({ cmd: 'leave', enabled: on });
    },
    close: () => {
      setOpen(false);
    }
  });

  // Wire settings drawer & onboarding controls.
  settingsBtn.onclick = () => {
    const open = settingsCard.hidden;
    settingsCard.hidden = !open;
    settingsBtn.setAttribute('aria-pressed', String(open));
  };

  offBtn.onclick = () => {
    disabledForCall = !disabledForCall;
    offBtn.setAttribute('aria-pressed', String(disabledForCall));
    offBtn.textContent = disabledForCall ? 'Turn back on' : 'Off for this call';
    sendCmd({ cmd: 'disable', enabled: disabledForCall });
  };

  onboardCard.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.dataset.act === 'capture') {
      sendCmd({ cmd: 'capture' });
    } else if (btn.dataset.act === 'done') {
      settings = { ...settings, onboardingDone: true };
      void saveSettings({ onboardingDone: true });
      syncOnboardingUi();
    }
  });

  settingsCard.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.dataset.q === 'auto' || btn.dataset.q === 'high' || btn.dataset.q === 'low') {
      const quality: EffectQuality = btn.dataset.q;
      settings = { ...settings, quality };
      void saveSettings({ quality });
      syncSettingsUi();
      pushSettingsToEngine();
      return;
    }
    if (btn.dataset.act === 'walkthrough') {
      stepDone.room = false;
      stepDone.pick = false;
      stepDone.try = false;
      settings = { ...settings, onboardingDone: false };
      void saveSettings({ onboardingDone: false });
      syncOnboardingUi();
    }
  });

  settingsCard.querySelector<HTMLInputElement>('#ge-sens')?.addEventListener('input', (e) => {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    settings = { ...settings, sensitivity: val };
    syncSettingsUi();
    pushSettingsToEngine();
    void saveSettings({ sensitivity: val });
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
      pushSettingsToEngine();
      if (!disabledForCall) {
        sendCmd({ cmd: 'select', powerId: panel.current().id, ms: panel.current().ms });
      }
      const firstBtn = panelSlot.querySelector<HTMLButtonElement>('button[data-side], button');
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

      if (!e.altKey || !e.shiftKey || disabledForCall) return;
      const n = /^Digit(\d)$/.exec(e.code)?.[1];
      if (n === '0') {
        sendCmd({ cmd: 'back' });
      } else if (n && +n >= 1 && +n <= 8) {
        if (mode !== 'firing' && mode !== 'capture') {
          panel.pick(+n - 1);
          const p = panel.current();
          markStep('try');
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
      if (m === 'firing') markStep('try');
    } else if (event === 'room_saved') {
      markStep('room');
    } else if (event === 'progress') {
      panel.progress(Number(ev.data.value) || 0);
    } else if (event === 'say') {
      setSay(String(ev.data.text ?? ''));
    } else if (event === 'count') {
      const v = Number(ev.data.value) || 0;
      countEl.hidden = v <= 0;
      countEl.textContent = v > 0 ? String(v) : '';
    } else if (event === 'drift') {
      const warn = ev.data.warning ? String(ev.data.warning) : '';
      driftEl.hidden = !warn;
      driftText.textContent = warn;
    } else if (event === 'leave_call') {
      const clicked = tryClickMeetLeaveButton();
      if (!clicked) {
        // Do nothing destructive if Meet's leave button isn't found.
        setSay('Vanished! Click Meet’s Leave call button when ready.', 3200);
      }
    }
  });

  void Promise.all([loadFabPos(), loadSettings()]).then(([pos, loaded]) => {
    fabPos = pos;
    settings = loaded;
    applyFabPosition();
    syncSettingsUi();
    syncOnboardingUi();
    pushSettingsToEngine();
  });

  applyFabPosition();
  document.body.appendChild(host);
}
