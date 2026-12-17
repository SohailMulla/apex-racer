import { CAR_LENGTH, CAR_WIDTH, CarState, clamp, lerp } from './types';
import { GRASS_WIDTH, START_LINE_T, sampleAt, track } from './track';

export type SkidMark = { x1: number; y1: number; x2: number; y2: number; life: number };
export type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  kind: 'smoke' | 'dust' | 'spark';
};

export type Camera = { x: number; y: number; zoom: number; shake: number };

const PALETTE = {
  ground: '#16241e',
  groundAlt: '#1a2c25',
  grassTuft: '#274235',
  asphalt: '#3a4049',
  asphaltDark: '#2b3037',
  kerbRed: '#e04a4a',
  kerbWhite: '#eef1f5',
  barrier: '#0d1013',
  barrierDash: '#c9d2da',
  startDark: '#1a1d21',
  startLight: '#e8ecf0',
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const LAYER_ORIGIN = {
  x: track.bounds.minX - 340,
  y: track.bounds.minY - 340,
};
export const LAYER_SIZE = {
  w: track.bounds.maxX - track.bounds.minX + 680,
  h: track.bounds.maxY - track.bounds.minY + 680,
};

function noiseTile() {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const g = c.getContext('2d')!;
  const img = g.createImageData(96, 96);
  const rand = mulberry32(7);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (rand() - 0.5) * 90;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Paints the whole circuit once into an offscreen canvas. */
export function buildTrackLayer(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(LAYER_SIZE.w);
  canvas.height = Math.ceil(LAYER_SIZE.h);
  const ctx = canvas.getContext('2d')!;
  const ox = -LAYER_ORIGIN.x;
  const oy = -LAYER_ORIGIN.y;
  const n = track.n;

  ctx.translate(ox, oy);

  // ---- ground ----
  const grad = ctx.createLinearGradient(0, 0, LAYER_SIZE.w, LAYER_SIZE.h);
  grad.addColorStop(0, PALETTE.groundAlt);
  grad.addColorStop(0.55, PALETTE.ground);
  grad.addColorStop(1, PALETTE.groundAlt);
  ctx.fillStyle = grad;
  ctx.fillRect(-ox, -oy, LAYER_SIZE.w, LAYER_SIZE.h);

  // grass texture
  const rand = mulberry32(42);
  ctx.strokeStyle = PALETTE.grassTuft;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 2600; i++) {
    const x = LAYER_ORIGIN.x + rand() * LAYER_SIZE.w;
    const y = LAYER_ORIGIN.y + rand() * LAYER_SIZE.h;
    const a = rand() * Math.PI;
    const len = 4 + rand() * 9;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
  }
  ctx.stroke();

  // soft vignette so the edges of the world fall away
  const vg = ctx.createRadialGradient(
    track.bounds.minX + (track.bounds.maxX - track.bounds.minX) / 2,
    track.bounds.minY + (track.bounds.maxY - track.bounds.minY) / 2,
    380,
    track.bounds.minX + (track.bounds.maxX - track.bounds.minX) / 2,
    track.bounds.minY + (track.bounds.maxY - track.bounds.minY) / 2,
    1900
  );
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(-ox, -oy, LAYER_SIZE.w, LAYER_SIZE.h);

  // ---- road path ----
  const road = new Path2D();
  road.moveTo(track.px[0], track.py[0]);
  for (let i = 1; i < n; i++) road.lineTo(track.px[i], track.py[i]);
  road.closePath();

  // grass run-off ring under the barrier
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#1b2a24';
  ctx.lineWidth = (track.halfWidth + GRASS_WIDTH) * 2;
  ctx.stroke(road);

  // asphalt
  ctx.strokeStyle = PALETTE.asphalt;
  ctx.lineWidth = track.halfWidth * 2;
  ctx.stroke(road);

  // asphalt grain
  ctx.save();
  ctx.clip(road, 'nonzero');
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = ctx.createPattern(noiseTile(), 'repeat')!;
  ctx.fillRect(-ox, -oy, LAYER_SIZE.w, LAYER_SIZE.h);
  ctx.globalAlpha = 1;
  ctx.restore();

  // inner shading at the edges of the tarmac
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 6;
  ctx.stroke(road);

  // rubbered-in racing groove, so the ideal line is readable from above
  const groove = new Path2D();
  for (let i = 0; i <= n; i += 2) {
    const k = i % n;
    const x = track.px[k] + track.nx[k] * track.racing[k];
    const y = track.py[k] + track.ny[k] * track.racing[k];
    if (i === 0) groove.moveTo(x, y);
    else groove.lineTo(x, y);
  }
  groove.closePath();
  for (const [w, a] of [
    [track.halfWidth * 1.05, 0.06],
    [track.halfWidth * 0.78, 0.07],
    [track.halfWidth * 0.5, 0.07],
  ] as [number, number][]) {
    ctx.strokeStyle = `rgba(0,0,0,${a})`;
    ctx.lineWidth = w;
    ctx.stroke(groove);
  }

  // ---- kerbs ----
  const kerbWidth = 13;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const block = Math.floor(i / 5) % 2;
    ctx.fillStyle = block === 0 ? PALETTE.kerbRed : PALETTE.kerbWhite;
    for (const side of [1, -1]) {
      const ax = track.px[i] + track.nx[i] * side * track.halfWidth;
      const ay = track.py[i] + track.ny[i] * side * track.halfWidth;
      const bx = track.px[j] + track.nx[j] * side * track.halfWidth;
      const by = track.py[j] + track.ny[j] * side * track.halfWidth;
      const cx = track.px[j] + track.nx[j] * side * (track.halfWidth - kerbWidth);
      const cy = track.py[j] + track.ny[j] * side * (track.halfWidth - kerbWidth);
      const dx = track.px[i] + track.nx[i] * side * (track.halfWidth - kerbWidth);
      const dy = track.py[i] + track.ny[i] * side * (track.halfWidth - kerbWidth);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.lineTo(dx, dy);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ---- barrier ----
  const barrierPath = new Path2D();
  const bW = track.halfWidth + GRASS_WIDTH;
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const x = track.px[k] + track.nx[k] * bW;
    const y = track.py[k] + track.ny[k] * bW;
    if (i === 0) barrierPath.moveTo(x, y);
    else barrierPath.lineTo(x, y);
  }
  for (let i = n; i >= 0; i--) {
    const k = i % n;
    const x = track.px[k] - track.nx[k] * bW;
    const y = track.py[k] - track.ny[k] * bW;
    if (i === n) barrierPath.lineTo(x, y);
    else barrierPath.lineTo(x, y);
  }
  barrierPath.closePath();

  ctx.strokeStyle = PALETTE.barrier;
  ctx.lineWidth = 11;
  const inner = new Path2D();
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const x = track.px[k] + track.nx[k] * bW;
    const y = track.py[k] + track.ny[k] * bW;
    if (i === 0) inner.moveTo(x, y);
    else inner.lineTo(x, y);
  }
  ctx.stroke(inner);
  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = PALETTE.barrierDash;
  ctx.lineWidth = 4;
  ctx.stroke(inner);
  ctx.setLineDash([]);

  const outer = new Path2D();
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const x = track.px[k] - track.nx[k] * bW;
    const y = track.py[k] - track.ny[k] * bW;
    if (i === 0) outer.moveTo(x, y);
    else outer.lineTo(x, y);
  }
  ctx.strokeStyle = PALETTE.barrier;
  ctx.lineWidth = 11;
  ctx.stroke(outer);
  ctx.setLineDash([18, 18]);
  ctx.strokeStyle = PALETTE.barrierDash;
  ctx.lineWidth = 4;
  ctx.stroke(outer);
  ctx.setLineDash([]);

  // ---- tyre stacks on the outside of the tightest corners ----
  const tyreSpots: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i += 14) {
    if (Math.abs(track.curv[i]) > 0.0034) {
      const side = track.curv[i] > 0 ? -1 : 1;
      tyreSpots.push({
        x: track.px[i] + track.nx[i] * side * (bW - 26),
        y: track.py[i] + track.ny[i] * side * (bW - 26),
      });
    }
  }
  for (const s of tyreSpots) {
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(s.x + 3, s.y + 4, 15, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b1e22';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3a4048';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#2a2f36';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- start / finish line ----
  const startIdx = 0;
  const sx = track.px[startIdx];
  const sy = track.py[startIdx];
  const nxv = track.nx[startIdx];
  const nyv = track.ny[startIdx];
  const txv = track.tx[startIdx];
  const tyv = track.ty[startIdx];
  const squares = 12;
  const depth = 26;
  for (let row = 0; row < 2; row++) {
    for (let c = 0; c < squares; c++) {
      const t0 = (c / squares) * 2 - 1;
      const t1 = ((c + 1) / squares) * 2 - 1;
      const light = (row + c) % 2 === 0;
      ctx.fillStyle = light ? PALETTE.startLight : PALETTE.startDark;
      const ax = sx + nxv * t0 * track.halfWidth + txv * row * depth;
      const ay = sy + nyv * t0 * track.halfWidth + tyv * row * depth;
      const bx = sx + nxv * t1 * track.halfWidth + txv * row * depth;
      const by = sy + nyv * t1 * track.halfWidth + tyv * row * depth;
      const cx2 = bx + txv * depth;
      const cy2 = by + tyv * depth;
      const dx2 = ax + txv * depth;
      const dy2 = ay + tyv * depth;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx2, cy2);
      ctx.lineTo(dx2, dy2);
      ctx.closePath();
      ctx.fill();
    }
  }

  // ---- painted track name on the tarmac ----
  const label = sampleAt(START_LINE_T + 0.026, 0);
  ctx.save();
  ctx.translate(label.x, label.y);
  ctx.rotate(label.angle);
  ctx.fillStyle = 'rgba(255,255,255,0.09)';
  ctx.font = '800 54px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = '10px';
  ctx.fillText('APEX GP', 0, 0);
  ctx.restore();

  // grid boxes
  for (let i = 0; i < 6; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2;
    const t = (START_LINE_T - (58 + row * 76) / track.length + 1) % 1;
    const p = sampleAt(t, col === 0 ? -46 : 46);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.strokeRect(-26, -16, 52, 32);
    ctx.restore();
  }

  return canvas;
}

