import type { GitHubIssueRef } from "@codeden/contracts";
import { ServiceError } from "../errors";
import type { GithubService } from "../github/github-service";
import { matchesSplitChild } from "./split-markers";

/** An issue that may already have been created before the response or local write was lost. */
export interface SplitIssueLookup {
  parent: number;
  marker: string;
  author: string;
  since: string;
}

export async function findSplitChild(
  github: GithubService,
  projectId: string,
  lookup: SplitIssueLookup,
): Promise<GitHubIssueRef | null> {
  const { owner, repo } = github.githubRepo(projectId);
  return github.client.run(async (o) => {
    const issues = o.paginate.iterator(o.rest.issues.listForRepo, {
      owner,
      repo,
      creator: lookup.author,
      since: lookup.since,
      state: "all",
      per_page: 100,
    });
    let found: GitHubIssueRef | null = null;
    for await (const page of issues) {
      for (const issue of page.data) {
        if (
          issue.number <= lookup.parent ||
          issue.pull_request ||
          issue.user?.login.toLowerCase() !== lookup.author.toLowerCase() ||
          !matchesSplitChild(issue.body, lookup.marker)
        )
          continue;
        if (found)
          throw new Error(
            `Multiple GitHub issues match this split child (#${found.number} and #${issue.number})`,
          );
        found = { number: issue.number, url: issue.html_url, title: issue.title };
      }
    }
    return found;
  });
}

/** Attach the child through GitHub's native sub-issue relationship, without reparenting it. */
export async function linkSplitChild(
  github: GithubService,
  projectId: string,
  parent: number,
  child: number,
  canWrite: () => boolean,
): Promise<boolean> {
  const { owner, repo } = github.githubRepo(projectId);
  const params = { owner, repo, issue_number: child };
  const existing = await github.client
    .run(async (o) => (await o.rest.issues.getParent(params)).data)
    .catch((error: unknown) => {
      if (error instanceof ServiceError && error.code === "github_not_found") return null;
      throw error;
    });
  if (
    existing?.number === parent &&
    new URL(existing.repository_url).pathname
      .toLowerCase()
      .endsWith(`/repos/${owner}/${repo}`.toLowerCase())
  )
    return true;
  if (existing !== null) {
    throw new Error(
      `Child issue #${child} already belongs to another parent (${existing.html_url})`,
    );
  }
  const childId = await github.client.run(async (o) => (await o.rest.issues.get(params)).data.id);
  return github.client.run(async (o) => {
    if (!canWrite()) return false;
    await o.rest.issues.addSubIssue({
      owner,
      repo,
      issue_number: parent,
      sub_issue_id: childId,
      replace_parent: false,
    });
    return true;
  });
}

export async function completeSplitParent(
  github: GithubService,
  projectId: string,
  number: number,
  canWrite: () => boolean,
): Promise<boolean> {
  const { owner, repo } = github.githubRepo(projectId);
  const params = { owner, repo, issue_number: number };
  const complete = await github.client.run(async (o) => {
    const { data } = await o.rest.issues.get(params);
    if (data.state === "closed") return true;
    if (!canWrite()) return false;
    await o.rest.issues.update({ ...params, state: "closed", state_reason: "completed" });
    return true;
  });
  if (complete) github.sync.soon(projectId);
  return complete;
}
