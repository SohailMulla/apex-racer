import {
  CarState,
  InputState,
  MAX_SPEED,
  REVERSE_SPEED,
  SECTOR_COUNT,
  TOTAL_LAPS,
  clamp,
} from './types';
import { GRASS_WIDTH, START_LINE_T, projectToTrack, track } from './track';

const ENGINE_ACCEL = 700;
const BRAKE_DECEL = 1550;
const REVERSE_ACCEL = 420;
const ROLL_RESIST = 0.28;
const DRAG = 0.00042;
const MAX_STEER = 2.45;
const GRIP = 7.8;
const HANDBRAKE_GRIP = 1.35;

export function createCar(opts: {
  id: number;
  isPlayer: boolean;
  name: string;
  color: string;
  accent: string;
  x: number;
  y: number;
  angle: number;
  ai?: CarState['ai'];
}): CarState {
  const proj = projectToTrack(opts.x, opts.y, null);
  return {
    id: opts.id,
    isPlayer: opts.isPlayer,
    name: opts.name,
    pos: { x: opts.x, y: opts.y },
    angle: opts.angle,
    vel: { x: 0, y: 0 },
    speed: 0,
    slip: 0,
    progress: proj.index,
    t: proj.t,
    offset: proj.distance,
    lateral: proj.lateral,
    laps: 0,
    sectors: 0,
    lapStart: 0,
    lastLapTime: null,
    bestLapTime: null,
    raceDistance: -(((START_LINE_T - proj.t + 1) % 1) * track.length),
    finished: false,
    finishTime: null,
    color: opts.color,
    accent: opts.accent,
    onGrass: false,
    wallHit: 0,
    ai: opts.ai,
  };
}

export type StepEvents = {
  lapCompleted?: number;
  wallHit?: number;
  grass?: boolean;
};

