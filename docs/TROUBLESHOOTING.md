# Troubleshooting

Use the Actions step summary first. It shows the active setup state and the review report.

## The Action Did Not Run

Check:

- The workflow file is under `.github/workflows/`.
- The event includes the activity type that happened, for example `opened`, `edited`, `synchronize`, or `ready_for_review`.
- For pull requests from forks, use `pull_request_target` only when you need write access for comments or labels.
- The job has `contents: read`.

## The Workflow Shows `startup_failure`

A `startup_failure` with no jobs means GitHub rejected the workflow before it ran, so Maintainer Firewall never started. The most common cause is an organization or repository policy that requires actions to be pinned to a full commit SHA. Branch refs such as `@main` and tag refs such as `@v0.8.1` are then refused.

Pin every `uses:` reference in the workflow to a commit SHA, keeping the version as a comment:

```yaml
- uses: Hephaestus-DevKit/maintainer-firewall@<full-commit-sha> # v0.8.1
```

If the workflow is already pinned, open the run page. GitHub shows the policy or syntax error there.

## The Action Ran But Did Not Comment

Common causes:

- `dry-run: true` suppresses labels, comments, and stale-label removals.
- `comment.enabled: false` disables comments.
- `comment.postWhen: warnings`, the default, posts only when warning or error findings exist. Notice-only results, such as a missing linked issue, appear in the step summary but not as a comment. An existing report is still refreshed.
- `comment.postWhen: findings` posts whenever any finding exists, including notices.
- `comment.postWhen: never` disables comments.
- The job lacks `issues: write` or `pull-requests: write`.
- For skipped subjects, the action updates an existing managed report by default but does not create a new skipped comment unless `comment.postWhen: always`.

## Labels Were Not Applied

Common causes:

- `dry-run: true` suppresses label writes.
- `labeling.enabled: false` disables label writes.
- The job lacks `issues: write` or `pull-requests: write`.
- `labeling.createMissing: false` prevents creating labels that do not already exist.
- No finding mapped to a label.

## Stale Labels Were Not Removed

Check:

- `labeling.enabled: true`
- `labeling.removeStale: true`
- The existing label is one of the managed labels configured under `labels`.
- The job has write permissions.
- `dry-run` is not enabled.

## The Workflow Failed

Maintainer Firewall is advisory by default. If it failed because of findings, `fail-on-findings: true` is enabled.

Use strict mode only after calibration:

```yaml
with:
  fail-on-findings: true
```

Warnings and errors fail the workflow in strict mode. Notices do not.

## AI Analysis Did Not Run

Check:

- `.maintainer-firewall.yml` has `ai.enabled: true`.
- The action input includes `openai-api-key`.
- The secret exists in repository or organization settings.
- No `content.secret.possible` finding fired. The action skips AI analysis when a possible credential is detected.

Deterministic rules still run without AI.

## Config Warnings

The action normalizes invalid or below-minimum config values to safe defaults and emits workflow warnings.
The same configuration diagnostics are also visible in the Actions step summary, the `config-warnings-count` and `config-warnings` outputs, and structured JSON reports when `report-json-path` is configured.
Set `effective-config-json-path` during rollout to inspect a redacted snapshot of active checks, thresholds, labels, rule policy, AI state, and diagnostics.

Common examples:

- Unknown top-level key.
- Invalid `comment.postWhen`.
- Numeric setting below the minimum.
- Array field provided as a non-array value.
- Invalid or potentially unsafe regular expression patterns.

Use the schema line for editor guidance:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/Hephaestus-DevKit/maintainer-firewall/main/schema/maintainer-firewall.schema.json
version: 1
```

## Runtime Warnings

Runtime warnings cover best-effort operations that can fail without stopping deterministic triage, such as AI analysis fallback, repository guidance loading, CODEOWNERS loading, label writes, comment writes, JSON report writes, and step-summary writes.

Check the setup table first:

- `Runtime warnings` should be `None` on a clean run.
- `runtime-warnings-count` is useful for downstream workflow checks.
- `runtime-warnings` contains the redacted warning messages as JSON.

If labels or comments did not change but the report exists, runtime warnings usually point to a permission issue, missing label permission, unavailable GitHub API endpoint, or a write path problem.

## Coverage Checks

For local coverage inspection, run:

```bash
npm run coverage
```

Coverage output is not part of the default CI gate, but it is useful before changing orchestration, report rendering, GitHub API behavior, or rule matching.

## Finding Seems Wrong

Use the finding ID shown in the report table and check [Rules](RULES.md).

Typical adjustments:

- Raise or lower `issue.minBodyCharacters`.
- Disable `issue.requireEnvironment` for projects where environment rarely matters.
- Tune `pullRequest.testPathPatterns` when tests live in custom directories.
- Remember that deleted test files do not count as a passing test signal for code changes.
- Raise `pullRequest.largeChangeThreshold` for repositories with large generated changes.
- Add or remove `pullRequest.sensitivePaths`.
- Suppress a calibrated false positive with `rules.disabled`.
- Downgrade a useful-but-nonblocking finding with `rules.severityOverrides.notice`.
- Keep `labeling.enabled: false` during calibration.

Example:

```yaml
rules:
  disabled:
    - issue.environment.missing
  severityOverrides:
    notice:
      - pr.tests.missing
```

Suppression and severity overrides use exact finding IDs. If an ID is both disabled and overridden, disabled wins and the action emits a warning.
The `content.secret.possible` finding is protected: it cannot be suppressed or downgraded, and AI analysis still skips when it fires.

## Duplicate Reports

Maintainer Firewall marks its own comments with `<!-- maintainer-firewall:report -->` and updates existing managed comments by default.

If duplicate comments appear:

- Confirm `comment.updateExisting: true`.
- Confirm old comments still include the marker.
- Confirm the workflow is not running multiple jobs with different configs for the same issue or pull request.
- Keep the concurrency group from the examples.

## Fork Pull Request Safety

For fork PR comments, `pull_request_target` is useful but must be handled carefully.

Safe pattern:

- No checkout of untrusted pull request code.
- No contributor-controlled scripts.
- Minimal write permissions.
- Maintainer Firewall job separated from build/test jobs that run PR code.

Unsafe pattern:

- `pull_request_target`
- write permissions
- checkout of the fork head
- running scripts from the pull request

## Release Or Dist Verification Failed

This repository commits the bundled action under `dist/`.

After runtime source changes:

```bash
npm run bundle
npm run ci
```

`verify:dist` lists missing, changed, or unexpected files in `dist/`. Run `npm run bundle`, remove any obsolete files named in the output, then rerun the check and include the resulting bundle changes in your commit.

Dependabot pull requests that update runtime dependencies fail this check until `dist/` is rebuilt, because Dependabot changes only `package.json` and the lockfile. In this repository the `Dependabot Rebundle` workflow pushes the rebuilt `dist/` automatically. By hand: check out the PR branch, run `npm ci && npm run bundle`, then commit and push the `dist/` changes.

The Release workflow expects the `v`-prefixed version from `package.json` as its tag. Check that the tagged commit contains the intended version before publishing.
