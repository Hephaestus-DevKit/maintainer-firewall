import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  inputs: {} as Record<string, string>,
  outputs: {} as Record<string, string>,
  warnings: [] as string[],
  failures: [] as string[],
  summaries: [] as string[],
  context: {} as Record<string, unknown>,
  octokit: {} as Record<string, unknown>
}));

vi.mock("@actions/core", () => ({
  getInput: (name: string) => state.inputs[name] ?? "",
  setSecret: vi.fn(),
  info: vi.fn(),
  notice: vi.fn(),
  error: vi.fn(),
  warning: (message: string) => {
    state.warnings.push(message);
  },
  setFailed: (message: string) => {
    state.failures.push(message);
  },
  setOutput: (name: string, value: string) => {
    state.outputs[name] = value;
  },
  summary: {
    addRaw(text: string) {
      state.summaries.push(text);
      return { write: async () => undefined };
    }
  }
}));

vi.mock("@actions/github", () => ({
  get context() {
    return state.context;
  },
  getOctokit: () => state.octokit
}));

const { run } = await import("../src/main.js");

interface FakeOptions {
  config?: string;
  comments?: Array<{ id: number; body: string; user: { id: number; login: string } }>;
  addLabelsError?: Error;
}

function notFound(): Error {
  return Object.assign(new Error("Not Found"), { status: 404 });
}

function fakeOctokit(options: FakeOptions = {}) {
  return {
    paginate: vi.fn(async () => [
      { filename: "src/parser.ts", status: "modified", additions: 5, deletions: 1, changes: 6 },
      { filename: "src/parser.test.ts", status: "modified", additions: 10, deletions: 0, changes: 10 }
    ]),
    graphql: vi.fn(async () => ({ viewer: { databaseId: 41898282, login: "github-actions[bot]" } })),
    rest: {
      pulls: { listFiles: vi.fn() },
      repos: {
        getContent: vi.fn(async ({ path }: { path: string }) => {
          if (path === ".maintainer-firewall.yml" && options.config !== undefined) {
            return { data: { type: "file", content: Buffer.from(options.config).toString("base64") } };
          }
          throw notFound();
        })
      },
      search: {
        issuesAndPullRequests: vi.fn(async () => ({ data: { items: [], incomplete_results: false } }))
      },
      issues: {
        addLabels: vi.fn(async () => {
          if (options.addLabelsError) {
            throw options.addLabelsError;
          }
          return {};
        }),
        removeLabel: vi.fn(async () => ({})),
        getLabel: vi.fn(async () => ({})),
        createLabel: vi.fn(async () => ({})),
        createComment: vi.fn(async () => ({})),
        updateComment: vi.fn(async () => ({})),
        listComments: vi.fn(async () => ({ data: options.comments ?? [] }))
      }
    }
  };
}

type FakeOctokit = ReturnType<typeof fakeOctokit>;

function pullRequestEvent(overrides: Record<string, unknown> = {}) {
  return {
    eventName: "pull_request_target",
    repo: { owner: "octo", repo: "repo" },
    ref: "refs/heads/main",
    payload: {
      pull_request: {
        number: 7,
        title: "Fix parser crash on empty input",
        body: "This fixes a crash in the parser when the input is empty. The approach adds an early return and a regression test. Tested locally with npm test.",
        html_url: "https://github.com/octo/repo/pull/7",
        draft: false,
        changed_files: 2,
        additions: 15,
        deletions: 1,
        labels: [],
        user: { login: "contributor" },
        base: { ref: "main", sha: "base-sha" },
        head: { ref: "fix" },
        ...overrides
      }
    }
  };
}

function setup(context: Record<string, unknown>, options: FakeOptions = {}, inputs: Record<string, string> = {}): FakeOctokit {
  const octokit = fakeOctokit(options);
  state.context = context;
  state.octokit = octokit;
  state.inputs = { "github-token": "token", ...inputs };
  return octokit;
}

