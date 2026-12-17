/**
 * Small WebAudio layer: an engine drone that follows the revs, tyre squeal
 * while sliding, and countdown blips. Everything is created lazily on the first
 * user gesture so browsers don't block it.
 */
export class RaceAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;
  private squealSource: AudioBufferSourceNode | null = null;
  enabled = true;
  private started = false;

  async start() {
    if (this.started) {
      if (this.ctx?.state === 'suspended') await this.ctx.resume();
      return;
    }
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      this.ctx = ctx;
      this.started = true;

      const master = ctx.createGain();
      master.gain.value = 0.0;
      master.connect(ctx.destination);
      this.master = master;

      // engine: two detuned saws through a low-pass
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 620;
      filter.Q.value = 6;
      const gain = ctx.createGain();
      gain.gain.value = 0.0;
      filter.connect(gain);
      gain.connect(master);
      this.engineFilter = filter;
      this.engineGain = gain;

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 70;
      osc.connect(filter);
      osc.start();
      this.engineOsc = osc;

      const sub = ctx.createOscillator();
      sub.type = 'square';
      sub.frequency.value = 35;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.35;
      sub.connect(subGain);
      subGain.connect(filter);
      sub.start();
      this.engineSub = sub;

      // tyre squeal: filtered noise
      const bufferSize = 2 * ctx.sampleRate;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const squealFilter = ctx.createBiquadFilter();
      squealFilter.type = 'bandpass';
      squealFilter.frequency.value = 2400;
      squealFilter.Q.value = 3.5;
      const squealGain = ctx.createGain();
      squealGain.gain.value = 0;
      noise.connect(squealFilter);
      squealFilter.connect(squealGain);
      squealGain.connect(master);
      noise.start();
      this.squealSource = noise;
      this.squealGain = squealGain;

      master.gain.linearRampToValueAtTime(this.enabled ? 0.5 : 0, ctx.currentTime + 0.4);
    } catch {
      this.started = false;
    }
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!this.ctx || !this.master) return;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(on ? 0.5 : 0, this.ctx.currentTime + 0.15);
  }

  update(speedRatio: number, throttle: number, slip: number) {
    if (!this.ctx || !this.engineOsc || !this.engineGain || !this.engineFilter) return;
    const t = this.ctx.currentTime;
    const revs = 62 + speedRatio * 240 + throttle * 22;
    this.engineOsc.frequency.setTargetAtTime(revs, t, 0.06);
    if (this.engineSub) this.engineSub.frequency.setTargetAtTime(revs * 0.5, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(480 + speedRatio * 1700 + throttle * 500, t, 0.08);
    this.engineGain.gain.setTargetAtTime(0.055 + speedRatio * 0.1 + throttle * 0.03, t, 0.08);

    if (this.squealGain) {
      const squeal = Math.min(1, Math.max(0, slip));
      this.squealGain.gain.setTargetAtTime(squeal * 0.12, t, 0.05);
    }
  }

  silenceEngine() {
    if (!this.ctx || !this.engineGain) return;
    this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    if (this.squealGain) this.squealGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  blip(freq = 660, duration = 0.12, type: OscillatorType = 'sine', volume = 0.18) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = 0;
    gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  crash(intensity: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const len = 0.22;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const gain = ctx.createGain();
    gain.gain.value = Math.min(0.35, intensity * 0.3);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  }

  dispose() {
    try {
      this.engineOsc?.stop();
      this.engineSub?.stop();
      this.squealSource?.stop();
      this.ctx?.close();
    } catch {
      /* ignore */
    }
    this.ctx = null;
    this.started = false;
  }
}
