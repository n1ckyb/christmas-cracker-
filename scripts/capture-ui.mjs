import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
await mkdir('outputs', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
for (const [label, width, height] of [['desktop', 1440, 1000], ['phone', 390, 844]]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:3000');
  await page.screenshot({ path: `outputs/${label}.png`, fullPage: true });
  console.log(`${label}: ${await page.title()} — overflow ${await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)}`);
  await page.close();
}
await browser.close();
