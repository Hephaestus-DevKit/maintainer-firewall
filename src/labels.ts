import type { Finding, FirewallConfig, Subject } from "./types.js";

export function labelsForFindings(findings: Finding[], config: FirewallConfig): string[] {
  if (!config.labeling.enabled) {
    return [];
  }

  return [
    ...new Set(
      findings
        .filter(shouldLabelFinding)
        .map((finding) => finding.label ? config.labels[finding.label] : undefined)
        .filter((label): label is string => Boolean(label))
    )
  ];
}

// Notice-level missing-info hints stay in the report, but only warning or error findings
// earn the needs-info label. This keeps the label consistent with the needs_info outcome.
function shouldLabelFinding(finding: Finding): boolean {
  return finding.label !== "needsInfo" || finding.severity !== "notice";
}

export function managedLabels(config: FirewallConfig): string[] {
  return [...new Set(Object.values(config.labels).filter(Boolean))];
}

export function staleManagedLabels(
  existingLabels: string[],
  desiredLabels: string[],
  config: FirewallConfig,
  subject?: Subject
): string[] {
  if (!config.labeling.enabled || !config.labeling.removeStale) {
    return [];
  }

  let retainedLabels = desiredLabels;
  if (subject?.kind === "pull_request" && subject.changedFilesComplete === false) {
    retainedLabels = [...desiredLabels, config.labels.needsTests, config.labels.securityReview];
    // Pull request totals make the size check reliable even when the file list is truncated.
    if (!subject.changeTotals) {
      retainedLabels.push(config.labels.largeScope);
    }
  } else if (subject?.kind === "issue" && subject.duplicateSearchComplete === false) {
    retainedLabels = [...desiredLabels, config.labels.possibleDuplicate];
  }
  // GitHub label names are case-insensitive. Return the existing spelling so removal matches.
  const managed = new Set(managedLabels(config).map((label) => label.toLowerCase()));
  const retained = new Set(retainedLabels.filter(Boolean).map((label) => label.toLowerCase()));
  return [...new Set(existingLabels.filter((label) =>
    managed.has(label.toLowerCase()) && !retained.has(label.toLowerCase())))];
}
