import type { PhysicsConfig } from './config';
import { offset, vec, type Vec2 } from './vec';

export interface Pocket {
  readonly id: string;
  readonly center: Vec2;
  readonly captureRadius: number;
  /**
   * Middle of the opening between the cushion tips. This is the point to send a
   * ball to: from most of the table, the straight line to `center` clips a tip.
   */
  readonly mouth: Vec2;
}

/** A straight piece of rubber. Balls touch it on the side `normal` points to. */
export interface Segment {
  readonly a: Vec2;
  readonly b: Vec2;
  /** Unit vector from a to b. */
  readonly dir: Vec2;
  readonly length: number;
  /** Unit vector out of the rubber, towards the playing surface. */
  readonly normal: Vec2;
}

/** One of the six cushions: a nose with an angled facing at each end. */
export interface Cushion {
  readonly id: string;
  /** Back, nose, nose, back: the outline the renderer fills. */
  readonly outline: readonly [Vec2, Vec2, Vec2, Vec2];
  readonly segments: readonly [Segment, Segment, Segment];
}

export interface Table {
  readonly length: number;
  readonly width: number;
  readonly cushions: readonly Cushion[];
  readonly segments: readonly Segment[];
  readonly pockets: readonly Pocket[];
}

function segment(a: Vec2, b: Vec2, normal: Vec2): Segment {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  return { a, b, dir: vec(dx / length, dy / length), length, normal };
}

export function buildTable(config: PhysicsConfig): Table {
  const L = config.tableLength;
  const W = config.tableWidth;
  // Mouths are measured tip to tip, so at a corner each cushion stops short by mouth/√2.
  const corner = config.cornerMouth / Math.SQRT2;
  const side = config.sideMouth / 2;

  const buildCushion = (
    id: string,
    noseStart: Vec2,
    noseEnd: Vec2,
    normal: Vec2,
    startAngle: number,
    endAngle: number,
  ): Cushion => {
    const nose = segment(noseStart, noseEnd, normal);
    const depth = config.cushionDepth;
    const start = (startAngle * Math.PI) / 180;
    const end = (endAngle * Math.PI) / 180;
    // Each facing leaves the nose at its rubber angle and runs back to the rail.
    const backStart = offset(noseStart, nose.dir, depth / Math.tan(start), normal, -depth);
    const backEnd = offset(noseEnd, nose.dir, -depth / Math.tan(end), normal, -depth);
    const zero = vec(0, 0);
    const startNormal = offset(zero, nose.dir, -Math.sin(start), normal, -Math.cos(start));
    const endNormal = offset(zero, nose.dir, Math.sin(end), normal, -Math.cos(end));
    return {
      id,
      outline: [backStart, noseStart, noseEnd, backEnd],
      segments: [
        segment(backStart, noseStart, startNormal),
        nose,
        segment(noseEnd, backEnd, endNormal),
      ],
    };
  };

  const C = config.cornerFacingAngle;
  const S = config.sideFacingAngle;
  const up = vec(0, 1);
  const down = vec(0, -1);
  const cushions = [
    buildCushion('bottom-head', vec(corner, 0), vec(L / 2 - side, 0), up, C, S),
    buildCushion('bottom-foot', vec(L / 2 + side, 0), vec(L - corner, 0), up, S, C),
    buildCushion('foot', vec(L, corner), vec(L, W - corner), vec(-1, 0), C, C),
    buildCushion('top-foot', vec(L - corner, W), vec(L / 2 + side, W), down, C, S),
    buildCushion('top-head', vec(L / 2 - side, W), vec(corner, W), down, S, C),
    buildCushion('head', vec(0, W - corner), vec(0, corner), vec(1, 0), C, C),
  ];

  const r = config.pocketCaptureRadius;
  // Outward offset of a corner pocket centre from the corner, on each axis.
  const c = (config.cornerShelf + r) / Math.SQRT2 - corner / 2;
  const s = config.sideShelf + r;
  const m = corner / 2;
  const pocket = (id: string, x: number, y: number, mouth: Vec2): Pocket => ({
    id,
    center: vec(x, y),
    captureRadius: r,
    mouth,
  });

  return {
    length: L,
    width: W,
    cushions,
    segments: cushions.flatMap((cushion) => cushion.segments),
    pockets: [
      pocket('bottom-head', -c, -c, vec(m, m)),
      pocket('bottom-side', L / 2, -s, vec(L / 2, 0)),
      pocket('bottom-foot', L + c, -c, vec(L - m, m)),
      pocket('top-foot', L + c, W + c, vec(L - m, W - m)),
      pocket('top-side', L / 2, W + s, vec(L / 2, W)),
      pocket('top-head', -c, W + c, vec(m, W - m)),
    ],
  };
}
