import '../ui/panel.css';
import './practice.css';

import {
  DEFAULT_SAMPLE_COUNT,
  DriftMonitor,
  RoomPlate,
  RoomVanisher
} from '../background';
import { wrapVideoStream, type PipelineStats, type WrappedStream } from '../camera';
import { PowerStateMachine } from '../engine';
import {
  createTrackerBridge,
  drawDebugOverlay,
  type TrackerBridge,
  type TrackingResult
} from '../tracking';
import { EFFECTS, type EffectState } from '../effects/effects';
import { EffectRunner } from '../effects/runtime';
import { POWERS, powerSvg, type Power, type PowerId, type Side } from '../effects/powers';
import { loadBundledFonts } from '../ui/fonts';
import { MESSAGES } from '../ui/messages';
import { createPanel, LOGO_SVG } from '../ui/panel';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  sensitivityToThresholds,
  type EffectQuality,
  type GrandExitSettings
} from '../ui/settings';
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
  if (webcamMode) {
    machine.selectPower(p.id, p.ms);
    if (machine.getState() === 'idle') machine.arm();
    const ok = machine.manualFire(performance.now(), roomPlate.hasPlate());
    if (!ok && !roomPlate.hasPlate()) {
      say(MESSAGES.ROOM_NOT_CAPTURED);
    }
    syncGestureUi();
    return;
  }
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
  if (webcamMode) {
    if (machine.getState() === 'left_call') {
      machine.rejoin(performance.now());
    } else {
      machine.reappear(performance.now());
    }
    $('left').hidden = true;
    shock(false);
    panel.mode('ready');
    syncGestureUi();
    return;
  }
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
  if (webcamMode) {
    startRoomCapture();
    return;
  }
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
  select: (id) => {
    const matched = [...POWERS.heroes, ...POWERS.villains].find((p) => p.id === id);
    machine.selectPower(id, matched?.ms);
    syncGestureUi();
  },
  leave: (v) => {
    leaveAfter = v;
    settings = { ...settings, leaveAfterVanish: v };
    void saveSettings({ leaveAfterVanish: v });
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

const camVideo = $<HTMLVideoElement>('cam');
const camToggle = $<HTMLButtonElement>('cam-toggle');
const camSelect = $<HTMLSelectElement>('cam-select');
const camCapture = $<HTMLButtonElement>('cam-capture');
const camClear = $<HTMLButtonElement>('cam-clear');
const vanishWrap = $('vanish-wrap');
const vanishSlider = $<HTMLInputElement>('vanish-slider');
const vanishVal = $('vanish-val');
const camMute = $<HTMLButtonElement>('cam-mute');
const camStop = $<HTMLButtonElement>('cam-stop');
const dbgWrap = $('dbg-wrap');
const maskWrap = $('mask-wrap');
const hudWrap = $('hud-wrap');
const dbgLandmarks = $<HTMLInputElement>('dbg-landmarks');
const dbgMask = $<HTMLInputElement>('dbg-mask');
const dbgHud = $<HTMLInputElement>('dbg-hud');
const camStats = $('cam-stats');
const camWarn = $('cam-warn');
const camWarnText = $('cam-warn-text');
const camRetake = $<HTMLButtonElement>('cam-retake');
const camErr = $('cam-err');
const gestBar = $('gest-bar');
const gestStateEl = $('gest-state');
const gestNameEl = $('gest-name');
const gestHintEl = $('gest-hint');
const gestArmBtn = $<HTMLButtonElement>('gest-arm');
const gestConfEl = $('gest-conf');
const gestChargeEl = $('gest-charge');
const gestPctEl = $('gest-pct');
const gestCueEl = $('gest-cue');
const gestThreshEl = $('gest-thresh');
const tutCanvas = $<HTMLCanvasElement>('tut-cv');
const tutCtx = tutCanvas.getContext('2d');
const pracSensInput = $<HTMLInputElement>('prac-sens');
const pracSensLbl = $('prac-sens-lbl');
const pracQualBtns = document.querySelectorAll<HTMLButtonElement>('.prac-qual button');

const roomPlate = new RoomPlate();
const roomVanisher = new RoomVanisher();
const driftMonitor = new DriftMonitor();
const effectRunner = new EffectRunner();
const machine = new PowerStateMachine(panel.current().id, {
  firingMs: panel.current().ms
});

let settings: GrandExitSettings = { ...DEFAULT_SETTINGS };
let tutRaf = 0;

const sensLabel = (v: number): string => (v < 0.42 ? 'Strict' : v > 0.72 ? 'Easy' : 'Balanced');

const applySettings = (next: GrandExitSettings): void => {
  settings = next;
  leaveAfter = next.leaveAfterVanish;
  panel.setLeave(next.leaveAfterVanish);
  const thr = sensitivityToThresholds(next.sensitivity);
  machine.setThresholds(thr);
  effectRunner.setQualityMode(next.quality);
  pracSensInput.value = String(next.sensitivity);
  pracSensLbl.textContent = sensLabel(next.sensitivity);
  gestThreshEl.style.left = `${Math.round(thr.chargeThreshold * 100)}%`;
  pracQualBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.q === next.quality)));
};

