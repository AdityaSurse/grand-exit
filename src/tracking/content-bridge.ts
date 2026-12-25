/* ISOLATED-world content script for Google Meet.
 * 1. Injects the extension-origin tracker.html iframe (immune to Meet's CSP & Trusted Types)
 *    and hands a MessagePort pair to the iframe and MAIN-world camera-hook.js.
 * 2. Mounts the Grand Exit panel & draggable floating button inside a Shadow DOM.
 */

import { mountMeetPanel } from '../ui/meet-panel';

const TRACKER_IFRAME_ID = 'ge-tracker-iframe';

function mountMeetTrackerBridge(): void {
  if (document.getElementById(TRACKER_IFRAME_ID)) return;

  const iframeUrl = chrome.runtime.getURL('tracker.html');
  const extOrigin = new URL(iframeUrl).origin;

  const iframe = document.createElement('iframe');
  iframe.id = TRACKER_IFRAME_ID;
  iframe.src = iframeUrl;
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

  iframe.addEventListener(
    'load',
    () => {
      if (!iframe.contentWindow) return;
      // Transfer port2 directly to the extension-origin iframe.
      iframe.contentWindow.postMessage(
        {
          type: 'ge-init-port',
          config: { maxInputWidth: 512, alternateFrames: true, enableMask: true }
        },
        extOrigin,
        [channel.port2]
      );
      // Hand port1 directly to MAIN-world camera-hook.js so ImageBitmaps never hop through isolated world.
      window.postMessage(
        { type: 'ge-tracker-port' },
        window.location.origin,
        [channel.port1]
      );
    },
    { once: true }
  );

  (document.documentElement ?? document.body).appendChild(iframe);
}

try {
  mountMeetTrackerBridge();
  mountMeetPanel();
} catch {
  // Never interfere with Google Meet.
}
