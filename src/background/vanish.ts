/* Dilated-mask, brightness-matched room vanish compositor (Phase 5).
 * vanish(ctx, liveSource, plateCanvas, maskBitmap, amount, width, height, gains)
 * Smoothly replaces the person (plus halo/hair/shadow margin) with the saved empty room.
 */

export interface BrightnessGains {
  gainR: number;
  gainG: number;
  gainB: number;
}

const IDENTITY_GAINS: BrightnessGains = { gainR: 1, gainG: 1, gainB: 1 };

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// 12 radial stamp offsets expand the segmentation mask evenly to swallow stray hair & dark outlines.
const DILATION_DIRS: readonly (readonly [number, number])[] = Array.from({ length: 12 }, (_, i) => {
  const a = (i * Math.PI * 2) / 12;
  return [Math.cos(a), Math.sin(a)] as const;
});

export class RoomVanisher {
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly patchCanvas: HTMLCanvasElement;
  private readonly patchCtx: CanvasRenderingContext2D;
  private readonly matchedCanvas: HTMLCanvasElement;
  private readonly matchedCtx: CanvasRenderingContext2D;

  constructor() {
    this.maskCanvas = document.createElement('canvas');
    const maskCtx = this.maskCanvas.getContext('2d');
    if (!maskCtx) throw new Error('Unable to create vanish mask context');
    this.maskCtx = maskCtx;

    this.patchCanvas = document.createElement('canvas');
    const patchCtx = this.patchCanvas.getContext('2d');
    if (!patchCtx) throw new Error('Unable to create vanish patch context');
    this.patchCtx = patchCtx;

    this.matchedCanvas = document.createElement('canvas');
    const matchedCtx = this.matchedCanvas.getContext('2d');
    if (!matchedCtx) throw new Error('Unable to create vanish plate context');
    this.matchedCtx = matchedCtx;
  }

