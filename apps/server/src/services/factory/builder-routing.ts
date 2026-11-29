import {
  FACTORY_HOLD_LABEL,
  type FactoryItem,
  type FactoryLoop,
  type Project,
} from "@codeden/contracts";
import { type AgentChoice, type AgentWait, builderWanted, chooseAgent } from "./agent-choice";
import type { FactoryContext } from "./context";

interface BuilderRoute {
  choice: AgentChoice | AgentWait;
  /** Only configured label routing adds a reason to the item. */
  reason: string | null;
}

/** Choose a builder at launch, using GitHub's live labels and the runner's model catalog. */
export async function routeBuilder(
  ctx: FactoryContext,
  project: Project,
  item: FactoryItem,
  tuning: FactoryLoop["tuning"],
): Promise<BuilderRoute> {
  const ordinary = (reason: string | null): BuilderRoute => ({
    choice: chooseAgent(ctx, project, builderWanted(item, tuning), "build"),
    reason,
  });
  const rules = tuning.builderRules;
  if (!rules?.length) return ordinary(null);
  if (!item.issue)
    return ordinary("The item has no issue labels. Using ordinary builder selection.");

  let current: string[];
  try {
    current = await ctx.github.issueLabels(project.id, item.issue.number);
  } catch {
    return {
      choice: { waiting: "Waiting: could not read current GitHub issue labels" },
      reason: null,
    };
  }
  const labels = new Set(current.map((label) => label.toLowerCase()));
  if (labels.has(FACTORY_HOLD_LABEL)) {
    return {
      choice: { waiting: `Waiting: issue #${item.issue.number} is held on GitHub` },
      reason: null,
    };
  }
  const rule = rules.find(({ label }) => labels.has(label.toLowerCase()));
  if (!rule)
    return ordinary("No builder rule matches the issue labels. Using ordinary builder selection.");

  const preferred = `The rule for “${rule.label}” prefers ${ctx.sessions.displayName(rule.provider)} with ${rule.model}`;
  const fallback = (unavailable: string) =>
    ordinary(`${preferred}. ${unavailable} Using ordinary builder selection.`);
  if (!ctx.sessions.registered().includes(rule.provider)) {
    return fallback("That provider is unavailable to the factory.");
  }
  const availability = (await ctx.sessions.choices()).find(
    (provider) => provider.id === rule.provider,
  );
  if (!availability?.checked) return fallback("Could not verify the provider's availability.");
  if (!availability.runnable) return fallback(`${availability.message}.`);
  const models = ctx.sessions.models(rule.provider);
  if (!models.some((model) => model.id === rule.model || model.resolvedId === rule.model)) {
    return fallback("That model is unavailable from the runner.");
  }
  return {
    choice: { provider: rule.provider, model: rule.model },
    reason: `The rule for “${rule.label}” selected ${ctx.sessions.displayName(rule.provider)} with ${rule.model}.`,
  };
}