/** Advances one car by dt seconds. dt is small (fixed step) so this stays stable. */
export function stepCar(
  car: CarState,
  input: InputState,
  dt: number,
  raceTime: number,
  allowInput = true
): StepEvents {
  const events: StepEvents = {};
  const cos = Math.cos(car.angle);
  const sin = Math.sin(car.angle);
  const fx = cos;
  const fy = sin;
  const rx = -sin;
  const ry = cos;

  let vf = car.vel.x * fx + car.vel.y * fy;
  let vl = car.vel.x * rx + car.vel.y * ry;

  const throttle = allowInput ? clamp(input.throttle, 0, 1) : 0;
  const brake = allowInput ? clamp(input.brake, 0, 1) : 0;
  const steer = allowInput ? clamp(input.steer, -1, 1) : 0;
  const handbrake = allowInput && input.handbrake;

  const speedRatio = clamp(Math.abs(vf) / MAX_SPEED, 0, 1);
  const grassMul = car.onGrass ? 0.42 : 1;

  // engine: strong low down, tapering as it approaches top speed
  if (throttle > 0) {
    const power = 1 - 0.5 * speedRatio * speedRatio;
    vf += ENGINE_ACCEL * throttle * power * grassMul * dt;
  }

  if (brake > 0) {
    if (vf > 4) {
      vf -= BRAKE_DECEL * brake * dt;
    } else if (vf > -REVERSE_SPEED) {
      vf -= REVERSE_ACCEL * brake * dt;
    }
  }

  // resistance
  vf -= vf * ROLL_RESIST * (car.onGrass ? 2.6 : 1) * dt;
  vf -= vf * Math.abs(vf) * DRAG * dt;
  if (handbrake) vf -= vf * 0.9 * dt;

  const maxFwd = car.onGrass ? MAX_SPEED * 0.55 : MAX_SPEED;
  vf = clamp(vf, -REVERSE_SPEED, maxFwd);

  // steering authority: none when stopped, softer at top speed
  const speedAuthority = clamp(Math.abs(vf) / 120, 0, 1) * (1 - 0.42 * clamp(Math.abs(vf) / MAX_SPEED, 0, 1));
  const dir = vf >= 0 ? 1 : -1;
  const yaw = steer * MAX_STEER * speedAuthority * dir * (handbrake ? 1.18 : 1);
  car.angle += yaw * dt;

  // lateral grip: how quickly sideways speed bleeds away
  let grip = handbrake ? HANDBRAKE_GRIP : GRIP;
  if (car.onGrass) grip *= 0.42;
  // a touch more grip at very low speed so the car settles instead of skating
  grip *= 1 + clamp(1 - Math.abs(vf) / 90, 0, 1) * 1.2;
  vl *= Math.exp(-grip * dt);

  car.vel.x = fx * vf + rx * vl;
  car.vel.y = fy * vf + ry * vl;
  car.speed = vf;
  car.slip = vl;

  car.pos.x += car.vel.x * dt;
  car.pos.y += car.vel.y * dt;

  // --- track interaction ---
  const proj = projectToTrack(car.pos.x, car.pos.y, car.progress);
  const limit = track.halfWidth;
  const barrier = limit + GRASS_WIDTH;

  const wasOnGrass = car.onGrass;
  car.onGrass = proj.distance > limit;
  if (car.onGrass !== wasOnGrass) events.grass = car.onGrass;

  if (proj.distance > barrier) {
    // hard barrier: push back inside and scrub the speed
    const overshoot = proj.distance - barrier;
    const sign = Math.sign(proj.lateral) || 1;
    car.pos.x -= track.nx[proj.index] * sign * overshoot;
    car.pos.y -= track.ny[proj.index] * sign * overshoot;

    const nx = track.nx[proj.index] * sign;
    const ny = track.ny[proj.index] * sign;
    const into = car.vel.x * nx + car.vel.y * ny;
    if (into > 0) {
      car.vel.x -= nx * into * 1.35;
      car.vel.y -= ny * into * 1.35;
    }
    car.vel.x *= 0.7;
    car.vel.y *= 0.7;
    car.speed *= 0.7;
    // nudge the nose back along the track so a scrape doesn't pin the car
    const trackAngle = Math.atan2(track.ty[proj.index], track.tx[proj.index]);
    let align = trackAngle - car.angle;
    while (align > Math.PI) align -= Math.PI * 2;
    while (align < -Math.PI) align += Math.PI * 2;
    if (Math.abs(align) < Math.PI / 2) car.angle += align * 0.12;
    car.wallHit = 1;
    events.wallHit = Math.abs(into);
    // re-project after the push so progress stays sane
    const reproj = projectToTrack(car.pos.x, car.pos.y, proj.index);
    car.progress = reproj.index;
    car.t = reproj.t;
    car.lateral = reproj.lateral;
    car.offset = reproj.distance;
  } else {
    car.progress = proj.index;
    const prevT = car.t;
    car.t = proj.t;
    // continuous distance, so the very first line crossing counts too
    let dT = car.t - prevT;
    if (dT > 0.5) dT -= 1;
    if (dT < -0.5) dT += 1;
    car.raceDistance += dT * track.length;
    car.lateral = proj.lateral;
    car.offset = proj.distance;

    // sector + lap detection
    const sector = Math.min(SECTOR_COUNT - 1, Math.floor(car.t * SECTOR_COUNT));
    const crossedForward = prevT > 0.7 && car.t < 0.3;
    const crossedBackward = prevT < 0.3 && car.t > 0.7;

    if (crossedBackward) {
      car.sectors = 0;
    }

    if (crossedForward) {
      const allSectors = (1 << SECTOR_COUNT) - 1;
      if ((car.sectors | (1 << sector)) === allSectors) {
        const lapTime = raceTime - car.lapStart;
        car.laps += 1;
        car.lastLapTime = lapTime;
        if (car.bestLapTime == null || lapTime < car.bestLapTime) car.bestLapTime = lapTime;
        car.lapStart = raceTime;
        car.sectors = 0;
        events.lapCompleted = lapTime;
        if (car.laps >= TOTAL_LAPS && !car.finished) {
          car.finished = true;
          car.finishTime = raceTime;
        }
      }
    } else {
      car.sectors |= 1 << sector;
    }
  }

  car.wallHit = Math.max(0, car.wallHit - dt * 4);

  return events;
}

/** Separates two overlapping cars and exchanges a bit of momentum. */
export function resolveCarCollision(a: CarState, b: CarState) {
  const minDist = 40;
  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  const d = Math.hypot(dx, dy);
  if (d > minDist || d === 0) return 0;

  const nx = dx / d;
  const ny = dy / d;
  const overlap = minDist - d;

  a.pos.x -= nx * overlap * 0.5;
  a.pos.y -= ny * overlap * 0.5;
  b.pos.x += nx * overlap * 0.5;
  b.pos.y += ny * overlap * 0.5;

  const relVel = (b.vel.x - a.vel.x) * nx + (b.vel.y - a.vel.y) * ny;
  if (relVel < 0) {
    const impulse = relVel * 0.85;
    a.vel.x += nx * impulse;
    a.vel.y += ny * impulse;
    b.vel.x -= nx * impulse;
    b.vel.y -= ny * impulse;
    a.speed *= 0.94;
    b.speed *= 0.94;
    return Math.abs(relVel);
  }
  return 0;
}
