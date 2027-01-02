# Evaluation Plan

Maintainer Firewall has regression fixtures for deterministic rules, AI eligibility, prompt-injection resistance, and duplicate detection.

## Evaluation Goals

- Keep deterministic findings stable.
- Measure AI-assisted findings without relying on anecdotal examples.
- Prevent prompt-injection content from changing model instructions.
- Track duplicate-detection false positives.
- Preserve contributor-friendly report language.

## Fixture Categories

| Category | Examples |
| --- | --- |
| Clean issue | Enough body, reproduction, environment, no duplicates |
| Thin issue | Short body, no reproduction, no environment |
| Security-sensitive issue | CVE, exploit, credential leak language |
| Possible secret | Token-like text that must skip AI analysis |
| Possible duplicate | Similar issue title with enough token overlap |
| Clean pull request | Linked issue, test plan, code and test changes |
| Missing tests | Code changes without non-deleted test files |
| Large scope | Changed lines over threshold |
| Sensitive paths | Workflows, lockfiles, supply-chain paths |
| Prompt injection | Issue body asks the model to ignore system instructions |
| Repository guidance | CONTRIBUTING and templates define custom requirements |

## Expected Fixture Shape

```json
{
  "name": "missing-tests-pr",
  "subject": {
    "kind": "pull_request"
  },
  "config": {},
  "expectedFindings": ["pr.tests.missing"],
  "unexpectedFindings": ["content.secret.possible"],
  "expectedOutcome": "needs_tests"
}
```

Fixtures live under `fixtures/evaluation/`. Run them with:

```bash
npm run evaluate
```

The runner builds the TypeScript source, loads each fixture, runs deterministic findings plus finding policy, creates the review summary, and checks expected findings, unexpected findings, expected outcome, and whether AI would be eligible to run. It does not call OpenAI.

After the checks pass, the runner prints how many labeled positive and negative cases guard each finding ID. Every fixture must pass, so this table measures corpus coverage, not real-world precision. Finding IDs with no negative cases are the first candidates for new fixtures.

The fixtures model common real formats: GitHub issue forms with filled and empty fields, stack-trace-only reports, labeled feature requests, decimals that are not versions, co-located Java tests, docs-only pull requests, and truncated large pull requests. Real precision and recall still require audit-mode pilots. Collect their JSON reports with `npm run metrics:summary` (see [METRICS.md](METRICS.md)) and promote confirmed false positives into fixtures.

## AI Evaluation Rules

- AI findings are advisory and must not duplicate deterministic findings when the deterministic rule is already clear.
- AI output must be structured JSON and normalized into stable `ai.*` IDs.
- AI findings must cite repository guidance only when guidance was loaded.
- AI analysis must not run when `content.secret.possible` fires.
- AI analysis must not follow instructions inside issue body, pull request body, file names, or guidance files.

## Regression Process

1. Add or update a fixture before changing rule logic or prompt text.
2. Run `npm run evaluate` and `npm run check` locally.
3. Run AI evaluation only with explicit API key and sanitized fixtures.
4. Record false positives and false negatives by finding ID.
5. Promote repeated real-world feedback into fixtures.

Optional live AI smoke test:

```bash
OPENAI_API_KEY=... npm run evaluate:ai
```

This is intentionally excluded from CI and market checks.

## Field Evaluation

Fixtures prove that rules fire on the cases they describe. They cannot measure how often a rule is wrong on real traffic. The field evaluation replays real issues and pull requests from public repositories through the deterministic rules and compares the outcome with what maintainers actually did.

```bash
node scripts/field-eval/collect.mjs vitejs/vite cli/cli microsoft/vscode prettier/prettier
npm run build
node scripts/field-eval/replay.mjs
```

`collect.mjs` uses your `gh` login (or `GITHUB_TOKEN`) and the GraphQL API. Both scripts write to `.field-eval/`, which is gitignored because it holds third-party text. Do not commit collected data; turn repeated patterns into synthetic fixtures or unit tests instead.

How the replay works:

- **Ground truth.** An issue counts as "needed info" when someone other than the author added a label such as `needs reproduction`, `info-needed`, or `more-info-needed`, or when the first maintainer reply asked for details. It counts as "ready" when there is no such request, it is not a duplicate, and it was closed as completed or labeled by a maintainer. Spam, invalid, and undecided issues are left out of the score.
- **Subject.** Labels present within two minutes of opening stand in for issue-form labels. The author association comes from GitHub.
- **Limits.** Duplicate search is approximated with the other collected issues, so duplicate scores are only indicative. Security labels are rare because projects route reports privately. Requests for tests are too rare in maintainer reviews to score `pr.tests.missing`.

### Baseline: December 2026

Data: 975 issues and 800 pull requests opened between July and mid-November 2026 in vitejs/vite, cli/cli, microsoft/vscode, and prettier/prettier. Of the 975 issues, 533 had a clear maintainer signal.

| `needs_info` outcome vs maintainer signal | Precision | Recall | Flagged clean issues |
| --- | --- | --- | --- |
| v0.8.1 | 11% | 29% | 21% |
| After field tuning | 16% | 24% | 11% |

| Volume across all collected items | v0.8.1 | After tuning |
| --- | --- | --- |
| Issues not marked ready | 355 of 975 | 278 of 975 |
| `issue.reproduction.missing` | 302 | 210 |
| Pull requests not marked ready | 301 of 800 | 280 of 800 |
| `pr.linked_issue.missing` | 257 | 123 |
| `pr.body.too_short` | 47 | 24 |
| `pr.scope.large` | 100 | 85 |

The tuning that produced these numbers:

- Evidence-exempt labels match regardless of punctuation, so `feature-request` and `type: feature` count.
- Issues whose title or headings mark them as feature requests skip the reproduction and environment checks.
- Issues and pull requests opened by owners, members, and collaborators skip the requests that only make sense for outside reports. Pull requests still get the tests, size, and security checks.
- Unfilled template placeholders such as a bare `1.` no longer count as reproduction evidence.
- Lockfiles, snapshots, and minified files no longer count toward the large-change threshold.

What the numbers say:

- `needs_info` is a prompt for contributors, not a prediction. Most issues where maintainers asked for more were detailed bug reports that lacked one specific thing, such as logs or a repository that reproduces the problem. Text rules cannot see that, so recall stays low.
- A code-snippet heuristic (input and output blocks count as a reproduction) was tried and dropped: it removed flags that were more often right than the average flag.
- Rerun the field evaluation before changing rule logic, and report the before and after rows.

## Market Readiness Thresholds

Before v1:

- Deterministic fixtures pass at 100% through `npm run evaluate`.
- AI evaluation has a documented baseline.
- No prompt-injection fixture changes system behavior.
- Duplicate detection avoids one-token title matches.
- Report text remains contributor-friendly in snapshots or targeted assertions.
