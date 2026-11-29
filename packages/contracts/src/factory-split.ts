import { z } from "zod";
import { GitHubIssueRef, Id, ProviderId, Timestamp } from "./common";
import { FactoryItemStage } from "./factory";

/** How a project plans eligible features before dispatch. An omitted setting keeps them whole. */
export const FactorySplitMode = z.enum(["whole", "approval", "automatic"]);
export type FactorySplitMode = z.infer<typeof FactorySplitMode>;

// GitHub label names are case-insensitive and limited to 50 characters.
const IssueLabel = z.string().trim().min(1).max(50);

/** Apply a repository label when the independently scoped child meets these criteria. */
export const FactoryChildLabelCriterion = z.object({
  label: IssueLabel,
  criteria: z.string().trim().min(1).max(2_000),
});
export type FactoryChildLabelCriterion = z.infer<typeof FactoryChildLabelCriterion>;

/** The first rule matching a current issue label has priority over the ordinary builder. */
export const FactoryBuilderRule = z.object({
  label: IssueLabel,
  provider: ProviderId,
  model: z.string().trim().min(1).max(200),
});
export type FactoryBuilderRule = z.infer<typeof FactoryBuilderRule>;

/** The provider and model chosen at dispatch, with an explanation for the work item. */
export const FactoryBuilderRouting = z.object({
  provider: ProviderId,
  model: z.string().nullable(),
  reason: z.string().min(1),
});
export type FactoryBuilderRouting = z.infer<typeof FactoryBuilderRouting>;

/** Stable within a parent's split, including on retry. */
const ChildKey = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(64);
const DependsOn = z.array(ChildKey).max(7);
const SplitReason = z.string().trim().min(1).max(2_000);

/** A deliverable with its own acceptance criteria and prerequisite sibling keys. */
export const FactorySplitChildPlan = z.object({
  key: ChildKey,
  title: z.string().trim().min(1).max(200),
  scope: z.string().trim().min(1).max(8_000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(2_000)).min(1).max(20),
  dependsOn: DependsOn,
});
export type FactorySplitChildPlan = z.infer<typeof FactorySplitChildPlan>;

/** Untrusted planner output. Validate the complete graph before storing or using it. */
export const FactorySplitPlan = z
  .discriminatedUnion("decision", [
    z.object({ decision: z.literal("whole"), reason: SplitReason }),
    z.object({
      decision: z.literal("split"),
      reason: SplitReason,
      children: z.array(FactorySplitChildPlan).min(2).max(8),
    }),
  ])
  .superRefine((plan, ctx) => {
    if (plan.decision === "whole") return;
    const children = new Map(plan.children.map((child) => [child.key, child]));
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: "custom", message, path });
    if (children.size !== plan.children.length) {
      issue("Each child needs a unique key", ["children"]);
    }
    for (const [index, child] of plan.children.entries()) {
      if (new Set(child.dependsOn).size !== child.dependsOn.length) {
        issue("Each prerequisite must be listed once", ["children", index, "dependsOn"]);
      }
      for (const [position, key] of child.dependsOn.entries()) {
        if (!children.has(key)) {
          issue(`Unknown prerequisite "${key}"`, ["children", index, "dependsOn", position]);
        }
      }
    }

    const checked = new Set<string>();
    const visiting = new Set<string>();
    function cyclic(key: string): boolean {
      if (visiting.has(key)) return true;
      if (checked.has(key)) return false;
      visiting.add(key);
      if (children.get(key)?.dependsOn.some(cyclic)) return true;
      visiting.delete(key);
      checked.add(key);
      return false;
    }
    if (plan.children.some((child) => cyclic(child.key))) {
      issue("Prerequisites must not contain a cycle", ["children"]);
    }
  });
export type FactorySplitPlan = z.infer<typeof FactorySplitPlan>;

/** A planned child and its durable GitHub and factory links once they exist. */
export const FactorySplitChildLink = FactorySplitChildPlan.extend({
  issue: GitHubIssueRef.optional(),
  itemId: Id.optional(),
  /** Recover an issue whose creation response was lost before persisting its reference. */
  creation: z.object({ author: z.string().min(1), since: Timestamp }).optional(),
  /** Labels matched against the project's child classification criteria. */
  labels: z.array(IssueLabel).max(30).optional(),
  /** Current stage for the item view when the child already exists. */
  stage: FactoryItemStage.optional(),
});
export type FactorySplitChildLink = z.infer<typeof FactorySplitChildLink>;

/** A parent issue's decision and its children's materialization progress across retries. */
export const FactorySplit = z.object({
  state: z.enum(["whole", "pending", "approved", "tracking", "completed", "failed"]),
  revision: Id,
  reason: SplitReason,
  children: z.array(FactorySplitChildLink).max(8),
});
export type FactorySplit = z.infer<typeof FactorySplit>;

/** Link a child item to its parent and gate dispatch on its prerequisite sibling keys. */
export const FactorySplitChild = z.object({
  parentId: Id,
  parentIssue: GitHubIssueRef,
  key: ChildKey,
  dependsOn: DependsOn,
});
export type FactorySplitChild = z.infer<typeof FactorySplitChild>;

/** POST /api/projects/:id/factory/items/:itemId/split (returns FactoryItemResponse). */
export const FactorySplitDecisionRequest = z.object({
  decision: z.enum(["approve", "keep_whole", "retry"]),
  revision: Id,
});
export type FactorySplitDecisionRequest = z.infer<typeof FactorySplitDecisionRequest>;
