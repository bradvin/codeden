import type {
  FactoryBuilderRouting,
  FactoryItem,
  FactorySplit,
  FactorySplitChild,
  FactorySplitChildLink,
} from "@codeden/contracts";
import { Link } from "@tanstack/react-router";
import { Check, CircleDot, Clock, GitFork, Route, TriangleAlert } from "lucide-react";
import { SectionLabel } from "@/components/common/bits";
import { useFactoryItem } from "@/lib/factory";
import {
  childName,
  isChildDone,
  prerequisitesOf,
  SPLIT_STATE_LABEL,
  splitNeed,
  splitProgress,
} from "@/lib/factory-split";
import { platform } from "@/lib/platform";
import { useSnapshotData } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { STAGE_LABEL } from "./meta";
import { SplitDecision } from "./split-decision";

/**
 * Feature splitting on the item page (#649): the parent's proposal or progress with its children,
 * a child's parent and prerequisites, and why its builder was chosen.
 */

function LabelChip({ label }: { label: string }) {
  return (
    <span className="rounded-full border border-primary/30 bg-primary/[0.06] px-1.5 font-mono text-[10.5px] leading-4 text-primary">
      {label}
    </span>
  );
}

function IssueLink({ issue }: { issue: NonNullable<FactorySplitChildLink["issue"]> }) {
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-primary hover:underline"
      onClick={() => platform.openExternal(issue.url)}
    >
      <CircleDot className="size-3" />#{issue.number}
    </button>
  );
}

