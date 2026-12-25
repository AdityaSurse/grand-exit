/* Grand Exit MAIN-world content script (document_start).
 * Wraps MediaDevices.prototype.getUserMedia for video requests on Google Meet.
 * Runs the live engine (clean-room plate, vanish, gestures, all 16 effects) on the outgoing
 * canvas stream (driven by incoming VideoFrames — never requestAnimationFrame).
 * Communicates with the isolated Shadow DOM panel via window.postMessage.
 * If anything fails, silently returns the original frame/stream. Never breaks a call.
 */

import {
  DEFAULT_SAMPLE_COUNT,
  DriftMonitor,
  RoomPlate,
  RoomVanisher
} from '../background';
import { EffectRunner } from '../effects/runtime';
import { POWERS, type PowerId } from '../effects/powers';
import { PowerStateMachine } from '../engine';
import type { FromTrackerMessage, TrackingResult } from '../tracking/types';
import { MESSAGES } from '../ui/messages';
import { sensitivityToThresholds, type EffectQuality } from '../ui/settings';
import { isScreenShareConstraints, wrapVideoStream } from './pipeline';

const HOOK_KEY = Symbol.for('grand-exit.camera-hook');
const MAX_TRACK_WIDTH = 512;

type HookedMediaDevicesProto = typeof MediaDevices.prototype & {
  [HOOK_KEY]?: boolean;
};

interface PanelCmdMessage {
  source: 'ge-panel';
  cmd: 'select' | 'fire' | 'back' | 'capture' | 'leave' | 'cancel' | 'settings' | 'disable';
  powerId?: PowerId;
  ms?: number;
  enabled?: boolean;
  sensitivity?: number;
  quality?: EffectQuality;
}

const DEFAULT_POWER = POWERS.heroes[1]; // Spark portal

let trackerPort: MessagePort | null = null;
let trackerReady = false;
let trackerInFlight = false;
let trackerInFlightSince = 0;
let latestResult: TrackingResult | null = null;
let latestMask: ImageBitmap | null = null;

// Live engine state (lazily created so we never allocate unless a video call runs).
let roomPlate: RoomPlate | null = null;
let roomVanisher: RoomVanisher | null = null;
let driftMonitor: DriftMonitor | null = null;
let effectRunner: EffectRunner | null = null;
let machine: PowerStateMachine | null = null;

let leaveAfter = false;
let disabledForCall = false;
let capturing = false;
let needBeginFire = false;
let lastDriftAt = 0;
let lastProgressSentAt = 0;
let flashUntil = 0;

function emitPanel(payload: Record<string, unknown>): void {
  try {
    window.postMessage({ source: 'ge-engine', ...payload }, window.location.origin);
  } catch {
    // Ignore messaging errors.
  }
}

function getDuration(id: PowerId): number {
  const found = [...POWERS.heroes, ...POWERS.villains].find((p) => p.id === id);
  return found?.ms ?? 3600;
}

function ensureEngine(): void {
  if (machine) return;
  roomPlate = new RoomPlate();
  roomVanisher = new RoomVanisher();
  driftMonitor = new DriftMonitor();
  effectRunner = new EffectRunner();
  machine = new PowerStateMachine(DEFAULT_POWER.id, { firingMs: DEFAULT_POWER.ms });

  machine.onEvent((ev) => {
    if (ev.type === 'need_room') {
      emitPanel({ event: 'mode', mode: 'ready' });
      emitPanel({ event: 'say', text: MESSAGES.ROOM_NOT_CAPTURED });
    } else if (ev.type === 'fired') {
      needBeginFire = true;
      emitPanel({ event: 'mode', mode: 'firing' });
      emitPanel({ event: 'say', text: '' });
    } else if (ev.type === 'cancelled') {
      emitPanel({ event: 'mode', mode: 'ready' });
      emitPanel({ event: 'progress', value: 0 });
    } else if (ev.type === 'vanished') {
      effectRunner?.releaseTransientMemory();
      emitPanel({ event: 'mode', mode: 'gone' });
      emitPanel({ event: 'progress', value: 1 });
      emitPanel({ event: 'say', text: '' });
      if (leaveAfter) {
        setTimeout(() => {
          if (machine?.getState() === 'vanished') {
            machine.leaveCall();
          }
        }, 900);
      }
    } else if (ev.type === 'left_call') {
      emitPanel({ event: 'leave_call' });
    } else if (ev.type === 'reappeared') {
      emitPanel({ event: 'mode', mode: 'ready' });
      emitPanel({ event: 'progress', value: 0 });
      emitPanel({ event: 'say', text: '' });
    }
  });
}

