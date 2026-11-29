import {
  type FactorySplit,
  FactoryTuningPatch,
  type FactoryWorkItem,
  factoryNeed,
} from "@codeden/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanSplitDraft,
  SPLIT_LIMITS,
  splitProblems,
  withCleanSplit,
} from "@/components/factory/split-tuning-checks";
import { viewPipeline } from "@/components/factory-view/stages";
import { createMockClient } from "@/lib/api/mock";
import {
  isChildDone,
  isSplitParent,
  splitNeed,
  splitParentStage,
  splitProgress,
  waitsOnOf,
} from "@/lib/factory-split";

/**
 * Feature splitting and builder rules (#649): the tuning checks run before saving (so the server
 * never refuses a malformed rule), the split decision on the board, and the prerequisite waits
 * a child shows.
 */

describe("the Factory Tuning checks for splitting and builder rules", () => {
  it("accepts settings saved before #649, with nothing to fix", () => {
    expect(splitProblems({}).count).toBe(0);
    expect(cleanSplitDraft({})).toEqual({});
  });

  it("flags missing, overlong and duplicate labels, and rules without a provider or model", () => {
    const p = splitProblems({
      featureSplitMode: "approval",
      childLabelCriteria: [
        { label: "ui", criteria: "Changes what people see" },
        { label: " UI ", criteria: "Again" },
        { label: "api", criteria: "  " },
      ],
      builderRules: [
        { label: "ui", provider: "claude", model: "opus" },
        { label: "Ui", provider: "codex", model: "gpt-6.1-sol" },
        { label: "", provider: "claude", model: "opus" },
        { label: "api", provider: "", model: "" },
        { label: "docs", provider: "codex", model: " " },
        { label: "x".repeat(51), provider: "codex", model: "gpt-6.1-sol" },
      ],
    });
    expect(p.criteria).toEqual([
      null,
      "This label already has criteria",
      "Describe when the label applies",
    ]);
    expect(p.rules).toEqual([
      null,
      "An earlier rule has this label, so this one would never match",
      "Enter a label",
      "Choose a provider for this rule",
      "Choose a model for this rule",
      "A GitHub label has at most 50 characters",
    ]);
    expect(p.count).toBe(7);
  });

  it("lets features kept whole save, leaving out hidden criteria rows that aren't complete", () => {
    const draft = {
      featureSplitMode: "approval" as const,
      featureSplitGuidance: " Split UI from API ",
      childLabelCriteria: [
        { label: "ui", criteria: "Changes what people see" },
        { label: "", criteria: "" },
      ],
      builderRules: [{ label: "ui", provider: "claude", model: "opus" }],
    };
    // Planning on: the blank row blocks the save.
    expect(splitProblems(draft).count).toBe(1);
    // Kept whole: the criteria are hidden, so the blank row neither blocks nor is saved, and the
    // saved valid criterion and the guidance stay for planning later.
    const whole = { ...draft, featureSplitMode: "whole" as const };
    expect(splitProblems(whole)).toMatchObject({ count: 0, criteria: [null, null] });
    expect(cleanSplitDraft(whole)).toEqual({
      featureSplitMode: "whole",
      featureSplitGuidance: "Split UI from API",
      childLabelCriteria: [{ label: "ui", criteria: "Changes what people see" }],
      builderRules: [{ label: "ui", provider: "claude", model: "opus" }],
    });
    // Builder rules apply in every mode, so they are still checked.
    expect(
      splitProblems({ ...whole, builderRules: [{ label: "ui", provider: "", model: "" }] }).rules,
    ).toEqual(["Choose a provider for this rule"]);
    // The whole draft as sent replaces the raw split fields and fits the patch schema.
    const sent = withCleanSplit({ ...whole, maxFixAttempts: 3 });
    expect(sent.childLabelCriteria).toHaveLength(1);
    expect(FactoryTuningPatch.parse(sent)).toEqual(sent);
  });

  it("drops broken hidden rows before keeping the first valid row per label", () => {
    const whole = {
      featureSplitMode: "whole" as const,
      childLabelCriteria: [
        // Broken on its own (no criteria): it must not hide the valid api row below.
        { label: "api", criteria: "" },
        { label: " API ", criteria: " Server endpoints " },
        { label: "ui", criteria: "Visible change" },
        { label: "api", criteria: "A later duplicate" },
        { label: "", criteria: "No label" },
        { label: "docs", criteria: "x".repeat(SPLIT_LIMITS.criteria + 1) },
      ],
      builderRules: [{ label: "api", provider: "codex", model: "gpt-6.1-sol" }],
    };
    expect(splitProblems(whole).count).toBe(0);
    expect(cleanSplitDraft(whole).childLabelCriteria).toEqual([
      { label: "API", criteria: "Server endpoints" },
      { label: "ui", criteria: "Visible change" },
    ]);
    // Builder rules are still checked while planning is off.
    expect(
      splitProblems({
        ...whole,
        builderRules: [...whole.builderRules, { label: "api", provider: "claude", model: "opus" }],
      }).rules,
    ).toEqual([null, "An earlier rule has this label, so this one would never match"]);
  });

  it("saves trimmed names in the order given", () => {
    expect(
      cleanSplitDraft({
        featureSplitMode: "automatic",
        featureSplitGuidance: "  Split UI from API  ",
        childLabelCriteria: [{ label: " ui ", criteria: " Visible change " }],
        builderRules: [
          { label: " api", provider: "codex", model: "gpt-6.1-sol " },
          { label: "ui ", provider: "claude", model: "opus" },
        ],
      }),
    ).toEqual({
      featureSplitMode: "automatic",
      featureSplitGuidance: "Split UI from API",
      childLabelCriteria: [{ label: "ui", criteria: "Visible change" }],
      builderRules: [
        { label: "api", provider: "codex", model: "gpt-6.1-sol" },
        { label: "ui", provider: "claude", model: "opus" },
      ],
    });
  });
});

