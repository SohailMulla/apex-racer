import { InputState, clamp } from './types';

export type TouchState = {
  left: boolean;
  right: boolean;
  gas: boolean;
  brake: boolean;
  handbrake: boolean;
};

const keyMap: Record<string, string> = {
  ArrowUp: 'throttle',
  KeyW: 'throttle',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ArrowLeft: 'steerLeft',
  KeyA: 'steerLeft',
  ArrowRight: 'steerRight',
  KeyD: 'steerRight',
  Space: 'handbrake',
  ShiftLeft: 'handbrake',
};

/** Keyboard + touch combined into one normalised input snapshot. */
export class InputController {
  private keys = new Set<string>();
  private touch: TouchState = { left: false, right: false, gas: false, brake: false, handbrake: false };
  onKeyDown?: (code: string) => void;

  private handleKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    this.keys.add(e.code);
    this.onKeyDown?.(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private handleBlur = () => {
    this.keys.clear();
    this.touch = { left: false, right: false, gas: false, brake: false, handbrake: false };
  };

  attach(target: Window) {
    target.addEventListener('keydown', this.handleKeyDown);
    target.addEventListener('keyup', this.handleKeyUp);
    target.addEventListener('blur', this.handleBlur);
    return () => {
      target.removeEventListener('keydown', this.handleKeyDown);
      target.removeEventListener('keyup', this.handleKeyUp);
      target.removeEventListener('blur', this.handleBlur);
    };
  }

  setTouch(next: Partial<TouchState>) {
    this.touch = { ...this.touch, ...next };
  }

  read(): InputState {
    let steer = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) steer -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) steer += 1;
    if (this.touch.left) steer -= 1;
    if (this.touch.right) steer += 1;

    const throttle =
      this.keys.has('ArrowUp') || this.keys.has('KeyW') || this.touch.gas ? 1 : 0;
    const brake = this.keys.has('ArrowDown') || this.keys.has('KeyS') || this.touch.brake ? 1 : 0;
    const handbrake =
      this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touch.handbrake;

    return {
      throttle,
      brake,
      steer: clamp(steer, -1, 1),
      handbrake,
    };
  }
}

export { keyMap };
