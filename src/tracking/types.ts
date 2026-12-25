/* Shared types for Grand Exit tracking (Phase 4).
 * All coordinates are normalized [0..1] relative to the video frame unless noted.
 */

export type Delegate = 'GPU' | 'CPU';

export interface Point2D {
  x: number;
  y: number;
}

export interface Point3D extends Point2D {
  z: number;
}

export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HeadDirection {
  /** Left/right turn in degrees. Negative = left, positive = right (unmirrored). */
  yaw: number;
  /** Up/down tilt in degrees. Negative = down, positive = up. */
  pitch: number;
  /** Head roll in degrees. */
  roll: number;
}

export interface TrackedHand {
  handedness: 'Left' | 'Right' | 'Unknown';
  score: number;
  landmarks: Point3D[];
  palm: Point2D;
}

export interface TrackedEyes {
  left: Point2D;
  right: Point2D;
  center: Point2D;
}

export interface TrackingTiming {
  handMs: number;
  faceMs: number;
  segMs: number;
  smoothMs: number;
  totalMs: number;
  fps: number;
}

export interface DelegateMap {
  hand: Delegate;
  face: Delegate;
  segmenter: Delegate;
}

export interface TrackingResult {
  timestamp: number;
  frameIndex: number;
  /** Source frame dimensions in pixels. */
  width: number;
  height: number;
  hands: TrackedHand[];
  faceDetected: boolean;
  eyes: TrackedEyes | null;
  headDirection: HeadDirection | null;
  /** Key face contour/eye/mouth landmarks (or full 478 when requested). */
  faceLandmarks: Point3D[] | null;
  bodyBounds: NormalizedBox | null;
  hasMask: boolean;
  timing: TrackingTiming;
  delegates: DelegateMap;
  /** Which optional tasks executed on this tick (alternate-frame scheduling). */
  ran: {
    hand: boolean;
    face: boolean;
    seg: boolean;
  };
}

export interface TrackerConfig {
  /** Max width of the downscaled ImageBitmap sent to inference. Default 512. */
  maxInputWidth?: number;
  /** Alternate face & segmentation frames for 24+ FPS. Default true. */
  alternateFrames?: boolean;
  /** Enable/disable segmentation mask output. Default true. */
  enableMask?: boolean;
  /** Feather blur radius in mask pixels. Default 1.5. */
  maskFeatherPx?: number;
  /** Temporal EMA blend factor [0..1] for mask smoothing. Default 0.45. */
  maskAlpha?: number;
}

export interface InitPortMessage {
  type: 'ge-init-port';
  config?: TrackerConfig;
}

export interface ReadyMessage {
  type: 'ready';
  delegates: DelegateMap;
  initMs: number;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
}

export interface FrameMessage {
  type: 'frame';
  bitmap: ImageBitmap;
  timestamp: number;
  width: number;
  height: number;
}

export interface ResultMessage {
  type: 'result';
  result: TrackingResult;
  maskBitmap: ImageBitmap | null;
}

export interface ConfigMessage {
  type: 'config';
  config: TrackerConfig;
}

export type ToTrackerMessage = FrameMessage | ConfigMessage;
export type FromTrackerMessage = ReadyMessage | ErrorMessage | ResultMessage;