const split = (state: FactorySplit["state"], stages: (string | undefined)[] = []): FactorySplit =>
  ({
    state,
    revision: "rev-1",
    reason: "Independent parts",
    children: stages.map((stage, i) => ({
      key: `c${i}`,
      title: `Child ${i}`,
      scope: "Scope",
      acceptanceCriteria: ["Works"],
      dependsOn: i > 0 ? ["c0"] : [],
      ...(stage ? { stage, issue: { number: 200 + i, url: `https://x/${200 + i}` } } : {}),
    })),
  }) as FactorySplit;

afterEach(() => {
  vi.useRealTimers();
});

describe("split decisions and progress", () => {
  it("asks a person only while a backlog parent's plan is proposed or failed, as factoryNeed says", () => {
    const at = (stage: FactoryWorkItem["stage"], s: FactorySplit | null) => ({
      stage,
      split: s,
      failureKind: null,
      finishedAt: null,
      updatedAt: new Date(0).toISOString(),
      attempts: 0,
    });
    expect(splitNeed(at("backlog", split("pending")))).toBe("review_split");
    expect(splitNeed(at("backlog", split("failed")))).toBe("retry_split");
    expect(splitNeed(at("backlog", split("tracking")))).toBeNull();
    expect(splitNeed(at("backlog", null))).toBeNull();
    expect(splitNeed(at("rejected", split("pending")))).toBeNull();
    expect(factoryNeed(at("backlog", split("pending")), { now: 0, ownsOpenPr: false })).toBe(
      "review_split",
    );
  });

  it("heads a split parent with its split, not a queue for an agent", () => {
    expect(splitParentStage(split("pending")).label).toBe("Needs you: review the split");
    expect(splitParentStage(split("tracking")).label).toBe("Tracking its children");
    expect(splitParentStage(split("failed")).tone).toBe("failed");
  });

  it("treats a planned or split feature as a parent, and one kept whole as ordinary work", () => {
    expect(isSplitParent({ split: split("pending") })).toBe(true);
    expect(isSplitParent({ split: split("failed") })).toBe(true);
    expect(isSplitParent({ split: split("tracking") })).toBe(true);
    expect(isSplitParent({ split: split("whole") })).toBe(false);
    expect(isSplitParent({})).toBe(false);
  });

  it("counts merged, active and stopped children", () => {
    expect(splitProgress(split("tracking", ["merged", "building", "failed", undefined]))).toEqual({
      total: 4,
      merged: 1,
      active: 1,
      stopped: 1,
      unfiled: 1,
    });
  });

  it("counts a child still watching CI on main as in progress, not merged", () => {
    const s = split("tracking", ["watching", "backlog"]);
    expect(isChildDone({ stage: "watching" })).toBe(false);
    expect(splitProgress(s)).toMatchObject({ merged: 0, active: 1 });
    const picker = {
      id: "b",
      stage: "backlog",
      splitChild: {
        parentId: "p",
        parentIssue: { number: 9, url: "https://x/9" },
        key: "c1",
        dependsOn: ["c0"],
      },
    } as unknown as FactoryWorkItem;
    const api = {
      id: "a",
      stage: "watching",
      issue: { number: 200, url: "https://x" },
      splitChild: { ...picker.splitChild, key: "c0", dependsOn: [] },
    } as unknown as FactoryWorkItem;
    const parent = { id: "p", split: s } as unknown as FactoryWorkItem;
    // The server dispatches the dependent child only once its prerequisite reaches merged.
    expect(waitsOnOf(picker, [parent, api, picker])).toEqual(["#200"]);
    expect(waitsOnOf(picker, [parent, { ...api, stage: "merged" }, picker])).toEqual([]);
  });

  it("names the prerequisites a child waits for, from the sibling's own item first", () => {
    const parent = { id: "p", split: split("tracking", ["building", "backlog"]) };
    const child = (id: string, key: string, stage: string, dependsOn: string[]) =>
      ({
        id,
        stage,
        issue: { number: id === "a" ? 200 : 201, url: "https://x" },
        splitChild: {
          parentId: "p",
          parentIssue: { number: 9, url: "https://x/9" },
          key,
          dependsOn,
        },
      }) as unknown as FactoryWorkItem;
    const api = child("a", "c0", "building", []);
    const picker = child("b", "c1", "backlog", ["c0"]);
    const all = [parent as unknown as FactoryWorkItem, api, picker];
    expect(waitsOnOf(picker, all)).toEqual(["#200"]);
    // The sibling merged, though the parent's copy of its stage is behind.
    const merged = { ...api, stage: "merged" } as FactoryWorkItem;
    expect(waitsOnOf(picker, [all[0] as FactoryWorkItem, merged, picker])).toEqual([]);
    expect(waitsOnOf(api, all)).toEqual([]);
  });

  it("puts the demo's proposed and failed plans in the Needs you lane, and its waits on cards", async () => {
    const client = createMockClient();
    const status = await client.factory.status("p-storefront");
    const needs = viewPipeline(status, new Map()).needsYou.map((c) => [c.item.id, c.need?.kind]);
    expect(needs).toContainEqual(["fw-ss", "review_split"]);
    expect(needs).toContainEqual(["fw-wl", "retry_split"]);

    await client.factory.decideSplit("p-storefront", "fw-ss", {
      decision: "approve",
      revision: "rev-ss-1",
    });
    const after = viewPipeline(await client.factory.status("p-storefront"), new Map());
    const cards = [...Object.values(after.stages).flat(), ...after.needsYou];
    expect(after.needsYou.some((c) => c.item.id === "fw-ss")).toBe(false);
    expect(cards.find((c) => c.item.id === "fw-ss-picker")?.waitsOn).toEqual(["#165"]);
  });

  it("files the plan actually approved after a retry, for the wishlist as for saved searches", async () => {
    vi.useFakeTimers();
    const client = createMockClient();
    const other = createMockClient();
    const run = <T>(p: Promise<T>) => vi.advanceTimersByTimeAsync(5_000).then(() => p);
    await run(
      client.factory.decideSplit("p-storefront", "fw-wl", {
        decision: "retry",
        revision: "rev-wl-1",
      }),
    );
    // The planner proposes again a moment later, under a new revision.
    const { item: proposed } = await run(client.factory.item("p-storefront", "fw-wl"));
    expect(proposed.split).toMatchObject({ state: "pending", revision: "rev-wl-2" });
    const keys = proposed.split?.children.map((c) => c.key);
    expect(keys).toEqual(["wishlist-share-links", "wishlist-share-sheet"]);

    await run(
      client.factory.decideSplit("p-storefront", "fw-wl", {
        decision: "approve",
        revision: "rev-wl-2",
      }),
    );
    const status = await run(client.factory.status("p-storefront"));
    const all = [...status.backlog, ...status.inProgress, ...status.recent];
    const parent = all.find((w) => w.id === "fw-wl");
    // The parent tracks its own plan, under the revision approved.
    expect(parent?.split).toMatchObject({ state: "tracking", revision: "rev-wl-2" });
    expect(parent?.split?.children.map((c) => [c.key, c.issue?.number, c.itemId, c.stage])).toEqual(
      [
        ["wishlist-share-links", 167, "fw-wl-wishlist-share-links", "building"],
        ["wishlist-share-sheet", 168, "fw-wl-wishlist-share-sheet", "backlog"],
      ],
    );
    const sheet = all.find((w) => w.id === "fw-wl-wishlist-share-sheet");
    expect(sheet?.splitChild).toMatchObject({
      parentId: "fw-wl",
      parentIssue: { number: 164 },
      key: "wishlist-share-sheet",
      dependsOn: ["wishlist-share-links"],
    });
    expect(all.find((w) => w.id === "fw-wl-wishlist-share-links")?.builderRouting?.provider).toBe(
      "codex",
    );
    const cards = Object.values(viewPipeline(status, new Map()).stages).flat();
    expect(cards.find((c) => c.item.id === "fw-wl-wishlist-share-sheet")?.waitsOn).toEqual([
      "#167",
    ]);
    // The saved-search proposal and its children are untouched, and other clients unaffected.
    expect(all.find((w) => w.id === "fw-ss")?.split?.state).toBe("pending");
    expect(all.some((w) => w.splitChild?.parentId === "fw-ss")).toBe(false);
    const fresh = await run(other.factory.item("p-storefront", "fw-wl"));
    expect(fresh.item.split?.state).toBe("failed");
  });

  it("refuses a decision on a plan revised since it was shown", async () => {
    const client = createMockClient();
    await expect(
      client.factory.decideSplit("p-storefront", "fw-ss", { decision: "approve", revision: "old" }),
    ).rejects.toMatchObject({ status: 409, code: "split_changed" });
    await expect(
      client.factory.decideSplit("p-storefront", "fw-ss", {
        decision: "retry",
        revision: "rev-ss-1",
      }),
    ).rejects.toMatchObject({ status: 409, code: "split_not_pending" });
  });
});
