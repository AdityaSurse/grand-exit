/* Grand Exit camera pipeline (v1.0).
 *
 * Uses MediaStreamTrackProcessor so frames keep flowing in background tabs (never requestAnimationFrame).
 * Preserves getSettings, getCapabilities, applyConstraints, stop(), enabled (mute), clone(), and camera switching.
 * Leaves screen sharing untouched and silently falls back to the original stream on any error.
 */

export type FrameDriver = 'processor' | 'video-timer';

export interface PipelineStats {
  driver: FrameDriver;
  width: number;
  height: number;
  frames: number;
  lastFrameAt: number;
  active: boolean;
}

export interface PipelineOptions {
  /** Output canvas capture frame rate. Defaults to 30. */
  fps?: number;
  /** Optional overlay callback drawn on top of the video frame. */
  drawOverlay?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  /** Optional full-frame renderer replacing the default drawImage + drawOverlay pass. */
  renderFrame?: (
    ctx: CanvasRenderingContext2D,
    source: VideoFrame | HTMLVideoElement,
    width: number,
    height: number,
    timestampMs: number
  ) => void;
  /** Optional per-frame hook fired for every incoming frame before release (for async tracking). */
  onFrame?: (
    source: VideoFrame | HTMLVideoElement,
    width: number,
    height: number,
    timestampMs: number
  ) => void;
  /** Optional diagnostics callback for the practice page. */
  onStats?: (stats: PipelineStats) => void;
  /** Optional cleanup callback invoked when the real camera track stops or ends. */
  onStop?: () => void;
}

export interface WrappedStream {
  stream: MediaStream;
  wrapped: boolean;
  stop: () => void;
  getStats: () => PipelineStats | null;
}

interface LegacyVideoConstraint extends MediaTrackConstraints {
  chromeMediaSource?: string;
  chromeMediaSourceId?: string;
  mandatory?: {
    chromeMediaSource?: string;
    chromeMediaSourceId?: string;
  };
  optional?: Array<{
    chromeMediaSource?: string;
    chromeMediaSourceId?: string;
  }>;
}

interface ProcessorConstructor {
  new (init: { track: MediaStreamTrack }): {
    readable: ReadableStream<VideoFrame>;
  };
}

interface PipelineController {
  rawTrack: MediaStreamTrack;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  activeTracks: Set<MediaStreamTrack>;
  stopped: boolean;
  driver: FrameDriver;
  frames: number;
  lastFrameAt: number;
  width: number;
  height: number;
  stopPump: () => void;
  releaseTrack: (track: MediaStreamTrack) => void;
  getStats: () => PipelineStats;
}

function getProcessorCtor(): ProcessorConstructor | null {
  const ctor = (globalThis as { MediaStreamTrackProcessor?: ProcessorConstructor })
    .MediaStreamTrackProcessor;
  return typeof ctor === 'function' ? ctor : null;
}

function hasScreenSource(obj: Record<string, unknown> | undefined): boolean {
  if (!obj) return false;
  return 'chromeMediaSource' in obj || 'chromeMediaSourceId' in obj;
}

export function isScreenShareConstraints(constraints?: MediaStreamConstraints): boolean {
  if (!constraints || !constraints.video || typeof constraints.video !== 'object') {
    return false;
  }
  const v = constraints.video as LegacyVideoConstraint;
  if (hasScreenSource(v as Record<string, unknown>)) return true;
  if (hasScreenSource(v.mandatory as Record<string, unknown> | undefined)) return true;
  if (Array.isArray(v.optional) && v.optional.some((entry) => hasScreenSource(entry))) {
    return true;
  }
  return false;
}

export function isScreenShareTrack(track: MediaStreamTrack): boolean {
  try {
    const settings = track.getSettings() as MediaTrackSettings & { displaySurface?: string };
    return typeof settings.displaySurface === 'string' && settings.displaySurface.length > 0;
  } catch {
    return false;
  }
}

function syncCanvasSize(
  ctrl: PipelineController,
  targetW: number,
  targetH: number
): boolean {
  const w = Math.max(1, Math.round(targetW));
  const h = Math.max(1, Math.round(targetH));
  if (ctrl.canvas.width !== w || ctrl.canvas.height !== h) {
    ctrl.canvas.width = w;
    ctrl.canvas.height = h;
    ctrl.width = w;
    ctrl.height = h;
    return true;
  }
  return false;
}

function getInitialSize(rawTrack: MediaStreamTrack): [number, number] {
  try {
    const settings = rawTrack.getSettings();
    const w = settings.width && settings.width > 0 ? settings.width : 1280;
    const h = settings.height && settings.height > 0 ? settings.height : 720;
    return [w, h];
  } catch {
    return [1280, 720];
  }
}

