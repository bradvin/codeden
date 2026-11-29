import type { FactoryItem } from "@codeden/contracts";
import { Link } from "@tanstack/react-router";
import { Check, CircleDot, Clock, GitFork } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { STAGE_LABEL } from "@/components/factory/meta";
import { isChildActive, isChildDone, SPLIT_STATE_LABEL, splitProgress } from "@/lib/factory-split";

/**
 * A split in the side sheet (#649): the parent's children and how far they are, or a child's
 * parent and prerequisites. The item page has the full proposal and the decision.
 */
export function SplitSummary({
  item,
  projectId,
  waitsOn = [],
}: {
  item: FactoryItem;
  projectId: string;
  /** A child's prerequisites not merged yet, by name (`ViewCard.waitsOn`). */
  waitsOn?: readonly string[];
}) {
  if (item.split && item.split.state !== "whole") {
    const split = item.split;
    const p = splitProgress(split);
    return (
      <section data-testid="sheet-split">
        <SectionLabel className="mb-1.5">
          Feature split
          {(split.state === "tracking" || split.state === "completed") &&
            ` · ${p.merged} of ${p.total} merged`}
        </SectionLabel>
        <p className="mb-1.5 flex items-center gap-1.5 text-2xs">
          <GitFork className="size-3 text-primary" aria-hidden /> {SPLIT_STATE_LABEL[split.state]}
        </p>
        {split.children.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-border bg-card p-2.5">
            {split.children.map((c) => {
              const done = isChildDone(c);
              const waits = c.dependsOn.some((k) => {
                const dep = split.children.find((s) => s.key === k);
                return dep && !isChildDone(dep);
              });
              return (
                <li key={c.key} className="flex items-center gap-2 text-[12.5px]">
                  {done ? (
                    <Check className="size-3.5 shrink-0 text-status-done" aria-label="Merged" />
                  ) : isChildActive(c) ? (
                    <CircleDot
                      className="size-3.5 shrink-0 text-status-running"
                      aria-label={c.stage === "watching" ? "Watching CI on main" : "In progress"}
                    />
                  ) : waits ? (
                    <Clock
                      className="size-3.5 shrink-0 text-status-waiting"
                      aria-label="Waits for a prerequisite"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="mx-[3px] size-2 shrink-0 rounded-full border border-muted-foreground/50"
                    />
                  )}
                  {c.itemId ? (
                    <Link
                      to="/projects/$projectId/factory/$itemId"
                      params={{ projectId, itemId: c.itemId }}
                      className="min-w-0 flex-1 truncate text-primary hover:underline"
                    >
                      {c.issue ? `#${c.issue.number} ` : ""}
                      {c.title}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  )}
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {c.stage ? STAGE_LABEL[c.stage].label : c.issue ? "Filed" : "Proposed"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }
  if (item.splitChild) {
    const link = item.splitChild;
    return (
      <p
        className="flex items-start gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-2xs"
        data-testid="sheet-split-child"
      >
        <GitFork className="mt-px size-3 shrink-0 text-primary" aria-hidden />
        <span>
          Part of{" "}
          <Link
            to="/projects/$projectId/factory/$itemId"
            params={{ projectId, itemId: link.parentId }}
            className="text-primary hover:underline"
          >
            #{link.parentIssue.number}
          </Link>
          {waitsOn.length > 0
            ? `. Waits for ${waitsOn.join(", ")} to merge and finish the CI watch on main before it builds.`
            : link.dependsOn.length > 0
              ? ". Its prerequisites have merged."
              : ", independent of its siblings."}
        </span>
      </p>
    );
  }
  return null;
}
