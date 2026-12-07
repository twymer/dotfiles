// capture.mjs — capture app screenshots as real PNG files into a drop folder.
//
// The browser MCP screenshot tools do not produce files; Playwright's
// page.screenshot({ path }) does. This is the reliable capture path.
//
// Run from a workspace where `playwright` + `otpauth` resolve, e.g.:
//   cd platform/tests/e2e && node <skill>/scripts/capture.mjs config.json
//
// Config schema (JSON):
// {
//   "outDir":   "~/Desktop/pr-screenshots",   // created + used as-is (NOT wiped)
//   "baseUrl":  "http://localhost:5173",
//   "viewport": { "width": 1280, "height": 900 },   // optional
//   "auth":     "sureadhere-practitioner" | "sureadhere-admin" | null,
//   "localStorage": { "auth_token": "eyJ…" },  // seeded before first paint (optional)
//                                              // use for apps that authenticate from a
//                                              // token in storage (e.g. the v3 Angular app
//                                              // against sam-local-dev's fake-idp) instead
//                                              // of the password+TOTP `auth` presets
//   "shots": [
//     { "name": "01-banner-before",
//       "goto": "/",                          // path appended to baseUrl (optional)
//       "waitForText": "Scheduled maintenance",// wait until visible (optional)
//       "clipSelector": "[role=status]",       // screenshot just this element (optional)
//       "fullPage": false,                     // full page vs viewport (optional)
//       "delayMs": 500,                        // settle time before shot (optional)
//       "download": "05-sample-report.pdf" }   // save the file the clicks trigger
//                                              // instead of taking a screenshot —
//                                              // for PR-ready sample PDFs/exports
//   ]
// }
//
// Auth presets read seeded creds from platform/tests/e2e/.e2e-state.json
// (gitignored; written when an e2e run seeds the stack), else from env:
//   SA_EMAIL, SA_PASSWORD, SA_TOTP_SECRET.
// Credentials are never hardcoded in this file.

import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';

// Resolve playwright/otpauth from the CWD's node_modules (e.g. platform/tests/e2e),
// not from this script's dotfiles home which has none. Run from a workspace where
// both packages are installed.
const requireFromCwd = createRequire(resolve(process.cwd(), 'package.json'));
const resolvePkg = (names) => {
  for (const n of names) { try { return requireFromCwd.resolve(n); } catch { /* try next */ } }
  throw new Error(`none of [${names}] resolve from ${process.cwd()} — run from a workspace that has playwright installed (e.g. platform/tests/e2e)`);
};
// pnpm workspaces expose chromium via @playwright/test; standalone installs via playwright.
// These are CJS; dynamic import puts named exports on the namespace or under .default.
const pw = await import(resolvePkg(['@playwright/test', 'playwright', 'playwright-core']));
const chromium = pw.chromium ?? pw.default?.chromium;
const otp = await import(resolvePkg(['otpauth']));
const TOTP = otp.TOTP ?? otp.default?.TOTP;
if (!chromium || !TOTP) throw new Error('failed to load chromium/TOTP from resolved packages');

const cfgPath = process.argv[2];
if (!cfgPath) { console.error('usage: node capture.mjs <config.json>'); process.exit(2); }
const cfg = JSON.parse(readFileSync(cfgPath, 'utf-8'));

const outDir = (cfg.outDir || '~/Desktop/pr-screenshots').replace(/^~/, homedir());
mkdirSync(outDir, { recursive: true });

function creds(role) {
  // role: 'provider' (practitioner) | 'admin'
  const stateFile = resolve('.e2e-state.json'); // when run from platform/tests/e2e
  if (existsSync(stateFile)) {
    const s = JSON.parse(readFileSync(stateFile, 'utf-8'));
    const id = role === 'admin' ? s.admin : s.provider;
    if (id?.email && id?.password && id?.totpSecret) {
      return { email: id.email, password: id.password, secret: id.totpSecret };
    }
  }
  if (process.env.SA_EMAIL && process.env.SA_PASSWORD && process.env.SA_TOTP_SECRET) {
    return { email: process.env.SA_EMAIL, password: process.env.SA_PASSWORD, secret: process.env.SA_TOTP_SECRET };
  }
  throw new Error(
    'No credentials: run from platform/tests/e2e with a seeded .e2e-state.json, ' +
    'or set SA_EMAIL / SA_PASSWORD / SA_TOTP_SECRET.',
  );
}

async function login(page, preset) {
  const role = preset === 'sureadhere-admin' ? 'admin' : 'provider';
  const c = creds(role);
  await page.getByLabel('Email').fill(c.email);
  await page.getByLabel('Password').fill(c.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const code = page.getByLabel(/authenticator code/i);
  await code.waitFor({ timeout: 10000 });
  await code.fill(new TOTP({ secret: c.secret, digits: 6, period: 30 }).generate());
  await page.getByRole('button', { name: 'Verify' }).click();
  // Let the session land before any goto — navigating away mid-verify cancels
  // the sign-in and every later page bounces back to /login.
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10000 });
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: cfg.viewport || { width: 1280, height: 900 } });

// Seed storage before any app code runs, so token-authenticated apps come up
// already signed in rather than bouncing through a login redirect.
if (cfg.localStorage) {
  await page.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) window.localStorage.setItem(k, v);
  }, cfg.localStorage);
}

await page.goto(cfg.baseUrl);
if (cfg.auth) await login(page, cfg.auth);

const written = [];
for (const shot of cfg.shots) {
  if (shot.goto) await page.goto(new URL(shot.goto, cfg.baseUrl).href);
  // Optional interactions before the shot: [{ "role": "button", "name": "…" }]
  const doClicks = async () => {
    for (const step of shot.clicks ?? []) {
      await page.getByRole(step.role ?? 'button', { name: step.name }).first().click();
    }
  };

  // A download shot saves the produced file rather than capturing pixels.
  if (shot.download) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      doClicks(),
    ]);
    const path = resolve(outDir, shot.download);
    await download.saveAs(path);
    written.push(path);
    console.log('wrote', path);
    continue;
  }

  await doClicks();
  if (shot.waitForText) await page.getByText(shot.waitForText).first().waitFor({ timeout: 15000 });
  if (shot.delayMs) await page.waitForTimeout(shot.delayMs);
  const path = resolve(outDir, `${shot.name}.png`);
  if (shot.clipSelector) {
    await page.locator(shot.clipSelector).first().screenshot({ path });
  } else {
    await page.screenshot({ path, fullPage: !!shot.fullPage });
  }
  written.push(path);
  console.log('wrote', path);
}

await browser.close();
console.log(`\n${written.length} screenshot(s) in ${outDir}`);
