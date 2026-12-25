import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isScreenShareConstraints } from '../src/camera/pipeline';
import { OneEuroLandmarkArray } from '../src/tracking/one-euro';
import {
  DEFAULT_SETTINGS,
  sensitivityToThresholds
} from '../src/ui/settings';
import {
  computeQualityFromFps,
  isMaskStable,
  REF_H,
  REF_W,
  scaleBoundsToRef
} from '../src/effects/runtime';
import { POWERS } from '../src/effects/powers';
import {
  detectGesture,
  MotionHistory,
  PowerStateMachine,
  type PowerEvent
} from '../src/engine';
import type { Point3D, TrackedHand, TrackingResult } from '../src/tracking/types';

interface FingerConfig {
  thumb?: number; // 0 curled .. 1 extended
  index?: number;
  middle?: number;
  ring?: number;
  pinky?: number;
}

interface HandSpec {
  handedness: 'Left' | 'Right';
  palmX: number;
  palmY: number;
  scale?: number;
  fingers?: FingerConfig;
  pinchThumbMiddle?: boolean;
}

function makeHand(spec: HandSpec): TrackedHand {
  const s = spec.scale ?? 0.08;
  const px = spec.palmX;
  const py = spec.palmY;
  // Place wrist below palm so fingers extend upward by default.
  const wx = px;
  const wy = py + s;

  const f = {
    thumb: spec.fingers?.thumb ?? 0.8,
    index: spec.fingers?.index ?? 0.8,
    middle: spec.fingers?.middle ?? 0.8,
    ring: spec.fingers?.ring ?? 0.8,
    pinky: spec.fingers?.pinky ?? 0.8
  };

  const lms: Point3D[] = new Array(21);
  lms[0] = { x: wx, y: wy, z: 0 }; // WRIST

  // Finger helper: mcp above wrist, pip further, tip extended (1) or curled back toward wrist (0).
  const finger = (
    mcpIdx: number,
    ox: number,
    ext: number,
    len: number
  ): void => {
    const mx = wx + ox * s;
    const my = wy - s * 0.9;
    const pipX = mx + ox * s * 0.1;
    const pipY = my - s * len * 0.48;
    const tipDist = 0.85 + ext * 0.95; // curled ~0.85*pipDist -> ratio < 1; extended ~1.8*pipDist -> ratio > 1.35
    const dipY = my - s * len * (0.48 + 0.28 * ext);
    const tipY = wy + (pipY - wy) * tipDist;
    lms[mcpIdx] = { x: mx, y: my, z: 0 };
    lms[mcpIdx + 1] = { x: pipX, y: pipY, z: 0 };
    lms[mcpIdx + 2] = { x: pipX, y: dipY, z: 0 };
    lms[mcpIdx + 3] = { x: pipX, y: tipY, z: 0 };
  };

  finger(5, -0.35, f.index, 1.0);
  finger(9, -0.08, f.middle, 1.08);
  finger(13, 0.18, f.ring, 0.98);
  finger(17, 0.42, f.pinky, 0.82);

  // Thumb
  const dir = spec.handedness === 'Right' ? -1 : 1;
  lms[1] = { x: wx + dir * 0.28 * s, y: wy - 0.2 * s, z: 0 };
  lms[2] = { x: wx + dir * 0.5 * s, y: wy - 0.45 * s, z: 0 };
  lms[3] = { x: wx + dir * 0.72 * s, y: wy - 0.65 * s, z: 0 };
  if (spec.pinchThumbMiddle) {
    lms[4] = { x: lms[12].x + 0.04 * s, y: lms[12].y + 0.04 * s, z: 0 };
  } else {
    lms[4] = {
      x: lms[17].x + dir * (0.55 + f.thumb * 1.25) * s,
      y: wy - (0.55 + f.thumb * 0.4) * s,
      z: 0
    };
  }

  return {
    handedness: spec.handedness,
    score: 0.98,
    landmarks: lms,
    palm: { x: px, y: py }
  };
}

