import type { FactorySplitDecisionRequest } from "@codeden/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, RotateCcw, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useClient } from "@/lib/api";
import { ApiRequestError } from "@/lib/api/http";
import { factoryKeys } from "@/lib/factory";

type Decision = FactorySplitDecisionRequest["decision"];

const DONE: Record<Decision, string> = {
  approve: "Split approved: the factory files the child issues next",
  keep_whole: "Kept whole: it is built as one feature",
  retry: "Planning again: a new proposal follows",
};

/** Why a decision was refused, in words a person can act on. */
function refusal(e: Error): { title: string; description: string } {
  const code = e instanceof ApiRequestError ? e.code : null;
  if (code === "split_changed")
    return {
      title: "The plan changed since it was shown",
      description: "Showing the latest plan now. Read it, then decide again.",
    };
  if (code === "split_not_pending")
    return {
      title: "This split no longer waits for a decision",
      description: "Someone decided it already, or the feature moved on. Showing it as it is now.",
    };
  if (code === "issue_closed")
    return {
      title: "The feature's issue was closed on GitHub",
      description: "Nothing was filed. Reopen the issue to plan it again.",
    };
  return { title: "Couldn't record your decision", description: e.message };
}

/**
 * The decision on a feature's split (#649), carrying the plan's revision as shown so a decision
 * on a plan revised meanwhile is refused (409 `split_changed`) and the page refetches. A proposal
 * can be approved or kept whole; after planning failed, retried or kept whole.
 */
export function SplitDecision({
  projectId,
  itemId,
  revision,
  failed = false,
  compact = false,
}: {
  projectId: string;
  itemId: string;
  /** `FactorySplit.revision` of the plan shown. */
  revision: string;
  /** Planning failed: offer a retry instead of approval. */
  failed?: boolean;
  compact?: boolean;
}) {
  const client = useClient();
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: Decision) =>
      client.factory.decideSplit(projectId, itemId, { decision, revision }),
    onSuccess: (item, decision) => {
      toast.success(DONE[decision]);
      queryClient.setQueryData(factoryKeys.item(projectId, itemId), (old: unknown) =>
        old && typeof old === "object" ? { ...old, item } : old,
      );
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
    onError: (e: Error) => {
      const { title, description } = refusal(e);
      toast.error(title, { description });
      // Show the plan as it is now: revised, decided elsewhere, or closed.
      void queryClient.invalidateQueries({ queryKey: factoryKeys.all });
    },
  });
  const size = compact ? "sm" : "default";
  const busy = decide.isPending;
  const pending = decide.isPending ? decide.variables : null;
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="split-decision" aria-busy={busy}>
      {failed ? (
        <Button size={size} onClick={() => decide.mutate("retry")} disabled={busy}>
          <RotateCcw /> {pending === "retry" ? "Planning again…" : "Retry planning"}
        </Button>
      ) : (
        <Button size={size} onClick={() => decide.mutate("approve")} disabled={busy}>
          <Check /> {pending === "approve" ? "Approving…" : "Approve split"}
        </Button>
      )}
      <Button
        size={size}
        variant="outline"
        onClick={() => decide.mutate("keep_whole")}
        disabled={busy}
      >
        <Square /> {pending === "keep_whole" ? "Keeping it whole…" : "Keep whole"}
      </Button>
    </div>
  );
}
