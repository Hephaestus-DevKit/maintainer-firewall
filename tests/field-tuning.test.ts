import { describe, expect, it } from "vitest";
import { defaultConfig } from "../src/config.js";
import { analyzeSubject } from "../src/rules.js";
import type { ChangedFile, IssueSubject, PullRequestSubject } from "../src/types.js";

// Regression tests for tuning based on replaying real issues and pull requests
// (scripts/field-eval). Each case mirrors a false-positive pattern seen in that data.

function issue(overrides: Partial<IssueSubject>): IssueSubject {
  return {
    kind: "issue",
    number: 1,
    title: "Crash when saving",
    body: "Saving a file crashes the editor every time I try it on a large project with many open tabs.",
    author: "reporter",
    labels: [],
    htmlUrl: "https://github.com/example/repo/issues/1",
    duplicateCandidates: [],
    ...overrides
  };
}

function pullRequest(overrides: Partial<PullRequestSubject>): PullRequestSubject {
  return {
    kind: "pull_request",
    number: 2,
    title: "Fix cache",
    body: "Short.",
    author: "contributor",
    labels: [],
    htmlUrl: "https://github.com/example/repo/pull/2",
    draft: false,
    baseRef: "main",
    headRef: "fix",
    changedFiles: [],
    ...overrides
  };
}

const ids = (subject: IssueSubject | PullRequestSubject, config = defaultConfig) =>
  analyzeSubject(subject, config).map((finding) => finding.id);

function file(filename: string, changes: number): ChangedFile {
  return { filename, status: "modified", additions: changes, deletions: 0, changes };
}

describe("field-tuned issue evidence", () => {
  it.each([
    "feature-request",
    "Type: Feature",
    "kind/enhancement",
    "type:docs"
  ])("treats the %s label as evidence-exempt", (label) => {
    expect(ids(issue({ labels: [label] }))).not.toContain("issue.reproduction.missing");
  });

  it("does not exempt labels that only share a prefix with an exempt label", () => {
    expect(ids(issue({ labels: ["feat: build"] }))).toContain("issue.reproduction.missing");
  });

  it("recognizes feature request templates and titles", () => {
    const template = "### Describe the feature or problem you'd like to solve\n\nAllow selecting forks owned by organizations.\n\n### Proposed solution\n\nAccept ORG:BRANCH.";
    expect(ids(issue({ body: template }))).not.toContain("issue.reproduction.missing");
    expect(ids(issue({ title: "[Feature] Add a new tab button" }))).not.toContain("issue.reproduction.missing");
    expect(ids(issue({ title: "feat(cli): support URLs" }))).not.toContain("issue.reproduction.missing");
  });

  it("skips evidence and length checks for issues filed by maintainers", () => {
    const thin = { body: "Track the release.", title: "Release 2.0" };
    expect(ids(issue({ ...thin, authorAssociation: "MEMBER" }))).toEqual([]);
    expect(ids(issue({ ...thin, authorAssociation: "CONTRIBUTOR" }))).toEqual([
      "issue.body.too_short",
      "issue.reproduction.missing",
      "issue.environment.missing"
    ]);
  });

  it("still flags maintainer issues when trusted associations are cleared", () => {
    const config = { ...defaultConfig, issue: { ...defaultConfig.issue, trustedAuthorAssociations: [] } };
    expect(ids(issue({ authorAssociation: "OWNER" }), config)).toContain("issue.reproduction.missing");
  });

  it("does not count unfilled template placeholders as evidence", () => {
    const body = [
      "It is too slow and does not do what I ask.",
      "",
      "- Extension Version:",
      "- VS Code Version:",
      "- OS Version:",
      "",
      "Steps to Reproduce:",
      "",
      "1.",
      "2."
    ].join("\n");
    expect(ids(issue({ body }))).toContain("issue.reproduction.missing");
  });

  it("keeps filled template fields as evidence", () => {
    const body = "Steps to Reproduce:\n\n1. Open a large file\n2. Press save\n\nVS Code Version: 1.146.0";
    const found = ids(issue({ body }));
    expect(found).not.toContain("issue.reproduction.missing");
    expect(found).not.toContain("issue.environment.missing");
  });
});

describe("field-tuned pull request checks", () => {
  it("ignores lockfiles and snapshots when measuring change size", () => {
    const changedFiles = [
      file("src/printer.js", 120),
      file("tests/format/__snapshots__/format.test.js.snap", 900),
      file("pnpm-lock.yaml", 600)
    ];
    const found = ids(pullRequest({ changedFiles, changeTotals: { fileCount: 3, totalChanges: 1620 } }));
    expect(found).not.toContain("pr.scope.large");
  });

  it("still flags large reviewed changes", () => {
    const changedFiles = [file("src/a.ts", 500), file("src/b.ts", 400), file("src/a.test.ts", 10)];
    expect(ids(pullRequest({ changedFiles }))).toContain("pr.scope.large");
  });

  it("falls back to GitHub totals when the file list is truncated", () => {
    const changedFiles = [file("pnpm-lock.yaml", 100)];
    const found = ids(pullRequest({
      changedFiles,
      changedFilesComplete: false,
      changeTotals: { fileCount: 400, totalChanges: 5000 }
    }));
    expect(found).toContain("pr.scope.large");
  });

  it("skips description and linked-issue requests for maintainer pull requests", () => {
    const found = ids(pullRequest({ authorAssociation: "COLLABORATOR" }));
    expect(found).not.toContain("pr.body.too_short");
    expect(found).not.toContain("pr.linked_issue.missing");
    const external = ids(pullRequest({ authorAssociation: "NONE" }));
    expect(external).toContain("pr.body.too_short");
    expect(external).toContain("pr.linked_issue.missing");
  });

  it("keeps the tests check for maintainer pull requests", () => {
    const found = ids(pullRequest({ authorAssociation: "OWNER", changedFiles: [file("src/cache.ts", 20)] }));
    expect(found).toContain("pr.tests.missing");
  });
});
