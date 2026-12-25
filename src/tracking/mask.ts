/* Temporally smoothed, feathered person mask generator + body bounds extractor. */

import type { NormalizedBox } from './types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export interface MaskOutput {
  bitmap: ImageBitmap;
  bounds: NormalizedBox | null;
}

export class MaskSmoother {
  private width = 0;
  private height = 0;
  private ema: Float32Array | null = null;
  private rawCanvas: HTMLCanvasElement;
  private rawCtx: CanvasRenderingContext2D;
  private outCanvas: HTMLCanvasElement;
  private outCtx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private lastBounds: NormalizedBox | null = null;

  constructor() {
    this.rawCanvas = document.createElement('canvas');
    const rawCtx = this.rawCanvas.getContext('2d', { willReadFrequently: false });
    if (!rawCtx) throw new Error('Unable to create mask raw 2D context');
    this.rawCtx = rawCtx;

    this.outCanvas = document.createElement('canvas');
    const outCtx = this.outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Unable to create mask output 2D context');
    this.outCtx = outCtx;
  }

  private ensureSize(w: number, h: number): void {
    if (this.width === w && this.height === h && this.ema && this.imageData) return;
    this.width = w;
    this.height = h;
    this.ema = new Float32Array(w * h);
    this.rawCanvas.width = w;
    this.rawCanvas.height = h;
    this.outCanvas.width = w;
    this.outCanvas.height = h;
    this.imageData = this.rawCtx.createImageData(w, h);
  }

  /**
   * Smooths a float confidence mask [0..1], feathers the edges, computes body bounds,
   * and returns a transferable ImageBitmap mask (white RGB, smoothed confidence alpha).
   */
  async update(
    confidence: Float32Array,
    w: number,
    h: number,
    alpha = 0.45,
    featherPx = 1.5
  ): Promise<MaskOutput> {
    this.ensureSize(w, h);
    const ema = this.ema!;
    const data = this.imageData!.data;
    const total = w * h;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;

    const baseAlpha = clamp01(alpha);
    const fastAlpha = Math.min(0.92, baseAlpha * 1.9);

    for (let i = 0; i < total; i++) {
      const curr = clamp01(confidence[i] ?? 0);
      const prev = ema[i];
      const diff = Math.abs(curr - prev);
      // Motion-adaptive blending reduces ghosting on moving hands while smoothing static edges.
      const k = diff > 0.25 ? fastAlpha : baseAlpha;
      const next = prev === 0 && curr > 0.65 ? curr * 0.8 : prev + k * (curr - prev);
      ema[i] = next;

      // Soft threshold curve gives crisp body core with smooth transition band.
      const shaped = next < 0.22 ? 0 : next > 0.78 ? 1 : (next - 0.22) / 0.56;
      const p = i * 4;
      data[p] = 255;
      data[p + 1] = 255;
      data[p + 2] = 255;
      data[p + 3] = (shaped * 255) | 0;

      if (shaped > 0.5) {
        const y = (i / w) | 0;
        const x = i - y * w;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    this.rawCtx.putImageData(this.imageData!, 0, 0);
    this.outCtx.clearRect(0, 0, w, h);
    this.outCtx.filter = featherPx > 0 ? `blur(${featherPx}px)` : 'none';
    this.outCtx.drawImage(this.rawCanvas, 0, 0);
    this.outCtx.filter = 'none';

    if (maxX >= minX && maxY >= minY) {
      this.lastBounds = {
        x: minX / w,
        y: minY / h,
        w: (maxX - minX + 1) / w,
        h: (maxY - minY + 1) / h
      };
    } else {
      this.lastBounds = null;
    }

    const bitmap = await createImageBitmap(this.outCanvas);
    return { bitmap, bounds: this.lastBounds };
  }

  getBounds(): NormalizedBox | null {
    return this.lastBounds;
  }

  reset(): void {
    this.ema?.fill(0);
    this.lastBounds = null;
  }

  dispose(): void {
    this.ema = null;
    this.imageData = null;
    this.rawCanvas.width = 0;
    this.rawCanvas.height = 0;
    this.outCanvas.width = 0;
    this.outCanvas.height = 0;
  }
}
