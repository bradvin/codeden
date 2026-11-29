import {
  type FactoryItemStage,
  type FactoryStatus,
  FactoryTuningPatch,
  type FactoryWorkItem,
  type Project,
} from "@codeden/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AutonomyDialog } from "@/components/factory/autonomy-dialog";
import { SplitCard } from "@/components/factory/split-card";
import { PipelineBoard } from "@/components/factory-view/pipeline-board";
import { viewPipeline } from "@/components/factory-view/stages";
import { ApiRequestError } from "@/lib/api/http";
import { createMockClient } from "@/lib/api/mock";
import { projects } from "@/lib/api/mock/fixtures/world";
import { renderWithClient } from "./utils";

/**
 * Feature splitting and builder rules in the UI (#649): Factory Tuning edits the ordered rules
 * and they persist, and the proposed split on a work item is decided with the revision shown.
 */

const storefront = projects.find((p) => p.id === "p-storefront") as Project;

afterEach(() => vi.restoreAllMocks());

const labels = () =>
  screen.getAllByLabelText("Issue label").map((el) => (el as HTMLInputElement).value);

describe("builder rules in Factory Tuning", () => {
  it("reorders, removes and adds rules, blocks an incomplete one and keeps them on reopen", async () => {
    vi.spyOn(toast, "success").mockImplementation(() => "t");
    const client = createMockClient();
    const setMode = vi.spyOn(client.factory, "setMode");
    const view = renderWithClient(
      <AutonomyDialog project={storefront} open onOpenChange={() => {}} />,
      client,
      { withRouter: true },
    );

    await waitFor(() => expect(labels()).toEqual(["ui", "api"]));
    expect((screen.getByLabelText("Large features") as HTMLSelectElement).value).toBe("approval");
    fireEvent.click(screen.getByRole("button", { name: "Move the api rule up" }));
    expect(labels()).toEqual(["api", "ui"]);
    // Focus follows the moved rule: at the top, its other move button.
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move the api rule down" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Add a builder rule" }));
    const save = screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByTestId("tuning-problems").textContent).toMatch(/Fix the highlighted rule/);

    const rows = screen.getAllByTestId("builder-rule");
    const added = within(rows[2] as HTMLElement);
    fireEvent.change(added.getByLabelText("Issue label"), { target: { value: " docs " } });
    expect(added.getByText("Choose a provider for this rule")).toBeTruthy();
    const provider = added.getByLabelText("Provider") as HTMLSelectElement;
    await waitFor(() => expect(provider.querySelector('option[value="codex"]')).toBeTruthy());
    fireEvent.change(provider, { target: { value: "codex" } });
    // A provider starts on its default model, so the rule is complete.
    expect((added.getByLabelText("Model") as HTMLSelectElement).value).not.toBe("");
    fireEvent.change(added.getByLabelText("Model"), { target: { value: "gpt-6.1-sol-mini" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove the ui rule" }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(setMode).toHaveBeenCalled());
    expect(setMode.mock.calls[0]?.[1].tuning).toMatchObject({
      featureSplitMode: "approval",
      builderRules: [
        { label: "api", provider: "codex", model: "gpt-6.1-sol" },
        { label: "docs", provider: "codex", model: "gpt-6.1-sol-mini" },
      ],
    });

    view.unmount();
    renderWithClient(<AutonomyDialog project={storefront} open onOpenChange={() => {}} />, client, {
      withRouter: true,
    });
    await waitFor(() => expect(labels()).toEqual(["api", "docs"]));
  });
});