function startCapture(): void {
  ensureEngine();
  if (!roomPlate || capturing) return;
  capturing = true;
  emitPanel({ event: 'mode', mode: 'capture' });
  emitPanel({ event: 'drift', warning: null });
  emitPanel({ event: 'say', text: 'Step out of frame so we can save the empty room' });

  roomPlate.startCapture({
    countdownSeconds: 3,
    sampleCount: DEFAULT_SAMPLE_COUNT,
    onCountdown: (remaining) => {
      emitPanel({ event: 'count', value: remaining });
      if (remaining === 0) {
        emitPanel({ event: 'say', text: `Hold still — saving room (0/${DEFAULT_SAMPLE_COUNT})…` });
      }
    },
    onProgress: (collected, total) => {
      if (collected % 5 === 0 || collected === total) {
        emitPanel({ event: 'say', text: `Saving empty room (${collected}/${total})…` });
      }
    },
    onSaved: () => {
      capturing = false;
      driftMonitor?.reset();
      lastDriftAt = 0;
      flashUntil = performance.now() + 180;
      emitPanel({ event: 'count', value: 0 });
      emitPanel({ event: 'mode', mode: 'ready' });
      emitPanel({ event: 'room_saved' });
      emitPanel({ event: 'say', text: 'Room saved' });
      setTimeout(() => emitPanel({ event: 'say', text: '' }), 1500);
    },
    onRejected: (reason) => {
      capturing = false;
      emitPanel({ event: 'count', value: 0 });
      emitPanel({ event: 'mode', mode: 'ready' });
      emitPanel({ event: 'say', text: reason });
      setTimeout(() => emitPanel({ event: 'say', text: '' }), 3800);
    }
  });
}

function listenForPanelCommands(): void {
  window.addEventListener('message', (ev: MessageEvent<PanelCmdMessage>) => {
    if (ev.source !== window || ev.data?.source !== 'ge-panel') return;
    ensureEngine();
    if (!machine || !roomPlate) return;

    const { cmd, powerId, ms, enabled } = ev.data;
    if (cmd === 'select' && powerId) {
      machine.selectPower(powerId, ms ?? getDuration(powerId));
      machine.arm();
      return;
    }
    if (cmd === 'fire' && powerId) {
      machine.selectPower(powerId, ms ?? getDuration(powerId));
      if (machine.getState() === 'idle') machine.arm();
      machine.manualFire(performance.now(), roomPlate.hasPlate());
      return;
    }
    if (cmd === 'back') {
      if (machine.getState() === 'left_call') {
        machine.rejoin(performance.now());
      } else {
        machine.reappear(performance.now());
      }
      return;
    }
    if (cmd === 'capture') {
      startCapture();
      return;
    }
    if (cmd === 'leave') {
      leaveAfter = Boolean(enabled);
      return;
    }
    if (cmd === 'settings') {
      if (typeof ev.data.sensitivity === 'number') {
        machine.setThresholds(sensitivityToThresholds(ev.data.sensitivity));
      }
      if (ev.data.quality) {
        effectRunner?.setQualityMode(ev.data.quality);
      }
      if (typeof enabled === 'boolean') {
        leaveAfter = enabled;
      }
      return;
    }
    if (cmd === 'disable') {
      disabledForCall = Boolean(enabled);
      if (disabledForCall) {
        machine.disarm();
        emitPanel({ event: 'say', text: MESSAGES.DISABLED_FOR_CALL });
        setTimeout(() => emitPanel({ event: 'say', text: '' }), 2800);
      } else {
        machine.arm();
        emitPanel({ event: 'say', text: '' });
      }
      return;
    }
    if (cmd === 'cancel') {
      machine.cancel();
    }
  });
}

