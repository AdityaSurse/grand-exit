/* Grand Exit MAIN-world content script (document_start).
 * Wraps MediaDevices.prototype.getUserMedia for video requests on Google Meet.
 * Connects to the extension-origin tracker.html iframe over a MessagePort handed down by
 * tracker-bridge.js (ISOLATED world) to run MediaPipe WASM outside Meet's CSP & Trusted Types.
 * If wrapping or tracking fails for any reason, silently falls back to the original stream.
 */

import type { FromTrackerMessage, TrackingResult } from '../tracking/types';
import { isScreenShareConstraints, wrapVideoStream } from './pipeline';

const HOOK_KEY = Symbol.for('grand-exit.camera-hook');
const MAX_TRACK_WIDTH = 512;

type HookedMediaDevicesProto = typeof MediaDevices.prototype & {
  [HOOK_KEY]?: boolean;
};

let trackerPort: MessagePort | null = null;
let trackerReady = false;
let trackerInFlight = false;
let latestResult: TrackingResult | null = null;
let latestMask: ImageBitmap | null = null;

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
        console.info(
          `[GrandExit] Tracker ready in ${Math.round(msg.initMs)}ms`,
          msg.delegates
        );
        return;
      }
      if (msg.type === 'error') {
        trackerInFlight = false;
        console.warn('[GrandExit] Tracker error:', msg.message);
        return;
      }
      if (msg.type === 'result') {
        trackerInFlight = false;
        latestResult = msg.result;
        if (msg.maskBitmap) {
          latestMask?.close();
          latestMask = msg.maskBitmap;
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
  if (!trackerPort || !trackerReady || trackerInFlight || width <= 0 || height <= 0) return;
  trackerInFlight = true;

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

// Expose read-only diagnostics handle for inspecting the live Meet CSP spike in DevTools.
(globalThis as { __geTrackerState?: () => unknown }).__geTrackerState = () => ({
  connected: Boolean(trackerPort),
  ready: trackerReady,
  inFlight: trackerInFlight,
  hasMask: Boolean(latestMask),
  lastResult: latestResult
});

function installCameraHook(): void {
  if (typeof MediaDevices === 'undefined' || !MediaDevices.prototype) return;

  const proto = MediaDevices.prototype as HookedMediaDevicesProto;
  if (proto[HOOK_KEY]) return;

  const original = proto.getUserMedia;
  if (typeof original !== 'function') return;

  proto[HOOK_KEY] = true;
  listenForTrackerPort();

  proto.getUserMedia = async function getUserMedia(
    this: MediaDevices,
    constraints?: MediaStreamConstraints
  ): Promise<MediaStream> {
    const stream = await original.call(this, constraints);

    try {
      if (!constraints?.video || isScreenShareConstraints(constraints)) {
        return stream;
      }
      const wrapped = wrapVideoStream(stream, {
        fps: 30,
        onFrame: submitFrameToTracker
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
