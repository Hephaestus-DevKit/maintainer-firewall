# Maintenance

This guide is for maintainers reviewing pull requests, publishing releases, and keeping the action predictable over time.

## Operating Loop

Use these checks by default:

| Situation | Required check |
| --- | --- |
| Normal pull request | `npm run ci` |
| Report text, scoring, labels, or summaries changed | `npm run ci` and `npm run demo` |
| Runtime source changed | `npm run bundle`, then `npm run ci` |
| Orchestration, rule matching, or GitHub API behavior changed | `npm run check`, `npm run coverage`, and targeted tests |
| Rule behavior or prompt boundary changed | `npm run evaluate` and targeted tests |
| Optional AI prompt behavior changed | `npm run evaluate` and explicit `npm run evaluate:ai` when an API key is available |
| Package contents changed | `npm pack --dry-run` |
| Marketplace readiness | `npm run market:check` |
| Release candidate | `npm run release:check` |

`npm run ci` runs the TypeScript build, test suite, deterministic evaluation fixtures, documentation and release workflow checks, and bundled `dist/` verification.
`npm run release:check` adds coverage thresholds, the demo, and a dependency audit at moderate severity.
`npm run market:check` adds a package dry run so you can review the contents of the release archive.
`npm run evaluate` runs deterministic product fixtures without calling OpenAI.
`npm run evaluate:ai` is an explicit live OpenAI smoke test and is not part of CI.
`npm run bundle` updates `dist/` after runtime source changes. `npm run verify:dist` builds a temporary copy and compares its complete file list and bytes against the working `dist/` directory, including generated changes you have yet to stage.

## Test And Coverage Boundaries

`npm run coverage` explicitly includes `src/**/*.ts` and excludes only `src/index.ts` and `src/types.ts`.

Keep `src/index.ts` as a thin GitHub Action process entry point. Orchestration lives in `src/main.ts`, which is covered by end-to-end tests in `tests/main.test.ts`. Add a scenario there when you change side-effect ordering, skip handling, dry-run, or failure behavior. If new parsing, output, summary, or best-effort write behavior is needed, put the testable logic in `src/action-runtime.ts` or the relevant domain module, then cover it with focused tests. Do not lower coverage thresholds to make a release pass; add tests or remove dead branches.

## Pull Request Review

Check these before merging:

- The change matches Maintainer Firewall's maintainer-first product principles.
- New or changed behavior has focused tests.
- Runtime source changes include the bundled `dist/index.js` and `dist/index.js.map`.
- Public inputs, outputs, finding IDs, report JSON shape, examples, README tables, and docs are updated together.
- Effective-config output remains redacted and does not expose configured secret regex source.
- Best-effort failures are recorded through runtime diagnostics instead of only appearing in logs.
- Secret-like values remain redacted in comments, summaries, annotations, outputs, and JSON reports.

Use the PR template to keep these checks visible during review.

## Release Checklist

Before tagging:

1. Choose an unused version. Check both Git tags and GitHub release drafts.
2. Update `package.json`, `package-lock.json`, `CHANGELOG.md`, README release commands, examples, and docs that mention the release tag.
3. Run `npm run release:check`.
4. Merge the release changes through the required pull request checks. Verify Test and CodeQL on the resulting `main` commit.
5. Tag that commit using the version from `package.json` and push the tag. The Release workflow checks the version before packing the artifact.
6. Confirm the GitHub release exists and is not a draft.
7. Confirm the tag-triggered Release workflow and the push-triggered Test and CodeQL workflows all complete successfully.
8. Confirm the release includes the packed `.tgz` asset, the `.sigstore.json` bundle asset, and a GitHub artifact attestation for that asset.

If release automation fails, fix the underlying issue and rerun from the same tag only when the release artifact is still correct. Prefer a new patch tag when the published release content changed.

To verify a downloaded release asset:

```bash
gh attestation verify maintainer-firewall-<version>.tgz -R Hephaestus-DevKit/maintainer-firewall
```

## Dependency Maintenance

Dependabot groups npm tooling, npm runtime dependencies, and GitHub Actions updates weekly.

For dependency PRs:

- Run `npm run ci`.
- Run `npm run release:check` when the update touches build, bundle, test, release, or GitHub Actions tooling.
- Dependabot does not regenerate `dist/`. The `Dependabot Rebundle` workflow does it: on Dependabot npm PRs it rebuilds `dist/` and pushes a `Rebundle dist for dependency update` commit to the PR branch, which reruns CI. If the push job fails, check that the `DIST_DEPLOY_KEY` secret and its write deploy key exist.
- To rebundle a PR by hand, run the workflow from the Actions tab with the PR number, or check out the branch, run `npm ci && npm run bundle`, and push the `dist/` changes.
- After the rebundle commit, Dependabot no longer rebases that PR on its own. Comment `@dependabot recreate` if it falls behind; the workflow rebundles the recreated branch.
- When several dependency PRs change the lockfile or `dist/`, merge one, then let Dependabot rebase or recreate the next to avoid lockfile conflicts.
- Keep action version bumps and generated lockfile changes in the same PR.
- The self-check workflow pins Maintainer Firewall to a release commit SHA. Dependabot proposes the bump after each release; merge it to dogfood the new version.

## Diagnostic Maintenance

Configuration diagnostics cover invalid or surprising config values.
Runtime diagnostics cover best-effort operations that can fail while deterministic triage still completes.

When adding a new best-effort warning path:

- Route the message through the runtime warning sink when the action entry point can observe it.
- Redact configured secret patterns before exposing the message.
- Surface the warning in outputs, step summaries, and JSON reports.
- Add or update tests that prove the warning is captured and redacted.

When adding a protected finding ID, update the central finding ID list so policy, diagnostics, and setup summaries stay aligned.

## Documentation Drift

Documentation is part of the product surface. Update docs in the same PR when changing:

- Action inputs or outputs.
- Finding IDs, severities, labels, or rule policy behavior.
- JSON report shape.
- Step summary content.
- Release commands or workflow examples.
- Rollout, troubleshooting, or maintenance guidance.

The docs tests intentionally check key links and current release tags. Add similar tests when a new doc becomes part of the maintenance workflow.
