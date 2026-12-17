import * as core from "@actions/core";
import * as github from "@actions/github";
import {
  composeRunStepSummary,
  dedupeFindings,
  parseBoolean,
  setCompletedOutputs,
  setSkippedOutputs,
  tryWrite,
  writeSummary
} from "./action-runtime.js";
import { analyzeWithAi, isAiEligible } from "./ai.js";
import { emitFindingAnnotations } from "./annotations.js";
import { loadCodeOwnerHints } from "./codeowners.js";
import {
  composeReport,
  composeSkippedReport,
  shouldFail,
  shouldPostComment,
  shouldPostSkippedComment,
  shouldRefreshExistingCleanReport
} from "./comment.js";
import { loadConfigWithDiagnostics } from "./config.js";
import { validateConfig } from "./diagnostics.js";
import { createEffectiveConfigPayload, writeEffectiveConfigJson } from "./effective-config.js";
import { applyFindingPolicy } from "./finding-policy.js";
import { loadRepositoryGuidance } from "./guidance.js";
import { getSkipDecision, hasPossibleSecret, skipAllowsLabelCleanup } from "./ignore.js";
import { isProtectedFindingId } from "./finding-ids.js";
import { staleManagedLabels } from "./labels.js";
import { createReportPayload, writeReportJson } from "./report.js";
import { redactByPatterns } from "./redaction.js";
import { createReviewSummary } from "./review.js";
import {
  createRunDiagnostics,
  createRuntimeWarningSink
} from "./run-diagnostics.js";
import { analyzeSubject } from "./rules.js";
import { applyLabels, buildSubject, getConfigRef, hasReportComment, removeLabels, upsertComment } from "./github-client.js";
import { resolveWorkspacePath } from "./workspace-path.js";
import type { Finding, ReviewSummary } from "./types.js";

