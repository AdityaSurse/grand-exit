/* Client bridge that mounts the extension-origin tracker iframe and exchanges ImageBitmaps
 * over a MessageChannel MessagePort with 1-in-flight backpressure (zero stale frame queues).
 */

import type {
  DelegateMap,
  FromTrackerMessage,
  TrackerConfig,
  TrackingResult
} from './types';

export interface TrackerBridgeOptions {
  /** URL of tracker.html (e.g. chrome.runtime.getURL('tracker.html') or './tracker.html'). */
  iframeUrl: string;
  config?: TrackerConfig;
  onReady?: (delegates: DelegateMap, initMs: number) => void;
  onResult?: (result: TrackingResult, maskBitmap: ImageBitmap | null) => void;
  onError?: (message: string) => void;
}

export interface TrackerBridge {
  ready: Promise<DelegateMap>;
  submitFrame: (
    source: ImageBitmap | VideoFrame | HTMLCanvasElement | HTMLVideoElement,
    timestamp: number,
    srcWidth: number,
    srcHeight: number
  ) => void;
  updateConfig: (config: TrackerConfig) => void;
  isBusy: () => boolean;
  dispose: () => void;
}

export function createTrackerBridge(options: TrackerBridgeOptions): TrackerBridge {
  const maxInputWidth = options.config?.maxInputWidth ?? 512;
  const iframe = document.createElement('iframe');
  iframe.src = options.iframeUrl;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
    left: '-9999px',
    top: '-9999px'
  });

  const channel = new MessageChannel();
  const port = channel.port1;
  let inFlight = false;
  let inFlightSince = 0;
  let isReady = false;
  let disposed = false;

  let resolveReady!: (delegates: DelegateMap) => void;
  let rejectReady!: (err: Error) => void;
  const ready = new Promise<DelegateMap>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  port.onmessage = (ev: MessageEvent<FromTrackerMessage>) => {
    if (disposed) {
      if (ev.data.type === 'result') ev.data.maskBitmap?.close();
      return;
    }
    const msg = ev.data;
    if (msg.type === 'ready') {
      isReady = true;
      options.onReady?.(msg.delegates, msg.initMs);
      resolveReady(msg.delegates);
      return;
    }
    if (msg.type === 'error') {
      inFlight = false;
      options.onError?.(msg.message);
      if (!isReady) rejectReady(new Error(msg.message));
      return;
    }
    if (msg.type === 'result') {
      inFlight = false;
      options.onResult?.(msg.result, msg.maskBitmap);
    }
  };
  port.start();

  iframe.addEventListener(
    'load',
    () => {
      if (disposed || !iframe.contentWindow) return;
      const targetOrigin = new URL(iframe.src, location.href).origin;
      iframe.contentWindow.postMessage(
        { type: 'ge-init-port', config: options.config },
        targetOrigin,
        [channel.port2]
      );
    },
    { once: true }
  );

  (document.body ?? document.documentElement).appendChild(iframe);

  const submitFrame: TrackerBridge['submitFrame'] = (
    source,
    timestamp,
    srcWidth,
    srcHeight
  ) => {
    // Watchdog prevents a single dropped tracker message from stalling tracking on long calls.
    if (inFlight && timestamp - inFlightSince > 2500) {
      inFlight = false;
    }
    if (disposed || !isReady || inFlight || srcWidth <= 0 || srcHeight <= 0) return;
    inFlight = true;
    inFlightSince = timestamp;

    const scale = Math.min(1, maxInputWidth / srcWidth);
    const resizeWidth = Math.max(1, Math.round(srcWidth * scale));
    const resizeHeight = Math.max(1, Math.round(srcHeight * scale));

    void createImageBitmap(source as ImageBitmapSource, {
      resizeWidth,
      resizeHeight,
      resizeQuality: 'low'
    })
      .then((bitmap) => {
        if (disposed) {
          bitmap.close();
          inFlight = false;
          return;
        }
        port.postMessage(
          { type: 'frame', bitmap, timestamp, width: srcWidth, height: srcHeight },
          [bitmap]
        );
      })
      .catch(() => {
        inFlight = false;
      });
  };

  const updateConfig = (config: TrackerConfig): void => {
    if (disposed) return;
    port.postMessage({ type: 'config', config });
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    inFlight = false;
    try {
      port.close();
    } catch {
      // Ignore port close errors.
    }
    iframe.remove();
  };

  return {
    ready,
    submitFrame,
    updateConfig,
    isBusy: () => inFlight,
    dispose
  };
}
