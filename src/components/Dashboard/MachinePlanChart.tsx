import { useMemo, useState } from "react";
import { chartTimeTicks } from "../../domain/chartTimeTicks";
import { formatNumber, formatTime } from "../../domain/format";
import { TREND_VIEW } from "../../domain/machineTrend";
import {
  PLAN_REPORT_AXIS,
  buildMachinePlanReport,
  fillUnderReport,
  type PlanReportVertex,
} from "../../domain/planReportChart";
import {
  downtimeIntervalsFromStatus,
  gapSamplesAcrossDowntime,
  splitVerticesAcrossDowntime,
} from "../../domain/workingGaps";
import type { DashboardMachine } from "../../server/blondina";

const X_TICK_LEN = 1.1;
const Y_TICK_LEN = 1.1;

function pointsOf(points: PlanReportVertex[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

export function MachinePlanChart({
  machine,
  orderedIds,
  timeDomain,
}: {
  machine: DashboardMachine;
  orderedIds: string[];
  timeDomain: { tMin: number; tMax: number };
}) {
  const downtimes = useMemo(() => {
    const status = machine.series.find((series) => series.role === "status" && series.states.length > 0);
    if (!status) return [];
    return downtimeIntervalsFromStatus(status.points, status.states, timeDomain.tMin, timeDomain.tMax);
  }, [machine.series, timeDomain.tMin, timeDomain.tMax]);
  const model = useMemo(() => {
    const series = machine.series.map((item) =>
      item.role === "plan" || item.role === "report"
        ? { ...item, points: gapSamplesAcrossDowntime(item.points, downtimes) }
        : item,
    );
    return buildMachinePlanReport(series, orderedIds, timeDomain);
  }, [machine.series, orderedIds, timeDomain, downtimes]);
  const planSegments = useMemo(
    () => splitVerticesAcrossDowntime(model.planStep, downtimes),
    [model.planStep, downtimes],
  );
  const reportSegments = useMemo(
    () => model.bands.flatMap((band) => splitVerticesAcrossDowntime(band.report, downtimes)),
    [model.bands, downtimes],
  );
  const xTicks = useMemo(
    () => chartTimeTicks(timeDomain.tMin, timeDomain.tMax),
    [timeDomain.tMin, timeDomain.tMax],
  );
  const [hover, setHover] = useState<{ label: string; point: PlanReportVertex } | null>(null);
  const yTop = PLAN_REPORT_AXIS.topY;
  const yBottom = PLAN_REPORT_AXIS.originY;
  const unit = model.unit ? ` ${model.unit}` : "";

  return (
    <article className="trend-card plan-card">
      <header className="trend-head">
        <h2 title={machine.name}>{machine.name}</h2>
        <p>План и отчет</p>
      </header>
      {model.plotted ? (
        <div className="trend-plot trend-plot-values">
          <div className="trend-yaxis" aria-hidden="true">
            <span style={{ top: `${(yTop / TREND_VIEW.h) * 100}%` }}>{formatNumber(model.yMax)}</span>
            <span style={{ top: `${(yBottom / TREND_VIEW.h) * 100}%` }}>0</span>
          </div>
          <svg
            className="trend-svg"
            viewBox={`0 0 ${TREND_VIEW.w} ${TREND_VIEW.h}`}
            role="img"
            aria-label={`${machine.name}: план ${formatNumber(model.lastPlan ?? 0)}${unit}, отчет ${formatNumber(model.lastReport ?? 0)}${unit}`}
            preserveAspectRatio="none"
            onMouseLeave={() => setHover(null)}
          >
            {reportSegments.map((segment, index) => {
              const fill = fillUnderReport(segment);
              return fill.length >= 3 ? (
                <polygon
                  key={`fill-${index}`}
                  points={pointsOf(fill)}
                  fill={model.reportColor}
                  fillOpacity="0.28"
                  stroke="none"
                  pointerEvents="none"
                />
              ) : null;
            })}
            <line
              className="trend-yaxis-line"
              x1={PLAN_REPORT_AXIS.originX}
              x2={PLAN_REPORT_AXIS.originX}
              y1={PLAN_REPORT_AXIS.topY}
              y2={PLAN_REPORT_AXIS.originY}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="trend-xaxis"
              x1={PLAN_REPORT_AXIS.originX}
              x2={PLAN_REPORT_AXIS.rightX}
              y1={PLAN_REPORT_AXIS.originY}
              y2={PLAN_REPORT_AXIS.originY}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="trend-ytick-mark"
              x1={PLAN_REPORT_AXIS.originX}
              x2={PLAN_REPORT_AXIS.originX + Y_TICK_LEN}
              y1={yTop}
              y2={yTop}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="trend-ytick-mark"
              x1={PLAN_REPORT_AXIS.originX}
              x2={PLAN_REPORT_AXIS.originX + Y_TICK_LEN}
              y1={yBottom}
              y2={yBottom}
              vectorEffect="non-scaling-stroke"
            />
            {xTicks.map((tick) => (
              <line
                key={`xtick-${tick.t}`}
                className="trend-xtick-mark"
                x1={tick.x}
                x2={tick.x}
                y1={PLAN_REPORT_AXIS.originY - X_TICK_LEN}
                y2={PLAN_REPORT_AXIS.originY}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {planSegments.map((segment, index) =>
              segment.length >= 2 ? (
                <polyline
                  key={`plan-seg-${index}`}
                  points={pointsOf(segment)}
                  fill="none"
                  stroke={model.planColor}
                  strokeWidth="0.8"
                  strokeLinejoin="miter"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null,
            )}
            {reportSegments.map((segment, index) =>
              segment.length >= 2 ? (
                <polyline
                  key={`report-seg-${index}`}
                  points={pointsOf(segment)}
                  fill="none"
                  stroke={model.reportColor}
                  strokeWidth="0.8"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null,
            )}
            {planSegments.flatMap((segment, segmentIndex) =>
              segment.map((point, pointIndex) => (
                <circle
                  key={`plan-hit-${segmentIndex}-${pointIndex}`}
                  className="trend-hit"
                  cx={point.x}
                  cy={point.y}
                  r="3.2"
                  onMouseEnter={() => setHover({ label: model.planLabel, point })}
                >
                  <title>
                    {`${model.planLabel}: ${formatNumber(point.value)}${unit} · ${formatTime(point.timestamp)}`}
                  </title>
                </circle>
              )),
            )}
            {reportSegments.flatMap((segment, segmentIndex) =>
              segment.map((point, pointIndex) => (
                <circle
                  key={`report-hit-${segmentIndex}-${pointIndex}`}
                  className="trend-hit"
                  cx={point.x}
                  cy={point.y}
                  r="3.2"
                  onMouseEnter={() => setHover({ label: model.reportLabel, point })}
                >
                  <title>
                    {`${model.reportLabel}: ${formatNumber(point.value)}${unit} · ${formatTime(point.timestamp)}`}
                  </title>
                </circle>
              )),
            )}
          </svg>
          {xTicks.length > 0 && (
            <div className="trend-xticks" aria-hidden="true">
              {xTicks.map((tick) => (
                <span
                  key={`xlabel-${tick.t}`}
                  className="trend-xtick-label"
                  style={{ left: `${(tick.x / TREND_VIEW.w) * 100}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="trend-empty">Няма план и отчет</p>
      )}
      <p className="trend-readout">
        {hover
          ? `${hover.label}: ${formatNumber(hover.point.value)}${unit}`
          : model.plotted
            ? `${model.planLabel} ${formatNumber(model.lastPlan ?? 0)} · ${model.reportLabel} ${formatNumber(model.lastReport ?? 0)}${unit}`
            : "\u00a0"}
      </p>
      {model.plotted ? (
        <ul className="trend-legend">
          <li>
            <i style={{ background: model.planColor }} aria-hidden="true" />
            <span>{model.planLabel}</span>
            <span className="trend-legend-value">стъпало</span>
          </li>
          <li>
            <i style={{ background: model.reportColor }} aria-hidden="true" />
            <span>{model.reportLabel}</span>
            <span className="trend-legend-value">натрупване</span>
          </li>
        </ul>
      ) : null}
    </article>
  );
}