function makeFrame(
  timestamp: number,
  hands: TrackedHand[],
  opts?: { noFace?: boolean; eyeCenterX?: number; eyeCenterY?: number; eyeDist?: number }
): TrackingResult {
  const cx = opts?.eyeCenterX ?? 0.5;
  const cy = opts?.eyeCenterY ?? 0.32;
  const d = opts?.eyeDist ?? 0.1;
  return {
    timestamp,
    frameIndex: Math.floor(timestamp / 33),
    width: 1280,
    height: 720,
    hands,
    faceDetected: !opts?.noFace,
    eyes: opts?.noFace
      ? null
      : {
          left: { x: cx - d / 2, y: cy },
          right: { x: cx + d / 2, y: cy },
          center: { x: cx, y: cy }
        },
    headDirection: opts?.noFace ? null : { yaw: 0, pitch: 0, roll: 0 },
    faceLandmarks: null,
    bodyBounds: { x: 0.3, y: 0.15, w: 0.4, h: 0.85 },
    hasMask: true,
    timing: { handMs: 5, faceMs: 5, segMs: 5, smoothMs: 1, totalMs: 16, fps: 30 },
    delegates: { hand: 'GPU', face: 'GPU', segmenter: 'GPU' },
    ran: { hand: true, face: true, seg: true }
  };
}

const FIST: FingerConfig = { thumb: 0.1, index: 0, middle: 0, ring: 0, pinky: 0 };
const OPEN: FingerConfig = { thumb: 1, index: 1, middle: 1, ring: 1, pinky: 1 };
const TWO_FINGERS: FingerConfig = { thumb: 0.1, index: 1, middle: 1, ring: 0, pinky: 0 };
const YANK_POSE: FingerConfig = { thumb: 1, index: 1, middle: 0, ring: 0, pinky: 1 };
const INDEX_ONLY: FingerConfig = { thumb: 0.1, index: 1, middle: 0, ring: 0, pinky: 0 };

function feedSequence(
  history: MotionHistory,
  frames: TrackingResult[],
  id: Parameters<typeof detectGesture>[0]
): number {
  let maxConf = 0;
  for (const f of frames) {
    history.push(f);
    maxConf = Math.max(maxConf, detectGesture(id, f, history).confidence);
  }
  return maxConf;
}

