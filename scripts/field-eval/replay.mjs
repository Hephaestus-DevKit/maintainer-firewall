#!/usr/bin/env node
// Replays collected issues and pull requests through the deterministic rule engine and
// scores the findings against what maintainers actually did.
//
// Usage: npm run build && node scripts/field-eval/replay.mjs [--data DIR] [--out FILE] [--config FILE]
//
// Ground truth comes from maintainer actions, so it is a proxy:
// - needs info: a label such as "needs reproduction" or "info-needed" was added by
//   someone other than the author.
// - ready: no needs-info label, not a duplicate, and either closed as completed or
//   labeled by a maintainer with a non-triage label.
// - duplicate: a duplicate label, a "marked as duplicate" event, or the DUPLICATE close reason.
// - security: a security label.
// - tests requested: a maintainer review or comment on a pull request asks for tests.
// Items that match neither side of a question are left out of that question's score.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { analyzeSubject } from "../../lib/src/rules.js";
import { mergeConfig } from "../../lib/src/config.js";
import { applyFindingPolicy } from "../../lib/src/finding-policy.js";
import { createReviewSummary } from "../../lib/src/review.js";
import { jaccardSimilarity } from "../../lib/src/text.js";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const dataDir = option("data", ".field-eval/data");
const outFile = option("out", ".field-eval/results.json");
const configFile = option("config");
const config = mergeConfig(configFile ? JSON.parse(readFileSync(configFile, "utf8")) : {});

const MAINTAINER = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const NEEDS_INFO_LABEL =
  /(?:needs?|awaiting|waiting|more)[\s:_/-]*(?:more[\s_-]*)?(?:info|information|repro|reproduction|feedback|author|user[\s_-]*input|response|details|clarification)|info[\s_-]*needed|more[\s_-]*info|incomplete|cannot[\s_-]*reproduce|can'?t[\s_-]*reproduce|not[\s_-]*reproducible|unable[\s_-]*to[\s_-]*reproduce/i;
const DUPLICATE_LABEL = /duplicate|\bdupe\b/i;
const SECURITY_LABEL = /security/i;
const TRIAGE_LABEL = /triage|pending|new|unconfirmed|needs?[\s_-]|awaiting|waiting|stale|duplicate|invalid|won'?t|wontfix|not planned|question|info/i;
const TESTS_REQUEST =
  /\b(?:add|adding|write|writing|include|including|need|needs|missing|please)\b[^.\n]{0,40}\btests?\b|\btest[\s-]?(?:case|cases|coverage)\b|\bunit[\s-]?tests?\b|\bregression[\s-]?tests?\b|\bcan you\b[^.\n]{0,40}\btests?\b/i;

const STATUS = { ADDED: "added", MODIFIED: "modified", DELETED: "removed", RENAMED: "renamed", COPIED: "copied", CHANGED: "changed" };

function labelEvents(item) {
  return (item.timelineItems?.nodes ?? []).filter((event) => event.__typename === "LabeledEvent" && event.label);
}

// Labels present when the item was opened: issue forms and auto-labelers apply them within seconds.
function labelsAtOpen(item) {
  const opened = Date.parse(item.createdAt);
  return [...new Set(labelEvents(item)
    .filter((event) => Date.parse(event.createdAt) - opened <= 120_000)
    .map((event) => event.label.name))];
}

function everLabeled(item, pattern, { excludeAuthor = false } = {}) {
  return labelEvents(item).some((event) =>
    pattern.test(event.label.name) && !(excludeAuthor && event.actor?.login && event.actor.login === item.author?.login));
}

function maintainerLabeled(item) {
  const author = item.author?.login;
  return labelEvents(item).some((event) => event.actor?.login && event.actor.login !== author && !/\[bot\]$|bot$/i.test(event.actor.login) && !TRIAGE_LABEL.test(event.label.name));
}

function isDuplicate(item) {
  return everLabeled(item, DUPLICATE_LABEL) ||
    item.stateReason === "DUPLICATE" ||
    (item.timelineItems?.nodes ?? []).some((event) => event.__typename === "MarkedAsDuplicateEvent" || (event.__typename === "ClosedEvent" && event.stateReason === "DUPLICATE"));
}

const INFO_REQUEST =
  /\b(?:can|could|would) you\b[^.?\n]{0,80}\b(?:provide|share|add|include|attach|post|send|upload|try|check|confirm|clarify)\b|\bplease\b[^.?\n]{0,40}\b(?:provide|share|attach|include|post|upload)\b|\bminimal\s+(?:repro|reproduction|example)\b|\b(?:steps|way) to reproduce\b|\bwhich version\b|\bwhat version\b|\bmore (?:info|information|details|context)\b|\bcan'?t reproduce\b|\bunable to reproduce\b|\bnot able to reproduce\b/i;

