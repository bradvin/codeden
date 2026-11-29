import type {
  FactoryBuilderRouting,
  FactorySplit,
  FactorySplitChildLink,
  FactorySplitDecisionRequest,
  FactoryStatus,
  FactoryTuning,
  FactoryWorkItem,
} from "@codeden/contracts";
import { ApiRequestError } from "../http";
import { gh } from "./fixtures/helpers";

/**
 * The mock's feature splitting and builder rules (#649), on the storefront demo:
 * - "Saved searches" (#163) waits for you to approve a proposed split into its API and its picker;
 * - "Share a wishlist" (#164) failed to plan, for Retry planning or Keep whole.
 *
 * Approve, keep whole and retry work in place. Open the mock UI with `?mock-split=<scenario>` to
 * start further along, for screenshots:
 * - `tracking`: the split is approved; the API builds (Codex, by the "api" rule), the picker
 *   waits for it;
 * - `progress`: the API merged; the picker builds on Claude Code by the "ui" rule;
 * - `fallback`: as `progress`, but the "ui" rule's model isn't offered, so the usual builder runs.
 * `?mock-split-replanned` revises the saved-search proposal a few seconds after the page opens
 * without telling it, so a decision made on the page is refused (409 `split_changed`).
 */

const sf = gh("hearth-co/storefront");

export const SPLIT_DEMO = {
  projectId: "p-storefront",
  parentId: "fw-ss",
  failedId: "fw-wl",
  apiId: "fw-ss-api",
  pickerId: "fw-ss-picker",
} as const;

type Scenario = "proposed" | "tracking" | "progress" | "fallback";

function scenario(): Scenario {
  const v = new URLSearchParams(globalThis.location?.search ?? "").get("mock-split");
  return v === "tracking" || v === "progress" || v === "fallback" ? v : "proposed";
}

/** The demo project's Factory Tuning: approval mode, guidance, label criteria and two rules. */
export const DEMO_SPLIT_TUNING: Pick<
  FactoryTuning,
  "featureSplitMode" | "featureSplitGuidance" | "childLabelCriteria" | "builderRules"
> = {
  featureSplitMode: "approval",
  featureSplitGuidance:
    "Split UI and API changes when each has its own acceptance criteria. Keep small form changes that use an existing API together.",
  childLabelCriteria: [
    {
      label: "ui",
      criteria:
        "The child's main deliverable changes what people see or how they interact with the storefront.",
    },
    {
      label: "api",
      criteria: "The child adds or changes server endpoints, storage or migrations.",
    },
  ],
  builderRules: [
    { label: "ui", provider: "claude", model: "opus" },
    { label: "api", provider: "codex", model: "gpt-6.1-sol" },
  ],
};

const API_CHILD: FactorySplitChildLink = {
  key: "saved-search-api",
  title: "Saved search storage and API",
  scope:
    "Store a shopper's saved searches (query, filters, sort, a name) per account, with endpoints to list, create, rename and delete them. Limit each account to 25.",
  acceptanceCriteria: [
    "GET /api/saved-searches lists the signed-in shopper's searches, newest first",
    "POST, PATCH and DELETE create, rename and remove one; a 26th returns 409",
    "Searches are private to their account and covered by API tests",
  ],
  dependsOn: [],
  labels: ["api"],
};

const PICKER_CHILD: FactorySplitChildLink = {
  key: "saved-search-picker",
  title: "Saved search picker in the search bar",
  scope:
    "A Saved button beside the search bar opens a picker listing the shopper's saved searches. Choosing one applies its query and filters; Save current search names and stores the current one.",
  acceptanceCriteria: [
    "The picker lists saved searches and applies one in a single click",
    "Save current search asks for a name and shows the new entry at once",
    "Keyboard and screen reader users can open, choose and dismiss the picker",
  ],
  dependsOn: ["saved-search-api"],
  labels: ["ui"],
};

const PROPOSAL_REASON =
  "The storage and API can ship and be tested on their own, and the picker has its own acceptance criteria that depend on that API.";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

const PROVIDER_NAME: Record<string, string> = { claude: "Claude Code", codex: "Codex" };

