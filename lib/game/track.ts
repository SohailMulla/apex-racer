import { Vec2, clamp } from './types';

/**
 * The circuit is defined by hand-placed control points and smoothed with a
 * closed Catmull-Rom spline. Everything downstream (AI racing line, lap
 * detection, barrier collision) works off the sampled centre line.
 */
const CONTROL_POINTS: Vec2[] = [
  { x: 380, y: 1560 },
  { x: 900, y: 1600 },
  { x: 1500, y: 1600 },
  { x: 2050, y: 1560 },
  { x: 2400, y: 1400 },
  { x: 2500, y: 1150 },
  { x: 2420, y: 930 },
  { x: 2180, y: 860 },
  { x: 2020, y: 700 },
  { x: 2140, y: 530 },
  { x: 2340, y: 440 },
  { x: 2300, y: 250 },
  { x: 1900, y: 180 },
  { x: 1400, y: 220 },
  { x: 1000, y: 330 },
  { x: 760, y: 520 },
  { x: 620, y: 780 },
  { x: 560, y: 1080 },
  { x: 500, y: 1350 },
];

export const WORLD_SCALE = 1.62;
export const TRACK_HALF_WIDTH = 132;
export const GRASS_WIDTH = 104;

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
  };
}

export type Track = {
  /** sample count */
  n: number;
  px: Float32Array;
  py: Float32Array;
  /** unit tangent at each sample */
  tx: Float32Array;
  ty: Float32Array;
  /** unit normal (right of travel) */
  nx: Float32Array;
  ny: Float32Array;
  /** cumulative arc length at each sample */
  dist: Float32Array;
  length: number;
  /** signed curvature (1/units), positive = turning right */
  curv: Float32Array;
  /** preferred lateral offset for the racing line, in world units */
  racing: Float32Array;
  halfWidth: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
};

function resample(pts: Vec2[], count: number): Vec2[] {
  // build cumulative arc length of the closed polyline
  const n = pts.length;
  const seg: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    seg.push(d);
    total += d;
  }
  const step = total / count;
  const out: Vec2[] = [];
  let i = 0;
  let acc = 0;
  let carry = 0;
  while (out.length < count) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const d = seg[i];
    if (carry + (d - acc) >= step) {
      const need = step - carry;
      const u = (acc + need) / d;
      out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
      carry = 0;
      acc += need;
    } else {
      carry += d - acc;
      acc = 0;
      i = (i + 1) % n;
    }
  }
  return out;
}

function boxBlur(pts: Vec2[], radius: number): Vec2[] {
  const n = pts.length;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    let sx = 0;
    let sy = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = (i + k + n * 4) % n;
      sx += pts[j].x;
      sy += pts[j].y;
    }
    out.push({ x: sx / (2 * radius + 1), y: sy / (2 * radius + 1) });
  }
  return out;
}

function curvatureOf(pts: Vec2[]): number {
  // max |1/r| over the closed polyline
  const n = pts.length;
  let maxC = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n];
    const b = pts[i];
    const c = pts[(i + 1) % n];
    const v1x = b.x - a.x;
    const v1y = b.y - a.y;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y) || 1;
    const l2 = Math.hypot(v2x, v2y) || 1;
    const cross = (v1x * v2y - v1y * v2x) / (l1 * l2);
    const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
    const dTheta = Math.atan2(cross, Math.max(-1, Math.min(1, dot)));
    const ds = (l1 + l2) / 2;
    maxC = Math.max(maxC, Math.abs(dTheta / ds));
  }
  return maxC;
}

/**
 * The control polygon is only a suggestion: we resample it to uniform spacing
 * and relax it until no corner is tighter than the cars can physically take.
 * That keeps the character of the layout (hairpin stays a hairpin) without
 * ever producing a cusp.
 */
function relaxTrack(points: Vec2[], sampleCount: number, minRadius: number): Vec2[] {
  let pts = resample(points, sampleCount);
  const limit = 1 / minRadius;
  for (let pass = 0; pass < 80; pass++) {
    if (curvatureOf(pts) <= limit) break;
    pts = boxBlur(pts, 9);
    pts = resample(pts, sampleCount);
  }
  return pts;
}

function buildTrack(): Track {
  const scaled = CONTROL_POINTS.map((p) => ({ x: p.x * WORLD_SCALE, y: p.y * WORLD_SCALE }));
  const pts = relaxTrack(scaled, 700, 420);

  const count = pts.length;
  const px = new Float32Array(count);
  const py = new Float32Array(count);
  const tx = new Float32Array(count);
  const ty = new Float32Array(count);
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const dist = new Float32Array(count);
  const curv = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    px[i] = pts[i].x;
    py[i] = pts[i].y;
  }

  let acc = 0;
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const dx = px[b] - px[a];
    const dy = py[b] - py[a];
    const len = Math.hypot(dx, dy) || 1;
    tx[i] = dx / len;
    ty[i] = dy / len;
    nx[i] = -ty[i];
    ny[i] = tx[i];
    const step = Math.hypot(px[(i + 1) % count] - px[i], py[(i + 1) % count] - py[i]);
    dist[i] = acc;
    acc += step;
  }
  const total = acc;

  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const cross = tx[a] * ty[b] - ty[a] * tx[b];
    const dot = clamp(tx[a] * tx[b] + ty[a] * ty[b], -1, 1);
    const dTheta = Math.atan2(cross, dot);
    const ds = Math.hypot(px[b] - px[a], py[b] - py[a]) || 1;
    curv[i] = dTheta / ds;
  }

  // racing line: cut toward the inside of a corner, proportional to how tight it is
  const racing = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    racing[i] = clamp(curv[i] * 240, -1, 1) * (TRACK_HALF_WIDTH * 0.6);
  }
  const blur = (arr: Float32Array, radius: number) => {
    const out = new Float32Array(arr.length);
    const w = radius * 2 + 1;
    for (let i = 0; i < arr.length; i++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += arr[(i + k + arr.length) % arr.length];
      out[i] = sum / w;
    }
    return out;
  };
  let smoothed = racing;
  for (let pass = 0; pass < 5; pass++) smoothed = blur(smoothed, 5);
  racing.set(smoothed);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, px[i]);
    minY = Math.min(minY, py[i]);
    maxX = Math.max(maxX, px[i]);
    maxY = Math.max(maxY, py[i]);
  }

  return {
    n: count,
    px,
    py,
    tx,
    ty,
    nx,
    ny,
    dist,
    length: total,
    curv,
    racing,
    halfWidth: TRACK_HALF_WIDTH,
    bounds: { minX, minY, maxX, maxY },
  };
}

