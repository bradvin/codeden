import { FACTORY_HOLD_LABEL, type FactoryTuningPatch } from "@codeden/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFactoryEnv, type FactoryEnv } from "./support/factory-env";
import { factorySteps } from "./support/factory-steps";

let env: FactoryEnv;
afterEach(() => env?.close());
const { item, tick, enable, backlogItem } = factorySteps(() => env);

const usual = { builderProvider: "codex", builderModel: "gpt-5.5" };
const ui = { label: "ui", provider: "claude", model: "claude-opus-5-5" };
const backend = { label: "backend", provider: "codex", model: "gpt-5.5-mini" };

async function setup(builderRules?: FactoryTuningPatch["builderRules"]) {
  env = createFactoryEnv({ providers: ["claude", "codex"] });
  env.models.claude = [{ id: "opus", label: "Opus", resolvedId: ui.model, efforts: [] }];
  env.models.codex = [
    { id: "gpt-5.5", label: "GPT-5.5", efforts: [] },
    { id: "gpt-5.5-mini", label: "GPT-5.5 Mini", efforts: [] },
  ];
  await enable("software_factory", { tuning: { ...usual, builderRules } });
}

function queue(labels: string[]) {
  const issue = env.gh.openIssue({
    projectId: env.project.id,
    title: "Build the saved-search picker",
    author: env.gh.viewer,
    labels,
  });
  return { issue, queued: backlogItem(issue.title, issue.number) };
}

describe("factory builder rules at dispatch", () => {
  it("uses the first matching live label even while the issue projection has its earlier labels", async () => {
    await setup([ui, backend]);
    const { issue, queued } = queue(["backend"]);
    expect(queued.stage).toBe("backlog");
    env.gh.issueLabelOverrides.set(issue.number, ["backend", "UI"]);
    await tick();
    expect(env.starts).toHaveLength(1);
    expect(env.starts[0]).toMatchObject({ provider: ui.provider, model: ui.model });
    const routing = item(queued.id).builderRouting;
    expect(routing).toMatchObject({ provider: ui.provider, model: ui.model });
    expect(routing?.reason).toContain("The rule for “ui” selected");
    const status = await env.factory.status(env.project.id);
    expect(status.inProgress.find(({ id }) => id === queued.id)?.builderRouting).toEqual(routing);
  });

  it("uses the ordinary builder if the first matching rule names an unavailable model", async () => {
    await setup([{ ...ui, model: "unavailable-opus" }, backend]);
    const { queued } = queue(["ui", "backend"]);
    await tick();
    expect(env.starts[0]).toMatchObject({
      provider: usual.builderProvider,
      model: usual.builderModel,
    });
    expect(item(queued.id).builderRouting?.reason).toContain("That model is unavailable");
  });

  it("uses the ordinary builder if the matched provider cannot run new work", async () => {
    await setup([ui]);
    env.detected.claude = { loggedIn: false };
    const { queued } = queue(["ui"]);
    await tick();
    expect(env.starts[0]).toMatchObject({
      provider: usual.builderProvider,
      model: usual.builderModel,
    });
    expect(item(queued.id).builderRouting?.reason).toContain("not signed in");
  });

  it("records that no current label matched when the maintainer removes the queued item's label", async () => {
    await setup([ui]);
    const { issue, queued } = queue(["ui"]);
    env.gh.issueLabelOverrides.set(issue.number, []);
    await tick();
    expect(env.starts[0]).toMatchObject({
      provider: usual.builderProvider,
      model: usual.builderModel,
    });
    expect(item(queued.id).builderRouting?.reason).toContain("No builder rule matches");
  });

  it("waits for the current labels after a GitHub read fails, then routes using the new labels", async () => {
    await setup([ui]);
    const { issue, queued } = queue([]);
    const read = vi.spyOn(env.gh, "issueLabels").mockRejectedValueOnce(new Error("GitHub 502"));
    await tick();
    expect(env.starts).toEqual([]);
    expect(item(queued.id)).toMatchObject({
      stage: "backlog",
      note: "Waiting: could not read current GitHub issue labels",
    });
    env.gh.issueLabelOverrides.set(issue.number, ["ui"]);
    await tick();
    expect(read).toHaveBeenCalledTimes(2);
    expect(env.starts[0]).toMatchObject({ provider: ui.provider, model: ui.model });
  });

  it("parks work when the live labels show a hold and dispatches after the hold is removed", async () => {
    await setup([ui]);
    const { issue, queued } = queue(["ui"]);
    const read = vi.spyOn(env.gh, "issueLabels");
    env.gh.issueLabelOverrides.set(issue.number, ["ui", FACTORY_HOLD_LABEL]);
    await tick();
    expect(issue.labels).toEqual(["ui"]);
    expect(env.starts).toEqual([]);
    expect(item(queued.id)).toMatchObject({
      stage: "backlog",
      note: expect.stringContaining("held"),
    });

    env.gh.issueLabelOverrides.set(issue.number, ["ui"]);
    await tick();
    expect(read).toHaveBeenCalledTimes(2);
    expect(env.starts).toHaveLength(1);
    expect(env.starts[0]).toMatchObject({ provider: ui.provider, model: ui.model });
    expect(item(queued.id).note).toBeNull();
  });

  it.each(["project", "global"])("honors a %s stop during the live label read", async (scope) => {
    await setup([ui]);
    const { queued } = queue(["ui"]);
    const stop = (on: boolean) =>
      scope === "project"
        ? env.factory.setKillSwitch(env.project.id, on)
        : env.factory.setGlobalKillSwitch(on);
    vi.spyOn(env.gh, "issueLabels").mockImplementationOnce(async () => {
      await stop(true);
      return ["ui"];
    });
    await tick();
    expect(env.starts).toEqual([]);
    expect(item(queued.id).stage).toBe("backlog");

    await stop(false);
    await tick();
    expect(env.starts).toHaveLength(1);
    expect(env.starts[0]).toMatchObject({ provider: ui.provider, model: ui.model });
  });

  it("uses the existing builder path without a live issue-label lookup when rules are absent", async () => {
    await setup();
    const { queued } = queue(["ui"]);
    const read = vi.spyOn(env.gh, "issueLabels");
    await tick();
    expect(read).not.toHaveBeenCalled();
    expect(env.starts[0]).toMatchObject({
      provider: usual.builderProvider,
      model: usual.builderModel,
    });
    expect(item(queued.id).builderRouting).toBeUndefined();
  });
});
