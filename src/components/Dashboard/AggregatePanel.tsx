import { useEffect, useMemo, useState } from "react";
import { aggregateChartParamsStorageKey } from "../../config/dashboard";
import {
  buildAggregateSeries,
  parseAggregateSeriesId,
  type AggregateParamInput,
  type MachineSeriesSlice,
} from "../../domain/aggregateAcrossMachines";
import { chartTimeTicks } from "../../domain/chartTimeTicks";
import { formatNumber, formatTime } from "../../domain/format";
import type { FormulaSeriesLookup } from "../../domain/formulaEval";
import {
  OUT_OF_RANGE_COLOR,
  TREND_VIEW,
  buildMachineTrend,
  guideY,
  splitOutsideRuns,
  toStepAfterPoints,
  type TrendLine,
  type TrendPoint,
  type TrendSeriesInput,
} from "../../domain/machineTrend";
import { resolveParameterRole } from "../../domain/parameterRole";
import {
  mergeDashboardEvents,
  rangeEventDetail,
  rangeEventTitle,
  type RangeEvent,
} from "../../domain/rangeEvents";
import type { DashboardMachine, DashboardSeries, StatusEventRow } from "../../server/blondina";

const AGGREGATE_VIEW = { w: TREND_VIEW.w, h: 48 };
/** Axes meet at bottom-left origin (pre-scale TREND_VIEW coords). */
const AXIS_ORIGIN_X = 2;
const AXIS_ORIGIN_Y = TREND_VIEW.h - 0.35;
const AXIS_TOP_Y = 2;
const AXIS_RIGHT_X = TREND_VIEW.w - 2;
const X_TICK_LEN = 1.1;
const Y_TICK_LEN = 1.1;

function pointsOf(segment: TrendPoint[]): string {
  return segment.map((point) => `${point.x},${point.y}`).join(" ");
}

/** Metric / plan / report / formula with numeric bounds (status stays on the strip only). */
function isAggregateCatalogSeries(series: DashboardSeries): boolean {
  const role = resolveParameterRole(series.label, series.parameterId, series.role);
  if (role === "status") return false;
  return (
    typeof series.rangeMin === "number" &&
    Number.isFinite(series.rangeMin) &&
    typeof series.rangeMax === "number" &&
    Number.isFinite(series.rangeMax)
  );
}