// The first maintainer reply asks the author for more information.
function askedForInfo(item) {
  const author = item.author?.login;
  const first = (item.comments?.nodes ?? []).find((comment) =>
    MAINTAINER.has(comment.authorAssociation) && comment.author?.login !== author && !/\[bot\]$/i.test(comment.author?.login ?? ""));
  return Boolean(first && INFO_REQUEST.test(first.body ?? ""));
}

function issueTruth(item) {
  const spam = everLabeled(item, /spam|invalid/i);
  const needsInfoLabel = everLabeled(item, NEEDS_INFO_LABEL, { excludeAuthor: true });
  const needsInfo = needsInfoLabel || askedForInfo(item);
  const duplicate = isDuplicate(item);
  const ready = !needsInfo && !duplicate && (item.stateReason === "COMPLETED" || maintainerLabeled(item));
  return {
    spam,
    needsInfoLabel: spam ? null : needsInfoLabel ? true : ready ? false : null,
    needsInfo: spam ? null : needsInfo ? true : ready ? false : null,
    duplicate,
    security: everLabeled(item, SECURITY_LABEL)
  };
}

function prTruth(item) {
  const texts = [
    ...(item.reviews?.nodes ?? []).filter((review) => MAINTAINER.has(review.authorAssociation) && review.author?.login !== item.author?.login).map((review) => review.body ?? ""),
    ...(item.comments?.nodes ?? []).filter((comment) => MAINTAINER.has(comment.authorAssociation) && comment.author?.login !== item.author?.login).map((comment) => comment.body ?? "")
  ];
  return {
    testsRequested: texts.some((text) => TESTS_REQUEST.test(text)),
    merged: Boolean(item.merged),
    maintainerAuthor: MAINTAINER.has(item.authorAssociation)
  };
}

function issueSubject(item, earlier) {
  const candidates = earlier
    .map((other) => ({ number: other.number, title: other.title, url: other.url, similarity: jaccardSimilarity(item.title, other.title) }))
    .filter((candidate) => candidate.similarity * 100 >= config.issue.duplicateMinSimilarityPercent)
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, config.issue.duplicateSearchLimit);
  return {
    kind: "issue",
    number: item.number,
    title: item.title,
    body: item.body ?? "",
    author: item.author?.login ?? "ghost",
    labels: labelsAtOpen(item),
    htmlUrl: item.url,
    authorAssociation: item.authorAssociation,
    duplicateCandidates: candidates,
    duplicateSearchComplete: true
  };
}

function prSubject(item) {
  const files = (item.files?.nodes ?? []).map((file) => ({
    filename: file.path,
    status: STATUS[file.changeType] ?? "modified",
    additions: file.additions,
    deletions: file.deletions,
    changes: file.additions + file.deletions
  }));
  return {
    kind: "pull_request",
    number: item.number,
    title: item.title,
    body: item.body ?? "",
    author: item.author?.login ?? "ghost",
    labels: labelsAtOpen(item),
    htmlUrl: item.url,
    draft: Boolean(item.isDraft),
    authorAssociation: item.authorAssociation,
    baseRef: item.baseRefName ?? "",
    headRef: item.headRefName ?? "",
    changedFiles: files,
    changedFilesComplete: files.length >= (item.changedFiles ?? files.length),
    linkedIssueCount: item.closingIssuesReferences?.totalCount ?? 0,
    changeTotals: { fileCount: item.changedFiles ?? files.length, totalChanges: (item.additions ?? 0) + (item.deletions ?? 0) }
  };
}

function review(subject) {
  const findings = applyFindingPolicy(analyzeSubject(subject, config), config);
  const summary = createReviewSummary(subject, findings, config);
  return { findings: findings.map((finding) => ({ id: finding.id, severity: finding.severity })), outcome: summary.outcome };
}

const records = [];
for (const file of readdirSync(dataDir).filter((name) => name.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(join(dataDir, file), "utf8"));
  const issues = [...data.issues].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  issues.forEach((item, index) => {
    const subject = issueSubject(item, issues.slice(0, index));
    records.push({ repo: data.repo, kind: "issue", number: item.number, url: item.url, title: item.title, labelsAtOpen: subject.labels, ...review(subject), truth: issueTruth(item) });
  });
  for (const item of data.pullRequests) {
    const subject = prSubject(item);
    records.push({ repo: data.repo, kind: "pull_request", number: item.number, url: item.url, title: item.title, ...review(subject), truth: prTruth(item) });
  }
}

