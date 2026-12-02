import { describe, expect, it } from "vitest";
import { buildDayStatus, type DayStatusMachine } from "./dayStatus";
import type { ParameterStateDef } from "./parameterRole";

const tMin = Date.parse("2026-12-02T00:00:00.000Z");
const tMax = tMin + 24 * 60 * 60 * 1000;
const states: ParameterStateDef[] = [
  { value: 0, label: "Работи", color: "#3ddc97" },
  { value: 2, label: "Престой", color: "#f0b429" },
  { value: 9, label: "Авария", color: "#e53935" },
];

function machine(id: string, name: string, points: Array<{ timestamp: string; value: number }>): DayStatusMachine {
  return {
    id,
    name,
    series: [{ parameterId: "status", label: ".", role: "status", states, points }],
  };
}

const at = (hours: number) => new Date(tMin + hours * 60 * 60 * 1000).toISOString();

describe("buildDayStatus", () => {
  it("sums held status across machines into whole percents", () => {
    const model = buildDayStatus(
      [
        machine("a", "1 Струг", [
          { timestamp: at(0), value: 0 },
          { timestamp: at(12), value: 9 },
        ]),
        machine("b", "2 Струг", [{ timestamp: at(0), value: 0 }]),
      ],
      tMin,
      tMax,
    );

    expect(model.shares.map((share) => [share.label, share.percent])).toEqual([
      ["Работи", 75],
      ["Авария", 25],
    ]);
    expect(model.shares.reduce((sum, share) => sum + share.percent, 0)).toBe(100);
    expect(model.rows[0]?.segments.map((segment) => segment.label)).toEqual(["Работи", "Авария"]);
    expect(model.rows[1]?.segments[0]?.fraction).toBeCloseTo(1);
  });

  it("keeps a status that started before the window", () => {
    const model = buildDayStatus(
      [
        machine("a", "1 Струг", [
          { timestamp: at(-2), value: 9 },
          { timestamp: at(6), value: 0 },
        ]),
      ],
      tMin,
      tMax,
    );

    expect(model.rows[0]?.segments[0]).toMatchObject({ label: "Авария", fraction: 0.25 });
    expect(model.shares.map((share) => [share.label, share.percent])).toEqual([
      ["Работи", 75],
      ["Авария", 25],
    ]);
  });

  it("rounds three equal shares to whole percents that still add to 100", () => {
    const model = buildDayStatus(
      [
        machine("a", "1", [
          { timestamp: at(0), value: 0 },
          { timestamp: at(8), value: 2 },
          { timestamp: at(16), value: 9 },
        ]),
      ],
      tMin,
      tMax,
    );

    expect(model.shares.map((share) => share.percent)).toEqual([34, 33, 33]);
    expect(model.shares.reduce((sum, share) => sum + share.percent, 0)).toBe(100);
  });

  it("leaves a machine without status as an empty row", () => {
    const model = buildDayStatus([{ id: "a", name: "1 Струг", series: [] }], tMin, tMax);
    expect(model.rows).toEqual([{ id: "a", name: "1 Струг", segments: [] }]);
    expect(model.shares).toEqual([]);
  });
});
