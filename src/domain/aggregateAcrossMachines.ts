import type { AggregateMethod } from "./aggregateMethod";
import {
  evaluateFormulaSeries,
  sumSinceLastPlanSeries,
  type FormulaSeriesLookup,
} from "./formulaEval";
import type { TrendSample, TrendSeriesInput } from "./machineTrend";
import { resolveParameterRole } from "./parameterRole";

export type MachineSeriesSlice = {
  machineId: string;
  /** Display name for legend / chart titles. */
  machineName?: string;
  points: TrendSample[];
};

export type AggregateParamInput = {
  parameterId: string;
  label: string;
  unit: string;
  rangeMin: number | null;
  rangeMax: number | null;
  color?: string | null;
  role?: string | null;
  aggregateMethod: AggregateMethod;
  /** Seconds; used as time-bucket width. Falls back to 60. */
  sampleIntervalSeconds?: number | null;
  /**
   * Machines that carry this parameter (linked). Big chart plots each
   * machine separately — never a cross-machine sum/avg of these slices.
   */
  machines: MachineSeriesSlice[];
  /**
   * For report role: per-machine plan samples. Report increments count only
   * after each machine's latest plan (same cut as the progress ring).
   */
  planByMachine?: MachineSeriesSlice[];
  /** For role=formula: expression text. */
  formula?: string | null;
  /** Lookup used when evaluating {@link formula}. */
  formulaLookup?: FormulaSeriesLookup | null;
};

const DEFAULT_BUCKET_SECONDS = 60;
const SERIES_ID_SEP = "@@";

export function aggregateSeriesId(parameterId: string, machineId: string): string {
  return `${parameterId}${SERIES_ID_SEP}${machineId}`;
}

export function parseAggregateSeriesId(
  seriesId: string,
): { parameterId: string; machineId: string } | null {
  const at = seriesId.indexOf(SERIES_ID_SEP);
  if (at <= 0) return null;
  return {
    parameterId: seriesId.slice(0, at),
    machineId: seriesId.slice(at + SERIES_ID_SEP.length),
  };
}

export function bucketMsFor(sampleIntervalSeconds: number | null | undefined): number {
  const seconds =
    typeof sampleIntervalSeconds === "number" &&
    Number.isFinite(sampleIntervalSeconds) &&
    sampleIntervalSeconds > 0
      ? sampleIntervalSeconds
      : DEFAULT_BUCKET_SECONDS;
  return Math.max(1, Math.round(seconds)) * 1000;
}

type FiniteSample = { t: number; value: number };

function finiteSamples(points: TrendSample[]): FiniteSample[] {
  return [...points]
    .filter((point) => point && typeof point.timestamp === "string")
    .map((point) => {
      const t = Date.parse(point.timestamp);
      const value =
        typeof point.value === "number" && Number.isFinite(point.value) ? point.value : null;
      return { t: Number.isFinite(t) ? t : NaN, value };
    })
    .filter(
      (point): point is { t: number; value: number } =>
        Number.isFinite(point.t) && point.value != null,
    )
    .sort((a, b) => a.t - b.t);
}

function lastPlanOf(points: TrendSample[] | undefined): FiniteSample | null {
  const samples = finiteSamples(points ?? []);
  return samples.at(-1) ?? null;
}

function machineLabel(slice: MachineSeriesSlice): string {
  return slice.machineName?.trim() || slice.machineId;
}

function seriesLabel(paramLabel: string, slice: MachineSeriesSlice, alone: boolean): string {
  const name = machineLabel(slice);
  return alone ? name : `${name} · ${paramLabel}`;
}

/**
 * Plan targets stay in force until replaced. Without a trailing hold the step
 * line stops at the last change instead of the shared X window end.
 */
export function holdPlanToWindowEnd(points: TrendSample[], tMax: number): TrendSample[] {
  if (points.length === 0) return points;
  const last = points[points.length - 1]!;
  if (typeof last.value !== "number" || !Number.isFinite(last.value)) return points;
  const lastT = Date.parse(last.timestamp);
  if (!Number.isFinite(lastT) || lastT >= tMax) return points;
  return [...points, { timestamp: new Date(tMax).toISOString(), value: last.value }];
}

/** Restrict a formula lookup to one machine's slices. */
export function scopeFormulaLookupToMachine(
  lookup: FormulaSeriesLookup,
  machineId: string,
): FormulaSeriesLookup {
  return {
    sampleIntervalSeconds: lookup.sampleIntervalSeconds,
    resolve(ref) {
      const slices = lookup.resolve(ref);
      if (!slices) return null;
      const scoped = slices.filter((slice) => slice.machineId === machineId);
      return scoped.length > 0 ? scoped : null;
    },
  };
}

function seriesColor(input: AggregateParamInput): string | null | undefined {
  // Several machines of the same param share one admin color — drop it so the
  // chart palette can distinguish lines when they share one plot.
  return input.machines.length <= 1 ? input.color : null;
}

function perMachineReportSeries(
  input: AggregateParamInput,
  machine: MachineSeriesSlice,
  timeDomain: { tMin: number; tMax: number },
  alone: boolean,
): TrendSeriesInput {
  const planSlice = (input.planByMachine ?? []).find((row) => row.machineId === machine.machineId);
  const planPoints = planSlice?.points ?? [];
  const lastPlan = lastPlanOf(planPoints);
  const points = holdPlanToWindowEnd(
    sumSinceLastPlanSeries(
      [machine],
      planSlice ? [planSlice] : [],
      timeDomain,
      input.sampleIntervalSeconds,
    ),
    timeDomain.tMax,
  );

  return {
    parameterId: aggregateSeriesId(input.parameterId, machine.machineId),
    label: seriesLabel(input.label, machine, alone),
    unit: input.unit,
    rangeMin: 0,
    rangeMax: lastPlan && lastPlan.value > 0 ? lastPlan.value : input.rangeMax,
    color: seriesColor(input),
    role: "report",
    points,
  };
}

