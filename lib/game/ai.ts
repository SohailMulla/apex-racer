import { CarState, InputState, MAX_SPEED, angleDelta, clamp } from './types';
import { sampleAt, track } from './track';

const indexAt = (t: number) => {
  const wrapped = ((t % 1) + 1) % 1;
  return Math.round(wrapped * track.n) % track.n;
};

/**
 * A rival driver: follows a smoothed racing line, brakes for the tightest
 * curvature it can see ahead, avoids the car in front, and reverses out if it
 * ever gets pinned against a barrier.
 */
export function aiInput(car: CarState, cars: CarState[], time: number, dt: number): InputState {
  const ai = car.ai!;
  const speed = Math.abs(car.speed);

  // --- recovery: if we have been crawling, back out and try again ---
  if (speed < 55 && !car.finished) {
    ai.stuck = (ai.stuck ?? 0) + dt;
  } else {
    ai.stuck = 0;
  }
  if ((ai.stuck ?? 0) > 0.7) {
    ai.reverse = 0.9;
    ai.stuck = 0;
  }
  if ((ai.reverse ?? 0) > 0) {
    ai.reverse = Math.max(0, (ai.reverse ?? 0) - dt);
    const away = car.lateral > 0 ? -1 : 1;
    return { throttle: 0, brake: 1, steer: away, handbrake: false };
  }

  // --- aim down the road ---
  const lookDist = clamp(80 + speed * ai.lookAhead, 120, 400);
  const lookT = car.t + lookDist / track.length;
  const racingOffset = track.racing[indexAt(lookT)];
  const wobble =
    Math.sin(time * 0.0011 + ai.wobblePhase) * 14 + Math.sin(time * 0.0027 + ai.wobblePhase * 2.3) * 6;
  const lateral = clamp(
    racingOffset + ai.bias * 46 + wobble,
    -track.halfWidth * 0.66,
    track.halfWidth * 0.66
  );
  const target = sampleAt(lookT, lateral);
  const desired = Math.atan2(target.y - car.pos.y, target.x - car.pos.x);

  let steer = clamp(angleDelta(car.angle, desired) * 2.6, -1, 1);

  // --- how fast can we afford to be going? ---
  const brakeZone = clamp(130 + speed * 0.9, 170, 640);
  const step = 8;
  const samples = Math.max(4, Math.floor(brakeZone / step));
  let maxCurv = 0;
  for (let i = 0; i < samples; i++) {
    const c = Math.abs(track.curv[indexAt(car.t + (i * step) / track.length)]);
    if (c > maxCurv) maxCurv = c;
  }

  const latAccel = 1500 * ai.cornering;
  const safeSpeed = maxCurv > 0.00002 ? Math.sqrt(latAccel / maxCurv) : MAX_SPEED;
  const targetSpeed = clamp(safeSpeed, 220, MAX_SPEED * ai.pace);

  // --- give the car ahead some room ---
  for (const other of cars) {
    if (other.id === car.id) continue;
    const dx = other.pos.x - car.pos.x;
    const dy = other.pos.y - car.pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 95 || dist === 0) continue;
    const ahead = (dx * Math.cos(car.angle) + dy * Math.sin(car.angle)) / dist;
    if (ahead < 0.6) continue;
    const side = dx * -Math.sin(car.angle) + dy * Math.cos(car.angle);
    const pressure = 1 - dist / 95;
    steer -= (Math.sign(side) || 1) * pressure * 0.5;
  }

  const speedErr = targetSpeed - speed;
  let throttle = clamp(speedErr / 150, 0, 1);
  let brake = clamp(-speedErr / 190, 0, 1);

  const overspeed = speed > targetSpeed * 1.08;
  if (overspeed) {
    brake = Math.max(brake, clamp((speed - targetSpeed) / 120, 0, 1));
    throttle = 0;
  }

  const handbrake = maxCurv > 0.004 && Math.abs(steer) > 0.85 && speed > 420;

  return {
    throttle: clamp(throttle, 0, 1),
    brake: clamp(brake, 0, 1),
    steer: clamp(steer, -1, 1),
    handbrake,
  };
}
