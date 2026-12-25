/* Power state machine (Phase 6).
 * States: idle -> armed -> charging -> firing -> vanished -> reappearing | left_call
 * Enforces confidence over time, sustain hysteresis, drop cancellation, cooldown, and room-plate guard.
 */

import type { PowerId } from '../effects/powers';
import type { TrackingResult } from '../tracking/types';
import { detectGesture, type GestureReading } from './detectors';
import { MotionHistory } from './motion-history';

export type PowerState =
  | 'idle'
  | 'armed'
  | 'charging'
  | 'firing'
  | 'vanished'
  | 'reappearing'
  | 'left_call';

export type PowerEvent =
  | { type: 'state'; from: PowerState; to: PowerState }
  | { type: 'need_room'; powerId: PowerId }
  | { type: 'fired'; powerId: PowerId }
  | { type: 'cancelled'; powerId: PowerId }
  | { type: 'vanished'; powerId: PowerId }
  | { type: 'reappeared'; powerId: PowerId }
  | { type: 'left_call'; powerId: PowerId };

export interface StateMachineConfig {
  /** Confidence required to enter charging. Default 0.58. */
  chargeThreshold?: number;
  /** Confidence required to remain charging (hysteresis). Default 0.42. */
  sustainThreshold?: number;
  /** How long gesture must stay below sustainThreshold before cancelling charge. Default 160ms. */
  dropGraceMs?: number;
  /** Default hold-to-charge duration (overridden per power below). */
  chargeMs?: number;
  /** Cooldown after firing/reappearing/cancellation before another gesture can trigger. Default 1400ms. */
  cooldownMs?: number;
  /** Duration of firing phase (vanish transition). Default 700ms (until full effects hook up in Phase 7+). */
  firingMs?: number;
  /** Duration of reappear fade-in. Default 420ms. */
  reappearMs?: number;
}

// Instant motion gestures (snap/swipe/toss/flick) need shorter hold times than static poses.
const POWER_CHARGE_MS: Readonly<Partial<Record<PowerId, number>>> = {
  ash: 180,
  slash: 220,
  smoke: 220,
  copies: 220,
  blur: 320,
  portal: 350,
  cards: 320
};

export interface MachineSnapshot {
  state: PowerState;
  powerId: PowerId;
  confidence: number;
  charge: number;
  firingProgress: number;
  reappearProgress: number;
  cooldownRemainingMs: number;
  detail: string;
}

export class PowerStateMachine {
  private state: PowerState = 'idle';
  private powerId: PowerId;
  private readonly history = new MotionHistory(1500);

  private chargeThreshold: number;
  private sustainThreshold: number;
  private readonly dropGraceMs: number;
  private defaultChargeMs: number;
  private cooldownMs: number;
  private firingMs: number;
  private reappearMs: number;

  private confidence = 0;
  private detail = '';
  private charge = 0;
  private chargeStartedAt = 0;
  private lastAboveAt = 0;
  private phaseStartedAt = 0;
  private cooldownUntil = 0;
  private lastReadingAt = 0;

  private readonly listeners = new Set<(event: PowerEvent) => void>();

  constructor(initialPower: PowerId, config: StateMachineConfig = {}) {
    this.powerId = initialPower;
    this.chargeThreshold = config.chargeThreshold ?? 0.58;
    this.sustainThreshold = config.sustainThreshold ?? 0.42;
    this.dropGraceMs = config.dropGraceMs ?? 160;
    this.defaultChargeMs = config.chargeMs ?? 650;
    this.cooldownMs = config.cooldownMs ?? 1400;
    this.firingMs = config.firingMs ?? 700;
    this.reappearMs = config.reappearMs ?? 420;
  }

