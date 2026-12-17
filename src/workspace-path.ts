import { isAbsolute, relative, resolve, sep } from "node:path";

// Report inputs are documented as workspace-relative. Resolve them against the workspace
// and refuse paths that escape it, such as "../../etc/x" or absolute paths elsewhere.
export function resolveWorkspacePath(
  input: string,
  workspace = process.env.GITHUB_WORKSPACE || process.cwd()
): string {
  const root = resolve(workspace);
  const target = resolve(root, input);
  const fromRoot = relative(root, target);
  if (!fromRoot || fromRoot.split(sep)[0] === ".." || isAbsolute(fromRoot)) {
    throw new Error(`${input} must be a file path inside the workspace.`);
  }
  return target;
}