function listenForTrackerPort(): void {
  window.addEventListener('message', (ev: MessageEvent<{ type?: string }>) => {
    if (ev.source !== window || ev.data?.type !== 'ge-tracker-port') return;
    const port = ev.ports[0];
    if (!port) return;

    trackerPort?.close();
    trackerPort = port;
    trackerReady = false;
    trackerInFlight = false;

    port.onmessage = (msgEv: MessageEvent<FromTrackerMessage>) => {
      const msg = msgEv.data;
      if (msg.type === 'ready') {
        trackerReady = true;
        return;
      }
      if (msg.type === 'error') {
        trackerInFlight = false;
        emitPanel({ event: 'say', text: MESSAGES.TRACKING_FAILED });
        return;
      }
      if (msg.type === 'result') {
        trackerInFlight = false;
        latestResult = msg.result;
        if (msg.maskBitmap) {
          latestMask?.close();
          latestMask = msg.maskBitmap;
        }
        if (machine && roomPlate && !capturing && !disabledForCall) {
          machine.updateTracking(msg.result, roomPlate.hasPlate());
        }
      }
    };
    port.start();
  });
}

function submitFrameToTracker(
  source: VideoFrame | HTMLVideoElement,
  width: number,
  height: number,
  timestamp: number
): void {
  // Watchdog clears stuck in-flight state if a tracker message is ever dropped on a long call.
  if (trackerInFlight && timestamp - trackerInFlightSince > 2500) {
    trackerInFlight = false;
  }
  if (disabledForCall || !trackerPort || !trackerReady || trackerInFlight || width <= 0 || height <= 0) return;
  trackerInFlight = true;
  trackerInFlightSince = timestamp;

  const scale = Math.min(1, MAX_TRACK_WIDTH / width);
  const resizeWidth = Math.max(1, Math.round(width * scale));
  const resizeHeight = Math.max(1, Math.round(height * scale));

  void createImageBitmap(source as ImageBitmapSource, {
    resizeWidth,
    resizeHeight,
    resizeQuality: 'low'
  })
    .then((bitmap) => {
      if (!trackerPort) {
        bitmap.close();
        trackerInFlight = false;
        return;
      }
      trackerPort.postMessage({ type: 'frame', bitmap, timestamp, width, height }, [bitmap]);
    })
    .catch(() => {
      trackerInFlight = false;
    });
}

