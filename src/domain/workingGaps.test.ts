import { describe, expect, it } from "vitest";
import type { ParameterStateDef } from "./parameterRole";
import {
  downtimeIntervalsFromStatus,
  gapSamplesAcrossDowntime,
  splitVerticesAcrossDowntime,
} from "./workingGaps";

const states: ParameterStateDef[] = [
  { value: 0, label: "работи", color: "#3ddc97" },
  { value: 1, label: "авария", color: "#e53935" },
];

const tMin = Date.parse("2026-12-03T10:00:00.000Z");
const tMax = Date.parse("2026-12-03T12:00:00.000Z");
const at = (minutes: number) => new Date(tMin + minutes * 60_000).toISOString();

describe("workingGaps", () => {
  it("builds downtime intervals from held status that is not работи", () => {
    const intervals = downtimeIntervalsFromStatus(
      [
        { timestamp: at(0), value: 0 },
        { timestamp: at(30), value: 1 },
        { timestamp: at(90), value: 0 },
      ],
      states,
      tMin,
      tMax,
    );
    expect(intervals).toEqual([
      { start: tMin + 30 * 60_000, end: tMin + 90 * 60_000 },
    ]);
  });

  it("drops in-downtime samples and inserts nulls so lines do not bridge", () => {
    const downtimes = [{ start: tMin + 30 * 60_000, end: tMin + 90 * 60_000 }];
    const gapped = gapSamplesAcrossDowntime(
      [
        { timestamp: at(0), value: 10 },
        { timestamp: at(20), value: 20 },
        { timestamp: at(45), value: 99 },
        { timestamp: at(100), value: 30 },
        { timestamp: at(110), value: 40 },
      ],
      downtimes,
    );
    expect(gapped.map((point) => point.value)).toEqual([10, 20, null, 30, 40]);
  });

  it("splits vertices that straddle downtime into separate runs", () => {
    const downtimes = [{ start: tMin + 30 * 60_000, end: tMin + 90 * 60_000 }];
    const segments = splitVerticesAcrossDowntime(
      [
        { t: tMin, x: 0 },
        { t: tMin + 20 * 60_000, x: 1 },
        { t: tMin + 100 * 60_000, x: 2 },
        { t: tMin + 110 * 60_000, x: 3 },
      ],
      downtimes,
    );
    expect(segments.map((segment) => segment.map((point) => point.x))).toEqual([[0, 1], [2, 3]]);
  });
});
