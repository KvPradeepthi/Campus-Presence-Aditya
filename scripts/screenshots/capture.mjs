/* global window */
// Captures README screenshots from a LOCAL preview build using the fictional demo accounts.
//   npm run build && npx vite preview --port 4173   (in another terminal)
//   node scripts/screenshots/capture.mjs            (uses installed Microsoft Edge)
import { chromium } from '@playwright/test';
import { readCreds } from '../provision-demo/provision.mjs';

const BASE = process.env.SHOT_BASE ?? 'http://localhost:4173';
const OUT = 'docs/screenshots';
const creds = readCreds();
const browser = await chromium.launch({ channel: 'msedge' });

async function page(viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: 'Asia/Kolkata' });
  const p = await ctx.newPage();
  // No serverless runtime locally: forward Ask Campus calls to the live deployment (same user JWT, same RLS).
  await p.route('**/api/chat', async (route) => route.fulfill({ response: await route.fetch({ url: process.env.SHOT_API ?? 'https://aditya-campus-presence-v2.vercel.app/api/chat' }) }));
  await p.route('**/_vercel/image**', async (route) => { const u = new URL(route.request().url()); route.fulfill({ response: await route.fetch({ url: 'https://aditya-campus-presence-v2.vercel.app' + u.pathname + u.search }) }); });
  return p;
}
async function login(p, key, category) {
  await p.goto(`${BASE}/login`);
  await p.getByRole('radio', { name: new RegExp(category, 'i') }).click();
  await p.locator('#identifier').fill(creds[key].identifier);
  await p.locator('#password').fill(creds[key].password);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL('**/dashboard');
  await p.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
}
const settle = (p) => p.waitForLoadState('networkidle').then(() => p.waitForTimeout(1500));
const shot = async (p, name, full = false) => { await settle(p); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); console.log('✓', name); };

// Public
let p = await page();
await p.goto(BASE); await shot(p, '01-landing');
await p.goto(`${BASE}/login`); await shot(p, '02-login');

// Student
p = await page();
await login(p, 'student', 'student');
await shot(p, '03-student-dashboard');
await p.goto(`${BASE}/directory`); await shot(p, '04-directory');
await p.goto(`${BASE}/ask-campus`); await settle(p);
await p.getByRole('textbox').last().fill('Is Dr. Ananya Rao available?'); await p.keyboard.press('Enter');
await p.waitForTimeout(6000); await p.evaluate(() => window.scrollTo(0, 0)); await shot(p, '05-ask-campus');

// Official
p = await page();
await login(p, 'official', 'official');
await shot(p, '06-official-dashboard');
await p.goto(`${BASE}/calendar`); await shot(p, '11-calendar');
await p.getByRole('button', { name: 'Open account menu' }).click(); await p.waitForTimeout(400);
await p.getByText(/^(Available|Unavailable|In a meeting|At lunch|On leave|Unconfirmed)$/).first().hover(); await p.waitForTimeout(600);
await p.screenshot({ path: `${OUT}/12-presence-menu.png` }); console.log('✓', '12-presence-menu');

// Placement
p = await page();
await login(p, 'placement', 'official');
await p.goto(`${BASE}/programs`); await shot(p, '07-programs');
await p.getByText('IBM Placement Preparation').first().click(); await p.waitForURL(/programs\/[0-9a-f-]+$/);
const progUrl = p.url();
await p.goto(`${progUrl}/analytics`); await shot(p, '08-analytics');
await p.goto(`${progUrl}/sessions`); await settle(p);
await p.locator('a[href*="/sessions/"]').first().click(); await shot(p, '09-attendance');

// Mobile
p = await page({ width: 390, height: 844 });
await login(p, 'student', 'student');
await shot(p, '10-mobile-dashboard');

await browser.close();