/** One planned child: what it delivers, how it is accepted, what it needs first, its labels. */
function ChildRow({
  child,
  index,
  siblings,
  projectId,
  open,
}: {
  child: FactorySplitChildLink;
  index: number;
  siblings: FactorySplitChildLink[];
  projectId: string;
  /** Expanded: a proposal you are reviewing. */
  open: boolean;
}) {
  const needs = child.dependsOn.map((key) => siblings.find((s) => s.key === key));
  const waiting = needs.filter((s) => s && !isChildDone(s));
  const stage = child.stage ? STAGE_LABEL[child.stage] : null;
  return (
    <li className="border-b border-border last:border-b-0" data-testid="split-child">
      <details open={open} className="group">
        <summary className="flex cursor-pointer list-none items-start gap-2.5 px-3.5 py-2.5 hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
          <span
            className={cn(
              "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-3xs font-medium tabular-nums",
              isChildDone(child) ? "bg-status-done/15 text-status-done" : "bg-muted",
            )}
          >
            {isChildDone(child) ? <Check className="size-3" aria-label="Merged" /> : index + 1}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-snug font-medium">{child.title}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
              {(child.labels ?? []).map((l) => (
                <LabelChip key={l} label={l} />
              ))}
              {child.dependsOn.length === 0 ? (
                <span>Independent</span>
              ) : (
                <span className={cn(waiting.length > 0 && child.issue && "text-status-waiting")}>
                  Needs {needs.map((s, i) => (s ? childName(s) : child.dependsOn[i])).join(", ")}{" "}
                  first
                </span>
              )}
              {stage && <span>· {stage.label}</span>}
            </span>
          </span>
          <span className="shrink-0 text-2xs">
            {child.itemId ? (
              <Link
                to="/projects/$projectId/factory/$itemId"
                params={{ projectId, itemId: child.itemId }}
                className="text-primary hover:underline"
                onClick={(e) => e.stopPropagation()}
              >
                {child.issue ? `#${child.issue.number}` : "Open"} →
              </Link>
            ) : child.issue ? (
              <IssueLink issue={child.issue} />
            ) : (
              <span className="text-muted-foreground">Not filed</span>
            )}
          </span>
        </summary>
        <div className="space-y-2 px-3.5 pb-3 pl-11 text-[12.5px]">
          <p className="leading-relaxed whitespace-pre-wrap text-foreground/90">{child.scope}</p>
          <div>
            <p className="text-2xs font-medium text-muted-foreground">Acceptance criteria</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {child.acceptanceCriteria.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </li>
  );
}

function ProgressBar({ split }: { split: FactorySplit }) {
  const p = splitProgress(split);
  if (p.total === 0) return null;
  const pct = (n: number) => `${(n / p.total) * 100}%`;
  return (
    <div className="space-y-1" data-testid="split-progress">
      <div
        className="flex h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Children merged"
        aria-valuemin={0}
        aria-valuemax={p.total}
        aria-valuenow={p.merged}
      >
        <span className="bg-status-done" style={{ width: pct(p.merged) }} />
        <span className="bg-status-running" style={{ width: pct(p.active) }} />
        <span className="bg-status-failed" style={{ width: pct(p.stopped) }} />
      </div>
      <p className="text-2xs text-muted-foreground">
        {p.merged} of {p.total} merged
        {p.active > 0 && ` · ${p.active} in progress`}
        {p.stopped > 0 && ` · ${p.stopped} stopped`}
        {p.unfiled > 0 && ` · ${p.unfiled} not filed yet`}
      </p>
    </div>
  );
}

/**
 * A feature considered for splitting: the proposal with the decision while it waits for you, a
 * failed plan with retry, or the children's progress once filed. Nothing for other items.
 */
export function SplitCard({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const split = item.split;
  if (!split) return null;
  const need = splitNeed(item);
  const proposing = split.state === "pending" || split.state === "approved";
  return (
    <section data-testid="split-card" data-split-state={split.state}>
      <SectionLabel className="mb-2">Feature split</SectionLabel>
      <div
        className={cn(
          "space-y-3 rounded-xl border p-4 text-[13px]",
          need === "review_split" && "border-status-waiting/35 bg-status-waiting/[0.06]",
          need === "retry_split" && "border-status-failed/35 bg-status-failed/[0.05]",
          !need && "border-border bg-card",
        )}
      >
        <div className="flex items-start gap-2">
          {split.state === "failed" ? (
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-status-failed" />
          ) : (
            <GitFork className="mt-0.5 size-3.5 shrink-0 text-primary" />
          )}
          <div className="min-w-0">
            <p className="font-medium">{SPLIT_STATE_LABEL[split.state]}</p>
            <p className="mt-0.5 leading-relaxed text-muted-foreground">{split.reason}</p>
          </div>
        </div>
        {need === "review_split" && (
          <p className="text-2xs text-muted-foreground">
            Approve to file {split.children.length} linked child issues; this feature then tracks
            them without a builder of its own. Keep it whole to build it as one feature. Nothing is
            written to GitHub until you decide.
          </p>
        )}
        {(split.state === "tracking" || split.state === "completed") && (
          <ProgressBar split={split} />
        )}
        {split.children.length > 0 && (
          <ol className="overflow-hidden rounded-lg border border-border bg-background/70">
            {split.children.map((c, i) => (
              <ChildRow
                key={c.key}
                child={c}
                index={i}
                siblings={split.children}
                projectId={projectId}
                open={proposing}
              />
            ))}
          </ol>
        )}
        {need && (
          <SplitDecision
            projectId={projectId}
            itemId={item.id}
            revision={split.revision}
            failed={need === "retry_split"}
          />
        )}
      </div>
    </section>
  );
}

/** A split child: its parent feature and the prerequisites it waits for. */
export function SplitChildCard({ item, projectId }: { item: FactoryItem; projectId: string }) {
  const link = item.splitChild;
  if (!link) return null;
  return <SplitChildBody item={item} link={link} projectId={projectId} />;
}

function SplitChildBody({
  item,
  link,
  projectId,
}: {
  item: FactoryItem;
  link: FactorySplitChild;
  projectId: string;
}) {
  const parent = useFactoryItem(projectId, link.parentId);
  const parentItem = parent.data?.item;
  const prereqs = prerequisitesOf(link, parentItem?.split);
  const waiting = prereqs.filter((p) => !p.child || !isChildDone(p.child));
  const live = !["merged", "watching", "rejected", "reverted"].includes(item.stage);
  return (
    <section data-testid="split-child-card">
      <SectionLabel className="mb-2">Part of a split feature</SectionLabel>
      <div className="space-y-2.5 rounded-xl border border-border bg-card p-4 text-[13px]">
        <p className="flex items-start gap-2">
          <GitFork className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>
            One child of{" "}
            <Link
              to="/projects/$projectId/factory/$itemId"
              params={{ projectId, itemId: link.parentId }}
              className="text-primary hover:underline"
            >
              #{link.parentIssue.number}
              {parentItem ? ` ${parentItem.title}` : ""}
            </Link>
            {parentItem?.split && (
              <span className="text-muted-foreground">
                {" "}
                · {splitProgress(parentItem.split).merged} of {parentItem.split.children.length}{" "}
                merged
              </span>
            )}
          </span>
        </p>
        {prereqs.length === 0 ? (
          <p className="text-2xs text-muted-foreground">
            Independent: it can build as soon as an agent is free.
          </p>
        ) : (
          <div>
            <p className="text-2xs text-muted-foreground">
              {waiting.length > 0 && live
                ? `Waits for ${waiting.length === 1 ? "this prerequisite" : "these prerequisites"} to merge and finish the CI watch on main before it builds:`
                : "Prerequisites:"}
            </p>
            <ul className="mt-1.5 space-y-1" data-testid="split-prerequisites">
              {prereqs.map(({ key, child }) => {
                const done = child ? isChildDone(child) : false;
                return (
                  <li key={key} className="flex items-center gap-2 text-[12.5px]">
                    {done ? (
                      <Check className="size-3.5 shrink-0 text-status-done" aria-label="Merged" />
                    ) : child?.stage === "watching" ? (
                      <CircleDot
                        className="size-3.5 shrink-0 text-status-running"
                        aria-label="Merged, waiting for CI on main"
                      />
                    ) : (
                      <Clock
                        className="size-3.5 shrink-0 text-status-waiting"
                        aria-label="Not merged yet"
                      />
                    )}
                    {child?.itemId ? (
                      <Link
                        to="/projects/$projectId/factory/$itemId"
                        params={{ projectId, itemId: child.itemId }}
                        className="min-w-0 truncate text-primary hover:underline"
                      >
                        {child.issue ? `#${child.issue.number} ` : ""}
                        {child.title}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate">{child?.title ?? key}</span>
                    )}
                    {child?.stage && (
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {STAGE_LABEL[child.stage].label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** "Builder choice": the provider and model picked at dispatch, and the rule that picked them. */
export function BuilderRoutingNote({
  routing,
  className,
}: {
  routing: FactoryBuilderRouting | null | undefined;
  className?: string;
}) {
  const providers = useSnapshotData((s) => s.runner.providers, []);
  if (!routing) return null;
  const provider = providers.find((p) => p.id === routing.provider);
  const model = provider?.models.find(
    (m) => m.id === routing.model || m.resolvedId === routing.model,
  );
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-2xs",
        className,
      )}
      data-testid="builder-routing"
    >
      <Route className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0">
        <span className="font-medium">
          Builder: {provider?.displayName ?? routing.provider}
          {routing.model ? ` · ${model?.label ?? routing.model}` : " · provider default"}
        </span>
        <span className="block text-muted-foreground">{routing.reason}</span>
      </span>
    </div>
  );
}
