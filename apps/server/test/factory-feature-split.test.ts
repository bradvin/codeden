import { type FactoryItem, FactoryItemResponse, type FactorySplitPlan } from "@codeden/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectFactoryRoutes } from "../src/routes/factory";
import { errorResponse } from "../src/routes/validate";
import type { AppServices } from "../src/services/container";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, lastMessageTo } = factorySteps(() => env);

const api = {
  key: "api",
  title: "Store saved searches and expose the API",
  scope: "Add saved search storage, create and list endpoints.",
  acceptanceCriteria: ["A saved search is returned by the list endpoint"],
  dependsOn: [],
};
const picker = {
  key: "picker",
  title: "Add the saved-search picker",
  scope: "Build the picker, loading state and empty state using the saved-search API.",
  acceptanceCriteria: ["The picker shows an empty state when no saved searches exist"],
  dependsOn: ["api"],
};
const docs = {
  key: "docs",
  title: "Document the saved-search shortcut",
  scope: "Update the prose guide to describe the existing keyboard shortcut.",
  acceptanceCriteria: ["The guide names the saved-search shortcut"],
  dependsOn: [],
};
const split = {
  decision: "split",
  reason: "Storage and the picker each have testable outcomes.",
  // Model output can name a dependency after the child that needs it.
  children: [picker, api],
} satisfies FactorySplitPlan;

const projectId = () => env.project.id;
const feature = (author = "codeden") =>
  env.gh.openIssue({
    projectId: projectId(),
    title: "Add saved searches",
    author,
    body: "Add a picker and an API. The project has a legacy parent-only UI label.",
    labels: ["enhancement", "parent-only-ui"],
  });
const work = () => env.factory.data.items(projectId());
const forIssue = (number: number) => work().find((i) => i.issue?.number === number) as FactoryItem;
const child = (key: string) => work().find((i) => i.splitChild?.key === key) as FactoryItem;
const planCalls = (plan: FactorySplitPlan = split) =>
  vi.fn(async (system: string, prompt: string) => {
    if (system.startsWith("Plan one feature")) return JSON.stringify(plan);
    if (system.startsWith("Classify each scoped child")) {
      expect(prompt).not.toContain("parent-only");
      return JSON.stringify({
        children: [
          { key: "api", labels: [] },
          { key: "picker", labels: ["ui", "unknown-label"] },
        ],
      });
    }
    return JSON.stringify({
      type: prompt.includes("prose guide") ? "docs" : "feature",
      confidence: "high",
      rationale: "Classified from the deliverable.",
    });
  });
const revision = (i: FactoryItem) => i.split?.revision as string;

