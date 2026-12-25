import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrate, YankDetector } from '../src/motion.ts';
import type { MotionSample } from '../src/motion.ts';

const sample = (time: number, x = 0, includesGravity = false): MotionSample => ({ time, x, y: 0, z: includesGravity ? 9.81 : 0, includesGravity });
const still = (gravity = false) => Array.from({ length: 60 }, (_, i) => sample(i * 20, Math.sin(i) * 0.02, gravity));

test('requires a real, stable stream rather than treating missing samples as support', () => {
  assert.throws(() => calibrate([]), /motion stream/);
  assert.throws(() => calibrate(still().map((s, i) => ({ ...s, x: i % 2 ? 5 : -5 }))), /Hold your phone still/);
});
test('stillness and a single spike never count as a yank', () => {
  const detector = new YankDetector(calibrate(still()));
  for (const s of still()) assert.equal(detector.sample(s), null);
  assert.equal(detector.sample(sample(1200, 8)), null);
  assert.equal(detector.sample(sample(1220, 0)), null);
});
test('sustained yank records its first crossing and fires exactly once', () => {
  const detector = new YankDetector(calibrate(still()));
  assert.equal(detector.sample(sample(1300, 6)), null);
  assert.equal(detector.sample(sample(1320, 7)), null);
  assert.equal(detector.sample(sample(1340, 6)), 1300);
  assert.equal(detector.sample(sample(1400, 8)), null);
});
test('gravity fallback ignores a stationary phone and detects an outward burst', () => {
  const detector = new YankDetector(calibrate(still(true)));
  for (const s of still(true)) assert.equal(detector.sample(s), null);
  detector.sample(sample(1300, 7, true));
  detector.sample(sample(1320, 8, true));
  assert.equal(detector.sample(sample(1340, 8, true)), 1300);
});
test('isolated noise before the actual pull does not shift the reaction timestamp', () => {
  const detector = new YankDetector(calibrate(still()));
  detector.sample(sample(1000, 7)); detector.sample(sample(1020));
  detector.sample(sample(1100, 6)); detector.sample(sample(1120, 7));
  assert.equal(detector.sample(sample(1140, 8)), 1100);
});
test('gravity tracking while waiting prevents a false start after repositioning the phone', () => {
  const detector = new YankDetector(calibrate(still(true)));
  for (let time = 1200; time <= 3600; time += 20) detector.sample({ time, x: 9.81, y: 0, z: 0, includesGravity: true });
  detector.reset();
  for (let time = 3620; time <= 3820; time += 20) assert.equal(detector.sample({ time, x: 9.81, y: 0, z: 0, includesGravity: true }), null);
});
