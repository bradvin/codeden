import { afterEach, describe, expect, it } from "vitest";
import { GithubFactoryPort } from "../src/services/factory/github-port";
import { splitMarker } from "../src/services/factory/split-markers";
import { createGithubEnv, type GithubEnv } from "./support/github-env";

let env: GithubEnv;
afterEach(() => env?.close());

describe("the GitHub factory port for split issues", () => {
  it("recovers a closed child beyond the first page and ignores a copied marker on a PR or another account", async () => {
    env = createGithubEnv();
    const { gh, service, githubProject } = env;
    const port = new GithubFactoryPort(service);
    const parent = gh.addIssue({ title: "Add saved searches" });
    const marker = splitMarker(parent.number, "2bbe3492-e4e5-4c2b-a2ec-54e418594a46", "api");
    const body = `Child scope\n\n${marker}`;
    const child = gh.addIssue({ title: "Saved searches API", body, state: "closed" });
    for (let i = 0; i < 100; i++) gh.addIssue();
    gh.addIssue({ body, author: "another-user" });
    gh.addPr("copied-marker", { body });

    const found = await port.findSplitChild(githubProject.id, {
      marker,
      parent: parent.number,
      since: parent.createdAt,
      author: "octo",
    });
    expect(found).toMatchObject({ number: child.number, title: child.title });
    expect(gh.requests.filter((r) => r.query.get("creator") === "octo")).toHaveLength(2);
    expect(gh.requests.some((r) => r.query.get("page") === "2")).toBe(true);
  });

  it("links by GitHub's issue ID once without moving an issue from a different parent", async () => {
    env = createGithubEnv();
    const { gh, service, githubProject } = env;
    const port = new GithubFactoryPort(service);
    const parent = gh.addIssue();
    const another = gh.addIssue();
    const child = gh.addIssue();
    const attach = (number = parent.number, canWrite = () => true) =>
      port.linkSplitChild(githubProject.id, number, child.number, canWrite);

    await expect(attach(parent.number, () => false)).resolves.toBe(false);
    await expect(attach()).resolves.toBe(true);
    await expect(attach()).resolves.toBe(true);
    await expect(attach(another.number)).rejects.toThrow("another parent");
    expect(gh.requests.filter((request) => request.path.endsWith("/sub_issues"))).toMatchObject([
      {
        method: "POST",
        path: `/repos/acme/widgets/issues/${parent.number}/sub_issues`,
        body: { sub_issue_id: child.number + 100_000, replace_parent: false },
      },
    ]);

    await port.completeSplitParent(githubProject.id, parent.number, () => false);
    await port.completeSplitParent(githubProject.id, parent.number, () => true);
    await port.completeSplitParent(githubProject.id, parent.number, () => true);
    expect(gh.requests.filter((request) => request.method === "PATCH")).toHaveLength(1);
    expect(gh.requests.find((request) => request.method === "PATCH")?.body).toEqual({
      state: "closed",
      state_reason: "completed",
    });
  });
});
