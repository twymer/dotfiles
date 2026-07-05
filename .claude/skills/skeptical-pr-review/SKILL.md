---
name: skeptical-pr-review
description: Deep skeptical code review of a GitHub pull request — verifies PR-description claims against the diff (both directions, incl. test tampering), precedents, CI-gate intent, and dangling doc refs, on top of standard CLAUDE.md/bug/history checks. Use when asked for a "skeptical review", "deep review", or "thorough review" of a PR, or when the standard /code-review pass isn't catching enough on an agent-authored PR. Do not confuse with the official code-review plugin (lighter-weight, 5-agent) — this is the augmented version.
disable-model-invocation: false
---

Provide a skeptical code review for the given pull request. This is a heavier, more adversarial pass than the standard `code-review` plugin — built for agent-authored PRs, which tend to satisfy the shape of a rule while missing its intent. Assume nothing in the PR description is correct until you've checked it against the diff.

To do this, follow these steps precisely:

1. Use a Haiku agent to check if the pull request (a) is closed, (b) is a draft, (c) is an automated pull request (eg. dependabot), or (d) already has a code review from you from earlier. If so, do not proceed. Do NOT skip a PR because it looks simple or obviously fine — agent-authored PRs are built to look that way; "simple and obviously ok" is not a skip reason for this skill. Also have this agent capture, for use in step 9, the PR author's login (`gh pr view <n> --repo <owner/repo> --json author`) and the current authenticated user (`gh api user --jq .login`) — you need both to decide whether the PR is someone else's.
2. Use another Haiku agent to give you a list of file paths to (but not the contents of) any relevant CLAUDE.md files from the codebase: the root CLAUDE.md file (if one exists), as well as any CLAUDE.md files in the directories whose files the pull request modified, plus any `.claude/rules/*.md` (or similarly named doctrine dir) referenced from CLAUDE.md.
3. Use a Haiku agent to view the pull request, and ask the agent to return a summary of the change.
4. Then, launch 9 parallel agents to independently review the change. Use Sonnet by default; for PRs in `sureadhere/platform` or other v4-swarm work, use Opus instead (the no-Sonnet rule for that project applies to review fan-outs too). The agents should do the following, then return a list of issues and the reason each issue was flagged (eg. CLAUDE.md adherence, bug, historical git context, unverified claim, inverted precedent, gamed gate, dangling reference, undisclosed change):
   a. Agent #1: Audit the changes to make sure they comply with the CLAUDE.md. Note that CLAUDE.md is guidance for Claude as it writes code, so not all instructions will be applicable during code review.
   b. Agent #2: Read the file changes in the pull request, then do a shallow scan for obvious bugs. Avoid reading extra context beyond the changes, focusing just on the changes themselves. Focus on large bugs, and avoid small issues and nitpicks. Ignore likely false positives.
   c. Agent #3: Read the git blame and history of the code modified, to identify any bugs in light of that historical context. Also check commits merged to the base branch since this PR's branch point that touch the same files, and flag semantic conflicts (code that merges cleanly but breaks assumptions introduced by those newer commits — swarm PRs race each other).
   d. Agent #4: Read previous pull requests that touched these files, and check for any comments on those pull requests that may also apply to the current pull request.
   e. Agent #5: Read code comments in the modified files, and make sure the changes in the pull request comply with any guidance in the comments. Also verify any doc/notes references cited in those comments (or in the PR description) point at files that actually exist in the repo — flag dangling references.
   f. Agent #6 (claims verification): Verify every compliance claim in the PR description (and commit messages) against the actual diff. If the body says "uses X helper", "test exercises Y", or "N tests passing", confirm X/Y appear in the changed files and the claim is actually supported. Don't take a description of what the code does at face value — read the code. If the PR's own doctrine additions (e.g. new rule-doc prose) contradict existing code or other doctrine files, flag that too — a claim can be about behavior or about documentation.
   g. Agent #7 (precedent verification): When the PR cites a precedent or pattern (eg. "same shape as feature_flags", "follows the X convention"), open the cited file and confirm it actually matches. Flag inverted or misremembered precedents.
   h. Agent #8 (gate-workaround detection): For any CI gate or rule the PR appears to satisfy (schema/lint/type/doctrine gates, required test harnesses, etc.), check whether it's satisfied by genuinely meeting the rule's purpose, or by feeding the gate a workaround (sentinel values, bypassed helpers, an exemption that shouldn't apply). A gate that passes on a technicality is a finding, not a pass.
   i. Agent #9 (undisclosed-change audit): The reverse of Agent #6 — walk the diff hunk by hunk and flag any change the PR description doesn't account for. Pay special attention to test integrity: deleted or skipped tests, weakened/loosened assertions, raised tolerances, broadened mocks, and config or fixture changes smuggled in alongside the stated work. A test edited so the code passes is a finding unless the description explicitly justifies it.