const has = (record, id) => record.findings.some((finding) => finding.id === id);
const pct = (value) => (Number.isFinite(value) ? `${(value * 100).toFixed(0)}%` : "n/a");

function confusion(items, predicted, actual) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const item of items) {
    const truth = actual(item);
    if (truth === null || truth === undefined) continue;
    const guess = predicted(item);
    if (guess && truth) tp += 1; else if (guess) fp += 1; else if (truth) fn += 1; else tn += 1;
  }
  return { tp, fp, fn, tn, n: tp + fp + fn + tn, precision: tp / (tp + fp), recall: tp / (tp + fn), flagRateOnNegatives: fp / (fp + tn) };
}

function row(name, c) {
  return `| ${name} | ${c.n} | ${c.tp} | ${c.fp} | ${c.fn} | ${c.tn} | ${pct(c.precision)} | ${pct(c.recall)} | ${pct(c.flagRateOnNegatives)} |`;
}

const repos = [...new Set(records.map((record) => record.repo))];
const lines = ["# Field evaluation", "", `Records: ${records.length} (${repos.join(", ")})`, ""];
const header = "| Scope | Scored | TP | FP | FN | TN | Precision | Recall | Flag rate on negatives |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |";

const issues = records.filter((record) => record.kind === "issue");
const prs = records.filter((record) => record.kind === "pull_request");

lines.push("## Issues: needs_info outcome vs maintainer asked for info (label or first maintainer reply)", "", header);
for (const repo of [...repos, "all"]) {
  const scope = issues.filter((record) => repo === "all" || record.repo === repo);
  lines.push(row(repo, confusion(scope, (record) => record.outcome === "needs_info", (record) => record.truth.needsInfo)));
}

lines.push("", "## Issues: needs_info outcome vs needs-info label only", "", header);
lines.push(row("all", confusion(issues, (record) => record.outcome === "needs_info", (record) => record.truth.needsInfoLabel)));

lines.push("", "## Issues: individual findings vs maintainer asked for info (all repos)", "", header);
for (const id of ["issue.body.too_short", "issue.reproduction.missing", "issue.environment.missing", "issue.required_sections.missing"]) {
  lines.push(row(id, confusion(issues, (record) => has(record, id), (record) => record.truth.needsInfo)));
}

lines.push("", "## Issues: other signals (all repos)", "", header);
lines.push(row("issue.duplicate.possible vs duplicate", confusion(issues, (record) => has(record, "issue.duplicate.possible"), (record) => record.truth.duplicate)));
lines.push(row("content.security_report.possible vs security label", confusion(issues, (record) => has(record, "content.security_report.possible"), (record) => record.truth.security)));

const spam = issues.filter((record) => record.truth.spam);
lines.push("", `Spam or invalid issues (excluded above): ${spam.length}, of which ${spam.filter((record) => record.outcome === "needs_info").length} got needs_info.`);

lines.push("", "## Pull requests: pr.tests.missing vs maintainer asked for tests", "", header);
for (const repo of [...repos, "all"]) {
  const scope = prs.filter((record) => repo === "all" || record.repo === repo);
  lines.push(row(repo, confusion(scope, (record) => has(record, "pr.tests.missing"), (record) => record.truth.testsRequested)));
}

lines.push("", "## Outcome distribution", "", "| Repo | Kind | Author | N | ready | needs_info | needs_tests | needs_maintainer_review | possible_duplicate | blocked |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
for (const repo of repos) {
  for (const [kind, author] of [["issue", "all"], ["pull_request", "maintainer"], ["pull_request", "external"]]) {
    const scope = records.filter((record) => record.repo === repo && record.kind === kind &&
      (author === "all" || (author === "maintainer") === record.truth.maintainerAuthor));
    const count = (outcome) => scope.filter((record) => record.outcome === outcome).length;
    lines.push(`| ${repo} | ${kind} | ${author} | ${scope.length} | ${count("ready")} | ${count("needs_info")} | ${count("needs_tests")} | ${count("needs_maintainer_review")} | ${count("possible_duplicate")} | ${count("blocked")} |`);
  }
}

lines.push("", "## Finding firing rates", "", "| Finding | Issues | Pull requests |", "| --- | --- | --- |");
const ids = [...new Set(records.flatMap((record) => record.findings.map((finding) => finding.id)))].sort();
for (const id of ids) {
  lines.push(`| ${id} | ${pct(issues.filter((record) => has(record, id)).length / issues.length)} | ${pct(prs.filter((record) => has(record, id)).length / prs.length)} |`);
}

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(records, null, 2));
writeFileSync(outFile.replace(/\.json$/, ".md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
console.log(`\nWrote ${outFile} and ${outFile.replace(/\.json$/, ".md")}.`);
