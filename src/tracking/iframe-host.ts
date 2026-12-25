/* Extension-origin iframe host (tracker.html).
 * Runs MediaPipe WASM strictly inside the extension origin so Google Meet's CSP and Trusted Types
 * never touch WASM compilation or model loading. Exchanges ImageBitmaps over a MessagePort.
 */

import { TrackingEngine } from './engine';
import type { FromTrackerMessage, InitPortMessage, ToTrackerMessage } from './types';

let port: MessagePort | null = null;
let engine: TrackingEngine | null = null;
let initPromise: Promise<void> | null = null;
let busy = false;

function post(msg: FromTrackerMessage, transfer: Transferable[] = []): void {
  if (!port) return;
  port.postMessage(msg, transfer);
}

async function ensureEngine(config?: InitPortMessage['config']): Promise<TrackingEngine> {
  if (engine) {
    if (config) engine.updateConfig(config);
    return engine;
  }
  if (!initPromise) {
    const next = new TrackingEngine();
    initPromise = next
      .init(config)
      .then(({ delegates, initMs }) => {
        engine = next;
        post({ type: 'ready', delegates, initMs });
      })
      .catch((err) => {
        initPromise = null;
        const message = err instanceof Error ? err.message : String(err);
        post({ type: 'error', message });
        throw err;
      });
  }
  await initPromise;
  return engine!;
}

async function handleMessage(ev: MessageEvent<ToTrackerMessage>): Promise<void> {
  const data = ev.data;
  if (!data) return;

  if (data.type === 'config') {
    engine?.updateConfig(data.config);
    return;
  }

  if (data.type === 'frame') {
    const { bitmap, timestamp, width, height } = data;
    if (busy) {
      bitmap.close();
      return;
    }
    busy = true;
    try {
      const tracker = await ensureEngine();
      const { result, maskBitmap } = await tracker.process(bitmap, timestamp, width, height);
      post(
        { type: 'result', result, maskBitmap },
        maskBitmap ? [maskBitmap] : []
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', message });
    } finally {
      bitmap.close();
      busy = false;
    }
  }
}

window.addEventListener('message', (ev: MessageEvent<InitPortMessage>) => {
  if (ev.data?.type !== 'ge-init-port') return;
  const incomingPort = ev.ports[0];
  if (!incomingPort) return;

  if (port) {
    port.close();
  }
  port = incomingPort;
  port.onmessage = (msgEv) => {
    void handleMessage(msgEv as MessageEvent<ToTrackerMessage>);
  };
  port.start();

  void ensureEngine(ev.data.config).catch(() => {
    // Error already reported over MessagePort.
  });
});

window.addEventListener('beforeunload', () => {
  engine?.dispose();
  engine = null;
  port?.close();
  port = null;
});
