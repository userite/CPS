import { describe, expect, it } from "vitest";
import { DEFAULT_STATUS_STATES } from "./parameterRole";
import {
  buildRangeEvents,
  isOutOfRange,
  mergeDashboardEvents,
  rangeEventDetail,
  rangeEventSeriesFromMachines,
  rangeEventTitle,
  type RangeEvent,
} from "./rangeEvents";

const t0 = "2026-11-24T08:00:00.000Z";
const t1 = "2026-11-24T08:01:00.000Z";
const t2 = "2026-11-24T08:02:00.000Z";

describe("isOutOfRange", () => {
  it("marks metric values outside the numeric range", () => {
    const metric = {
      role: "metric",
      label: "Скорост",
      parameterId: "speed",
      rangeMin: 0,
      rangeMax: 100,
    };
    expect(isOutOfRange(50, metric)).toBe(false);
    expect(isOutOfRange(0, metric)).toBe(false);
    expect(isOutOfRange(100, metric)).toBe(false);
    expect(isOutOfRange(-1, metric)).toBe(true);
    expect(isOutOfRange(101, metric)).toBe(true);
  });

  it("does not edge-detect status samples (manual events carry comments)", () => {
    const status = {
      role: "status",
      label: "Статус",
      parameterId: "st",
      rangeMin: 0,
      rangeMax: 2,
      states: DEFAULT_STATUS_STATES,
    };
    expect(isOutOfRange(0, status)).toBeNull();
    expect(isOutOfRange(1, status)).toBeNull();
  });
});

describe("buildRangeEvents", () => {
  it("does not emit events for metric range breaches", () => {
    const events = buildRangeEvents(
      [
        {
          machineId: "M1",
          machineName: "Струг 1",
          parameterId: "speed",
          label: "Скорост",
          unit: "об/мин",
          rangeMin: 0,
          rangeMax: 100,
          color: "#7ec8ff",
          role: "metric",
          points: [
            { timestamp: t0, value: 40 },
            { timestamp: t1, value: 130 },
            { timestamp: t2, value: 50 },
          ],
        },
      ],
      ["speed"],
    );
    expect(events).toEqual([]);
  });

  it("does not emit events for status-role series", () => {
    const events = buildRangeEvents(
      [
        {
          machineId: "M1",
          machineName: "Струг 1",
          parameterId: "st",
          label: "Статус",
          unit: "",
          rangeMin: 0,
          rangeMax: 2,
          color: "#3ddc97",
          role: "status",
          states: DEFAULT_STATUS_STATES,
          points: [
            { timestamp: t0, value: 0 },
            { timestamp: t1, value: 1 },
            { timestamp: t2, value: 2 },
          ],
        },
      ],
      ["st"],
    );
    expect(events).toHaveLength(0);
  });
});

describe("mergeDashboardEvents", () => {
  it("keeps only status/comment events and drops metric OOR rows", () => {
    const metricNoise: RangeEvent[] = [
      {
        timestamp: t1,
        t: Date.parse(t1),
        machineId: "M1",
        machineName: "Струг 1",
        parameterId: "speed",
        parameterLabel: "Скорост",
        unit: "об/мин",
        color: "#7ec8ff",
        value: 130,
        kind: "out_of_range",
        role: "metric",
        rangeMin: 0,
        rangeMax: 100,
        stateLabel: null,
        comment: null,
      },
    ];
    const merged = mergeDashboardEvents(metricNoise, [
      {
        id: 1,
        machineId: "M1",
        machineName: "Струг 1",
        parameterId: "st",
        parameterLabel: "Статус",
        value: 1,
        stateLabel: "аларма",
        color: "#f5a623",
        comment: "прогнозно 2 часа",
        kind: "status_change",
        createdAt: t0,
      },
      {
        id: 2,
        machineId: "M2",
        machineName: "Фреза 1",
        parameterId: "st",
        parameterLabel: "Статус",
        value: 1,
        stateLabel: "аларма",
        color: "#f5a623",
        comment: "обновен коментар",
        kind: "comment_update",
        createdAt: t2,
      },
    ]);
    expect(merged.map((e) => e.kind)).toEqual(["comment_update", "status_change"]);
    expect(merged.every((e) => e.kind === "status_change" || e.kind === "comment_update")).toBe(
      true,
    );
    expect(merged.some((e) => e.kind === "out_of_range")).toBe(false);
  });
});

describe("rangeEventTitle / rangeEventDetail", () => {
  it("formats status change and comment events", () => {
    const statusChange: RangeEvent = {
      timestamp: t0,
      t: Date.parse(t0),
      machineId: "M1",
      machineName: "Струг 1",
      parameterId: "st",
      parameterLabel: "Статус",
      unit: "",
      color: "#f5a623",
      value: 1,
      kind: "status_change",
      role: "status",
      rangeMin: null,
      rangeMax: null,
      stateLabel: "аларма",
      comment: "прогнозно 2 часа",
    };
    expect(rangeEventTitle(statusChange)).toBe("аларма");
    expect(rangeEventDetail(statusChange, String)).toBe("прогнозно 2 часа");

    const commentOnly: RangeEvent = {
      ...statusChange,
      kind: "comment_update",
      comment: "",
    };
    expect(rangeEventDetail(commentOnly, String)).toBe("Коментар изчистен");
  });

  it("formats legacy metric OOR copy when given synthetic rows", () => {
    const leave: RangeEvent = {
      timestamp: t1,
      t: Date.parse(t1),
      machineId: "M1",
      machineName: "Струг 1",
      parameterId: "speed",
      parameterLabel: "Скорост",
      unit: "об/мин",
      color: "#7ec8ff",
      value: 130,
      kind: "out_of_range",
      role: "metric",
      rangeMin: 0,
      rangeMax: 100,
      stateLabel: null,
      comment: null,
    };
    const back: RangeEvent = {
      ...leave,
      timestamp: t2,
      t: Date.parse(t2),
      value: 50,
      kind: "back_in_range",
    };
    expect(rangeEventTitle(leave)).toBe("Скорост");
    expect(rangeEventDetail(leave, String)).toBe("130 об/мин (норма < 100)");
    expect(rangeEventTitle(back)).toBe("Скорост в норма");
    expect(rangeEventDetail(back, String)).toBe("50 об/мин (в норма)");
  });
});

describe("rangeEventSeriesFromMachines", () => {
  it("flattens machines into metric series only", () => {
    const rows = rangeEventSeriesFromMachines([
      {
        id: "M1",
        name: "A",
        series: [
          {
            parameterId: "speed",
            label: "Скорост",
            unit: "x",
            rangeMin: 0,
            rangeMax: 1,
            role: "metric",
            points: [],
          },
          {
            parameterId: "st",
            label: "Статус",
            unit: "",
            rangeMin: 0,
            rangeMax: 2,
            role: "status",
            states: DEFAULT_STATUS_STATES,
            points: [],
          },
          {
            parameterId: "plan",
            label: "План",
            unit: "бр",
            rangeMin: 0,
            rangeMax: 100,
            role: "plan",
            points: [],
          },
        ],
      },
    ]);
    expect(rows.map((r) => r.parameterId)).toEqual(["speed"]);
  });
});
