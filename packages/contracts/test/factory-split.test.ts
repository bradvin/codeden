import { describe, expect, it } from "vitest";
import {
  FactorySplitDecisionRequest,
  FactorySplitPlan,
  FactoryTuning,
  FactoryTuningPatch,
  SetAutonomyModeRequest,
} from "../src";

const api = {
  key: "search-api",
  title: "Store saved searches",
  scope: "Store saved searches and expose endpoints to create and list them.",
  acceptanceCriteria: ["Create and list saved searches with the API"],
  dependsOn: [],
};
const ui = {
  key: "search-picker",
  title: "Build the saved-search picker",
  scope: "List saved searches and reopen a chosen search from the picker.",
  acceptanceCriteria: ["Show loading and empty states", "Selecting a search restores its query"],
  dependsOn: [api.key],
};
const plan = { decision: "split", reason: "The API and picker each deliver a separate scope." };

describe("factory feature splitting contracts", () => {
  it("round-trips a dependency-ordered split regardless of the child's position", () => {
    const split = { ...plan, children: [ui, api] };
    expect(FactorySplitPlan.parse(JSON.parse(JSON.stringify(split)))).toEqual(split);
    const whole = { decision: "whole", reason: "The picker can use the existing API." };
    expect(FactorySplitPlan.parse(whole)).toEqual(whole);
  });

  it.each([
    { children: [api], message: "too_small" },
    { children: [api, { ...ui, key: api.key }], message: "unique key" },
    { children: [api, { ...ui, dependsOn: ["unknown"] }], message: "Unknown prerequisite" },
    { children: [api, { ...ui, dependsOn: [api.key, api.key] }], message: "listed once" },
    { children: [api, { ...ui, dependsOn: [ui.key] }], message: "cycle" },
    { children: [{ ...api, dependsOn: [ui.key] }, ui], message: "cycle" },
    { children: [api, { ...ui, acceptanceCriteria: [] }], message: "too_small" },
  ])("rejects an invalid plan ($message)", ({ children, message }) => {
    const result = FactorySplitPlan.safeParse({ ...plan, children });
    expect(
      result.error?.issues.some(
        (error) => error.code === message || error.message.includes(message),
      ),
    ).toBe(true);
  });

  it("requires the revision of the split shown for any decision", () => {
    for (const decision of ["approve", "keep_whole", "retry"]) {
      const request = { decision, revision: "revision-1" };
      expect(FactorySplitDecisionRequest.parse(JSON.parse(JSON.stringify(request)))).toEqual(
        request,
      );
      expect(FactorySplitDecisionRequest.safeParse({ decision }).success).toBe(false);
    }
    expect(
      FactorySplitDecisionRequest.safeParse({ revision: "revision-1", decision: "split" }).success,
    ).toBe(false);
  });

  it("preserves ordered rules and leaves omitted settings absent in old data and tuning patches", () => {
    const patch = {
      featureSplitMode: "approval",
      featureSplitGuidance: "Split UI and API when each has separate acceptance criteria.",
      childLabelCriteria: [{ label: "UI", criteria: "Changes what users see or do" }],
      builderRules: [
        { label: "UI", provider: "claude", model: "claude-opus-5-5" },
        { label: "UI", provider: "codex", model: "gpt-5.5" },
      ],
    };
    const mode = { mode: "software_factory", tuning: patch };
    expect(SetAutonomyModeRequest.parse(JSON.parse(JSON.stringify(mode))).tuning).toEqual(patch);
    expect(FactoryTuning.parse(patch)).toMatchObject(patch);
    expect(FactoryTuning.parse({}).featureSplitMode).toBeUndefined();
    expect(FactoryTuningPatch.parse({ builderRules: [] })).toEqual({ builderRules: [] });
    expect(
      FactoryTuningPatch.safeParse({
        builderRules: [{ label: "", provider: "claude", model: "opus" }],
      }).success,
    ).toBe(false);
  });
});
