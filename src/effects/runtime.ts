/* Live-video effect runtime (Phase 7).
 * - Builds the ui-kit EffectState contract (cut, hand, hand2, eyes, body, tmp, stamp) from MediaPipe tracking
 * - Scales coordinates uniformly from any webcam resolution into the 960x540 space effects were tuned at
 * - Keeps cutout & anchors live while charging; freezes cutout on firing if the mask turns unstable
 * - Simplifies particles automatically when frame rate drops below 24 FPS
 */

import type { NormalizedBox, TrackingResult } from '../tracking/types';
import { EFFECTS, type EffectState } from './effects';
import type { PowerId } from './powers';

export const REF_W = 960;
export const REF_H = 540;

const DEFAULT_BODY = { x: 330, y: 116, w: 300, h: 424 };
const DEFAULT_HAND = { x: 640, y: 310 };
const DEFAULT_HAND2 = { x: 320, y: 420 };
const DEFAULT_EYES = { x: 480, y: 214 };

export function computeQualityFromFps(fps: number): number {
  if (fps <= 0 || fps >= 24) return 1;
  if (fps >= 18) return 0.7;
  return 0.48;
}

export function scaleBoundsToRef(
  box: NormalizedBox | null,
  refW = REF_W,
  refH = REF_H
): { x: number; y: number; w: number; h: number } {
  if (!box || box.w <= 0 || box.h <= 0) {
    return { ...DEFAULT_BODY };
  }
  return {
    x: box.x * refW,
    y: box.y * refH,
    w: box.w * refW,
    h: box.h * refH
  };
}

export function isMaskStable(
  prev: NormalizedBox | null,
  curr: NormalizedBox | null,
  hasMaskBitmap: boolean
): boolean {
  if (!hasMaskBitmap || !curr) return false;
  if (!prev) return true;
  const prevArea = prev.w * prev.h;
  const currArea = curr.w * curr.h;
  if (prevArea < 0.01) return currArea >= 0.01;
  const areaRatio = currArea / prevArea;
  if (areaRatio < 0.65 || areaRatio > 1.55) return false;
  const prevCx = prev.x + prev.w / 2;
  const currCx = curr.x + curr.w / 2;
  if (Math.abs(currCx - prevCx) > 0.16) return false;
  return true;
}

export class EffectRunner {
  private readonly liveCutCanvas: HTMLCanvasElement;
  private readonly liveCutCtx: CanvasRenderingContext2D;
  private readonly frozenCutCanvas: HTMLCanvasElement;
  private readonly frozenCutCtx: CanvasRenderingContext2D;
  private readonly scratchCanvas: HTMLCanvasElement;
  private readonly scratchCtx: CanvasRenderingContext2D;

  private readonly state: EffectState;
  private stamp = 0;
  private cutoutFrozen = false;
  private prevMaskBounds: NormalizedBox | null = null;
  private lastFireAt = 0;
  private frameCounter = 0;
  private fpsSampleStart = 0;
  private measuredFps = 30;
  private qualityMode: 'auto' | 'high' | 'low' = 'auto';
  private readonly circleTrail: Array<{ t: number; x: number; y: number }> = [];
  private readonly delayRing: HTMLCanvasElement[] = [];
  private delayRingHead = 0;
  private lastDelayPushAt = 0;
  private opticBurnStartedAt: number | null = null;
  private opticLensHoldMs = 0;
  private opticLastTickAt = 0;

  constructor() {
    this.liveCutCanvas = document.createElement('canvas');
    this.liveCutCanvas.width = REF_W;
    this.liveCutCanvas.height = REF_H;
    const liveCutCtx = this.liveCutCanvas.getContext('2d', { willReadFrequently: true });
    if (!liveCutCtx) throw new Error('Unable to create live cutout context');
    this.liveCutCtx = liveCutCtx;

    this.frozenCutCanvas = document.createElement('canvas');
    this.frozenCutCanvas.width = REF_W;
    this.frozenCutCanvas.height = REF_H;
    const frozenCutCtx = this.frozenCutCanvas.getContext('2d', { willReadFrequently: true });
    if (!frozenCutCtx) throw new Error('Unable to create frozen cutout context');
    this.frozenCutCtx = frozenCutCtx;

    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = REF_W;
    this.scratchCanvas.height = REF_H;
    const scratchCtx = this.scratchCanvas.getContext('2d');
    if (!scratchCtx) throw new Error('Unable to create effect scratch context');
    this.scratchCtx = scratchCtx;

    const scratch = this.scratchCtx;
    // Compact ring buffer (10 frames at ~480x270, pushed every ~60ms) powers delayed False copies.
    for (let i = 0; i < 10; i++) {
      const dc = document.createElement('canvas');
      dc.width = REF_W / 2;
      dc.height = REF_H / 2;
      this.delayRing.push(dc);
    }

    this.state = {
      W: REF_W,
      H: REF_H,
      cut: this.liveCutCanvas,
      hand: { ...DEFAULT_HAND },
      hand2: { ...DEFAULT_HAND2 },
      eyes: { ...DEFAULT_EYES },
      body: { ...DEFAULT_BODY },
      stamp: 0,
      quality: 1,
      tmp: () => {
        scratch.setTransform(1, 0, 0, 1, 0, 0);
        scratch.globalAlpha = 1;
        scratch.globalCompositeOperation = 'source-over';
        scratch.clearRect(0, 0, REF_W, REF_H);
        return scratch;
      }
    };
  }

