import type {
  FactoryItem,
  FactoryLoop,
  FactorySplitChildLink,
  GitHubIssueRef,
  Project,
} from "@codeden/contracts";
import { errorMessage } from "../errors";
import { closedIssueOf } from "./closed-issues";
import type { FactoryContext } from "./context";
import { itemHeld } from "./hold";
import { announceType } from "./intake";
import { splitMarker } from "./split-markers";
import { canRunSplit, needsFeaturePlan, planFeature, SPLIT_TYPE_DEFERRED } from "./split-planning";

const PLANS_PER_TICK = 3;
const SPLITS_PER_TICK = 3;
const SPLIT_ATTEMPT = "split_materialization_attempt";

/** Create tracked children only once a versioned split is approved (or opted into automatic). */
export async function advanceSplits(ctx: FactoryContext, project: Project, loop: FactoryLoop) {
  const queue = ctx.store.items(project.id, ["backlog"]).reverse();
  const planning = queue
    .filter((item) => needsFeaturePlan(item, loop.tuning) && canRunSplit(ctx, item))
    .slice(0, PLANS_PER_TICK);
  for (const item of planning) await planFeature(ctx, item, loop.tuning);
  const ready = ctx.store.items(project.id, ["backlog"]).reverse();
  for (const item of ready) {
    if (item.nudges[SPLIT_TYPE_DEFERRED] && !blocksSplitParent(item, loop)) {
      if (!canRunSplit(ctx, item)) continue;
      ctx.store.updateItem(
        item.id,
        (current) => {
          const { [SPLIT_TYPE_DEFERRED]: _deferred, ...nudges } = current.nudges;
          return { ...current, nudges };
        },
        { touch: false },
      );
      if (item.classification) await announceType(ctx, project.id, item, item.classification);
    }
  }
  const approved = ready
    .filter((item) => item.split?.state === "approved" && canRunSplit(ctx, item))
    .sort((a, b) => (a.nudges[SPLIT_ATTEMPT] ?? "").localeCompare(b.nudges[SPLIT_ATTEMPT] ?? ""))
    .slice(0, SPLITS_PER_TICK);
  for (const parent of approved) {
    try {
      const attempted = ctx.store.updateItem(
        parent.id,
        (item) => ({
          ...item,
          nudges: { ...item.nudges, [SPLIT_ATTEMPT]: ctx.now().toISOString() },
        }),
        { touch: false },
      );
      await materializeSplit(ctx, attempted);
    } catch (error) {
      const note = `Could not create the split's child issues: ${errorMessage(error)}. The factory will retry.`;
      ctx.log?.(`factory: split ${parent.id}: ${note}`);
      ctx.store.updateItem(parent.id, (item) => ({ ...item, note }), { touch: false });
    }
  }
}

function updateChild(
  ctx: FactoryContext,
  parentId: string,
  key: string,
  update: (child: FactorySplitChildLink) => FactorySplitChildLink,
): FactoryItem {
  return ctx.store.updateItem(parentId, (item) => ({
    ...item,
    split: item.split && {
      ...item.split,
      children: item.split.children.map((child) => (child.key === key ? update(child) : child)),
    },
  }));
}

