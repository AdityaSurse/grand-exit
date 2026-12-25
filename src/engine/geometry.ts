/* Normalized landmark geometry helpers for gesture detection (Phase 6).
 * All distances are normalized by hand size (wrist->middle MCP) or face size (inter-ocular distance)
 * so detectors behave identically regardless of distance from the webcam.
 */

import type { Point2D, Point3D, TrackedHand, TrackingResult } from '../tracking/types';

// Standard MediaPipe 21-point hand landmark indices.
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20
} as const;

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function rangeScore(value: number, low: number, high: number): number {
  if (high === low) return value >= high ? 1 : 0;
  return clamp01((value - low) / (high - low));
}

export function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function dist3D(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Robust rotation-invariant hand size: distance from wrist to middle MCP. */
export function handScale(hand: TrackedHand): number {
  const w = hand.landmarks[LM.WRIST];
  const m = hand.landmarks[LM.MIDDLE_MCP];
  if (!w || !m) return 0.08;
  return Math.max(0.025, dist2D(w, m));
}

/** Robust face size: inter-ocular distance, falling back to body bounds or default. */
export function faceScale(result: TrackingResult): number {
  if (result.eyes) {
    return Math.max(0.04, dist2D(result.eyes.left, result.eyes.right));
  }
  if (result.bodyBounds) {
    return Math.max(0.05, result.bodyBounds.w * 0.24);
  }
  return 0.1;
}

export interface TempleAnchors {
  left: Point2D;
  right: Point2D;
  scale: number;
}

/** Estimated left & right temple positions relative to eye centers and head tilt. */
export function templeAnchors(result: TrackingResult): TempleAnchors | null {
  if (!result.eyes) return null;
  const { left, right } = result.eyes;
  const d = Math.max(0.04, dist2D(left, right));
  const ux = (right.x - left.x) / d;
  const uy = (right.y - left.y) / d;
  // Perpendicular pointing upward relative to eye line.
  const nx = uy;
  const ny = -ux;
  return {
    left: { x: left.x - ux * d * 0.72 + nx * d * 0.18, y: left.y - uy * d * 0.72 + ny * d * 0.18 },
    right: { x: right.x + ux * d * 0.72 + nx * d * 0.18, y: right.y + uy * d * 0.72 + ny * d * 0.18 },
    scale: d
  };
}

/** Estimated mouth/chin anchor for smile gesture. */
export function mouthAnchor(result: TrackingResult): Point2D | null {
  if (!result.eyes) return null;
  const d = faceScale(result);
  return { x: result.eyes.center.x, y: result.eyes.center.y + d * 0.92 };
}

/** Returns 0..1 score for how extended a finger is, invariant to hand rotation. */
export function fingerExtension(
  hand: TrackedHand,
  tipIdx: number,
  pipIdx: number
): number {
  const wrist = hand.landmarks[LM.WRIST];
  const tip = hand.landmarks[tipIdx];
  const pip = hand.landmarks[pipIdx];
  if (!wrist || !tip || !pip) return 0;
  const ratio = dist2D(wrist, tip) / Math.max(1e-4, dist2D(wrist, pip));
  return rangeScore(ratio, 0.96, 1.24);
}

export function isFingerExtended(hand: TrackedHand, tipIdx: number, pipIdx: number): boolean {
  return fingerExtension(hand, tipIdx, pipIdx) >= 0.55;
}

export interface FingerStates {
  thumb: number;
  index: number;
  middle: number;
  ring: number;
  pinky: number;
}

export function getFingerStates(hand: TrackedHand): FingerStates {
  const wrist = hand.landmarks[LM.WRIST];
  const thumbTip = hand.landmarks[LM.THUMB_TIP];
  const thumbMcp = hand.landmarks[LM.THUMB_MCP];
  const pinkyMcp = hand.landmarks[LM.PINKY_MCP];
  const hs = handScale(hand);

  let thumb = 0;
  if (wrist && thumbTip && thumbMcp && pinkyMcp) {
    // Thumb is extended when its tip is far from pinky MCP relative to hand scale.
    thumb = rangeScore(dist2D(thumbTip, pinkyMcp) / hs, 0.95, 1.55);
  }

  return {
    thumb,
    index: fingerExtension(hand, LM.INDEX_TIP, LM.INDEX_PIP),
    middle: fingerExtension(hand, LM.MIDDLE_TIP, LM.MIDDLE_PIP),
    ring: fingerExtension(hand, LM.RING_TIP, LM.RING_PIP),
    pinky: fingerExtension(hand, LM.PINKY_TIP, LM.PINKY_PIP)
  };
}

/** Returns 0..1 score for how closed/fist-like a hand is. */
export function fistScore(hand: TrackedHand): number {
  const f = getFingerStates(hand);
  const curled = 1 - (f.index + f.middle + f.ring + f.pinky) / 4;
  return rangeScore(curled, 0.45, 0.9);
}

/** Returns 0..1 score for how open-palm a hand is. */
export function openPalmScore(hand: TrackedHand): number {
  const f = getFingerStates(hand);
  const ext = (f.index + f.middle + f.ring + f.pinky) / 4;
  return rangeScore(ext, 0.55, 0.92);
}

/** Returns 0..1 score for thumb + middle fingertip pinch distance (normalized by handScale). */
export function thumbMiddlePinchDist(hand: TrackedHand): number {
  const t = hand.landmarks[LM.THUMB_TIP];
  const m = hand.landmarks[LM.MIDDLE_TIP];
  if (!t || !m) return 9;
  return dist2D(t, m) / handScale(hand);
}

export function bodyCenter(result: TrackingResult): Point2D {
  if (result.bodyBounds) {
    return {
      x: result.bodyBounds.x + result.bodyBounds.w / 2,
      y: result.bodyBounds.y + result.bodyBounds.h * 0.45
    };
  }
  if (result.eyes) {
    return { x: result.eyes.center.x, y: result.eyes.center.y + faceScale(result) * 2.2 };
  }
  return { x: 0.5, y: 0.55 };
}