/** The builder a child gets by its labels, from the demo's rules (as the server picks at dispatch). */
function routingFor(labels: readonly string[]): FactoryBuilderRouting | undefined {
  const rule = (DEMO_SPLIT_TUNING.builderRules ?? []).find((r) =>
    labels.some((l) => l.toLowerCase() === r.label.toLowerCase()),
  );
  if (!rule) return undefined;
  const name = PROVIDER_NAME[rule.provider] ?? rule.provider;
  if (rule.label === "ui" && scenario() === "fallback") {
    return {
      provider: "codex",
      model: null,
      reason: `The rule for “${rule.label}” prefers ${name} with ${rule.model}. That model is unavailable from the runner. Using ordinary builder selection.`,
    };
  }
  return {
    provider: rule.provider,
    model: rule.model,
    reason: `The rule for “${rule.label}” selected ${name} with ${rule.model}.`,
  };
}

/** A work item shaped like the rest of the demo's (the mock's `work()` output). */
function base(
  id: string,
  title: string,
  issue: number,
  patch: Partial<FactoryWorkItem>,
): FactoryWorkItem {
  const since = minutesAgo(patch.stage === "building" ? 12 : 26);
  return {
    id,
    title,
    workKey: `issue:${issue}`,
    issue: sf.issue(issue, title),
    pr: null,
    score: null,
    sessionId: null,
    reviewerSessionId: null,
    activeSessionId: null,
    stage: "backlog",
    step: "queued",
    type: "feature",
    trust: "trusted",
    author: "hearth-co",
    source: "issue",
    specApproval: null,
    attempts: 0,
    reason: null,
    note: null,
    failureKind: null,
    ownedPr: null,
    recovering: false,
    checks: null,
    stepSince: since,
    mergedAt: null,
    finishedAt: null,
    cost: null,
    updatedAt: since,
    ...patch,
  };
}

const proposal = (revision: string): FactorySplit => ({
  state: "pending",
  revision,
  reason: PROPOSAL_REASON,
  children: [API_CHILD, PICKER_CHILD],
});

/** The first issue number each demo parent's children are filed under, so they stay stable. */
const FIRST_CHILD_ISSUE: Record<string, number> = {
  [SPLIT_DEMO.parentId]: 165,
  [SPLIT_DEMO.failedId]: 167,
};
/** The saved-search children keep the ids the scenarios and tests know. */
const CHILD_ITEM_ID: Record<string, string> = {
  [API_CHILD.key]: SPLIT_DEMO.apiId,
  [PICKER_CHILD.key]: SPLIT_DEMO.pickerId,
};
const CHILD_SESSION: Record<string, string> = { [API_CHILD.key]: "s-search" };

/**
 * A split as filed: the plan the parent carries (same revision, the server keeps it on
 * approval), one issue and work item per child, linked to the parent with its prerequisites.
 * Children in `merged` are done; a child whose prerequisites all merged builds, the rest wait.
 */
function fileSplit(
  s: FactoryStatus,
  parent: FactoryWorkItem,
  split: FactorySplit,
  merged: ReadonlySet<string> = new Set(),
): { split: FactorySplit; children: FactoryWorkItem[] } {
  const highest = Math.max(
    0,
    ...[...s.backlog, ...s.inProgress, ...s.recent].map((w) => w.issue?.number ?? 0),
  );
  const first = FIRST_CHILD_ISSUE[parent.id] ?? highest + 1;
  const parentIssue = parent.issue ?? sf.issue(0, parent.title);
  const filed = split.children.map((plan, i) => {
    const number = first + i;
    const itemId = CHILD_ITEM_ID[plan.key] ?? `${parent.id}-${plan.key}`;
    const done = merged.has(plan.key);
    const stage: FactoryWorkItem["stage"] = done
      ? "merged"
      : plan.dependsOn.every((k) => merged.has(k))
        ? "building"
        : "backlog";
    const session = CHILD_SESSION[plan.key] ?? null;
    const routing = stage === "backlog" ? undefined : routingFor(plan.labels ?? []);
    const item = base(itemId, plan.title, number, {
      stage,
      step: done ? "done" : stage === "building" ? (session ? "implement" : "analyze") : "queued",
      splitChild: {
        parentId: parent.id,
        parentIssue,
        key: plan.key,
        dependsOn: plan.dependsOn,
      },
      ...(routing && { builderRouting: routing }),
      ...(done
        ? {
            mergedAt: minutesAgo(40),
            finishedAt: minutesAgo(40),
            // The demo's pull requests run 104 behind their issues (#165 → PR #61).
            pr: sf.pr(number - 104, plan.title, "merged"),
          }
        : stage === "building" && session
          ? { sessionId: session, activeSessionId: session }
          : {}),
    });
    const link: FactorySplitChildLink = {
      ...plan,
      issue: sf.issue(number, plan.title),
      itemId,
      stage,
    };
    return { link, item };
  });
  return {
    split: { ...split, state: "tracking", children: filed.map((f) => f.link) },
    children: filed.map((f) => f.item),
  };
}

