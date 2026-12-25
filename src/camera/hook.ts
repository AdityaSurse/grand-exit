/* Grand Exit MAIN-world content script (document_start).
 * Wraps MediaDevices.prototype.getUserMedia for video requests on Google Meet.
 * Leaves audio-only requests and screen sharing untouched.
 * If wrapping fails for any reason, silently returns the original stream.
 */

import { isScreenShareConstraints, wrapVideoStream } from './pipeline';

const HOOK_KEY = Symbol.for('grand-exit.camera-hook');

type HookedMediaDevicesProto = typeof MediaDevices.prototype & {
  [HOOK_KEY]?: boolean;
};

function installCameraHook(): void {
  if (typeof MediaDevices === 'undefined' || !MediaDevices.prototype) return;

  const proto = MediaDevices.prototype as HookedMediaDevicesProto;
  if (proto[HOOK_KEY]) return;

  const original = proto.getUserMedia;
  if (typeof original !== 'function') return;

  proto[HOOK_KEY] = true;

  proto.getUserMedia = async function getUserMedia(
    this: MediaDevices,
    constraints?: MediaStreamConstraints
  ): Promise<MediaStream> {
    const stream = await original.call(this, constraints);

    try {
      if (!constraints?.video || isScreenShareConstraints(constraints)) {
        return stream;
      }
      const wrapped = wrapVideoStream(stream, { fps: 30 });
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
