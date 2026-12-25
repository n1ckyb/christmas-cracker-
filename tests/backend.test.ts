import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleApi } from '../server/api.ts';
import type { RoomSnapshot, Session, SyncInput } from '../server/types.ts';

function harness(t: { after: (callback: () => void) => void; mock: { method: (...args: any[]) => unknown } }) {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../drizzle/0001_rooms.sql', import.meta.url), 'utf8'));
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

function controlRandom(t: { mock: { method: (...args: any[]) => unknown } }, initialByte: number) {
  let byte = initialByte;
  let calls = 0;
  t.mock.method(crypto, 'getRandomValues', (array: Uint8Array) => {
    calls += 1;
    array.fill(byte);
    return array;
  });
  return { setByte: (value: number) => { byte = value; }, calls: () => calls };
}

function assertWinnerOnlyJoke(hostView: RoomSnapshot, guestView: RoomSnapshot, winner: 0 | 1) {
  for (const [seat, view] of [hostView, guestView].entries()) {
    assert.equal(view.result?.reason, 'win');
    assert.equal(view.result?.winner, winner);
    if (seat === winner) {
      assert.ok(view.result?.joke?.setup);
      assert.ok(view.result?.joke?.punchline);
    } else assert.equal(view.result?.joke, null);
  }
  assert.deepEqual({ ...hostView.result, joke: null }, { ...guestView.result, joke: null });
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
  assert.equal(result.snapAt, h.now() + 650);
  assert.ok(result.result?.joke?.setup);
  assert.ok(result.result?.joke?.punchline);
  const otherView = await h.sync(guest);
  assert.deepEqual(otherView.result, { ...result.result, joke: null });
  assert.equal(otherView.result?.joke, null);
  assert.ok(!JSON.stringify(otherView).includes(result.result!.joke!.setup));
  assert.ok(!JSON.stringify(otherView).includes(result.result!.joke!.punchline));
  assert.equal(otherView.snapAt, result.snapAt);
});

for (const { reactions, winner } of [
  { reactions: [200, 201], winner: 0 },
  { reactions: [201, 200], winner: 1 },
  { reactions: [0, 100], winner: 0 },
] as const) {
  test(`concurrent ${reactions[0]}ms and ${reactions[1]}ms yanks choose the faster seat ${winner} without a tie band`, async t => {
    const h = harness(t);
    const { host, guest, room } = await h.readyPair();
    h.setTime(room.pullAt!);
    await h.sync(host);
    await h.sync(guest);
    h.setTime(room.pullAt! + 400);
    await Promise.all([
      h.sync(host, 'pull', { eventId: 'host', reactionMs: reactions[0] }),
      h.sync(guest, 'pull', { eventId: 'guest', reactionMs: reactions[1] }),
    ]);
    const [hostView, guestView] = await Promise.all([h.sync(host), h.sync(guest)]);
    assertWinnerOnlyJoke(hostView, guestView, winner);
    assert.deepEqual(hostView.result?.reactions, [...reactions]);
    assert.equal(hostView.roundId, room.roundId);
    assert.equal(hostView.snapAt, guestView.snapAt);
  });
}

for (const winningSeat of [0, 1] as const) {
  test(`exactly equal concurrent yanks can select seat ${winningSeat} once and keep its joke private`, async t => {
    const h = harness(t);
    const { host, guest, room } = await h.readyPair();
    // Control only round resolution; room codes and seat/round tokens were generated normally.
    const random = controlRandom(t, winningSeat);
    h.setTime(room.pullAt!);
    await Promise.all([h.sync(host), h.sync(guest)]);
    h.setTime(room.pullAt! + 400);
    await Promise.all([
      h.sync(host, 'pull', { eventId: 'equal-host', reactionMs: 200 }),
      h.sync(guest, 'pull', { eventId: 'equal-guest', reactionMs: 200 }),
    ]);
    const firstViews = await Promise.all([h.sync(host), h.sync(guest)]);
    assertWinnerOnlyJoke(firstViews[0], firstViews[1], winningSeat);
    assert.deepEqual(firstViews[0].result?.reactions, [200, 200]);
    const drawCount = random.calls();
    assert.ok(drawCount > 0);
    random.setByte(1 - winningSeat);
    h.setTime(h.now() + 10_000);
    for (let poll = 0; poll < 2; poll += 1) {
      const views = await Promise.all([h.sync(host), h.sync(guest)]);
      assertWinnerOnlyJoke(views[0], views[1], winningSeat);
      for (const [seat, view] of views.entries()) {
        assert.deepEqual(view.result, firstViews[seat].result);
        assert.equal(view.roundId, room.roundId);
        assert.equal(view.snapAt, firstViews[seat].snapAt);
      }
    }
    assert.equal(random.calls(), drawCount, 'polling a resolved equality must not draw another winner');
    const saved = h.database.prepare('SELECT result_json FROM rooms WHERE code = ?').get(host.code);
    assert.equal(JSON.parse(String(saved?.result_json)).winner, winningSeat);
  });
}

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
  assert.ok(result.result?.joke?.setup);
  assert.ok(result.result?.joke?.punchline);
  const losingHostView = await h.sync(host);
  assert.deepEqual(losingHostView.result, { ...result.result, joke: null });
  assert.equal(losingHostView.result?.joke, null);
  assert.ok(!JSON.stringify(losingHostView).includes(result.result!.joke!.setup));
  assert.ok(!JSON.stringify(losingHostView).includes(result.result!.joke!.punchline));
});

