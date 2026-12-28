# Rules

Maintainer Firewall findings have stable IDs. Use these IDs to discuss reports, inspect JSON output, tune configuration, and connect comments, annotations, and step summaries.

AI-assisted findings also include IDs. Model-provided IDs are normalized into stable `ai.*` policy IDs when possible, with fallback IDs such as `ai.finding.1`.

## Deterministic Rules

| ID | Applies to | Severity | Label | Trigger | Main tuning knobs |
| --- | --- | --- | --- | --- | --- |
| `issue.body.too_short` | Issues | warning | `needsInfo` | Visible issue body is shorter than `issue.minBodyCharacters`. | `issue.minBodyCharacters` |
| `issue.required_sections.missing` | Issues | warning | `needsInfo` | Required issue template headings are missing. | `issue.requiredSections` |
| `issue.reproduction.missing` | Issues | warning | `needsInfo` | Issue text does not include clear reproduction steps, examples, commands, or expected versus actual behavior. | `issue.requireReproduction` |
| `issue.environment.missing` | Issues | notice | `needsInfo` | Issue text does not mention version, runtime, OS, browser, or similar environment details. | `issue.requireEnvironment` |
| `issue.duplicate.possible` | Issues | notice | `possibleDuplicate` | A similar existing issue was found from duplicate candidate search. | `issue.duplicateSearchLimit`, `issue.duplicateMinSimilarityPercent` |
| `pr.draft` | Pull requests | notice | none | Pull request is still marked as draft. | Mark PR ready for review |
| `pr.body.too_short` | Pull requests | warning | `needsInfo` | Visible pull request body is shorter than `pullRequest.minBodyCharacters`. | `pullRequest.minBodyCharacters` |
| `pr.required_sections.missing` | Pull requests | warning | `needsInfo` | Required pull request template headings are missing. Headings, bold lines such as `**Test plan**`, and fields such as `Test plan:` count, with or without a trailing colon. | `pullRequest.requiredSections` |
| `pr.linked_issue.missing` | Pull requests | notice | `needsInfo` | Pull request prose contains no issue reference such as `#123`, `owner/repo#123`, or a GitHub issue URL, and GitHub reports no issue linked from the pull request sidebar. | `pullRequest.requireLinkedIssue` |
| `pr.scope.large` | Pull requests | warning | `largeScope` | Changed line count, excluding generated files, exceeds `pullRequest.largeChangeThreshold`. | `pullRequest.largeChangeThreshold`, `pullRequest.largeChangeIgnorePatterns` |
| `pr.tests.missing` | Pull requests | warning | `needsTests` | The complete file list shows code changes without non-deleted test files. | `pullRequest.requireTestsForCodeChanges`, `pullRequest.testPathPatterns` |
| `pr.sensitive_paths.changed` | Pull requests | notice | `securityReview` | Changed paths match configured sensitive path globs. For renames, both paths are checked. | `pullRequest.sensitivePaths` |
| `content.secret.possible` | Issues and PRs | error | `securityReview` | Title or body matches a configured secret-like pattern. AI analysis is skipped when this fires. | `security.secretPatterns` |
| `content.security_report.possible` | Issues and PRs | warning for issues, notice for PRs | `securityReview` | Text mentions security-sensitive language such as CVEs, exploits, credential leaks, or vulnerability terms. | `security.reportPatterns` |

HTML template comments are excluded from body length, evidence, heading, and issue-reference checks. Security-sensitive content checks still inspect the raw title and body. Headings and issue references inside fenced code are treated as examples. A reproduction or environment heading contributes to its evidence check when it has content below it.

GitHub issue forms write `_No response_` for empty optional fields. Those placeholders count as empty, so an unanswered "Steps to reproduce" field does not count as evidence. Unfilled Markdown template placeholders, such as a bare `1.` or `-` list item, count as empty too.

The reproduction and environment checks are skipped for issues that have nothing to reproduce:

- Issues with a label from `issue.evidenceExemptLabels` (by default `enhancement`, `feature`, `feature request`, `proposal`, `question`, `documentation`, or `docs`). Matching ignores case and punctuation, and a label only needs to contain the words, so `feature` also matches `feature-request`, `type: feature`, and `kind/feature`. Issue forms usually apply these labels when the issue is opened.
- Issues that read as feature requests: a title starting with `[Feature]`, `feat:`, `feat(scope):`, `proposal:`, `docs:`, or similar, or a section heading such as "Describe the feature", "Proposed solution", "Motivation", "Use case", or "Acceptance criteria".
- Issues opened by an author whose GitHub association is in `issue.trustedAuthorAssociations` (by default `OWNER`, `MEMBER`, and `COLLABORATOR`). These issues also skip the body length check. Set the list to `[]` to check maintainers' issues too.

Pull requests opened by an author in `pullRequest.trustedAuthorAssociations` (same default) skip the description length and linked-issue checks. The tests, size, sensitive path, and security checks still run.

Reproduction evidence needs a specific signal: a phrase such as "steps to reproduce", "minimal example", or "expected ... actual", a reproduction heading with content below it, or at least two numbered steps. Environment evidence needs a runtime, browser, operating system, or tool name, an environment heading with content, or a version number such as `v2.4` or `1.2.3`. Generic words such as "repo" or "example" do not count.

Test detection includes conventional test directories and filenames, such as JavaScript and TypeScript `*.test.*`, Go `*_test.go`, Python `test_*.py` or `*_test.py`, Rust and Elixir `*_test.*`, Ruby `*_spec.rb`, and JVM, .NET, or Swift `FooTest`, `FooTests`, `FooSpec`, or `FooIT` files, plus repository-specific `pullRequest.testPathPatterns`.