void loadSettings().then(applySettings);

pracSensInput.oninput = () => {
  const val = Number(pracSensInput.value);
  const next = { ...settings, sensitivity: val };
  applySettings(next);
  void saveSettings({ sensitivity: val });
};

pracQualBtns.forEach((btn) => {
  btn.onclick = () => {
    const q = btn.dataset.q as EffectQuality | undefined;
    if (q !== 'auto' && q !== 'high' && q !== 'low') return;
    const next = { ...settings, quality: q };
    applySettings(next);
    void saveSettings({ quality: q });
  };
});

// Stand-in person looping tutorial preview beside live webcam confidence meter.
const renderTutorial = (now: number): void => {
  if (!webcamMode || !tutCtx) {
    tutRaf = 0;
    return;
  }
  const p = panel.current();
  const loopMs = 1900;
  const u = (now % loopMs) / loopMs;
  const blend = u < 0.25 ? 1 - (1 - u / 0.25) ** 3 : u > 0.8 ? 1 - (u - 0.8) / 0.2 : 1;
  tutCtx.clearRect(0, 0, W, H);
  tutCtx.drawImage(room.canvas, 0, 0);
  drawPerson(tutCtx, p.id, Math.min(0.45, u * 0.6), Math.max(0, Math.min(1, blend)));
  if (!calm) {
    tutRaf = requestAnimationFrame(renderTutorial);
  }
};

const startTutorialLoop = (): void => {
  if (tutRaf || !webcamMode) return;
  if (calm) {
    renderTutorial(600);
  } else {
    tutRaf = requestAnimationFrame(renderTutorial);
  }
};

const stopTutorialLoop = (): void => {
  if (tutRaf) {
    cancelAnimationFrame(tutRaf);
    tutRaf = 0;
  }
};

let needBeginFire = false;

machine.onEvent((ev) => {
  if (!webcamMode) return;
  if (ev.type === 'need_room') {
    say(MESSAGES.ROOM_NOT_CAPTURED);
    showCamError(MESSAGES.ROOM_NOT_CAPTURED);
    setTimeout(() => {
      if (webcamMode && $('say').textContent === MESSAGES.ROOM_NOT_CAPTURED) say('');
    }, 3600);
  } else if (ev.type === 'fired') {
    showCamError('');
    needBeginFire = true;
    panel.mode('firing');
    shock(false);
    say(panel.current().gesture);
  } else if (ev.type === 'cancelled') {
    panel.mode('ready');
    say('');
  } else if (ev.type === 'vanished') {
    panel.mode('gone');
    say('');
    shock(true);
    if (leaveAfter) {
      setTimeout(() => {
        if (webcamMode && machine.getState() === 'vanished') {
          machine.leaveCall();
        }
      }, 900);
    }
  } else if (ev.type === 'left_call') {
    $('left').hidden = false;
  } else if (ev.type === 'reappeared') {
    $('left').hidden = true;
    shock(false);
    panel.mode('ready');
  }
  syncGestureUi();
});

const syncGestureUi = (): void => {
  gestBar.hidden = !webcamMode;
  if (!webcamMode) return;
  const snap = machine.getSnapshot(performance.now());
  gestStateEl.textContent = snap.state.replace('_', ' ');
  gestStateEl.dataset.state = snap.state;
  gestNameEl.textContent = panel.current().name;
  gestCueEl.textContent = `${panel.current().gesture} — mirror the stand-in pose to charge.`;
  gestHintEl.textContent =
    snap.cooldownRemainingMs > 0
      ? `Cooldown ${(snap.cooldownRemainingMs / 1000).toFixed(1)}s`
      : snap.detail || panel.current().gesture;
  const armed = snap.state !== 'idle';
  gestArmBtn.textContent = armed ? 'Disarm' : 'Arm';
  gestArmBtn.setAttribute('aria-pressed', String(armed));
  gestConfEl.style.width = `${Math.round(snap.confidence * 100)}%`;
  gestChargeEl.style.width = `${Math.round(snap.charge * 100)}%`;
  gestPctEl.textContent = `${Math.round(snap.confidence * 100)}%`;
  if (snap.state === 'firing') {
    panel.progress(snap.firingProgress);
  }
};

