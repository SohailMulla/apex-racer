export type Vec2 = { x: number; y: number };

export type CarState = {
  id: number;
  isPlayer: boolean;
  name: string;
  /** world position */
  pos: Vec2;
  /** heading in radians, 0 = +x */
  angle: number;
  /** velocity in world units per second */
  vel: Vec2;
  /** current forward speed (signed) */
  speed: number;
  /** lateral slip speed, used for drift feel + smoke */
  slip: number;
  /** track progress in samples (float index) */
  progress: number;
  /** normalised lap progress 0..1 */
  t: number;
  /** distance from the track centre line, world units */
  offset: number;
  /** signed lateral distance from centre line, world units */
  lateral: number;
  /** laps completed */
  laps: number;
  /** sector bitmask for the current lap */
  sectors: number;
  lapStart: number;
  lastLapTime: number | null;
  bestLapTime: number | null;
  /** progress along the whole race in "track units" for position sorting */
  raceDistance: number;
  finished: boolean;
  finishTime: number | null;
  color: string;
  accent: string;
  onGrass: boolean;
  wallHit: number;
  /** ai personality */
  ai?: {
    /** fraction of max speed this driver is willing to carry */
    pace: number;
    /** how far ahead it looks, seconds */
    lookAhead: number;
    /** preferred lateral offset on the road, -1..1 */
    bias: number;
    /** how hard it commits to corners */
    cornering: number;
    wobblePhase: number;
    /** runtime: seconds spent barely moving */
    stuck?: number;
    /** runtime: seconds left of the reverse-out recovery */
    reverse?: number;
    /** the driver's natural pace, before any rubber-banding */
    basePace?: number;
  };
};

export type InputState = {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (left negative)
  handbrake: boolean;
};

export type GamePhase = 'idle' | 'countdown' | 'racing' | 'finished';

export type RaceResult = {
  position: number;
  name: string;
  isPlayer: boolean;
  time: number | null;
  bestLap: number | null;
  color: string;
};

export const CAR_LENGTH = 54;
export const CAR_WIDTH = 28;

/** World scale: 1 unit ~= 1 px at zoom 1 */
export const MAX_SPEED = 720; // units / second
export const REVERSE_SPEED = 190;

export const TOTAL_LAPS = 4;
export const SECTOR_COUNT = 4;

export const COLORS = {
  player: '#ff4d3d',
  playerAccent: '#ffd166',
};

export type Settings = {
  sound: boolean;
};

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const TAU = Math.PI * 2;

export function angleDelta(a: number, b: number) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function formatTime(ms: number | null): string {
  if (ms == null || !isFinite(ms)) return '--:--.---';
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const msPart = Math.floor(total % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(msPart).padStart(3, '0')}`;
}

export function formatShort(ms: number | null): string {
  if (ms == null || !isFinite(ms)) return '--.---';
  return `${(ms / 1000).toFixed(3)}`;
}
