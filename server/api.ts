import type { Joke, RoomSnapshot, RoundResult, Seat, Session, SyncInput } from './types.ts';

export interface ApiEnvironment { DB: D1Database }

const ROOM_TTL = 30 * 60 * 1_000;
const PRESENCE_WINDOW = 4_000;
const COUNTDOWN = 4_000;
const PULL_WINDOW = 2_000;
const UPLOAD_GRACE = 1_000;
const SNAP_DELAY = 650;
const BODY_LIMIT = 4_096;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

interface RoomRow {
  code: string;
  created_at: number;
  expires_at: number;
  revision: number;
  round_id: string;
  phase: RoomSnapshot['phase'];
  token0: string;
  token1: string | null;
  ready0: number;
  ready1: number;
  seen0: number;
  seen1: number;
  pull_at: number | null;
  snap_at: number | null;
  event0_id: string | null;
  event1_id: string | null;
  reaction0: number | null;
  reaction1: number | null;
  result_json: string | null;
}

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const JOKES: Joke[] = [
  { setup: 'Why did the wrapping paper bring a map?', punchline: 'It kept getting lost in the folds.' },
  { setup: 'Why did the Christmas tree take a day off?', punchline: 'It had been branching out too much.' },
  { setup: 'Why did the mince pie join the choir?', punchline: 'It already knew all the sweet notes.' },
  { setup: 'Why was the snowflake so good at packing?', punchline: 'It always travelled light.' },
  { setup: 'What did the ribbon say before the party?', punchline: 'I think I can tie this whole look together.' },
  { setup: 'Why did the reindeer bring a pencil?', punchline: 'To draw up a better flight plan.' },
  { setup: 'Why did the stocking arrive early?', punchline: 'It wanted to get a foot in the door.' },
  { setup: 'Why was the cracker proud of its joke?', punchline: 'It had been keeping it under wraps all year.' },
];

function json(value: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(value), { status, headers });
}

function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('Origin');
  if ((origin !== null && origin !== new URL(request.url).origin)
    || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    throw new ApiError(403, 'Open the cracker from its own website to play.');
  }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > BODY_LIMIT)) {
    throw new ApiError(413, 'That request is too large.');
  }
  if (!request.body) return {};
  const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new ApiError(415, 'Send a JSON request.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > BODY_LIMIT) {
      await reader.cancel();
      throw new ApiError(413, 'That request is too large.');
    }
    chunks.push(value);
  }
  if (total === 0) return {};
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new ApiError(400, 'That request is not valid JSON.'); }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'Send a JSON object.');
  }
  return value as Record<string, unknown>;
}

function parseSync(body: Record<string, unknown>): SyncInput {
  if (typeof body.token !== 'string' || !UUID_PATTERN.test(body.token)) {
    throw new ApiError(401, 'Your place in this cracker could not be verified.');
  }
  if (typeof body.roundId !== 'string' || !UUID_PATTERN.test(body.roundId)) {
    throw new ApiError(400, 'A valid round is required.');
  }
  const action = body.action;
  if (action !== undefined && action !== 'ready' && action !== 'pull' && action !== 'replay' && action !== 'cancel') {
    throw new ApiError(400, 'That cracker action is not supported.');
  }
  const input: SyncInput = { token: body.token, roundId: body.roundId, action };
  if (action === 'pull') {
    if (typeof body.eventId !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(body.eventId)
      || typeof body.reactionMs !== 'number' || !Number.isFinite(body.reactionMs)
      || body.reactionMs < -10_000 || body.reactionMs > 10_000) {
      throw new ApiError(400, 'A pull needs a valid event and reaction time.');
    }
    input.eventId = body.eventId;
    input.reactionMs = Math.round(body.reactionMs);
  } else if (body.eventId !== undefined || body.reactionMs !== undefined) {
    throw new ApiError(400, 'Reaction times belong to pull events.');
  }
  return input;
}

function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, byte => CODE_ALPHABET[byte & 31]).join('');
}

function isPresent(row: RoomRow, seat: Seat, now: number): boolean {
  return Boolean(seat === 0 ? row.token0 : row.token1)
    && now - (seat === 0 ? row.seen0 : row.seen1) <= PRESENCE_WINDOW;
}

function snapshot(row: RoomRow, seat: Seat, now = Date.now()): RoomSnapshot {
  const storedResult = row.result_json ? JSON.parse(row.result_json) as RoundResult : null;
  const result = storedResult ? {
    ...storedResult,
    joke: storedResult.reason === 'win' && storedResult.winner === seat ? storedResult.joke : null,
  } : null;
  return {
    code: row.code,
    roundId: row.round_id,
    phase: row.phase,
    players: [
      { seat: 0, present: isPresent(row, 0, now), ready: row.ready0 === 1 },
      { seat: 1, present: isPresent(row, 1, now), ready: row.ready1 === 1 },
    ],
    pullAt: row.pull_at,
    snapAt: row.snap_at,
    result,
    serverTime: now,
  };
}