/** Put a work item into the lists by its stage, replacing an earlier copy. */
function place(s: FactoryStatus, w: FactoryWorkItem): FactoryStatus {
  const drop = (list: FactoryWorkItem[]) => list.filter((x) => x.id !== w.id);
  const next = {
    ...s,
    backlog: drop(s.backlog),
    inProgress: drop(s.inProgress),
    recent: drop(s.recent),
    viewRecent: drop(s.viewRecent),
  };
  if (w.stage === "backlog" || w.stage === "candidate") next.backlog = [w, ...next.backlog];
  else if (w.stage === "merged") {
    next.recent = [w, ...next.recent];
    next.viewRecent = [w, ...next.viewRecent];
  } else next.inProgress = [...next.inProgress, w];
  return next;
}

const DEMO_PARENTS: readonly string[] = [SPLIT_DEMO.parentId, SPLIT_DEMO.failedId];

/** A demo parent or one of the children filed for it. */
const isDemoItem = (w: FactoryWorkItem) =>
  DEMO_PARENTS.includes(w.id) ||
  (w.splitChild != null && DEMO_PARENTS.includes(w.splitChild.parentId));

/**
 * The demo's split items, added to a fresh storefront status. `carried` is the status before a
 * settings save rebuilt it: decisions made so far stay.
 */
export function withSplitDemo(s: FactoryStatus, carried?: FactoryStatus): FactoryStatus {
  if (s.projectId !== SPLIT_DEMO.projectId) return s;
  if (carried) {
    const kept = [...carried.backlog, ...carried.inProgress, ...carried.recent].filter(isDemoItem);
    if (kept.length > 0) return kept.reduce(place, s);
  }
  const sc = scenario();
  const failed = base(SPLIT_DEMO.failedId, "Share a wishlist", 164, {
    note: "Feature planning failed: The utility model returned invalid JSON for a feature split plan",
    split: {
      state: "failed",
      revision: "rev-wl-1",
      reason:
        "Feature planning failed: The utility model returned invalid JSON for a feature split plan",
      children: [],
    },
  });
  let next = place(s, failed);
  if (sc === "proposed") {
    const parent = base(SPLIT_DEMO.parentId, "Saved searches", 163, {
      note: "Waiting for split approval",
      split: proposal("rev-ss-1"),
    });
    return place(next, parent);
  }
  const parent = base(SPLIT_DEMO.parentId, "Saved searches", 163, {});
  const t = fileSplit(
    next,
    parent,
    { ...proposal("rev-ss-1"), state: "approved" },
    new Set(sc === "tracking" ? [] : [API_CHILD.key]),
  );
  next = place(next, { ...parent, split: t.split });
  return t.children.reduce(place, next);
}

/** A split child's issue text and criteria, from its parent's plan. */
export function childDetails(
  s: FactoryStatus,
  w: FactoryWorkItem,
): { summary: string; acceptanceCriteria: string[] } | null {
  const link = w.splitChild;
  if (!link) return null;
  const plan = find(s, link.parentId)?.split?.children.find((c) => c.key === link.key);
  return plan ? { summary: plan.scope, acceptanceCriteria: plan.acceptanceCriteria } : null;
}

