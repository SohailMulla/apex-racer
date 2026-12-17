import {
  CAR_LENGTH,
  CarState,
  GamePhase,
  MAX_SPEED,
  RaceResult,
  TOTAL_LAPS,
  clamp,
  lerp,
} from './types';
import { START_LINE_T, gridSlots, sampleAt, track } from './track';
import { createCar, resolveCarCollision, stepCar } from './car';
import { aiInput } from './ai';
import { InputController } from './input';
import { RaceAudio } from './audio';
import {
  Camera,
  LAYER_ORIGIN,
  LAYER_SIZE,
  Particle,
  SkidMark,
  buildTrackLayer,
  drawCar,
  drawMinimap,
} from './render';

export type HudStats = {
  phase: GamePhase;
  lap: number;
  totalLaps: number;
  position: number;
  totalCars: number;
  lapTime: number;
  bestLap: number | null;
  lastLap: number | null;
  speed: number;
  countdown: number;
  drifting: boolean;
  offTrack: boolean;
  revs: number;
};

export type GameCallbacks = {
  onStats: (s: HudStats) => void;
  onPhase: (p: GamePhase) => void;
  onFinish: (results: RaceResult[]) => void;
  onLap: (lap: number, time: number, best: boolean) => void;
};

const RIVALS = [
  { name: 'Vex', color: '#3f8cff', accent: '#dbe9ff', pace: 0.945, cornering: 1.0, bias: -0.15 },
  { name: 'Nyx', color: '#b26bff', accent: '#f0e2ff', pace: 0.925, cornering: 0.95, bias: 0.22 },
  { name: 'Rook', color: '#ffb020', accent: '#fff2d0', pace: 0.965, cornering: 1.05, bias: -0.3 },
  { name: 'Sable', color: '#41d68a', accent: '#d8ffe9', pace: 0.905, cornering: 0.92, bias: 0.1 },
  { name: 'Onyx', color: '#8b95a5', accent: '#eef2f7', pace: 0.985, cornering: 1.08, bias: 0.35 },
];

const BEST_LAP_KEY = 'apex-racer:best-lap';

export class RaceGame {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private layer: HTMLCanvasElement;
  private input = new InputController();
  audio = new RaceAudio();

  cars: CarState[] = [];
  player!: CarState;
  phase: GamePhase = 'idle';
  private raceTime = 0;
  private countdown = 0;
  private raf = 0;
  private lastTs = 0;
  private acc = 0;
  private running = false;

  camera: Camera = { x: 0, y: 0, zoom: 1, shake: 0 };
  private baseZoom = 1;
  private particles: Particle[] = [];
  private skids: SkidMark[] = [];
  private results: RaceResult[] = [];
  bestLapStored: number | null = null;
  private steerVis = 0;
  private detachInput: (() => void) | null = null;
  private finishedAt = 0;
  /** ?demo=1 hands the player car to the AI so the race can drive itself */
  demoMode = false;