  onEvent(listener: (event: PowerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: PowerEvent): void {
    for (const l of this.listeners) l(event);
  }

  private transition(to: PowerState): void {
    if (this.state === to) return;
    const from = this.state;
    this.state = to;
    this.emit({ type: 'state', from, to });
  }

  private chargeDurationMs(): number {
    return POWER_CHARGE_MS[this.powerId] ?? this.defaultChargeMs;
  }

  selectPower(powerId: PowerId, firingMs?: number): void {
    if (firingMs !== undefined) this.firingMs = firingMs;
    if (this.powerId === powerId) return;
    this.powerId = powerId;
    this.history.clear();
    this.confidence = 0;
    this.detail = '';
    this.charge = 0;
    if (this.state === 'charging') {
      this.transition('armed');
    }
  }

  setFiringMs(ms: number): void {
    this.firingMs = Math.max(200, ms);
  }

  setThresholds(cfg: {
    chargeThreshold: number;
    sustainThreshold: number;
    chargeMs: number;
  }): void {
    this.chargeThreshold = Math.max(0.2, Math.min(0.95, cfg.chargeThreshold));
    this.sustainThreshold = Math.max(0.15, Math.min(this.chargeThreshold, cfg.sustainThreshold));
    this.defaultChargeMs = Math.max(150, cfg.chargeMs);
  }

  arm(): void {
    if (this.state === 'idle') {
      this.charge = 0;
      this.transition('armed');
    }
  }

  disarm(): void {
    if (this.state === 'armed' || this.state === 'charging') {
      const wasCharging = this.state === 'charging';
      this.charge = 0;
      this.transition('idle');
      if (wasCharging) this.emit({ type: 'cancelled', powerId: this.powerId });
    }
  }

  cancel(): void {
    if (this.state === 'charging') {
      this.charge = 0;
      this.transition('armed');
      this.emit({ type: 'cancelled', powerId: this.powerId });
    }
  }

  manualFire(nowMs: number, hasRoomPlate: boolean): boolean {
    if (this.state !== 'idle' && this.state !== 'armed' && this.state !== 'charging') {
      return false;
    }
    if (!hasRoomPlate) {
      this.charge = 0;
      if (this.state === 'charging') this.transition('armed');
      this.cooldownUntil = nowMs + Math.min(800, this.cooldownMs);
      this.emit({ type: 'need_room', powerId: this.powerId });
      return false;
    }
    this.charge = 1;
    this.phaseStartedAt = nowMs;
    this.transition('firing');
    this.emit({ type: 'fired', powerId: this.powerId });
    return true;
  }

  reappear(nowMs: number): void {
    if (this.state !== 'vanished') return;
    this.phaseStartedAt = nowMs;
    this.transition('reappearing');
  }

  leaveCall(): void {
    if (this.state !== 'vanished') return;
    this.transition('left_call');
    this.emit({ type: 'left_call', powerId: this.powerId });
  }

  rejoin(nowMs: number): void {
    if (this.state !== 'left_call') return;
    this.cooldownUntil = nowMs + this.cooldownMs;
    this.charge = 0;
    this.transition('armed');
    this.emit({ type: 'reappeared', powerId: this.powerId });
  }

  /**
   * Feeds a fresh tracking result into ONLY the selected power's detector and advances state.
   */
  updateTracking(result: TrackingResult, hasRoomPlate: boolean): GestureReading {
    const nowMs = result.timestamp;
    this.history.push(result);
    this.lastReadingAt = nowMs;

    const reading = detectGesture(this.powerId, result, this.history);
    // Smooth readout meter slightly so UI doesn't jitter violently.
    this.confidence =
      reading.confidence > this.confidence
        ? reading.confidence * 0.7 + this.confidence * 0.3
        : reading.confidence * 0.45 + this.confidence * 0.55;
    this.detail = reading.detail;

    if (nowMs < this.cooldownUntil) {
      if (this.state === 'charging') {
        this.charge = 0;
        this.transition('armed');
      }
      return reading;
    }

    if (this.state === 'armed') {
      if (reading.confidence >= this.chargeThreshold) {
        this.chargeStartedAt = nowMs;
        this.lastAboveAt = nowMs;
        this.charge = 0.05;
        this.transition('charging');
      }
      return reading;
    }

    if (this.state === 'charging') {
      if (reading.confidence >= this.sustainThreshold) {
        this.lastAboveAt = nowMs;
        const needed = this.chargeDurationMs();
        this.charge = Math.min(1, (nowMs - this.chargeStartedAt) / Math.max(1, needed));

        if (this.charge >= 1) {
          if (!hasRoomPlate) {
            this.charge = 0;
            this.cooldownUntil = nowMs + this.cooldownMs;
            this.transition('armed');
            this.emit({ type: 'need_room', powerId: this.powerId });
          } else {
            this.phaseStartedAt = nowMs;
            this.transition('firing');
            this.emit({ type: 'fired', powerId: this.powerId });
          }
        }
      } else if (nowMs - this.lastAboveAt > this.dropGraceMs) {
        // Gesture dropped while charging — cancel cleanly back to armed.
        this.charge = 0;
        this.transition('armed');
        this.emit({ type: 'cancelled', powerId: this.powerId });
      }
    }

    return reading;
  }

  /**
   * Advances time-based firing / reappearing transitions independently of tracking cadence.
   */
  tick(nowMs: number): void {
    if (this.state === 'charging' && this.lastReadingAt > 0 && nowMs - this.lastAboveAt > this.dropGraceMs * 3) {
      this.charge = 0;
      this.transition('armed');
      this.emit({ type: 'cancelled', powerId: this.powerId });
      return;
    }

    if (this.state === 'firing') {
      if (nowMs - this.phaseStartedAt >= this.firingMs) {
        this.cooldownUntil = nowMs + this.cooldownMs;
        this.transition('vanished');
        this.emit({ type: 'vanished', powerId: this.powerId });
      }
      return;
    }

    if (this.state === 'reappearing') {
      if (nowMs - this.phaseStartedAt >= this.reappearMs) {
        this.charge = 0;
        this.cooldownUntil = nowMs + this.cooldownMs;
        this.transition('armed');
        this.emit({ type: 'reappeared', powerId: this.powerId });
      }
    }
  }

  getState(): PowerState {
    return this.state;
  }

  getPowerId(): PowerId {
    return this.powerId;
  }

  getSnapshot(nowMs = performance.now()): MachineSnapshot {
    const firingProgress =
      this.state === 'firing'
        ? Math.min(1, Math.max(0, (nowMs - this.phaseStartedAt) / Math.max(1, this.firingMs)))
        : this.state === 'vanished' || this.state === 'left_call'
          ? 1
          : 0;

    const reappearProgress =
      this.state === 'reappearing'
        ? Math.min(1, Math.max(0, (nowMs - this.phaseStartedAt) / Math.max(1, this.reappearMs)))
        : 0;

    return {
      state: this.state,
      powerId: this.powerId,
      confidence: this.confidence,
      charge: this.charge,
      firingProgress,
      reappearProgress,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - nowMs),
      detail: this.detail
    };
  }
}
