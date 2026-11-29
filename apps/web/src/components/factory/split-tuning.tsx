import type { FactoryChildLabelCriterion, FactorySplitMode } from "@codeden/contracts";
import { Plus, Trash2 } from "lucide-react";
import { useId } from "react";
import { Field } from "@/components/automations/form-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BuilderRulesEditor } from "./builder-rules";
import { useRowKeys } from "./ordered-rows";
import { SPLIT_LIMITS, type SplitDraft, splitProblems } from "./split-tuning-checks";

const SELECT =
  "h-9 w-full rounded-md border border-border bg-background px-2.5 text-[13px] disabled:opacity-60";

const MODES: Array<{ id: FactorySplitMode; label: string; help: string }> = [
  {
    id: "whole",
    label: "Keep features whole",
    help: "Each feature issue is built as one piece of work, by one builder.",
  },
  {
    id: "approval",
    label: "Propose splits for my approval",
    help: "Before a feature is built, the planner may propose independently deliverable children. Nothing is filed on GitHub until you approve the split on the feature's work item.",
  },
  {
    id: "automatic",
    label: "Split automatically",
    help: "The planner files the child issues itself when a feature has independently deliverable parts. The parent tracks them; dependent children wait for their prerequisites to merge.",
  },
];

const GUIDANCE_PLACEHOLDER =
  "Split UI and API changes when each has its own acceptance criteria. Keep small form changes that use an existing API together.";

/**
 * "Feature planning" in Factory Tuning (#649): whether features are kept whole (the default),
 * proposed for a split you approve, or split automatically; the project's guidance for the
 * planner; and the criteria that label each child. Settings saved before #649 read as whole.
 */
