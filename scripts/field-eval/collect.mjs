#!/usr/bin/env node
// Collects historical issues and pull requests from public repositories for offline
// field evaluation. Output stays local (.field-eval/ is gitignored) because it contains
// third-party text.
//
// Usage: node scripts/field-eval/collect.mjs owner/repo [owner/repo...]
//   --issues N        issues per repository (default 300)
//   --prs N           pull requests per repository (default 200)
//   --from YYYY-MM-DD created on or after (default 2026-07-01)
//   --to YYYY-MM-DD   created on or before (default 2026-11-15)
//   --out DIR         output directory (default .field-eval/data)

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const repos = args.filter((arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"));
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const issueLimit = Number(option("issues", 300));
const prLimit = Number(option("prs", 200));
const from = option("from", "2026-07-01");
const to = option("to", "2026-11-15");
const outDir = option("out", ".field-eval/data");

if (repos.length === 0) {
  console.error("Usage: node scripts/field-eval/collect.mjs owner/repo [...]");
  process.exit(1);
}

const token = process.env.GITHUB_TOKEN || execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();

const TIMELINE = `timelineItems(first: 40, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, MARKED_AS_DUPLICATE_EVENT, CLOSED_EVENT]) {
  nodes {
    __typename
    ... on LabeledEvent { createdAt label { name } actor { login } }
    ... on UnlabeledEvent { createdAt label { name } actor { login } }
    ... on MarkedAsDuplicateEvent { createdAt }
    ... on ClosedEvent { createdAt stateReason }
  }
}`;

const COMMENTS = `comments(first: 10) { nodes { authorAssociation author { login } body createdAt } }`;

const ISSUE_FIELDS = `... on Issue {
  number title body url createdAt closedAt state stateReason
  author { login } authorAssociation
  labels(first: 30) { nodes { name } }
  ${TIMELINE}
  ${COMMENTS}
}`;

const PR_FIELDS = `... on PullRequest {
  number title body url createdAt closedAt state merged isDraft
  author { login } authorAssociation
  baseRefName headRefName additions deletions changedFiles
  labels(first: 30) { nodes { name } }
  files(first: 100) { nodes { path additions deletions changeType } }
  closingIssuesReferences(first: 1) { totalCount }
  reviews(first: 15) { nodes { authorAssociation author { login } body state } }
  ${TIMELINE}
  ${COMMENTS}
}`;

async function graphql(query, variables) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { authorization: `bearer ${token}`, "content-type": "application/json", "user-agent": "maintainer-firewall-field-eval" },
      body: JSON.stringify({ query, variables })
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok && !payload.errors) {
      return payload.data;
    }
    const message = payload.errors?.map((error) => error.message).join("; ") || `HTTP ${response.status}`;
    if (attempt === 4) {
      throw new Error(message);
    }
    console.warn(`  retry ${attempt}: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
  }
}

async function search(repo, kind, limit) {
  const fields = kind === "issue" ? ISSUE_FIELDS : PR_FIELDS;
  const pageSize = kind === "issue" ? 25 : 15;
  const query = `query($q: String!, $after: String) {
    rateLimit { remaining cost }
    search(query: $q, type: ISSUE, first: ${pageSize}, after: $after) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes { ${fields} }
    }
  }`;
  const q = `repo:${repo} is:${kind === "issue" ? "issue" : "pr"} created:${from}..${to} -author:app/dependabot -author:app/renovate -author:app/github-actions sort:created-desc`;
  const items = [];
  let after = null;
  while (items.length < limit) {
    const data = await graphql(query, { q, after });
    items.push(...data.search.nodes.filter((node) => node && node.number));
    process.stdout.write(`\r  ${repo} ${kind}: ${items.length}/${Math.min(limit, data.search.issueCount)} (rate ${data.rateLimit.remaining})`);
    if (!data.search.pageInfo.hasNextPage) {
      break;
    }
    after = data.search.pageInfo.endCursor;
  }
  process.stdout.write("\n");
  return items.slice(0, limit);
}

mkdirSync(outDir, { recursive: true });
for (const repo of repos) {
  const issues = await search(repo, "issue", issueLimit);
  const pullRequests = await search(repo, "pr", prLimit);
  const file = join(outDir, `${repo.replace("/", "__")}.json`);
  writeFileSync(file, JSON.stringify({ repo, collectedAt: new Date().toISOString(), from, to, issues, pullRequests }, null, 2));
  console.log(`  wrote ${file}`);
}
