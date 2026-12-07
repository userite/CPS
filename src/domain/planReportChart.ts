import {
  colorForParameter,
  TREND_VIEW,
  trendXOf,
  type TrendSample,
  type TrendSeriesInput,
} from "./machineTrend";
import { selectPlanReportSeries } from "./planProgress";

/** Same axis box as the upper machine charts (viewBox units). */
export const PLAN_REPORT_AXIS = {
  originX: 2,
  originY: TREND_VIEW.h - 0.35,
  topY: 2,
  rightX: TREND_VIEW.w - 2,
};

export type PlanReportVertex = {
  t: number;
  value: number;
  x: number;
  y: number;
  timestamp: string;
};

/** Used when the plan parameter has no color of its own. */
export const PLAN_COLOR = "#f0b429";
/** Used when the report parameter has no color of its own. */
export const REPORT_COLOR = "#3ddc97";

export type PlanReportBand = {
  planValue: number;
  /** Cumulative report inside this plan period. The line starts at the first report value, not at 0. */
  report: PlanReportVertex[];
  /** Closed ring under the report line down to y=0 (baseline), not between plan and report. */
  fill: PlanReportVertex[];
};

export type MachinePlanReport = {
  plotted: boolean;
  planLabel: string;
  reportLabel: string;
  unit: string;
  planColor: string;
  reportColor: string;
  yMax: number;
  /** Step polyline: horizontal hold, vertical jump at each new plan. */
  planStep: PlanReportVertex[];
  bands: PlanReportBand[];
  lastPlan: number | null;
  lastReport: number | null;
};

type Sample = { t: number; value: number; timestamp: string };
type RawPoint = { t: number; value: number };
type Period = { planValue: number; planT: number; startT: number; endT: number };

const EMPTY: MachinePlanReport = {
  plotted: false,
  planLabel: "",
  reportLabel: "",
  unit: "",
  planColor: PLAN_COLOR,
  reportColor: REPORT_COLOR,
  yMax: 1,
  planStep: [],
  bands: [],
  lastPlan: null,
  lastReport: null,
};

function finiteSamples(points: TrendSample[]): Sample[] {
  return [...points]
    .filter((point) => point && typeof point.timestamp === "string")
    .map((point) => {
      const t = Date.parse(point.timestamp);
      const value =
        typeof point.value === "number" && Number.isFinite(point.value) ? point.value : null;
      return { timestamp: point.timestamp, t: Number.isFinite(t) ? t : null, value };
    })
    .filter(
      (point): point is Sample => point.t != null && point.value != null,
    )
    .sort((a, b) => a.t - b.t);
}

type PeriodReport = {
  points: RawPoint[];
  /** First time this period already has a report. Null while the new plan is still empty. */
  fillFromT: number | null;
};

function reportPointsForPeriod(
  period: Period,
  reports: Sample[],
  plans: Sample[],
  tMax: number,
): PeriodReport {
  let running = 0;
  let carriedReport = false;
  if (period.planT < period.startT) {
    for (const sample of reports) {
      if (sample.t > period.planT && sample.t <= period.startT) {
        running += sample.value;
        carriedReport = true;
      }
    }
  }
  const points: RawPoint[] = [];
  // A plan that already has report before the window keeps that sum at the left edge.
  if (carriedReport) points.push({ t: period.startT, value: running });
  const closesOnNextPlan =
    period.endT < tMax || plans.some((plan) => plan.t === period.endT && plan.t !== period.planT);
  let fillFromT: number | null = carriedReport ? period.startT : null;
  for (const sample of reports) {
    if (sample.t <= period.startT || sample.t > period.endT) continue;
    if (sample.t === period.endT && closesOnNextPlan) continue;
    running += sample.value;
    points.push({ t: sample.t, value: running });
    if (fillFromT == null) fillFromT = sample.t;
  }
  const lastPoint = points.at(-1);
  if (lastPoint && lastPoint.t < period.endT) {
    points.push({ t: period.endT, value: running });
  }
  return { points, fillFromT };
}

/** Stored parameter color when it is a real line color; otherwise the role default. */
function seriesLineColor(
  parameterId: string,
  orderedIds: string[],
  assigned: string | null | undefined,
  fallback: string,
): string {
  const resolved = colorForParameter(parameterId, orderedIds, assigned);
  if (assigned && resolved.toLowerCase() === assigned.toLowerCase()) return resolved;
  return fallback;
}

/**
 * Closed polygon under a report polyline down to the chart baseline (y=0).
 * Empty until there are at least two report vertices to span.
 */