function perMachinePlanSeries(
  input: AggregateParamInput,
  machine: MachineSeriesSlice,
  timeDomain: { tMin: number; tMax: number },
  alone: boolean,
): TrendSeriesInput {
  const { tMin, tMax } = timeDomain;
  const events = finiteSamples(machine.points).filter(
    (sample) => sample.t >= tMin && sample.t <= tMax,
  );

  const points: TrendSample[] = [];
  let lastEmitted: number | null = null;
  for (const event of events) {
    if (lastEmitted != null && event.value === lastEmitted) continue;
    points.push({ timestamp: new Date(event.t).toISOString(), value: event.value });
    lastEmitted = event.value;
  }

  return {
    parameterId: aggregateSeriesId(input.parameterId, machine.machineId),
    label: seriesLabel(input.label, machine, alone),
    unit: input.unit,
    rangeMin: input.rangeMin,
    rangeMax: input.rangeMax,
    color: seriesColor(input),
    role: "plan",
    points: holdPlanToWindowEnd(points, tMax),
  };
}

function perMachineMetricSeries(
  input: AggregateParamInput,
  machine: MachineSeriesSlice,
  timeDomain: { tMin: number; tMax: number },
  alone: boolean,
): TrendSeriesInput {
  const { tMin, tMax } = timeDomain;
  const points: TrendSample[] = finiteSamples(machine.points)
    .filter((sample) => sample.t >= tMin && sample.t <= tMax)
    .map((sample) => ({
      timestamp: new Date(sample.t).toISOString(),
      value: sample.value,
    }));

  return {
    parameterId: aggregateSeriesId(input.parameterId, machine.machineId),
    label: seriesLabel(input.label, machine, alone),
    unit: input.unit,
    rangeMin: input.rangeMin,
    rangeMax: input.rangeMax,
    color: seriesColor(input),
    role: input.role,
    points,
  };
}

function perMachineFormulaSeries(
  input: AggregateParamInput,
  machine: MachineSeriesSlice,
  timeDomain: { tMin: number; tMax: number },
  alone: boolean,
): TrendSeriesInput {
  const formula = (input.formula ?? "").trim();
  const lookup = input.formulaLookup;
  let points: TrendSample[] = [];
  if (formula && lookup) {
    const evaluated = evaluateFormulaSeries(
      formula,
      scopeFormulaLookupToMachine(lookup, machine.machineId),
      timeDomain,
    );
    if (evaluated.ok) points = holdPlanToWindowEnd(evaluated.points, timeDomain.tMax);
  }
  return {
    parameterId: aggregateSeriesId(input.parameterId, machine.machineId),
    label: seriesLabel(input.label, machine, alone),
    unit: input.unit,
    rangeMin: input.rangeMin,
    rangeMax: input.rangeMax,
    color: seriesColor(input),
    role: input.role,
    points,
  };
}

/**
 * One selected parameter → one series per linked machine (no cross-machine
 * combine). Formula / report / plan keep their per-machine semantics.
 */
export function perMachineParameterSeries(
  input: AggregateParamInput,
  machine: MachineSeriesSlice,
  timeDomain: { tMin: number; tMax: number },
  options?: { alone?: boolean },
): TrendSeriesInput {
  const alone = options?.alone === true;
  const role = resolveParameterRole(input.label, input.parameterId, input.role);
  if (role === "formula") {
    return perMachineFormulaSeries(input, machine, timeDomain, alone);
  }
  if (role === "report") {
    return perMachineReportSeries(input, machine, timeDomain, alone);
  }
  if (role === "plan") {
    return perMachinePlanSeries(input, machine, timeDomain, alone);
  }
  return perMachineMetricSeries(input, machine, timeDomain, alone);
}

/**
 * Expand selected parameters into per-machine series for the big chart.
 * Order: parameters as given, machines in input.machines order.
 */
export function buildAggregateSeries(
  params: AggregateParamInput[],
  timeDomain: { tMin: number; tMax: number },
): TrendSeriesInput[] {
  const out: TrendSeriesInput[] = [];
  for (const param of params) {
    const alone = params.length === 1;
    for (const machine of param.machines) {
      out.push(perMachineParameterSeries(param, machine, timeDomain, { alone }));
    }
  }
  return out;
}

/** @deprecated Kept for callers that still ask about scaled sum ranges. */
export function aggregateDisplayRange(
  method: AggregateMethod,
  rangeMin: number | null,
  rangeMax: number | null,
  machineCount: number,
  options?: { reportPlanTotal?: number | null },
): { rangeMin: number | null; rangeMax: number | null } {
  if (
    options?.reportPlanTotal != null &&
    Number.isFinite(options.reportPlanTotal) &&
    options.reportPlanTotal > 0
  ) {
    return { rangeMin: 0, rangeMax: options.reportPlanTotal };
  }
  const n = Math.max(1, machineCount);
  if (method === "count") return { rangeMin: 0, rangeMax: n };
  if (
    method === "sum" &&
    typeof rangeMin === "number" &&
    Number.isFinite(rangeMin) &&
    typeof rangeMax === "number" &&
    Number.isFinite(rangeMax)
  ) {
    return { rangeMin: rangeMin * n, rangeMax: rangeMax * n };
  }
  return { rangeMin, rangeMax };
}
