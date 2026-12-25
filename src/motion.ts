export interface MotionSample { time: number; x: number; y: number; z: number; includesGravity: boolean }
export interface Calibration { baseline: [number, number, number]; threshold: number; includesGravity: boolean }

export function calibrate(samples: MotionSample[]): Calibration {
  if (samples.length < 12 || samples.at(-1)!.time - samples[0].time < 750) {
    throw new Error('No steady motion stream received. Check browser motion settings, then try again.');
  }
  const kind = samples[0].includesGravity;
  if (samples.some(sample => sample.includesGravity !== kind)) throw new Error('Motion readings changed. Hold still and try again.');
  const mean = (axis: 'x' | 'y' | 'z') => samples.reduce((sum, sample) => sum + sample[axis], 0) / samples.length;
  const baseline: [number, number, number] = [mean('x'), mean('y'), mean('z')];
  const noise = Math.sqrt(samples.reduce((sum, sample) => sum + (sample.x - baseline[0]) ** 2 + (sample.y - baseline[1]) ** 2 + (sample.z - baseline[2]) ** 2, 0) / samples.length);
  if (noise > 1.2) throw new Error('A little too much movement. Hold your phone still and try again.');
  return { baseline, threshold: Math.max(4, noise * 6), includesGravity: kind };
}

/** Detect one deliberate burst, using its initial crossing rather than the confirmation time. */
export class YankDetector {
  private calibration: Calibration;
  private gravity: [number, number, number];
  private lastTime: number | null = null;
  private crossedAt: number | null = null;
  private fired = false;
  level = 0;
  constructor(calibration: Calibration) { this.calibration = calibration; this.gravity = [...calibration.baseline]; }
  reset(): void { this.crossedAt = null; this.fired = false; this.level = 0; }
  sample(sample: MotionSample): number | null {
    if (sample.includesGravity !== this.calibration.includesGravity) return null;
    const dt = this.lastTime === null ? 16 : Math.max(1, Math.min(100, sample.time - this.lastTime));
    this.lastTime = sample.time;
    const axes = [sample.x, sample.y, sample.z];
    const baseline = this.calibration.includesGravity ? this.gravity : this.calibration.baseline;
    const magnitude = Math.hypot(...axes.map((value, i) => value - baseline[i]));
    this.level = Math.min(1, magnitude / this.calibration.threshold);
    if (this.calibration.includesGravity) {
      const alpha = 1 - Math.exp(-dt / 700);
      this.gravity = this.gravity.map((value, i) => value + alpha * (axes[i] - value)) as [number, number, number];
    }
    if (this.fired) return null;
    if (magnitude < this.calibration.threshold) { this.crossedAt = null; return null; }
    if (this.crossedAt === null) this.crossedAt = sample.time;
    if (sample.time - this.crossedAt < 30) return null;
    this.fired = true;
    return this.crossedAt;
  }
}
