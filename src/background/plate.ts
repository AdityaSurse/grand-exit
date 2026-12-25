/* In-memory clean-room plate capture (Phase 5).
 * 3-second countdown -> sample ~30 frames -> reject if a person is still present -> per-pixel median.
 * Stored strictly in memory; never persisted to localStorage, chrome.storage, or disk.
 */

import type { TrackingResult } from '../tracking/types';
import { buildPlateReference, type PlateReference } from './drift';

export const DEFAULT_SAMPLE_COUNT = 30;
const MAX_PERSON_MASK_FRACTION = 0.04;
const COVERAGE_W = 128;
const COVERAGE_H = 72;

export type CaptureState = 'idle' | 'countdown' | 'sampling' | 'ready' | 'rejected';

export interface PersonCheckResult {
  present: boolean;
  reason: string | null;
  maskFraction: number;
}

const coverageCanvas = document.createElement('canvas');
coverageCanvas.width = COVERAGE_W;
coverageCanvas.height = COVERAGE_H;
const coverageCtx = coverageCanvas.getContext('2d', { willReadFrequently: true });

export function computeMaskCoverage(maskBitmap: ImageBitmap | null): number {
  if (!maskBitmap || !coverageCtx) return 0;
  coverageCtx.clearRect(0, 0, COVERAGE_W, COVERAGE_H);
  coverageCtx.drawImage(maskBitmap, 0, 0, COVERAGE_W, COVERAGE_H);
  const data = coverageCtx.getImageData(0, 0, COVERAGE_W, COVERAGE_H).data;
  const total = COVERAGE_W * COVERAGE_H;
  let fg = 0;
  for (let i = 0; i < total; i++) {
    if (data[i * 4 + 3] > 128) fg++;
  }
  return fg / total;
}

export function checkPersonInFrame(
  tracking: TrackingResult | null,
  maskBitmap: ImageBitmap | null
): PersonCheckResult {
  const maskFraction = computeMaskCoverage(maskBitmap);
  if (tracking?.faceDetected) {
    return {
      present: true,
      reason: 'Could not save: face still detected in frame. Step completely out and try again.',
      maskFraction
    };
  }
  if (tracking && tracking.hands.length > 0) {
    return {
      present: true,
      reason: 'Could not save: hand still visible in frame. Step completely out and try again.',
      maskFraction
    };
  }
  if (maskFraction > MAX_PERSON_MASK_FRACTION) {
    return {
      present: true,
      reason: `Could not save: person still in frame (${Math.round(maskFraction * 100)}%). Step out and try again.`,
      maskFraction
    };
  }
  return { present: false, reason: null, maskFraction };
}

