/* One Euro Filter (Casiez et al., 2012) for low-latency, jitter-free landmark smoothing. */

import type { Point3D } from './types';

const TWO_PI = Math.PI * 2;

function smoothingFactor(te: number, cutoff: number): number {
  const r = TWO_PI * cutoff * te;
  return r / (r + 1);
}

function expSmooth(a: number, x: number, xPrev: number): number {
  return a * x + (1 - a) * xPrev;
}

export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(x: number, tSec: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }

    const te = Math.max(1 / 240, tSec - this.tPrev);
    if (te > 0.35) {
      // Long gap (lost tracking) — snap cleanly instead of drifting from old position.
      this.reset();
      return this.filter(x, tSec);
    }

    const ad = smoothingFactor(te, this.dCutoff);
    const dx = (x - this.xPrev) / te;
    const dxHat = expSmooth(ad, dx, this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = expSmooth(a, x, this.xPrev);

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = tSec;
    return xHat;
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }
}

export class OneEuroPoint3D {
  private readonly fx: OneEuroFilter;
  private readonly fy: OneEuroFilter;
  private readonly fz: OneEuroFilter;

  constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fz = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  filter(p: Point3D, tSec: number): Point3D {
    return {
      x: this.fx.filter(p.x, tSec),
      y: this.fy.filter(p.y, tSec),
      z: this.fz.filter(p.z, tSec)
    };
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}

export class OneEuroLandmarkArray {
  private filters: OneEuroPoint3D[] = [];
  private lastT = -1;
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  constructor(minCutoff = 1.5, beta = 0.05, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(points: readonly Point3D[], tSec: number): Point3D[] {
    if (points.length !== this.filters.length || (this.lastT >= 0 && tSec - this.lastT > 0.35)) {
      this.filters = points.map(
        () => new OneEuroPoint3D(this.minCutoff, this.beta, this.dCutoff)
      );
    }
    this.lastT = tSec;
    return points.map((p, i) => this.filters[i].filter(p, tSec));
  }

  reset(): void {
    for (const f of this.filters) f.reset();
    this.lastT = -1;
  }
}
