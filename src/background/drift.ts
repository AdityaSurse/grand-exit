/* Background-only brightness matching & drift detection (camera moved / lighting changed).
 * Runs on a compact 128x72 thumbnail and ignores pixels inside the person mask so movement
 * in front of the camera never triggers false warnings.
 */

export const DRIFT_W = 128;
export const DRIFT_H = 72;

export interface PlateReference {
  width: number;
  height: number;
  rgb: Uint8ClampedArray;
  luma: Float32Array;
  meanR: number;
  meanG: number;
  meanB: number;
  meanLuma: number;
}

export interface DriftStatus {
  gainR: number;
  gainG: number;
  gainB: number;
  lumaDelta: number;
  bgCoverage: number;
  compensatedDiff: number;
  cameraMoved: boolean;
  lightingChanged: boolean;
  warning: string | null;
}

function lumaOf(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function buildPlateReference(plateCanvas: HTMLCanvasElement): PlateReference {
  const c = document.createElement('canvas');
  c.width = DRIFT_W;
  c.height = DRIFT_H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Unable to create plate reference context');

  ctx.drawImage(plateCanvas, 0, 0, DRIFT_W, DRIFT_H);
  const data = ctx.getImageData(0, 0, DRIFT_W, DRIFT_H).data;
  const n = DRIFT_W * DRIFT_H;
  const rgb = new Uint8ClampedArray(n * 3);
  const luma = new Float32Array(n);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const o = i * 3;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    rgb[o] = r;
    rgb[o + 1] = g;
    rgb[o + 2] = b;
    const l = lumaOf(r, g, b);
    luma[i] = l;
    sumR += r;
    sumG += g;
    sumB += b;
    sumL += l;
  }

  return {
    width: DRIFT_W,
    height: DRIFT_H,
    rgb,
    luma,
    meanR: sumR / n,
    meanG: sumG / n,
    meanB: sumB / n,
    meanLuma: sumL / n
  };
}

export class DriftMonitor {
  private readonly liveCanvas: HTMLCanvasElement;
  private readonly liveCtx: CanvasRenderingContext2D;
  private readonly maskCanvas: HTMLCanvasElement;
  private readonly maskCtx: CanvasRenderingContext2D;

  private smoothGainR = 1;
  private smoothGainG = 1;
  private smoothGainB = 1;
  private smoothLumaDelta = 0;

  private moveStreak = 0;
  private lightStreak = 0;
  private lastStatus: DriftStatus = {
    gainR: 1,
    gainG: 1,
    gainB: 1,
    lumaDelta: 0,
    bgCoverage: 1,
    compensatedDiff: 0,
    cameraMoved: false,
    lightingChanged: false,
    warning: null
  };

