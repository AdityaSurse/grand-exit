/* Unified MediaPipe tracking engine (Phase 4).
 * Runs HandLandmarker (2 hands), FaceLandmarker (1 face + head pose matrix), and ImageSegmenter
 * using locally bundled WASM and models. Tries GPU delegate first, falls back to CPU automatically.
 */

import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  ImageSegmenter,
  type NormalizedLandmark
} from '@mediapipe/tasks-vision';

import { MaskSmoother } from './mask';
import { OneEuroFilter, OneEuroLandmarkArray } from './one-euro';
import type {
  Delegate,
  DelegateMap,
  HeadDirection,
  NormalizedBox,
  Point2D,
  Point3D,
  TrackedEyes,
  TrackedHand,
  TrackerConfig,
  TrackingResult
} from './types';

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

const RAD_TO_DEG = 180 / Math.PI;

// Key face landmark indices for lightweight debug & eye/contour anchors.
const LEFT_EYE_CORNERS = [33, 133] as const;
const RIGHT_EYE_CORNERS = [362, 263] as const;
const PALM_INDICES = [0, 5, 9, 13, 17] as const;

function resolveAsset(path: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(path);
  }
  return `/${path}`;
}

async function createWithFallback<T>(
  label: string,
  factory: (delegate: Delegate) => Promise<T>
): Promise<{ instance: T; delegate: Delegate }> {
  try {
    return { instance: await factory('GPU'), delegate: 'GPU' };
  } catch (err) {
    console.warn(`[GrandExit] ${label} GPU delegate failed, falling back to CPU:`, err);
    return { instance: await factory('CPU'), delegate: 'CPU' };
  }
}

function toPoint3D(lm: NormalizedLandmark): Point3D {
  return { x: lm.x, y: lm.y, z: lm.z };
}

function midpoint(landmarks: readonly Point3D[], indices: readonly number[]): Point2D {
  let sx = 0;
  let sy = 0;
  for (const idx of indices) {
    sx += landmarks[idx]?.x ?? 0;
    sy += landmarks[idx]?.y ?? 0;
  }
  const n = indices.length || 1;
  return { x: sx / n, y: sy / n };
}

function extractHeadDirection(matrixData: readonly number[] | undefined): HeadDirection | null {
  if (!matrixData || matrixData.length < 16) return null;
  // Column-major 4x4 rotation matrix from MediaPipe FaceLandmarker.
  const r00 = matrixData[0];
  const r10 = matrixData[1];
  const r20 = matrixData[2];
  const r21 = matrixData[6];
  const r22 = matrixData[10];

  const sy = Math.hypot(r00, r10);
  const singular = sy < 1e-6;

  let pitch: number;
  let yaw: number;
  let roll: number;

  if (!singular) {
    pitch = Math.atan2(r21, r22) * RAD_TO_DEG;
    yaw = Math.atan2(-r20, sy) * RAD_TO_DEG;
    roll = Math.atan2(r10, r00) * RAD_TO_DEG;
  } else {
    const r12 = matrixData[9];
    const r11 = matrixData[5];
    pitch = Math.atan2(-r12, r11) * RAD_TO_DEG;
    yaw = Math.atan2(-r20, sy) * RAD_TO_DEG;
    roll = 0;
  }

  return { yaw, pitch, roll };
}

function fallbackBoundsFromFace(eyes: TrackedEyes | null): NormalizedBox | null {
  if (!eyes) return null;
  const w = 0.44;
  const h = 0.78;
  const x = Math.max(0, Math.min(1 - w, eyes.center.x - w / 2));
  const y = Math.max(0, Math.min(1 - h, eyes.center.y - 0.22));
  return { x, y, w, h };
}

export interface EngineTickOutput {
  result: TrackingResult;
  maskBitmap: ImageBitmap | null;
}

export class TrackingEngine {
  private handLandmarker: HandLandmarker | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private segmenter: ImageSegmenter | null = null;
  private delegates: DelegateMap = { hand: 'CPU', face: 'CPU', segmenter: 'CPU' };

  private readonly maskSmoother = new MaskSmoother();
  private readonly handFilters: Record<'Left' | 'Right' | 'slot0' | 'slot1', OneEuroLandmarkArray> = {
    Left: new OneEuroLandmarkArray(1.8, 0.08, 1.0),
    Right: new OneEuroLandmarkArray(1.8, 0.08, 1.0),
    slot0: new OneEuroLandmarkArray(1.8, 0.08, 1.0),
    slot1: new OneEuroLandmarkArray(1.8, 0.08, 1.0)
  };
  private readonly faceFilter = new OneEuroLandmarkArray(1.4, 0.04, 1.0);
  private readonly yawFilter = new OneEuroFilter(1.5, 0.05, 1.0);
  private readonly pitchFilter = new OneEuroFilter(1.5, 0.05, 1.0);
  private readonly rollFilter = new OneEuroFilter(1.5, 0.05, 1.0);

