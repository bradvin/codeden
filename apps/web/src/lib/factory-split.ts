import {
  type FactoryItemStage,
  type FactoryNeedItem,
  type FactoryNeedKind,
  type FactorySplit,
  type FactorySplitChild,
  type FactorySplitChildLink,
  type FactoryWorkItem,
  factoryNeed,
} from "@codeden/contracts";
import type { Tone } from "@/lib/format";

/**
 * Feature splitting on the work items (#649): what a split needs from a person, its children's
 * progress and the prerequisites a child still waits for. Pure, so the board, the item page and
 * the tests agree.
 */

/** A split decision that waits for a person, on the parent work item. */
export type SplitNeedKind = Extract<FactoryNeedKind, "review_split" | "retry_split">;

/**
 * The split decision the parent waits on, if any: the split kinds of the shared `factoryNeed`
 * (the board's Needs you lane and the digest use it too), for the item page's split card.
 */
export function splitNeed(item: FactoryNeedItem): SplitNeedKind | null {
  const kind = factoryNeed(item, { now: Date.now(), ownsOpenPr: false });
  return kind === "review_split" || kind === "retry_split" ? kind : null;
}

/** A split's state, as the item page heads it. */
export const SPLIT_STATE_LABEL: Record<FactorySplit["state"], string> = {
  whole: "Kept whole",
  pending: "Split proposed: waiting for you",
  approved: "Split approved: filing the child issues",
  tracking: "Split into child issues",
  completed: "Every child merged",
  failed: "Feature planning failed",
};

/**
 * A child counts as merged, and satisfies the siblings that need it, only at `merged`: the server
 * gates prerequisites on that stage, which comes after CI passes on the default branch. A child
 * still `watching` that CI is in progress and still blocks.
 */
const DONE: ReadonlySet<FactoryItemStage> = new Set(["merged"]);
const ACTIVE: ReadonlySet<FactoryItemStage> = new Set(["building", "verifying", "watching"]);
const STOPPED: ReadonlySet<FactoryItemStage> = new Set([
  "failed",
  "rejected",
  "reverted",
  "escalated",
]);

export const isChildDone = (c: Pick<FactorySplitChildLink, "stage">) =>
  c.stage !== undefined && DONE.has(c.stage);

/** Being built or reviewed, or merged and waiting for CI on the default branch. */
export const isChildActive = (c: Pick<FactorySplitChildLink, "stage">) =>
  c.stage !== undefined && ACTIVE.has(c.stage);

export interface SplitProgress {
  total: number;
  merged: number;
  /** Being built or reviewed now, or merged with CI on the default branch still running. */
  active: number;
  /** Stopped and needing someone (failed, escalated, rejected). */
  stopped: number;
  /** Not filed on GitHub yet. */
  unfiled: number;
}

/** How far the children of a split are. */
export function splitProgress(split: FactorySplit): SplitProgress {
  const kids = split.children;
  return {
    total: kids.length,
    merged: kids.filter(isChildDone).length,
    active: kids.filter((c) => c.stage !== undefined && ACTIVE.has(c.stage)).length,
    stopped: kids.filter((c) => c.stage !== undefined && STOPPED.has(c.stage)).length,
    unfiled: kids.filter((c) => !c.issue).length,
  };
}

/** The sibling children a child still waits for: its prerequisites that haven't merged. */
export function pendingPrerequisites(
  dependsOn: readonly string[],
  siblings: readonly FactorySplitChildLink[],
): FactorySplitChildLink[] {
  return dependsOn
    .map((key) => siblings.find((s) => s.key === key))
    .filter((s): s is FactorySplitChildLink => s !== undefined && !isChildDone(s));
}

/** Prerequisites by key for a child, from the parent's split when known. */
export function prerequisitesOf(
  link: Pick<FactorySplitChild, "dependsOn">,
  parent: FactorySplit | null | undefined,
): { child: FactorySplitChildLink | null; key: string }[] {
  return link.dependsOn.map((key) => ({
    key,
    child: parent?.children.find((c) => c.key === key) ?? null,
  }));
}

/** A short name for a planned child in a sentence: its issue number, else its title. */
export function childName(c: Pick<FactorySplitChildLink, "issue" | "title">): string {
  return c.issue ? `#${c.issue.number}` : `“${c.title}”`;
}

/** What a split parent or a waiting child is doing, when nothing more specific says. */
export function splitActivity(
  w: Pick<FactoryWorkItem, "split">,
  waitsOn: readonly string[],
): string | null {
  if (waitsOn.length > 0) return `Waits for ${waitsOn.join(", ")} to merge`;
  if (w.split?.state === "tracking") {
    const p = splitProgress(w.split);
    return `Tracking ${p.total} children: ${p.merged} merged`;
  }
  if (w.split?.state === "approved") return "Filing the child issues";
  return null;
}

const FINISHED: ReadonlySet<FactoryItemStage> = new Set([
  "merged",
  "watching",
  "rejected",
  "reverted",
]);

/**
 * A split child's prerequisites that haven't merged, by name ("#165"). A sibling's own work item
 * says where it is when listed; otherwise the parent's split does (its `stage`, when known).
 * Nothing once the child itself finished.
 */
export function waitsOnOf(w: FactoryWorkItem, all: readonly FactoryWorkItem[]): string[] {
  const link = w.splitChild;
  if (!link || link.dependsOn.length === 0 || FINISHED.has(w.stage)) return [];
  const planned = all.find((x) => x.id === link.parentId)?.split?.children ?? [];
  return link.dependsOn.flatMap((key) => {
    const plan = planned.find((c) => c.key === key);
    const sib = all.find(
      (x) =>
        (x.splitChild?.parentId === link.parentId && x.splitChild.key === key) ||
        (plan?.itemId !== undefined && x.id === plan.itemId),
    );
    const stage = sib?.stage ?? plan?.stage;
    if (stage && DONE.has(stage)) return [];
    const issue = sib?.issue ?? plan?.issue;
    return [issue ? `#${issue.number}` : plan ? childName(plan) : key];
  });
}

/**
 * A split parent's stage in a few words, in place of its own stage (a parent sits in the backlog
 * while it tracks its children, but nothing of its own queues for an agent or a pull request).
 */
export function splitParentStage(split: FactorySplit): { label: string; tone: Tone } {
  switch (split.state) {
    case "pending":
      return { label: "Needs you: review the split", tone: "waiting" };
    case "failed":
      return { label: "Needs you: planning failed", tone: "failed" };
    case "approved":
      return { label: "Filing the child issues", tone: "running" };
    case "tracking":
      return { label: "Tracking its children", tone: "running" };
    case "completed":
      return { label: "Every child merged", tone: "done" };
    case "whole":
      return { label: "Kept whole", tone: "idle" };
  }
}

/**
 * A feature planned for splitting (proposed, failed, or split): it gets no builder or pull
 * request of its own, so its page shows the plan instead of its pipeline steps and merge checks.
 * A feature kept whole is built like any other.
 */
export function isSplitParent(item: { split?: FactorySplit | null }): boolean {
  return Boolean(item.split && item.split.state !== "whole");
}