  private ensureSize(w: number, h: number): void {
    // Work mask dilation at half-res for speed; bilinear upscale keeps edges silky smooth.
    const mw = Math.max(1, Math.round(w * 0.5));
    const mh = Math.max(1, Math.round(h * 0.5));
    if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
      this.maskCanvas.width = mw;
      this.maskCanvas.height = mh;
    }
    if (this.patchCanvas.width !== w || this.patchCanvas.height !== h) {
      this.patchCanvas.width = w;
      this.patchCanvas.height = h;
    }
    if (this.matchedCanvas.width !== w || this.matchedCanvas.height !== h) {
      this.matchedCanvas.width = w;
      this.matchedCanvas.height = h;
    }
  }

  private renderBrightnessMatchedPlate(
    plateCanvas: HTMLCanvasElement,
    w: number,
    h: number,
    gains: BrightnessGains
  ): HTMLCanvasElement {
    const avgGain = (gains.gainR + gains.gainG + gains.gainB) / 3;
    if (Math.abs(avgGain - 1) < 0.015) {
      return plateCanvas;
    }

    const ctx = this.matchedCtx;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = `brightness(${avgGain.toFixed(3)})`;
    ctx.drawImage(plateCanvas, 0, 0, w, h);
    ctx.filter = 'none';

    // Subtle white-balance tint correction if R/G/B shifted unevenly (e.g., warm sunbeam vs monitor glow).
    const maxChDiff = Math.max(
      Math.abs(gains.gainR - avgGain),
      Math.abs(gains.gainG - avgGain),
      Math.abs(gains.gainB - avgGain)
    );
    if (maxChDiff > 0.03) {
      const r = Math.min(255, Math.max(0, Math.round(128 * (gains.gainR / avgGain))));
      const g = Math.min(255, Math.max(0, Math.round(128 * (gains.gainG / avgGain))));
      const b = Math.min(255, Math.max(0, Math.round(128 * (gains.gainB / avgGain))));
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = Math.min(0.45, maxChDiff * 2.5);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    return this.matchedCanvas;
  }

  /**
   * Returns the brightness-matched room plate canvas ready to paint as the effect background.
   */
  getMatchedPlate(
    plateCanvas: HTMLCanvasElement,
    width: number,
    height: number,
    gains: BrightnessGains = IDENTITY_GAINS
  ): HTMLCanvasElement {
    this.ensureSize(width, height);
    return this.renderBrightnessMatchedPlate(plateCanvas, width, height, gains);
  }

  /**
   * Composites `amount` [0..1] of the brightness-matched saved room over the live frame
   * inside a dilated, feathered person mask so no outline, hair, or shadow edge remains.
   */
  vanish(
    ctx: CanvasRenderingContext2D,
    liveSource: CanvasImageSource,
    plateCanvas: HTMLCanvasElement,
    maskBitmap: ImageBitmap | null,
    amount: number,
    width: number,
    height: number,
    gains: BrightnessGains = IDENTITY_GAINS
  ): void {
    const a = clamp01(amount);
    this.ensureSize(width, height);

    const matched = this.renderBrightnessMatchedPlate(plateCanvas, width, height, gains);

    // At 0, pure live feed.
    if (a <= 0.001) {
      ctx.drawImage(liveSource, 0, 0, width, height);
      return;
    }

    // At 1 with no mask available, smoothly reveal the matched empty room.
    if (!maskBitmap) {
      ctx.drawImage(liveSource, 0, 0, width, height);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.drawImage(matched, 0, 0, width, height);
      ctx.restore();
      return;
    }

    // 1. Paint full live frame as the base so walls/lighting outside the person stay exact.
    ctx.drawImage(liveSource, 0, 0, width, height);

    // 2. Dilate the person mask at half resolution (swallows stray hair, outlines & shoulder shadows).
    const mw = this.maskCanvas.width;
    const mh = this.maskCanvas.height;
    const mctx = this.maskCtx;
    const dilateR = Math.max(5, Math.round(mh * 0.036));
    const featherPx = Math.max(4, Math.round(mh * 0.022));

    mctx.clearRect(0, 0, mw, mh);
    mctx.globalCompositeOperation = 'source-over';
    mctx.filter = 'none';
    mctx.drawImage(maskBitmap, 0, 0, mw, mh);

    // Inner ring + outer ring dilation with slight downward bias for cast shadows on chair/chest.
    for (const [dx, dy] of DILATION_DIRS) {
      mctx.drawImage(maskBitmap, dx * dilateR * 0.55, dy * dilateR * 0.55, mw, mh);
      mctx.drawImage(
        maskBitmap,
        dx * dilateR,
        dy * dilateR + (dy > 0 ? dilateR * 0.25 : 0),
        mw,
        mh
      );
    }

    // Soften dilated edge once via Gaussian blur directly into patchCanvas.
    const pctx = this.patchCtx;
    pctx.clearRect(0, 0, width, height);
    pctx.globalCompositeOperation = 'source-over';
    pctx.filter = `blur(${featherPx}px)`;
    pctx.drawImage(this.maskCanvas, 0, 0, width, height);
    pctx.filter = 'none';

    // Clip brightness-matched saved room into the dilated feathered person region.
    pctx.globalCompositeOperation = 'source-in';
    pctx.drawImage(matched, 0, 0, width, height);
    pctx.globalCompositeOperation = 'source-over';

    // 3. Blend the patched empty-room region over the live frame.
    ctx.save();
    ctx.globalAlpha = a;
    ctx.drawImage(this.patchCanvas, 0, 0, width, height);
    ctx.restore();
  }

  dispose(): void {
    this.maskCanvas.width = 0;
    this.maskCanvas.height = 0;
    this.patchCanvas.width = 0;
    this.patchCanvas.height = 0;
    this.matchedCanvas.width = 0;
    this.matchedCanvas.height = 0;
  }
}
