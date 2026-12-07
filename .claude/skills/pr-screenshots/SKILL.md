---
name: pr-screenshots
description: Use when you need screenshots of a running app on a GitHub PR — capture real PNG files with Playwright, upload them through Claude in Chrome, and write them into the PR description yourself. Covers the SureAdhere/platform SPAs (TOTP login) and any Playwright-reachable URL. Also read when a prior attempt failed with save_to_disk producing no file, "unable to access message history to retrieve image", or screenshots that only exist in-context.
---

# PR Screenshots → droppable folder

## Overview

Capture screenshots as real `.png` files, then **upload them yourself** and write them into
the PR description. Tyler expects the media on the PR, not a Finder folder handed back to
him. Capture → upload via Claude in Chrome → `gh pr edit --body-file`. See "Upload to the PR".

**Drop folder:** `~/Desktop/pr-screenshots/` is the default (override with `outDir` in the
config). It's stable across sessions and the script only ever *adds* files — it never wipes,
so nothing the user put there is at risk. Never delete the folder or its contents. To keep
one PR's shots from mixing with another's, capture into a per-PR subfolder
(e.g. `outDir: ~/Desktop/pr-screenshots/SA3-4780/`) or use distinct filenames — don't clear.
That folder is the capture staging area; the upload step below puts the media on the PR.

## The one thing that actually produces files: Playwright

`page.screenshot({ path })` writes a real PNG to disk. That is the reliable capture path
here. The browser MCP screenshot tools do **not** produce files — they hand you an image
in-context with no bytes to save.

Run from `platform/tests/e2e` (or any checkout's `tests/e2e`) so `@playwright/test` + `otpauth` resolve:

```bash
cd /Users/tyler/code/dimagi/platform/tests/e2e
node <path-to-this-skill>/scripts/capture.mjs <config.json>
```

`scripts/capture.mjs` is config-driven (viewport, auth preset, baseUrl, ordered shots).
Write a small JSON config per PR — see the header comment in the script for the schema
and a worked example. It handles SureAdhere password+TOTP login and clips to a selector
or captures the viewport.

**Credentials are never hardcoded here.** The `sureadhere-practitioner` / `sureadhere-admin`
auth presets read seeded creds from `platform/tests/e2e/.e2e-state.json` (gitignored,
written when an e2e run seeds the stack) or from env vars. If that file is absent, boot
the seeded stack first, or supply `SA_EMAIL` / `SA_PASSWORD` / `SA_TOTP_SECRET`.

## Upload to the PR (do this — don't hand the folder back)

1. Name shots with numeric prefixes (`01-banner-before.png`, `02-banner-after.png`).
2. Copy them under the session's working dir (e.g. `~/code/dimagi/screenshots/<TICKET>/`);
   `file_upload` refuses `~/Desktop/...` paths.
3. In Claude in Chrome (logged into GitHub) open the PR. GitHub's React page creates the
   comment-box file input only on click, so first patch via `javascript_tool`: override
   `HTMLInputElement.prototype.click`, `.showPicker`, and `EventTarget.prototype.dispatchEvent`
   (for `click` on `input[type=file]`) to instead give the input an `aria-label`, unhide it,
   append it to `body` if detached, and stash it on `window`. Then programmatically click the
   "Paste, drop, or click to add files" button and `find` the labelled `file-input` ref.
4. `file_upload` ≤8 files / <10 MB per call; each batch needs a fresh button click (a reused
   input silently does nothing). Wait ~8 s, then read `textarea[aria-label="Markdown value"]`
   and regex `alt="…" src="https://github.com/user-attachments/assets/…"` (videos come back
   as a bare URL line).
5. Clear the textarea with the native value setter + `input` event. **Never post the comment.**
6. Write the URLs into the PR body (before/after `<img width="420">` table, bare video URL on
   its own line) with `gh pr edit N --body-file`, then verify the images load
   (`img.complete && naturalWidth > 0`) on the PR page.

## Dead ends — do not rediscover these

| Approach | Why it fails |
|---|---|
| `computer-use` screenshot `save_to_disk: true` | Silently non-functional — image returns in-context, nothing hits disk. |
| In-app **Browser pane** (`mcp__Claude_Browser__*`) | Separate browser, **not logged into GitHub or the app**; screenshots are imageIds, not files. |
| `upload_image` with an imageId | "Unable to access message history to retrieve image." |
| `file_upload` with a scratchpad/repo path | Rejected — allowlist only accepts the session's shared folders. |
| base64 → inject bytes via `javascript_tool` | Works, but ferrying a 150 KB PNG through model context ≈ 76 K tokens. Never. |
| `gh` CLI native attach | GitHub has no public upload API — use the Chrome comment-box upload above. |
| `gh-image` extension | Purpose-built, but needs the GitHub session cookie via a macOS Keychain prompt (full-account scope). Only for opt-in headless use with a manual `GH_SESSION_TOKEN`; Tyler declined the Keychain flow. |


## Common mistakes

- **Using the in-app Browser pane to "just screenshot the PR"** — wrong browser, no login, no file. Use Playwright.
- **Trusting `save_to_disk`** — it lies. Verify the PNG exists on disk (`ls -la`) before telling the user it's ready.
- **Capturing full-page when the change is one component** — clip to a selector so the shot is legible in a PR.
- **Non-deterministic filenames** — without numeric prefixes the drop order is a coin flip.
- **Deleting the drop folder to "start fresh"** — don't. It may hold the user's own files. Use a per-PR subfolder instead.

## Troubleshooting

- **`chromium.launch()` fails / browser not found** — the checkout needs Playwright browsers:
  `pnpm exec playwright install chromium` (run once, from the workspace).
- **`clipSelector` throws / empty shot** — the selector matched nothing (the script takes
  `.first()`). Confirm the element is rendered and visible; add a `waitForText` or `delayMs`,
  or widen the selector.
- **"No credentials" on a `sureadhere-*` preset** — no seeded `.e2e-state.json` and no env
  vars. Boot the seeded stack (which writes that file) or set `SA_EMAIL` / `SA_PASSWORD` / `SA_TOTP_SECRET`.
