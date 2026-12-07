import { describe, expect, it } from "vitest";
import { PLAN_COLOR, REPORT_COLOR, buildMachinePlanReport } from "./planReportChart";
import type { TrendSeriesInput } from "./machineTrend";

const tMin = Date.parse("2026-11-20T10:00:00.000Z");
const tMax = Date.parse("2026-11-20T11:00:00.000Z");
const at = (minutes: number) => new Date(tMin + minutes * 60_000).toISOString();

function series(
  role: "plan" | "report",
  points: Array<{ timestamp: string; value: number }>,
): TrendSeriesInput {
  return {
    parameterId: role,
    label: role === "plan" ? "План" : "Отчет",
    unit: "бр",
    rangeMin: 0,
    rangeMax: 100,
    color: role === "plan" ? "#f0b429" : "#3ddc97",
    role,
    points,
  };
}

describe("buildMachinePlanReport", () => {
  it("draws a step plan and resets the linear report at each new plan", () => {
    const model = buildMachinePlanReport(
      [
        series("plan", [
          { timestamp: at(10), value: 100 },
          { timestamp: at(30), value: 40 },
        ]),
        series("report", [
          { timestamp: at(5), value: 99 },
          { timestamp: at(15), value: 10 },
          { timestamp: at(20), value: 5 },
          { timestamp: at(30), value: 50 },
          { timestamp: at(35), value: 8 },
        ]),
      ],
      ["plan", "report"],
      { tMin, tMax },
    );

    expect(model.plotted).toBe(true);
    expect(model.planStep.map((point) => point.value)).toEqual([100, 100, 40, 40]);
    expect(model.planStep[1].t).toBe(model.planStep[2].t);
    expect(model.planStep[1].x).toBe(model.planStep[2].x);
    expect(model.planStep[1].y).not.toBe(model.planStep[2].y);

    expect(model.bands).toHaveLength(2);
    expect(model.bands[0].report[0].t).toBe(Date.parse(at(15)));
    expect(model.bands[0].report.map((point) => point.value)).toEqual([10, 15, 15]);
    expect(model.bands[1].report[0].t).toBe(Date.parse(at(35)));
    expect(model.bands[1].report.map((point) => point.value)).toEqual([8, 8]);
    expect(model.bands[0].fill[0].t).toBe(Date.parse(at(15)));
    expect(model.bands[0].fill.map((point) => point.value)).toEqual([10, 15, 15, 0, 0]);
    expect(model.bands[0].fill.at(-1)?.y).toBe(model.bands[0].fill.at(-2)?.y);
    expect(model.bands[1].fill[0].t).toBe(Date.parse(at(35)));
    expect(model.bands[1].fill.map((point) => point.value)).toEqual([8, 8, 0, 0]);
    expect(model.lastPlan).toBe(40);
    expect(model.lastReport).toBe(8);
  });

  it("keeps the sum from a plan that started before the window", () => {
    const model = buildMachinePlanReport(
      [
        series("plan", [{ timestamp: at(-20), value: 50 }]),
        series("report", [
          { timestamp: at(-10), value: 7 },
          { timestamp: at(10), value: 3 },
        ]),
      ],
      ["plan", "report"],
      { tMin, tMax },
    );

    expect(model.planStep.map((point) => point.value)).toEqual([50, 50]);
    expect(model.planStep[0].t).toBe(tMin);
    expect(model.planStep[1].t).toBe(tMax);
    expect(model.bands[0].report.map((point) => point.value)).toEqual([7, 10, 10]);
    expect(model.bands[0].fill[0].t).toBe(tMin);
    expect(model.bands[0].fill.map((point) => point.value)).toEqual([7, 10, 10, 0, 0]);
  });

  it("does not wipe the open period when a plan sample lands on the window end", () => {
    const model = buildMachinePlanReport(
      [
        series("plan", [
          { timestamp: at(0), value: 20 },
          { timestamp: at(60), value: 9 },
        ]),
        series("report", [
          { timestamp: at(10), value: 4 },
          { timestamp: at(20), value: 1 },
        ]),
      ],
      ["plan", "report"],
      { tMin, tMax },
    );

    expect(model.bands[0].report[0].t).toBe(Date.parse(at(10)));
    expect(model.bands[0].report.map((point) => point.value)).toEqual([4, 5, 5]);
    expect(model.bands[0].report.at(-1)?.t).toBe(tMax);
    expect(model.bands[0].report.at(-1)?.value).toBe(5);
    expect(model.bands[1].fill).toEqual([]);
    expect(model.bands[1].report).toEqual([]);
  });

  it("uses the plan quantity, not a comparison series that is also tagged plan", () => {
    const model = buildMachinePlanReport(
      [
        {
          ...series("plan", [{ timestamp: at(10), value: 0.4 }]),
          parameterId: "report_vs_plan",
          label: "Отчет спрямо план",
        },
        series("plan", [{ timestamp: at(10), value: 100 }]),
        series("report", [{ timestamp: at(20), value: 12 }]),
      ],
      ["report_vs_plan", "plan", "report"],
      { tMin, tMax },
    );
    expect(model.planLabel).toBe("План");
    expect(model.planStep.map((point) => point.value)).toEqual([100, 100]);
    expect(model.bands[0].report[0].value).toBe(12);
    expect(model.bands[0].report.map((point) => point.value)).toEqual([12, 12]);
  });

  it("leaves the stretch after a new plan unfilled until the first report", () => {
    const model = buildMachinePlanReport(
      [
        series("plan", [
          { timestamp: at(10), value: 100 },
          { timestamp: at(40), value: 80 },
        ]),
        series("report", [{ timestamp: at(25), value: 12 }]),
      ],
      ["plan", "report"],
      { tMin, tMax },
    );

    expect(model.bands[0].fill[0].t).toBe(Date.parse(at(25)));
    expect(model.bands[0].fill.map((point) => point.value)).toEqual([12, 12, 0, 0]);
    expect(model.bands[0].report[0].t).toBe(Date.parse(at(25)));
    expect(model.bands[0].report[0].value).toBe(12);
    expect(model.bands[1].fill).toEqual([]);
    expect(model.bands[1].report).toEqual([]);
  });

  it("uses a stored color, and the role color when the parameter has none", () => {
    const model = buildMachinePlanReport(
      [
        { ...series("plan", [{ timestamp: at(10), value: 10 }]), color: null },
        { ...series("report", [{ timestamp: at(20), value: 2 }]), color: "#112233" },
      ],
      ["plan", "report"],
      { tMin, tMax },
    );
    expect(model.planColor).toBe(PLAN_COLOR);
    expect(model.reportColor).toBe("#112233");
    expect(REPORT_COLOR).toBe("#3ddc97");
  });

  it("stays empty without a plan and a report", () => {
    expect(
      buildMachinePlanReport([series("report", [{ timestamp: at(10), value: 1 }])], ["report"], {
        tMin,
        tMax,
      }).plotted,
    ).toBe(false);
  });
});
