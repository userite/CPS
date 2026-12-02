import { resolveParameterRole, type ParameterStateDef } from "./parameterRole";
import type { StatusSample } from "./statusTimeline";

export const DAY_WINDOW_MS = 24 * 60 * 60 * 1000;

export type DayStatusSeries = {
  parameterId: string;
  label: string;
  role?: string | null;
  states: ParameterStateDef[];
  points: StatusSample[];
};

export type DayStatusMachine = {
  id: string;
  name: string;
  series: DayStatusSeries[];
};

export type DayStatusShare = {
  label: string;
  color: string;
  value: number;
  ms: number;
  /** Whole percent. The shares add up to 100 when there is any time. */
  percent: number;
};

export type DayStatusSegment = {
  t0: number;
  t1: number;
  label: string;
  color: string;
  /** Width of this segment as a fraction of the 24-hour window. */
  fraction: number;
};

export type DayStatusRow = {
  id: string;
  name: string;
  segments: DayStatusSegment[];
};

export type DayStatusModel = {
  shares: DayStatusShare[];
  rows: DayStatusRow[];
};

type Held = { t: number; value: number };

function stateFor(value: number, states: ParameterStateDef[]): ParameterStateDef | null {
  const exact = states.find((state) => state.value === value);
  if (exact) return exact;
  return null;
}

function heldSamples(points: StatusSample[], tMin: number, tMax: number): Held[] {
  const parsed = points
    .filter((point) => point && typeof point.timestamp === "string")
    .map((point) => {
      const t = Date.parse(point.timestamp);
      const value = typeof point.value === "number" && Number.isFinite(point.value) ? point.value : null;
      return { t, value };
    })
    .filter((point): point is Held => Number.isFinite(point.t) && point.value != null && point.t <= tMax)
    .sort((a, b) => a.t - b.t);

  let carry: Held | null = null;
  const inside: Held[] = [];
  for (const sample of parsed) {
    if (sample.t <= tMin) carry = sample;
    else inside.push(sample);
  }
  const sequence: Held[] = [];
  if (carry) sequence.push({ t: tMin, value: carry.value });
  for (const sample of inside) {
    if (sequence.length > 0 && sequence[sequence.length - 1]!.t === sample.t) {
      sequence[sequence.length - 1] = sample;
    } else {
      sequence.push(sample);
    }
  }
  return sequence;
}

function wholePercents(weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) return weights.map(() => 0);
  const raw = weights.map((weight) => (weight / total) * 100);
  const floors = raw.map((value) => Math.floor(value));
  let left = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const item of order) {
    if (left <= 0) break;
    floors[item.index] += 1;
    left -= 1;
  }
  return floors;
}

function statusSeries(machine: DayStatusMachine): DayStatusSeries | null {
  const matches = machine.series.filter(
    (series) =>
      resolveParameterRole(series.label, series.parameterId, series.role) === "status" &&
      series.states.length > 0,
  );
  if (matches.length === 0) return null;
  return matches.find((series) => series.parameterId.toLowerCase() === "status") ?? matches[0]!;
}

/**
 * Last 24 hours of status, held between samples.
 * The donut is the share of machine-time in each state. The bars are one row per machine.
 */
export function buildDayStatus(
  machines: DayStatusMachine[],
  tMin: number,
  tMax: number,
): DayStatusModel {
  const span = tMax - tMin;
  if (!(span > 0)) return { shares: [], rows: machines.map((machine) => ({ id: machine.id, name: machine.name, segments: [] })) };

  const totals = new Map<string, { label: string; color: string; value: number; ms: number }>();
  const rows: DayStatusRow[] = [];

  for (const machine of machines) {
    const series = statusSeries(machine);
    const samples = series ? heldSamples(series.points, tMin, tMax) : [];
    const segments: DayStatusSegment[] = [];
    for (let index = 0; index < samples.length; index += 1) {
      const sample = samples[index]!;
      const state = series ? stateFor(sample.value, series.states) : null;
      if (!state) continue;
      const end = samples[index + 1]?.t ?? tMax;
      const t0 = Math.max(sample.t, tMin);
      const t1 = Math.min(end, tMax);
      if (t1 <= t0) continue;
      segments.push({
        t0,
        t1,
        label: state.label,
        color: state.color,
        fraction: (t1 - t0) / span,
      });
      const key = `${state.value}\0${state.label}\0${state.color}`;
      const current = totals.get(key) ?? { label: state.label, color: state.color, value: state.value, ms: 0 };
      current.ms += t1 - t0;
      totals.set(key, current);
    }
    rows.push({ id: machine.id, name: machine.name, segments });
  }

  const ordered = [...totals.values()].sort((a, b) => a.value - b.value || a.label.localeCompare(b.label, "bg"));
  const percents = wholePercents(ordered.map((share) => share.ms));
  return {
    shares: ordered.map((share, index) => ({ ...share, percent: percents[index] ?? 0 })),
    rows,
  };
}
