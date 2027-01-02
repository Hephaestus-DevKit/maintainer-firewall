# Changelog

All notable changes to Maintainer Firewall will be documented in this file.

## 0.9.0 - Field-tuned triage

### Triage accuracy

Tuned against 975 real issues and 800 pull requests from four public repositories. On issues with a clear maintainer signal, the share of clean issues marked `needs_info` fell from 21% to 11%, and precision rose from 11% to 16%. See [docs/EVALUATION.md](docs/EVALUATION.md#field-evaluation).

- Match `issue.evidenceExemptLabels` regardless of case and punctuation, and when the label contains the words, so `feature-request`, `type: feature`, and `kind/enhancement` are exempt. Add `proposal` and `docs` to the defaults.
- Skip the reproduction and environment checks for issues whose title or headings mark them as feature requests, such as `[Feature]`, `feat:`, "Describe the feature", or "Proposed solution".
- Add `issue.trustedAuthorAssociations` and `pullRequest.trustedAuthorAssociations` (default `OWNER`, `MEMBER`, `COLLABORATOR`). Issues from these authors skip the body length, reproduction, and environment checks. Their pull requests skip the description length and linked-issue checks, and still get the tests, size, and security checks.
- Count unfilled template placeholders such as a bare `1.` or `-` as empty, so blank "Steps to Reproduce" lists no longer count as evidence.
- Add `pullRequest.largeChangeIgnorePatterns`. Lockfiles, test snapshots, and minified files no longer count toward `largeChangeThreshold` when the full file list is available.

### Maintenance

- Add `scripts/field-eval/`, which collects public issues and pull requests and replays them through the rules to measure precision and recall against maintainer actions.
- Add the `Dependabot Rebundle` workflow. It rebuilds `dist/` for Dependabot npm updates and pushes the result to the PR branch, so runtime dependency PRs no longer fail `verify:dist`. The build runs without secrets, and the push job never runs dependency code.

## 0.8.1 - Pinned self-check and dependency refresh

### Fixes

- Fix the repository's own Maintainer Firewall workflow, which failed with `startup_failure` on every pull request. It referenced the action by branch (`@main`) while every other workflow uses full commit SHAs, and SHA pinning is enforced. The self-check now pins the latest release commit, and Dependabot keeps it current.

### Dependencies

- Update the bundled runtime: `yaml` 2.9.1 and `minimatch` 11.0.13.
- Update the pinned GitHub Actions used by CI, CodeQL, Scorecard, and release workflows, including `ossf/scorecard-action` v2.6.0.
- Group npm runtime dependency updates in Dependabot, so each week needs at most one rebundle of `dist/`.

### Documentation

- Explain `startup_failure` caused by SHA-pinning policies and show how to pin Maintainer Firewall to a release commit SHA.
- Explain why Dependabot runtime updates fail `verify:dist` and how to rebundle them. The `verify:dist` error now includes the same hint.

## 0.8.0 - Safer defaults and quieter triage

### Breaking changes

- Run the action on the `node24` runtime. Node.js 20 reached end of life, and CI and releases now use Node.js 24. Development requires Node.js 22.12+ or 24+.
- Remove the default `[skip firewall]` title pattern. Contributors control titles, so a title skip no longer removes managed labels such as `security-review`.
- `fail-on-findings` now counts only deterministic findings. AI findings are capped at `warning` and never fail the workflow or produce the `blocked` outcome.
- `report-json-path` and `effective-config-json-path` must resolve inside the workspace. Other paths are refused with a runtime warning.
- Notice-only results now give the `ready` outcome instead of `needs_maintainer_review`. Draft pull requests, security notices, and notices that ask for a maintainer decision still route to a maintainer.
- `comment.postWhen` defaults to the new `warnings` mode, which comments only for warning or error findings. Notice-only results stay in the step summary and JSON report, and an earlier report is refreshed so it does not go stale. Set `postWhen: findings` to restore the previous behavior.

### Security

- Ignore rules no longer hide a possible secret. A skipped subject with a secret-like value gets a secret-only review that reports `content.secret.possible`, without running the other checks or touching other labels.
- Render CODEOWNERS routing hints as inline code so report comments no longer notify the listed users or teams.
- Neutralize mentions, images, hidden links, and raw HTML in finding text and AI suggestions before posting comments.
- Update `minimatch` to resolve GHSA-3924-r96c-gp9w in the bundled runtime.

### Triage accuracy

- Add the `needs-info` label only for warning or error findings, matching the `needs_info` outcome. Notice-level hints such as a missing linked issue stay in the report.
- Stop labeling draft pull requests as `maintainer-review`.
- Require specific reproduction and environment signals. Generic words such as "repo" or "example" no longer count, while numbered steps and version numbers do.
- Use pull request totals from GitHub for large-change detection when the file list is truncated.
- Recognize Rust, Elixir, Ruby, JVM, .NET, and Swift test file conventions.
- Add `issue.duplicateMinSimilarityPercent` (default `35`) to tune duplicate matching.
- Skip reproduction and environment checks for issues labeled with `issue.evidenceExemptLabels` (default: `enhancement`, `feature`, `feature request`, `question`, `documentation`).
- Treat GitHub issue form `_No response_` placeholders as empty fields.
- Drop generic triage words from duplicate search queries, and explain search rate-limit failures.
- Remove a stale `large-scope` label when pull request totals are known, even if the file list is truncated.
- Report an actionable warning when the configured `ai.model` is unavailable.
- Count issues linked from the pull request sidebar, through GitHub's closing issue references, as a linked issue.
- Accept common template variants for required sections, such as `## Test plan:`, `**Test plan**`, and `**Test plan:** ...`.
- Match managed labels case-insensitively, and skip label existence checks and writes for labels that are already present.
- Add 11 evaluation fixtures based on common real-world formats, and print labeled case coverage per finding ID.

### Maintenance

- Move action orchestration into `src/main.ts` and cover it with end-to-end tests for skip handling, dry-run, write failures, `fail-on-findings`, AI output, and report paths.
- Upgrade vitest and coverage to 5.x, `@vercel/ncc` to 0.45, and fast-check to 4.11. Pin `@types/node` to 24.x to match the `node24` runtime.
- Stay on TypeScript 6. TypeScript 7 has no JavaScript compiler API, which `@vercel/ncc` needs to bundle `dist/`. Dependabot ignores TypeScript and `@types/node` major updates for now.

## 0.7.2 - Triage accuracy and release verification

- Ignore hidden template comments when evaluating evidence. Recognize cross-repository issue references and co-located tests, and check both paths of a renamed file.
- When GitHub returns partial results, retain dependent labels and report only the checks supported by the available evidence.
- Update managed comments only after verifying their author. Skip writes when the text is identical.
- Redact optional AI context, flag incomplete file lists, and retain valid JSON when the prompt is shortened.
- Verify the committed Action bundle byte for byte. Publish the release archive alongside its attestation bundle.
- Consolidate workflow examples by rollout mode and restore code-owner routing to the repository maintainer.

## 0.7.1 - Release Provenance and Example Hardening

- Publishes tagged release assets with GitHub artifact attestations.
- Updates the metrics workflow example to the current artifact upload action.
- Extends market-readiness checks to guard release attestation and example drift.

## 0.7.0 - Market Readiness Hardening

- Adds V1 contract, market-readiness, adoption, pilot, metrics, evaluation, and AI data-boundary documentation.
- Adds deterministic evaluation fixtures, optional live AI evaluation, metrics aggregation, and a stronger `market:check` gate that includes bundled `dist/` verification.
- Adds effective-config JSON reporting so rollout teams can inspect redacted active settings without reading source code.
- Adds library, monorepo, security-sensitive, and metrics workflow examples.
- Adds OpenSSF Scorecard workflow and CODEOWNERS coverage for release-sensitive surfaces.
- Hardens configured regex handling, AI warning redaction, markdown table escaping, duplicate matching, and report references.
- Tightens workflow permissions and security policy links based on Scorecard feedback.

## 0.6.0 - Runtime Diagnostics Visibility

- Captures runtime warnings from AI fallback, repository guidance loading, CODEOWNERS loading, GitHub write operations, comment lookups, JSON report writes, and step-summary writes.
- Adds `runtime-warnings-count` and `runtime-warnings` outputs for downstream workflow steps.
- Adds runtime diagnostics to structured JSON reports when `report-json-path` is configured.
- Shows runtime warning counts and warning details in the Actions step summary setup table.
- Centralizes protected finding IDs so diagnostics, setup summaries, and finding policy cannot drift.

## 0.5.0 - Configuration Diagnostics Visibility

- Captures configuration loading and validation warnings as first-class diagnostics.
- Shows configuration warning counts and warning details in the Actions step summary setup table.
- Adds `config-warnings-count` and `config-warnings` outputs for downstream workflow steps.
- Adds configuration diagnostics to structured JSON reports.
- Redacts configuration diagnostics before exposing them through summaries, outputs, or JSON reports.

## 0.4.0 - Rule Policy Tuning

- Adds `rules.disabled` for suppressing exact finding IDs across comments, labels, annotations, JSON reports, summaries, and failure checks.
- Adds `rules.severityOverrides.notice`, `rules.severityOverrides.warning`, and `rules.severityOverrides.error` for exact finding ID severity tuning.
- Adds config diagnostics for disabled/override conflicts and duplicate severity override entries.
- Keeps `content.secret.possible` protected so possible credential leaks cannot be suppressed or downgraded.
- Shows rule policy state in the Actions step summary setup table.
- Documents suppression and severity override workflows in README, Rules, Troubleshooting, Roadmap, and Architecture docs.

## 0.3.0 - Onboarding and Setup Clarity

- Adds installation, rollout, rules, troubleshooting, and UX improvement planning docs.
- Adds audit, advisory, collaborative, and strict workflow examples.
- Adds a setup table to the Actions step summary so first runs show active comments, labels, annotations, JSON, AI, and failure policy.
- Shows stable finding IDs in report comments and GitHub Actions annotations.
- Redacts finding IDs alongside titles, details, and suggestions.

## 0.2.0 - Workflow Annotations

- Adds an `emit-annotations` input for optional GitHub Actions notice, warning, and error annotations for findings.
- Redacts, compacts, and truncates annotation text before emitting it.
- Documents annotation output in README, ROADMAP, and Architecture docs.
- Adds annotation tests and updates action metadata coverage for the new input.

## 0.1.11 - Documentation Alignment

- Moves shipped CODEOWNERS routing, repository guidance, schema guidance, reports, and AI guardrails out of near-term roadmap items.
- Updates architecture docs to describe report redaction coverage and GitHub API fallback behavior.
- Adds documentation consistency tests for roadmap and architecture coverage.

## 0.1.10 - Report Redaction Coverage

- Redacts configured secret patterns from finding titles, details, suggestions, summary headlines, next steps, passed checks, and routing hint files.
- Applies the same redaction helper to both GitHub comments and structured JSON reports.
- Adds redaction, comment, and report tests for finding and summary fields.

## 0.1.9 - Comment Lookup Resilience

- Keeps runs from failing when GitHub cannot list existing report comments during clean-report or skipped-report refresh checks.
- Emits a workflow warning for failed report-comment lookups and continues with outputs, step summaries, and JSON reports.
- Adds GitHub client tests for existing report comment detection and comment lookup fallback.

## 0.1.8 - AI Output Guardrails

- Normalizes AI finding text by compacting whitespace before reports, summaries, and JSON output use it.
- Caps AI finding ids, titles, details, and suggestions so model output cannot produce oversized comments or reports.
- Adds AI response normalization tests for long multiline findings and malformed findings.

## 0.1.7 - Runtime Resilience

- Continues pull request triage with title and body checks when GitHub cannot list changed files, instead of failing the entire action.
- Handles concurrent managed-label creation races by continuing when GitHub reports the label already exists.
- Adds GitHub client tests for pull request file-list fallback, changed-file mapping, and concurrent label creation.

## 0.1.6 - Action Metadata Guidance

- Clarifies Marketplace-facing action input descriptions for dry-run behavior, advisory failures, summaries, and JSON reports.
- Adds a README inputs table so workflow authors can scan every supported input without opening `action.yml`.
- Adds action metadata tests that keep declared inputs, outputs, defaults, and README tables aligned.

## 0.1.5 - Schema Guidance

- Adds descriptions, defaults, examples, and enum guidance to the YAML configuration schema so editors can explain settings inline.
- Adds schema coverage tests that compare documented defaults against the runtime default configuration.
- Clarifies that array settings replace defaults rather than appending to them, and expands README examples to avoid accidental narrowing.
- Lets the repository dogfood current default security patterns instead of pinning an older partial pattern list.

## 0.1.4 - Contributor-Friendly Reports

- Rewrites prominent next steps to speak directly and respectfully to contributors instead of describing them in third person.
- Updates deterministic finding suggestions and the details table heading to use contributor-friendly next-step language.
- Keeps maintainer-only routing guidance explicit for security-sensitive or ownership-sensitive findings.
- Adds workflow warnings for invalid `comment.postWhen` values and below-minimum numeric settings before normalization falls back to safe values.

## 0.1.3 - Skip State Cleanup

- Refreshes an existing Maintainer Firewall report when an ignore rule starts skipping a subject, avoiding stale contributor instructions.
- Removes stale managed labels when a skipped subject still has labels from an earlier run.
- Keeps the default skip path low-noise by updating existing reports instead of creating new skip comments.

## 0.1.2 - Config Robustness

- Makes YAML config merging shape-aware so invalid object, array, boolean, number, or string overrides fall back to defaults instead of crashing the action.
- Ignores unknown config keys during runtime normalization to keep loaded configuration predictable.
- Emits workflow warnings for unsupported config keys and invalid value shapes.

## 0.1.1 - Experience Polish

- Updates existing clean reports so stale bot comments do not keep telling contributors to fix already-resolved findings.
- Renames the visible score from "Quality score" to "Review readiness" and links the checked subject in the report.
- Adds repository dogfooding workflow for Maintainer Firewall itself.
- Clarifies that review readiness is advisory and not a judgment of contributor quality.
- Improves CODEOWNERS routing, JSON reports, AI safety controls, stale label cleanup, and configuration diagnostics.
- Groups Dependabot updates to reduce repository maintenance noise.
- Skips common automation authors by default and documents workflow concurrency to avoid duplicate report updates during rapid edits.
- Stabilizes skipped-event outputs and broadens default secret redaction for common token formats.
- Updates recommended workflows so skip labels and stale label cleanup react to label changes.

## 0.1.0 - Initial Release

- GitHub Action for issue and pull request review-readiness triage.
- Deterministic checks for missing context, reproduction details, environment details, linked issues, tests, large scope, sensitive paths, security-sensitive language, and possible exposed credentials.
- Optional OpenAI-assisted semantic analysis with repository guidance context, timeout handling, and pre-send redaction.
- Low-noise report comments, GitHub Actions step summaries, structured JSON report output, and workflow outputs.
- Label creation, stale label cleanup, CODEOWNERS routing hints, ignore rules, and dry-run support.