  private config: Required<TrackerConfig> = {
    maxInputWidth: 512,
    alternateFrames: true,
    enableMask: true,
    maskFeatherPx: 1.5,
    maskAlpha: 0.45
  };

  private frameIndex = 0;
  private lastTimestamp = -1;
  private lastFpsAt = 0;
  private fpsFrames = 0;
  private smoothedFps = 0;

  private lastFaceDetected = false;
  private lastEyes: TrackedEyes | null = null;
  private lastHeadDir: HeadDirection | null = null;
  private lastFaceLandmarks: Point3D[] | null = null;
  private lastMaskBounds: NormalizedBox | null = null;
  private hasMaskEver = false;

  async init(initialConfig?: TrackerConfig): Promise<{ delegates: DelegateMap; initMs: number }> {
    if (initialConfig) this.updateConfig(initialConfig);
    const t0 = performance.now();

    const wasmBase = resolveAsset('wasm');
    const fileset: VisionFileset = await FilesetResolver.forVisionTasks(wasmBase);

    const handModel = resolveAsset('models/hand_landmarker.task');
    const faceModel = resolveAsset('models/face_landmarker.task');
    const segModel = resolveAsset('models/selfie_segmenter_landscape.tflite');

    const [hand, face, seg] = await Promise.all([
      createWithFallback('HandLandmarker', (delegate) =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: handModel, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        })
      ),
      createWithFallback('FaceLandmarker', (delegate) =>
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: faceModel, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFacialTransformationMatrixes: true,
          outputFaceBlendshapes: false,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5
        })
      ),
      createWithFallback('ImageSegmenter', (delegate) =>
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: segModel, delegate },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false
        })
      )
    ]);

    this.handLandmarker = hand.instance;
    this.faceLandmarker = face.instance;
    this.segmenter = seg.instance;
    this.delegates = {
      hand: hand.delegate,
      face: face.delegate,
      segmenter: seg.delegate
    };

    const initMs = performance.now() - t0;
    return { delegates: this.delegates, initMs };
  }

  updateConfig(next: TrackerConfig): void {
    this.config = {
      ...this.config,
      ...next
    };
  }

  async process(
    source: ImageBitmap | HTMLCanvasElement | HTMLVideoElement,
    timestampMs: number,
    srcWidth: number,
    srcHeight: number
  ): Promise<EngineTickOutput> {
    if (!this.handLandmarker || !this.faceLandmarker || !this.segmenter) {
      throw new Error('TrackingEngine not initialized');
    }

    const tStart = performance.now();
    // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps.
    const ts = timestampMs > this.lastTimestamp ? timestampMs : this.lastTimestamp + 1;
    this.lastTimestamp = ts;
    const tSec = ts / 1000;

    const idx = this.frameIndex++;
    const runFace = !this.config.alternateFrames || idx % 2 === 0;
    const runSeg =
      this.config.enableMask && (!this.config.alternateFrames || idx % 2 === 1);

    let handMs = 0;
    let faceMs = 0;
    let segMs = 0;
    let smoothMs = 0;
    let maskBitmap: ImageBitmap | null = null;

    // 1. HandLandmarker (2 hands) — runs every tracking frame for snappy gestures.
    const th0 = performance.now();
    const handRaw = this.handLandmarker.detectForVideo(source, ts);
    handMs = performance.now() - th0;

    const ts0 = performance.now();
    const hands: TrackedHand[] = [];
    const seenKeys = new Set<string>();
    const rawList = handRaw.landmarks ?? [];
    for (let i = 0; i < rawList.length; i++) {
      const cat = handRaw.handedness?.[i]?.[0];
      const label =
        cat?.categoryName === 'Left' || cat?.categoryName === 'Right'
          ? cat.categoryName
          : 'Unknown';
      const filterKey =
        label === 'Left' || label === 'Right'
          ? label
          : i === 0
            ? 'slot0'
            : 'slot1';
      seenKeys.add(filterKey);

      const smoothed = this.handFilters[filterKey].filter(rawList[i].map(toPoint3D), tSec);
      const palm = midpoint(smoothed, PALM_INDICES);
      hands.push({
        handedness: label,
        score: cat?.score ?? 1,
        landmarks: smoothed,
        palm
      });
    }
    for (const key of ['Left', 'Right', 'slot0', 'slot1'] as const) {
      if (!seenKeys.has(key)) this.handFilters[key].reset();
    }
    smoothMs += performance.now() - ts0;

    // 2. FaceLandmarker (alternate frames) — eyes, head direction, key landmarks.
    if (runFace) {
      const tf0 = performance.now();
      const faceRaw = this.faceLandmarker.detectForVideo(source, ts);
      faceMs = performance.now() - tf0;

      const tfs0 = performance.now();
      const faceLms = faceRaw.faceLandmarks?.[0];
      if (faceLms && faceLms.length > 0) {
        const smoothed = this.faceFilter.filter(faceLms.map(toPoint3D), tSec);
        const leftEye = midpoint(smoothed, LEFT_EYE_CORNERS);
        const rightEye = midpoint(smoothed, RIGHT_EYE_CORNERS);
        this.lastFaceDetected = true;
        this.lastEyes = {
          left: leftEye,
          right: rightEye,
          center: {
            x: (leftEye.x + rightEye.x) / 2,
            y: (leftEye.y + rightEye.y) / 2
          }
        };
        this.lastFaceLandmarks = smoothed;

        const mat = faceRaw.facialTransformationMatrixes?.[0]?.data;
        const headRaw = extractHeadDirection(mat);
        if (headRaw) {
          this.lastHeadDir = {
            yaw: this.yawFilter.filter(headRaw.yaw, tSec),
            pitch: this.pitchFilter.filter(headRaw.pitch, tSec),
            roll: this.rollFilter.filter(headRaw.roll, tSec)
          };
        }
      } else {
        this.lastFaceDetected = false;
        this.lastEyes = null;
        this.lastHeadDir = null;
        this.lastFaceLandmarks = null;
        this.faceFilter.reset();
        this.yawFilter.reset();
        this.pitchFilter.reset();
        this.rollFilter.reset();
      }
      smoothMs += performance.now() - tfs0;
    }

    // 3. ImageSegmenter (alternate frames, interleaved with face) — feathered temporal mask.
    if (runSeg) {
      const tg0 = performance.now();
      const segResult = this.segmenter.segmentForVideo(source, ts);
      segMs = performance.now() - tg0;

      try {
        const masks = segResult.confidenceMasks;
        if (masks && masks.length > 0) {
          // Selfie segmenter outputs background at index 0 (1-mask) or foreground at index 1.
          const personMask = masks.length > 1 ? masks[1] : masks[0];
          const w = personMask.width;
          const h = personMask.height;
          const data = personMask.getAsFloat32Array();
          const tms0 = performance.now();
          const out = await this.maskSmoother.update(
            data,
            w,
            h,
            this.config.maskAlpha,
            this.config.maskFeatherPx
          );
          smoothMs += performance.now() - tms0;
          maskBitmap = out.bitmap;
          this.lastMaskBounds = out.bounds;
          this.hasMaskEver = true;
        }
      } finally {
        segResult.confidenceMasks?.forEach((m) => m.close());
        segResult.categoryMask?.close();
      }
    }

    const totalMs = performance.now() - tStart;
    this.fpsFrames++;
    if (this.lastFpsAt === 0) {
      this.lastFpsAt = tStart;
    } else if (tStart - this.lastFpsAt >= 400) {
      this.smoothedFps = (this.fpsFrames * 1000) / (tStart - this.lastFpsAt);
      this.fpsFrames = 0;
      this.lastFpsAt = tStart;
    }

    const result: TrackingResult = {
      timestamp: ts,
      frameIndex: idx,
      width: srcWidth,
      height: srcHeight,
      hands,
      faceDetected: this.lastFaceDetected,
      eyes: this.lastEyes,
      headDirection: this.lastHeadDir,
      faceLandmarks: this.lastFaceLandmarks,
      bodyBounds: this.lastMaskBounds ?? fallbackBoundsFromFace(this.lastEyes),
      hasMask: this.hasMaskEver,
      timing: {
        handMs,
        faceMs,
        segMs,
        smoothMs,
        totalMs,
        fps: this.smoothedFps
      },
      delegates: this.delegates,
      ran: {
        hand: true,
        face: runFace,
        seg: runSeg
      }
    };

    return { result, maskBitmap };
  }

  getDelegates(): DelegateMap {
    return this.delegates;
  }

  dispose(): void {
    this.handLandmarker?.close();
    this.faceLandmarker?.close();
    this.segmenter?.close();
    this.handLandmarker = null;
    this.faceLandmarker = null;
    this.segmenter = null;
    this.maskSmoother.dispose();
  }
}