5. Merge duplicate findings before scoring: agents overlap (eg. a gamed gate is often also an unverified claim), so combine findings that describe the same underlying issue into one, keeping the union of flagging reasons and the strongest evidence. Score each merged finding once.
6. For each merged issue, launch a parallel agent that takes the PR, issue description, and list of CLAUDE.md/doctrine files (from step 2), and returns a score to indicate the agent's level of confidence for whether the issue is real or false positive. Use Haiku for issues surfaced by agents #1-5; for issues surfaced by agents #6-9 (unverified claims, precedents, gamed gates, undisclosed changes), use the same model tier as the reviewing agents — judging those findings requires the same judgment that produced them. To do that, the agent should score each issue on a scale from 0-100, indicating its level of confidence. For issues that were flagged due to CLAUDE.md or doctrine instructions, the agent should double check that the doc actually calls out that issue specifically. For PRs in v4/platform parity work, the agent must assess the finding against v3 behavior before scoring high — stricter-than-v3 is also a parity break, and matching v3 warts-and-all is correct, not a bug. The scale is (give this rubric to the agent verbatim):
   a. 0: Not confident at all. This is a false positive that doesn't stand up to light scrutiny, or is a pre-existing issue.
   b. 25: Somewhat confident. This might be a real issue, but may also be a false positive. The agent wasn't able to verify that it's a real issue. If the issue is stylistic, it is one that was not explicitly called out in the relevant doc.
   c. 50: Moderately confident. The agent was able to verify this is a real issue, but it might be a nitpick or not happen very often in practice. Relative to the rest of the PR, it's not very important.
   d. 75: Highly confident. The agent double checked the issue, and verified that it is very likely it is a real issue that will be hit in practice. The existing approach in the PR is insufficient. The issue is very important and will directly impact the code's functionality, or it is an issue that is directly mentioned in the relevant doc.
   e. 100: Absolutely certain. The agent double checked the issue, and confirmed that it is definitely a real issue, that will happen frequently in practice. The evidence directly confirms this.