Duplicate search drops generic triage words such as "bug", "error", or "not working" from the search query and keeps up to six of the most specific title words. When GitHub's search rate limit is hit, the runtime warning says so, and existing `possible-duplicate` labels are kept until a later run completes the search.

Large-change detection leaves out generated files that match `pullRequest.largeChangeIgnorePatterns`, such as lockfiles, test snapshots, and minified assets, because they add size without review work. When GitHub truncates the file list, the check uses the pull request's total additions, deletions, and file count instead, generated files included, so it still catches very large pull requests. With those totals available, a stale `large-scope` label can be removed even when the file list is incomplete.

Report comments render finding text, AI suggestions, and CODEOWNERS routing hints without live mentions, images, hidden links, or raw HTML.

## Labels

Labels are configured separately from rule IDs. Defaults:

| Label key | Default label |
| --- | --- |
| `needsInfo` | `needs-info` |
| `needsTests` | `needs-tests` |
| `largeScope` | `large-scope` |
| `possibleDuplicate` | `possible-duplicate` |
| `securityReview` | `security-review` |
| `maintainerReview` | `maintainer-review` |

Change label names in `.maintainer-firewall.yml`:

```yaml
labels:
  needsInfo: needs-info
  needsTests: needs-tests
  securityReview: security-review
```

Label names are matched case-insensitively, so an existing `Needs-Info` label counts as `needs-info`. Labels already on the issue or pull request are not checked or written again.

A `needsInfo` finding at notice severity stays in the report but does not add the `needs-info` label. The label appears only when a warning or error finding asks for more information, which matches the `needs_info` outcome. Draft pull requests are reported but not labeled.

Disable label writes while keeping comments and summaries:

```yaml
labeling:
  enabled: false
```

## Severity Semantics

- `notice`: useful context or routing hint.
- `warning`: likely missing information or review friction.
- `error`: security-sensitive problem that should be handled before normal review.

Outcomes follow from the findings:

- Any error finding gives `blocked`.
- Security review, missing tests, missing information at warning level, and possible duplicates give their matching outcomes, in that order.
- Large scope, other warnings, draft pull requests, and notices that ask for a maintainer decision give `needs_maintainer_review`.
- Notice-only hints, such as a missing issue link or environment details, keep the subject `ready`. The report lists them as optional notes, and the review-readiness score still reflects them.

`fail-on-findings: true` fails the workflow when deterministic warning or error findings exist. The default is advisory.

AI findings are capped at `warning`, so they cannot produce the `blocked` outcome, and they never fail the workflow. AI reads untrusted issue and pull request text, so its findings inform maintainers without gating contributions.

## Rule Policy

Use `rules.disabled` to suppress exact finding IDs after deterministic and AI findings are produced. Suppressed findings are removed before comments, labels, annotations, JSON reports, summaries, and failure checks.

```yaml
rules:
  disabled:
    - issue.environment.missing
```

Use `rules.severityOverrides` to change exact finding ID severity without hiding the finding:

```yaml
rules:
  severityOverrides:
    notice:
      - pr.tests.missing
    warning:
      - pr.linked_issue.missing
    error:
      - content.security_report.possible
```

Policy rules are exact-match only. This avoids broad accidental suppression.

Precedence:

- `rules.disabled` wins over severity overrides.
- If the same ID appears in multiple severity override lists, the strongest severity wins: `error`, then `warning`, then `notice`.
- `content.secret.possible` is protected. It cannot be suppressed or downgraded, and AI analysis still skips when it fires.
- Conflicting policy settings emit workflow warnings.

## Ignore Rules

`ignore.authors`, `ignore.labels`, and `ignore.titlePatterns` skip a subject before any rule runs.

- Ignore rules never hide a possible secret. When a skipped subject's title or body matches `security.secretPatterns`, the action runs a secret-only review: it reports `content.secret.possible` and nothing else, does not claim other checks passed, and leaves other managed labels alone.
- `ignore.titlePatterns` is empty by default. Contributors can edit their own titles, so a title match skips triage but does not remove managed labels.
- Author and label skips can remove stale managed labels when `labeling.removeStale` is enabled. Adding an ignore label requires triage access.

## Report Surfaces

Finding IDs appear in:

- Report comments.
- Step summaries.
- Structured JSON reports.
- Optional GitHub Actions annotations.

Finding IDs do not change contributor quality scoring. They are identifiers for maintainers to tune and debug the action.

Structured JSON findings may include `references` when a deterministic finding is tied to a specific configured requirement. For example, missing required template sections reference `issue.requiredSections` or `pullRequest.requiredSections` without adding extra noise to contributor-facing comments.

## Tuning Patterns

Gentler issue intake:

```yaml
issue:
  minBodyCharacters: 80
  requireEnvironment: false
```

Suppress a noisy finding after calibration:

```yaml
rules:
  disabled:
    - issue.environment.missing
```

Downgrade a finding that should remain visible but not fail strict mode:

```yaml
rules:
  severityOverrides:
    notice:
      - pr.tests.missing
```

Strict pull request review:

```yaml
pullRequest:
  minBodyCharacters: 200
  requireLinkedIssue: true
  requireTestsForCodeChanges: true
  largeChangeThreshold: 400
  requiredSections:
    - Summary
    - Test plan
```

Disable security-sensitive language checks only if another process handles this:

```yaml
security:
  enabled: false
```

Prefer tuning `security.reportPatterns` and `security.secretPatterns` instead of disabling security checks completely.

Configured regular expressions are compiled through a shared cache. Invalid or potentially unsafe patterns are ignored and reported through configuration diagnostics, because these patterns run against untrusted issue and pull request text.