let webcamMode = false;
let activeWrapped: WrappedStream | null = null;
let trackerBridge: TrackerBridge | null = null;
let latestTracking: TrackingResult | null = null;
let latestMask: ImageBitmap | null = null;
let trackerStatus = 'loading';
let lastStatsUpdate = 0;
let lastDriftAt = 0;
let flashUntil = 0;
let vanishAmount = 0;

const formatStats = (st: PipelineStats): string => {
  const trk = latestTracking ? `${latestTracking.timing.fps.toFixed(1)} trk` : trackerStatus;
  const plateTag = roomPlate.hasPlate() ? ' · room saved' : '';
  return `${st.driver} · ${st.width}×${st.height} · ${st.frames}f · ${trk}${plateTag}`;
};

const showCamError = (msg: string): void => {
  camErr.hidden = !msg;
  camErr.textContent = msg;
};

const setDriftWarning = (warning: string | null): void => {
  camWarn.hidden = !warning;
  camWarnText.textContent = warning ?? '';
};

const setDebugControlsVisible = (show: boolean): void => {
  dbgWrap.hidden = !show;
  maskWrap.hidden = !show;
  hudWrap.hidden = !show;
};

const syncRoomControls = (): void => {
  const hasPlate = roomPlate.hasPlate();
  camCapture.hidden = !webcamMode;
  camCapture.textContent = hasPlate ? 'Retake room' : 'Capture room';
  camClear.hidden = !webcamMode || !hasPlate;
  vanishWrap.hidden = !webcamMode || !hasPlate;
  if (!hasPlate) {
    vanishAmount = 0;
    vanishSlider.value = '0';
    vanishVal.textContent = '0%';
    setDriftWarning(null);
  }
};

const startRoomCapture = (): void => {
  if (!webcamMode || state === 'capture') return;
  showCamError('');
  setDriftWarning(null);
  state = 'capture';
  panel.mode('capture');
  vanishAmount = 0;
  vanishSlider.value = '0';
  vanishVal.textContent = '0%';

  const cnt = $('count');
  say('Step out of frame so we can save the empty room');

  roomPlate.startCapture({
    countdownSeconds: 3,
    sampleCount: DEFAULT_SAMPLE_COUNT,
    onCountdown: (remaining) => {
      if (remaining > 0) {
        cnt.hidden = false;
        cnt.textContent = String(remaining);
      } else {
        cnt.hidden = true;
        say(`Hold still — saving room (0/${DEFAULT_SAMPLE_COUNT})…`);
      }
    },
    onProgress: (collected, total) => {
      say(`Saving empty room (${collected}/${total})…`);
    },
    onSaved: () => {
      cnt.hidden = true;
      state = 'here';
      panel.mode('ready');
      driftMonitor.reset();
      lastDriftAt = 0;
      flashUntil = performance.now() + 180;
      say('Room saved');
      syncRoomControls();
      setTimeout(() => {
        if (state === 'here' && $('say').textContent === 'Room saved') say('');
      }, 1500);
    },
    onRejected: (reason) => {
      cnt.hidden = true;
      state = 'here';
      panel.mode('ready');
      say(reason);
      showCamError(reason);
      syncRoomControls();
      setTimeout(() => {
        if (state === 'here' && $('say').textContent === reason) say('');
      }, 4200);
    }
  });
};

const disposeTracker = (): void => {
  trackerBridge?.dispose();
  trackerBridge = null;
  latestTracking = null;
  latestMask?.close();
  latestMask = null;
  trackerStatus = 'off';
};