describe('PowerStateMachine', () => {
  it('progresses through idle -> armed -> charging -> firing -> vanished -> reappearing -> armed', () => {
    const sm = new PowerStateMachine('strike', {
      chargeThreshold: 0.55,
      sustainThreshold: 0.4,
      chargeMs: 300,
      firingMs: 500,
      reappearMs: 300,
      cooldownMs: 1000
    });
    const events: PowerEvent[] = [];
    sm.onEvent((e) => events.push(e));

    assert.equal(sm.getState(), 'idle');
    sm.arm();
    assert.equal(sm.getState(), 'armed');

    const upHand = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.12, fingers: OPEN });
    sm.updateTracking(makeFrame(100, [upHand]), true);
    assert.equal(sm.getState(), 'charging');

    sm.updateTracking(makeFrame(250, [upHand]), true);
    assert.equal(sm.getState(), 'charging');

    sm.updateTracking(makeFrame(420, [upHand]), true);
    assert.equal(sm.getState(), 'firing');

    sm.tick(950);
    assert.equal(sm.getState(), 'vanished');

    sm.reappear(1000);
    assert.equal(sm.getState(), 'reappearing');

    sm.tick(1350);
    assert.equal(sm.getState(), 'armed');

    assert.ok(events.some((e) => e.type === 'fired' && e.powerId === 'strike'));
    assert.ok(events.some((e) => e.type === 'vanished'));
    assert.ok(events.some((e) => e.type === 'reappeared'));
  });

  it('transitions vanished -> left_call -> rejoin -> armed', () => {
    const sm = new PowerStateMachine('pyre', { firingMs: 200 });
    sm.arm();
    assert.equal(sm.manualFire(0, true), true);
    assert.equal(sm.getState(), 'firing');
    sm.tick(250);
    assert.equal(sm.getState(), 'vanished');
    sm.leaveCall();
    assert.equal(sm.getState(), 'left_call');
    sm.rejoin(500);
    assert.equal(sm.getState(), 'armed');
  });

  it('cancels charging when gesture drops past dropGraceMs', () => {
    const sm = new PowerStateMachine('strike', { chargeMs: 600, dropGraceMs: 120 });
    const events: PowerEvent[] = [];
    sm.onEvent((e) => events.push(e));
    sm.arm();

    const up = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.12, fingers: OPEN });
    const down = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.72, fingers: OPEN });

    sm.updateTracking(makeFrame(100, [up]), true);
    assert.equal(sm.getState(), 'charging');

    // Brief drop inside grace window keeps charging.
    sm.updateTracking(makeFrame(180, [down]), true);
    assert.equal(sm.getState(), 'charging');

    // Sustained drop cancels back to armed.
    sm.updateTracking(makeFrame(260, [down]), true);
    assert.equal(sm.getState(), 'armed');
    assert.equal(sm.getSnapshot(260).charge, 0);
    assert.ok(events.some((e) => e.type === 'cancelled'));
  });

  it('enforces cooldown so immediately repeated gestures do not refire', () => {
    const sm = new PowerStateMachine('strike', { chargeMs: 200, firingMs: 200, cooldownMs: 1500 });
    sm.arm();
    const up = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.12, fingers: OPEN });
    sm.updateTracking(makeFrame(100, [up]), true);
    sm.updateTracking(makeFrame(350, [up]), true);
    assert.equal(sm.getState(), 'firing');
    sm.tick(600);
    assert.equal(sm.getState(), 'vanished');
    sm.reappear(650);
    sm.tick(1100);
    assert.equal(sm.getState(), 'armed');

    // During cooldown: stays armed.
    sm.updateTracking(makeFrame(1200, [up]), true);
    assert.equal(sm.getState(), 'armed');

    // After cooldown expires: charges normally again.
    sm.updateTracking(makeFrame(2800, [up]), true);
    assert.equal(sm.getState(), 'charging');
  });

  it('refuses to fire and emits need_room when no room plate is saved', () => {
    const sm = new PowerStateMachine('strike', { chargeMs: 200 });
    const events: PowerEvent[] = [];
    sm.onEvent((e) => events.push(e));
    sm.arm();

    const up = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.12, fingers: OPEN });
    sm.updateTracking(makeFrame(100, [up]), false);
    sm.updateTracking(makeFrame(350, [up]), false);

    assert.equal(sm.getState(), 'armed');
    assert.ok(events.some((e) => e.type === 'need_room'));
    assert.equal(sm.manualFire(1000, false), false);
  });

  it('only listens for the currently selected power', () => {
    const sm = new PowerStateMachine('optic', { chargeMs: 200 });
    sm.arm();

    // Perform sky-strike pose while optic is selected.
    const up = makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.1, fingers: OPEN });
    const reading = sm.updateTracking(makeFrame(100, [up]), true);
    assert.equal(reading.id, 'optic');
    assert.ok(reading.confidence < 0.3);
    assert.equal(sm.getState(), 'armed');

    // Switch to strike — now it reacts immediately.
    sm.selectPower('strike');
    const reading2 = sm.updateTracking(makeFrame(150, [up]), true);
    assert.equal(reading2.id, 'strike');
    assert.ok(reading2.confidence > 0.7);
    assert.equal(sm.getState(), 'charging');
  });
});

