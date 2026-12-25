/* Bounded motion-history buffer for trajectory gestures:
 * circle (portal), swipe (slash), snap (ash), flick (copies), toss (smoke), smile (cards), shake (blur).
 */

import type { Point2D, TrackedHand, TrackingResult } from '../tracking/types';
import { clamp01, handScale, LM, rangeScore, thumbMiddlePinchDist } from './geometry';

export interface HandSample {
  t: number;
  palm: Point2D;
  indexTip: Point2D;
  middleTip: Point2D;
  thumbTip: Point2D;
  scale: number;
  pinchDist: number;
  handedness: 'Left' | 'Right' | 'Unknown';
}

export interface MotionSnapshot {
  t: number;
  hands: HandSample[];
}

export class MotionHistory {
  private readonly maxAgeMs: number;
  private readonly samples: MotionSnapshot[] = [];

  constructor(maxAgeMs = 1500) {
    this.maxAgeMs = maxAgeMs;
  }

  push(result: TrackingResult): void {
    const t = result.timestamp;
    const hands: HandSample[] = result.hands.map((h: TrackedHand) => ({
      t,
      palm: { x: h.palm.x, y: h.palm.y },
      indexTip: h.landmarks[LM.INDEX_TIP]
        ? { x: h.landmarks[LM.INDEX_TIP].x, y: h.landmarks[LM.INDEX_TIP].y }
        : { x: h.palm.x, y: h.palm.y },
      middleTip: h.landmarks[LM.MIDDLE_TIP]
        ? { x: h.landmarks[LM.MIDDLE_TIP].x, y: h.landmarks[LM.MIDDLE_TIP].y }
        : { x: h.palm.x, y: h.palm.y },
      thumbTip: h.landmarks[LM.THUMB_TIP]
        ? { x: h.landmarks[LM.THUMB_TIP].x, y: h.landmarks[LM.THUMB_TIP].y }
        : { x: h.palm.x, y: h.palm.y },
      scale: handScale(h),
      pinchDist: thumbMiddlePinchDist(h),
      handedness: h.handedness
    }));

    this.samples.push({ t, hands });
    this.prune(t);
  }

  private prune(now: number): void {
    const cutoff = now - this.maxAgeMs;
    while (this.samples.length > 0 && this.samples[0].t < cutoff) {
      this.samples.shift();
    }
  }

  recent(now: number, windowMs: number): MotionSnapshot[] {
    const cutoff = now - windowMs;
    return this.samples.filter((s) => s.t >= cutoff && s.t <= now);
  }

  /** Extracts per-hand track matching handedness (or nearest index fallback when Unknown). */
  handTrack(
    now: number,
    windowMs: number,
    handedness: 'Left' | 'Right' | 'Any',
    fallbackSlot = 0
  ): HandSample[] {
    const window = this.recent(now, windowMs);
    const out: HandSample[] = [];
    for (const snap of window) {
      let match: HandSample | undefined;
      if (handedness === 'Any') {
        match = snap.hands[fallbackSlot] ?? snap.hands[0];
      } else {
        match = snap.hands.find((h) => h.handedness === handedness);
        if (!match && snap.hands.length === 1 && fallbackSlot === 0) {
          match = snap.hands[0];
        }
      }
      if (match) out.push(match);
    }
    return out;
  }

  clear(): void {
    this.samples.length = 0;
  }
}

/** Measures how circular a point trajectory is (angular sweep + consistent radius). */
export function circleTrajectoryScore(points: readonly Point2D[], minRadius = 0.032): number {
  if (points.length < 7) return 0;

  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;

  let rSum = 0;
  const radii: number[] = [];
  for (const p of points) {
    const r = Math.hypot(p.x - cx, p.y - cy);
    radii.push(r);
    rSum += r;
  }
  const rMean = rSum / points.length;
  if (rMean < minRadius) return 0;

  let varSum = 0;
  for (const r of radii) varSum += (r - rMean) ** 2;
  const stdRatio = Math.sqrt(varSum / points.length) / rMean;

  let totalAngle = 0;
  for (let i = 1; i < points.length; i++) {
    const a0 = Math.atan2(points[i - 1].y - cy, points[i - 1].x - cx);
    const a1 = Math.atan2(points[i].y - cy, points[i].x - cx);
    let d = a1 - a0;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    totalAngle += d;
  }

  const sweepScore = rangeScore(Math.abs(totalAngle), Math.PI * 1.15, Math.PI * 1.9);
  const roundness = 1 - rangeScore(stdRatio, 0.25, 0.65);
  return clamp01(sweepScore * roundness);
}

/** Counts rapid direction reversals along X or Y (for fast shake detection). */
export function oscillationScore(points: readonly Point2D[], minAmp = 0.014): number {
  if (points.length < 5) return 0;
  let flipsX = 0;
  let flipsY = 0;
  let lastDx = 0;
  let lastDy = 0;

  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    if (Math.abs(dx) >= minAmp) {
      if (lastDx !== 0 && Math.sign(dx) !== Math.sign(lastDx)) flipsX++;
      lastDx = dx;
    }
    if (Math.abs(dy) >= minAmp) {
      if (lastDy !== 0 && Math.sign(dy) !== Math.sign(lastDy)) flipsY++;
      lastDy = dy;
    }
  }

  return rangeScore(Math.max(flipsX, flipsY), 1.5, 4);
}
