import {
  chartsOnLinear,
  resolveParameterRole,
  type ParameterRole,
  type ParameterStateDef,
} from "./parameterRole";

export type RangeEventKind =
  | "out_of_range"
  | "back_in_range"
  | "status_change"
  | "comment_update";

export type StatusEventInput = {
  id: number;
  machineId: string;
  machineName: string;
  parameterId: string;
  parameterLabel: string;
  value: number;
  stateLabel: string;
  color: string;
  comment: string;
  kind: "status_change" | "comment_update";
  createdAt: string;
};

export type RangeEvent = {
  timestamp: string;
  t: number;
  machineId: string;
  machineName: string;
  parameterId: string;
  parameterLabel: string;
  unit: string;
  color: string;
  value: number;
  kind: RangeEventKind;
  role: ParameterRole;
  rangeMin: number | null;
  rangeMax: number | null;
  /** Status-state label at the sample, when role is status. */
  stateLabel: string | null;
  /** Operator comment from manual status / comment events. */
  comment: string | null;
};

export type RangeEventSeriesInput = {
  machineId: string;
  machineName: string;
  parameterId: string;
  label: string;
  unit: string;
  rangeMin: number | null;
  rangeMax: number | null;
  color?: string | null;
  role?: string | null;
  states?: ParameterStateDef[];
  points: Array<{ timestamp: string; value: number | null }>;
};

/**
 * Metric (linear chart): outside [rangeMin, rangeMax].
 * Status samples are not edge-detected here — operators set status manually
 * and persist events with comments via the табло API.
 */
export function isOutOfRange(
  value: number,
  input: {
    role?: string | null;
    label: string;
    parameterId: string;
    rangeMin: number | null;
    rangeMax: number | null;
    states?: ParameterStateDef[];
  },
): boolean | null {
  const role = resolveParameterRole(input.label, input.parameterId, input.role);
  if (role === "status") return null;
  if (!chartsOnLinear(role)) return null;
  if (
    typeof input.rangeMin !== "number" ||
    !Number.isFinite(input.rangeMin) ||
    typeof input.rangeMax !== "number" ||
    !Number.isFinite(input.rangeMax)
  ) {
    return null;
  }
  return value < input.rangeMin || value > input.rangeMax;
}

/**
 * Parameter range breaches are intentionally not events on the табло.
 * Only manual status / comment rows from the API appear in „Последни събития“.
 * Kept as a no-op so callers and helpers stay stable.
 */
export function buildRangeEvents(
  _series: RangeEventSeriesInput[],
  _orderedIds: string[],
): RangeEvent[] {
  return [];
}

/** Bold-line title after the machine name (mockup: „Машина – заглавие“). */
export function rangeEventTitle(event: RangeEvent): string {
  if (event.kind === "status_change" || event.kind === "comment_update") {
    return event.stateLabel ?? event.parameterLabel;
  }
  if (event.role === "status") {
    if (event.kind === "back_in_range") return event.stateLabel ?? "В норма";
    return event.stateLabel ?? event.parameterLabel;
  }
  if (event.kind === "back_in_range") return `${event.parameterLabel} в норма`;
  return event.parameterLabel;
}

/** Subtext under the title (value + normal range hint). */
export function rangeEventDetail(event: RangeEvent, formatValue: (n: number) => string): string {
  if (event.kind === "status_change" || event.kind === "comment_update") {
    const comment = event.comment?.trim();
    if (comment) return comment;
    return event.kind === "comment_update" ? "Коментар изчистен" : "Ръчен статус";
  }
  if (event.role === "status") {
    if (event.kind === "back_in_range") return "Номинален статус";
    return `Стойност ${formatValue(event.value)}`;
  }
  const valueText = `${formatValue(event.value)}${event.unit ? ` ${event.unit}` : ""}`;
  if (event.kind === "back_in_range") return `${valueText} (в норма)`;
  const min = event.rangeMin;
  const max = event.rangeMax;
  if (typeof min === "number" && typeof max === "number") {
    if (event.value > max) return `${valueText} (норма < ${formatValue(max)})`;
    if (event.value < min) return `${valueText} (норма > ${formatValue(min)})`;
    return `${valueText} (норма ${formatValue(min)}–${formatValue(max)})`;
  }
  return valueText;
}

/** Flatten dashboard machines into per-machine metric series for OOR event detection. */
export function rangeEventSeriesFromMachines(
  machines: Array<{
    id: string;
    name: string;
    series: Array<{
      parameterId: string;
      label: string;
      unit: string;
      rangeMin: number | null;
      rangeMax: number | null;
      color?: string | null;
      role?: string | null;
      states?: ParameterStateDef[];
      points: Array<{ timestamp: string; value: number | null }>;
    }>;
  }>,
): RangeEventSeriesInput[] {
  const rows: RangeEventSeriesInput[] = [];
  for (const machine of machines) {
    for (const series of machine.series) {
      const role = resolveParameterRole(series.label, series.parameterId, series.role);
      if (!chartsOnLinear(role)) continue;
      rows.push({
        machineId: machine.id,
        machineName: machine.name,
        parameterId: series.parameterId,
        label: series.label,
        unit: series.unit,
        rangeMin: series.rangeMin,
        rangeMax: series.rangeMax,
        color: series.color,
        role: series.role,
        states: series.states,
        points: series.points,
      });
    }
  }
  return rows;
}

/** Map persisted табло status/comment events into the shared event list shape. */
export function statusEventsAsRangeEvents(events: StatusEventInput[]): RangeEvent[] {
  return events.map((event) => {
    const t = Date.parse(event.createdAt);
    return {
      timestamp: event.createdAt,
      t: Number.isFinite(t) ? t : 0,
      machineId: event.machineId,
      machineName: event.machineName,
      parameterId: event.parameterId,
      parameterLabel: event.parameterLabel,
      unit: "",
      color: event.color,
      value: event.value,
      kind: event.kind,
      role: "status" as const,
      rangeMin: null,
      rangeMax: null,
      stateLabel: event.stateLabel,
      comment: event.comment,
    };
  });
}

/** Dashboard event list = status/comment events only (metric OOR never included). */
export function mergeDashboardEvents(
  _metricEvents: RangeEvent[],
  statusEvents: StatusEventInput[],
): RangeEvent[] {
  return statusEventsAsRangeEvents(statusEvents).sort(
    (a, b) =>
      b.t - a.t ||
      a.machineName.localeCompare(b.machineName, "bg") ||
      a.parameterLabel.localeCompare(b.parameterLabel, "bg"),
  );
}