const ensureTracker = (): TrackerBridge => {
  if (trackerBridge) return trackerBridge;
  trackerStatus = 'loading models…';
  const iframeUrl =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL('tracker.html')
      : './tracker.html';

  trackerBridge = createTrackerBridge({
    iframeUrl,
    config: {
      maxInputWidth: 512,
      alternateFrames: true,
      enableMask: true,
      maskFeatherPx: 1.5,
      maskAlpha: 0.45
    },
    onReady: (delegates, initMs) => {
      trackerStatus = `ready (${delegates.hand}/${delegates.face}/${delegates.segmenter}, ${Math.round(initMs)}ms)`;
      const st = activeWrapped?.getStats();
      if (st) camStats.textContent = formatStats(st);
    },
    onResult: (result, maskBitmap) => {
      latestTracking = result;
      if (maskBitmap) {
        latestMask?.close();
        latestMask = maskBitmap;
      }
      if (webcamMode && state !== 'capture') {
        machine.updateTracking(result, roomPlate.hasPlate());
        syncGestureUi();
      }
    },
    onError: (msg) => {
      trackerStatus = 'error';
      showCamError(`${MESSAGES.TRACKING_FAILED} (${msg})`);
    }
  });
  return trackerBridge;
};

const syncDeviceList = async (activeDeviceId?: string): Promise<void> => {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cams = devices.filter((d) => d.kind === 'videoinput');
  camSelect.innerHTML = '';
  cams.forEach((d, idx) => {
    const opt = document.createElement('option');
    opt.value = d.deviceId;
    opt.textContent = d.label || `Camera ${idx + 1}`;
    if (d.deviceId && d.deviceId === activeDeviceId) opt.selected = true;
    camSelect.appendChild(opt);
  });
  camSelect.hidden = cams.length === 0;
};

const stopWebcam = (): void => {
  if (activeWrapped) {
    const wrapped = activeWrapped;
    activeWrapped = null;
    wrapped.stream.getTracks().forEach((t) => t.stop());
  }
  camVideo.pause();
  camVideo.srcObject = null;
  camVideo.hidden = true;
  cv.hidden = false;
  webcamMode = false;
  camToggle.textContent = 'Use webcam';
  camToggle.setAttribute('aria-pressed', 'false');
  camSelect.hidden = true;
  camMute.hidden = true;
  camMute.textContent = 'Mute video';
  camMute.setAttribute('aria-pressed', 'false');
  camStop.hidden = true;
  setDebugControlsVisible(false);
  camStats.hidden = true;
  roomPlate.clear();
  driftMonitor.reset();
  machine.disarm();
  syncRoomControls();
  syncGestureUi();
  stopTutorialLoop();
  $('count').hidden = true;
  disposeTracker();
  say('');
  still();
};