export function fillUnderReport(report: PlanReportVertex[]): PlanReportVertex[] {
  if (report.length < 2) return [];
  const first = report[0]!;
  const last = report[report.length - 1]!;
  const baseline = (point: PlanReportVertex): PlanReportVertex => ({
    ...point,
    value: 0,
    y: PLAN_REPORT_AXIS.originY,
  });
  return [...report, baseline(last), baseline(first)];
}

/**
 * Per-machine plan/report chart.
 *
 * Plan is a step: each sample holds until the next plan.
 * Report is the running sum of samples after the plan that is in effect,
 * drawn as a straight line through those sums. A new plan (value > 0)
 * starts a new sum, and the line begins at the first report's value —
 * there is no point at 0. The solid fill is the area from y=0 up to the
 * report line after the first report of that plan — the empty stretch
 * before the first report is the gap between plans.
 */
/** Plan is the quantity `plan`; a comparison such as report_vs_plan is not the target. */
export function buildMachinePlanReport(
  series: TrendSeriesInput[],
  orderedIds: string[],
  timeDomain: { tMin: number; tMax: number },
): MachinePlanReport {
  const plan = selectPlanReportSeries(series, "plan");
  const report = selectPlanReportSeries(series, "report");
  if (!plan || !report) return { ...EMPTY };

  const { tMin, tMax } = timeDomain;
  if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) return { ...EMPTY };

  const plans = finiteSamples(plan.points).filter((sample) => sample.value > 0 && sample.t <= tMax);
  const reports = finiteSamples(report.points);
  if (plans.length === 0) return { ...EMPTY, planLabel: plan.label, reportLabel: report.label };

  let anchor = -1;
  for (let index = 0; index < plans.length; index += 1) {
    if (plans[index].t <= tMin) anchor = index;
    else break;
  }
  const visiblePlans = anchor >= 0 ? plans.slice(anchor) : plans;
  const periods: Period[] = [];
  for (let index = 0; index < visiblePlans.length; index += 1) {
    const current = visiblePlans[index];
    const nextT = visiblePlans[index + 1]?.t ?? tMax;
    const startT = Math.max(current.t, tMin);
    const endT = Math.min(Math.max(nextT, startT), tMax);
    if (startT > tMax || endT < tMin) continue;
    periods.push({ planValue: current.value, planT: current.t, startT, endT });
  }
  if (periods.length === 0) return { ...EMPTY, planLabel: plan.label, reportLabel: report.label };

  const rawBands = periods.map((period) => ({
    period,
    report: reportPointsForPeriod(period, reports, plans, tMax),
  }));

  let yMax = 0;
  for (const band of rawBands) {
    yMax = Math.max(yMax, band.period.planValue);
    for (const point of band.report.points) yMax = Math.max(yMax, point.value);
  }
  if (!(yMax > 0)) yMax = 1;

  const yOf = (value: number) => {
    const ratio = Math.max(0, Math.min(yMax, value)) / yMax;
    return PLAN_REPORT_AXIS.originY - ratio * (PLAN_REPORT_AXIS.originY - PLAN_REPORT_AXIS.topY);
  };
  const xOf = (t: number) => trendXOf(t, tMin, tMax);
  const toVertex = (t: number, value: number): PlanReportVertex => ({
    t,
    value,
    x: xOf(t),
    y: yOf(value),
    timestamp: new Date(t).toISOString(),
  });

  const planStep: PlanReportVertex[] = [];
  for (const period of periods) {
    planStep.push(toVertex(period.startT, period.planValue));
    if (period.endT > period.startT) planStep.push(toVertex(period.endT, period.planValue));
  }

  const bands: PlanReportBand[] = rawBands.map(({ period, report }) => {
    const reportVertices = report.points.map((point) => toVertex(point.t, point.value));
    const fillFromT = report.fillFromT;
    const filledReport =
      fillFromT == null ? [] : reportVertices.filter((point) => point.t >= fillFromT);
    return {
      planValue: period.planValue,
      report: reportVertices,
      fill: fillUnderReport(filledReport),
    };
  });

  const last = rawBands.at(-1);
  return {
    plotted: true,
    planLabel: plan.label,
    reportLabel: report.label,
    unit: report.unit || plan.unit,
    planColor: seriesLineColor(plan.parameterId, orderedIds, plan.color, PLAN_COLOR),
    reportColor: seriesLineColor(report.parameterId, orderedIds, report.color, REPORT_COLOR),
    yMax,
    planStep,
    bands,
    lastPlan: last?.period.planValue ?? null,
    lastReport: last?.report.points.at(-1)?.value ?? null,
  };
}