export async function run(): Promise<void> {
  const token = core.getInput("github-token", { required: true });
  const openAiApiKey = core.getInput("openai-api-key") || process.env.OPENAI_API_KEY;
  core.setSecret(token);
  if (openAiApiKey) {
    core.setSecret(openAiApiKey);
  }

  const configPath = core.getInput("config-path") || ".maintainer-firewall.yml";
  const dryRun = parseBoolean(core.getInput("dry-run"));
  const failOnFindings = parseBoolean(core.getInput("fail-on-findings"));
  const emitAnnotations = parseBoolean(core.getInput("emit-annotations"));
  const writeStepSummary = parseBoolean(core.getInput("write-step-summary") || "true");
  const reportJsonPath = core.getInput("report-json-path");
  const effectiveConfigJsonPath = core.getInput("effective-config-json-path");

  const octokit = github.getOctokit(token);
  const { owner, repo } = github.context.repo;

  const configRef = getConfigRef(github.context);
  const configLoad = await loadConfigWithDiagnostics(octokit, owner, repo, configPath, configRef);
  const config = configLoad.config;
  const configWarnings = [...configLoad.warnings, ...validateConfig(config)]
    .map((warning) => redactByPatterns(warning, config.security.secretPatterns));
  const diagnostics = createRunDiagnostics(configWarnings);
  const warn = createRuntimeWarningSink(diagnostics, config);
  for (const warning of configWarnings) {
    core.warning(warning);
  }

  const subject = await buildSubject(
    octokit,
    github.context,
    config.issue.duplicateSearchLimit,
    warn,
    config.issue.duplicateMinSimilarityPercent,
    config.pullRequest.enabled && config.pullRequest.requireLinkedIssue
  );
  const reportOptions = {
    dryRun,
    emitAnnotations,
    failOnFindings,
    writeStepSummary,
    openAiApiKeyProvided: Boolean(openAiApiKey),
    reportJsonPath,
    effectiveConfigJsonPath,
    subjectKind: subject?.kind ?? null
  };
  async function writeRunReports(
    report: string,
    findings: Finding[],
    summary: ReviewSummary | null,
    skipReason?: string
  ): Promise<void> {
    if (effectiveConfigJsonPath) {
      await tryWrite(
        "write effective config JSON",
        () => writeEffectiveConfigJson(
          resolveWorkspacePath(effectiveConfigJsonPath),
          createEffectiveConfigPayload(config, configPath, reportOptions, diagnostics)
        ),
        warn
      );
    }
    if (reportJsonPath) {
      await tryWrite(
        "write JSON report",
        () => writeReportJson(
          resolveWorkspacePath(reportJsonPath),
          createReportPayload(subject, findings, summary, config, skipReason, diagnostics)
        ),
        warn
      );
    }

    if (writeStepSummary) {
      await writeSummary(
        "write step summary",
        composeRunStepSummary(config, configPath, diagnostics, reportOptions, report),
        warn
      );
    }
  }

  const matchedSkip = subject ? getSkipDecision(subject, config) : null;
  // A possible secret overrides ignore rules, but only protected secret findings are reported.
  const secretOnly = Boolean(subject && matchedSkip && hasPossibleSecret(subject, config));
  const skipDecision = secretOnly ? null : matchedSkip;
  if (secretOnly && matchedSkip) {
    core.info(`Ignore rule matched (${matchedSkip.reason}), but a possible secret was detected. Running a secret-only review.`);
  }
  if (!subject || skipDecision) {
    const reason = skipDecision?.reason ?? `event ${github.context.eventName} is not handled`;
    const skippedReport = composeSkippedReport(subject, reason, config);
    core.info(skippedReport);

    if (subject && !dryRun) {
      if (config.labeling.enabled && config.labeling.removeStale && skipDecision && skipAllowsLabelCleanup(skipDecision)) {
        const staleLabels = staleManagedLabels(subject.labels, [], config);
        if (staleLabels.length > 0) {
          await tryWrite("remove stale labels", () => removeLabels(octokit, owner, repo, subject.number, staleLabels), warn);
        }
      }

      if (shouldPostSkippedComment(config, false) ||
          (shouldPostSkippedComment(config, true) && await hasReportComment(octokit, owner, repo, subject.number, warn))) {
        await tryWrite("upsert skipped comment", () => upsertComment(
          octokit,
          owner,
          repo,
          subject.number,
          skippedReport,
          config.comment.updateExisting
        ), warn);
      }
    }

    await writeRunReports(skippedReport, [], null, reason);
    setSkippedOutputs(reason, reportJsonPath, effectiveConfigJsonPath, diagnostics, config);
    return;
  }

  const ruleFindings = analyzeSubject(subject, config)
    .filter((finding) => !secretOnly || isProtectedFindingId(finding.id));
  const aiEligible = isAiEligible(subject, config);
  if (config.ai.enabled && !openAiApiKey) {
    warn("AI analysis is enabled in config, but no OpenAI API key was provided. Running deterministic checks only.");
  }

  if (!aiEligible && config.ai.enabled && openAiApiKey) {
    warn("Skipping OpenAI analysis because a possible secret or credential was detected in the subject.");
  }

  const shouldRunAi = aiEligible && Boolean(openAiApiKey);
  const guidanceDocs = shouldRunAi
    ? await loadRepositoryGuidance(octokit, owner, repo, configRef, config, warn)
    : [];
  const aiFindings = shouldRunAi
    ? await analyzeWithAi(subject, config, openAiApiKey, guidanceDocs, warn)
    : [];
  const findings = applyFindingPolicy(dedupeFindings([...ruleFindings, ...aiFindings]), config);
  const routingHints = subject.kind === "pull_request"
    ? await loadCodeOwnerHints(octokit, owner, repo, configRef, config, subject, warn)
    : [];
  const fullSummary = createReviewSummary(subject, findings, config, routingHints);
  // A secret-only review did not run the other checks, so it cannot claim they passed.
  const summary = secretOnly ? { ...fullSummary, passedChecks: [] } : fullSummary;
  const report = composeReport(subject, findings, config, summary);

  if (emitAnnotations) {
    emitFindingAnnotations(findings, config);
  }

  core.info(report);

  if (!dryRun) {
    // Labels already on the subject need no existence check or write.
    const presentLabels = new Set(subject.labels.map((label) => label.toLowerCase()));
    const missingLabels = summary.labels.filter((label) => !presentLabels.has(label.toLowerCase()));
    if (missingLabels.length > 0) {
      await tryWrite(
        "apply labels",
        () => applyLabels(octokit, owner, repo, subject.number, missingLabels, config.labeling.createMissing),
        warn
      );
    }

    // A secret-only review leaves other managed labels alone because their checks did not run.
    const staleLabels = secretOnly ? [] : staleManagedLabels(subject.labels, summary.labels, config, subject);
    if (staleLabels.length > 0) {
      await tryWrite("remove stale labels", () => removeLabels(octokit, owner, repo, subject.number, staleLabels), warn);
    }

    const shouldUpdateExistingCleanReport =
      shouldRefreshExistingCleanReport(config, findings) &&
      await hasReportComment(octokit, owner, repo, subject.number, warn);

    if (shouldPostComment(config, findings) || shouldUpdateExistingCleanReport) {
      await tryWrite("upsert comment", () => upsertComment(
        octokit,
        owner,
        repo,
        subject.number,
        report,
        config.comment.updateExisting
      ), warn);
    }
  } else {
    core.info("Dry run enabled. No labels or comments were written.");
  }

  await writeRunReports(report, findings, summary);
  setCompletedOutputs(summary, findings, reportJsonPath, effectiveConfigJsonPath, diagnostics, config);
  if (failOnFindings && shouldFail(findings)) {
    core.setFailed("Maintainer Firewall produced warning or error findings.");
  }
}