  constructor() {
    this.liveCanvas = document.createElement('canvas');
    this.liveCanvas.width = DRIFT_W;
    this.liveCanvas.height = DRIFT_H;
    const liveCtx = this.liveCanvas.getContext('2d', { willReadFrequently: true });
    if (!liveCtx) throw new Error('Unable to create drift live context');
    this.liveCtx = liveCtx;

    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = DRIFT_W;
    this.maskCanvas.height = DRIFT_H;
    const maskCtx = this.maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!maskCtx) throw new Error('Unable to create drift mask context');
    this.maskCtx = maskCtx;
  }

  reset(): void {
    this.smoothGainR = 1;
    this.smoothGainG = 1;
    this.smoothGainB = 1;
    this.smoothLumaDelta = 0;
    this.moveStreak = 0;
    this.lightStreak = 0;
    this.lastStatus = {
      gainR: 1,
      gainG: 1,
      gainB: 1,
      lumaDelta: 0,
      bgCoverage: 1,
      compensatedDiff: 0,
      cameraMoved: false,
      lightingChanged: false,
      warning: null
    };
  }

  getStatus(): DriftStatus {
    return this.lastStatus;
  }

  /**
   * Evaluates brightness match gains and background drift between the live video source and saved plate.
   */
  update(
    liveSource: CanvasImageSource,
    plateRef: PlateReference,
    maskBitmap: ImageBitmap | null
  ): DriftStatus {
    this.liveCtx.drawImage(liveSource, 0, 0, DRIFT_W, DRIFT_H);
    const liveData = this.liveCtx.getImageData(0, 0, DRIFT_W, DRIFT_H).data;

    let maskData: Uint8ClampedArray | null = null;
    if (maskBitmap) {
      this.maskCtx.clearRect(0, 0, DRIFT_W, DRIFT_H);
      this.maskCtx.drawImage(maskBitmap, 0, 0, DRIFT_W, DRIFT_H);
      maskData = this.maskCtx.getImageData(0, 0, DRIFT_W, DRIFT_H).data;
    }

    const n = DRIFT_W * DRIFT_H;
    let bgCount = 0;
    let liveR = 0;
    let liveG = 0;
    let liveB = 0;
    let liveL = 0;
    let plateR = 0;
    let plateG = 0;
    let plateB = 0;
    let plateL = 0;

    for (let i = 0; i < n; i++) {
      // Ignore foreground person and a soft halo so user movement never skews brightness/drift.
      if (maskData && maskData[i * 4 + 3] > 38) continue;

      const p = i * 4;
      const o = i * 3;
      const lr = liveData[p];
      const lg = liveData[p + 1];
      const lb = liveData[p + 2];
      const pr = plateRef.rgb[o];
      const pg = plateRef.rgb[o + 1];
      const pb = plateRef.rgb[o + 2];

      liveR += lr;
      liveG += lg;
      liveB += lb;
      liveL += lumaOf(lr, lg, lb);

      plateR += pr;
      plateG += pg;
      plateB += pb;
      plateL += plateRef.luma[i];
      bgCount++;
    }

    const bgCoverage = bgCount / n;
    if (bgCoverage < 0.22) {
      return this.lastStatus;
    }

    const avgLiveR = liveR / bgCount;
    const avgLiveG = liveG / bgCount;
    const avgLiveB = liveB / bgCount;
    const avgLiveL = liveL / bgCount;
    const avgPlateR = plateR / bgCount;
    const avgPlateG = plateG / bgCount;
    const avgPlateB = plateB / bgCount;
    const avgPlateL = plateL / bgCount;

    const rawGainR = avgPlateR > 8 ? clamp(avgLiveR / avgPlateR, 0.65, 1.55) : 1;
    const rawGainG = avgPlateG > 8 ? clamp(avgLiveG / avgPlateG, 0.65, 1.55) : 1;
    const rawGainB = avgPlateB > 8 ? clamp(avgLiveB / avgPlateB, 0.65, 1.55) : 1;
    const rawLumaDelta = avgLiveL - avgPlateL;

    // Gentle EMA so exposure compensation never flickers.
    const alpha = 0.25;
    this.smoothGainR += alpha * (rawGainR - this.smoothGainR);
    this.smoothGainG += alpha * (rawGainG - this.smoothGainG);
    this.smoothGainB += alpha * (rawGainB - this.smoothGainB);
    this.smoothLumaDelta += alpha * (rawLumaDelta - this.smoothLumaDelta);

    // Brightness-compensated mean absolute difference detects shifted edges (camera bump/move).
    let diffSum = 0;
    for (let i = 0; i < n; i++) {
      if (maskData && maskData[i * 4 + 3] > 38) continue;
      const p = i * 4;
      const o = i * 3;
      const rPred = clamp(plateRef.rgb[o] * rawGainR, 0, 255);
      const gPred = clamp(plateRef.rgb[o + 1] * rawGainG, 0, 255);
      const bPred = clamp(plateRef.rgb[o + 2] * rawGainB, 0, 255);
      diffSum +=
        (Math.abs(liveData[p] - rPred) +
          Math.abs(liveData[p + 1] - gPred) +
          Math.abs(liveData[p + 2] - bPred)) /
        3;
    }
    const compensatedDiff = diffSum / bgCount;

    const lumaRatio = avgPlateL > 8 ? avgLiveL / avgPlateL : 1;
    const lightHit = Math.abs(rawLumaDelta) > 20 || lumaRatio < 0.8 || lumaRatio > 1.25;
    const moveHit = compensatedDiff > 16.5;

    this.lightStreak = lightHit ? Math.min(5, this.lightStreak + 1) : Math.max(0, this.lightStreak - 1);
    this.moveStreak = moveHit ? Math.min(5, this.moveStreak + 1) : Math.max(0, this.moveStreak - 1);

    const lightingChanged = this.lightStreak >= 2;
    const cameraMoved = this.moveStreak >= 3;

    let warning: string | null = null;
    if (cameraMoved) {
      warning = 'Camera moved — retake the empty room for a clean vanish.';
    } else if (lightingChanged) {
      warning = 'Lighting changed — retake the empty room if edges show.';
    }

    this.lastStatus = {
      gainR: this.smoothGainR,
      gainG: this.smoothGainG,
      gainB: this.smoothGainB,
      lumaDelta: this.smoothLumaDelta,
      bgCoverage,
      compensatedDiff,
      cameraMoved,
      lightingChanged,
      warning
    };
    return this.lastStatus;
  }

  dispose(): void {
    this.liveCanvas.width = 0;
    this.liveCanvas.height = 0;
    this.maskCanvas.width = 0;
    this.maskCanvas.height = 0;
  }
}