function readStoredSelection(): string[] | null {
  try {
    const raw = window.localStorage.getItem(aggregateChartParamsStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return null;
  }
}

function catalogFromMachines(machines: DashboardMachine[]): DashboardSeries[] {
  const byId = new Map<string, DashboardSeries>();
  for (const machine of machines) {
    for (const series of machine.series) {
      if (!isAggregateCatalogSeries(series)) continue;
      if (!byId.has(series.parameterId)) byId.set(series.parameterId, series);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const roleA = resolveParameterRole(a.label, a.parameterId, a.role);
    const roleB = resolveParameterRole(b.label, b.parameterId, b.role);
    // Formula params first — main use of the big chart — then free choice A–Z.
    if (roleA === "formula" && roleB !== "formula") return -1;
    if (roleB === "formula" && roleA !== "formula") return 1;
    return a.label.localeCompare(b.label, "bg");
  });
}

function defaultSelectedIds(catalog: DashboardSeries[]): string[] {
  const formulas = catalog.filter(
    (item) => resolveParameterRole(item.label, item.parameterId, item.role) === "formula",
  );
  if (formulas.length > 0) return [formulas[0]!.parameterId];
  if (catalog.length === 0) return [];
  return catalog.slice(0, Math.min(2, catalog.length)).map((item) => item.parameterId);
}

export function AggregatePanel({
  machines,
  orderedIds: _orderedIds,
  timeDomain,
  statusEvents = [],
}: {
  machines: DashboardMachine[];
  orderedIds: string[];
  timeDomain: { tMin: number; tMax: number };
  statusEvents?: StatusEventRow[];
}) {
  const catalog = useMemo(() => catalogFromMachines(machines), [machines]);
  const catalogIds = useMemo(() => catalog.map((item) => item.parameterId), [catalog]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const stored = readStoredSelection();
    if (stored && stored.length > 0) {
      setSelectedIds(stored);
    } else {
      setSelectedIds(defaultSelectedIds(catalog));
    }
    setHydrated(true);
    // Hydrate once from localStorage / first catalog snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const allowed = new Set(catalogIds);
    setSelectedIds((prev) => {
      const next = prev.filter((id) => allowed.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [catalogIds, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(aggregateChartParamsStorageKey, JSON.stringify(selectedIds));
    } catch {
      /* ignore quota / private mode */
    }
  }, [selectedIds, hydrated]);

  const formulaLookup: FormulaSeriesLookup = useMemo(() => {
    const byKey = new Map<string, MachineSeriesSlice[]>();
    const add = (key: string, slice: MachineSeriesSlice) => {
      const list = byKey.get(key) ?? [];
      list.push(slice);
      byKey.set(key, list);
    };
    let interval: number | null = null;
    for (const machine of machines) {
      for (const series of machine.series) {
        const role = resolveParameterRole(series.label, series.parameterId, series.role);
        if (role === "formula" || role === "status") continue;
        const slice = {
          machineId: machine.id,
          machineName: machine.name,
          points: series.points,
        };
        add(series.parameterId.toLowerCase(), slice);
        if (role === "plan" || role === "report") add(role, slice);
        if (
          interval == null &&
          typeof series.sampleIntervalSeconds === "number" &&
          series.sampleIntervalSeconds > 0
        ) {
          interval = series.sampleIntervalSeconds;
        }
      }
    }
    return {
      sampleIntervalSeconds: interval,
      resolve(ref: string) {
        return byKey.get(ref.toLowerCase()) ?? null;
      },
    };
  }, [machines]);

  const aggregateInputs: AggregateParamInput[] = useMemo(() => {
    const selected = new Set(selectedIds);
    return catalog
      .filter((item) => selected.has(item.parameterId))
      .map((item) => {
        const role = resolveParameterRole(item.label, item.parameterId, item.role);
        const machineSlices = machines.flatMap((machine) => {
          const series = machine.series.find((row) => row.parameterId === item.parameterId);
          if (!series) return [];
          return [
            {
              machineId: machine.id,
              machineName: machine.name,
              points: series.points,
            },
          ];
        });
        const planByMachine =
          role === "report"
            ? machines.flatMap((machine) => {
                const plan = machine.series.find(
                  (row) => resolveParameterRole(row.label, row.parameterId, row.role) === "plan",
                );
                if (!plan) return [];
                return [
                  {
                    machineId: machine.id,
                    machineName: machine.name,
                    points: plan.points,
                  },
                ];
              })
            : undefined;
        return {
          parameterId: item.parameterId,
          label: item.label,
          unit: item.unit,
          rangeMin: item.rangeMin,
          rangeMax: item.rangeMax,
          color: item.color,
          role: item.role,
          aggregateMethod: item.aggregateMethod,
          sampleIntervalSeconds: item.sampleIntervalSeconds,
          machines: machineSlices,
          planByMachine,
          formula: item.formula,
          formulaLookup: role === "formula" ? formulaLookup : null,
        };
      });
  }, [catalog, formulaLookup, machines, selectedIds]);

  const aggregateSeries = useMemo(
    () => buildAggregateSeries(aggregateInputs, timeDomain),
    [aggregateInputs, timeDomain],
  );

  const chartOrderedIds = useMemo(
    () => aggregateSeries.map((item) => item.parameterId),
    [aggregateSeries],
  );

  const selectedFormulaOnly = useMemo(() => {
    if (selectedIds.length !== 1) return false;
    const item = catalog.find((row) => row.parameterId === selectedIds[0]);
    if (!item) return false;
    return resolveParameterRole(item.label, item.parameterId, item.role) === "formula";
  }, [catalog, selectedIds]);

  const rangeEvents = useMemo(
    () => mergeDashboardEvents([], statusEvents),
    [statusEvents],
  );

  const xTicks = useMemo(
    () => chartTimeTicks(timeDomain.tMin, timeDomain.tMax),
    [timeDomain.tMin, timeDomain.tMax],
  );

  function toggle(parameterId: string): void {
    setSelectedIds((prev) =>
      prev.includes(parameterId)
        ? prev.filter((id) => id !== parameterId)
        : [...prev, parameterId],
    );
  }

  return (
    <section className="agg-panel" aria-label="Обща графика по параметри">
      <header className="agg-head">
        <h2>Общо през машините</h2>
        <p>
          Избраните параметри се чертаят отделно по машина (без сума през машините). Формулите са
          основният случай; останалите параметри също може да се маркират свободно.
        </p>
      </header>
      <div className="agg-body">
        <aside className="agg-events" aria-label="Последни събития">
          <header className="agg-events-head">
            <h3 className="agg-events-title">
              <svg className="agg-events-bell" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5m6 0a3 3 0 1 1-6 0"
                />
              </svg>
              Последни събития
            </h3>
            {rangeEvents.length > 0 && (
              <span className="agg-events-all" title="Всички събития в прозореца">
                Всички →
              </span>
            )}
          </header>
          {rangeEvents.length === 0 ? (
            <p className="agg-empty">Няма събития в прозореца.</p>
          ) : (
            <ul className="agg-event-list">
              {rangeEvents.map((event) => (
                <RangeEventRow key={eventKey(event)} event={event} />
              ))}
            </ul>
          )}
        </aside>
        <div className="agg-chart">
          {selectedIds.length === 0 ? (
            <p className="agg-empty">Маркирайте параметър отдясно.</p>
          ) : selectedFormulaOnly ? (
            <FormulaMachineCharts
              series={aggregateSeries}
              inputs={aggregateInputs}
              orderedIds={chartOrderedIds}
              timeDomain={timeDomain}
              xTicks={xTicks}
            />
          ) : (
            <CombinedAggregateChart
              series={aggregateSeries}
              inputs={aggregateInputs}
              orderedIds={chartOrderedIds}
              timeDomain={timeDomain}
              xTicks={xTicks}
            />
          )}
        </div>
        <aside className="agg-params">
          <p className="agg-params-label">Параметри</p>
          {catalog.length === 0 ? (
            <p className="agg-empty">Няма числови параметри с граници.</p>
          ) : (
            <ul className="agg-param-list">
              {catalog.map((item) => {
                const role = resolveParameterRole(item.label, item.parameterId, item.role);
                return (
                  <li key={item.parameterId}>
                    <label className="agg-check">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(item.parameterId)}
                        onChange={() => toggle(item.parameterId)}
                      />
                      <span className="agg-check-text">
                        <span className="agg-check-name">{item.label}</span>
                        <span className="agg-check-meta">
                          {item.parameterId}
                          {" · "}
                          {role === "formula" ? "формула · по машина" : "по машина"}
                          {role === "report" ? " · след план" : ""}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </section>
  );
}

function FormulaMachineCharts({
  series,
  inputs,
  orderedIds,
  timeDomain,
  xTicks,
}: {
  series: TrendSeriesInput[];
  inputs: AggregateParamInput[];
  orderedIds: string[];
  timeDomain: { tMin: number; tMax: number };
  xTicks: ReturnType<typeof chartTimeTicks>;
}) {
  if (series.length === 0) {
    return <p className="agg-empty">Няма машини с този параметър.</p>;
  }
  return (
    <div className="agg-machine-grid" role="group" aria-label="Графики по машини">
      {series.map((item) => (
        <article key={item.parameterId} className="agg-machine-chart">
          <h3 className="agg-machine-chart-title">{item.label}</h3>
          <CombinedAggregateChart
            series={[item]}
            inputs={inputs}
            orderedIds={orderedIds}
            timeDomain={timeDomain}
            xTicks={xTicks}
            compact
          />
        </article>
      ))}
    </div>
  );
}

function CombinedAggregateChart({
  series,
  inputs,
  orderedIds,
  timeDomain,
  xTicks,
  compact = false,
}: {
  series: TrendSeriesInput[];
  inputs: AggregateParamInput[];
  orderedIds: string[];
  timeDomain: { tMin: number; tMax: number };
  xTicks: ReturnType<typeof chartTimeTicks>;
  compact?: boolean;
}) {
  const [hover, setHover] = useState<{ point: TrendPoint; label: string; unit: string } | null>(
    null,
  );
  const { lines, frameMin, frameMax } = useMemo(
    () => buildMachineTrend(series, orderedIds, timeDomain),
    [series, orderedIds, timeDomain],
  );

  const plotted = lines.some((line) => line.plotted);
  const y0 = guideY(0, frameMin, frameMax);
  const y100 = guideY(100, frameMin, frameMax);
  const scaleY = AGGREGATE_VIEW.h / TREND_VIEW.h;
  /** One series on this plot → Y shows real range values, not %. */
  const valueAxis = series.length === 1 ? series[0]! : null;
  const yTopLabel =
    valueAxis && valueAxis.rangeMax != null
      ? `${formatNumber(valueAxis.rangeMax)}${valueAxis.unit ? ` ${valueAxis.unit}` : ""}`
      : "100%";
  const yBottomLabel =
    valueAxis && valueAxis.rangeMin != null
      ? `${formatNumber(valueAxis.rangeMin)}${valueAxis.unit ? ` ${valueAxis.unit}` : ""}`
      : "0%";

  if (!plotted) {
    return <p className="agg-empty">Няма данни за избраните параметри в прозореца.</p>;
  }

  return (
    <>
      <div className={`agg-plot${valueAxis ? " agg-plot-values" : ""}${compact ? " agg-plot-compact" : ""}`}>
        <div className="agg-yaxis" aria-hidden="true">
          <span style={{ top: `${(y100 / TREND_VIEW.h) * 100}%` }}>{yTopLabel}</span>
          <span style={{ top: `${(y0 / TREND_VIEW.h) * 100}%` }}>{yBottomLabel}</span>
        </div>
        <svg
          className="agg-svg"
          viewBox={`0 0 ${AGGREGATE_VIEW.w} ${AGGREGATE_VIEW.h}`}
          role="img"
          aria-label="Обща линейна графика"
          preserveAspectRatio="none"
          onMouseLeave={() => setHover(null)}
        >
          <g transform={`scale(1 ${scaleY})`}>
            <line className="trend-guide" x1={AXIS_ORIGIN_X} x2={AXIS_RIGHT_X} y1={y0} y2={y0} />
            <line className="trend-guide" x1={AXIS_ORIGIN_X} x2={AXIS_RIGHT_X} y1={y100} y2={y100} />
            <line
              className="agg-yaxis-line"
              x1={AXIS_ORIGIN_X}
              x2={AXIS_ORIGIN_X}
              y1={AXIS_TOP_Y}
              y2={AXIS_ORIGIN_Y}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="agg-xaxis"
              x1={AXIS_ORIGIN_X}
              x2={AXIS_RIGHT_X}
              y1={AXIS_ORIGIN_Y}
              y2={AXIS_ORIGIN_Y}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="agg-ytick-mark"
              x1={AXIS_ORIGIN_X}
              x2={AXIS_ORIGIN_X + Y_TICK_LEN}
              y1={y100}
              y2={y100}
              vectorEffect="non-scaling-stroke"
            />
            <line
              className="agg-ytick-mark"
              x1={AXIS_ORIGIN_X}
              x2={AXIS_ORIGIN_X + Y_TICK_LEN}
              y1={y0}
              y2={y0}
              vectorEffect="non-scaling-stroke"
            />
            {xTicks.map((tick) => (
              <line
                key={`xtick-${tick.t}`}
                className="agg-xtick-mark"
                x1={tick.x}
                x2={tick.x}
                y1={AXIS_ORIGIN_Y - X_TICK_LEN}
                y2={AXIS_ORIGIN_Y}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {lines.map((line) => {
              const role = lineRole(line, series, inputs);
              const stepLine = role === "plan" || role === "report";
              return line.segments.flatMap((segment, segmentIndex) =>
                splitOutsideRuns(stepLine ? toStepAfterPoints(segment) : segment).map(
                  (run, runIndex) => {
                    const stroke = run.outside ? OUT_OF_RANGE_COLOR : line.color;
                    const key = `${line.parameterId}-${segmentIndex}-${runIndex}`;
                    if (run.points.length >= 2) {
                      return (
                        <polyline
                          key={key}
                          points={pointsOf(run.points)}
                          fill="none"
                          stroke={stroke}
                          strokeWidth="0.9"
                          vectorEffect="non-scaling-stroke"
                        />
                      );
                    }
                    if (run.outside) return null;
                    return (
                      <circle
                        key={key}
                        cx={run.points[0]!.x}
                        cy={run.points[0]!.y}
                        r="0.6"
                        fill={stroke}
                      />
                    );
                  },
                ),
              );
            })}
            {lines.flatMap((line) =>
              line.segments.flat().map((point) => (
                <circle
                  key={`hit-${line.parameterId}-${point.timestamp}`}
                  className="trend-hit"
                  cx={point.x}
                  cy={point.y}
                  r="3.2"
                  onMouseEnter={() =>
                    setHover({ point, label: line.label, unit: line.unit })
                  }
                >
                  <title>
                    {valueAxis
                      ? `${line.label}: ${formatNumber(point.value)} ${line.unit} · ${formatTime(point.timestamp)}`
                      : `${line.label}: ${formatNumber(point.value)} ${line.unit} · ${formatNumber(point.percent)}% · ${formatTime(point.timestamp)}`}
                  </title>
                </circle>
              )),
            )}
          </g>
        </svg>
        <div className="agg-xticks" aria-hidden="true">
          {xTicks.map((tick) => (
            <span
              key={`xlabel-${tick.t}`}
              className="agg-xtick-label"
              style={{ left: `${(tick.x / TREND_VIEW.w) * 100}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      </div>
      <p className="agg-readout">
        {hover
          ? hover.point.outside
            ? `${hover.label}: извън границите`
            : valueAxis
              ? `${hover.label}: ${formatNumber(hover.point.value)} ${hover.unit}`
              : `${hover.label}: ${formatNumber(hover.point.value)} ${hover.unit} · ${formatNumber(hover.point.percent)}%`
          : "\u00a0"}
      </p>
      {!compact && (
        <ul className="agg-legend">
          {lines.map((line) => {
            const role = lineRole(line, series, inputs);
            const valueText = !line.hasRange
              ? "без граници"
              : valueAxis
                ? line.lastValue == null
                  ? "няма данни"
                  : `${formatNumber(line.lastValue)}${line.unit ? ` ${line.unit}` : ""}`
                : line.lastPercent == null
                  ? "няма данни"
                  : `${formatNumber(line.lastPercent)}%`;
            return (
              <li key={line.parameterId}>
                <i style={{ background: line.color }} aria-hidden="true" />
                <span>{line.label}</span>
                <span className="trend-legend-value">
                  {role === "formula" ? "формула" : "по машина"}
                  {" · "}
                  {valueText}
                  {line.outside ? " · извън" : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function lineRole(
  line: TrendLine,
  series: TrendSeriesInput[],
  inputs: AggregateParamInput[],
): ReturnType<typeof resolveParameterRole> {
  const match = series.find((item) => item.parameterId === line.parameterId);
  const parsed = parseAggregateSeriesId(line.parameterId);
  const input = inputs.find((item) => item.parameterId === (parsed?.parameterId ?? line.parameterId));
  return resolveParameterRole(
    line.label,
    parsed?.parameterId ?? line.parameterId,
    match?.role ?? input?.role,
  );
}

function eventKey(event: RangeEvent): string {
  return `${event.machineId}-${event.parameterId}-${event.timestamp}-${event.kind}-${event.comment ?? ""}`;
}

function RangeEventRow({ event }: { event: RangeEvent }) {
  const title = rangeEventTitle(event);
  const detail = rangeEventDetail(event, formatNumber);
  return (
    <li className={`agg-event agg-event-${event.kind}`}>
      <span className="agg-event-rail" aria-hidden="true">
        <i style={{ background: event.color }} />
      </span>
      <div className="agg-event-body">
        <span className="agg-event-time">{formatTime(event.timestamp)}</span>
        <p className="agg-event-title">
          <strong>{event.machineName}</strong>
          {" – "}
          <span>{title}</span>
        </p>
        <p className="agg-event-detail">{detail}</p>
      </div>
    </li>
  );
}
