import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleApi } from '../server/api.ts';
import type { RoomSnapshot, Session, SyncInput } from '../server/types.ts';

function harness(t: { after: (callback: () => void) => void; mock: { method: (...args: any[]) => unknown } }) {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../migrations/0001_rooms.sql', import.meta.url), 'utf8'));
  t.after(() => database.close());
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  function statement(sql: string, bindings: unknown[] = []) {
    return {
      bind: (...values: unknown[]) => statement(sql, values),
      first: async () => database.prepare(sql).get(...bindings as (string | number | null)[]) ?? null,
      run: async () => {
        const result = database.prepare(sql).run(...bindings as (string | number | null)[]);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
  }
  const DB = { prepare: statement } as unknown as D1Database;
  async function request(path: string, body: unknown = {}, options: RequestInit = {}) {
    return handleApi(new Request(`https://cracker.example${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://cracker.example' },
      body: JSON.stringify(body), ...options,
    }), { DB });
  }
  async function create(): Promise<Session> {
    const response = await request('/api/rooms');
    assert.equal(response.status, 201);
    return await response.json() as Session;
  }
  async function join(code: string): Promise<Session> {
    const response = await request(`/api/rooms/${code}/join`);
    assert.equal(response.status, 201);
    return await response.json() as Session;
  }
  async function sync(session: Session, action?: SyncInput['action'], extra: Partial<SyncInput> = {}): Promise<RoomSnapshot> {
    const response = await request(`/api/rooms/${session.code}/sync`, {
      token: session.token, roundId: session.room.roundId, action, ...extra,
    });
    assert.equal(response.status, 200, await response.clone().text());
    const room = await response.json() as RoomSnapshot;
    session.room = room;
    return room;
  }
  async function readyPair() {
    const host = await create();
    const guest = await join(host.code);
    await sync(host, 'ready');
    const room = await sync(guest, 'ready');
    assert.equal(room.phase, 'countdown');
    assert.equal(room.pullAt, now + 4_000);
    host.room = room;
    return { host, guest, room };
  }
  return { DB, database, request, create, join, sync, readyPair, setTime: (time: number) => { now = time; }, now: () => now };
}

test('creating and joining reserve exactly two opaque seats without leaking tokens', async t => {
  const h = harness(t);
  const host = await h.create();
  assert.match(host.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(host.seat, 0);
  assert.equal(host.room.phase, 'waiting');
  assert.deepEqual(host.room.players.map(player => player.present), [true, false]);
  const joins = await Promise.all([
    h.request(`/api/rooms/${host.code.toLowerCase()}/join`),
    h.request(`/api/rooms/${host.code}/join`),
  ]);
  assert.deepEqual(joins.map(response => response.status).sort(), [201, 409]);
  const guest = await joins.find(response => response.status === 201)!.json() as Session;
  assert.equal(guest.seat, 1);
  assert.notEqual(guest.token, host.token);
  assert.equal(guest.room.phase, 'ready');
  assert.ok(!JSON.stringify(guest.room).includes(host.token));
  assert.ok(!JSON.stringify(guest.room).includes(guest.token));
});

test('concurrent readiness produces a single future countdown; stale rounds cannot mutate it', async t => {
  const h = harness(t);
  const host = await h.create();
  const guest = await h.join(host.code);
  await Promise.all([h.sync(host, 'ready'), h.sync(guest, 'ready')]);
  const room = await h.sync(host);
  assert.equal(room.phase, 'countdown');
  assert.equal(room.pullAt, h.now() + 4_000);
  const stale = await h.sync(guest, 'cancel', { roundId: crypto.randomUUID() });
  assert.equal(stale.roundId, room.roundId);
  assert.equal(stale.pullAt, room.pullAt);
});

test('first yank is immutable; the server compares event time rather than arrival order', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! - 1_000);
  await h.sync(host);
  await h.sync(guest);
  h.setTime(room.pullAt! + 600);
  await h.sync(guest, 'pull', { eventId: 'guest-first', reactionMs: 450 });
  await h.sync(guest, 'pull', { eventId: 'guest-second', reactionMs: 1 });
  const result = await h.sync(host, 'pull', { eventId: 'host-late-upload', reactionMs: 200 });
  assert.equal(result.phase, 'result');
  assert.equal(result.result?.winner, 0);
  assert.equal(result.result?.reason, 'win');
  assert.deepEqual(result.result?.reactions, [200, 450]);
  assert.equal(result.snapAt, h.now() + 1_000);
  assert.ok(result.result?.joke.setup);
  const otherView = await h.sync(guest);
  assert.deepEqual(otherView.result, result.result);
  assert.equal(otherView.snapAt, result.snapAt);
});

test('simultaneous yanks finalize once and reactions within 100ms tie', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt!);
  await h.sync(host);
  await h.sync(guest);
  h.setTime(room.pullAt! + 400);
  await Promise.all([
    h.sync(host, 'pull', { eventId: 'host', reactionMs: 200 }),
    h.sync(guest, 'pull', { eventId: 'guest', reactionMs: 300 }),
  ]);
  const result = await h.sync(host);
  assert.equal(result.result?.reason, 'tie');
  assert.equal(result.result?.winner, null);
  assert.deepEqual(result.result?.reactions, [200, 300]);
  assert.deepEqual((await h.sync(guest)).result, result.result);
});

test('valid yanks beat false starts, including the inclusive 2000ms boundary', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! - 500);
  await h.sync(host, 'pull', { eventId: 'early', reactionMs: -500 });
  await h.sync(guest);
  h.setTime(room.pullAt! + 2_500);
  const result = await h.sync(guest, 'pull', { eventId: 'on-deadline', reactionMs: 2_000 });
  assert.equal(result.result?.reason, 'win');
  assert.equal(result.result?.winner, 1);
  assert.deepEqual(result.result?.reactions, [-500, 2_000]);
});

test('two invalid yanks have no winner', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! - 250);
  await h.sync(host, 'pull', { eventId: 'early-host', reactionMs: -250 });
  const result = await h.sync(guest, 'pull', { eventId: 'early-guest', reactionMs: -250 });
  assert.equal(result.result?.reason, 'invalid');
  assert.equal(result.result?.winner, null);
});

test('pulls after the upload deadline cannot change a finalized timeout', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! - 500);
  await h.sync(host);
  await h.sync(guest);
  h.setTime(room.pullAt! + 1_000);
  await h.sync(host, 'pull', { eventId: 'valid', reactionMs: 1_000 });
  h.setTime(room.pullAt! + 3_000);
  const result = await h.sync(guest, 'pull', { eventId: 'late-upload', reactionMs: 500 });
  assert.equal(result.result?.winner, 0);
  assert.deepEqual(result.result?.reactions, [1_000, null]);
  h.setTime(h.now() + 10_000);
  const later = await h.sync(host);
  assert.equal(later.roundId, result.roundId);
  assert.deepEqual(later.result, result.result);
  assert.equal(later.snapAt, result.snapAt);
});

test('no yank timeout yields an invalid round and concurrent replay resets only once', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! + 3_000);
  const result = await h.sync(host);
  guest.room = result;
  assert.equal(result.result?.reason, 'invalid');
  assert.deepEqual(result.result?.reactions, [null, null]);
  const [first, second] = await Promise.all([h.sync(host, 'replay'), h.sync(guest, 'replay')]);
  assert.equal(first.roundId, second.roundId);
  assert.notEqual(first.roundId, result.roundId);
  assert.equal(first.phase, 'ready');
  assert.deepEqual(first.players.map(player => player.ready), [false, false]);
  assert.equal(first.pullAt, null);
  assert.equal(first.snapAt, null);
  assert.equal(first.result, null);
  const staleEvent = await h.sync(host, 'pull', {
    roundId: result.roundId, eventId: 'old-round-event', reactionMs: 1,
  });
  assert.equal(staleEvent.roundId, first.roundId);
  assert.equal(staleEvent.result, null);
});

test('lost presence during the countdown cancels and requires both players to ready again', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(h.now() + 3_000);
  await h.sync(host);
  h.setTime(h.now() + 1_001);
  const reset = await h.sync(host);
  assert.notEqual(reset.roundId, room.roundId);
  assert.equal(reset.phase, 'ready');
  assert.equal(reset.result, null);
  assert.deepEqual(reset.players.map(player => player.ready), [false, false]);
  assert.equal(reset.players[1].present, false);
  const returned = await h.sync(guest, 'ready');
  assert.equal(returned.roundId, reset.roundId);
  assert.equal(returned.players[1].ready, false, 'stale ready must be ignored');
  await h.sync(guest, 'ready');
  const restarted = await h.sync(host, 'ready');
  assert.equal(restarted.phase, 'countdown');
});

test('cancel creates a fresh round but cannot discard an already completed result', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  const reset = await h.sync(host, 'cancel');
  assert.notEqual(reset.roundId, room.roundId);
  guest.room = reset;
  await h.sync(host, 'ready');
  const countdown = await h.sync(guest, 'ready');
  h.setTime(countdown.pullAt! + 3_000);
  const result = await h.sync(host);
  const cancelled = await h.sync(host, 'cancel');
  assert.equal(cancelled.roundId, result.roundId);
  assert.deepEqual(cancelled.result, result.result);
});

test('room activity extends expiry and abandoned rooms expire after 30 minutes', async t => {
  const h = harness(t);
  const host = await h.create();
  h.setTime(h.now() + 29 * 60_000);
  await h.sync(host);
  h.setTime(h.now() + 29 * 60_000);
  await h.sync(host);
  h.setTime(h.now() + 30 * 60_000);
  const expired = await h.request(`/api/rooms/${host.code}/sync`, {
    token: host.token, roundId: host.room.roundId,
  });
  assert.equal(expired.status, 410);
  await h.create();
  assert.equal(h.database.prepare('SELECT COUNT(*) AS count FROM rooms WHERE code = ?').get(host.code)?.count, 0);
});

test('clock endpoint is uncached and protocol, origin, payload and authentication checks are enforced', async t => {
  const h = harness(t);
  const clock = await handleApi(new Request('https://cracker.example/api/time'), { DB: h.DB });
  assert.equal(clock.status, 200);
  assert.equal(clock.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await clock.json(), { serverTime: h.now() });
  assert.equal((await h.request('/api/time')).status, 405);
  assert.equal((await h.request('/api/nope')).status, 404);
  assert.equal((await h.request('/api/rooms', {}, { method: 'GET', body: undefined })).status, 405);
  assert.equal((await h.request('/api/rooms', {}, { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await h.request('/api/rooms', {}, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await h.request('/api/rooms', {}, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await h.request('/api/rooms', {}, { body: '{' })).status, 400);
  assert.equal((await h.request('/api/rooms', [])).status, 400);
  assert.equal((await h.request('/api/rooms', { text: 'x'.repeat(5_000) })).status, 413);
  assert.equal((await h.request('/api/rooms', {}, { headers: { 'Content-Length': '999999' } })).status, 413);
  assert.equal((await h.request('/api/rooms/INVALID/join')).status, 400);
  assert.equal((await h.request('/api/rooms/AAAAAA/join')).status, 404);
  const host = await h.create();
  const path = `/api/rooms/${host.code}/sync`;
  assert.equal((await h.request(path, { roundId: host.room.roundId })).status, 401);
  assert.equal((await h.request(path, { token: crypto.randomUUID(), roundId: host.room.roundId })).status, 401);
  assert.equal((await h.request(path, { token: host.token, roundId: 'bad' })).status, 400);
  assert.equal((await h.request(path, { token: host.token, roundId: host.room.roundId, action: 'unknown' })).status, 400);
  assert.equal((await h.request(path, {
    token: host.token, roundId: host.room.roundId, action: 'pull', eventId: 'event', reactionMs: 10_001,
  })).status, 400);
  assert.equal((await h.request(path, {
    token: host.token, roundId: host.room.roundId, action: 'pull', reactionMs: 100,
  })).status, 400);
});

test('future claimed pull times are rejected without recording an event', async t => {
  const h = harness(t);
  const { host, room } = await h.readyPair();
  const response = await h.request(`/api/rooms/${host.code}/sync`, {
    token: host.token, roundId: room.roundId, action: 'pull', eventId: 'future', reactionMs: 1,
  });
  assert.equal(response.status, 400);
  const stored = h.database.prepare('SELECT event0_id FROM rooms WHERE code = ?').get(host.code);
  assert.equal(stored?.event0_id, null);
});