describe('All 16 gesture detectors (positive vs neutral)', () => {
  it('covers all 16 powers from powers.ts', () => {
    const allIds = [...POWERS.heroes, ...POWERS.villains].map((p) => p.id);
    assert.equal(allIds.length, 16);
  });

  it('1. optic — two fingers on temple', () => {
    const h = new MotionHistory();
    const pos = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.63, palmY: 0.38, scale: 0.06, fingers: TWO_FINGERS })]);
    const neg = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.65, palmY: 0.78, fingers: OPEN })]);
    assert.ok(detectGesture('optic', pos, h).confidence > 0.65);
    assert.ok(detectGesture('optic', neg, h).confidence < 0.25);
  });

  it('2. portal — circular motion with one hand', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 16 }, (_, i) => {
      const a = (i / 15) * Math.PI * 2;
      return makeFrame(i * 40, [
        makeHand({ handedness: 'Right', palmX: 0.66 + Math.cos(a) * 0.08, palmY: 0.45 + Math.sin(a) * 0.08, scale: 0.06, fingers: OPEN })
      ]);
    });
    assert.ok(feedSequence(hPos, frames, 'portal') > 0.65);

    const hNeg = new MotionHistory();
    const linear = Array.from({ length: 16 }, (_, i) =>
      makeFrame(i * 40, [makeHand({ handedness: 'Right', palmX: 0.3 + i * 0.02, palmY: 0.55, fingers: OPEN })])
    );
    assert.ok(feedSequence(hNeg, linear, 'portal') < 0.3);
  });

  it('3. fade — both hands on temples', () => {
    const h = new MotionHistory();
    const pos = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.38, palmY: 0.34, scale: 0.06, fingers: OPEN }),
      makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.34, scale: 0.06, fingers: OPEN })
    ]);
    const neg = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.2, palmY: 0.8, fingers: OPEN }),
      makeHand({ handedness: 'Right', palmX: 0.8, palmY: 0.8, fingers: OPEN })
    ]);
    assert.ok(detectGesture('fade', pos, h).confidence > 0.65);
    assert.ok(detectGesture('fade', neg, h).confidence < 0.2);
  });

  it('4. slash — fast horizontal fist swipe', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 35, [
        makeHand({ handedness: 'Right', palmX: 0.72 - i * 0.055, palmY: 0.45, scale: 0.065, fingers: FIST })
      ])
    );
    assert.ok(feedSequence(hPos, frames, 'slash') > 0.6);

    const hNeg = new MotionHistory();
    const slow = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 50, [
        makeHand({ handedness: 'Right', palmX: 0.6 - i * 0.01, palmY: 0.5, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hNeg, slow, 'slash') < 0.25);
  });

  it('5. strike — one arm straight up', () => {
    const h = new MotionHistory();
    const pos = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.64, palmY: 0.14, fingers: OPEN })]);
    const neg = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.64, palmY: 0.66, fingers: OPEN })]);
    assert.ok(detectGesture('strike', pos, h).confidence > 0.7);
    assert.ok(detectGesture('strike', neg, h).confidence < 0.2);
  });

  it('6. rings — both fists together', () => {
    const h = new MotionHistory();
    const pos = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.47, palmY: 0.55, scale: 0.07, fingers: FIST }),
      makeHand({ handedness: 'Right', palmX: 0.53, palmY: 0.55, scale: 0.07, fingers: FIST })
    ]);
    const neg = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.22, palmY: 0.65, fingers: OPEN }),
      makeHand({ handedness: 'Right', palmX: 0.78, palmY: 0.65, fingers: OPEN })
    ]);
    assert.ok(detectGesture('rings', pos, h).confidence > 0.75);
    assert.ok(detectGesture('rings', neg, h).confidence < 0.15);
  });

  it('7. yank — palm up, little finger out', () => {
    const h = new MotionHistory();
    const pos = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.48, fingers: YANK_POSE })]);
    const neg = makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.48, fingers: FIST })]);
    assert.ok(detectGesture('yank', pos, h).confidence > 0.7);
    assert.ok(detectGesture('yank', neg, h).confidence < 0.2);
  });

  it('8. blast — push palm at camera', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 45, [
        makeHand({ handedness: 'Right', palmX: 0.54, palmY: 0.52, scale: 0.09 + i * 0.015, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hPos, frames, 'blast') > 0.65);

    const hNeg = new MotionHistory();
    const small = [makeFrame(100, [makeHand({ handedness: 'Right', palmX: 0.85, palmY: 0.8, scale: 0.055, fingers: FIST })])];
    assert.ok(feedSequence(hNeg, small, 'blast') < 0.25);
  });

  it('9. pyre — raised open palm held steady', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 6 }, (_, i) =>
      makeFrame(i * 50, [makeHand({ handedness: 'Right', palmX: 0.64, palmY: 0.36, fingers: OPEN })])
    );
    assert.ok(feedSequence(hPos, frames, 'pyre') > 0.75);

    const hNeg = new MotionHistory();
    const wavingFist = Array.from({ length: 6 }, (_, i) =>
      makeFrame(i * 50, [makeHand({ handedness: 'Right', palmX: 0.4 + i * 0.06, palmY: 0.75, fingers: FIST })])
    );
    assert.ok(feedSequence(hNeg, wavingFist, 'pyre') < 0.2);
  });

  it('10. ash — finger snap (pinch then pop open)', () => {
    const hPos = new MotionHistory();
    const frames = [
      makeFrame(0, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.45, fingers: OPEN, pinchThumbMiddle: true })]),
      makeFrame(40, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.45, fingers: OPEN, pinchThumbMiddle: true })]),
      makeFrame(80, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.45, fingers: OPEN, pinchThumbMiddle: true })]),
      makeFrame(130, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.46, fingers: OPEN, pinchThumbMiddle: false })])
    ];
    assert.ok(feedSequence(hPos, frames, 'ash') > 0.65);

    const hNeg = new MotionHistory();
    const idle = Array.from({ length: 5 }, (_, i) =>
      makeFrame(i * 50, [makeHand({ handedness: 'Right', palmX: 0.62, palmY: 0.45, fingers: OPEN })])
    );
    assert.ok(feedSequence(hNeg, idle, 'ash') < 0.2);
  });

  it('11. crush — raise both hands slowly', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 12 }, (_, i) =>
      makeFrame(i * 60, [
        makeHand({ handedness: 'Left', palmX: 0.28, palmY: 0.72 - i * 0.018, fingers: OPEN }),
        makeHand({ handedness: 'Right', palmX: 0.72, palmY: 0.72 - i * 0.018, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hPos, frames, 'crush') > 0.65);

    const hNeg = new MotionHistory();
    const still = Array.from({ length: 12 }, (_, i) =>
      makeFrame(i * 60, [
        makeHand({ handedness: 'Left', palmX: 0.28, palmY: 0.65, fingers: OPEN }),
        makeHand({ handedness: 'Right', palmX: 0.72, palmY: 0.65, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hNeg, still, 'crush') < 0.2);
  });

  it('12. copies — hand on chest, flick outward', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 50, [
        makeHand({ handedness: 'Right', palmX: 0.52 + i * 0.038, palmY: 0.54, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hPos, frames, 'copies') > 0.65);

    const hNeg = new MotionHistory();
    const resting = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 50, [makeHand({ handedness: 'Right', palmX: 0.75, palmY: 0.75, fingers: FIST })])
    );
    assert.ok(feedSequence(hNeg, resting, 'copies') < 0.2);
  });

  it('13. tide — cross your arms', () => {
    const h = new MotionHistory();
    // Crossed: Left hand moved to viewer's left / crossed x order relative to chest
    const pos = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.42, palmY: 0.56, fingers: OPEN }),
      makeHand({ handedness: 'Right', palmX: 0.58, palmY: 0.56, fingers: OPEN })
    ]);
    const neg = makeFrame(100, [
      makeHand({ handedness: 'Left', palmX: 0.15, palmY: 0.85, fingers: OPEN }),
      makeHand({ handedness: 'Right', palmX: 0.85, palmY: 0.85, fingers: OPEN })
    ]);
    assert.ok(detectGesture('tide', pos, h).confidence > 0.65);
    assert.ok(detectGesture('tide', neg, h).confidence < 0.2);
  });

  it('14. smoke — underarm toss', () => {
    const hPos = new MotionHistory();
    const ys = [0.76, 0.82, 0.79, 0.68, 0.56, 0.44, 0.36];
    const frames = ys.map((y, i) =>
      makeFrame(i * 45, [makeHand({ handedness: 'Right', palmX: 0.64 + i * 0.015, palmY: y, fingers: OPEN })])
    );
    assert.ok(feedSequence(hPos, frames, 'smoke') > 0.65);

    const hNeg = new MotionHistory();
    const staticHand = Array.from({ length: 7 }, (_, i) =>
      makeFrame(i * 45, [makeHand({ handedness: 'Right', palmX: 0.64, palmY: 0.5, fingers: OPEN })])
    );
    assert.ok(feedSequence(hNeg, staticHand, 'smoke') < 0.2);
  });

  it('15. cards — draw a smile with both index fingers', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 8 }, (_, i) => {
      const k = i / 7;
      return makeFrame(i * 55, [
        makeHand({ handedness: 'Left', palmX: 0.47 - k * 0.1, palmY: 0.5 - k * 0.035, scale: 0.06, fingers: INDEX_ONLY }),
        makeHand({ handedness: 'Right', palmX: 0.53 + k * 0.1, palmY: 0.5 - k * 0.035, scale: 0.06, fingers: INDEX_ONLY })
      ]);
    });
    assert.ok(feedSequence(hPos, frames, 'cards') > 0.55);

    const hNeg = new MotionHistory();
    const down = Array.from({ length: 8 }, (_, i) =>
      makeFrame(i * 55, [
        makeHand({ handedness: 'Left', palmX: 0.3, palmY: 0.82, fingers: FIST }),
        makeHand({ handedness: 'Right', palmX: 0.7, palmY: 0.82, fingers: FIST })
      ])
    );
    assert.ok(feedSequence(hNeg, down, 'cards') < 0.2);
  });

  it('16. blur — shake both hands fast', () => {
    const hPos = new MotionHistory();
    const frames = Array.from({ length: 12 }, (_, i) => {
      const j = (i % 2 === 0 ? 1 : -1) * 0.035;
      return makeFrame(i * 40, [
        makeHand({ handedness: 'Left', palmX: 0.32 + j, palmY: 0.52, fingers: OPEN }),
        makeHand({ handedness: 'Right', palmX: 0.68 - j, palmY: 0.52, fingers: OPEN })
      ]);
    });
    assert.ok(feedSequence(hPos, frames, 'blur') > 0.65);

    const hNeg = new MotionHistory();
    const gentle = Array.from({ length: 12 }, (_, i) =>
      makeFrame(i * 40, [
        makeHand({ handedness: 'Left', palmX: 0.32 + i * 0.002, palmY: 0.52, fingers: OPEN }),
        makeHand({ handedness: 'Right', palmX: 0.68 - i * 0.002, palmY: 0.52, fingers: OPEN })
      ])
    );
    assert.ok(feedSequence(hNeg, gentle, 'blur') < 0.2);
  });
});

