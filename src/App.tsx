import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { RoomSnapshot, Session, SyncInput } from '../server/types';
import { useMotion } from './useMotion';
import './styles.css';

const SESSION_KEY = 'merry-snap-session';
const MUTE_KEY = 'merry-snap-muted';

function Crown({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 48 32" fill="none" aria-hidden="true"><path d="M5 8 15 15 24 3 33 15 43 8 39 28H9L5 8Z" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"/><path d="M11 23h26" stroke="currentColor" strokeWidth="2"/><circle cx="5" cy="6" r="2" fill="currentColor"/><circle cx="24" cy="3" r="2" fill="currentColor"/><circle cx="43" cy="6" r="2" fill="currentColor"/></svg>;
}

function Star({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 40 40" aria-hidden="true"><path d="m20 1 4.5 14.5L39 20l-14.5 4.5L20 39l-4.5-14.5L1 20l14.5-4.5L20 1Z" fill="currentColor"/></svg>;
}

function Cracker({ snapped = false, pulling = false, side }: { snapped?: boolean; pulling?: boolean; side?: number }) {
  const end = side === 0 ? 'left' : side === 1 ? 'right' : null;
  return <div className={`cracker-art ${end ? `is-end end-${end}` : ''} ${snapped ? 'is-snapped' : ''} ${pulling ? 'is-pulling' : ''}`} role="img" aria-label={end ? `Your ${end} end of the Christmas cracker` : snapped ? 'An open Christmas cracker' : 'A gold and red Christmas cracker'}>
    <span className="cracker-spark spark-one">✦</span><span className="cracker-spark spark-two">✧</span><span className="cracker-spark spark-three">✦</span>
    <svg viewBox={end === 'left' ? '0 0 300 250' : end === 'right' ? '300 0 300 250' : '0 0 600 250'} preserveAspectRatio={end === 'left' ? 'xMaxYMid slice' : end === 'right' ? 'xMinYMid slice' : 'xMidYMid meet'} fill="none" className={`cracker-svg ${side === 1 ? 'right-seat' : ''}`} aria-hidden="true">
      <defs>
        <linearGradient id="crackerRed" x1="300" y1="70" x2="300" y2="195" gradientUnits="userSpaceOnUse"><stop stopColor="#ce5b56"/><stop offset=".4" stopColor="#ae3438"/><stop offset="1" stopColor="#752532"/></linearGradient>
        <linearGradient id="crackerGold" x1="300" y1="70" x2="300" y2="195" gradientUnits="userSpaceOnUse"><stop stopColor="#f3d9a1"/><stop offset=".5" stopColor="#c99e54"/><stop offset="1" stopColor="#9b6b32"/></linearGradient>
        <pattern id="crackerPattern" x="0" y="0" width="34" height="34" patternUnits="userSpaceOnUse"><path d="m17 10 2 5 5 2-5 2-2 5-2-5-5-2 5-2 2-5Z" fill="#edd29b" opacity=".8"/><circle cx="0" cy="0" r="1.5" fill="#edd29b" opacity=".6"/></pattern>
        <filter id="crackerShadow"><feDropShadow dx="0" dy="14" stdDeviation="12" floodColor="#051b15" floodOpacity=".45"/></filter>
      </defs>
      <g filter="url(#crackerShadow)">
        <g className="cracker-half half-left"><path d="m43 66 23 9 23-8 22 9 24-9 22 13-7 41 7 47-22 13-24-9-22 9-23-8-23 9 15-58L43 66Z" fill="url(#crackerRed)"/><path d="m145 88 35 15v42l-35 15 6-37-6-35Z" fill="url(#crackerGold)"/><path d="M178 69h124v111H178z" fill="url(#crackerRed)"/><path d="M178 69h124v111H178z" fill="url(#crackerPattern)"/><path d="M181 70h12v110h-12z" fill="url(#crackerGold)"/><path d="M174 101h9v47h-9z" rx="3" fill="#eed19a"/><path d="m176 108-17-24-10 14 27 19m0 14-21 25-8-13 29-20" stroke="#e8cb91" strokeWidth="4" strokeLinejoin="round"/><path className="torn-paper" d="m291 69 11 0-10 11 10 9-10 12 11 10-12 10 11 12-10 9 10 11-9 13 9 14h-11V69Z" fill="#f5e6c9"/></g>
        <g className="cracker-half half-right"><path d="m557 66-23 9-23-8-22 9-24-9-22 13 7 41-7 47 22 13 24-9 22 9 23-8 23 9-15-58 15-58Z" fill="url(#crackerRed)"/><path d="m455 88-35 15v42l35 15-6-37 6-35Z" fill="url(#crackerGold)"/><path d="M298 69h124v111H298z" fill="url(#crackerRed)"/><path d="M298 69h124v111H298z" fill="url(#crackerPattern)"/><path d="M407 70h12v110h-12z" fill="url(#crackerGold)"/><path d="M417 101h9v47h-9z" rx="3" fill="#eed19a"/><path d="m424 108 17-24 10 14-27 19m0 14 21 25 8-13-29-20" stroke="#e8cb91" strokeWidth="4" strokeLinejoin="round"/><path className="torn-paper" d="m309 69-11 0 10 11-10 9 10 12-11 10 12 10-11 12 10 9-10 11 9 13-9 14h11V69Z" fill="#f5e6c9"/></g>
        <g className="cracker-medallion"><circle cx="300" cy="124" r="36" fill="url(#crackerGold)"/><circle cx="300" cy="124" r="29" stroke="#8d5b31" strokeWidth="1"/><path d="m300 100 5 17 17 7-17 6-5 18-6-18-17-6 17-7 6-17Z" fill="#762b33"/></g>
      </g>
    </svg>
    {snapped && <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties}/>)}</div>}
  </div>;
}