export const track: Track = buildTrack();

export type Projection = {
  index: number;
  /** normalised progress 0..1 */
  t: number;
  /** signed lateral distance from the centre line (+ = right of travel) */
  lateral: number;
  /** absolute distance from the centre line */
  distance: number;
  /** world position of the closest centre-line point */
  cx: number;
  cy: number;
};

/**
 * Finds the closest point on the centre line. `hint` keeps this cheap: we only
 * search a window around the last known index, which is always correct while a
 * car moves at a sane speed between frames.
 */
export function projectToTrack(x: number, y: number, hint: number | null, window = 42): Projection {
  const n = track.n;
  let best = 0;
  let bestD = Infinity;

  if (hint == null) {
    for (let i = 0; i < n; i++) {
      const dx = x - track.px[i];
      const dy = y - track.py[i];
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  } else {
    for (let k = -window; k <= window; k++) {
      const i = (Math.round(hint) + k + n * 2) % n;
      const dx = x - track.px[i];
      const dy = y - track.py[i];
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }

  // refine between the neighbouring samples for a smooth lateral value
  const prev = (best - 1 + n) % n;
  const next = (best + 1) % n;
  const segStart = bestD;
  const dxA = x - track.px[prev];
  const dyA = y - track.py[prev];
  const dA = dxA * dxA + dyA * dyA;
  const dxB = x - track.px[next];
  const dyB = y - track.py[next];
  const dB = dxB * dxB + dyB * dyB;

  let idx = best;
  let t = track.dist[best] / track.length;
  let lateral =
    (x - track.px[best]) * track.nx[best] + (y - track.py[best]) * track.ny[best];

  if (dA < segStart) {
    // closer to the previous sample: interpolate along that segment
    const segLen = Math.hypot(track.px[best] - track.px[prev], track.py[best] - track.py[prev]) || 1;
    const u = clamp(((x - track.px[prev]) * (track.px[best] - track.px[prev]) + (y - track.py[prev]) * (track.py[best] - track.py[prev])) / (segLen * segLen), 0, 1);
    idx = prev;
    t = (track.dist[prev] + u * segLen) / track.length;
    lateral = (x - track.px[prev]) * track.nx[prev] + (y - track.py[prev]) * track.ny[prev];
  } else if (dB < segStart) {
    const segLen = Math.hypot(track.px[next] - track.px[best], track.py[next] - track.py[best]) || 1;
    const u = clamp(((x - track.px[best]) * (track.px[next] - track.px[best]) + (y - track.py[best]) * (track.py[next] - track.py[best])) / (segLen * segLen), 0, 1);
    idx = best;
    t = (track.dist[best] + u * segLen) / track.length;
    lateral = (x - track.px[best]) * track.nx[best] + (y - track.py[best]) * track.ny[best];
  }

  return {
    index: idx,
    t: ((t % 1) + 1) % 1,
    lateral,
    distance: Math.abs(lateral),
    cx: track.px[idx],
    cy: track.py[idx],
  };
}

/** Point + tangent at a normalised position, with a lateral offset. */
export function sampleAt(t: number, lateral = 0) {
  const n = track.n;
  const f = (((t % 1) + 1) % 1) * n;
  const i = Math.floor(f) % n;
  const j = (i + 1) % n;
  const u = f - Math.floor(f);
  const x = track.px[i] + (track.px[j] - track.px[i]) * u + track.nx[i] * lateral;
  const y = track.py[i] + (track.py[j] - track.py[i]) * u + track.ny[i] * lateral;
  const angle = Math.atan2(track.ty[i], track.tx[i]);
  return { x, y, angle };
}

/** Puts the start line on the flattest part of the circuit, like a real grid. */
function findStartIndex(): number {
  const n = track.n;
  const win = Math.max(6, Math.round(420 / (track.length / n)));
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -win; k <= win; k++) sum += Math.abs(track.curv[(i + k + n) % n]);
    if (sum < bestScore) {
      bestScore = sum;
      best = i;
    }
  }
  return best;
}

export const START_LINE_T = findStartIndex() / track.n;

/** Grid slots behind the start line, front row first. */
export function gridSlots(count: number) {
  const slots: { x: number; y: number; angle: number }[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2;
    const back = 58 + row * 76;
    const lateral = col === 0 ? -46 : 46;
    const t = (START_LINE_T - back / track.length + 1) % 1;
    const p = sampleAt(t, lateral);
    slots.push(p);
  }
  return slots;
}
