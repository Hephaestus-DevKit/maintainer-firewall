import { minimatch } from "minimatch";
import { redactByPatterns } from "./redaction.js";
import { matchesAnyConfiguredRegex } from "./regex.js";
import type {
  ChangedFile,
  Finding,
  FirewallConfig,
  IssueSubject,
  PullRequestSubject,
  Subject
} from "./types.js";

// Prose evidence needs a specific phrase. Generic words such as "repo" or "example" do not count.
const REPRODUCTION_PATTERN = new RegExp([
  String.raw`\b(?:repro|reproduc\w*|codesandbox|stackblitz|sandbox|playground)\b`,
  String.raw`\bsteps?\s*(?:to\s+reproduce\b|:)`,
  String.raw`\bminimal\s+(?:example|reproduction|repro|case)\b`,
  String.raw`\b(?:expected|actual)\s+(?:behaviou?r|result|output)\b`,
  String.raw`\bexpected\b[^.\n]*\bactual\b`,
  String.raw`\bactual\b[^.\n]*\bexpected\b`
].join("|"), "i");
const REPRODUCTION_SECTION_PATTERN = /\b(?:steps?|repro\w*|reproduc\w*|expected|actual|minimal|example|sandbox)\b/i;
const ENVIRONMENT_PATTERN = new RegExp([
  String.raw`\b(?:versions?|node(?:\.?js)?|npm|pnpm|yarn|bun|deno|browser|chrome|chromium|firefox|safari|platform|environment|runtime)\b`,
  String.raw`\b(?:linux|ubuntu|debian|fedora|alpine|macos|mac\s+os|windows|android|ios|kernel|operating\s+system)\b`,
  String.raw`\b(?:python|rustc|cargo|java|jdk|jvm|dotnet|go\s+1\.\d+)\b`,
  String.raw`\bv\d+(?:\.\d+)+\b|\b\d+\.\d+\.\d+\b`
].join("|"), "i");
const ENVIRONMENT_SECTION_PATTERN = /\b(?:environment|env|versions?|system|platform|setup|runtime|os)\b/i;
const NUMBERED_STEP_PATTERN = /^ {0,3}\d{1,2}[.)][ \t]+\S/;
const EMPTY_FORM_FIELD_PATTERN = /^\s*_No response_\s*$/i;
const EMPTY_LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d{1,2}[.)])\s*$/;
const LINKED_ISSUE_PATTERN =
  /(?:^|[^\w/#.\-])(?:[\w.-]+\/[\w.-]+)?#\d+\b|(?:^|[^\w/])https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+(?![\w/])/i;
const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_PATTERN = /^ {0,3}#{1,6}[ \t]+(.+?)\s*$/;
const SOURCE_FILE_PATTERN = /\.(c|cc|cjs|cpp|cs|cts|go|java|js|jsx|kt|mjs|mts|php|py|rb|rs|swift|ts|tsx|vue|svelte)$/i;

interface BodyLine {
  text: string;
  kind: "prose" | "code" | "fence";
}

export function analyzeSubject(subject: Subject, config: FirewallConfig): Finding[] {
  if (subject.kind === "issue") {
    return config.issue.enabled ? analyzeIssue(subject, config) : [];
  }

  return config.pullRequest.enabled ? analyzePullRequest(subject, config) : [];
}

function analyzeIssue(issue: IssueSubject, config: FirewallConfig): Finding[] {
  const findings: Finding[] = analyzeSharedContent(`${issue.title}\n${issue.body}`, "issue", config);
  const lines = readBody(issue.body);
  const bodyLength = visibleBodyLength(lines);

  if (bodyLength < config.issue.minBodyCharacters && !isTrustedAuthor(issue, config)) {
    findings.push({
      id: "issue.body.too_short",
      severity: "warning",
      title: "Issue body is short",
      details: `The issue body has ${bodyLength} characters. This project expects at least ${config.issue.minBodyCharacters}.`,
      suggestion: "Please add the missing context before a maintainer spends time investigating.",
      label: "needsInfo",
      source: "rule"
    });
  }

  addRequiredSectionFindings(findings, lines, "issue", config.issue.requiredSections);

  const evidenceExempt = isEvidenceExempt(issue, config);

  if (config.issue.requireReproduction && !evidenceExempt &&
      !hasIssueEvidence(lines, REPRODUCTION_PATTERN, REPRODUCTION_SECTION_PATTERN) &&
      !hasNumberedSteps(lines)) {
    findings.push({
      id: "issue.reproduction.missing",
      severity: "warning",
      title: "No clear reproduction details found",
      details: "The issue does not appear to include steps, a minimal example, commands, or expected versus actual behavior.",
      suggestion: "Please add a minimal reproduction or exact steps before triage.",
      label: "needsInfo",
      source: "rule"
    });
  }

  if (config.issue.requireEnvironment && !evidenceExempt && !hasIssueEvidence(lines, ENVIRONMENT_PATTERN, ENVIRONMENT_SECTION_PATTERN)) {
    findings.push({
      id: "issue.environment.missing",
      severity: "notice",
      title: "Environment details may be missing",
      details: "The issue does not mention version, runtime, operating system, browser, or similar environment details.",
      suggestion: "Please add versions and environment details if they affect debugging.",
      label: "needsInfo",
      source: "rule"
    });
  }

  if (issue.duplicateCandidates.length > 0) {
    const topCandidate = issue.duplicateCandidates[0];
    if (topCandidate) {
      findings.push({
        id: "issue.duplicate.possible",
        severity: "notice",
        title: "Possible duplicate issue",
        details: `A similar issue exists: #${topCandidate.number} "${redactByPatterns(topCandidate.title, config.security.secretPatterns)}" (${Math.round(topCandidate.similarity * 100)}% title overlap).`,
        suggestion: `Please compare with ${topCandidate.url} before starting a new investigation.`,
        label: "possibleDuplicate",
        source: "rule"
      });
    }
  }

  return findings;
}

// Feature requests, questions, docs issues, and issues filed by maintainers do not need
// a reproduction or environment.
export function isEvidenceExempt(issue: IssueSubject, config: FirewallConfig): boolean {
  return hasExemptLabel(issue.labels, config.issue.evidenceExemptLabels) ||
    isTrustedAuthor(issue, config) ||
    looksLikeFeatureRequest(issue);
}

export function isTrustedAuthor(subject: Subject, config: FirewallConfig): boolean {
  const association = subject.authorAssociation?.toUpperCase();
  const trusted = subject.kind === "issue"
    ? config.issue.trustedAuthorAssociations
    : config.pullRequest.trustedAuthorAssociations;
  return Boolean(association) && trusted.some((value) => value.toUpperCase() === association);
}

// Repositories spell the same label many ways: "feature-request", "type: feature", "kind/enhancement".
function normalizeLabel(label: string): string {
  return ` ${label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function hasExemptLabel(labels: string[], exemptLabels: string[]): boolean {
  const exempt = exemptLabels.map(normalizeLabel).filter((label) => label.trim());
  return labels.some((label) => {
    const normalized = normalizeLabel(label);
    return exempt.some((value) => normalized.includes(value));
  });
}

const FEATURE_TITLE_PATTERN = /^\s*(?:\[\s*(?:feat(?:ure)?(?:\s+request)?|enhancement|proposal|rfc|docs?|question|chore|task)\s*\]|(?:feat(?:ure)?(?:\s+request)?|proposal|rfc|docs?|chore)\s*(?:\([^)]*\))?\s*:)/i;
const FEATURE_HEADING_PATTERN = /^(?:describe the feature|is your feature request related|feature request|feature description|proposed solution|suggested solution|proposal|motivation|use cases?|acceptance criteria|alternatives considered|describe alternatives)\b/i;

function looksLikeFeatureRequest(issue: IssueSubject): boolean {
  if (FEATURE_TITLE_PATTERN.test(issue.title)) {
    return true;
  }
  return readBody(issue.body).some((line) => {
    if (line.kind !== "prose") {
      return false;
    }
    const heading = sectionHeading(line.text);
    return heading !== undefined && FEATURE_HEADING_PATTERN.test(heading);
  });
}

function analyzePullRequest(pr: PullRequestSubject, config: FirewallConfig): Finding[] {
  const findings: Finding[] = analyzeSharedContent(`${pr.title}\n${pr.body}`, "pr", config);
  const lines = readBody(pr.body);
  const bodyLength = visibleBodyLength(lines);
  const stats = summarizeChanges(pr, config.pullRequest.largeChangeIgnorePatterns);
  // Maintainers' own pull requests skip the description and linked-issue requests.
  const trustedAuthor = isTrustedAuthor(pr, config);

  if (pr.draft) {
    findings.push({
      id: "pr.draft",
      severity: "notice",
      title: "Pull request is still a draft",
      details: "Draft pull requests are useful for early feedback, but they should stay out of the maintainer review queue.",
      suggestion: "Please mark the pull request ready for review when it is ready for maintainer review.",
      source: "rule"
    });
  }

  if (bodyLength < config.pullRequest.minBodyCharacters && !trustedAuthor) {
    findings.push({
      id: "pr.body.too_short",
      severity: "warning",
      title: "Pull request description is short",
      details: `The PR body has ${bodyLength} characters. This project expects at least ${config.pullRequest.minBodyCharacters}.`,
      suggestion: "Please add the motivation, approach, test plan, and review notes.",
      label: "needsInfo",
      source: "rule"
    });
  }

  addRequiredSectionFindings(findings, lines, "pr", config.pullRequest.requiredSections);

  if (config.pullRequest.requireLinkedIssue && !trustedAuthor && !(pr.linkedIssueCount && pr.linkedIssueCount > 0) && !hasLinkedIssue(lines)) {
    findings.push({
      id: "pr.linked_issue.missing",
      severity: "notice",
      title: "No linked issue found",
      details: "The PR body does not appear to link or close an issue.",
      suggestion: "Please link the relevant issue or explain why one is not needed.",
      label: "needsInfo",
      source: "rule"
    });
  }

  if (stats.totalChanges > config.pullRequest.largeChangeThreshold) {
    findings.push({
      id: "pr.scope.large",
      severity: "warning",
      title: "Pull request has a large change set",
      details: `The PR changes ${stats.fileCount} files with ${stats.totalChanges} total additions/deletions.`,
      suggestion: "Please consider splitting unrelated changes into smaller pull requests.",
      label: "largeScope",
      source: "rule"
    });
  }

  if (
    config.pullRequest.requireTestsForCodeChanges &&
    pr.changedFilesComplete !== false &&
    hasCodeChanges(pr.changedFiles) &&
    !hasTestChanges(pr.changedFiles, config.pullRequest.testPathPatterns)
  ) {
    findings.push({
      id: "pr.tests.missing",
      severity: "warning",
      title: "Code changed without test changes",
      details: "The PR changes source files, but no matching test file changes were detected.",
      suggestion: "Please add tests or a clear explanation of why tests are not needed.",
      label: "needsTests",
      source: "rule"
    });
  }

  const sensitiveFiles = [...new Set(pr.changedFiles
    .flatMap(({ filename, previousFilename }) => previousFilename ? [filename, previousFilename] : [filename])
    .filter((filename) => matchesAny(filename, config.pullRequest.sensitivePaths)))];

  if (sensitiveFiles.length > 0) {
    findings.push({
      id: "pr.sensitive_paths.changed",
      severity: "notice",
      title: "Sensitive files changed",
      details: `Sensitive paths changed: ${sensitiveFiles.slice(0, 5).join(", ")}${sensitiveFiles.length > 5 ? ", ..." : ""}.`,
      suggestion: "A maintainer should route this PR through the owner of release, CI, or supply-chain settings.",
      label: "securityReview",
      source: "rule"
    });
  }

  return findings;
}

function analyzeSharedContent(content: string, subjectKind: "issue" | "pr", config: FirewallConfig): Finding[] {
  if (!config.security.enabled) {
    return [];
  }

  const findings: Finding[] = [];

  if (matchesAnyRegex(content, config.security.secretPatterns)) {
    findings.push({
      id: "content.secret.possible",
      severity: "error",
      title: "Possible exposed secret or credential",
      details: "The title or body appears to include a credential-like pattern. The value is intentionally not repeated here.",
      suggestion: "Please redact the value, rotate the credential, and move any investigation to a private security channel.",
      label: "securityReview",
      source: "rule"
    });
  }

  if (matchesAnyRegex(content, config.security.reportPatterns)) {
    findings.push({
      id: "content.security_report.possible",
      severity: subjectKind === "issue" ? "warning" : "notice",
      title: "Possible security-sensitive report",
      details: `This ${subjectKind === "issue" ? "issue" : "pull request"} mentions security-sensitive language such as a vulnerability, exploit, CVE, or credential leak.`,
      suggestion: "A maintainer should route this to the project's security owner before requesting public exploit details.",
      label: "securityReview",
      source: "rule"
    });
  }

  return findings;
}

function summarizeChanges(pr: PullRequestSubject, ignorePatterns: string[]): {
  fileCount: number;
  totalChanges: number;
} {
  const listedComplete = pr.changedFilesComplete !== false &&
    pr.changedFiles.length >= (pr.changeTotals?.fileCount ?? 0);
  if (listedComplete) {
    // Lockfiles, snapshots, and other generated files inflate the size without adding review work.
    const reviewed = pr.changedFiles.filter((file) => !matchesAny(file.filename, ignorePatterns));
    return {
      fileCount: reviewed.length,
      totalChanges: reviewed.reduce((sum, file) => sum + file.additions + file.deletions, 0)
    };
  }
  const listed = {
    fileCount: pr.changedFiles.length,
    totalChanges: pr.changedFiles.reduce((sum, file) => sum + file.additions + file.deletions, 0)
  };
  // GitHub caps the file list, so prefer pull request totals when they are larger.
  return {
    fileCount: Math.max(listed.fileCount, pr.changeTotals?.fileCount ?? 0),
    totalChanges: Math.max(listed.totalChanges, pr.changeTotals?.totalChanges ?? 0)
  };
}

function addRequiredSectionFindings(
  findings: Finding[],
  lines: BodyLine[],
  subjectKind: "issue" | "pr",
  requiredSections: string[]
): void {
  if (requiredSections.length === 0) {
    return;
  }

  const prose = lines.filter(({ kind }) => kind === "prose").map(({ text }) => text);
  const headings = new Set(prose.map((text) => normalizeSection(sectionHeading(text) ?? boldHeading(text) ?? "")));
  // Accept "Test plan: ...", "**Test plan:** ...", and "**Test plan**: ..." as filled fields.
  const fields = prose.map((text) => text.trimStart().replace(/^[*_]+/, "").toLowerCase());
  const missing = requiredSections.filter((section) => {
    const name = normalizeSection(section);
    return !headings.has(name) && !fields.some((field) =>
      field.startsWith(name) && field.slice(name.length).replace(/^[*_]+/, "").trimStart().startsWith(":"));
  });
  if (missing.length === 0) {
    return;
  }

  findings.push({
    id: `${subjectKind}.required_sections.missing`,
    severity: "warning",
    title: "Required template sections are missing",
    details: `Missing section${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
    suggestion: "Please fill out the missing template sections before review.",
    label: "needsInfo",
    references: missing.map((section) => ({
      source: "config",
      path: subjectKind === "issue" ? "issue.requiredSections" : "pullRequest.requiredSections",
      label: section
    })),
    source: "rule"
  });
}

function sectionHeading(line: string): string | undefined {
  return line.match(HEADING_PATTERN)?.[1]?.replace(/[ \t]+#+$/, "").trim();
}

// Template headings often vary in emphasis or trailing colons: "## Test plan:", "**Test plan**".
function normalizeSection(section: string): string {
  return section.trim()
    .replace(/^[*_]+|[*_]+$/g, "")
    .replace(/[:\uFF1A]\s*$/, "")
    .trim()
    .toLowerCase();
}

function boldHeading(line: string): string | undefined {
  return line.match(/^ {0,3}(\*\*|__)(.+?)\1[ \t]*:?[ \t]*$/)?.[2];
}

function hasLinkedIssue(lines: BodyLine[]): boolean {
  return lines.some(({ text, kind }) => kind === "prose" &&
    !/^ {0,3}#{1,6}[ \t]*#?\d+\b/.test(text) && LINKED_ISSUE_PATTERN.test(text));
}

function hasNumberedSteps(lines: BodyLine[]): boolean {
  return lines.filter(({ text, kind }) => kind === "prose" && NUMBERED_STEP_PATTERN.test(text)).length >= 2;
}


function hasIssueEvidence(lines: BodyLine[], pattern: RegExp, sectionPattern: RegExp): boolean {
  let section = "";
  for (const { text, kind } of lines) {
    if (kind === "fence" || !text.trim()) {
      continue;
    }

    const heading = kind === "prose" ? sectionHeading(text) ?? text.match(/^ {0,3}([^:]+):[ \t]*$/)?.[1] : undefined;
    if (heading !== undefined) {
      section = heading;
      continue;
    }

    if (pattern.test(text) || sectionPattern.test(section)) {
      return true;
    }
  }

  return false;
}

function visibleBodyLength(lines: BodyLine[]): number {
  return lines.map(({ text }) => text).join("\n").trim().length;
}

function readBody(body: string): BodyLine[] {
  const lines: BodyLine[] = [];
  let openFence = "";
  let inComment = false;

  for (let text of body.split(/\r\n?|\n/)) {
    if (openFence) {
      const fence = text.match(FENCE_PATTERN);
      if (fence && fence[1]?.startsWith(openFence) && !fence[2]?.trim()) {
        openFence = "";
        lines.push({ text, kind: "fence" });
      } else {
        lines.push({ text, kind: "code" });
      }
      continue;
    }

    if (inComment) {
      const end = text.indexOf("-->");
      if (end < 0) {
        continue;
      }
      inComment = false;
      text = text.slice(end + 3);
    }

    let commentStart = text.indexOf("<!--");
    if (commentStart >= 0) {
      let visible = "";
      let cursor = 0;
      while (commentStart >= 0) {
        visible += text.slice(cursor, commentStart);
        const end = text.indexOf("-->", commentStart + 4);
        if (end < 0) {
          inComment = true;
          break;
        }
        cursor = end + 3;
        commentStart = text.indexOf("<!--", cursor);
      }
      text = inComment ? visible : visible + text.slice(cursor);
    }

    const fence = text.match(FENCE_PATTERN);
    const marker = fence?.[1];
    if (marker && (marker.startsWith("~") || !fence?.[2]?.includes("`"))) {
      openFence = marker;
      lines.push({ text, kind: "fence" });
    } else if (EMPTY_FORM_FIELD_PATTERN.test(text) || EMPTY_LIST_ITEM_PATTERN.test(text)) {
      // GitHub issue forms write "_No response_" for empty optional fields, and Markdown
      // templates leave placeholders such as "1." or "-" that the author never filled in.
      lines.push({ text: "", kind: "prose" });
    } else {
      lines.push({ text, kind: /^(?: {4}|\t)/.test(text) ? "code" : "prose" });
    }
  }

  return lines;
}

function hasCodeChanges(files: ChangedFile[]): boolean {
  return files.some((file) => file.status !== "removed" &&
    SOURCE_FILE_PATTERN.test(file.filename) && !isTestPath(file.filename));
}

function hasTestChanges(files: ChangedFile[], testPathPatterns: string[]): boolean {
  return files.some((file) =>
    file.status !== "removed" && (isTestPath(file.filename) || matchesAny(file.filename, testPathPatterns))
  );
}

function isTestPath(filename: string): boolean {
  return /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[cm]?[jt]sx?$/i.test(filename) ||
    /_test\.(go|py|rs|exs?)$|(^|\/)test_[^/]+\.py$|_spec\.rb$/i.test(filename) ||
    // JVM, .NET, and Swift conventions are case-sensitive: FooTest.java, FooTests.cs, FooSpec.kt.
    /[a-z0-9](Test|Tests|Spec|IT)\.(java|kt|kts|scala|groovy|cs|fs|vb|swift)$/.test(filename);
}

function matchesAny(filename: string, patterns: string[]): boolean {
  return patterns.some((pattern) => minimatch(filename, pattern, { dot: true }));
}

function matchesAnyRegex(value: string, patterns: string[]): boolean {
  return matchesAnyConfiguredRegex(value, patterns);
}
