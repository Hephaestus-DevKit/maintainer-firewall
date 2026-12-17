import { describe, expect, it } from "vitest";
import { defaultConfig } from "../src/config.js";
import { labelsForFindings, staleManagedLabels } from "../src/labels.js";
import type { Finding, IssueSubject, PullRequestSubject } from "../src/types.js";

const finding: Finding = {
  id: "pr.tests.missing",
  severity: "warning",
  title: "Code changed without test changes",
  details: "No tests changed.",
  label: "needsTests",
  source: "rule"
};

describe("labels", () => {
  it("maps findings to configured labels", () => {
    expect(labelsForFindings([finding], defaultConfig)).toEqual(["needs-tests"]);
  });

  it("labels missing info only when a warning or error requires it", () => {
    const notice: Finding = { ...finding, id: "pr.linked_issue.missing", severity: "notice", label: "needsInfo" };
    expect(labelsForFindings([notice], defaultConfig)).toEqual([]);
    expect(labelsForFindings([{ ...notice, severity: "warning" }], defaultConfig)).toEqual(["needs-info"]);
    expect(labelsForFindings([{ ...finding, severity: "notice", label: "securityReview" }], defaultConfig))
      .toEqual(["security-review"]);
  });

  it("returns no labels when labeling is disabled", () => {
    expect(labelsForFindings([finding], {
      ...defaultConfig,
      labeling: {
        ...defaultConfig.labeling,
        enabled: false
      }
    })).toEqual([]);
  });

  it("computes stale managed labels", () => {
    expect(staleManagedLabels(["needs-info", "needs-tests", "external"], ["needs-tests"], defaultConfig)).toEqual(["needs-info"]);
  });

  it("cleans independent labels while retaining labels tied to missing GitHub data", () => {
    const issue: IssueSubject = {
      kind: "issue", number: 1, title: "", body: "", author: "", htmlUrl: "", labels: [],
      duplicateCandidates: [], duplicateSearchComplete: false
    };
    const pr: PullRequestSubject = {
      kind: "pull_request", number: 2, title: "", body: "", author: "", htmlUrl: "", labels: [],
      draft: false, baseRef: "main", headRef: "feature", changedFiles: [], changedFilesComplete: false
    };

    expect(staleManagedLabels(["needs-info", "possible-duplicate"], [], defaultConfig, issue)).toEqual(["needs-info"]);
    expect(staleManagedLabels(["needs-info", "needs-tests", "large-scope", "security-review"], [], defaultConfig, pr))
      .toEqual(["needs-info"]);
  });

  it("cleans a stale large-scope label when pull request totals are known", () => {
    const pr: PullRequestSubject = {
      kind: "pull_request", number: 3, title: "", body: "", author: "", htmlUrl: "", labels: [],
      draft: false, baseRef: "main", headRef: "feature", changedFiles: [], changedFilesComplete: false,
      changeTotals: { fileCount: 3200, totalChanges: 120 }
    };

    expect(staleManagedLabels(["large-scope", "needs-tests"], [], defaultConfig, pr)).toEqual(["large-scope"]);
  });

  it("matches managed labels case-insensitively and keeps the existing spelling", () => {
    expect(staleManagedLabels(["Needs-Info", "Needs-Tests", "External"], ["needs-tests"], defaultConfig))
      .toEqual(["Needs-Info"]);
  });

  it("does not compute stale labels when cleanup is disabled", () => {
    expect(staleManagedLabels(["needs-info"], [], {
      ...defaultConfig,
      labeling: {
        ...defaultConfig.labeling,
        removeStale: false
      }
    })).toEqual([]);
  });
});
