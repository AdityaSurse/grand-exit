/* 16 gesture detectors (one per power in README.md).
 * Every detector takes the current normalized TrackingResult + MotionHistory
 * and returns a confidence score in [0..1]. Only the selected power runs per frame.
 */

import type { PowerId } from '../effects/powers';
import type { TrackedHand, TrackingResult } from '../tracking/types';
import {
  bodyCenter,
  clamp01,
  dist2D,
  faceScale,
  fistScore,
  getFingerStates,
  handScale,
  LM,
  mouthAnchor,
  openPalmScore,
  rangeScore,
  templeAnchors
} from './geometry';
import {
  circleTrajectoryScore,
  oscillationScore,
  type HandSample,
  type MotionHistory
} from './motion-history';

export interface GestureReading {
  id: PowerId;
  confidence: number;
  detail: string;
}

export type GestureDetector = (
  result: TrackingResult,
  history: MotionHistory
) => GestureReading;

function scoreHandAtTemple(
  hand: TrackedHand,
  temple: { x: number; y: number },
  fScale: number
): number {
  const indexTip = hand.landmarks[LM.INDEX_TIP] ?? hand.palm;
  const middleTip = hand.landmarks[LM.MIDDLE_TIP] ?? hand.palm;
  const d = Math.min(dist2D(indexTip, temple), dist2D(middleTip, temple), dist2D(hand.palm, temple));
  return 1 - rangeScore(d / fScale, 0.45, 1.55);
}

function twoFingersScore(hand: TrackedHand): number {
  const f = getFingerStates(hand);
  const up = (f.index + f.middle) / 2;
  const down = 1 - (f.ring + f.pinky) / 2;
  return clamp01(up * rangeScore(down, 0.3, 0.85));
}

function sampleTrackFor(
  hand: TrackedHand,
  result: TrackingResult,
  history: MotionHistory,
  windowMs: number
): HandSample[] {
  const key = hand.handedness === 'Left' || hand.handedness === 'Right' ? hand.handedness : 'Any';
  return history.handTrack(result.timestamp, windowMs, key);
}

function read(id: PowerId, confidence: number, detail: string): GestureReading {
  return { id, confidence: clamp01(confidence), detail };
}

