import { useCallback, useEffect, useRef, useState } from 'react';
import { calibrate, YankDetector } from './motion';
import type { Calibration, MotionSample } from './motion';

export type MotionStatus = 'idle' | 'requesting' | 'calibrating' | 'ready' | 'denied' | 'unsupported' | 'error';
type MotionConstructor = typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> };

export function useMotion() {
  const [status, setStatus] = useState<MotionStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const calibration = useRef<Calibration | null>(null);
  const tracker = useRef<YankDetector | null>(null);
  const active = useRef<{ detector: YankDetector; pullAt: number; clockOffset: number; callback: (reactionMs: number) => void; origin: number } | null>(null);
  const samples = useRef<MotionSample[]>([]);
  const calibrating = useRef(false);
  const listener = useRef<((event: DeviceMotionEvent) => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSample = useRef(0);
  const lastPaint = useRef(0);
  const mounted = useRef(true);

  const disarm = useCallback(() => { active.current = null; }, []);
  const stop = useCallback(() => {
    disarm();
    if (listener.current) window.removeEventListener('devicemotion', listener.current);
    listener.current = null;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    calibrating.current = false;
  }, [disarm]);

  const enable = useCallback(async () => {
    stop(); setError(null); calibration.current = null; tracker.current = null;
    if (!window.isSecureContext || typeof window.DeviceMotionEvent === 'undefined') {
      setStatus('unsupported'); setError('This phone needs a browser with motion sensors and a secure HTTPS connection. Try Safari on iPhone or Chrome on Android.'); return;
    }
    setStatus('requesting');
    try {
      const motion = window.DeviceMotionEvent as MotionConstructor;
      if (motion.requestPermission && await motion.requestPermission() !== 'granted') {
        setStatus('denied'); setError('Motion access was declined. Allow Motion & Orientation in your browser settings, then try again.'); return;
      }
      if (!mounted.current) return;
      samples.current = []; calibrating.current = true; setStatus('calibrating');
      lastSample.current = performance.now();
      listener.current = event => {
        const a = event.acceleration;
        const hasLinear = a && [a.x, a.y, a.z].every(value => typeof value === 'number' && Number.isFinite(value));
        const source = hasLinear ? a : event.accelerationIncludingGravity;
        if (!source || ![source.x, source.y, source.z].every(value => typeof value === 'number' && Number.isFinite(value))) return;
        const now = performance.now();
        lastSample.current = now;
        const sample: MotionSample = { time: now, x: source.x!, y: source.y!, z: source.z!, includesGravity: !hasLinear };
        if (calibrating.current) samples.current.push(sample);
        // Keep the gravity estimate current while players position their phones.
        const crossing = tracker.current?.sample(sample) ?? null;
        const round = active.current;
        if (round) {
          if (now - lastPaint.current > 80) { setLevel(round.detector.level); lastPaint.current = now; }
          if (crossing !== null) {
            active.current = null;
            setLevel(1);
            round.callback(Math.round(round.origin + crossing + round.clockOffset - round.pullAt));
          }
        }
      };
      window.addEventListener('devicemotion', listener.current);
      timer.current = setTimeout(() => {
        calibrating.current = false;
        try { calibration.current = calibrate(samples.current); tracker.current = new YankDetector(calibration.current); setStatus('ready'); }
        catch (cause) { stop(); setStatus('error'); setError(cause instanceof Error ? cause.message : 'Motion calibration failed. Please try again.'); }
        samples.current = [];
      }, 1200);
    } catch {
      stop(); setStatus('error'); setError('Your browser could not enable motion. Check its motion permissions and try again.');
    }
  }, [stop]);

  const arm = useCallback((pullAt: number, clockOffset: number, onPull: (reactionMs: number) => void) => {
    if (!calibration.current || !tracker.current) return;
    tracker.current.reset();
    active.current = { detector: tracker.current, pullAt, clockOffset, callback: onPull, origin: Date.now() - performance.now() };
  }, []);

  useEffect(() => {
    mounted.current = true;
    const watchdog = setInterval(() => {
      if (active.current && performance.now() - lastSample.current > 600) {
        stop(); setStatus('error'); setError('Motion readings stopped. Keep this page open, then enable motion again.');
      }
    }, 200);
    const hide = () => { if (document.hidden) disarm(); };
    document.addEventListener('visibilitychange', hide);
    return () => { mounted.current = false; stop(); clearInterval(watchdog); document.removeEventListener('visibilitychange', hide); };
  }, [disarm, stop]);

  return { status, enable, arm, disarm, error, level };
}