async function post<T>(path: string, body?: unknown, keepalive = false): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), keepalive, signal: controller.signal });
    const data = await response.json() as T & { error?: string };
    if (!response.ok) throw new Error(data.error ?? 'Something went wrong. Please try again.');
    return data;
  } finally { clearTimeout(timeout); }
}

function restoreSession(): Session | null {
  try { const saved = sessionStorage.getItem(SESSION_KEY); return saved ? JSON.parse(saved) as Session : null; } catch { return null; }
}

export default function App() {
  const [session, setSession] = useState<Session | null>(restoreSession);
  const [room, setRoom] = useState<RoomSnapshot | null>(() => session?.room ?? null);
  const sessionRef = useRef(session);
  const roomRef = useRef(room);
  const [joinCode, setJoinCode] = useState(() => new URLSearchParams(location.search).get('room')?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [clockReady, setClockReady] = useState(false);
  const clockReadyRef = useRef(clockReady);
  const clockSyncing = useRef(false);
  const [clockOffset, setClockOffset] = useState(0);
  const clockOffsetRef = useRef(clockOffset);
  const clockQuality = useRef(Infinity);
  const [now, setNow] = useState(Date.now());
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === 'true');
  const mutedRef = useRef(muted);
  const [localReaction, setLocalReaction] = useState<number | null>(null);
  const [revealedJoke, setRevealedJoke] = useState(false);
  const armedRound = useRef('');
  const soundedRound = useRef('');
  const audio = useRef<AudioContext | null>(null);
  const motion = useMotion();
  const motionRef = useRef(motion);
  motionRef.current = motion;
  sessionRef.current = session;
  roomRef.current = room;
  clockReadyRef.current = clockReady;
  clockOffsetRef.current = clockOffset;
  mutedRef.current = muted;

  const applySnapshot = useCallback((next: RoomSnapshot) => {
    if (next.code !== sessionRef.current?.code) return;
    if (roomRef.current && next.serverTime < roomRef.current.serverTime) return;
    roomRef.current = next;
    setRoom(next);
    setConnected(true);
  }, []);

  const synchronizeClock = useCallback(async () => {
    if (clockSyncing.current) return;
    clockSyncing.current = true;
    setClockReady(false);
    try {
    let bestRoundTrip = Infinity;
    let bestOffset = 0;
    for (let i = 0; i < 5; i++) {
      const started = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      let response: Response;
      try { response = await fetch('/api/time', { cache: 'no-store', signal: controller.signal }); }
      finally { clearTimeout(timeout); }
      if (!response.ok) throw new Error('We couldn’t synchronize your phones. Please try again.');
      const sample = await response.json() as { serverTime: number };
      const finished = Date.now();
      const roundTrip = finished - started;
      if (roundTrip < bestRoundTrip) { bestRoundTrip = roundTrip; bestOffset = sample.serverTime - (started + finished) / 2; }
    }
    clockQuality.current = bestRoundTrip;
    if (bestRoundTrip > 300) throw new Error('Your connection is a little slow for a fair pull. We’ll keep trying to synchronize.');
    setClockOffset(bestOffset);
    setClockReady(true);
    } finally { clockSyncing.current = false; }
  }, []);

  const sync = useCallback(async (action?: SyncInput['action'], reactionMs?: number, keepalive = false) => {
    const current = sessionRef.current;
    const state = roomRef.current;
    if (!current || !state) return;
    const next = await post<RoomSnapshot>(`/api/rooms/${current.code}/sync`, {
      token: current.token, roundId: state.roundId, ...(action && { action }),
      ...(action === 'pull' && { reactionMs, eventId: crypto.randomUUID() }),
    }, keepalive);
    if (sessionRef.current?.token !== current.token) return;
    applySnapshot(next);
    return next;
  }, [applySnapshot]);

  useEffect(() => {
    if (!session) { sessionStorage.removeItem(SESSION_KEY); return; }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    let active = true;
    clockQuality.current = Infinity;
    setClockReady(false);
    void (async () => {
      try {
        await sync();
        if (active) await synchronizeClock();
      } catch (e) { if (active) { setConnected(false); setError((e as Error).message); } }
    })();
    return () => { active = false; };
  }, [session?.token, sync, synchronizeClock]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!active) return;
      if (!document.hidden) {
        try { await sync(); if (active && !clockReadyRef.current && roomRef.current?.phase !== 'countdown') await synchronizeClock(); } catch { if (active) setConnected(false); }
      }
      if (active) {
        const current = roomRef.current;
        const readyForStart = (current?.phase === 'ready' || current?.phase === 'waiting') && current.players[sessionRef.current?.seat ?? 0].ready;
        const fast = readyForStart || current?.phase === 'countdown' || (current?.snapAt ?? 0) > Date.now() + clockOffsetRef.current;
        timer = setTimeout(poll, fast ? 200 : 2000);
      }
    }
    timer = setTimeout(poll, 750);
    return () => { active = false; clearTimeout(timer); };
  }, [session?.token, sync, synchronizeClock]);

  const submitPull = useCallback(async (roundId: string, pullAt: number, reactionMs: number) => {
    const current = sessionRef.current;
    if (!current) return;
    const eventId = crypto.randomUUID();
    const payload = { token: current.token, roundId, action: 'pull', reactionMs, eventId };
    let lastError: Error | null = null;
    while (sessionRef.current?.token === current.token && roomRef.current?.roundId === roundId && Date.now() + clockOffset <= pullAt + 3000) {
      try {
        const next = await post<RoomSnapshot>(`/api/rooms/${current.code}/sync`, payload);
        if (sessionRef.current?.token !== current.token) return;
        applySnapshot(next);
        return;
      } catch (e) {
        lastError = e as Error;
        setConnected(false);
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
    if (lastError && roomRef.current?.roundId === roundId && sessionRef.current?.token === current.token) setError('Your pull couldn’t reach your partner in time. Keep both phones online and try another cracker.');
  }, [applySnapshot, clockOffset]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 50);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session) return;
    const url = new URL(location.href); url.search = ''; url.searchParams.set('room', session.code); url.hash = '';
    let active = true;
    void QRCode.toDataURL(url.toString(), { width: 220, margin: 1, color: { dark: '#173e34', light: '#fffaf0' }, errorCorrectionLevel: 'M' }).then(data => { if (active) setQr(data); }).catch(() => { if (active) setQr(''); });
    return () => { active = false; };
  }, [session?.code]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        motionRef.current.disarm();
        if (roomRef.current?.phase === 'countdown' || roomRef.current?.players[sessionRef.current?.seat ?? 0].ready) void sync('cancel', undefined, true).catch(() => {});
      } else {
        void sync().then(() => synchronizeClock()).catch(() => setConnected(false));
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [sync, synchronizeClock]);

  useEffect(() => {
    if (room?.phase === 'countdown' && room.pullAt && clockReady && motion.status === 'ready') {
      if (armedRound.current !== room.roundId) {
        armedRound.current = room.roundId;
        setLocalReaction(null);
        motion.arm(room.pullAt, clockOffset, reaction => {
          setLocalReaction(reaction);
          void submitPull(room.roundId, room.pullAt!, reaction);
          try {
          const validPull = reaction >= 0 && reaction <= 2000;
          if (navigator.vibrate) navigator.vibrate(validPull ? 15 : [8, 35, 8]);
          const context = audio.current;
          if (validPull && !mutedRef.current && context?.state === 'running') {
            // A soft paper rustle acknowledges this phone's motion; the shared snap comes later.
            const buffer = context.createBuffer(1, Math.floor(context.sampleRate * .055), context.sampleRate);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < channel.length; i++) channel[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / channel.length) ** 2;
            const noise = context.createBufferSource(); noise.buffer = buffer;
            const filter = context.createBiquadFilter(); filter.type = 'highpass'; filter.frequency.value = 1800;
            const gain = context.createGain(); gain.gain.value = .025;
            noise.connect(filter); filter.connect(gain); gain.connect(context.destination); noise.start();
          }
          } catch { /* Optional feedback must never prevent the scored pull. */ }
        });
      }
    } else {
      motion.disarm();
      if (room?.phase !== 'countdown') armedRound.current = '';
    }
  }, [room?.phase, room?.roundId, room?.pullAt, motion.status, clockReady, clockOffset, submitPull]);

  useEffect(() => {
    if (room?.phase === 'countdown' && motion.status !== 'ready') void sync('cancel').catch(() => {});
  }, [motion.status, room?.phase, sync]);

  useEffect(() => { setRevealedJoke(false); setLocalReaction(null); }, [room?.roundId]);

  const resultRevealed = Boolean(room?.result && room.snapAt && now + clockOffset >= room.snapAt);
  const snapped = resultRevealed && room?.result?.reason !== 'invalid';
  useEffect(() => {
    if (!snapped || !room || soundedRound.current === room.roundId) return;
    soundedRound.current = room.roundId;
    try {
    if (navigator.vibrate) navigator.vibrate([60, 30, 90]);
    const context = audio.current;
    if (muted || !context || context.state !== 'running') return;
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * .19), context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / channel.length, 4);
    const noise = context.createBufferSource(); noise.buffer = buffer;
    const gain = context.createGain(); gain.gain.value = .32; noise.connect(gain); gain.connect(context.destination); noise.start();
    } catch { /* The result remains usable when optional feedback is unavailable. */ }
  }, [snapped, room?.roundId, muted]);

  async function enterRoom(join: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const next = await post<Session>(join ? `/api/rooms/${joinCode}/join` : '/api/rooms');
      roomRef.current = next.room; sessionRef.current = next;
      setRoom(next.room); setSession(next); setConnected(true);
      history.replaceState(null, '', `${location.pathname}?room=${next.code}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function enableMotion() {
    setError(null);
    try {
      const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Audio) { audio.current ??= new Audio(); void audio.current.resume().catch(() => {}); }
      await motion.enable();
    } catch (e) { setError((e as Error).message); }
  }

  async function doAction(action: SyncInput['action']) {
    if (busy) return;
    setBusy(true); setError(null);
    try { if (action === 'ready') await synchronizeClock(); await sync(action); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  function leave() {
    void sync('cancel', undefined, true).catch(() => {});
    motion.disarm(); sessionRef.current = null; roomRef.current = null; setSession(null); setRoom(null); setError(null); setClockReady(false);
    history.replaceState(null, '', location.pathname);
  }

  async function copyInvite() {
    if (!session) return;
    const url = new URL(location.href); url.search = ''; url.searchParams.set('room', session.code); url.hash = '';
    try { await navigator.clipboard.writeText(url.toString()); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { setError('Copy the room code below, or ask your partner to scan the QR code.'); }
  }

  const seat = session?.seat ?? 0;
  const partner = room?.players[seat === 0 ? 1 : 0];
  const self = room?.players[seat];
  const remaining = room?.pullAt ? room.pullAt - (now + clockOffset) : 0;
  const countdownText = remaining > 3000 ? 'Get ready' : remaining > 0 ? String(Math.ceil(remaining / 1000)) : 'PULL!';
  const result = room?.result;
  const resultTitle = result?.reason === 'invalid' ? 'No snap this time.' : result?.winner === seat ? 'The crown is yours!' : 'Your partner takes the crown!';
  const resultSub = result?.reason === 'invalid' ? 'No valid pull this time. Settle the cracker and try again.' : result?.reason === 'win' && result.reactions[0] !== null && result.reactions[0] === result.reactions[1] ? 'Identical reaction times. A random draw picked the winner.' : 'One cracker, two good sports. Christmas wins either way.';

  return <div className="app-shell">
    <header className="masthead"><a className="wordmark" href="/" onClick={e => { if (session) { e.preventDefault(); leave(); } }}><Crown/><span>merry snap<span className="wordmark-dot">.</span></span></a><span className="masthead-note">A LITTLE CHRISTMAS TRADITION, REIMAGINED</span><button className="sound-toggle" onClick={() => setMuted(value => { localStorage.setItem(MUTE_KEY, String(!value)); return !value; })} aria-label={muted ? 'Unmute cracker sound' : 'Mute cracker sound'} aria-pressed={muted}><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m11 5-6 4H2v6h3l6 4V5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>{muted ? <path d="m16 9 6 6m0-6-6 6" stroke="currentColor" strokeWidth="1.5"/> : <><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></>}</svg><span>{muted ? 'Sound off' : 'Sound on'}</span></button></header>

    <main>
      {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error">×</button></div>}
      {session && !connected && <div className="connection-banner" role="status">Reconnecting… keep both phones open. Your cracker is safe.</div>}

      {!session ? <>
        <section className="landing-hero">
          <div className="hero-copy"><span className="eyebrow"><span/> CHRISTMAS, WITH A TWIST</span><h1>A little pull.<br/>A lot of <em>Christmas.</em></h1><p className="hero-description">Two phones. One cracker. A wonderfully silly moment to share with someone beside you.</p><div className="hero-actions"><button className="button button-gold" onClick={() => void enterRoom(false)} disabled={busy}>{busy ? 'Unwrapping…' : 'Pull a cracker'}<span className="button-star" aria-hidden="true">✦</span></button><span className="no-account">No app. No account. Just Christmas.</span></div></div>
          <div className="hero-scene"><div className="scene-ring ring-one"/><div className="scene-ring ring-two"/><span className="scene-caption">A VERY MERRY MOMENT FOR TWO</span><Star className="scene-star star-one"/><Star className="scene-star star-two"/><Star className="scene-star star-three"/><Cracker/><div className="scene-footer"><span className="tiny-line"/><span>READY, STEADY, <em>snap.</em></span><span className="tiny-line"/></div></div>
        </section>
        <section className="join-strip" aria-label="Join a partner"><div><span className="small-label">GOT AN INVITATION?</span><h2>Your end is waiting.</h2></div><form onSubmit={e => { e.preventDefault(); void enterRoom(true); }}><label className="sr-only" htmlFor="room-code">Six-character room code</label><input id="room-code" value={joinCode} onChange={e => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} placeholder="ROOM CODE" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={6} minLength={6} required/><button className="button button-outline" disabled={joinCode.length !== 6 || busy}>Join a cracker</button></form></section>
        <section className="how-it-works"><div className="section-heading"><span className="eyebrow">A NEW WAY TO KEEP AN OLD TRADITION</span><h2>Bring your favourite person.<br/>We’ll bring the cracker.</h2></div><div className="instruction-grid"><article><span className="step-icon"><svg viewBox="0 0 42 42" fill="none" aria-hidden="true"><rect x="5" y="3" width="18" height="31" rx="4" stroke="currentColor" strokeWidth="1.5"/><rect x="20" y="9" width="17" height="30" rx="4" fill="#193e33" stroke="currentColor" strokeWidth="1.5"/><path d="M11 8h6m9 6h5M12 29h4m10 5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></span><h3>Find your other half</h3><p>Sit side by side. Start a cracker and share your room code or QR with your partner.</p></article><article><span className="step-icon"><svg viewBox="0 0 42 42" fill="none" aria-hidden="true"><path d="M17 33H8V11h9m8 0h9v22h-9M5 22h12m8 0h12M13 18l4 4-4 4m16-8-4 4 4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg></span><h3>Ready. Steady. Pull!</h3><p>Enable motion, hold your phones securely, and gently pull apart when you see “Pull!”</p></article><article><span className="step-icon"><Crown/></span><h3>A crown for the quickest</h3><p>The best-timed pull wins the crown and keeps the joke. Read it aloud, then go again for the glory.</p></article></div></section>
      </> : room && <section className={`game-stage ${snapped ? 'has-result' : ''}`}>
        <div className="game-topline"><button className="text-button" onClick={leave}>Leave cracker</button><span className="room-badge">ROOM <strong>{room.code}</strong></span><span className="seat-label">YOUR {seat === 0 ? 'LEFT' : 'RIGHT'} END</span></div>
        <div className="player-strip"><div className={`player-pill ${self?.ready ? 'player-ready' : ''}`}><span className="player-avatar">{seat === 0 ? 'L' : 'R'}</span><span>You<small>{self?.ready ? 'Ready to pull' : motion.status === 'ready' ? 'Motion enabled' : 'Your end of the cracker'}</small></span>{self?.ready && <span className="ready-tick">✓</span>}</div><span className="player-connector" aria-hidden="true">✦</span><div className={`player-pill ${partner?.ready ? 'player-ready' : ''}`}><span className="player-avatar">{seat === 0 ? 'R' : 'L'}</span><span>Your partner<small>{partner?.ready ? 'Ready to pull' : partner?.present ? 'Getting ready' : 'Waiting to join'}</small></span>{partner?.ready && <span className="ready-tick">✓</span>}</div></div>

        {resultRevealed && result ? <div className="result-content">{result.reason !== 'invalid' && <Crown className="result-crown"/>}<span className="eyebrow">{result.reason === 'invalid' ? 'SETTLE YOUR PHONE. TRY AGAIN.' : 'THAT WAS A GOOD CRACKER'}</span><h1>{resultTitle}</h1><p className="game-description">{resultSub}</p><Cracker key="game-cracker" snapped={snapped} side={seat}/><div className="reaction-pair">{result.reactions.map((reaction, index) => <div key={index}><span>{index === seat ? 'Your pull' : 'Their pull'}</span><strong>{reaction === null ? 'No pull' : reaction < 0 ? 'Too early' : `${Math.round(reaction)} ms`}</strong>{result.winner === index && <small>THE WINNING PULL</small>}</div>)}</div>{result.winner === seat && result.joke ? <div className="joke-card"><span className="small-label">YOUR WINNING CRACKER JOKE</span><p>{result.joke.setup}</p>{revealedJoke ? <strong>{result.joke.punchline}</strong> : <button className="text-button" onClick={() => setRevealedJoke(true)}>Go on, tell us…</button>}</div> : result.reason === 'win' ? <p className="quiet-note">Your partner has the joke. Ask them to read it aloud.</p> : null}<button className="button button-gold" onClick={() => void doAction('replay')} disabled={busy}>{busy ? 'Another little moment…' : 'Pull another cracker'}<span aria-hidden="true">✦</span></button></div>
        : room.phase === 'countdown' || room.result ? <div className="pull-content"><span className="eyebrow">HOLD YOUR PHONE SECURELY</span><h1 className={`countdown ${remaining <= 0 ? 'go-cue' : ''}`} aria-live="assertive">{room.result ? 'Wait for it…' : localReaction !== null ? localReaction < 0 ? 'Too early!' : localReaction > 2000 ? 'Too late!' : 'Nice pull!' : countdownText}</h1><p className="game-description">{room.result ? 'One cracker. One shared moment.' : localReaction !== null ? 'Waiting for the cracker to snap…' : remaining > 0 ? 'Hold still. Watch for “Pull!” Then gently pull apart.' : 'A small, quick pull. Let’s see who gets the crown.'}</p><Cracker key="game-cracker" pulling={localReaction !== null && localReaction >= 0 && localReaction <= 2000} side={seat}/><div className="motion-readout"><span className="small-label">{localReaction !== null ? localReaction < 0 ? 'FALSE START' : localReaction > 2000 ? 'PULL TOO LATE' : 'PULL DETECTED' : 'MOTION IS LISTENING'}</span><div className="motion-bars" aria-hidden="true">{Array.from({ length: 18 }, (_, index) => <i key={index} className={motion.level * 18 > index ? 'active' : ''}/>)}</div></div><p className="quiet-note">Keep this page open on both phones.</p></div>
        : !partner?.present ? <div className="pairing-content"><span className="eyebrow">EVERY CRACKER NEEDS TWO</span><h1>Save an end<br/>for someone <em>special.</em></h1><p className="game-description">Ask your partner to scan this with their phone’s camera.<br className="desktop-break"/> Or share the code. Your cracker is ready when you are.</p><div className="pairing-layout"><div className="qr-frame">{qr ? <img src={qr} alt="QR code to join your Christmas cracker" width="160" height="160"/> : <span>Use the room code</span>}</div><div className="code-block"><span className="small-label">YOUR ROOM CODE</span><strong>{room.code}</strong><button className="button button-outline" onClick={() => void copyInvite()}>{copied ? 'Link copied ✓' : 'Copy invitation link'}</button><small>One friend. One phone. One festive showdown.</small></div></div><Cracker key="game-cracker" side={seat}/><span className="waiting-label"><span className="waiting-dot"/> Waiting for your partner</span></div>
        : <div className="ready-content"><span className="eyebrow">TWO ENDS. ONE GOOD TRADITION.</span><h1>Let’s make<br/>a little <em>Christmas.</em></h1><p className="game-description">Hold your phones side by side. When you both see “Pull!”,<br className="desktop-break"/> gently pull apart. The quickest valid pull gets the crown.</p><Cracker key="game-cracker" side={seat}/><div className="motion-panel"><span className={`motion-status-icon ${motion.status === 'ready' ? 'motion-ok' : ''}`} aria-hidden="true">{motion.status === 'ready' ? '✓' : '✦'}</span><div><h2>{motion.status === 'ready' ? 'Your phone is ready' : motion.status === 'calibrating' ? 'Hold still for a moment…' : motion.status === 'requesting' ? 'Allow motion on your phone' : 'A little motion magic'}</h2><p>{motion.status === 'ready' ? 'Motion enabled. Hold still until the cue.' : motion.status === 'calibrating' ? 'We’re finding your starting point.' : 'Enable your phone’s motion sensor to detect your pull.'}</p></div>{motion.status === 'ready' ? <div className="motion-check">ENABLED</div> : <button className="button button-outline" onClick={() => void enableMotion()} disabled={motion.status === 'requesting' || motion.status === 'calibrating'}>{motion.status === 'requesting' || motion.status === 'calibrating' ? 'Setting up…' : 'Enable motion'}</button>}</div>
          {motion.error && <div className="sensor-help" role="alert"><strong>Motion is needed on both phones.</strong><p>{motion.error}</p><p>Open this link directly in Safari or Chrome, allow Motion &amp; Orientation access if prompted, then try again.</p></div>}
          <button className="button button-gold ready-button" onClick={() => void doAction('ready')} disabled={motion.status !== 'ready' || !clockReady || !connected || self?.ready || busy}>{busy ? 'Getting ready…' : self?.ready ? 'Waiting for your partner…' : !clockReady ? 'Synchronizing phones…' : 'I’m ready to pull'}<span aria-hidden="true">✦</span></button><p className="quiet-note">{self?.ready ? 'Keep your phone still. The countdown starts when you’re both ready.' : 'Fastest after the cue wins. Early pulls are false starts.'}</p>
        </div>}
      </section>}
    </main>

    <footer><span><Star/> MADE FOR LITTLE MOMENTS TOGETHER</span><span>A crown. A groan. A very merry Christmas.</span></footer>
  </div>;
}