function childIssueBody(
  child: FactorySplitChildLink,
  parent: GitHubIssueRef,
  dependencies: GitHubIssueRef[],
  marker: string,
): string {
  return [
    `Part of #${parent.number}.`,
    ...(dependencies.length
      ? [`Depends on ${dependencies.map((issue) => `#${issue.number}`).join(", ")}.`]
      : []),
    "",
    "## Scope",
    child.scope,
    "",
    "## Acceptance criteria",
    ...child.acceptanceCriteria.map((criterion) => `- [ ] ${criterion}`),
    "",
    marker,
  ].join("\n");
}

async function createOrRecover(
  ctx: FactoryContext,
  parent: FactoryItem,
  parentIssue: GitHubIssueRef,
  revision: string,
  child: FactorySplitChildLink,
  dependencies: GitHubIssueRef[],
  canWrite: () => boolean,
): Promise<GitHubIssueRef | null> {
  if (child.issue) return child.issue;
  const marker = splitMarker(parentIssue.number, revision, child.key);
  if (child.creation) {
    const found = await ctx.github.findSplitChild(parent.projectId, {
      parent: parentIssue.number,
      marker,
      ...child.creation,
    });
    if (found) return found;
  }
  const author = await ctx.github.viewerLogin({ fresh: true });
  if (!author) throw new Error("The connected GitHub account could not be identified");
  if (child.creation && author.toLowerCase() !== child.creation.author.toLowerCase()) {
    throw new Error(`Connect GitHub as @${child.creation.author} to recover this child`);
  }
  if (!canWrite()) return null;
  if (!child.creation) {
    const createdAt = ctx.github.issue(parent.projectId, parentIssue.number)?.createdAt;
    const since = new Date(
      createdAt ? Math.max(0, Date.parse(createdAt) - 1_000) : 0,
    ).toISOString();
    updateChild(ctx, parent.id, child.key, (saved) => ({ ...saved, creation: { author, since } }));
  }
  return ctx.github.createIssue(parent.projectId, {
    title: child.title,
    body: childIssueBody(child, parentIssue, dependencies, marker),
    labels: child.labels ?? [],
  });
}

async function materializeSplit(ctx: FactoryContext, start: FactoryItem): Promise<void> {
  if (start.split?.state !== "approved" || !start.issue) return;
  const parentIssue = start.issue;
  const revision = start.split.revision;
  let parent = start;
  const projectId = parent.projectId;
  const canWrite = () => canRunSplit(ctx, parent);
  const pending = new Set(start.split.children.map((child) => child.key));
  while (pending.size && canWrite()) {
    const children = parent.split?.children ?? [];
    const child = children.find(
      (entry) => pending.has(entry.key) && entry.dependsOn.every((key) => !pending.has(key)),
    );
    if (!child) throw new Error("The stored split has unresolved dependencies");
    pending.delete(child.key);
    if (child.itemId) continue;
    const dependencies = child.dependsOn.map((key) => {
      const issue = children.find((entry) => entry.key === key)?.issue;
      if (!issue) throw new Error(`The prerequisite "${key}" has no GitHub issue`);
      return issue;
    });
    const issue = await createOrRecover(
      ctx,
      parent,
      parentIssue,
      revision,
      child,
      dependencies,
      canWrite,
    );
    if (!issue) return;
    parent = updateChild(ctx, parent.id, child.key, ({ creation: _creation, ...saved }) => ({
      ...saved,
      issue,
    }));
    const existing = ctx.store
      .items(projectId)
      .find((i) => i.issue?.number === issue.number && i.source !== "revert");
    if (
      existing &&
      (existing.splitChild?.parentId !== parent.id || existing.splitChild.key !== child.key)
    ) {
      throw new Error(`Issue #${issue.number} already belongs to another factory item`);
    }
    if (!canWrite()) return;
    if (
      !existing &&
      !(await ctx.github.linkSplitChild(projectId, parentIssue.number, issue.number, canWrite))
    )
      return;
    if (!canWrite()) return;
    const item =
      existing ??
      ctx.store.createItem({
        projectId,
        workKey: `issue:${issue.number}`,
        title: child.title,
        summary: child.scope,
        source: parent.source,
        stage: "candidate",
        issue,
        trust: parent.trust,
        author: parent.author,
        admittedBy: parent.admittedBy,
        acceptanceCriteria: child.acceptanceCriteria,
        splitChild: {
          parentId: parent.id,
          parentIssue,
          key: child.key,
          dependsOn: child.dependsOn,
        },
      });
    parent = updateChild(ctx, parent.id, child.key, (saved) => ({
      ...saved,
      itemId: item.id,
      stage: item.stage,
    }));
  }
  if (pending.size) return;
  ctx.store.updateItem(parent.id, (item) => ({
    ...item,
    split: item.split && { ...item.split, state: "tracking" },
    note: "Tracking split child issues",
  }));
}

/** The parent stays visible in the queue until the children finish, and never claims a slot. */
export function blocksSplitParent(item: FactoryItem, loop: FactoryLoop) {
  return Boolean(item.split && item.split.state !== "whole") || needsFeaturePlan(item, loop.tuning);
}

export function splitChildBlocker(ctx: FactoryContext, item: FactoryItem): string | null {
  if (!item.splitChild) return null;
  const parent = ctx.store.item(item.splitChild.parentId);
  if (parent?.split?.state !== "tracking") return "Waiting: the factory is setting up the split";
  if (itemHeld(ctx, parent))
    return `Waiting: parent issue #${item.splitChild.parentIssue.number} is held`;
  if (closedIssueOf(ctx, item.projectId, parent))
    return `Waiting: parent issue #${item.splitChild.parentIssue.number} is closed`;
  if (!canRunSplit(ctx, parent)) return "Waiting: the factory is stopped";
  const needed = parent.split.children.filter(
    (child) =>
      item.splitChild?.dependsOn.includes(child.key) &&
      (!child.itemId || ctx.store.item(child.itemId)?.stage !== "merged"),
  );
  if (!needed.length) return null;
  return `Waiting: prerequisites ${needed.map((child) => (child.issue ? `#${child.issue.number}` : child.title)).join(", ")} must merge`;
}

/** Report child stages even while paused. Finish the parent on GitHub after every child merges. */
export async function settleSplits(
  ctx: FactoryContext,
  projectId: string,
  allowCompletion: boolean,
) {
  const parents = ctx.store
    .items(projectId, ["backlog"])
    .filter((i) => i.split?.state === "tracking");
  for (const parent of parents) {
    if (!parent.split || !parent.issue) continue;
    const children = parent.split.children.map((child) => {
      const stage = child.itemId ? ctx.store.item(child.itemId)?.stage : undefined;
      return stage ? { ...child, stage } : child;
    });
    const merged = children.filter((child) => child.stage === "merged").length;
    const progress = `${merged} of ${children.length} split child issues merged`;
    const alreadyClosed = closedIssueOf(ctx, projectId, parent);
    const note =
      alreadyClosed && merged < children.length
        ? `${progress}. The parent issue is closed. Reopen it to resume queued child work.`
        : progress;
    const current = ctx.store.updateItem(
      parent.id,
      (item) => ({
        ...item,
        split: item.split && { ...item.split, children },
        note,
      }),
      { touch: false },
    );
    if (!children.length || merged !== children.length || !allowCompletion) continue;
    if (!alreadyClosed && !canRunSplit(ctx, current)) continue;
    try {
      if (
        !alreadyClosed &&
        !(await ctx.github.completeSplitParent(projectId, parent.issue.number, () =>
          canRunSplit(ctx, current),
        ))
      )
        continue;
      ctx.store.updateItem(parent.id, (item) => ({
        ...item,
        split: item.split && { ...item.split, state: "completed" },
        stage: "merged",
        note,
        finishedAt: ctx.now().toISOString(),
      }));
    } catch (error) {
      const note = `All children merged. Could not close the parent issue: ${errorMessage(error)}. The factory will retry.`;
      ctx.store.updateItem(parent.id, (item) => ({ ...item, note }), { touch: false });
    }
  }
}