export function SplitTuning({
  value,
  dark,
  onChange,
}: {
  value: SplitDraft;
  /** A dark factory: a proposed split still waits for you on the work item. */
  dark: boolean;
  onChange: (next: SplitDraft) => void;
}) {
  const id = useId();
  const mode = value.featureSplitMode ?? "whole";
  const problems = splitProblems(value);
  const help = MODES.find((m) => m.id === mode)?.help;
  return (
    <div className="space-y-3 border-t border-border pt-4" data-testid="split-tuning">
      <div>
        <p className="text-[13px] font-medium">Feature planning</p>
        <p className="text-3xs text-muted-foreground">
          A feature with independently deliverable parts, a saved-search picker and its API say, can
          be split into child issues with their own scope, acceptance criteria and prerequisites.
          Independent children build side by side.
        </p>
      </div>
      <Field
        label="Large features"
        htmlFor={`${id}-mode`}
        help={
          mode === "approval" && dark ? `${help} A dark factory still waits for you here.` : help
        }
      >
        <select
          id={`${id}-mode`}
          className={SELECT}
          value={mode}
          onChange={(e) =>
            onChange({ ...value, featureSplitMode: e.target.value as FactorySplitMode })
          }
        >
          {MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>
      {mode !== "whole" && (
        <>
          <Field
            label="When to split"
            htmlFor={`${id}-guidance`}
            hint="The planner reads this with the vision before each feature is built. Without guidance it splits only when the parts are clearly independent."
            help={
              problems.guidance ? (
                <span className="text-status-failed">{problems.guidance}</span>
              ) : (
                "Optional. Describe what makes a split worthwhile in this project."
              )
            }
          >
            <Textarea
              id={`${id}-guidance`}
              value={value.featureSplitGuidance ?? ""}
              placeholder={GUIDANCE_PLACEHOLDER}
              maxLength={SPLIT_LIMITS.guidance}
              onChange={(e) => onChange({ ...value, featureSplitGuidance: e.target.value })}
              className="min-h-20 text-[13px]"
            />
          </Field>
          <ChildLabelCriteria
            criteria={value.childLabelCriteria ?? []}
            problems={problems.criteria}
            onChange={(childLabelCriteria) => onChange({ ...value, childLabelCriteria })}
          />
        </>
      )}
    </div>
  );
}

/** Label → criteria rows: each child gets the labels whose criteria its own scope meets. */
function ChildLabelCriteria({
  criteria,
  problems,
  onChange,
}: {
  criteria: FactoryChildLabelCriterion[];
  problems: (string | null)[];
  onChange: (next: FactoryChildLabelCriterion[]) => void;
}) {
  const id = useId();
  const rows = useRowKeys(criteria.length);
  const set = (index: number, patch: Partial<FactoryChildLabelCriterion>) =>
    onChange(criteria.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-2" data-testid="child-label-criteria">
      <div>
        <p className="text-xs font-medium">Child labels</p>
        <p className="text-3xs text-muted-foreground">
          Optional. Each child is judged on its own scope. A builder rule for the label then picks
          who builds it.
        </p>
      </div>
      {criteria.length > 0 && (
        <ul className="space-y-2">
          {criteria.map((c, index) => {
            const key = rows.keys[index] ?? String(index);
            const rowId = `${id}-${key}`;
            const problem = problems[index] ?? null;
            const name = c.label.trim()
              ? `the ${c.label.trim()} label criteria`
              : `label criteria ${index + 1}`;
            return (
              <li
                key={key}
                data-testid="child-label-criterion"
                className="grid gap-2 rounded-lg border border-border bg-background/60 p-2.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]"
              >
                <Field label="Label" htmlFor={`${rowId}-label`}>
                  <Input
                    id={`${rowId}-label`}
                    value={c.label}
                    maxLength={SPLIT_LIMITS.label}
                    placeholder="ui"
                    aria-describedby={problem ? `${rowId}-problem` : undefined}
                    onChange={(e) => set(index, { label: e.target.value })}
                    className="font-mono text-[12.5px]"
                  />
                </Field>
                <Field label="Applies when" htmlFor={`${rowId}-criteria`}>
                  <Textarea
                    id={`${rowId}-criteria`}
                    value={c.criteria}
                    maxLength={SPLIT_LIMITS.criteria}
                    placeholder="The child's main deliverable changes what people see or how they interact with the product."
                    aria-describedby={problem ? `${rowId}-problem` : undefined}
                    onChange={(e) => set(index, { criteria: e.target.value })}
                    className="min-h-16 text-[12.5px]"
                  />
                </Field>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="justify-self-end sm:mt-6"
                  onClick={() => {
                    rows.remove(index);
                    onChange(criteria.filter((_, i) => i !== index));
                  }}
                  aria-label={`Remove ${name}`}
                >
                  <Trash2 />
                </Button>
                {problem && (
                  <p id={`${rowId}-problem`} className="text-3xs text-status-failed sm:col-span-3">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={criteria.length >= SPLIT_LIMITS.rows}
        onClick={() => {
          rows.add();
          onChange([...criteria, { label: "", criteria: "" }]);
        }}
      >
        <Plus /> Add a label
      </Button>
    </div>
  );
}

/**
 * "Builder rules" in Factory Tuning (#649): they apply to every issue's current labels, set by the
 * planner or by hand on GitHub, so they work with any feature planning mode.
 */
export function BuilderRulesTuning({
  value,
  onChange,
}: {
  value: SplitDraft;
  onChange: (next: SplitDraft) => void;
}) {
  const problems = splitProblems(value);
  return (
    <div className="space-y-3 border-t border-border pt-4" data-testid="builder-rules-tuning">
      <div>
        <p className="text-[13px] font-medium">Builder rules</p>
        <p className="text-3xs text-muted-foreground">
          When a builder starts, the factory reads the issue's labels on GitHub then, so you can
          correct them while it waits. The first rule that matches picks the provider and model. If
          it can't run, or no rule matches, the usual choice under Agents builds it. The work item
          says which rule applied.
        </p>
      </div>
      <BuilderRulesEditor
        rules={value.builderRules ?? []}
        problems={problems.rules}
        onChange={(builderRules) => onChange({ ...value, builderRules })}
      />
    </div>
  );
}