export function drawCar(ctx: CanvasRenderingContext2D, car: CarState, isPlayer: boolean, steerVis = 0) {
  const L = CAR_LENGTH;
  const W = CAR_WIDTH;
  ctx.save();
  ctx.translate(car.pos.x, car.pos.y);
  ctx.rotate(car.angle);

  if (isPlayer) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, L * 0.82, W * 0.95, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  roundRect(ctx, -L / 2 + 3, -W / 2 + 5, L, W, 7);
  ctx.fill();

  // wheels
  ctx.fillStyle = '#101216';
  const wheelW = 10;
  const wheelH = 6;
  for (const [wx, wy, turn] of [
    [L * 0.28, -W / 2 - 1, true],
    [L * 0.28, W / 2 + 1, true],
    [-L * 0.3, -W / 2 - 1, false],
    [-L * 0.3, W / 2 + 1, false],
  ] as [number, number, boolean][]) {
    ctx.save();
    ctx.translate(wx, wy);
    if (turn) ctx.rotate(steerVis * 0.5);
    roundRect(ctx, -wheelW / 2, -wheelH / 2, wheelW, wheelH, 2);
    ctx.fill();
    ctx.restore();
  }

  // body
  const bodyGrad = ctx.createLinearGradient(0, -W / 2, 0, W / 2);
  bodyGrad.addColorStop(0, car.color);
  bodyGrad.addColorStop(0.5, shade(car.color, 1.16));
  bodyGrad.addColorStop(1, shade(car.color, 0.72));
  ctx.fillStyle = bodyGrad;
  roundRect(ctx, -L / 2, -W / 2, L, W, 7);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // nose + cockpit
  ctx.fillStyle = 'rgba(10,14,20,0.82)';
  roundRect(ctx, L * 0.02, -W / 2 + 4, L * 0.24, W - 8, 3);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(ctx, -L * 0.12, -W / 2 + 5, L * 0.16, W - 10, 3);
  ctx.fill();

  // rear wing
  ctx.fillStyle = shade(car.color, 0.55);
  roundRect(ctx, -L / 2 - 2, -W / 2 - 2, 7, W + 4, 2);
  ctx.fill();

  // headlights
  ctx.fillStyle = '#fff6c9';
  ctx.fillRect(L / 2 - 6, -W / 2 + 3, 3, 5);
  ctx.fillRect(L / 2 - 6, W / 2 - 8, 3, 5);

  // racing stripe
  ctx.fillStyle = car.accent;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(-L / 2 + 6, -2, L - 14, 4);
  ctx.globalAlpha = 1;

  if (isPlayer) {
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.6;
    roundRect(ctx, -L / 2, -W / 2, L, W, 7);
    ctx.stroke();
  }

  ctx.restore();
}