async function loadRoom(db: D1Database, code: string, now: number): Promise<RoomRow> {
  const row = await db.prepare('SELECT * FROM rooms WHERE code = ?').bind(code).first<RoomRow>();
  if (!row) throw new ApiError(404, 'That cracker code was not found. Check the code and try again.');
  if (row.expires_at <= now) throw new ApiError(410, 'This cracker has expired. Start a fresh one.');
  return row;
}

const MUTABLE_COLUMNS = [
  'expires_at', 'round_id', 'phase', 'token1', 'ready0', 'ready1', 'seen0', 'seen1',
  'pull_at', 'snap_at', 'event0_id', 'event1_id', 'reaction0', 'reaction1', 'result_json',
] as const;
const UPDATE_ROOM = `UPDATE rooms SET ${MUTABLE_COLUMNS.map(column => `${column} = ?`).join(', ')}, revision = revision + 1 WHERE code = ? AND revision = ?`;

async function saveRoom(db: D1Database, row: RoomRow): Promise<boolean> {
  const result = await db.prepare(UPDATE_ROOM)
    .bind(...MUTABLE_COLUMNS.map(column => row[column]), row.code, row.revision).run();
  if (result.meta.changes !== 1) return false;
  row.revision += 1;
  return true;
}

function resetRound(row: RoomRow): void {
  row.round_id = crypto.randomUUID();
  row.phase = row.token1 ? 'ready' : 'waiting';
  row.ready0 = 0;
  row.ready1 = 0;
  row.pull_at = null;
  row.snap_at = null;
  row.event0_id = null;
  row.event1_id = null;
  row.reaction0 = null;
  row.reaction1 = null;
  row.result_json = null;
}

function chooseWinner(reactions: RoundResult['reactions']): Seat | null {
  const valid = reactions.map(reaction => reaction !== null && reaction >= 0 && reaction <= PULL_WINDOW);
  if (valid[0] && valid[1]) {
    if (reactions[0] === reactions[1]) return (crypto.getRandomValues(new Uint8Array(1))[0] & 1) as Seat;
    return reactions[0]! < reactions[1]! ? 0 : 1;
  }
  return valid[0] ? 0 : valid[1] ? 1 : null;
}

function finishRound(row: RoomRow, now: number): void {
  const reactions: RoundResult['reactions'] = [row.reaction0, row.reaction1];
  const winner = chooseWinner(reactions);
  const reason = winner === null ? 'invalid' : 'win';
  const random = crypto.getRandomValues(new Uint8Array(1))[0];
  row.result_json = JSON.stringify({ winner, reason, reactions, joke: JOKES[random % JOKES.length] } satisfies RoundResult);
  row.phase = 'result';
  row.snap_at = now + SNAP_DELAY;
}

function resolveLegacyTie(row: RoomRow): void {
  if (row.phase !== 'result' || !row.result_json) return;
  const stored = JSON.parse(row.result_json) as Omit<RoundResult, 'reason'> & { reason: string };
  if (stored.reason !== 'tie') return;
  const winner = chooseWinner(stored.reactions);
  // The enclosing revision-guarded save persists one decision for both phones.
  // Preserve the original joke, round and snap time rather than replaying the break.
  row.result_json = JSON.stringify({ ...stored, winner, reason: winner === null ? 'invalid' : 'win' } satisfies RoundResult);
}

function advanceRoom(row: RoomRow, now: number): void {
  if (row.phase === 'countdown') {
    if ((row.event0_id !== null && row.event1_id !== null)
      || now >= row.pull_at! + PULL_WINDOW + UPLOAD_GRACE) finishRound(row, now);
    else if (!isPresent(row, 0, now) || !isPresent(row, 1, now)) resetRound(row);
  }
}

