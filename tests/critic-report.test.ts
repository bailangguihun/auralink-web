import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePaintingCritiqueTask, PaintingInsightContractError } from "../lib/painting-insight-contracts.ts";
import reports from "./fixtures/critic-report-v1.json" with { type: "json" };
import { critiquePayload, paintingId } from "./fixtures/painting-insights.ts";

describe("Critic report contract v1", () => {
  it("covers both four-dimension profiles and all three report variants", () => {
    assert.equal(reports.version, 1);
    const expected = ["authoritative_four", "requested_four"].flatMap((profile) =>
      ["blank-bullets", "blank-conclusion", "normal"].map((scenario) => profile + "__" + scenario));
    assert.deepEqual(reports.cases.map(({ id }) => id).sort(), expected);
  });

  for (const sample of reports.cases) {
    it(sample.id, () => {
      const payload = { ...critiquePayload(), profile: sample.profile, result: sample.result };
      assert.equal(sample.accepted, sample.scenario !== "blank-conclusion");
      if (!sample.accepted) {
        assert.throws(() => parsePaintingCritiqueTask(payload, paintingId), PaintingInsightContractError);
        return;
      }

      const task = parsePaintingCritiqueTask(payload, paintingId);
      assert.equal(task.profile, sample.profile);
      assert.deepEqual(task.result?.dimensions.map((dimension) => dimension.dimensionId),
        sample.result.report.dimension_assessments.map((dimension) => dimension.dimension_id));
      if (sample.scenario === "blank-bullets") {
        assert.deepEqual(task.result?.dimensions[0].strengths, ["ok"]);
      }
    });
  }

  it("rejects a blank final conclusion in any position without trimming meaningful text", () => {
    const payload = critiquePayload();
    const dimension = payload.result!.report.dimension_assessments[3];
    for (const blank of ["", "\t\n", "\u3000", "\u00a0", "\ufeff", "\u0085", "\u001c", " \u3000\u0085\ufeff"]) {
      dimension.conclusion = blank;
      assert.throws(() => parsePaintingCritiqueTask(payload, paintingId), PaintingInsightContractError);
    }
    dimension.conclusion = "　笔墨分明。 ";
    assert.equal(parsePaintingCritiqueTask(payload, paintingId).result?.dimensions[3].conclusion, dimension.conclusion);
  });
});