test('two invalid yanks have no winner', async t => {
  const h = harness(t);
  const { host, guest, room } = await h.readyPair();
  h.setTime(room.pullAt! - 250);
  await h.sync(host, 'pull', { eventId: 'early-host', reactionMs: -250 });
  const result = await h.sync(guest, 'pull', { eventId: 'early-guest', reactionMs: -250 });
  assert.equal(result.result?.reason, 'invalid');
  assert.equal(result.result?.winner, null);
  assert.equal(result.result?.joke, null);
  const otherView = await h.sync(host);
  assert.equal(otherView.result?.joke, null);
  assert.deepEqual(otherView.result, result.result);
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
  assert.equal(result.result?.joke, null, 'the timed-out guest must not receive the winner’s joke');
  const winnerView = await h.sync(host);
  assert.ok(winnerView.result?.joke?.setup);
  assert.deepEqual(result.result, { ...winnerView.result, joke: null });
  h.setTime(h.now() + 10_000);
  const later = await h.sync(host);
  assert.equal(later.roundId, result.roundId);
  assert.deepEqual(later.result, winnerView.result);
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
  assert.equal(result.result?.joke, null);
  assert.equal((await h.sync(guest)).result?.joke, null);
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

for (const winningSeat of [0, 1] as const) {
  test(`existing stored results expose the joke only to the authenticated ${winningSeat === 0 ? 'host' : 'guest'} winner`, async t => {
    const h = harness(t);
    const host = await h.create();
    const guest = await h.join(host.code);
    const storedResult = {
      winner: winningSeat,
      reason: 'win',
      reactions: winningSeat === 0 ? [200, 600] : [600, 200],
      joke: { setup: 'A private setup from an existing round', punchline: 'A private punchline kept in storage' },
    };
    // An already saved row also represents results created before seat-based projection existed.
    h.database.prepare('UPDATE rooms SET phase = ?, pull_at = ?, snap_at = ?, result_json = ? WHERE code = ?')
      .run('result', h.now() - 2_000, h.now() - 1_000, JSON.stringify(storedResult), host.code);
    const winner = winningSeat === 0 ? host : guest;
    const loser = winningSeat === 0 ? guest : host;

    const loserView = await h.sync(loser);
    assert.deepEqual(loserView.result, { ...storedResult, joke: null });
    assert.ok(!JSON.stringify(loserView).includes(storedResult.joke.setup));
    assert.ok(!JSON.stringify(loserView).includes(storedResult.joke.punchline));
    const winnerView = await h.sync(winner);
    assert.deepEqual(winnerView.result, storedResult);
    const staleLoserView = await h.sync(loser, 'pull', {
      roundId: crypto.randomUUID(), eventId: 'old-round-pull', reactionMs: 500,
    });
    assert.deepEqual(staleLoserView.result, loserView.result);
    const saved = h.database.prepare('SELECT result_json FROM rooms WHERE code = ?').get(host.code);
    assert.deepEqual(JSON.parse(String(saved?.result_json)), storedResult, 'projection must preserve the stored winner joke');
  });
}

for (const { label, reactions, winningSeat } of [
  { label: 'near reactions', reactions: [201, 200], winningSeat: 1 },
  { label: 'equal reactions', reactions: [200, 200], winningSeat: 0 },
] as const) {
  test(`a legacy tie with ${label} converts once during concurrent sync and preserves the round and joke`, async t => {
    const h = harness(t);
    const host = await h.create();
    const guest = await h.join(host.code);
    const originalRoundId = host.room.roundId;
    const snapAt = h.now() - 1_000;
    const legacyResult = {
      winner: null, reason: 'tie', reactions: [...reactions],
      joke: { setup: 'An existing cracker’s private setup', punchline: 'Its original private punchline' },
    };
    h.database.prepare('UPDATE rooms SET phase = ?, pull_at = ?, snap_at = ?, result_json = ? WHERE code = ?')
      .run('result', h.now() - 2_000, snapAt, JSON.stringify(legacyResult), host.code);
    // For near reactions this bit would choose the wrong seat if the old tie band survived.
    const random = controlRandom(t, 0);
    const firstViews = await Promise.all([h.sync(host), h.sync(guest)]);
    assertWinnerOnlyJoke(firstViews[0], firstViews[1], winningSeat);
    for (const view of firstViews) {
      assert.equal(view.roundId, originalRoundId);
      assert.equal(view.snapAt, snapAt);
      assert.deepEqual(view.result?.reactions, [...reactions]);
    }
    assert.deepEqual(firstViews[winningSeat].result?.joke, legacyResult.joke);
    const expectedStored = { ...legacyResult, winner: winningSeat, reason: 'win' };
    const saved = h.database.prepare('SELECT round_id, snap_at, result_json FROM rooms WHERE code = ?').get(host.code);
    assert.equal(saved?.round_id, originalRoundId);
    assert.equal(saved?.snap_at, snapAt);
    assert.deepEqual(JSON.parse(String(saved?.result_json)), expectedStored);
    const drawCount = random.calls();
    if (reactions[0] === reactions[1]) assert.ok(drawCount > 0);
    random.setByte(1);
    const laterViews = await Promise.all([h.sync(host), h.sync(guest)]);
    assertWinnerOnlyJoke(laterViews[0], laterViews[1], winningSeat);
    assert.deepEqual(laterViews.map(view => view.result), firstViews.map(view => view.result));
    assert.equal(random.calls(), drawCount, 'a converted legacy tie must not choose again');
  });
}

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
