import type {
  FactoryBuilderRule,
  FactoryChildLabelCriterion,
  FactoryTuning,
} from "@codeden/contracts";

/**
 * Feature splitting and builder rules in Factory Tuning (#649): the draft the editor keeps, and
 * the checks it runs before saving, matching the shared `FactoryTuning` schema so a save is never
 * refused for a malformed rule. Pure, so it is unit-tested.
 */

export type SplitDraft = Pick<
  FactoryTuning,
  "featureSplitMode" | "featureSplitGuidance" | "childLabelCriteria" | "builderRules"
>;

/** Limits from the shared contracts (`factory-split.ts`, `FactoryTuning`). */
export const SPLIT_LIMITS = {
  label: 50,
  criteria: 2_000,
  model: 200,
  guidance: 4_000,
  rows: 30,
} as const;

export interface SplitProblems {
  guidance: string | null;
  /** One entry per criterion row, null when the row is fine. */
  criteria: (string | null)[];
  /** One entry per builder rule row, null when the row is fine. */
  rules: (string | null)[];
  /** How many rows or fields need fixing. */
  count: number;
}

function labelProblem(label: string, seen: Set<string>, duplicate: string): string | null {
  const name = label.trim();
  if (!name) return "Enter a label";
  if (name.length > SPLIT_LIMITS.label)
    return `A GitHub label has at most ${SPLIT_LIMITS.label} characters`;
  const key = name.toLowerCase();
  if (seen.has(key)) return duplicate;
  seen.add(key);
  return null;
}

/**
 * Whether the planning fields (guidance and child label criteria) are in use. Keeping features
 * whole hides them, so they neither block a save nor get saved half-written; builder rules apply
 * in every mode and are always checked.
 */
export const planningOn = (draft: SplitDraft) =>
  draft.featureSplitMode !== undefined && draft.featureSplitMode !== "whole";

function guidanceProblem(draft: SplitDraft): string | null {
  return (draft.featureSplitGuidance ?? "").trim().length > SPLIT_LIMITS.guidance
    ? `Keep the guidance under ${SPLIT_LIMITS.guidance} characters`
    : null;
}

/** What is wrong with a criterion row on its own, whatever the other rows say. */
function criterionTextProblem(c: FactoryChildLabelCriterion): string | null {
  if (!c.criteria.trim()) return "Describe when the label applies";
  return c.criteria.trim().length > SPLIT_LIMITS.criteria
    ? `Keep the criteria under ${SPLIT_LIMITS.criteria} characters`
    : null;
}

function criteriaProblems(draft: SplitDraft): (string | null)[] {
  const seen = new Set<string>();
  return (draft.childLabelCriteria ?? []).map(
    (c) =>
      labelProblem(c.label, seen, "This label already has criteria") ?? criterionTextProblem(c),
  );
}

/**
 * The hidden criteria rows kept when features are kept whole: the rows that are valid on their
 * own (a label and criteria within limits), then the first of those per label. A broken row never
 * takes a label from a valid one further down.
 */
function validHiddenCriteria(
  criteria: readonly FactoryChildLabelCriterion[],
): FactoryChildLabelCriterion[] {
  const seen = new Set<string>();
  return criteria.filter((c) => {
    if (criterionTextProblem(c) !== null) return false;
    return labelProblem(c.label, seen, "duplicate") === null;
  });
}

/** What needs fixing before the draft can be saved. Hidden planning fields never count. */
export function splitProblems(draft: SplitDraft): SplitProblems {
  const planning = planningOn(draft);
  const guidance = planning ? guidanceProblem(draft) : null;
  const criteria = criteriaProblems(draft).map((p) => (planning ? p : null));
  const rulesSeen = new Set<string>();
  const rules = (draft.builderRules ?? []).map(
    (r) =>
      labelProblem(
        r.label,
        rulesSeen,
        "An earlier rule has this label, so this one would never match",
      ) ??
      (!r.provider
        ? "Choose a provider for this rule"
        : !r.model.trim()
          ? "Choose a model for this rule"
          : r.model.trim().length > SPLIT_LIMITS.model
            ? "That model id is too long"
            : null),
  );
  const count = [guidance, ...criteria, ...rules].filter(Boolean).length;
  return { guidance, criteria, rules, count };
}

/**
 * The draft as it is saved: names and text trimmed. Call only when `splitProblems` is clear.
 * With features kept whole, the hidden criteria rows that aren't complete and valid (a blank row
 * added before switching, say) are left out first, then a later row repeating a kept label, so
 * every valid label keeps its first valid criteria and switching back to planning later still
 * finds the saved criteria; guidance that couldn't be saved is left out,
 * which keeps the saved guidance.
 */
export function cleanSplitDraft(draft: SplitDraft): SplitDraft {
  const out: SplitDraft = {};
  const planning = planningOn(draft);
  if (draft.featureSplitMode !== undefined) out.featureSplitMode = draft.featureSplitMode;
  if (draft.featureSplitGuidance !== undefined && (planning || !guidanceProblem(draft)))
    out.featureSplitGuidance = draft.featureSplitGuidance.trim();
  if (draft.childLabelCriteria !== undefined) {
    const kept = planning
      ? draft.childLabelCriteria
      : validHiddenCriteria(draft.childLabelCriteria);
    out.childLabelCriteria = kept.map(
      (c): FactoryChildLabelCriterion => ({ label: c.label.trim(), criteria: c.criteria.trim() }),
    );
  }
  if (draft.builderRules !== undefined)
    out.builderRules = draft.builderRules.map(
      (r): FactoryBuilderRule => ({
        label: r.label.trim(),
        provider: r.provider,
        model: r.model.trim(),
      }),
    );
  return out;
}

/**
 * A whole tuning draft as it is sent (`FactoryTuningPatch`): its split fields replaced by
 * `cleanSplitDraft`'s, so a field that clean leaves out isn't sent raw from the draft.
 */
export function withCleanSplit<T extends SplitDraft>(
  tuning: T,
): Omit<T, keyof SplitDraft> & SplitDraft {
  const {
    featureSplitMode: _mode,
    featureSplitGuidance: _guidance,
    childLabelCriteria: _criteria,
    builderRules: _rules,
    ...rest
  } = tuning;
  return { ...rest, ...cleanSplitDraft(tuning) };
}

/** The saved split knobs, for a fresh draft. Settings saved before #649 have none. */
export function splitDraft(t: FactoryTuning): SplitDraft {
  return {
    featureSplitMode: t.featureSplitMode,
    featureSplitGuidance: t.featureSplitGuidance,
    childLabelCriteria: t.childLabelCriteria,
    builderRules: t.builderRules,
  };
}