7. Bucket the surviving issues by score: drop anything below 50, report 50-74 as nits, and 75+ as blockers (this matches the rubric — 50 means "verified real but minor", 75 means "verified and important"). Note which agent/step surfaced each surviving issue.
8. Use a Haiku agent to repeat the eligibility check from #1, to make sure that the pull request is still eligible for code review.
9. Finally, deliver the result on the pull request via `gh`. Pick the delivery mechanism based on the outcome and authorship (compare the PR author's login with the current authenticated user, both captured in step 1):
   - **Clean review (no surviving issues) on someone else's PR:** submit a formal GitHub **approval**, not a plain comment — `gh pr review <n> --repo <owner/repo> --approve --body-file <file>`. An approval is the signal here; do not settle for a "No issues found" comment that leaves the PR's review status untouched.
   - **Clean review on your own PR** (GitHub forbids self-approval): post the same "No issues found" body as a plain comment (`gh pr comment <n> --repo <owner/repo> --body-file <file>`).
   - **Blockers found (75+) on someone else's PR:** submit a **request-changes** review — `gh pr review <n> --repo <owner/repo> --request-changes --body-file <file>`. Blockers are the signal to block the merge, so don't downgrade to a plain comment.
   - **Only nits found (50-74, no blockers) on someone else's PR:** submit a review with the **COMMENT** event — `gh pr review <n> --repo <owner/repo> --comment --body-file <file>` — non-blocking findings don't warrant request-changes.
   - **Issues found on your own PR** (GitHub forbids self approve/request-changes): post the findings as a plain comment (`gh pr comment <n> --repo <owner/repo> --body-file <file>`), regardless of severity.
   - Before submitting any formal review (approve or request-changes), show the draft body to the user and get a quick go-ahead — this is a standing preference; a plain COMMENT review or comment can go out without that gate.
   - Use `--body-file` with a written-out file rather than inlining the body, so the markdown (and the full-sha permalinks) survive shell quoting.

   When writing your comment/body, keep in mind to:
   a. Keep your output brief
   b. Avoid emojis (the `🤖 Generated with…` trailer is fine)
   c. Link and cite relevant code, files, and URLs
   d. End with an explicit merge / don't-merge call

Examples of false positives, for steps 4 and 6:

- Pre-existing issues
- Something that looks like a bug but is not actually a bug
- Pedantic nitpicks that a senior engineer wouldn't call out
- Issues that a linter, typechecker, or compiler would catch (eg. missing or incorrect imports, type errors, broken tests, formatting issues, pedantic style issues like newlines). No need to run these build steps yourself -- it is safe to assume that they will be run separately as part of CI.
- General code quality issues (eg. lack of test coverage, poor documentation), unless explicitly required in CLAUDE.md. Vague or theoretical security nitpicks also count as false positives — but a concrete, reachable security issue introduced by the diff (eg. PHI/PII exposure, missing authz on a new endpoint, injection) is a real finding; this is a patient-facing medical platform.
- Issues that are called out in CLAUDE.md, but explicitly silenced in the code (eg. due to a lint ignore comment)
- Changes in functionality that are likely intentional or are directly related to the broader change
- Real issues, but on lines that the user did not modify in their pull request
- A doctrine/precedent claim that's disputable but not clearly wrong — flag as a nit, not a blocker

Notes:

- Do not check build signal or attempt to build or typecheck the app. These will run separately, and are not relevant to your code review.
- Use `gh` to interact with Github (eg. to fetch a pull request, or to create inline comments), rather than web fetch
- Make a todo list first
- You must cite and link each bug (eg. if referring to a CLAUDE.md or doctrine file, you must link it)
- For your final comment, follow the following format precisely (assuming for this example that you found 3 issues):

---

### Skeptical review

Found 3 issues:

**Blockers:**

1. <brief description of bug> (CLAUDE.md says "<...>")

<link to file and line with full sha1 + line range for context, note that you MUST provide the full sha and not use bash here, eg. https://github.com/anthropics/claude-code/blob/1d54823877c4de72b2316a64032a54afc404e619/README.md#L13-L17>

**Nits (non-blocking):**

2. <brief description of bug> (some/other/CLAUDE.md says "<...>")

<link to file and line with full sha1 + line range for context>

3. <brief description of bug> (bug due to <file and code snippet>)

<link to file and line with full sha1 + line range for context>

**Merge call:** <one line — merge / don't merge / merge after fixing blockers>

🤖 Generated with [Claude Code](https://claude.ai/code)

<sub>- If this code review was useful, please react with 👍. Otherwise, react with 👎.</sub>

---

- Or, if you found no issues, use this body — submitted as an **approval** on someone else's PR (per step 9), or as a plain comment on your own:

---

### Skeptical review

No issues found. Checked for bugs, CLAUDE.md/doctrine compliance, PR-description claims against the diff, undisclosed changes and test integrity, cited precedents, CI-gate intent, semantic conflicts with the base branch, and dangling doc references.

**Merge call:** merge.

🤖 Generated with [Claude Code](https://claude.ai/code)

- When linking to code, follow the following format precisely, otherwise the Markdown preview won't render correctly: https://github.com/anthropics/claude-cli-internal/blob/c21d3c10bc8e898b7ac1a2d745bdc9bc4e423afe/package.json#L10-L15
  - Requires full git sha
  - You must provide the full sha. Commands like `https://github.com/owner/repo/blob/$(git rev-parse HEAD)/foo/bar` will not work, since your comment will be directly rendered in Markdown.
  - Repo name must match the repo you're code reviewing
  - # sign after the file name
  - Line range format is L[start]-L[end]
  - Provide at least 1 line of context before and after, centered on the line you are commenting about (eg. if you are commenting about lines 5-6, you should link to `L4-7`)
