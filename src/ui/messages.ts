/* Clear, actionable user messages (each states what happened and what to do next). */

export const MESSAGES = {
  NO_CAMERA_PERMISSION:
    'Camera access is blocked. Click the camera icon in Chrome’s address bar, allow access, and reload this tab.',
  ROOM_NOT_CAPTURED:
    'No empty room saved yet. Click Retake room (Alt+Shift+B), step out for 3 seconds, then come back.',
  CAMERA_MOVED:
    'Camera moved — edges may show. Keep your camera steady and click Retake room.',
  LIGHTING_CHANGED:
    'Lighting changed — click Retake room if edges show.',
  TRACKING_FAILED:
    'Hand and face tracking failed to load. Reload this tab, or open the Practice page to check camera & hardware acceleration.',
  DISABLED_FOR_CALL:
    'Grand Exit is turned off for this call. Your normal webcam feed is active — click Turn back on anytime.'
} as const;