describe('Effect runtime helpers (Phase 7)', () => {
  it('scales normalized bounds into 960x540 effect reference space', () => {
    const b = scaleBoundsToRef({ x: 0.25, y: 0.2, w: 0.5, h: 0.8 });
    assert.equal(b.x, 0.25 * REF_W);
    assert.equal(b.y, 0.2 * REF_H);
    assert.equal(b.w, 0.5 * REF_W);
    assert.equal(b.h, 0.8 * REF_H);
  });

  it('reduces particle quality when FPS drops below 24', () => {
    assert.equal(computeQualityFromFps(30), 1);
    assert.equal(computeQualityFromFps(24), 1);
    assert.ok(computeQualityFromFps(20) < 1);
    assert.ok(computeQualityFromFps(12) < computeQualityFromFps(20));
  });

  it('detects unstable mask jumps so firing freezes the cutout', () => {
    const base = { x: 0.3, y: 0.2, w: 0.35, h: 0.7 };
    const tinyJitter = { x: 0.31, y: 0.2, w: 0.34, h: 0.71 };
    const collapse = { x: 0.35, y: 0.4, w: 0.12, h: 0.3 };
    const teleport = { x: 0.65, y: 0.2, w: 0.35, h: 0.7 };

    assert.equal(isMaskStable(base, tinyJitter, true), true);
    assert.equal(isMaskStable(base, collapse, true), false);
    assert.equal(isMaskStable(base, teleport, true), false);
    assert.equal(isMaskStable(base, tinyJitter, false), false);
  });
});

