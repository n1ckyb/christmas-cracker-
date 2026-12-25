import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import type { RoomSnapshot, Session, SyncInput } from '../../server/types';

async function syntheticSensor(page: Page) {
  await page.addInitScript(() => {
    const state = window as typeof window & { testAcceleration: number };
    state.testAcceleration = 0;
    Object.defineProperty(DeviceMotionEvent, 'requestPermission', { configurable: true, value: async () => 'granted' });
    setInterval(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
      acceleration: { x: state.testAcceleration, y: 0, z: 0 },
      accelerationIncludingGravity: { x: state.testAcceleration, y: 0, z: 9.81 },
      interval: 20,
    })), 20);
  });
}

async function yankAt(page: Page, target: number) {
  await page.evaluate(async at => {
    const state = window as typeof window & { testAcceleration: number };
    await new Promise(resolve => setTimeout(resolve, Math.max(0, at - Date.now())));
    state.testAcceleration = 8;
    await new Promise(resolve => setTimeout(resolve, 120));
    state.testAcceleration = 0;
  }, target);
}

async function pairedPhones(browser: Browser, baseURL: string) {
  const first = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const left = await first.newPage(); const right = await second.newPage();
  await syntheticSensor(left); await syntheticSensor(right);
  await left.goto(baseURL);
  await expect(left.getByRole('heading', { name: /A little pull/ })).toBeVisible();
  expect(await left.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const created = left.waitForResponse(response => response.url().endsWith('/api/rooms') && response.request().method() === 'POST');
  await left.getByRole('button', { name: 'Pull a cracker', exact: true }).click();
  const session = await (await created).json();
  await expect(left.getByAltText('QR code to join your Christmas cracker')).toBeVisible();
  await right.goto(`${baseURL}/?room=${session.code}`);
  await right.getByRole('button', { name: 'Join a cracker', exact: true }).click();
  await Promise.all([left, right].map(async page => {
    await page.getByRole('button', { name: 'Enable motion', exact: true }).click();
    await expect(page.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeEnabled();
  }));
  return { left, right, close: () => Promise.all([first.close(), second.close()]) };
}

async function readyRound(left: Page, right: Page): Promise<RoomSnapshot> {
  const countdown = right.waitForResponse(async response => {
    if (!response.url().endsWith('/sync')) return false;
    try { return (await response.json()).phase === 'countdown'; } catch { return false; }
  });
  await left.getByRole('button', { name: 'I’m ready to pull', exact: true }).click();
  await right.getByRole('button', { name: 'I’m ready to pull', exact: true }).click();
  return await (await countdown).json() as RoomSnapshot;
}

function resultResponse(page: Page) {
  return page.waitForResponse(async response => {
    if (!response.url().endsWith('/sync')) return false;
    try { return (await response.json()).phase === 'result'; } catch { return false; }
  });
}

async function recordCrackerClasses(page: Page) {
  await page.evaluate(() => {
    const cracker = document.querySelector('.game-stage .cracker-art');
    if (!cracker) throw new Error('The game cracker must exist before tracing its pull.');
    const state = window as typeof window & { crackerClassTrace: string[] };
    state.crackerClassTrace = [cracker.className];
    const record = (classes: string) => {
      if (state.crackerClassTrace.at(-1) !== classes) state.crackerClassTrace.push(classes);
    };
    new MutationObserver(mutations => {
      // Old values preserve intermediate class changes even when several mutations share a callback.
      for (const mutation of mutations) record(mutation.oldValue ?? '');
      record(cracker.className);
    }).observe(cracker, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });
}

async function expectTensionThroughSnap(page: Page) {
  const trace = await page.evaluate(() => (window as typeof window & { crackerClassTrace: string[] }).crackerClassTrace);
  const pulling = trace.findIndex(classes => classes.split(/\s+/).includes('is-pulling'));
  const snapped = trace.findIndex((classes, index) => index > pulling && classes.split(/\s+/).includes('is-snapped'));
  const description = `Cracker class history: ${trace.join(' → ')}`;
  expect(pulling, description).toBeGreaterThanOrEqual(0);
  expect(snapped, description).toBeGreaterThan(pulling);
  for (const classes of trace.slice(pulling, snapped)) {
    expect(classes.split(/\s+/), description).toContain('is-pulling');
  }
}

test('two phones pull their own ends, retain tension through the snap, show only the winner’s joke and replay', async ({ browser, baseURL }) => {
  const { left, right, close } = await pairedPhones(browser, baseURL!);
  try {
    await left.evaluate(() => Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => { throw new Error('Simulated blocked haptic feedback'); },
    }));
    const round = await readyRound(left, right);
    await expect(left.getByRole('img', { name: 'Your left end of the Christmas cracker', exact: true })).toBeVisible();
    await expect(right.getByRole('img', { name: 'Your right end of the Christmas cracker', exact: true })).toBeVisible();
    const leftCracker = await left.locator('.game-stage .cracker-svg').elementHandle();
    const rightCracker = await right.locator('.game-stage .cracker-svg').elementHandle();
    expect(leftCracker).not.toBeNull();
    expect(rightCracker).not.toBeNull();
    const winnerResult = resultResponse(left);
    const loserResult = resultResponse(right);
    await Promise.all([recordCrackerClasses(left), recordCrackerClasses(right)]);

    // Keep the partner within the valid window, with enough time to observe local feedback before their pull.
    const guestYank = yankAt(right, round.pullAt! + 1_400);
    await yankAt(left, round.pullAt! + 200);
    await expect(left.locator('.game-stage .cracker-art')).toHaveClass(/is-pulling/);
    await expect(left.locator('.motion-bars i.active')).toHaveCount(18);
    await expect(left.locator('.game-stage .cracker-art')).not.toHaveClass(/is-snapped/);
    await guestYank;
    const winningSnapshot = await (await winnerResult).json() as RoomSnapshot;
    const losingSnapshot = await (await loserResult).json() as RoomSnapshot;
    expect(winningSnapshot.result?.winner).toBe(0);
    expect(winningSnapshot.result?.joke).not.toBeNull();
    expect(losingSnapshot.result?.winner).toBe(0);
    expect(losingSnapshot.result?.joke).toBeNull();

    await expect(left.getByRole('heading', { name: 'The crown is yours!' })).toBeVisible({ timeout: 10_000 });
    await expect(right.getByRole('heading', { name: 'Your partner takes the crown!' })).toBeVisible();
    await Promise.all([expectTensionThroughSnap(left), expectTensionThroughSnap(right)]);
    expect(await left.locator('.game-stage .cracker-svg').evaluate((node, original) => node === original, leftCracker)).toBe(true);
    expect(await right.locator('.game-stage .cracker-svg').evaluate((node, original) => node === original, rightCracker)).toBe(true);
    await expect(left.locator('.game-stage .cracker-art')).toHaveClass(/is-snapped/);
    await expect(right.locator('.game-stage .cracker-art')).toHaveClass(/is-snapped/);
    await expect(left.locator('.joke-card')).toBeVisible();
    await expect(right.locator('.joke-card')).toHaveCount(0);
    await expect(right.getByRole('button', { name: 'Go on, tell us…' })).toHaveCount(0);
    await left.getByRole('button', { name: 'Go on, tell us…' }).click();
    await expect(left.locator('.joke-card strong')).toBeVisible();
    await left.getByRole('button', { name: 'Pull another cracker' }).click();
    await expect(left.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeEnabled();
    await expect(right.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeEnabled({ timeout: 7000 });
  } finally {
    await close();
  }
});

test('two false starts leave the same cracker intact without confetti or a joke', async ({ browser, baseURL }) => {
  const { left, right, close } = await pairedPhones(browser, baseURL!);
  try {
    const round = await readyRound(left, right);
    const leftCracker = await left.locator('.game-stage .cracker-svg').elementHandle();
    const rightCracker = await right.locator('.game-stage .cracker-svg').elementHandle();
    const leftResult = resultResponse(left);
    const rightResult = resultResponse(right);
    await Promise.all([yankAt(left, round.pullAt! - 1_000), yankAt(right, round.pullAt! - 800)]);
    const snapshots = await Promise.all([leftResult, rightResult].map(async response => await (await response).json() as RoomSnapshot));
    for (const room of snapshots) {
      expect(room.result?.reason).toBe('invalid');
      expect(room.result?.winner).toBeNull();
      expect(room.result?.joke).toBeNull();
    }
    for (const page of [left, right]) {
      await expect(page.getByRole('heading', { name: 'No snap this time.' })).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('.game-stage .cracker-art')).not.toHaveClass(/is-snapped|is-pulling/);
      await expect(page.locator('.confetti')).toHaveCount(0);
      await expect(page.locator('.joke-card')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Go on, tell us…' })).toHaveCount(0);
    }
    expect(await left.locator('.game-stage .cracker-svg').evaluate((node, original) => node === original, leftCracker)).toBe(true);
    expect(await right.locator('.game-stage .cracker-svg').evaluate((node, original) => node === original, rightCracker)).toBe(true);
  } finally {
    await close();
  }
});

test('denied motion cannot become ready', async ({ page, browser, baseURL }) => {
  await page.addInitScript(() => Object.defineProperty(DeviceMotionEvent, 'requestPermission', { configurable: true, value: async () => 'denied' }));
  const host = await browser.newPage();
  await host.goto(baseURL!);
  const created = host.waitForResponse(response => response.url().endsWith('/api/rooms') && response.request().method() === 'POST');
  await host.getByRole('button', { name: 'Pull a cracker', exact: true }).click();
  const session = await (await created).json();
  await page.goto(`/?room=${session.code}`);
  await page.getByRole('button', { name: 'Join a cracker', exact: true }).click();
  await page.getByRole('button', { name: 'Enable motion', exact: true }).click();
  await expect(page.getByText('Motion is needed on both phones.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeDisabled();
  await host.close();
});

test('equal reaction times resolve to one stable API winner with a private joke', async ({ page }) => {
  await page.goto('/');
  async function post(path: string, data: unknown) {
    return await page.evaluate(async ({ path, data }) => {
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      return { status: response.status, data: await response.json() as unknown };
    }, { path, data });
  }
  const created = await post('/api/rooms', {});
  expect(created.status).toBe(201);
  const host = created.data as Session;
  const joined = await post(`/api/rooms/${host.code}/join`, {});
  expect(joined.status).toBe(201);
  const guest = joined.data as Session;
  async function sync(session: Session, action?: SyncInput['action'], extra: Partial<SyncInput> = {}) {
    const response = await post(`/api/rooms/${session.code}/sync`, {
      token: session.token, roundId: session.room.roundId, action, ...extra,
    });
    expect(response.status, JSON.stringify(response.data)).toBe(200);
    const room = response.data as RoomSnapshot;
    session.room = room;
    return room;
  }
  await sync(host, 'ready');
  const round = await sync(guest, 'ready');
  expect(round.phase).toBe('countdown');
  let serverNow = round.serverTime;
  // Keep both seats present while waiting for a real future countdown on the hosted worker.
  for (let poll = 0; serverNow < round.pullAt! + 250 && poll < 12; poll += 1) {
    await new Promise(resolve => setTimeout(resolve, Math.min(500, round.pullAt! + 250 - serverNow)));
    const views = await Promise.all([sync(host), sync(guest)]);
    for (const view of views) expect(view.phase).toBe('countdown');
    serverNow = Math.max(...views.map(view => view.serverTime));
  }
  expect(serverNow).toBeGreaterThanOrEqual(round.pullAt! + 250);
  await Promise.all([
    sync(host, 'pull', { eventId: crypto.randomUUID(), reactionMs: 200 }),
    sync(guest, 'pull', { eventId: crypto.randomUUID(), reactionMs: 200 }),
  ]);
  const firstViews = await Promise.all([sync(host), sync(guest)]);
  const winner = firstViews[0].result?.winner;
  expect([0, 1]).toContain(winner);
  for (let poll = 0; poll < 3; poll += 1) {
    const views = poll === 0 ? firstViews : await Promise.all([sync(host), sync(guest)]);
    for (const [seat, view] of views.entries()) {
      expect(view.phase).toBe('result');
      expect(view.result?.reason).toBe('win');
      expect(view.result?.winner).toBe(winner);
      expect(view.result?.reactions).toEqual([200, 200]);
      expect(view.roundId).toBe(round.roundId);
      expect(view.snapAt).toBe(firstViews[seat].snapAt);
      expect(view.result).toEqual(firstViews[seat].result);
      if (seat === winner) {
        expect(view.result?.joke?.setup).toBeTruthy();
        expect(view.result?.joke?.punchline).toBeTruthy();
      } else expect(view.result?.joke).toBeNull();
    }
  }
});