const find = (s: FactoryStatus, id: string) =>
  [...s.backlog, ...s.inProgress, ...s.recent].find((w) => w.id === id);

/** A new plan's revision after `rev`: "rev-wl-1" → "rev-wl-2" (deterministic, for the tests). */
function nextRevision(rev: string): string {
  const m = /^(.*-)(\d+)$/.exec(rev);
  return m ? `${m[1]}${Number(m[2]) + 1}` : `${rev}-2`;
}

/**
 * A person's split decision, as the server takes it: refused when the plan shown was revised
 * (409 `split_changed`) or nothing matching waits (409 `split_not_pending`). Approving files the
 * children (straight to tracking in the mock); retrying plans again a moment later (`later`).
 */
export function decideMockSplit(
  s: FactoryStatus,
  itemId: string,
  req: FactorySplitDecisionRequest,
  later: (update: (s: FactoryStatus) => FactoryStatus) => void,
): FactoryStatus {
  const w = find(s, itemId);
  const split = w?.split;
  if (!w || !split || split.revision !== req.revision) {
    throw new ApiRequestError(
      409,
      "split_changed",
      "The feature plan changed. Refresh it before deciding.",
    );
  }
  const waiting =
    w.stage === "backlog" &&
    ((split.state === "pending" && req.decision !== "retry") ||
      (split.state === "failed" && req.decision !== "approve"));
  if (!waiting) {
    throw new ApiRequestError(
      409,
      "split_not_pending",
      "This feature has no matching split decision waiting.",
    );
  }
  if (req.decision === "keep_whole") {
    return place(s, {
      ...w,
      note: null,
      split: {
        state: "whole",
        revision: nextRevision(split.revision),
        reason: "Kept whole by a maintainer.",
        children: [],
      },
    });
  }
  if (req.decision === "retry") {
    later((cur) => {
      const now = find(cur, itemId);
      if (!now || now.split) return cur;
      return place(cur, {
        ...now,
        note: "Waiting for split approval",
        split: {
          state: "pending",
          revision: nextRevision(split.revision),
          reason:
            "Sharing needs a public link endpoint that stands on its own, and the share sheet has its own acceptance criteria.",
          children: [
            {
              key: "wishlist-share-links",
              title: "Public wishlist links",
              scope:
                "Create, list and revoke a read-only public link for a wishlist. Revoked links return 404.",
              acceptanceCriteria: [
                "A shopper can create and revoke a link for each wishlist",
                "A link shows the wishlist read-only without signing in",
              ],
              dependsOn: [],
              labels: ["api"],
            },
            {
              key: "wishlist-share-sheet",
              title: "Share sheet on the wishlist page",
              scope: "A Share button opens a sheet that copies the link or revokes it.",
              acceptanceCriteria: [
                "Copy link copies the public URL and confirms it",
                "Revoke asks first, then disables the link",
              ],
              dependsOn: ["wishlist-share-links"],
              labels: ["ui"],
            },
          ],
        },
      });
    });
    return place(s, { ...w, note: "Planning the feature again", split: null });
  }
  // Approved: the plan shown is filed, child by child, and the parent tracks them.
  const t = fileSplit(s, w, { ...split, state: "approved" });
  return t.children.reduce(place, place(s, { ...w, note: null, split: t.split }));
}

/**
 * `?mock-split-replanned`: a few seconds after the page opens the planner revises the saved
 * search proposal, and an open item page isn't told, like a tab that missed the update.
 */
export function replanSplitLater(update: (fn: (s: FactoryStatus) => FactoryStatus) => void) {
  if (typeof window === "undefined" || !/[?&]mock-split-replanned\b/.test(window.location.search))
    return;
  window.setTimeout(() => {
    update((s) => {
      const w = find(s, SPLIT_DEMO.parentId);
      if (w?.split?.state !== "pending") return s;
      return place(s, { ...w, split: { ...w.split, revision: "rev-ss-2" } });
    });
  }, 6_000);
}