describe("feature planning in Factory Tuning", () => {
  it("saves Keep features whole with a blank label row hidden, and shows the row again on switching back", async () => {
    vi.spyOn(toast, "success").mockImplementation(() => "t");
    const client = createMockClient();
    const setMode = vi.spyOn(client.factory, "setMode");
    renderWithClient(<AutonomyDialog project={storefront} open onOpenChange={() => {}} />, client, {
      withRouter: true,
    });
    const mode = (await screen.findByLabelText("Large features")) as HTMLSelectElement;
    await waitFor(() => expect(mode.value).toBe("approval"));
    fireEvent.click(screen.getByRole("button", { name: "Add a label" }));
    const save = screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(mode, { target: { value: "whole" } });
    expect(screen.queryByTestId("child-label-criteria")).toBeNull();
    expect(screen.queryByTestId("tuning-problems")).toBeNull();
    expect(save.disabled).toBe(false);

    // Back to planning: the blank row is still there to finish, and blocks again.
    fireEvent.change(mode, { target: { value: "approval" } });
    expect(screen.getAllByTestId("child-label-criterion")).toHaveLength(3);
    expect(save.disabled).toBe(true);

    fireEvent.change(mode, { target: { value: "whole" } });
    fireEvent.click(save);
    await waitFor(() => expect(setMode).toHaveBeenCalled());
    const tuning = setMode.mock.calls[0]?.[1].tuning;
    expect(tuning).toMatchObject({
      featureSplitMode: "whole",
      childLabelCriteria: [
        { label: "ui", criteria: expect.any(String) },
        { label: "api", criteria: expect.any(String) },
      ],
      builderRules: [
        { label: "ui", provider: "claude", model: "opus" },
        { label: "api", provider: "codex", model: "gpt-6.1-sol" },
      ],
    });
    expect(tuning?.childLabelCriteria).toHaveLength(2);
    expect(FactoryTuningPatch.safeParse(tuning).success).toBe(true);
  });
  it("keeps the first valid criterion per label when a broken hidden row shares its label", async () => {
    vi.spyOn(toast, "success").mockImplementation(() => "t");
    const client = createMockClient();
    const setMode = vi.spyOn(client.factory, "setMode");
    renderWithClient(<AutonomyDialog project={storefront} open onOpenChange={() => {}} />, client, {
      withRouter: true,
    });
    const mode = (await screen.findByLabelText("Large features")) as HTMLSelectElement;
    await waitFor(() => expect(mode.value).toBe("approval"));
    const rows = () => screen.getAllByTestId("child-label-criterion") as HTMLElement[];
    expect(rows()).toHaveLength(2);
    // The first row (ui) becomes a broken api row: renamed, its criteria cleared.
    const first = within(rows()[0] as HTMLElement);
    fireEvent.change(first.getByLabelText("Label"), { target: { value: "api" } });
    fireEvent.change(first.getByLabelText("Applies when"), { target: { value: "" } });
    const save = screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.change(mode, { target: { value: "whole" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(setMode).toHaveBeenCalled());
    const tuning = setMode.mock.calls[0]?.[1].tuning;
    // The broken row is left out first, so the valid api row below it is kept.
    expect(tuning?.childLabelCriteria).toEqual([
      {
        label: "api",
        criteria: "The child adds or changes server endpoints, storage or migrations.",
      },
    ]);
    expect(tuning?.builderRules).toEqual([
      { label: "ui", provider: "claude", model: "opus" },
      { label: "api", provider: "codex", model: "gpt-6.1-sol" },
    ]);
    expect(FactoryTuningPatch.safeParse(tuning).success).toBe(true);
  });
});

describe("split children on the Board", () => {
  /** The demo's approved saved-search split, with the API child at `stage`. */
  async function splitAt(stage: FactoryItemStage): Promise<FactoryStatus> {
    const client = createMockClient();
    await client.factory.decideSplit("p-storefront", "fw-ss", {
      decision: "approve",
      revision: "rev-ss-1",
    });
    const s = await client.factory.status("p-storefront");
    const at = new Date().toISOString();
    const patch = (w: FactoryWorkItem): FactoryWorkItem => {
      if (w.id === "fw-ss-api")
        return { ...w, stage, step: "merge", note: null, activeSessionId: null, mergedAt: at };
      if (w.id === "fw-ss" && w.split)
        return {
          ...w,
          split: {
            ...w.split,
            children: w.split.children.map((c) => (c.itemId === "fw-ss-api" ? { ...c, stage } : c)),
          },
        };
      return w;
    };
    const api = s.inProgress.find((w) => w.id === "fw-ss-api") as FactoryWorkItem;
    return {
      ...s,
      backlog: s.backlog.map(patch),
      inProgress: s.inProgress.filter((w) => w.id !== "fw-ss-api"),
      recent: [patch(api), ...s.recent],
      pullRequests: s.pullRequests.filter((p) => p.itemId !== "fw-ss-api"),
    };
  }

  const stage = (label: string) =>
    screen
      .getAllByTestId("factory-view-stage")
      .find((el) => el.dataset.stage === label) as HTMLElement;
  const count = (label: string) =>
    Number(
      document.getElementById(stage(label).getAttribute("aria-labelledby") ?? "")
        ?.nextElementSibling?.textContent,
    );
  const card = (n: number) =>
    screen.getByRole("button", { name: new RegExp(`^#${n} `) }).closest("li") as HTMLElement;

  async function board(f: FactoryStatus) {
    const now = Date.now();
    const view = renderWithClient(
      <PipelineBoard
        f={f}
        pipeline={viewPipeline(f, new Map(), now)}
        now={now}
        onOpen={() => {}}
      />,
      createMockClient(),
      { withRouter: true },
    );
    await screen.findAllByTestId("factory-view-stage");
    return view;
  }

  it("keeps a child watching CI on main in progress, its sibling gated, until it is merged", async () => {
    const watching = await splitAt("watching");
    const before = viewPipeline(watching, new Map()).stages.merged.length;
    const view = await board(watching);
    // Not counted as merged while the CI watch on main runs, and still shown as watching it.
    expect(within(stage("Reviewing")).getByText("Watching CI on the default branch")).toBeTruthy();
    expect(stage("Reviewing").contains(card(165))).toBe(true);
    expect(stage("Merged").contains(card(165))).toBe(false);
    const merged = count("Merged");
    expect(card(166).textContent).toMatch(/Waits for #165 to merge/);
    view.unmount();

    await board(await splitAt("merged"));
    expect(stage("Merged").contains(card(165))).toBe(true);
    expect(count("Merged")).toBe(merged + 1);
    expect(count("Merged")).toBe(before + 1);
    expect(stage("Reviewing").contains(within(stage("Reviewing")).queryByText(/#165/))).toBe(false);
    expect(card(166).textContent).not.toMatch(/Waits for/);
  });
});

describe("a proposed split on the work item", () => {
  it("shows each child's scope, criteria, prerequisites and labels, and approves the plan shown", async () => {
    vi.spyOn(toast, "success").mockImplementation(() => "t");
    const client = createMockClient();
    const decide = vi.spyOn(client.factory, "decideSplit");
    const { item } = await client.factory.item("p-storefront", "fw-ss");
    renderWithClient(<SplitCard item={item} projectId="p-storefront" />, client, {
      withRouter: true,
    });

    const card = await screen.findByTestId("split-card");
    expect(card.textContent).toMatch(/Split proposed: waiting for you/);
    const children = screen.getAllByTestId("split-child");
    expect(children).toHaveLength(2);
    expect(children[1]?.textContent).toMatch(/Saved search picker in the search bar/);
    expect(children[1]?.textContent).toMatch(/Needs “Saved search storage and API” first/);
    expect(children[1]?.textContent).toMatch(/Keyboard and screen reader users/);
    expect(within(children[1] as HTMLElement).getByText("ui")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Approve split/ }));
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith("p-storefront", "fw-ss", {
        decision: "approve",
        revision: "rev-ss-1",
      }),
    );
  });

  it("says the plan changed when the decision was made on an earlier revision", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "t");
    const client = createMockClient();
    vi.spyOn(client.factory, "decideSplit").mockRejectedValue(
      new ApiRequestError(409, "split_changed", "The feature plan changed."),
    );
    const { item } = await client.factory.item("p-storefront", "fw-ss");
    renderWithClient(<SplitCard item={item} projectId="p-storefront" />, client, {
      withRouter: true,
    });
    fireEvent.click(await screen.findByRole("button", { name: /Keep whole/ }));
    await waitFor(() =>
      expect(error).toHaveBeenCalledWith("The plan changed since it was shown", expect.anything()),
    );
  });

  it("offers retry or keep whole after planning failed", async () => {
    const client = createMockClient();
    const { item } = await client.factory.item("p-storefront", "fw-wl");
    renderWithClient(<SplitCard item={item} projectId="p-storefront" />, client, {
      withRouter: true,
    });
    expect(await screen.findByRole("button", { name: /Retry planning/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Keep whole/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Approve split/ })).toBeNull();
  });
});