function startProcessorPump(
  ctrl: PipelineController,
  drawOverlay?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  renderFrame?: PipelineOptions['renderFrame'],
  onFrame?: PipelineOptions['onFrame'],
  onStats?: (stats: PipelineStats) => void
): () => void {
  const Processor = getProcessorCtor();
  if (!Processor) {
    throw new Error('MediaStreamTrackProcessor unavailable');
  }

  const processor = new Processor({ track: ctrl.rawTrack });
  const reader = processor.readable.getReader();
  let cancelled = false;

  const paintFrame = async (): Promise<void> => {
    try {
      while (!cancelled && !ctrl.stopped) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        try {
          if (!cancelled && !ctrl.stopped) {
            const fw = frame.displayWidth || frame.codedWidth || ctrl.width;
            const fh = frame.displayHeight || frame.codedHeight || ctrl.height;
            const ts = performance.now();
            syncCanvasSize(ctrl, fw, fh);
            onFrame?.(frame, ctrl.width, ctrl.height, ts);
            if (renderFrame) {
              renderFrame(ctrl.ctx, frame, ctrl.width, ctrl.height, ts);
            } else {
              ctrl.ctx.drawImage(frame, 0, 0, ctrl.width, ctrl.height);
              drawOverlay?.(ctrl.ctx, ctrl.width, ctrl.height);
            }
            ctrl.frames++;
            ctrl.lastFrameAt = Date.now();
            onStats?.(ctrl.getStats());
          }
        } finally {
          frame.close();
        }
      }
    } catch {
      // Track ended or reader cancelled — keep silent and avoid breaking the call.
    }
  };

  void paintFrame();

  return () => {
    cancelled = true;
    try {
      void reader.cancel();
    } catch {
      // Ignore cancel errors during teardown.
    }
  };
}

function startVideoTimerPump(
  ctrl: PipelineController,
  fps: number,
  drawOverlay?: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  renderFrame?: PipelineOptions['renderFrame'],
  onFrame?: PipelineOptions['onFrame'],
  onStats?: (stats: PipelineStats) => void
): () => void {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = new MediaStream([ctrl.rawTrack]);
  void video.play().catch(() => {
    // Autoplay may resolve once track produces frames.
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastVideoTime = -1;
  let stopped = false;
  const intervalMs = Math.max(16, Math.round(1000 / Math.max(1, fps)));

  const tick = (): void => {
    if (stopped || ctrl.stopped) return;
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const vw = video.videoWidth || ctrl.width;
      const vh = video.videoHeight || ctrl.height;
      const ts = performance.now();
      syncCanvasSize(ctrl, vw, vh);
      onFrame?.(video, ctrl.width, ctrl.height, ts);
      if (renderFrame) {
        renderFrame(ctrl.ctx, video, ctrl.width, ctrl.height, ts);
      } else {
        ctrl.ctx.drawImage(video, 0, 0, ctrl.width, ctrl.height);
        drawOverlay?.(ctrl.ctx, ctrl.width, ctrl.height);
      }
      ctrl.frames++;
      ctrl.lastFrameAt = Date.now();
      onStats?.(ctrl.getStats());
    }
    timer = setTimeout(tick, intervalMs);
  };

  timer = setTimeout(tick, 0);

  return () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      video.pause();
      video.srcObject = null;
    } catch {
      // Ignore cleanup errors.
    }
  };
}

function attachTrackProxy(
  track: MediaStreamTrack,
  ctrl: PipelineController
): MediaStreamTrack {
  const proto = MediaStreamTrack.prototype;
  const nativeStop = proto.stop.bind(track);
  const nativeClone = proto.clone.bind(track);
  const nativeGetSettings = proto.getSettings.bind(track);
  const enabledDesc = Object.getOwnPropertyDescriptor(proto, 'enabled');

  ctrl.activeTracks.add(track);

  Object.defineProperty(track, 'getSettings', {
    configurable: true,
    value: (): MediaTrackSettings => {
      try {
        const real = ctrl.rawTrack.getSettings();
        return {
          ...real,
          width: ctrl.width || real.width,
          height: ctrl.height || real.height
        };
      } catch {
        return nativeGetSettings();
      }
    }
  });

  if (typeof ctrl.rawTrack.getCapabilities === 'function') {
    Object.defineProperty(track, 'getCapabilities', {
      configurable: true,
      value: (): MediaTrackCapabilities => ctrl.rawTrack.getCapabilities()
    });
  }

  Object.defineProperty(track, 'applyConstraints', {
    configurable: true,
    value: async (constraints?: MediaTrackConstraints): Promise<void> => {
      await ctrl.rawTrack.applyConstraints(constraints);
      const settings = ctrl.rawTrack.getSettings();
      if (settings.width && settings.height) {
        syncCanvasSize(ctrl, settings.width, settings.height);
      }
    }
  });

  if (enabledDesc?.get && enabledDesc?.set) {
    Object.defineProperty(track, 'enabled', {
      configurable: true,
      get(): boolean {
        return ctrl.rawTrack.enabled && Boolean(enabledDesc.get!.call(track));
      },
      set(value: boolean): void {
        const next = Boolean(value);
        try {
          ctrl.rawTrack.enabled = next;
        } catch {
          // Ignore if raw track already ended.
        }
        try {
          enabledDesc.set!.call(track, next);
        } catch {
          // Ignore if canvas track already ended.
        }
      }
    });
  }

  Object.defineProperty(track, 'stop', {
    configurable: true,
    value: (): void => {
      nativeStop();
      ctrl.releaseTrack(track);
    }
  });

  Object.defineProperty(track, 'clone', {
    configurable: true,
    value: (): MediaStreamTrack => {
      const cloned = nativeClone();
      return attachTrackProxy(cloned, ctrl);
    }
  });

  return track;
}

