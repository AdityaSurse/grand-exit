/* Practice page debug overlay renderer: person mask, body bounds, hand skeletons,
 * eyes, head direction vector, FPS, delegates, and per-stage timings.
 */

import type { TrackingResult } from './types';

const HAND_CONNECTIONS: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17]
];

export interface DebugOverlayOptions {
  showMask: boolean;
  showLandmarks: boolean;
  showHud: boolean;
}

const maskTintCanvas = document.createElement('canvas');
const maskTintCtx = maskTintCanvas.getContext('2d');

function drawTintedMask(
  ctx: CanvasRenderingContext2D,
  maskBitmap: ImageBitmap,
  w: number,
  h: number
): void {
  if (!maskTintCtx) return;
  if (maskTintCanvas.width !== maskBitmap.width || maskTintCanvas.height !== maskBitmap.height) {
    maskTintCanvas.width = maskBitmap.width;
    maskTintCanvas.height = maskBitmap.height;
  }
  maskTintCtx.clearRect(0, 0, maskTintCanvas.width, maskTintCanvas.height);
  maskTintCtx.globalCompositeOperation = 'source-over';
  maskTintCtx.drawImage(maskBitmap, 0, 0);
  maskTintCtx.globalCompositeOperation = 'source-in';
  maskTintCtx.fillStyle = 'rgba(125, 240, 58, 0.28)';
  maskTintCtx.fillRect(0, 0, maskTintCanvas.width, maskTintCanvas.height);
  maskTintCtx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.drawImage(maskTintCanvas, 0, 0, w, h);
  ctx.restore();
}

export function drawDebugOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  result: TrackingResult | null,
  maskBitmap: ImageBitmap | null,
  options: DebugOverlayOptions
): void {
  if (!result) return;

  if (options.showMask && maskBitmap) {
    drawTintedMask(ctx, maskBitmap, width, height);
  }

  if (options.showLandmarks) {
    ctx.save();

    // Body bounds
    if (result.bodyBounds) {
      const b = result.bodyBounds;
      ctx.strokeStyle = 'rgba(255, 212, 0, 0.75)';
      ctx.lineWidth = Math.max(1.5, height * 0.0025);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(b.x * width, b.y * height, b.w * width, b.h * height);
      ctx.setLineDash([]);
    }

    // Face eyes & head direction arrow
    if (result.eyes) {
      const { left, right, center } = result.eyes;
      ctx.fillStyle = '#4fb4ff';
      for (const p of [left, right]) {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(center.x * width, center.y * height, 3.5, 0, Math.PI * 2);
      ctx.fill();

      if (result.headDirection) {
        const { yaw, pitch } = result.headDirection;
        const len = Math.max(50, height * 0.14);
        const dx = Math.sin((yaw * Math.PI) / 180) * len;
        const dy = Math.sin((pitch * Math.PI) / 180) * len;
        ctx.strokeStyle = '#ffd400';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(center.x * width, center.y * height);
        ctx.lineTo(center.x * width + dx, center.y * height + dy);
        ctx.stroke();
      }
    }

    // Key face silhouette dots (sampled every 4th point for readability)
    if (result.faceLandmarks) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      for (let i = 0; i < result.faceLandmarks.length; i += 4) {
        const p = result.faceLandmarks[i];
        ctx.fillRect(p.x * width - 1, p.y * height - 1, 2, 2);
      }
    }

    // Both hands: bones + 21 landmarks
    for (const hand of result.hands) {
      const color = hand.handedness === 'Left' ? '#7df03a' : '#ff4d9a';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        const pa = hand.landmarks[a];
        const pb = hand.landmarks[b];
        if (!pa || !pb) continue;
        ctx.moveTo(pa.x * width, pa.y * height);
        ctx.lineTo(pb.x * width, pb.y * height);
      }
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      for (const p of hand.landmarks) {
        ctx.beginPath();
        ctx.arc(p.x * width, p.y * height, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Palm center
      ctx.strokeStyle = '#14110f';
      ctx.lineWidth = 2;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(hand.palm.x * width, hand.palm.y * height, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  if (options.showHud) {
    const t = result.timing;
    const d = result.delegates;
    const headStr = result.headDirection
      ? `yaw ${result.headDirection.yaw.toFixed(0)}° pitch ${result.headDirection.pitch.toFixed(0)}° roll ${result.headDirection.roll.toFixed(0)}°`
      : 'no face';
    const lines = [
      `TRACK ${t.fps.toFixed(1)} FPS | ${result.width}x${result.height}`,
      `total ${t.totalMs.toFixed(1)}ms | hand ${t.handMs.toFixed(1)} (${d.hand}) | face ${t.faceMs.toFixed(1)} (${d.face}) | seg ${t.segMs.toFixed(1)} (${d.segmenter}) | smooth ${t.smoothMs.toFixed(1)}`,
      `hands: ${result.hands.length} | ${headStr} | mask: ${result.hasMask ? 'on' : 'wait'}`
    ];

    const pad = 10;
    const fontSize = Math.max(12, Math.round(height * 0.02));
    const lh = fontSize * 1.38;
    ctx.save();
    ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
    const boxH = lines.length * lh + pad * 1.4;
    ctx.fillStyle = 'rgba(20, 17, 15, 0.78)';
    ctx.beginPath();
    ctx.roundRect(12, 12, boxW, boxH, 8);
    ctx.fill();
    ctx.fillStyle = '#f3e9ff';
    lines.forEach((line, i) => {
      ctx.fillText(line, 12 + pad, 12 + pad * 0.7 + (i + 0.8) * lh);
    });
    ctx.restore();
  }
}