describe("factory feature splitting", () => {
  it("defaults to a single ordinary feature build without asking for a plan", async () => {
    env = createFactoryEnv();
    env.model = planCalls();
    await enable();
    const issue = feature();
    await tick();
    expect(env.model).not.toHaveBeenCalled();
    expect(env.starts.map((start) => start.issue?.number)).toEqual([issue.number]);
    expect(forIssue(issue.number).split).toBeFalsy();
    expect(env.gh.comments).toHaveLength(1);
  });

  it("plans before any external write, rejects a stale decision, and can keep the feature whole", async () => {
    env = createFactoryEnv();
    env.model = planCalls();
    await enable("software_factory", {
      tuning: { featureSplitMode: "approval", featureSplitGuidance: "Only split testable pieces." },
    });
    const issue = feature();
    await tick();
    const parent = forIssue(issue.number);
    expect(parent.split).toMatchObject({ state: "pending", children: [picker, api] });
    expect(env.model).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining("Only split testable pieces."),
    );
    expect(env.starts).toHaveLength(0);
    expect(env.gh.issues).toHaveLength(1);
    expect(env.gh.comments).toHaveLength(0);
    const app = projectFactoryRoutes({ factory: env.factory } as AppServices).onError(
      errorResponse,
    );
    const url = `/${projectId()}/factory/items/${parent.id}/split`;
    const post = (key: string) =>
      app.request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "keep_whole", revision: key }),
      });
    const rejected = await post("old-revision");
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ error: { code: "split_changed" } });
    const response = await post(revision(parent));
    expect(response.status).toBe(200);
    expect(FactoryItemResponse.parse(await response.json()).item.split?.state).toBe("whole");
    expect(env.starts).toHaveLength(0);
    await tick();
    expect(env.gh.issues).toHaveLength(1);
    expect(env.starts.map((start) => start.issue?.number)).toEqual([issue.number]);
    expect(env.gh.comments.map((c) => c.number)).toEqual([issue.number]);
  });

  it("keeps a failed planner result visible and produces a fresh approval on retry", async () => {
    env = createFactoryEnv();
    env.model = async () =>
      JSON.stringify({
        ...split,
        children: [picker, { ...api, dependsOn: ["picker"] }],
      });
    await enable("software_factory", { tuning: { featureSplitMode: "approval" } });
    const issue = feature();
    await tick();
    const failed = forIssue(issue.number);
    expect(failed.split).toMatchObject({
      state: "failed",
      reason: expect.stringContaining("cycle"),
    });
    expect(env.starts).toHaveLength(0);
    await env.factory.decideSplit(projectId(), failed.id, {
      decision: "retry",
      revision: revision(failed),
    });
    env.model = planCalls();
    await tick();
    expect(item(failed.id).split?.state).toBe("pending");
    expect(revision(item(failed.id))).not.toBe(revision(failed));
    expect(env.gh.issues).toHaveLength(1);
  });

  it("creates scoped sub-issues and classifies and routes each when its prerequisites have merged", async () => {
    env = createFactoryEnv({ limits: { maxConcurrentSessions: 3 } });
    env.models.claude = [{ id: "opus", label: "Opus", efforts: [] }];
    env.model = planCalls({ ...split, children: [picker, api, docs] });
    const planAndType = env.model;
    env.model = async (system, prompt) =>
      system.startsWith("Classify each scoped child")
        ? JSON.stringify({
            children: [
              { key: "api", labels: [] },
              { key: "picker", labels: ["ui", "unknown-label"] },
              { key: "docs", labels: [] },
            ],
          })
        : planAndType(system, prompt);
    await enable("software_factory", {
      tuning: {
        featureSplitMode: "approval",
        childLabelCriteria: [{ label: "ui", criteria: "Changes what users see or do." }],
        builderProvider: "codex",
        builderRules: [{ label: "ui", provider: "claude", model: "opus" }],
      },
    });
    const issue = feature();
    await tick();
    const parent = forIssue(issue.number);
    await env.factory.decideSplit(projectId(), parent.id, {
      decision: "approve",
      revision: revision(parent),
    });
    expect(env.gh.issues).toHaveLength(1);
    await tick();
    expect(item(parent.id).split?.state).toBe("tracking");
    expect(env.gh.splitParents.size).toBe(3);
    const apiIssue = child("api").issue?.number as number;
    const pickerIssue = child("picker").issue?.number as number;
    const docsIssue = child("docs").issue?.number as number;
    expect(env.gh.splitParents.get(pickerIssue)).toBe(issue.number);
    expect(env.gh.issue(projectId(), pickerIssue)).toMatchObject({
      body: expect.stringContaining(`Depends on #${apiIssue}`),
      labels: ["ui"],
    });
    expect(env.gh.issue(projectId(), apiIssue)?.labels).toEqual([]);

    await tick();
    expect(env.starts.map((start) => start.issue?.number)).toEqual(
      expect.arrayContaining([apiIssue, docsIssue]),
    );
    expect(env.starts).toHaveLength(2);
    expect(child("docs").type).toBe("docs");
    expect(child("picker").note).toBe(`Waiting: prerequisites #${apiIssue} must merge`);
    expect(item(parent.id).split?.children.find((c) => c.key === "api")).toMatchObject({
      itemId: child("api").id,
      stage: "building",
    });
    expect(env.starts.find((s) => s.issue?.number === apiIssue)?.provider).toBe("codex");
    const apiBuilder = env.repo.get(child("api").builderSessionId as string);
    const analysis = await env.factory.submitAnalysis(apiBuilder, {
      decision: "implement",
      summary: "API is missing",
      spec: "Add the list endpoint",
      acceptanceCriteria: ["The endpoint returns JSON"],
    });
    expect(analysis.next).toContain(api.acceptanceCriteria[0]);
    expect(lastMessageTo(apiBuilder.id)).toBe("");

    env.gh.commitState.set("api-merge", "pending");
    env.factory.data.updateItem(child("api").id, (i) => ({
      ...i,
      stage: "watching",
      mergeSha: "api-merge",
      mergedAt: env.now().toISOString(),
    }));
    await tick();
    expect(child("picker").builderSessionId).toBeNull();
    env.gh.commitState.set("api-merge", "success");
    env.gh.closeIssue(issue.number, "not_planned");
    await tick();
    expect(child("picker").builderSessionId).toBeNull();
    expect(item(parent.id).note).toBe(
      "1 of 3 split child issues merged. The parent issue is closed. Reopen it to resume queued child work.",
    );
    Object.assign(issue, { state: "open", stateReason: null, closedAt: null });
    await tick();
    expect(item(parent.id).note).toBe("1 of 3 split child issues merged");
    expect(env.starts.at(-1)).toMatchObject({
      issue: { number: pickerIssue },
      provider: "claude",
      model: "opus",
    });
    expect(child("picker").builderRouting?.reason).toContain("ui");
    expect(env.gh.issue(projectId(), issue.number)?.state).toBe("open");

    for (const key of ["picker", "docs"]) {
      env.factory.data.updateItem(child(key).id, (i) => ({ ...i, stage: "merged" }));
    }
    await tick();
    expect(item(parent.id)).toMatchObject({
      stage: "merged",
      split: { state: "completed" },
      mergedAt: null,
    });
    expect(env.gh.issue(projectId(), issue.number)).toMatchObject({
      state: "closed",
      stateReason: "completed",
    });
    expect(
      (await env.factory.status(projectId())).viewRecent.some((entry) => entry.id === parent.id),
    ).toBe(true);
    expect(env.starts).toHaveLength(3);
  });

  it("adopts an edited child after a lost response and restart, preserving hand-admitted trust", async () => {
    env = createFactoryEnv();
    env.model = planCalls();
    await enable("software_factory", { tuning: { featureSplitMode: "automatic" } });
    const issue = feature("outside-contributor");
    await tick();
    expect(forIssue(issue.number).stage).toBe("ignored");
    expect(env.model).not.toHaveBeenCalled();
    const create = env.gh.createIssue.bind(env.gh);
    vi.spyOn(env.gh, "createIssue").mockImplementationOnce(async (project, req) => {
      await create(project, req);
      throw new Error("Lost the response after creating the child");
    });
    await env.factory.admit(projectId(), { itemId: forIssue(issue.number).id }, "user");
    await tick();
    const approved = forIssue(issue.number);
    expect(approved.split?.state).toBe("approved");
    expect(approved.note).toContain("Lost the response");
    const orphan = env.gh.issues.at(-1);
    expect(env.gh.issues).toHaveLength(2);
    expect(env.starts).toHaveLength(0);
    if (!orphan) throw new Error("GitHub did not create the child");
    orphan.body = `${orphan.body}\r\n\r\nAdded scope clarification.`;

    // A copied marker from another account cannot be mistaken for the factory's issue.
    const impostor = env.gh.openIssue({
      projectId: projectId(),
      title: "Copied marker",
      author: "an-outsider",
      body: orphan.body,
    });
    env.restart();
    await tick();
    await tick();
    expect(work().filter((i) => i.issue?.number === orphan.number)).toHaveLength(1);
    expect(child("api")).toMatchObject({
      issue: { number: orphan.number },
      trust: "admitted",
      admittedBy: "user",
    });
    expect(child("picker").trust).toBe("admitted");
    expect(forIssue(impostor.number).stage).toBe("ignored");
    expect(env.gh.splitParents.size).toBe(2);
    expect(env.gh.issues).toHaveLength(4);
    expect(env.model).toHaveBeenCalledTimes(3);
  });

  it("reuses the first linked issue when filing a later child failed, and a closed prerequisite blocks dispatch", async () => {
    env = createFactoryEnv();
    env.model = planCalls();
    await enable("software_factory", { tuning: { featureSplitMode: "automatic" } });
    const parentIssue = feature();
    const create = env.gh.createIssue.bind(env.gh);
    vi.spyOn(env.gh, "createIssue")
      .mockImplementationOnce(create)
      .mockRejectedValueOnce(new Error("Could not create the picker yet"));
    await tick();
    const first = child("api");
    const firstNumber = first.issue?.number as number;
    expect(env.gh.splitParents.get(firstNumber)).toBe(parentIssue.number);
    expect(forIssue(parentIssue.number).note).toContain("Could not create the picker");
    expect(child("picker")).toBeUndefined();
    expect(env.starts).toHaveLength(0);

    env.gh.closeIssue(firstNumber, "not_planned");
    env.restart();
    await tick();
    await tick();
    expect(child("api").id).toBe(first.id);
    expect(child("api").stage).toBe("rejected");
    expect(child("picker").note).toBe(`Waiting: prerequisites #${firstNumber} must merge`);
    expect(env.gh.issues).toHaveLength(3);
    expect(env.starts).toHaveLength(0);
    expect(forIssue(parentIssue.number).split?.state).toBe("tracking");
  });

  it("parks approval while the parent is held, then stops further writes if the kill switch is used mid-tick", async () => {
    env = createFactoryEnv();
    env.model = planCalls();
    await enable("software_factory", { tuning: { featureSplitMode: "approval" } });
    const issue = feature();
    await tick();
    const parent = forIssue(issue.number);
    await env.factory.hold(projectId(), { issueNumber: issue.number }, "user");
    await env.factory.decideSplit(projectId(), parent.id, {
      decision: "approve",
      revision: revision(parent),
    });
    await tick();
    expect(env.gh.issues).toHaveLength(1);
    await env.factory.release(projectId(), { issueNumber: issue.number }, "user");
    const create = env.gh.createIssue.bind(env.gh);
    vi.spyOn(env.gh, "createIssue").mockImplementationOnce(async (project, req) => {
      const ref = await create(project, req);
      env.updateProject({ killSwitch: true });
      return ref;
    });
    await tick();
    expect(env.gh.issues).toHaveLength(2);
    expect(env.gh.splitParents.size).toBe(0);
    expect(env.starts).toHaveLength(0);
    expect(item(parent.id).split?.state).toBe("approved");

    env.updateProject({ killSwitch: false });
    await tick();
    expect(env.gh.splitParents.size).toBe(2);
    expect(env.gh.issues).toHaveLength(3);
  });
});