export const GESTURE_DETECTORS: Readonly<Record<PowerId, GestureDetector>> = {
  // 1. optic: Two fingers on your temple
  optic(result, _history) {
    const temples = templeAnchors(result);
    if (!temples || result.hands.length === 0) return read('optic', 0, 'Show face & two fingers at temple');
    let best = 0;
    for (const h of result.hands) {
      const near = Math.max(
        scoreHandAtTemple(h, temples.left, temples.scale),
        scoreHandAtTemple(h, temples.right, temples.scale)
      );
      const pose = twoFingersScore(h);
      best = Math.max(best, near * pose);
    }
    return read('optic', best, best > 0.5 ? 'Two fingers on temple' : 'Hold two fingers to temple');
  },

  // 2. portal: Draw circles with one hand
  portal(result, history) {
    if (result.hands.length === 0) return read('portal', 0, 'Draw a circle with one hand');
    let best = 0;
    for (const h of result.hands) {
      const track = sampleTrackFor(h, result, history, 1100);
      const pts = track.map((s) => s.indexTip);
      const minR = Math.max(0.03, handScale(h) * 0.42);
      const score = circleTrajectoryScore(pts, minR);
      best = Math.max(best, score);
    }
    return read('portal', best, best > 0.5 ? 'Circle motion detected' : 'Keep drawing circles');
  },

  // 3. fade: Both hands on your temples
  fade(result, _history) {
    const temples = templeAnchors(result);
    if (!temples || result.hands.length < 2) return read('fade', 0, 'Raise both hands to temples');
    const [h0, h1] = result.hands;
    const pairA =
      scoreHandAtTemple(h0, temples.left, temples.scale) *
      scoreHandAtTemple(h1, temples.right, temples.scale);
    const pairB =
      scoreHandAtTemple(h0, temples.right, temples.scale) *
      scoreHandAtTemple(h1, temples.left, temples.scale);
    const score = Math.sqrt(Math.max(pairA, pairB));
    return read('fade', score, score > 0.5 ? 'Both hands on temples' : 'Touch both temples');
  },

  // 4. slash: Swipe a fist across the frame
  slash(result, history) {
    if (result.hands.length === 0) return read('slash', 0, 'Swipe a fist across frame');
    let best = 0;
    for (const h of result.hands) {
      const fist = fistScore(h);
      if (fist < 0.35) continue;
      const track = sampleTrackFor(h, result, history, 500);
      if (track.length < 3) continue;
      const first = track[0];
      const last = track[track.length - 1];
      const dx = Math.abs(last.palm.x - first.palm.x);
      const dy = Math.abs(last.palm.y - first.palm.y);
      const hs = handScale(h);
      const travel = dx / hs;
      const horizRatio = dx / Math.max(1e-4, dx + dy * 0.65);
      const dtSec = Math.max(0.05, (last.t - first.t) / 1000);
      const speed = dx / dtSec;
      const score =
        fist *
        rangeScore(travel, 1.4, 3.2) *
        rangeScore(horizRatio, 0.55, 0.85) *
        rangeScore(speed, 0.35, 0.9);
      best = Math.max(best, score);
    }
    return read('slash', best, best > 0.5 ? 'Fist swipe!' : 'Swipe a closed fist sideways');
  },

  // 5. strike: One arm straight up
  strike(result, _history) {
    if (result.hands.length === 0) return read('strike', 0, 'Raise one arm straight up');
    const fs = faceScale(result);
    const eyeY = result.eyes ? result.eyes.center.y : 0.35;
    let best = 0;
    for (const h of result.hands) {
      const aboveHead = rangeScore(eyeY - h.palm.y, fs * 0.25, fs * 1.15);
      const topFrame = rangeScore(0.32 - h.palm.y, 0, 0.22);
      const heightScore = Math.max(aboveHead, topFrame);
      const raised = h.landmarks[LM.WRIST]
        ? rangeScore(h.landmarks[LM.WRIST].y - h.palm.y, 0.015, handScale(h) * 0.85)
        : 0.7;
      best = Math.max(best, heightScore * Math.max(0.65, raised));
    }
    // Single-arm pose: reduce if both hands are equally high to avoid confusing with crush.
    if (result.hands.length >= 2) {
      const bothHigh = result.hands.every((h) => h.palm.y < eyeY - fs * 0.15);
      if (bothHigh) best *= 0.45;
    }
    return read('strike', best, best > 0.5 ? 'Arm straight up!' : 'Raise one hand high above head');
  },

  // 6. rings: Both fists together
  rings(result, _history) {
    if (result.hands.length < 2) return read('rings', 0, 'Bring both fists together');
    const [a, b] = result.hands;
    const fists = Math.min(fistScore(a), fistScore(b));
    const avgScale = (handScale(a) + handScale(b)) / 2;
    const d = dist2D(a.palm, b.palm) / avgScale;
    const close = 1 - rangeScore(d, 0.9, 2.3);
    const score = fists * close;
    return read('rings', score, score > 0.5 ? 'Both fists together' : 'Touch both fists together');
  },

  // 7. yank: Palm up, little finger out (web-shoot / pinky-out pose)
  yank(result, _history) {
    if (result.hands.length === 0) return read('yank', 0, 'Palm up with pinky out');
    let best = 0;
    for (const h of result.hands) {
      const f = getFingerStates(h);
      const pinkyOut = f.pinky;
      const midRingCurled = 1 - (f.middle + f.ring) / 2;
      const classicPose = pinkyOut * rangeScore(midRingCurled, 0.45, 0.9) * Math.max(0.65, f.index);
      // Also support palm-facing-up open pinky-out (thumb/pinky wide apart).
      const thumbPinkySpread = dist2D(h.landmarks[LM.THUMB_TIP], h.landmarks[LM.PINKY_TIP]) / handScale(h);
      const widePinky = f.pinky * rangeScore(thumbPinkySpread, 1.4, 2.2) * Math.max(0.5, midRingCurled);
      best = Math.max(best, classicPose, widePinky);
    }
    return read('yank', best, best > 0.5 ? 'Line yank pose!' : 'Extend pinky (and index), tuck middle/ring');
  },

  // 8. blast: Push your palm at the camera
  blast(result, history) {
    if (result.hands.length === 0) return read('blast', 0, 'Push open palm at camera');
    const center = bodyCenter(result);
    let best = 0;
    for (const h of result.hands) {
      const palm = openPalmScore(h);
      const hs = handScale(h);
      const centered = 1 - rangeScore(dist2D(h.palm, center), 0.25, 0.55);
      const bigNow = rangeScore(hs, 0.14, 0.24);
      const track = sampleTrackFor(h, result, history, 500);
      let grow = 0;
      if (track.length >= 3) {
        const growth = hs / Math.max(0.025, track[0].scale);
        grow = rangeScore(growth, 1.15, 1.55);
      }
      const score = palm * Math.max(0.5, centered) * Math.max(bigNow, grow * 0.95);
      best = Math.max(best, score);
    }
    return read('blast', best, best > 0.5 ? 'Palm thrust!' : 'Push open palm toward camera');
  },

  // 9. pyre: Hold up an open palm
  pyre(result, history) {
    if (result.hands.length === 0) return read('pyre', 0, 'Hold up an open palm');
    const eyeY = result.eyes ? result.eyes.center.y : 0.35;
    let best = 0;
    for (const h of result.hands) {
      const palm = openPalmScore(h);
      const raised = rangeScore(eyeY + 0.35 - h.palm.y, 0.08, 0.32);
      // Steady hand differentiates pyre from wave/toss/blast.
      const track = sampleTrackFor(h, result, history, 450);
      let steady = 1;
      if (track.length >= 3) {
        const move = dist2D(track[0].palm, track[track.length - 1].palm);
        steady = 1 - rangeScore(move, 0.04, 0.16);
      }
      best = Math.max(best, palm * raised * steady);
    }
    return read('pyre', best, best > 0.5 ? 'Holding open palm' : 'Hold a steady open palm up');
  },

  // 10. ash: Snap your fingers (pinch then rapid release)
  ash(result, history) {
    if (result.hands.length === 0) return read('ash', 0, 'Snap your fingers');
    let best = 0;
    for (const h of result.hands) {
      const track = sampleTrackFor(h, result, history, 420);
      if (track.length < 3) continue;
      let minPinch = Infinity;
      let minIdx = -1;
      for (let i = 0; i < track.length - 1; i++) {
        if (track[i].pinchDist < minPinch) {
          minPinch = track[i].pinchDist;
          minIdx = i;
        }
      }
      if (minIdx < 0) continue;
      const latest = track[track.length - 1];
      const delta = latest.pinchDist - minPinch;
      const wasPinched = 1 - rangeScore(minPinch, 0.28, 0.62);
      const poppedOpen = rangeScore(delta, 0.28, 0.72);
      best = Math.max(best, wasPinched * poppedOpen);
    }
    return read('ash', best, best > 0.5 ? 'Snap detected!' : 'Pinch thumb & middle, then snap open');
  },

  // 11. crush: Raise both hands slowly
  crush(result, history) {
    if (result.hands.length < 2) return read('crush', 0, 'Raise both hands slowly');
    const [a, b] = result.hands;
    const ta = sampleTrackFor(a, result, history, 800);
    const tb = sampleTrackFor(b, result, history, 800);
    if (ta.length < 3 || tb.length < 3) return read('crush', 0, 'Slowly lift both hands');
    const dyA = ta[0].palm.y - ta[ta.length - 1].palm.y;
    const dyB = tb[0].palm.y - tb[tb.length - 1].palm.y;
    const rise = rangeScore(dyA, 0.04, 0.16) * rangeScore(dyB, 0.04, 0.16);
    const dtSec = Math.max(0.15, (ta[ta.length - 1].t - ta[0].t) / 1000);
    const speed = (dyA + dyB) / 2 / dtSec;
    // Penalize frantic shaking/tossing; reward slow controlled rise.
    const controlled = 1 - rangeScore(speed, 0.45, 0.95);
    const levelMatch = 1 - rangeScore(Math.abs(a.palm.y - b.palm.y), 0.1, 0.28);
    const score = Math.sqrt(rise) * controlled * levelMatch;
    return read('crush', score, score > 0.5 ? 'Raising both hands' : 'Raise both hands together slowly');
  },

  // 12. copies: Hand on chest, flick outward
  copies(result, history) {
    if (result.hands.length === 0) return read('copies', 0, 'Hand on chest, flick outward');
    const center = bodyCenter(result);
    let best = 0;
    for (const h of result.hands) {
      const track = sampleTrackFor(h, result, history, 600);
      if (track.length < 3) continue;
      // Start near chest centerline, then flick strongly outward.
      const start = track[0];
      const end = track[track.length - 1];
      const startedNearChest = 1 - rangeScore(dist2D(start.palm, center), 0.09, 0.24);
      const outward = Math.abs(end.palm.x - center.x) - Math.abs(start.palm.x - center.x);
      const flick = rangeScore(outward, 0.07, 0.22);
      const palm = Math.max(0.45, openPalmScore(h));
      best = Math.max(best, startedNearChest * flick * palm);
    }
    return read('copies', best, best > 0.5 ? 'Outward flick!' : 'Start at chest and flick outward');
  },

  // 13. tide: Cross your arms
  tide(result, _history) {
    if (result.hands.length < 2) return read('tide', 0, 'Cross both arms over chest');
    const [a, b] = result.hands;
    const center = bodyCenter(result);
    const hs = (handScale(a) + handScale(b)) / 2;
    const distHands = dist2D(a.palm, b.palm) / hs;
    // Detect wrists crossed relative to body midline (or hands close on opposite sides of chest).
    const wristA = a.landmarks[LM.WRIST] ?? a.palm;
    const wristB = b.landmarks[LM.WRIST] ?? b.palm;
    const chestBand =
      (1 - rangeScore(Math.abs(a.palm.y - center.y), 0.14, 0.34)) *
      (1 - rangeScore(Math.abs(b.palm.y - center.y), 0.14, 0.34));
    const crossedLabel =
      (a.handedness === 'Left' && b.handedness === 'Right' && wristA.x < wristB.x) ||
      (a.handedness === 'Right' && b.handedness === 'Left' && wristB.x < wristA.x);
    const closeAcross = 1 - rangeScore(distHands, 0.9, 2.5);
    const score = chestBand * (crossedLabel ? 1 : closeAcross * 0.9);
    return read('tide', score, score > 0.5 ? 'Arms crossed' : 'Cross your arms at chest height');
  },

  // 14. smoke: Underarm toss
  smoke(result, history) {
    if (result.hands.length === 0) return read('smoke', 0, 'Make an underarm toss motion');
    let best = 0;
    for (const h of result.hands) {
      const track = sampleTrackFor(h, result, history, 600);
      if (track.length < 3) continue;
      // Lowest point first, followed by rapid upward rise.
      let maxY = -Infinity;
      let lowIdx = 0;
      for (let i = 0; i < track.length - 1; i++) {
        if (track[i].palm.y > maxY) {
          maxY = track[i].palm.y;
          lowIdx = i;
        }
      }
      const low = track[lowIdx];
      const end = track[track.length - 1];
      const rise = low.palm.y - end.palm.y;
      const dtSec = Math.max(0.05, (end.t - low.t) / 1000);
      const upSpeed = rise / dtSec;
      const startedLow = rangeScore(low.palm.y, 0.48, 0.78);
      const score = startedLow * rangeScore(rise, 0.1, 0.28) * rangeScore(upSpeed, 0.35, 0.95);
      best = Math.max(best, score);
    }
    return read('smoke', best, best > 0.5 ? 'Underarm toss!' : 'Swing hand low then toss upward');
  },

  // 15. cards: Draw a smile with both index fingers
  cards(result, history) {
    const mouth = mouthAnchor(result);
    if (!mouth || result.hands.length < 2) {
      return read('cards', 0, 'Draw a smile with both index fingers');
    }
    const fs = faceScale(result);
    const [a, b] = result.hands;
    const indexPose =
      Math.min(
        getFingerStates(a).index,
        getFingerStates(b).index
      );
    const ta = sampleTrackFor(a, result, history, 800);
    const tb = sampleTrackFor(b, result, history, 800);
    if (ta.length < 3 || tb.length < 3) return read('cards', 0, 'Trace outward from mouth corners');

    const nearMouth =
      (1 - rangeScore(dist2D(ta[0].indexTip, mouth) / fs, 0.65, 2.0)) *
      (1 - rangeScore(dist2D(tb[0].indexTip, mouth) / fs, 0.65, 2.0));
    const spreadStart = Math.abs(ta[0].indexTip.x - tb[0].indexTip.x);
    const spreadEnd = Math.abs(ta[ta.length - 1].indexTip.x - tb[tb.length - 1].indexTip.x);
    const widened = rangeScore((spreadEnd - spreadStart) / fs, 0.2, 0.9);
    // Smile arcs slightly upward at the outer corners.
    const upA = ta[0].indexTip.y - ta[ta.length - 1].indexTip.y;
    const upB = tb[0].indexTip.y - tb[tb.length - 1].indexTip.y;
    const curvedUp = rangeScore((upA + upB) / 2 / fs, -0.05, 0.35);
    const score = indexPose * Math.sqrt(nearMouth) * widened * Math.max(0.45, curvedUp);
    return read('cards', score, score > 0.5 ? 'Smile traced!' : 'Trace outward & up from mouth');
  },

  // 16. blur: Shake both hands fast
  blur(result, history) {
    if (result.hands.length < 2) return read('blur', 0, 'Shake both hands fast');
    const [a, b] = result.hands;
    const ta = sampleTrackFor(a, result, history, 600);
    const tb = sampleTrackFor(b, result, history, 600);
    const shakeA = oscillationScore(ta.map((s) => s.palm), 0.012);
    const shakeB = oscillationScore(tb.map((s) => s.palm), 0.012);
    const score = Math.min(shakeA, shakeB);
    return read('blur', score, score > 0.5 ? 'Fast shake!' : 'Shake both hands rapidly');
  }
};

/** Evaluates ONLY the currently selected power's gesture detector. */
export function detectGesture(
  selectedId: PowerId,
  result: TrackingResult,
  history: MotionHistory
): GestureReading {
  return GESTURE_DETECTORS[selectedId](result, history);
}