  private updateCutout(source: CanvasImageSource, maskBitmap: ImageBitmap | null): void {
    const ctx = this.liveCutCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, REF_W, REF_H);

    if (maskBitmap) {
      ctx.drawImage(maskBitmap, 0, 0, REF_W, REF_H);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(source, 0, 0, REF_W, REF_H);
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.drawImage(source, 0, 0, REF_W, REF_H);
    }
  }

  private updateAnchors(tracking: TrackingResult | null): void {
    if (!tracking) return;

    if (tracking.eyes) {
      this.state.eyes = {
        x: tracking.eyes.center.x * REF_W,
        y: tracking.eyes.center.y * REF_H
      };
      this.state.leftEye = {
        x: tracking.eyes.left.x * REF_W,
        y: tracking.eyes.left.y * REF_H
      };
      this.state.rightEye = {
        x: tracking.eyes.right.x * REF_W,
        y: tracking.eyes.right.y * REF_H
      };
    }
    if (tracking.headDirection) {
      this.state.headDirection = tracking.headDirection;
    }

    if (tracking.bodyBounds) {
      this.state.body = scaleBoundsToRef(tracking.bodyBounds, REF_W, REF_H);
    }

    const hands = tracking.hands;
    if (hands.length >= 1) {
      const primary = hands.find((h) => h.handedness === 'Right') ?? hands[0];
      const secondary = hands.find((h) => h !== primary);
      this.state.hand = {
        x: primary.palm.x * REF_W,
        y: primary.palm.y * REF_H
      };
      if (secondary) {
        this.state.hand2 = {
          x: secondary.palm.x * REF_W,
          y: secondary.palm.y * REF_H
        };
      }

      // Record index fingertip trail (falling back to palm) so Spark portal opens where the circle was drawn.
      const tip = primary.landmarks[8] ?? primary.palm;
      const now = performance.now();
      this.circleTrail.push({ t: now, x: tip.x * REF_W, y: tip.y * REF_H });
      const cutoff = now - 1200;
      while (this.circleTrail.length > 0 && this.circleTrail[0].t < cutoff) {
        this.circleTrail.shift();
      }
    }
  }

  private pushDelayFrame(now: number): void {
    if (now - this.lastDelayPushAt < 60 || this.delayRing.length === 0) return;
    this.lastDelayPushAt = now;
    const slot = this.delayRing[this.delayRingHead];
    const ctx = slot.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, slot.width, slot.height);
    ctx.drawImage(this.liveCutCanvas, 0, 0, slot.width, slot.height);
    this.delayRingHead = (this.delayRingHead + 1) % this.delayRing.length;
    const n = this.delayRing.length;
    // Pick ~180ms behind (3 slots ago) and ~360ms behind (6 slots ago).
    const c1 = this.delayRing[(this.delayRingHead - 4 + n) % n];
    const c2 = this.delayRing[(this.delayRingHead - 7 + n) % n];
    this.state.delayedCuts = [c1, c2];
  }

  private capturePortalCircle(): void {
    if (this.circleTrail.length < 5) {
      this.state.portalCenter = { ...this.state.hand };
      this.state.portalRadius = 92;
      return;
    }
    let sx = 0;
    let sy = 0;
    for (const p of this.circleTrail) {
      sx += p.x;
      sy += p.y;
    }
    const cx = sx / this.circleTrail.length;
    const cy = sy / this.circleTrail.length;
    let rSum = 0;
    for (const p of this.circleTrail) {
      rSum += Math.hypot(p.x - cx, p.y - cy);
    }
    const rMean = rSum / this.circleTrail.length;
    this.state.portalCenter = { x: cx, y: cy };
    this.state.portalRadius = Math.max(62, Math.min(124, rMean));
  }

  /**
   * Keeps the live cutout and anchors warm while charging (never freezes before fire).
   */
  updateLive(
    source: CanvasImageSource,
    maskBitmap: ImageBitmap | null,
    tracking: TrackingResult | null
  ): void {
    this.updateCutout(source, maskBitmap);
    this.updateAnchors(tracking);
    this.capturePortalCircle();
    this.pushDelayFrame(performance.now());
    this.prevMaskBounds = tracking?.bodyBounds ?? this.prevMaskBounds;
  }

  /**
   * Call once when a power transitions to `firing`.
   * Increments `stamp` (so Ash snap resamples real pixels) and snapshots a clean cutout backup.
   */
  beginFire(
    source: CanvasImageSource,
    maskBitmap: ImageBitmap | null,
    tracking: TrackingResult | null
  ): void {
    this.stamp++;
    this.state.stamp = this.stamp;
    this.state._ash = 0;
    this.opticBurnStartedAt = null;
    this.opticLensHoldMs = 0;
    this.opticLastTickAt = performance.now();
    this.state.opticBurn = 0;
    this.cutoutFrozen = false;
    this.lastFireAt = performance.now();

    this.updateCutout(source, maskBitmap);
    this.updateAnchors(tracking);
    this.capturePortalCircle();

    this.frozenCutCtx.clearRect(0, 0, REF_W, REF_H);
    this.frozenCutCtx.drawImage(this.liveCutCanvas, 0, 0);
    // Seed empty delay slots on first fire so manual clicks never show blank side clones.
    if (!this.state.delayedCuts) {
      for (const slot of this.delayRing) {
        const ctx = slot.getContext('2d');
        ctx?.drawImage(this.liveCutCanvas, 0, 0, slot.width, slot.height);
      }
      this.state.delayedCuts = [this.delayRing[0], this.delayRing[1]];
    }
    this.extractMaskEdges();
    this.state.cut = this.liveCutCanvas;
  }

  private extractMaskEdges(): void {
    const step = 18;
    const data = this.liveCutCtx.getImageData(0, 0, REF_W, REF_H).data;
    const cx = this.state.body.x + this.state.body.w * 0.5;
    const cy = this.state.body.y + this.state.body.h * 0.55;
    const edges: Array<{ x: number; y: number; nx: number; ny: number }> = [];

    for (let y = step; y < REF_H - step; y += step) {
      for (let x = step; x < REF_W - step; x += step) {
        const a = data[(y * REF_W + x) * 4 + 3];
        if (a < 110) continue;
        // Boundary pixel if any cardinal neighbor is outside the person mask.
        const up = data[((y - step) * REF_W + x) * 4 + 3];
        const dn = data[((y + step) * REF_W + x) * 4 + 3];
        const lt = data[(y * REF_W + (x - step)) * 4 + 3];
        const rt = data[(y * REF_W + (x + step)) * 4 + 3];
        if (up < 80 || dn < 80 || lt < 80 || rt < 80) {
          const dx = x - cx;
          const dy = y - cy;
          const len = Math.max(1, Math.hypot(dx, dy));
          edges.push({ x, y, nx: dx / len, ny: dy / len });
        }
      }
    }

    // Evenly subsample up to 24 silhouette edge points for fast, balanced tendril distribution.
    if (edges.length <= 24) {
      this.state.maskEdges = edges;
      return;
    }
    const sampled: Array<{ x: number; y: number; nx: number; ny: number }> = [];
    for (let i = 0; i < 24; i++) {
      sampled.push(edges[Math.floor((i * edges.length) / 24)]);
    }
    this.state.maskEdges = sampled;
  }

  /**
   * Renders the active effect scaled cleanly from 960x540 into any output frame size.
   * Assumes `ctx` is already painted with the brightness-matched saved empty room plate.
   */
  render(
    ctx: CanvasRenderingContext2D,
    powerId: PowerId,
    t: number,
    source: CanvasImageSource,
    maskBitmap: ImageBitmap | null,
    tracking: TrackingResult | null,
    outWidth: number,
    outHeight: number,
    externalFps?: number
  ): void {
    const now = performance.now();
    this.frameCounter++;
    if (this.fpsSampleStart === 0) {
      this.fpsSampleStart = now;
    } else if (now - this.fpsSampleStart >= 400) {
      this.measuredFps = (this.frameCounter * 1000) / (now - this.fpsSampleStart);
      this.frameCounter = 0;
      this.fpsSampleStart = now;
    }

    const fps = externalFps && externalFps > 0 ? Math.min(this.measuredFps, externalFps) : this.measuredFps;
    this.state.quality =
      this.qualityMode === 'high'
        ? 1
        : this.qualityMode === 'low'
          ? 0.48
          : computeQualityFromFps(fps);

    // During firing, freeze cutout if mask turns unstable so person never flickers or disappears early.
    if (!this.cutoutFrozen) {
      const stable = isMaskStable(
        this.prevMaskBounds,
        tracking?.bodyBounds ?? null,
        Boolean(maskBitmap)
      );
      if (stable && t < 0.34) {
        this.updateCutout(source, maskBitmap);
        this.updateAnchors(tracking);
        this.frozenCutCtx.clearRect(0, 0, REF_W, REF_H);
        this.frozenCutCtx.drawImage(this.liveCutCanvas, 0, 0);
        this.state.cut = this.liveCutCanvas;
        this.prevMaskBounds = tracking?.bodyBounds ?? this.prevMaskBounds;
      } else if (now - this.lastFireAt > 60) {
        this.cutoutFrozen = true;
        this.state.cut = this.frozenCutCanvas;
      }
    } else {
      this.state.cut = this.frozenCutCanvas;
    }

    // Keep face eyes and head direction live throughout firing so Optic beam follows head smoothly.
    // Also keep delayed live video clones updated for False copies while visible.
    if (powerId === 'copies' && t < 0.72 && maskBitmap) {
      this.updateCutout(source, maskBitmap);
      this.pushDelayFrame(now);
      this.state.cut = this.liveCutCanvas;
    }
    if (tracking) {
      if (tracking.eyes) {
        this.state.eyes = { x: tracking.eyes.center.x * REF_W, y: tracking.eyes.center.y * REF_H };
        this.state.leftEye = { x: tracking.eyes.left.x * REF_W, y: tracking.eyes.left.y * REF_H };
        this.state.rightEye = { x: tracking.eyes.right.x * REF_W, y: tracking.eyes.right.y * REF_H };
      }
      if (tracking.headDirection) {
        this.state.headDirection = tracking.headDirection;
      }
    }

    // Track looking-at-lens latch for Optic burn: only burn white when looking at the camera lens.
    if (powerId === 'optic' && this.state.headDirection) {
      const dt = Math.max(0, Math.min(120, now - this.opticLastTickAt));
      this.opticLastTickAt = now;
      if (this.opticBurnStartedAt === null) {
        const lookingAtLens =
          Math.abs(this.state.headDirection.yaw) <= 13 &&
          Math.abs(this.state.headDirection.pitch) <= 13;
        if (lookingAtLens && t >= 0.28) {
          this.opticLensHoldMs += dt;
          if (this.opticLensHoldMs >= 160) {
            this.opticBurnStartedAt = now;
          }
        } else {
          this.opticLensHoldMs = Math.max(0, this.opticLensHoldMs - dt * 0.6);
        }
        this.state.opticBurn = 0;
      } else {
        this.state.opticBurn = Math.min(1, (now - this.opticBurnStartedAt) / 850);
      }
    }

    ctx.save();
    ctx.scale(outWidth / REF_W, outHeight / REF_H);
    EFFECTS[powerId](ctx, Math.max(0, Math.min(1, t)), this.state);
    ctx.restore();
  }

  setQualityMode(mode: 'auto' | 'high' | 'low'): void {
    this.qualityMode = mode;
  }

  getQuality(): number {
    return this.state.quality ?? 1;
  }

  getStamp(): number {
    return this.stamp;
  }

  isCutoutFrozen(): boolean {
    return this.cutoutFrozen;
  }

  hasOpticBurnStarted(): boolean {
    return this.opticBurnStartedAt !== null;
  }

  /** Releases transient particle caches and trails after an effect finishes or camera stops. */
  releaseTransientMemory(): void {
    this.state._ash = 0;
    this.state.maskEdges = undefined;
    this.circleTrail.length = 0;
    this.cutoutFrozen = false;
    this.opticBurnStartedAt = null;
    this.opticLensHoldMs = 0;
  }

  dispose(): void {
    this.liveCutCanvas.width = 0;
    this.liveCutCanvas.height = 0;
    this.frozenCutCanvas.width = 0;
    this.frozenCutCanvas.height = 0;
    this.scratchCanvas.width = 0;
    this.scratchCanvas.height = 0;
    for (const dc of this.delayRing) {
      dc.width = 0;
      dc.height = 0;
    }
    this.delayRing.length = 0;
  }
}
