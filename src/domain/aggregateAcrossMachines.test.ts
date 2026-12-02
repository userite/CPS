import { describe, expect, it } from "vitest";
import {
  aggregateSeriesId,
  bucketMsFor,
  buildAggregateSeries,
  holdPlanToWindowEnd,
  parseAggregateSeriesId,
  perMachineParameterSeries,
  scopeFormulaLookupToMachine,
} from "./aggregateAcrossMachines";
import type { FormulaMachineSlice, FormulaSeriesLookup } from "./formulaEval";

const domain = {
  tMin: Date.parse("2026-11-23T10:00:00.000Z"),
  tMax: Date.parse("2026-11-23T11:00:00.000Z"),
};

describe("aggregateAcrossMachines per-machine", () => {
  it("uses sample interval as bucket width", () => {
    expect(bucketMsFor(30)).toBe(30_000);
    expect(bucketMsFor(null)).toBe(60_000);
  });

  it("builds series ids with machine suffix", () => {
    expect(aggregateSeriesId("parts", "A")).toBe("parts@@A");
    expect(parseAggregateSeriesId("parts@@A")).toEqual({
      parameterId: "parts",
      machineId: "A",
    });
  });

  it("plots each machine separately for a metric (no cross-machine sum)", () => {
    const input = {
      parameterId: "parts",
      label: "Детайли",
      unit: "бр",
      rangeMin: 0,
      rangeMax: 100,
      aggregateMethod: "sum" as const,
      sampleIntervalSeconds: 60,
      machines: [
        {
          machineId: "A",
          machineName: "Струг 1",
          points: [{ timestamp: "2026-11-23T10:00:10.000Z", value: 10 }],
        },
        {
          machineId: "B",
          machineName: "Струг 2",
          points: [{ timestamp: "2026-11-23T10:00:20.000Z", value: 30 }],
        },
      ],
    };

    const series = buildAggregateSeries([input], domain);
    expect(series).toHaveLength(2);
    expect(series[0]!.parameterId).toBe("parts@@A");
    expect(series[0]!.points[0]!.value).toBe(10);
    expect(series[0]!.rangeMax).toBe(100);
    expect(series[1]!.parameterId).toBe("parts@@B");
    expect(series[1]!.points[0]!.value).toBe(30);
    // Alone (single selected param): labels are machine names only.
    expect(series[0]!.label).toBe("Струг 1");
    expect(series[1]!.label).toBe("Струг 2");
  });

  it("accumulates report only for that machine after its latest plan", () => {
    const input = {
      parameterId: "report",
      label: "Отчет",
      unit: "бр",
      rangeMin: 1,
      rangeMax: 25,
      role: "report",
      aggregateMethod: "sum" as const,
      sampleIntervalSeconds: 60,
      machines: [
        {
          machineId: "A",
          machineName: "A",
          points: [
            { timestamp: "2026-11-23T10:00:10.000Z", value: 5 },
            { timestamp: "2026-11-23T10:05:10.000Z", value: 3 },
            { timestamp: "2026-11-23T10:06:10.000Z", value: 4 },
          ],
        },
        {
          machineId: "B",
          machineName: "B",
          points: [
            { timestamp: "2026-11-23T10:00:10.000Z", value: 9 },
            { timestamp: "2026-11-23T10:05:40.000Z", value: 2 },
          ],
        },
      ],
      planByMachine: [
        {
          machineId: "A",
          points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 100 }],
        },
        {
          machineId: "B",
          points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 50 }],
        },
      ],
    };

    const series = buildAggregateSeries([input], domain);
    expect(series).toHaveLength(2);
    const a = series.find((row) => row.parameterId === "report@@A")!;
    const b = series.find((row) => row.parameterId === "report@@B")!;
    expect(a.rangeMax).toBe(100);
    expect(b.rangeMax).toBe(50);
    expect(a.points.at(-1)?.value).toBe(7); // 3+4
    expect(b.points.at(-1)?.value).toBe(2);
    expect(Date.parse(a.points.at(-1)!.timestamp)).toBe(domain.tMax);
  });

  it("evaluates formula per machine (report_vs_plan → one series each)", () => {
    const plan: FormulaMachineSlice[] = [
      { machineId: "A", points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 100 }] },
      { machineId: "B", points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 50 }] },
      { machineId: "C", points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 80 }] },
      { machineId: "D", points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 40 }] },
    ];
    const report: FormulaMachineSlice[] = [
      {
        machineId: "A",
        points: [
          { timestamp: "2026-11-23T10:06:00.000Z", value: 10 },
          { timestamp: "2026-11-23T10:07:00.000Z", value: 5 },
        ],
      },
      {
        machineId: "B",
        points: [{ timestamp: "2026-11-23T10:06:30.000Z", value: 15 }],
      },
      {
        machineId: "C",
        points: [{ timestamp: "2026-11-23T10:06:00.000Z", value: 8 }],
      },
      {
        machineId: "D",
        points: [{ timestamp: "2026-11-23T10:06:00.000Z", value: 4 }],
      },
    ];
    const byKey = new Map<string, FormulaMachineSlice[]>([
      ["plan", plan],
      ["report", report],
    ]);
    const lookup: FormulaSeriesLookup = {
      sampleIntervalSeconds: 60,
      resolve: (ref) => byKey.get(ref.toLowerCase()) ?? null,
    };

    const input = {
      parameterId: "report_vs_plan",
      label: "Отчет спрямо план",
      unit: "",
      rangeMin: 0,
      rangeMax: 1,
      role: "formula",
      aggregateMethod: "sum" as const,
      formula: "sum_since_last_plan(report) / sum(last(plan))",
      formulaLookup: lookup,
      machines: [
        { machineId: "A", machineName: "М1", points: [] },
        { machineId: "B", machineName: "М2", points: [] },
        { machineId: "C", machineName: "М3", points: [] },
        { machineId: "D", machineName: "М4", points: [] },
      ],
    };

    const series = buildAggregateSeries([input], domain);
    expect(series).toHaveLength(4);
    expect(series.map((row) => row.parameterId)).toEqual([
      "report_vs_plan@@A",
      "report_vs_plan@@B",
      "report_vs_plan@@C",
      "report_vs_plan@@D",
    ]);
    expect(series[0]!.points.at(-1)?.value).toBeCloseTo(15 / 100, 6);
    expect(series[1]!.points.at(-1)?.value).toBeCloseTo(15 / 50, 6);
    expect(series[2]!.points.at(-1)?.value).toBeCloseTo(8 / 80, 6);
    expect(series[3]!.points.at(-1)?.value).toBeCloseTo(4 / 40, 6);
  });

  it("scopes formula lookup to one machine", () => {
    const lookup: FormulaSeriesLookup = {
      resolve: () => [
        { machineId: "A", points: [{ timestamp: "2026-11-23T10:00:00.000Z", value: 1 }] },
        { machineId: "B", points: [{ timestamp: "2026-11-23T10:00:00.000Z", value: 2 }] },
      ],
    };
    const scoped = scopeFormulaLookupToMachine(lookup, "B");
    expect(scoped.resolve("plan")).toEqual([
      { machineId: "B", points: [{ timestamp: "2026-11-23T10:00:00.000Z", value: 2 }] },
    ]);
  });

  it("holds plan per machine to tMax", () => {
    const held = holdPlanToWindowEnd(
      [{ timestamp: "2026-11-23T10:30:00.000Z", value: 400 }],
      domain.tMax,
    );
    expect(held).toHaveLength(2);
    expect(held[1]).toEqual({
      timestamp: new Date(domain.tMax).toISOString(),
      value: 400,
    });

    const series = perMachineParameterSeries(
      {
        parameterId: "plan",
        label: "План",
        unit: "бр",
        rangeMin: 0,
        rangeMax: 1000,
        role: "plan",
        aggregateMethod: "sum",
        sampleIntervalSeconds: 3600,
        machines: [],
      },
      {
        machineId: "A",
        machineName: "A",
        points: [{ timestamp: "2026-11-23T10:05:00.000Z", value: 100 }],
      },
      domain,
      { alone: true },
    );
    expect(series.points).toEqual([
      { timestamp: "2026-11-23T10:05:00.000Z", value: 100 },
      { timestamp: new Date(domain.tMax).toISOString(), value: 100 },
    ]);
    expect(series.role).toBe("plan");
  });

  it("uses machine · param labels when several params are selected", () => {
    const series = buildAggregateSeries(
      [
        {
          parameterId: "parts",
          label: "Детайли",
          unit: "бр",
          rangeMin: 0,
          rangeMax: 100,
          aggregateMethod: "avg",
          machines: [
            {
              machineId: "A",
              machineName: "Струг 1",
              points: [{ timestamp: "2026-11-23T10:00:10.000Z", value: 10 }],
            },
          ],
        },
        {
          parameterId: "temp",
          label: "Температура",
          unit: "°C",
          rangeMin: 0,
          rangeMax: 100,
          aggregateMethod: "avg",
          machines: [
            {
              machineId: "A",
              machineName: "Струг 1",
              points: [{ timestamp: "2026-11-23T10:00:10.000Z", value: 40 }],
            },
          ],
        },
      ],
      domain,
    );
    expect(series.map((row) => row.label)).toEqual([
      "Струг 1 · Детайли",
      "Струг 1 · Температура",
    ]);
  });
});