function shade(hex: string, mul: number) {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const c = (v: number) => clamp(Math.round(v * mul), 0, 255);
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  cars: CarState[],
  playerId: number,
  w: number,
  h: number
) {
  const pad = 18;
  const mapW = Math.min(190, w * 0.34);
  const scale = mapW / (track.bounds.maxX - track.bounds.minX + 320);
  const mapH = (track.bounds.maxY - track.bounds.minY + 320) * scale;
  const x0 = pad;
  const y0 = h - mapH - pad;

  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = 'rgba(9,12,15,0.62)';
  roundRect(ctx, x0 - 8, y0 - 8, mapW + 16, mapH + 16, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const toX = (wx: number) => x0 + (wx - track.bounds.minX + 160) * scale;
  const toY = (wy: number) => y0 + (wy - track.bounds.minY + 160) * scale;

  ctx.beginPath();
  for (let i = 0; i <= track.n; i += 2) {
    const k = i % track.n;
    const x = toX(track.px[k]);
    const y = toY(track.py[k]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = Math.max(2, mapW * 0.026);
  ctx.lineJoin = 'round';
  ctx.stroke();

  for (const car of cars) {
    const x = toX(car.pos.x);
    const y = toY(car.pos.y);
    const isPlayer = car.id === playerId;
    ctx.beginPath();
    ctx.arc(x, y, isPlayer ? 4.2 : 3, 0, Math.PI * 2);
    ctx.fillStyle = isPlayer ? '#ffffff' : car.color;
    ctx.fill();
    if (isPlayer) {
      ctx.strokeStyle = car.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();
}