  constructor(private canvasEl: HTMLCanvasElement, private cb: GameCallbacks) {
    this.canvas = canvasEl;
    const ctx = canvasEl.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.layer = buildTrackLayer();
    try {
      const stored = localStorage.getItem(BEST_LAP_KEY);
      this.bestLapStored = stored ? Number(stored) : null;
    } catch {
      this.bestLapStored = null;
    }
    this.resize();

    try {
      this.demoMode = new URLSearchParams(window.location.search).get('demo') === '1';
    } catch {
      this.demoMode = false;
    }

    // put the grid on the circuit so the start screen has the track behind it
    const grid = this.buildGrid();
    this.cars = grid.cars;
    this.player = grid.player;
    const cam = sampleAt(START_LINE_T - 260 / track.length, 0);
    this.camera = { x: cam.x, y: cam.y, zoom: this.baseZoom * 0.62, shake: 0 };
    this.run();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, rect.width);
    const h = Math.max(320, rect.height);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    const portrait = h > w;
    // keep the car readable and still show the next corner at any aspect ratio
    this.baseZoom = Math.min(h / 700, w / (portrait ? 520 : 700));
  }

  attachInput() {
    this.detachInput = this.input.attach(window);
    this.input.onKeyDown = (code) => {
      if (code === 'Enter' || code === 'Space') {
        if (this.phase === 'idle' || this.phase === 'finished') this.startRace();
      }
    };
  }

  setTouch(next: Parameters<InputController['setTouch']>[0]) {
    this.input.setTouch(next);
  }

  private buildGrid(): { cars: CarState[]; player: CarState } {
    const slots = gridSlots(RIVALS.length + 1);
    const cars: CarState[] = [];

    RIVALS.forEach((r, i) => {
      const slot = slots[i];
      cars.push(
        createCar({
          id: i + 1,
          isPlayer: false,
          name: r.name,
          color: r.color,
          accent: r.accent,
          x: slot.x,
          y: slot.y,
          angle: slot.angle,
          ai: {
            pace: r.pace,
            basePace: r.pace,
            lookAhead: 0.55,
            bias: r.bias,
            cornering: r.cornering,
            wobblePhase: i * 1.7,
          },
        })
      );
    });

    const pSlot = slots[RIVALS.length];
    const player = createCar({
      id: 0,
      isPlayer: true,
      name: 'YOU',
      color: '#ff4d3d',
      accent: '#ffd166',
      x: pSlot.x,
      y: pSlot.y,
      angle: pSlot.angle,
      ai: this.demoMode
        ? { pace: 0.955, basePace: 0.955, lookAhead: 0.55, bias: 0, cornering: 1.0, wobblePhase: 2.4 }
        : undefined,
    });
    cars.push(player);

    for (const c of cars) {
      c.lapStart = 0;
      c.bestLapTime = null;
    }
    return { cars, player };
  }

  startRace() {
    const { cars, player } = this.buildGrid();
    this.cars = cars;
    this.player = player;
    this.raceTime = 0;
    this.countdown = 3.6;
    this.acc = 0;
    this.particles = [];
    this.skids = [];
    this.results = [];
    this.finishedAt = 0;
    this.phase = 'countdown';
    this.cb.onPhase(this.phase);

    const camTarget = sampleAt(START_LINE_T, 0);
    this.camera = { x: camTarget.x, y: camTarget.y, zoom: this.baseZoom, shake: 0 };

    this.audio.start();
    this.audio.blip(520, 0.16, 'sine', 0.2);

    if (!this.running) this.run();
  }

  private run() {
    this.running = true;
    this.lastTs = performance.now();
    const loop = (ts: number) => {
      if (!this.running) return;
      const rawDt = (ts - this.lastTs) / 1000;
      this.lastTs = ts;
      const dt = clamp(rawDt, 0, 0.05);
      this.update(dt);
      this.render();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.detachInput?.();
    this.audio.dispose();
  }

  pause() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private update(dt: number) {
    if (this.phase === 'countdown') {
      const before = this.countdown;
      this.countdown -= dt;
      if (Math.ceil(before) !== Math.ceil(this.countdown) && this.countdown > 0) {
        this.audio.blip(520, 0.16, 'sine', 0.2);
      }
      if (this.countdown <= 0) {
        this.phase = 'racing';
        this.cb.onPhase(this.phase);
        this.audio.blip(880, 0.3, 'triangle', 0.24);
      }
    }

    if (this.phase === 'racing' || this.phase === 'finished') {
      if (this.phase === 'racing') this.raceTime += dt * 1000;

      const step = 1 / 120;
      this.acc += dt;
      let guard = 0;
      while (this.acc >= step && guard < 12) {
        this.acc -= step;
        guard++;
        this.physicsStep(step);
      }
    }

    // camera (held still on the grid preview until the race starts)
    const p = this.player;
    if (p && this.phase !== 'idle') {
      const speedRatio = clamp(Math.abs(p.speed) / MAX_SPEED, 0, 1);
      const tx = p.pos.x + p.vel.x * 0.14;
      const ty = p.pos.y + p.vel.y * 0.14;
      const k = 1 - Math.exp(-dt * 5.5);
      this.camera.x = lerp(this.camera.x, tx, k);
      this.camera.y = lerp(this.camera.y, ty, k);
      const targetZoom = this.baseZoom * (1 - speedRatio * 0.14);
      this.camera.zoom = lerp(this.camera.zoom, targetZoom, 1 - Math.exp(-dt * 2.5));
      this.camera.shake = Math.max(0, this.camera.shake - dt * 3.2);
      this.steerVis = lerp(this.steerVis, this.input.read().steer, 1 - Math.exp(-dt * 10));
    }

    this.updateParticles(dt);
    this.emitStats();
  }

  private physicsStep(dt: number) {
    const allowInput = this.phase === 'racing';
    const playerInput = this.input.read();

    // gentle rubber-banding keeps the pack honest without feeling scripted
    const playerDist = this.player?.raceDistance ?? 0;
    for (const car of this.cars) {
      if (car.isPlayer || !car.ai) continue;
      const gap = car.raceDistance - playerDist;
      const adjust = clamp(-gap / 9000, -0.05, 0.045);
      car.ai.pace = (car.ai.basePace ?? car.ai.pace) * (1 + adjust);
    }

    for (const car of this.cars) {
      const input =
        car.isPlayer && !(this.demoMode && car.ai)
          ? playerInput
          : aiInput(car, this.cars, this.raceTime, dt);
      const events = stepCar(car, input, dt, this.raceTime, car.isPlayer ? allowInput : allowInput || this.phase === 'finished');

      if (events.wallHit && events.wallHit > 60) {
        if (car.isPlayer) {
          this.camera.shake = Math.min(1, 0.25 + events.wallHit / 900);
          this.audio.crash(events.wallHit / 400);
          for (let i = 0; i < 8; i++) this.spawnSpark(car);
        }
      }

      if (car.isPlayer && events.lapCompleted != null) {
        const isBest = car.bestLapTime != null && events.lapCompleted <= car.bestLapTime;
        this.cb.onLap(car.laps, events.lapCompleted, isBest);
        this.audio.blip(isBest ? 1040 : 780, 0.16, 'triangle', 0.2);
        if (car.bestLapTime != null) {
          this.bestLapStored = car.bestLapTime;
          try {
            localStorage.setItem(BEST_LAP_KEY, String(car.bestLapTime));
          } catch {
            /* storage may be unavailable */
          }
        }
      }

      // effects
      const slipRatio = Math.min(1, Math.abs(car.slip) / 260);
      if (slipRatio > 0.28 && Math.abs(car.speed) > 90) {
        this.addSkid(car);
        if (car.isPlayer && Math.random() < 0.22) this.spawnSmoke(car, slipRatio);
      }
      if (car.onGrass && Math.abs(car.speed) > 60 && Math.random() < 0.5) {
        this.spawnDust(car);
      }
    }

    for (let i = 0; i < this.cars.length; i++) {
      for (let j = i + 1; j < this.cars.length; j++) {
        const hit = resolveCarCollision(this.cars[i], this.cars[j]);
        if (hit > 40 && (this.cars[i].isPlayer || this.cars[j].isPlayer)) {
          this.camera.shake = Math.min(0.7, hit / 700);
        }
      }
    }

    if (this.player?.finished && this.phase === 'racing') {
      this.finishedAt = this.raceTime;
      this.phase = 'finished';
      this.results = this.buildResults();
      this.cb.onPhase(this.phase);
      this.cb.onFinish(this.results);
      this.audio.blip(660, 0.5, 'triangle', 0.22);
    }
  }

  private buildResults(): RaceResult[] {
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.raceDistance - a.raceDistance;
    });
    return sorted.map((c, i) => ({
      position: i + 1,
      name: c.name,
      isPlayer: c.isPlayer,
      time: c.finished ? c.finishTime : null,
      bestLap: c.bestLapTime,
      color: c.color,
    }));
  }

  private playerPosition() {
    const sorted = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 0) - (b.finishTime ?? 0);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.raceDistance - a.raceDistance;
    });
    return sorted.findIndex((c) => c.isPlayer) + 1;
  }

  private emitStats() {
    const p = this.player;
    if (!p) return;
    const lapTime = this.phase === 'racing' ? this.raceTime - p.lapStart : p.lastLapTime ?? 0;
    this.cb.onStats({
      phase: this.phase,
      lap: Math.min(TOTAL_LAPS, p.laps + 1),
      totalLaps: TOTAL_LAPS,
      position: this.playerPosition(),
      totalCars: this.cars.length,
      lapTime: this.phase === 'racing' ? lapTime : p.lastLapTime ?? 0,
      bestLap: p.bestLapTime ?? this.bestLapStored,
      lastLap: p.lastLapTime,
      speed: Math.abs(p.speed) * 0.52,
      countdown: Math.max(0, this.countdown),
      drifting: Math.abs(p.slip) > 120 && Math.abs(p.speed) > 120,
      offTrack: p.onGrass,
      revs: clamp(Math.abs(p.speed) / MAX_SPEED, 0, 1),
    });
    if (this.phase === 'racing' || this.phase === 'finished') {
      this.audio.update(
        clamp(Math.abs(p.speed) / MAX_SPEED, 0, 1),
        this.input.read().throttle,
        Math.abs(p.slip) / 240
      );
    } else {
      this.audio.silenceEngine();
    }
  }

  private addSkid(car: CarState) {
    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    const rear = -CAR_LENGTH * 0.32;
    for (const side of [-1, 1]) {
      const x = car.pos.x + cos * rear - sin * side * 9;
      const y = car.pos.y + sin * rear + cos * side * 9;
      this.skids.push({ x1: x, y1: y, x2: x, y2: y, life: 1 });
    }
    if (this.skids.length > 900) this.skids.splice(0, this.skids.length - 900);
  }

  private spawnSmoke(car: CarState, intensity: number) {
    const cos = Math.cos(car.angle);
    const sin = Math.sin(car.angle);
    this.particles.push({
      x: car.pos.x - cos * 18 + (Math.random() - 0.5) * 12,
      y: car.pos.y - sin * 18 + (Math.random() - 0.5) * 12,
      vx: -car.vel.x * 0.08 + (Math.random() - 0.5) * 40,
      vy: -car.vel.y * 0.08 + (Math.random() - 0.5) * 40,
      life: 0.6 + Math.random() * 0.5,
      maxLife: 1.1,
      size: 5 + Math.random() * 7 * intensity,
      kind: 'smoke',
    });
  }

  private spawnDust(car: CarState) {
    this.particles.push({
      x: car.pos.x + (Math.random() - 0.5) * 20,
      y: car.pos.y + (Math.random() - 0.5) * 20,
      vx: -car.vel.x * 0.12 + (Math.random() - 0.5) * 60,
      vy: -car.vel.y * 0.12 + (Math.random() - 0.5) * 60,
      life: 0.5 + Math.random() * 0.4,
      maxLife: 0.9,
      size: 6 + Math.random() * 8,
      kind: 'dust',
    });
  }

  private spawnSpark(car: CarState) {
    this.particles.push({
      x: car.pos.x,
      y: car.pos.y,
      vx: (Math.random() - 0.5) * 260,
      vy: (Math.random() - 0.5) * 260,
      life: 0.3 + Math.random() * 0.25,
      maxLife: 0.55,
      size: 2 + Math.random() * 2.5,
      kind: 'spark',
    });
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 1 - dt * 1.8;
      pt.vy *= 1 - dt * 1.8;
      if (pt.kind !== 'spark') pt.size += dt * 11;
    }
    for (let i = this.skids.length - 1; i >= 0; i--) {
      this.skids[i].life -= dt * 0.055;
      if (this.skids[i].life <= 0) this.skids.splice(i, 1);
    }
  }

  private render() {
    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.width / dpr;
    const h = this.canvas.height / dpr;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a0f0d';
    ctx.fillRect(0, 0, w, h);

    const zoom = this.camera.zoom;
    const shake = this.camera.shake;
    const sx = (Math.random() - 0.5) * shake * 14;
    const sy = (Math.random() - 0.5) * shake * 14;

    ctx.save();
    ctx.translate(w / 2 + sx, h / 2 + sy);
    ctx.scale(zoom, zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    // only blit the visible slice of the pre-rendered circuit
    const viewW = w / zoom;
    const viewH = h / zoom;
    const left = this.camera.x - viewW / 2 - LAYER_ORIGIN.x;
    const top = this.camera.y - viewH / 2 - LAYER_ORIGIN.y;
    const cx0 = clamp(left, 0, LAYER_SIZE.w);
    const cy0 = clamp(top, 0, LAYER_SIZE.h);
    const cw = clamp(viewW, 0, LAYER_SIZE.w - cx0);
    const chh = clamp(viewH, 0, LAYER_SIZE.h - cy0);
    if (cw > 0 && chh > 0) {
      ctx.drawImage(
        this.layer,
        cx0,
        cy0,
        cw,
        chh,
        LAYER_ORIGIN.x + cx0,
        LAYER_ORIGIN.y + cy0,
        cw,
        chh
      );
    }

    // skid marks
    if (this.skids.length) {
      ctx.strokeStyle = 'rgba(12,12,14,0.42)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const s of this.skids) {
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
      }
      ctx.stroke();
    }

    // particles
    for (const pt of this.particles) {
      const a = clamp(pt.life / pt.maxLife, 0, 1);
      if (pt.kind === 'smoke') {
        ctx.fillStyle = `rgba(232,236,240,${a * 0.17})`;
      } else if (pt.kind === 'dust') {
        ctx.fillStyle = `rgba(120,150,110,${a * 0.4})`;
      } else {
        ctx.fillStyle = `rgba(255,196,110,${a * 0.9})`;
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // cars: rivals first, player last so it stays readable
    const ordered = [...this.cars].sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer));
    for (const car of ordered) {
      drawCar(ctx, car, car.isPlayer, car.isPlayer ? this.steerVis : 0);
    }

    ctx.restore();

    // the minimap would sit under the thumb controls on a phone, so skip it there
    if (this.cars.length && this.phase !== 'idle' && w >= 520) {
      drawMinimap(ctx, this.cars, this.player?.id ?? 0, w, h);
    }
  }
}

export { BEST_LAP_KEY };
