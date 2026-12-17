import { describe, expect, it } from "vitest";
import { defaultConfig } from "../src/config.js";
import { getSkipDecision, getSkipReason, hasPossibleSecret, skipAllowsLabelCleanup } from "../src/ignore.js";
import type { PullRequestSubject } from "../src/types.js";

const subject: PullRequestSubject = {
  kind: "pull_request",
  number: 7,
  title: "Bump dependency",
  body: "Automated dependency update.",
  author: "dependabot[bot]",
  labels: [],
  htmlUrl: "https://github.com/example/repo/pull/7",
  draft: false,
  baseRef: "main",
  headRef: "dependabot/npm/pkg",
  changedFiles: []
};

describe("getSkipReason", () => {
  it("skips known automation authors by default", () => {
    expect(getSkipReason(subject, defaultConfig)).toContain("dependabot[bot]");
  });

  it("skips the configured skip label by default", () => {
    expect(getSkipReason({
      ...subject,
      author: "contributor",
      labels: ["skip-firewall"]
    }, defaultConfig)).toContain("skip-firewall");
  });

  it("does not skip contributor titles by default", () => {
    expect(getSkipReason({
      ...subject,
      author: "contributor",
      title: "[skip firewall] update workflow"
    }, defaultConfig)).toBeNull();
  });

  it("detects possible secrets so ignore rules cannot hide them", () => {
    const token = ["ghp_", "A".repeat(36)].join("");
    const leaked = { ...subject, labels: ["skip-firewall"], body: `Leaked ${token}` };
    expect(getSkipReason(leaked, defaultConfig)).toContain("dependabot[bot]");
    expect(hasPossibleSecret(leaked, defaultConfig)).toBe(true);
    expect(hasPossibleSecret(subject, defaultConfig)).toBe(false);
  });

  it("does not report possible secrets when security checks are disabled", () => {
    const token = ["ghp_", "A".repeat(36)].join("");
    expect(hasPossibleSecret({
      ...subject,
      body: `Leaked ${token}`
    }, {
      ...defaultConfig,
      security: { ...defaultConfig.security, enabled: false }
    })).toBe(false);
  });

  it("keeps managed labels when a contributor-controlled title causes the skip", () => {
    const config = {
      ...defaultConfig,
      ignore: { ...defaultConfig.ignore, titlePatterns: ["^\\[skip firewall\\]"] }
    };
    const titleSkip = getSkipDecision({
      ...subject,
      author: "contributor",
      title: "[skip firewall] update workflow"
    }, config);
    const labelSkip = getSkipDecision({
      ...subject,
      author: "contributor",
      labels: ["skip-firewall"]
    }, config);
    const authorSkip = getSkipDecision(subject, config);

    expect(titleSkip?.source).toBe("title");
    expect(titleSkip && skipAllowsLabelCleanup(titleSkip)).toBe(false);
    expect(labelSkip && skipAllowsLabelCleanup(labelSkip)).toBe(true);
    expect(authorSkip && skipAllowsLabelCleanup(authorSkip)).toBe(true);
  });

  it("ignores unsafe title regex patterns", () => {
    expect(getSkipReason({
      ...subject,
      author: "contributor",
      title: "aaaaaaaaaaaaaaaaaaaa"
    }, {
      ...defaultConfig,
      ignore: {
        ...defaultConfig.ignore,
        titlePatterns: [unsafeNestedQuantifierPattern()]
      }
    })).toBeNull();
  });
});

function unsafeNestedQuantifierPattern(): string {
  return ["(", "a", "+", ")", "+", "$"].join("");
}
