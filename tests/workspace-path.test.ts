import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveWorkspacePath } from "../src/workspace-path.js";

const workspace = resolve("/tmp/mf-workspace");

describe("resolveWorkspacePath", () => {
  it("resolves relative paths inside the workspace", () => {
    expect(resolveWorkspacePath("reports/out.json", workspace)).toBe(join(workspace, "reports", "out.json"));
    expect(resolveWorkspacePath("./a/../out.json", workspace)).toBe(join(workspace, "out.json"));
  });

  it("accepts absolute paths that stay inside the workspace", () => {
    expect(resolveWorkspacePath(join(workspace, "out.json"), workspace)).toBe(join(workspace, "out.json"));
  });

  it("rejects paths that escape the workspace", () => {
    expect(() => resolveWorkspacePath("../out.json", workspace)).toThrow("inside the workspace");
    expect(() => resolveWorkspacePath("/etc/out.json", workspace)).toThrow("inside the workspace");
    expect(() => resolveWorkspacePath(".", workspace)).toThrow("inside the workspace");
  });

  it("allows names that only start with two dots", () => {
    expect(resolveWorkspacePath("..report.json", workspace)).toBe(join(workspace, "..report.json"));
  });
});