export function wrapVideoStream(
  realStream: MediaStream,
  options: PipelineOptions = {}
): WrappedStream {
  try {
    const rawVideoTracks = realStream.getVideoTracks();
    const rawTrack = rawVideoTracks[0];

    if (!rawTrack || rawTrack.readyState === 'ended' || isScreenShareTrack(rawTrack)) {
      return {
        stream: realStream,
        wrapped: false,
        stop: () => realStream.getTracks().forEach((t) => t.stop()),
        getStats: () => null
      };
    }

    const fps = options.fps ?? 30;
    const drawOverlay = options.drawOverlay;

    const canvas = document.createElement('canvas');
    const [initW, initH] = getInitialSize(rawTrack);
    canvas.width = initW;
    canvas.height = initH;

    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      return {
        stream: realStream,
        wrapped: false,
        stop: () => realStream.getTracks().forEach((t) => t.stop()),
        getStats: () => null
      };
    }

    // Paint an initial frame so downstream WebRTC encoders never receive an uninitialized surface.
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, initW, initH);

    const outStream = canvas.captureStream(fps);
    const canvasTrack = outStream.getVideoTracks()[0];
    if (!canvasTrack) {
      return {
        stream: realStream,
        wrapped: false,
        stop: () => realStream.getTracks().forEach((t) => t.stop()),
        getStats: () => null
      };
    }

    const ctrl: PipelineController = {
      rawTrack,
      canvas,
      ctx,
      activeTracks: new Set<MediaStreamTrack>(),
      stopped: false,
      driver: 'processor',
      frames: 0,
      lastFrameAt: 0,
      width: initW,
      height: initH,
      stopPump: () => undefined,
      releaseTrack: (track: MediaStreamTrack) => {
        ctrl.activeTracks.delete(track);
        if (ctrl.activeTracks.size > 0 || ctrl.stopped) return;
        ctrl.stopped = true;
        ctrl.stopPump();
        rawTrack.removeEventListener('ended', onRawEnded);
        try {
          rawTrack.stop();
        } catch {
          // Ignore stop errors.
        }
        options.onStop?.();
        options.onStats?.(ctrl.getStats());
      },
      getStats: (): PipelineStats => ({
        driver: ctrl.driver,
        width: ctrl.width,
        height: ctrl.height,
        frames: ctrl.frames,
        lastFrameAt: ctrl.lastFrameAt,
        active: !ctrl.stopped
      })
    };

    const onRawEnded = (): void => {
      if (ctrl.stopped) return;
      ctrl.stopped = true;
      ctrl.stopPump();
      rawTrack.removeEventListener('ended', onRawEnded);
      for (const t of Array.from(ctrl.activeTracks)) {
        try {
          MediaStreamTrack.prototype.stop.call(t);
        } catch {
          // Ignore stop errors.
        }
        ctrl.activeTracks.delete(t);
      }
      options.onStop?.();
      options.onStats?.(ctrl.getStats());
    };

    rawTrack.addEventListener('ended', onRawEnded);

    try {
      ctrl.driver = 'processor';
      ctrl.stopPump = startProcessorPump(
        ctrl,
        drawOverlay,
        options.renderFrame,
        options.onFrame,
        options.onStats
      );
    } catch {
      ctrl.driver = 'video-timer';
      ctrl.stopPump = startVideoTimerPump(
        ctrl,
        fps,
        drawOverlay,
        options.renderFrame,
        options.onFrame,
        options.onStats
      );
    }

    attachTrackProxy(canvasTrack, ctrl);

    // Keep original audio tracks untouched.
    const finalStream = new MediaStream([canvasTrack, ...realStream.getAudioTracks()]);

    return {
      stream: finalStream,
      wrapped: true,
      stop: (): void => {
        canvasTrack.stop();
        finalStream.getAudioTracks().forEach((t) => t.stop());
      },
      getStats: (): PipelineStats => ctrl.getStats()
    };
  } catch {
    return {
      stream: realStream,
      wrapped: false,
      stop: () => realStream.getTracks().forEach((t) => t.stop()),
      getStats: () => null
    };
  }
}
