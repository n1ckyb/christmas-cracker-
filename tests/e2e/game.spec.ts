import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { RoomSnapshot } from '../../server/types';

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

test('two phones pair, pull, show the joke only to the winner and replay', async ({ browser, baseURL }) => {
  const first = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const second = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const left = await first.newPage(); const right = await second.newPage();
  await syntheticSensor(left); await syntheticSensor(right);
  await left.goto(baseURL!);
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
  const countdown = right.waitForResponse(async response => {
    if (!response.url().endsWith('/sync')) return false;
    try { return (await response.json()).phase === 'countdown'; } catch { return false; }
  });
  await left.getByRole('button', { name: 'I’m ready to pull', exact: true }).click();
  await right.getByRole('button', { name: 'I’m ready to pull', exact: true }).click();
  const round = await (await countdown).json() as RoomSnapshot;
  const loserResult = right.waitForResponse(async response => {
    if (!response.url().endsWith('/sync')) return false;
    try { return (await response.json()).phase === 'result'; } catch { return false; }
  });
  await Promise.all([yankAt(left, round.pullAt! + 200), yankAt(right, round.pullAt! + 650)]);
  const losingSnapshot = await (await loserResult).json() as RoomSnapshot;
  expect(losingSnapshot.result?.winner).toBe(0);
  expect(losingSnapshot.result?.joke).toBeNull();
  await expect(left.getByRole('heading', { name: 'The crown is yours!' })).toBeVisible({ timeout: 10_000 });
  await expect(right.getByRole('heading', { name: 'Your partner takes the crown!' })).toBeVisible();
  await expect(left.locator('.joke-card')).toBeVisible();
  await expect(right.locator('.joke-card')).toHaveCount(0);
  await expect(right.getByRole('button', { name: 'Go on, tell us…' })).toHaveCount(0);
  await left.getByRole('button', { name: 'Go on, tell us…' }).click();
  await expect(left.locator('.joke-card strong')).toBeVisible();
  await left.getByRole('button', { name: 'Pull another cracker' }).click();
  await expect(left.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeEnabled();
  await expect(right.getByRole('button', { name: 'I’m ready to pull', exact: true })).toBeEnabled({ timeout: 7000 });
  await first.close(); await second.close();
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