const startWebcam = async (deviceId?: string): Promise<void> => {
  showCamError('');
  if (!navigator.mediaDevices?.getUserMedia) {
    showCamError('Camera API unavailable in this browser context.');
    return;
  }

  run++;
  say('');
  $('left').hidden = true;
  shock(false);
  panel.mode('ready');
  state = 'here';

  if (activeWrapped) {
    activeWrapped.stream.getTracks().forEach((t) => t.stop());
    activeWrapped = null;
  }

  try {
    const videoConstraint: MediaTrackConstraints = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 } };
    const raw = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: false
    });

    const bridge = ensureTracker();
    lastStatsUpdate = 0;
    const wrapped = wrapVideoStream(raw, {
      fps: 30,
      onFrame: (source, width, height, timestampMs) => {
        bridge.submitFrame(source, timestampMs, width, height);
      },
      renderFrame: (ctx, source, width, height, timestampMs) => {
        if (roomPlate.getState() === 'sampling') {
          roomPlate.ingestFrame(source, width, height, latestTracking, latestMask);
        }

        machine.tick(timestampMs);
        const snap = machine.getSnapshot(timestampMs);
        const autoVanish =
          snap.state === 'firing'
            ? snap.firingProgress
            : snap.state === 'vanished' || snap.state === 'left_call'
              ? 1
              : snap.state === 'reappearing'
                ? 1 - snap.reappearProgress
                : 0;
        const effectiveVanish = Math.max(vanishAmount, autoVanish);

        const plateCanvas = roomPlate.getCanvas();
        const plateRef = roomPlate.getReference();

        if (plateCanvas && plateRef) {
          if (timestampMs - lastDriftAt >= 650) {
            lastDriftAt = timestampMs;
            const drift = driftMonitor.update(source, plateRef, latestMask);
            setDriftWarning(drift.warning);
          }
          const gains = driftMonitor.getStatus();

          if (snap.state === 'charging') {
            // Keep cutout and anchors live while charging.
            effectRunner.updateLive(source, latestMask, latestTracking);
          }

          if (snap.state === 'firing') {
            if (needBeginFire) {
              needBeginFire = false;
              effectRunner.beginFire(source, latestMask, latestTracking);
            }
            const matched = roomVanisher.getMatchedPlate(plateCanvas, width, height, gains);
            ctx.drawImage(matched, 0, 0, width, height);
            effectRunner.render(
              ctx,
              snap.powerId,
              snap.firingProgress,
              source,
              latestMask,
              latestTracking,
              width,
              height,
              latestTracking?.timing.fps
            );
            if (snap.powerId === 'optic' && snap.firingProgress > 0.32 && !effectRunner.hasOpticBurnStarted()) {
              say('Look into the lens to burn the frame');
            } else if (snap.firingProgress > 0.34) {
              say('');
            }
            if (snap.firingProgress > 0.62) shock(true);
          } else {
            roomVanisher.vanish(
              ctx,
              source,
              plateCanvas,
              latestMask,
              effectiveVanish,
              width,
              height,
              gains
            );
          }
        } else {
          ctx.drawImage(source, 0, 0, width, height);
        }

        if (timestampMs < flashUntil) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, width, height);
        }

        drawDebugOverlay(ctx, width, height, latestTracking, latestMask, {
          showMask: dbgMask.checked,
          showLandmarks: dbgLandmarks.checked,
          showHud: dbgHud.checked
        });
      },
      onStats: (st) => {
        const now = performance.now();
        if (now - lastStatsUpdate < 120 && st.active) return;
        lastStatsUpdate = now;
        camStats.textContent = formatStats(st);
      }
    });

    activeWrapped = wrapped;
    webcamMode = true;
    camVideo.srcObject = wrapped.stream;
    camVideo.hidden = false;
    cv.hidden = true;
    await camVideo.play().catch(() => undefined);

    camToggle.textContent = 'Use demo person';
    camToggle.setAttribute('aria-pressed', 'true');
    camMute.hidden = false;
    camMute.textContent = 'Mute video';
    camMute.setAttribute('aria-pressed', 'false');
    camStop.hidden = false;
    setDebugControlsVisible(true);
    camStats.hidden = false;
    machine.selectPower(panel.current().id, panel.current().ms);
    machine.arm();
    syncRoomControls();
    syncGestureUi();
    startTutorialLoop();

    const initialStats = wrapped.getStats();
    if (initialStats) camStats.textContent = formatStats(initialStats);

    const track = wrapped.stream.getVideoTracks()[0];
    const currentDeviceId = track?.getSettings().deviceId;
    await syncDeviceList(currentDeviceId);
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const message =
      name === 'NotAllowedError' || name === 'PermissionDeniedError'
        ? MESSAGES.NO_CAMERA_PERMISSION
        : err instanceof Error
          ? err.message
          : 'Unable to start camera.';
    showCamError(message);
    stopWebcam();
  }
};

camToggle.onclick = () => {
  if (webcamMode) stopWebcam();
  else void startWebcam();
};

camSelect.onchange = () => {
  if (!webcamMode || !camSelect.value) return;
  void startWebcam(camSelect.value);
};

camMute.onclick = () => {
  const track = activeWrapped?.stream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  const muted = !track.enabled;
  camMute.textContent = muted ? 'Unmute video' : 'Mute video';
  camMute.setAttribute('aria-pressed', String(muted));
};

gestArmBtn.onclick = () => {
  if (machine.getState() === 'idle') {
    machine.arm();
  } else {
    machine.disarm();
  }
  syncGestureUi();
};

camCapture.onclick = () => {
  startRoomCapture();
};

camRetake.onclick = () => {
  startRoomCapture();
};

camClear.onclick = () => {
  roomPlate.clear();
  driftMonitor.reset();
  syncRoomControls();
  say('Saved room cleared from memory');
  setTimeout(() => {
    if (webcamMode && $('say').textContent === 'Saved room cleared from memory') say('');
  }, 1400);
};

vanishSlider.oninput = () => {
  const pct = Number(vanishSlider.value);
  vanishAmount = pct / 100;
  vanishVal.textContent = `${pct}%`;
};

camStop.onclick = () => {
  stopWebcam();
};

window.addEventListener('beforeunload', () => {
  if (activeWrapped) {
    activeWrapped.stream.getTracks().forEach((t) => t.stop());
    activeWrapped = null;
  }
  roomPlate.clear();
  roomVanisher.dispose();
  driftMonitor.dispose();
  effectRunner.dispose();
  disposeTracker();
});

still();
if (!calm && !location.hash) {
  setTimeout(() => {
    if (state === 'here' && !webcamMode) fire(panel.current());
  }, 900);
}