describe('Settings defaults & sensitivity mapping (Phase 11)', () => {
  it('defaults leaveAfterVanish to OFF', () => {
    assert.equal(DEFAULT_SETTINGS.leaveAfterVanish, false);
    assert.equal(DEFAULT_SETTINGS.quality, 'auto');
    assert.equal(DEFAULT_SETTINGS.onboardingDone, false);
  });

  it('maps higher sensitivity to lower trigger thresholds and shorter hold', () => {
    const strict = sensitivityToThresholds(0.2);
    const balanced = sensitivityToThresholds(0.55);
    const easy = sensitivityToThresholds(1.0);

    assert.ok(strict.chargeThreshold > balanced.chargeThreshold);
    assert.ok(balanced.chargeThreshold > easy.chargeThreshold);
    assert.ok(strict.chargeMs > balanced.chargeMs);
    assert.ok(balanced.chargeMs > easy.chargeMs);
  });
});

describe('Release checks (Phase 12)', () => {
  it('leaves screen sharing constraints untouched', () => {
    assert.equal(isScreenShareConstraints(undefined), false);
    assert.equal(isScreenShareConstraints({ video: true, audio: true }), false);
    assert.equal(isScreenShareConstraints({ video: { deviceId: { exact: 'cam-2' } } }), false);
    assert.equal(
      isScreenShareConstraints({
        video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: 'screen:0' } } as MediaTrackConstraints
      }),
      true
    );
    assert.equal(
      isScreenShareConstraints({
        video: { optional: [{ chromeMediaSourceId: 'tab:1' }] } as MediaTrackConstraints
      }),
      true
    );
  });

  it('fires all 16 powers via shortcut mapping (Alt+Shift+1..8 across both sides)', () => {
    const sm = new PowerStateMachine('optic', { firingMs: 200, reappearMs: 100, cooldownMs: 0 });
    let t = 0;
    for (const side of ['heroes', 'villains'] as const) {
      for (let digit = 1; digit <= 8; digit++) {
        const power = POWERS[side][digit - 1];
        sm.selectPower(power.id, 200);
        sm.arm();
        assert.equal(sm.manualFire(t, true), true, `Failed shortcut fire for ${side}:${power.id}`);
        assert.equal(sm.getState(), 'firing');
        t += 250;
        sm.tick(t);
        assert.equal(sm.getState(), 'vanished');
        sm.reappear(t);
        t += 150;
        sm.tick(t);
        assert.equal(sm.getState(), 'armed');
      }
    }
  });

  it('keeps MotionHistory and OneEuro filters bounded over a simulated 20-minute call (36,000 frames)', () => {
    const history = new MotionHistory(1500);
    const euro = new OneEuroLandmarkArray(1.8, 0.08, 1.0);
    const sm = new PowerStateMachine('strike', { firingMs: 200, reappearMs: 100, cooldownMs: 500 });
    sm.arm();

    let maxWindowLen = 0;
    for (let i = 0; i < 36000; i++) {
      const ts = i * 33.333;
      const waveX = 0.5 + Math.sin(i * 0.05) * 0.12;
      const waveY = 0.62 + Math.cos(i * 0.07) * 0.06;
      const hand = makeHand({ handedness: 'Right', palmX: waveX, palmY: waveY, fingers: OPEN });
      const smoothed = euro.filter(hand.landmarks, ts / 1000);
      assert.ok(Number.isFinite(smoothed[0].x) && Number.isFinite(smoothed[0].y));
      const frame = makeFrame(ts, [{ ...hand, landmarks: smoothed }]);
      history.push(frame);
      if (i % 600 === 0) {
        maxWindowLen = Math.max(maxWindowLen, history.recent(ts, 1500).length);
      }
      // Normal talking/waving below head should never accidentally fire strike.
      assert.notEqual(sm.updateTracking(frame, true).confidence > 0.6, true);
    }

    assert.ok(maxWindowLen <= 50, `MotionHistory exceeded bound: ${maxWindowLen}`);
    assert.equal(sm.getState(), 'armed');
  });
});