async function createRoom(db: D1Database): Promise<Session> {
  const now = Date.now();
  // Expired rooms need no scheduled job and cannot accumulate indefinitely.
  await db.prepare('DELETE FROM rooms WHERE expires_at <= ?').bind(now).run();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const row: RoomRow = {
      code: makeCode(), created_at: now, expires_at: now + ROOM_TTL, revision: 0,
      round_id: crypto.randomUUID(), phase: 'waiting', token0: crypto.randomUUID(), token1: null,
      ready0: 0, ready1: 0, seen0: now, seen1: 0,
      pull_at: null, snap_at: null, event0_id: null, event1_id: null,
      reaction0: null, reaction1: null, result_json: null,
    };
    const columns = Object.keys(row) as (keyof RoomRow)[];
    const result = await db.prepare(`INSERT OR IGNORE INTO rooms (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .bind(...columns.map(column => row[column])).run();
    if (result.meta.changes === 1) return { code: row.code, token: row.token0, seat: 0, room: snapshot(row, 0) };
  }
  throw new ApiError(503, 'We could not find a fresh cracker code. Please try again.');
}

async function joinRoom(db: D1Database, code: string): Promise<Session> {
  const token = crypto.randomUUID();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const now = Date.now();
    const row = await loadRoom(db, code, now);
    if (row.token1 !== null) throw new ApiError(409, 'This cracker already has two players. Start another one.');
    row.token1 = token;
    row.seen1 = now;
    row.expires_at = now + ROOM_TTL;
    row.phase = 'ready';
    if (await saveRoom(db, row)) return { code, token, seat: 1, room: snapshot(row, 1) };
  }
  throw new ApiError(409, 'The room changed while you were joining. Please try again.');
}

async function syncRoom(db: D1Database, code: string, input: SyncInput): Promise<RoomSnapshot> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const now = Date.now();
    const row = await loadRoom(db, code, now);
    const seat: Seat = input.token === row.token0 ? 0 : input.token === row.token1 ? 1 : (() => {
      throw new ApiError(401, 'Your place in this cracker could not be verified.');
    })();

    resolveLegacyTie(row);

    // Check old heartbeats first: returning from a backgrounded tab must not revive an abandoned countdown.
    advanceRoom(row, now);
    if (seat === 0) row.seen0 = now;
    else row.seen1 = now;
    row.expires_at = now + ROOM_TTL;

    if (input.roundId === row.round_id) {
      if (input.action === 'replay' && row.phase === 'result') resetRound(row);
      else if (input.action === 'cancel' && row.phase !== 'result') resetRound(row);
      else if (input.action === 'ready' && (row.phase === 'ready' || row.phase === 'waiting')) {
        if (seat === 0) row.ready0 = 1;
        else row.ready1 = 1;
      } else if (input.action === 'pull' && row.phase === 'countdown') {
        const eventColumn = seat === 0 ? 'event0_id' : 'event1_id';
        const reactionColumn = seat === 0 ? 'reaction0' : 'reaction1';
        if (row[eventColumn] === null) {
          if (row.pull_at! + input.reactionMs! > now + 250) {
            throw new ApiError(400, 'That pull is ahead of the countdown. Please sync and try again.');
          }
          row[eventColumn] = input.eventId!;
          row[reactionColumn] = input.reactionMs!;
        }
      }
    }

    if ((row.phase === 'ready' || row.phase === 'waiting') && row.ready0 === 1 && row.ready1 === 1
      && isPresent(row, 0, now) && isPresent(row, 1, now)) {
      row.phase = 'countdown';
      row.pull_at = now + COUNTDOWN;
    }
    advanceRoom(row, now);
    if (await saveRoom(db, row)) return snapshot(row, seat);
  }
  throw new ApiError(409, 'The room is busy. Please try that action again.');
}

/** Worker-compatible room API; static asset routing belongs to the application worker. */
export async function handleApi(request: Request, env: ApiEnvironment): Promise<Response> {
  try {
    assertSameOrigin(request);
    const url = new URL(request.url);
    if (url.pathname === '/api/time') {
      if (request.method !== 'GET') return json({ error: 'Use GET for the server clock.' }, 405, { Allow: 'GET' });
      return json({ serverTime: Date.now() });
    }
    const route = /^\/api\/rooms(?:\/([^/]+)\/(join|sync))?\/?$/.exec(url.pathname);
    if (!route) throw new ApiError(404, 'That cracker endpoint was not found.');
    if (request.method !== 'POST') return json({ error: 'Use POST for cracker actions.' }, 405, { Allow: 'POST' });
    const body = await readBody(request);
    if (!route[1]) return json(await createRoom(env.DB), 201);
    const code = route[1].toUpperCase();
    if (!CODE_PATTERN.test(code)) throw new ApiError(400, 'Cracker codes have six letters or numbers.');
    if (route[2] === 'join') return json(await joinRoom(env.DB, code), 201);
    return json(await syncRoom(env.DB, code, parseSync(body)));
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    console.error('Cracker room API failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error');
    return json({ error: 'The cracker room is temporarily unavailable. Please try again.' }, 503);
  }
}
