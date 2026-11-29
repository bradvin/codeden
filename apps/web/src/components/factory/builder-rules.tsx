import type { FactoryBuilderRule, ProviderInfo } from "@codeden/contracts";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Field } from "@/components/automations/form-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSetupStatus, useSnapshotData } from "@/lib/queries";
import { ModelSelect, ProviderSelect } from "./agents-tuning";
import { moveItem, useRowKeys } from "./ordered-rows";
import { SPLIT_LIMITS } from "./split-tuning-checks";

/** The model a rule starts on when its provider is chosen: the provider's default, else its first. */
function startingModel(provider: ProviderInfo | undefined): string {
  return (provider?.models.find((m) => m.isDefault) ?? provider?.models[0])?.id ?? "";
}

/**
 * "Builder rules" (#649): label → provider and model, in priority order. When a builder starts,
 * the first rule whose label the issue has now picks it; a rule whose provider or model can't run
 * falls back to the usual builder. Rows move up and down with buttons, so the order is reachable
 * from the keyboard, and focus follows the row that moved.
 */
export function BuilderRulesEditor({
  rules,
  problems,
  onChange,
}: {
  rules: FactoryBuilderRule[];
  /** One message (or null) per row, from `splitProblems`. */
  problems: (string | null)[];
  onChange: (rules: FactoryBuilderRule[]) => void;
}) {
  const id = useId();
  const rows = useRowKeys(rules.length);
  const providers = useSnapshotData((s) => s.runner.providers, []);
  const checks = useSetupStatus({ staleTime: 60_000 }).data?.checks;
  const list = useRef<HTMLOListElement>(null);
  // After a move, focus stays with the moved row's button (or its other one at an end).
  const refocus = useRef<{ key: string; dir: "up" | "down" } | null>(null);
  useEffect(() => {
    const want = refocus.current;
    if (!want || !list.current) return;
    refocus.current = null;
    const row = list.current.querySelector(`[data-rule-key="${want.key}"]`);
    const other = want.dir === "up" ? "down" : "up";
    const button =
      row?.querySelector<HTMLButtonElement>(`button[data-move="${want.dir}"]:not(:disabled)`) ??
      row?.querySelector<HTMLButtonElement>(`button[data-move="${other}"]`);
    button?.focus();
  });

  const set = (index: number, patch: Partial<FactoryBuilderRule>) =>
    onChange(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const move = (index: number, dir: "up" | "down") => {
    const to = dir === "up" ? index - 1 : index + 1;
    refocus.current = { key: rows.keys[index] ?? "", dir };
    rows.move(index, to);
    onChange(moveItem(rules, index, to));
  };

  return (
    <div className="space-y-2" data-testid="builder-rules">
      {rules.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-2xs text-muted-foreground">
          No rules: builders use the choices under Agents.
        </p>
      ) : (
        <ol ref={list} className="space-y-2" aria-label="Builder rules, highest priority first">
          {rules.map((rule, index) => {
            const key = rows.keys[index] ?? String(index);
            const rowId = `${id}-${key}`;
            const problem = problems[index] ?? null;
            const name = rule.label.trim() ? `the ${rule.label.trim()} rule` : `rule ${index + 1}`;
            return (
              <li
                key={key}
                data-rule-key={key}
                data-testid="builder-rule"
                className="rounded-lg border border-border bg-background/60 p-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-medium tabular-nums">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                    {index === 0 ? "Checked first" : `Checked if rule ${index} doesn't match`}
                  </span>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    data-move="up"
                    disabled={index === 0}
                    onClick={() => move(index, "up")}
                    aria-label={`Move ${name} up`}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    data-move="down"
                    disabled={index === rules.length - 1}
                    onClick={() => move(index, "down")}
                    aria-label={`Move ${name} down`}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    onClick={() => {
                      rows.remove(index);
                      onChange(rules.filter((_, i) => i !== index));
                    }}
                    aria-label={`Remove ${name}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <Field label="Issue label" htmlFor={`${rowId}-label`}>
                    <Input
                      id={`${rowId}-label`}
                      value={rule.label}
                      maxLength={SPLIT_LIMITS.label}
                      placeholder="ui"
                      aria-invalid={problem !== null && !rule.label.trim() ? true : undefined}
                      aria-describedby={problem ? `${rowId}-problem` : undefined}
                      onChange={(e) => set(index, { label: e.target.value })}
                      className="font-mono text-[12.5px]"
                    />
                  </Field>
                  <ProviderSelect
                    id={`${rowId}-provider`}
                    label="Provider"
                    providers={providers}
                    checks={checks}
                    value={rule.provider}
                    autoValue=""
                    autoLabel="Choose a provider"
                    meanwhile="this rule is skipped and the usual builder runs"
                    onChange={(provider) =>
                      set(index, {
                        provider,
                        model: startingModel(providers.find((p) => p.id === provider)),
                      })
                    }
                  />
                  <ModelSelect
                    id={`${rowId}-model`}
                    label="Model"
                    provider={providers.find((p) => p.id === rule.provider)}
                    value={rule.model || null}
                    emptyLabel="Choose a model"
                    onChange={(model) => set(index, { model: model ?? "" })}
                  />
                </div>
                {problem && (
                  <p id={`${rowId}-problem`} className="mt-1.5 text-3xs text-status-failed">
                    {problem}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={rules.length >= SPLIT_LIMITS.rows}
        onClick={() => {
          rows.add();
          onChange([...rules, { label: "", provider: "", model: "" }]);
        }}
      >
        <Plus /> Add a builder rule
      </Button>
    </div>
  );
}
