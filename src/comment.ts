import type { Finding, FirewallConfig, ReviewSummary, Subject } from "./types.js";
import { redactByPatterns, redactFinding, redactReviewSummary } from "./redaction.js";
import { outcomeLabel } from "./review.js";

const MARKER = "<!-- maintainer-firewall:report -->";

export function composeReport(
  subject: Subject,
  findings: Finding[],
  config: FirewallConfig,
  summary: ReviewSummary
): string {
  const redact = (value: string) => redactByPatterns(value, config.security.secretPatterns);
  const title = escapeMarkdownLine(redact(config.comment.header));
  const safeFindings = findings.map((finding) => redactFinding(finding, config.security.secretPatterns));
  const safeSummary = redactReviewSummary(summary, config.security.secretPatterns);
  const visibleFindings = safeFindings.slice(0, config.comment.maxFindings);
  const hiddenFindingCount = Math.max(0, safeFindings.length - visibleFindings.length);
  const lines = [
    MARKER,
    `## ${title}`,
    "",
    `**Outcome:** ${outcomeLabel(safeSummary.outcome)}`,
    `**Review readiness:** ${safeSummary.score}/100`,
    "",
    `Subject: [${subject.kind === "issue" ? "Issue" : "Pull request"} #${subject.number}](${redact(subject.htmlUrl)})`,
    "",
    safeSummary.headline,
    ""
  ];

  if (safeFindings.length === 0) {
    lines.push("No action is needed from this automated check.");
    appendPassedChecks(lines, config, safeSummary);
    appendRoutingHints(lines, safeSummary);
    lines.push("");
    lines.push("_Review readiness is an advisory triage score, not a judgment of contributor quality. Maintainer Firewall does not decide whether text was AI-generated._");
    return lines.join("\n");
  }

  lines.push("### Next steps");
  lines.push("");
  for (const step of safeSummary.nextSteps) {
    lines.push(`- ${neutralizeUntrustedMarkdown(step)}`);
  }

  lines.push("");
  lines.push("<details>");
  lines.push(`<summary>${safeFindings.length} finding${safeFindings.length === 1 ? "" : "s"} from enabled checks</summary>`);
  lines.push("");
  lines.push("| Severity | Source / ID | Finding | Suggested next step |");
  lines.push("| --- | --- | --- | --- |");

  for (const finding of visibleFindings) {
    lines.push(
      `| ${finding.severity} | ${finding.source}<br>\`${escapeInlineCode(escapeTable(finding.id))}\` | ${escapeTable(neutralizeUntrustedMarkdown(`${finding.title}: ${finding.details}`))} | ${escapeTable(neutralizeUntrustedMarkdown(finding.suggestion ?? "Review manually."))} |`
    );
  }

  if (hiddenFindingCount > 0) {
    lines.push(`| notice | system | ${hiddenFindingCount} additional finding${hiddenFindingCount === 1 ? "" : "s"} hidden by comment.maxFindings. | Increase comment.maxFindings to show more. |`);
  }

  lines.push("");
  lines.push("</details>");

  appendPassedChecks(lines, config, safeSummary);

  appendRoutingHints(lines, safeSummary);

  lines.push("");
  if (safeSummary.labels.length > 0) {
    lines.push("Suggested labels:");
    lines.push(safeSummary.labels.map((label) => `- \`${label}\``).join("\n"));
  }

  lines.push("");
  lines.push("_Review readiness is an advisory triage score, not a judgment of contributor quality. Maintainer Firewall does not decide whether text was AI-generated._");

  return lines.join("\n");
}

export function composeSkippedReport(subject: Subject | null, skipReason: string, config: FirewallConfig): string {
  const redactLine = (value: string) => escapeMarkdownLine(redactByPatterns(value, config.security.secretPatterns));
  const safeSkipReason = redactLine(skipReason);
  const lines = [
    MARKER,
    `## ${redactLine(config.comment.header)}`,
    "",
    subject
      ? `Skipped ${subject.kind === "issue" ? "issue" : "pull request"} #${subject.number}: ${safeSkipReason}.`
      : `Skipped: ${safeSkipReason}.`,
    "",
    subject
      ? "_Maintainer Firewall skipped this subject because an ignore rule matched._"
      : "_Maintainer Firewall skipped this workflow event._"
  ];

  return lines.join("\n");
}

export function shouldFail(findings: Finding[]): boolean {
  // AI findings come from untrusted text, so they inform maintainers but never fail the workflow.
  return findings.some((finding) =>
    finding.source !== "ai" && (finding.severity === "warning" || finding.severity === "error"));
}

export function shouldPostComment(config: FirewallConfig, findings: Finding[]): boolean {
  if (!config.comment.enabled || config.comment.postWhen === "never") {
    return false;
  }

  if (config.comment.postWhen === "always") {
    return true;
  }

  if (config.comment.postWhen === "warnings") {
    return findings.some((finding) => finding.severity === "warning" || finding.severity === "error");
  }

  return findings.length > 0;
}

// When this run would not post, refresh an earlier managed report so it does not keep
// asking contributors to fix findings that are resolved or no longer comment-worthy.
export function shouldRefreshExistingCleanReport(config: FirewallConfig, findings: Finding[]): boolean {
  return config.comment.enabled &&
    config.comment.updateExisting &&
    config.comment.postWhen !== "never" &&
    !shouldPostComment(config, findings);
}

export function shouldPostSkippedComment(config: FirewallConfig, hasExistingReport: boolean): boolean {
  if (!config.comment.enabled || config.comment.postWhen === "never") {
    return false;
  }

  if (config.comment.postWhen === "always") {
    return true;
  }

  return config.comment.updateExisting && hasExistingReport;
}

function escapeTable(value: string): string {
  return escapeMarkdownTableCell(value, "<br>");
}

// Finding text can carry AI output or other users' issue titles. Keep it readable while
// preventing mentions, embedded images, hidden links, and raw HTML in public comments.
export function neutralizeUntrustedMarkdown(value: string): string {
  return value
    // Drop existing code spans first so injected backticks cannot reopen a mention.
    .replace(/`/g, "'")
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)[^)\n]*\)/g, "$1 ($2)")
    .replace(/</g, "&lt;")
    .replace(/(^|[^\w.])@([A-Za-z0-9][\w-]*(?:\/[\w.-]+)?)/g, "$1`@$2`");
}

function escapeInlineCode(value: string): string {
  return value.replace(/`/g, "'");
}

function escapeMarkdownLine(value: string): string {
  return escapeMarkdownTableCell(value, " ");
}

function escapeMarkdownTableCell(value: string, newlineReplacement: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\n/g, newlineReplacement);
}

function appendPassedChecks(lines: string[], config: FirewallConfig, summary: ReviewSummary): void {
  if (!config.comment.includePassingChecks || summary.passedChecks.length === 0) {
    return;
  }

  lines.push("");
  lines.push("Checks that passed:");
  for (const check of summary.passedChecks) {
    lines.push(`- ${check}`);
  }
}

function appendRoutingHints(lines: string[], summary: ReviewSummary): void {
  if (summary.routingHints.length === 0) {
    return;
  }

  lines.push("");
  lines.push("Routing hints:");
  for (const hint of summary.routingHints) {
    // Inline code keeps CODEOWNERS handles from notifying users or teams on every report.
    const files = hint.files.map((file) => `\`${escapeInlineCode(file)}\``).join(", ");
    lines.push(`- \`${escapeInlineCode(hint.owner)}\`: ${files}`);
  }
}