beforeEach(() => {
  state.outputs = {};
  state.warnings = [];
  state.failures = [];
  state.summaries = [];
  vi.stubEnv("OPENAI_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("run", () => {
  it("stays quiet for a notice-only pull request by default", async () => {
    const octokit = setup(pullRequestEvent());

    await run();

    expect(state.outputs.outcome).toBe("ready");
    expect(state.outputs.labels).toBe("");
    expect(octokit.rest.issues.addLabels).not.toHaveBeenCalled();
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
    expect(state.failures).toEqual([]);
    expect(state.summaries.join("\n")).toContain("pr.linked_issue.missing");
  });

  it("refreshes an earlier report when a run no longer needs a comment", async () => {
    const octokit = setup(pullRequestEvent(), {
      comments: [{
        id: 99,
        body: "<!-- maintainer-firewall:report -->\nold report",
        user: { id: 41898282, login: "github-actions[bot]" }
      }]
    });

    await run();

    expect(octokit.rest.issues.updateComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 99 }));
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("labels and comments when warning findings exist", async () => {
    const octokit = setup(pullRequestEvent({ body: "Short." }));

    await run();

    expect(state.outputs.outcome).toBe("needs_info");
    expect(octokit.rest.issues.addLabels).toHaveBeenCalledWith(expect.objectContaining({ labels: ["needs-info"] }));
    expect(octokit.rest.issues.createComment).toHaveBeenCalledTimes(1);
  });

  it("skips label calls when the desired labels are already present", async () => {
    const octokit = setup(pullRequestEvent({ body: "Short.", labels: [{ name: "Needs-Info" }] }));

    await run();

    expect(state.outputs.labels).toBe("needs-info");
    expect(octokit.rest.issues.getLabel).not.toHaveBeenCalled();
    expect(octokit.rest.issues.addLabels).not.toHaveBeenCalled();
    expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled();
  });

  it("writes nothing to GitHub in dry-run mode", async () => {
    const octokit = setup(pullRequestEvent({ body: "Short.", labels: [{ name: "needs-tests" }] }), {}, { "dry-run": "true" });

    await run();

    expect(state.outputs.outcome).toBe("needs_info");
    expect(octokit.rest.issues.addLabels).not.toHaveBeenCalled();
    expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled();
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("fails only on deterministic warning findings when fail-on-findings is enabled", async () => {
    setup(pullRequestEvent({ body: "Short." }), {}, { "fail-on-findings": "true" });
    await run();
    expect(state.failures).toEqual(["Maintainer Firewall produced warning or error findings."]);

    state.failures = [];
    setup(pullRequestEvent(), {}, { "fail-on-findings": "true" });
    await run();
    expect(state.failures).toEqual([]);
  });

  it("keeps going and reports a runtime warning when a label write fails", async () => {
    const octokit = setup(pullRequestEvent({ body: "Short." }), { addLabelsError: new Error("Resource not accessible") });

    await run();

    expect(JSON.parse(state.outputs["runtime-warnings"] ?? "[]")).toEqual([
      "Could not apply labels: Resource not accessible"
    ]);
    expect(octokit.rest.issues.createComment).toHaveBeenCalledTimes(1);
    expect(state.failures).toEqual([]);
  });

  it("does not let a contributor title skip remove maintainer labels", async () => {
    const octokit = setup(
      pullRequestEvent({ title: "[skip firewall] update workflow", labels: [{ name: "security-review" }] }),
      { config: "version: 1\nignore:\n  titlePatterns:\n    - \"^\\\\[skip firewall\\\\]\"\n" }
    );

    await run();

    expect(state.outputs.skipped).toBe("true");
    expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled();
  });

  it("removes stale managed labels when a maintainer skip label is present", async () => {
    const octokit = setup(pullRequestEvent({ labels: [{ name: "skip-firewall" }, { name: "security-review" }] }));

    await run();

    expect(state.outputs.skipped).toBe("true");
    expect(octokit.rest.issues.removeLabel).toHaveBeenCalledWith(expect.objectContaining({ name: "security-review" }));
  });

  it("analyzes a possible secret even when an ignore label is present", async () => {
    const token = ["ghp_", "A".repeat(36)].join("");
    const octokit = setup(
      pullRequestEvent({ body: `Leaked ${token}`, labels: [{ name: "skip-firewall" }, { name: "needs-tests" }] }),
      {},
      { "fail-on-findings": "true", "report-json-path": "" }
    );

    await run();

    expect(state.outputs.skipped).toBe("false");
    expect(state.outputs.outcome).toBe("blocked");
    expect(state.outputs["findings-count"]).toBe("1");
    expect(state.outputs.labels).toBe("security-review");
    expect(octokit.rest.issues.removeLabel).not.toHaveBeenCalled();
    const comment = octokit.rest.issues.createComment.mock.calls[0]?.[0] as { body: string } | undefined;
    expect(comment?.body).toContain("content.secret.possible");
    expect(comment?.body).not.toContain("Checks that passed");
    expect(comment?.body).not.toContain(token);
    expect(state.failures).toHaveLength(1);
  });

  it("gives an ignored bot author only the secret review", async () => {
    const token = ["ghp_", "A".repeat(36)].join("");
    setup(pullRequestEvent({ body: `Release notes mention ${token}`, user: { login: "dependabot[bot]" } }));

    await run();

    expect(state.outputs.skipped).toBe("false");
    expect(state.outputs["findings-count"]).toBe("1");
  });

  it("posts AI findings without mentions and never fails the workflow because of them", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        output_text: JSON.stringify({
          findings: [{
            id: "scope",
            severity: "error",
            title: "Escalate to @org/security",
            details: "See `x @alice` and ![p](https://t.example/p.png).",
            suggestion: "Ask @bob.",
            label: "maintainerReview"
          }]
        })
      })
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const octokit = setup(
        pullRequestEvent({ body: "This fixes a crash in the parser when the input is empty. Fixes #3. The approach adds an early return. Tested locally with npm test and a new regression case." }),
        { config: "version: 1\nai:\n  enabled: true\n" },
        { "fail-on-findings": "true" }
      );

      await run();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(state.outputs.outcome).toBe("needs_maintainer_review");
      expect(state.failures).toEqual([]);
      const body = octokit.rest.issues.createComment.mock.calls[0]?.[0] as { body: string } | undefined;
      expect(body?.body).toContain("`@org/security`");
      expect(body?.body).toContain("`@alice`");
      expect(body?.body).toContain("Ask `@bob`.");
      expect(body?.body).not.toMatch(/(^|[^`])@(alice|bob|org\/security)\b/m);
      expect(body?.body).not.toContain("https://t.example");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("skips unsupported events without writing comments", async () => {
    const octokit = setup({ eventName: "push", repo: { owner: "octo", repo: "repo" }, ref: "refs/heads/main", payload: {} });

    await run();

    expect(state.outputs.skipped).toBe("true");
    expect(state.outputs["skip-reason"]).toBe("event push is not handled");
    expect(octokit.rest.issues.createComment).not.toHaveBeenCalled();
  });

  it("writes JSON reports inside the workspace and refuses paths outside it", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "maintainer-firewall-main-"));
    vi.stubEnv("GITHUB_WORKSPACE", workspace);
    try {
      setup(pullRequestEvent(), {}, { "report-json-path": "out/report.json", "effective-config-json-path": "../escape.json" });

      await run();

      const report = JSON.parse(await readFile(join(workspace, "out", "report.json"), "utf8")) as { summary: { outcome: string } };
      expect(report.summary.outcome).toBe("ready");
      expect(state.outputs["runtime-warnings"]).toContain("must be a file path inside the workspace");
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