/** Fast in-place median of a small Uint8 array using insertion sort (optimal for ~30 samples). */
function medianUint8(buf: Uint8Array, count: number): number {
  for (let i = 1; i < count; i++) {
    const key = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  const mid = count >> 1;
  return (count & 1) === 1 ? buf[mid] : ((buf[mid - 1] + buf[mid]) >> 1);
}

/** Computes exact per-pixel RGB median across collected ImageData buffers. */
export function computeMedianFrame(
  samples: readonly Uint8ClampedArray[],
  width: number,
  height: number
): ImageData {
  const count = samples.length;
  const pixels = width * height;
  const out = new Uint8ClampedArray(pixels * 4);
  const scratch = new Uint8Array(count);

  for (let i = 0; i < pixels; i++) {
    const p = i * 4;
    for (let ch = 0; ch < 3; ch++) {
      for (let s = 0; s < count; s++) {
        scratch[s] = samples[s][p + ch];
      }
      out[p + ch] = medianUint8(scratch, count);
    }
    out[p + 3] = 255;
  }

  return new ImageData(out, width, height);
}

export class RoomPlate {
  private readonly plateCanvas: HTMLCanvasElement;
  private readonly plateCtx: CanvasRenderingContext2D;
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D;

  private reference: PlateReference | null = null;
  private state: CaptureState = 'idle';
  private samples: Uint8ClampedArray[] = [];
  private targetSamples = DEFAULT_SAMPLE_COUNT;
  private width = 0;
  private height = 0;
  private countdownTimer: ReturnType<typeof setInterval> | null = null;
  private rejectReason: string | null = null;
  private onSaved?: () => void;
  private onRejected?: (reason: string) => void;
  private onCountdown?: (remaining: number) => void;
  private onProgress?: (collected: number, total: number) => void;

  constructor() {
    this.plateCanvas = document.createElement('canvas');
    const plateCtx = this.plateCanvas.getContext('2d');
    if (!plateCtx) throw new Error('Unable to create room plate canvas');
    this.plateCtx = plateCtx;

    this.sampleCanvas = document.createElement('canvas');
    const sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (!sampleCtx) throw new Error('Unable to create room sample canvas');
    this.sampleCtx = sampleCtx;
  }

  getState(): CaptureState {
    return this.state;
  }

  hasPlate(): boolean {
    return this.reference !== null;
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.reference ? this.plateCanvas : null;
  }

  getReference(): PlateReference | null {
    return this.reference;
  }

  getRejectReason(): string | null {
    return this.rejectReason;
  }

  startCapture(options: {
    sampleCount?: number;
    countdownSeconds?: number;
    onCountdown?: (remaining: number) => void;
    onProgress?: (collected: number, total: number) => void;
    onSaved?: () => void;
    onRejected?: (reason: string) => void;
  }): void {
    this.cancelCapture();
    this.targetSamples = options.sampleCount ?? DEFAULT_SAMPLE_COUNT;
    this.samples = [];
    this.rejectReason = null;
    this.onCountdown = options.onCountdown;
    this.onProgress = options.onProgress;
    this.onSaved = options.onSaved;
    this.onRejected = options.onRejected;

    let remaining = options.countdownSeconds ?? 3;
    this.state = 'countdown';
    this.onCountdown?.(remaining);

    this.countdownTimer = setInterval(() => {
      remaining--;
      if (remaining > 0) {
        this.onCountdown?.(remaining);
        return;
      }
      this.clearTimer();
      this.state = 'sampling';
      this.onCountdown?.(0);
    }, 1000);
  }

  /**
   * Feeds an incoming camera frame during the sampling window.
   * Refuses and aborts capture immediately if a person is detected in the frame.
   */
  ingestFrame(
    source: CanvasImageSource,
    width: number,
    height: number,
    tracking: TrackingResult | null,
    maskBitmap: ImageBitmap | null
  ): boolean {
    if (this.state !== 'sampling') return false;

    const check = checkPersonInFrame(tracking, maskBitmap);
    if (check.present) {
      const reason = check.reason ?? 'Person still in frame — step out and try again.';
      this.state = 'rejected';
      this.rejectReason = reason;
      this.samples = [];
      this.onRejected?.(reason);
      return false;
    }

    if (this.samples.length === 0) {
      this.width = width;
      this.height = height;
      this.sampleCanvas.width = width;
      this.sampleCanvas.height = height;
    }

    if (width !== this.width || height !== this.height) {
      // Restart sampling if camera resolution changed mid-capture.
      this.width = width;
      this.height = height;
      this.sampleCanvas.width = width;
      this.sampleCanvas.height = height;
      this.samples = [];
    }

    this.sampleCtx.drawImage(source, 0, 0, width, height);
    const frame = this.sampleCtx.getImageData(0, 0, width, height);
    this.samples.push(frame.data);
    this.onProgress?.(this.samples.length, this.targetSamples);

    if (this.samples.length >= this.targetSamples) {
      const median = computeMedianFrame(this.samples, width, height);
      this.plateCanvas.width = width;
      this.plateCanvas.height = height;
      this.plateCtx.putImageData(median, 0, 0);
      this.reference = buildPlateReference(this.plateCanvas);
      this.samples = [];
      this.state = 'ready';
      this.onSaved?.();
      return true;
    }
    return false;
  }

  private clearTimer(): void {
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  cancelCapture(): void {
    this.clearTimer();
    this.samples = [];
    if (this.state === 'countdown' || this.state === 'sampling') {
      this.state = this.reference ? 'ready' : 'idle';
    }
  }

  /** Clears the saved room completely from memory. */
  clear(): void {
    this.clearTimer();
    this.samples = [];
    this.reference = null;
    this.rejectReason = null;
    this.width = 0;
    this.height = 0;
    this.plateCanvas.width = 0;
    this.plateCanvas.height = 0;
    this.sampleCanvas.width = 0;
    this.sampleCanvas.height = 0;
    this.state = 'idle';
  }
}
