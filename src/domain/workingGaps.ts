import { isWorkingStatusLabel, type ParameterStateDef } from "./parameterRole";
import type { StatusSample } from "./statusTimeline";
import type { TrendSample } from "./machineTrend";

export type TimeInterval = {
  start: number;
  end: number;
};

type Held = { t: number; value: number };

function stateFor(value: number, states: ParameterStateDef[]): ParameterStateDef | null {
  return states.find((state) => state.value === value) ?? null;
}

function heldStatusSequence(points: StatusSample[], tMin: number, tMax: number): Held[] {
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

/** Half-open [start, end) intervals where the machine is not „работи“. */
export function downtimeIntervalsFromStatus(
  points: StatusSample[],
  states: ParameterStateDef[],
  tMin: number,
  tMax: number,
): TimeInterval[] {
  if (!(tMax > tMin) || states.length === 0) return [];
  const sequence = heldStatusSequence(points, tMin, tMax);
  const intervals: TimeInterval[] = [];
  for (let index = 0; index < sequence.length; index += 1) {
    const sample = sequence[index]!;
    const state = stateFor(sample.value, states);
    if (!state || isWorkingStatusLabel(state.label)) continue;
    const end = sequence[index + 1]?.t ?? tMax;
    const start = Math.max(sample.t, tMin);
    const stop = Math.min(end, tMax);
    if (stop > start) intervals.push({ start, end: stop });
  }
  return intervals;
}

export function isInDowntime(t: number, downtimes: TimeInterval[]): boolean {
  return downtimes.some((interval) => t >= interval.start && t < interval.end);
}

/** True when (from, to) overlaps any downtime interior. */
export function straddlesDowntime(from: number, to: number, downtimes: TimeInterval[]): boolean {
  if (!(to > from)) return false;
  return downtimes.some((interval) => to > interval.start && from < interval.end);
}

/**
 * Drop samples inside downtime and insert null breakers so polylines that flush
 * on null do not bridge across non-working intervals.
 */
export function gapSamplesAcrossDowntime(
  points: TrendSample[],
  downtimes: TimeInterval[],
): TrendSample[] {
  if (downtimes.length === 0) return points;
  const sorted = [...points]
    .filter((point) => point && typeof point.timestamp === "string")
    .map((point) => ({
      timestamp: point.timestamp,
      t: Date.parse(point.timestamp),
      value: typeof point.value === "number" && Number.isFinite(point.value) ? point.value : null,
    }))
    .filter((point) => Number.isFinite(point.t))
    .sort((a, b) => a.t - b.t);

  const out: TrendSample[] = [];
  let prevKeptT: number | null = null;
  for (const point of sorted) {
    if (point.value == null) {
      out.push({ timestamp: point.timestamp, value: null });
      prevKeptT = null;
      continue;
    }
    if (isInDowntime(point.t, downtimes)) {
      if (prevKeptT != null) {
        out.push({ timestamp: point.timestamp, value: null });
        prevKeptT = null;
      }
      continue;
    }
    if (prevKeptT != null && straddlesDowntime(prevKeptT, point.t, downtimes)) {
      out.push({ timestamp: point.timestamp, value: null });
    }
    out.push({ timestamp: point.timestamp, value: point.value });
    prevKeptT = point.t;
  }
  return out;
}

/** Split a time-ordered vertex list so each run stays outside downtime. */
export function splitVerticesAcrossDowntime<T extends { t: number }>(
  points: T[],
  downtimes: TimeInterval[],
): T[][] {
  if (points.length === 0) return [];
  if (downtimes.length === 0) return [points];
  const segments: T[][] = [];
  let current: T[] = [];
  let prevT: number | null = null;
  const flush = () => {
    if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  };
  for (const point of points) {
    if (isInDowntime(point.t, downtimes)) {
      flush();
      prevT = null;
      continue;
    }
    if (prevT != null && straddlesDowntime(prevT, point.t, downtimes)) flush();
    current.push(point);
    prevT = point.t;
  }
  flush();
  return segments;
}
