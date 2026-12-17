import type { FirewallConfig, Subject } from "./types.js";
import { compileConfigRegex, matchesAnyConfiguredRegex } from "./regex.js";

export type SkipSource = "author" | "label" | "title";

export interface SkipDecision {
  reason: string;
  source: SkipSource;
}

export function getSkipReason(subject: Subject, config: FirewallConfig): string | null {
  return getSkipDecision(subject, config)?.reason ?? null;
}

export function getSkipDecision(subject: Subject, config: FirewallConfig): SkipDecision | null {
  if (matchesCaseInsensitive(config.ignore.authors, subject.author)) {
    return { reason: `author ${subject.author} is ignored`, source: "author" };
  }

  const ignoredLabel = subject.labels.find((label) => matchesCaseInsensitive(config.ignore.labels, label));
  if (ignoredLabel) {
    return { reason: `label ${ignoredLabel} is ignored`, source: "label" };
  }

  const titlePattern = config.ignore.titlePatterns.find((pattern) => {
    return compileConfigRegex(pattern, "i")?.test(subject.title) ?? false;
  });

  if (titlePattern) {
    return { reason: `title matches ignored pattern ${titlePattern}`, source: "title" };
  }

  return null;
}

// Ignore rules never hide a possible exposed credential. A skipped subject with a possible
// secret gets a secret-only review instead of the full rule set.
export function hasPossibleSecret(subject: Subject, config: FirewallConfig): boolean {
  return config.security.enabled &&
    matchesAnyConfiguredRegex(`${subject.title}\n${subject.body}`, config.security.secretPatterns);
}

// Authors cannot edit their own identity, and ignore labels need triage access.
// Titles are contributor-controlled, so a title skip must not remove maintainer labels.
export function skipAllowsLabelCleanup(decision: SkipDecision): boolean {
  return decision.source !== "title";
}

function matchesCaseInsensitive(values: string[], candidate: string): boolean {
  const normalized = candidate.toLowerCase();
  return values.some((value) => value.toLowerCase() === normalized);
}