function renderMeetFrame(
  ctx: CanvasRenderingContext2D,
  source: VideoFrame | HTMLVideoElement,
  width: number,
  height: number,
  timestampMs: number
): void {
  try {
    if (disabledForCall) {
      ctx.drawImage(source, 0, 0, width, height);
      return;
    }
    ensureEngine();
    if (!machine || !roomPlate || !roomVanisher || !driftMonitor || !effectRunner) {
      ctx.drawImage(source, 0, 0, width, height);
      return;
    }

    if (roomPlate.getState() === 'sampling') {
      roomPlate.ingestFrame(source, width, height, latestResult, latestMask);
    }

    machine.tick(timestampMs);
    const snap = machine.getSnapshot(timestampMs);

    const plateCanvas = roomPlate.getCanvas();
    const plateRef = roomPlate.getReference();

    if (plateCanvas && plateRef) {
      if (timestampMs - lastDriftAt >= 750) {
        lastDriftAt = timestampMs;
        const drift = driftMonitor.update(source, plateRef, latestMask);
        emitPanel({ event: 'drift', warning: drift.warning });
      }
      const gains = driftMonitor.getStatus();

      if (snap.state === 'charging') {
        effectRunner.updateLive(source, latestMask, latestResult);
      }

      if (snap.state === 'firing') {
        if (needBeginFire) {
          needBeginFire = false;
          effectRunner.beginFire(source, latestMask, latestResult);
        }
        const matched = roomVanisher.getMatchedPlate(plateCanvas, width, height, gains);
        ctx.drawImage(matched, 0, 0, width, height);
        effectRunner.render(
          ctx,
          snap.powerId,
          snap.firingProgress,
          source,
          latestMask,
          latestResult,
          width,
          height,
          latestResult?.timing.fps
        );

        if (timestampMs - lastProgressSentAt >= 40) {
          lastProgressSentAt = timestampMs;
          emitPanel({ event: 'progress', value: snap.firingProgress });
        }

        if (snap.powerId === 'optic' && snap.firingProgress > 0.32 && !effectRunner.hasOpticBurnStarted()) {
          emitPanel({ event: 'say', text: 'Look into the lens to burn the frame' });
        }
      } else if (snap.state === 'vanished' || snap.state === 'left_call') {
        const matched = roomVanisher.getMatchedPlate(plateCanvas, width, height, gains);
        ctx.drawImage(matched, 0, 0, width, height);
      } else if (snap.state === 'reappearing') {
        roomVanisher.vanish(
          ctx,
          source,
          plateCanvas,
          latestMask,
          1 - snap.reappearProgress,
          width,
          height,
          gains
        );
      } else {
        ctx.drawImage(source, 0, 0, width, height);
      }
    } else {
      ctx.drawImage(source, 0, 0, width, height);
    }

    if (timestampMs < flashUntil) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
  } catch {
    // Never break outgoing video if an effect pass throws.
    ctx.drawImage(source, 0, 0, width, height);
  }
}

function releaseCameraResources(): void {
  trackerInFlight = false;
  if (capturing) {
    capturing = false;
    roomPlate?.cancelCapture();
    emitPanel({ event: 'count', value: 0 });
    emitPanel({ event: 'mode', mode: 'ready' });
  }
  latestMask?.close();
  latestMask = null;
  effectRunner?.releaseTransientMemory();
}

function disposeAllResources(): void {
  releaseCameraResources();
  roomPlate?.clear();
  roomVanisher?.dispose();
  driftMonitor?.dispose();
  effectRunner?.dispose();
  trackerPort?.close();
  trackerPort = null;
  trackerReady = false;
  roomPlate = null;
  roomVanisher = null;
  driftMonitor = null;
  effectRunner = null;
  machine = null;
}

function installCameraHook(): void {
  if (typeof MediaDevices === 'undefined' || !MediaDevices.prototype) return;

  const proto = MediaDevices.prototype as HookedMediaDevicesProto;
  if (proto[HOOK_KEY]) return;

  const original = proto.getUserMedia;
  if (typeof original !== 'function') return;

  proto[HOOK_KEY] = true;
  listenForTrackerPort();
  listenForPanelCommands();
  window.addEventListener('pagehide', disposeAllResources, { once: true });

  proto.getUserMedia = async function getUserMedia(
    this: MediaDevices,
    constraints?: MediaStreamConstraints
  ): Promise<MediaStream> {
    let stream: MediaStream;
    try {
      stream = await original.call(this, constraints);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (constraints?.video && (name === 'NotAllowedError' || name === 'PermissionDeniedError')) {
        emitPanel({ event: 'say', text: MESSAGES.NO_CAMERA_PERMISSION });
      }
      throw err;
    }

    try {
      if (!constraints?.video || isScreenShareConstraints(constraints)) {
        return stream;
      }
      const wrapped = wrapVideoStream(stream, {
        fps: 30,
        onFrame: submitFrameToTracker,
        renderFrame: renderMeetFrame,
        onStop: releaseCameraResources
      });
      return wrapped.stream;
    } catch {
      return stream;
    }
  };
}

try {
  installCameraHook();
} catch {
  // Never break Google Meet if hooking fails.
}
