import { useEffect, useState } from "react";
import {
  applyTabloBackground,
  normalizeTabloBackground,
  readStoredTabloBackground,
  tabloBackgroundChoices,
  tabloBackgroundDefault,
  type TabloBackgroundId,
  writeStoredTabloBackground,
} from "../../config/backgrounds";
import {
  chartSpeedFactorChoices,
  chartSpeedFactorDefault,
  chartSpeedFactorStorageKey,
  chartWindowDomain,
  chartWindowHourChoices,
  chartWindowHoursDefault,
  chartWindowHoursStorageKey,
  normalizeChartSpeedFactor,
  normalizeChartWindowHours,
  readerIntervalMs,
} from "../../config/dashboard";
import { buildRangeEvents, mergeDashboardEvents, rangeEventSeriesFromMachines } from "../../domain/rangeEvents";
import type { DashboardReading } from "../../server/blondina";
import { DAY_WINDOW_MS } from "../../domain/dayStatus";
import { DayOverview } from "./DayOverview";
import { EventsColumn } from "./EventsColumn";
import { MachinePlanChart } from "./MachinePlanChart";
import { MachineTrend } from "./MachineTrend";
import "./Dashboard.css";

function readStoredHours(): number {
  try {
    return normalizeChartWindowHours(window.localStorage.getItem(chartWindowHoursStorageKey));
  } catch {
    return chartWindowHoursDefault;
  }
}

function readStoredSpeedFactor(): number {
  try {
    return normalizeChartSpeedFactor(window.localStorage.getItem(chartSpeedFactorStorageKey));
  } catch {
    return chartSpeedFactorDefault;
  }
}

async function pushSpeedFactor(factor: number): Promise<void> {
  try {
    await fetch("/api/cps/speed-factor", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ factor }),
    });
  } catch {
    /* writer keeps previous factor until next successful sync */
  }
}

export function Dashboard() {
  const [windowHours, setWindowHours] = useState(chartWindowHoursDefault);
  const [speedFactor, setSpeedFactor] = useState(chartSpeedFactorDefault);
  const [background, setBackground] = useState<TabloBackgroundId>(tabloBackgroundDefault);
  const [reading, setReading] = useState<DashboardReading | null>(null);
  const [dayReading, setDayReading] = useState<DashboardReading | null>(null);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setWindowHours(readStoredHours());
    setSpeedFactor(readStoredSpeedFactor());
    setBackground(readStoredTabloBackground());
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(chartWindowHoursStorageKey, String(windowHours));
    } catch {
      /* ignore quota / private mode */
    }
  }, [windowHours]);

  useEffect(() => {
    try {
      window.localStorage.setItem(chartSpeedFactorStorageKey, String(speedFactor));
    } catch {
      /* ignore quota / private mode */
    }
    void pushSpeedFactor(speedFactor);
  }, [speedFactor]);

  useEffect(() => {
    applyTabloBackground(background);
    writeStoredTabloBackground(background);
  }, [background]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const minutes = normalizeChartWindowHours(windowHours) * 60;
        const response = await fetch(`/api/cps/dashboard?minutes=${minutes}`);
        if (!response.ok) throw new Error("Четенето от базата не мина.");
        const body = (await response.json()) as DashboardReading;
        if (!alive) return;
        setReading(body);
        setReadAt(new Date());
        setError(null);
        if (minutes >= 24 * 60) {
          setDayReading(body);
        } else {
          const dayResponse = await fetch(`/api/cps/dashboard?minutes=1440&scope=status`);
          if (!alive) return;
          if (dayResponse.ok) setDayReading((await dayResponse.json()) as DashboardReading);
        }
      } catch (reason) {
        if (!alive) return;
        setError(reason instanceof Error ? reason.message : "Няма връзка с базата.");
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), readerIntervalMs);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [windowHours]);

  async function reloadDashboard(): Promise<void> {
    try {
      const minutes = normalizeChartWindowHours(windowHours) * 60;
      const response = await fetch(`/api/cps/dashboard?minutes=${minutes}`);
      if (!response.ok) throw new Error("Четенето от базата не мина.");
      const body = (await response.json()) as DashboardReading;
      setReading(body);
      setReadAt(new Date());
      setError(null);
      if (minutes >= 24 * 60) {
        setDayReading(body);
      } else {
        const dayResponse = await fetch(`/api/cps/dashboard?minutes=1440&scope=status`);
        if (dayResponse.ok) setDayReading((await dayResponse.json()) as DashboardReading);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Няма връзка с базата.");
    }
  }

  const readLabel = readAt
    ? new Intl.DateTimeFormat("bg-BG", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(readAt)
    : null;
  const orderedIds = [...new Set(reading?.machines.flatMap((machine) => machine.series.map((series) => series.parameterId)) ?? [])].sort();
  const timeDomain = chartWindowDomain(windowHours, readAt?.getTime() ?? Date.now());

  const rangeEvents = reading
    ? mergeDashboardEvents(
        buildRangeEvents(rangeEventSeriesFromMachines(reading.machines), orderedIds),
        reading.statusEvents ?? [],
      )
    : [];

  return (
    <main className="dash">
      <div className="dash-stage">
      <div className="dash-main">
      <header className="dash-header">
        <div>
          <p className="kicker">Табло</p>
          <h1>Контролно табло</h1>
        </div>
        <div className="dash-side">
          <label className="dash-window">
            Фон
            <select
              value={background}
              onChange={(event) => setBackground(normalizeTabloBackground(event.target.value))}
              aria-label="Фон на таблото"
            >
              {tabloBackgroundChoices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <label className="dash-window">
            Последни
            <select
              value={windowHours}
              onChange={(event) => setWindowHours(normalizeChartWindowHours(event.target.value))}
              aria-label="Часов прозорец на графиките"
            >
              {chartWindowHourChoices.map((hours) => (
                <option key={hours} value={hours}>
                  {hours} {hours === 1 ? "час" : "часа"}
                </option>
              ))}
            </select>
          </label>
          <label className="dash-window">
            Скорост
            <select
              value={speedFactor}
              onChange={(event) => setSpeedFactor(normalizeChartSpeedFactor(event.target.value))}
              aria-label="Множител на честотата на семплиране"
            >
              {chartSpeedFactorChoices.map((factor) => (
                <option key={factor} value={factor}>
                  ×{factor}
                </option>
              ))}
            </select>
          </label>
          <span>{`Четене на всеки ${readerIntervalMs / 1000} сек`}</span>
          {readLabel && <time dateTime={readAt?.toISOString()}>{readLabel}</time>}
        </div>
      </header>
      <p className="demo-note">
        Горните линии са процент от границите на параметъра: 0% е долната, 100% е горната.
        Долу всяка машина има план (стъпало) и отчет (линия с натрупване от последния план).
        Под отчета има плътна запълнена област до нулата. Нов план нулира отчета и започва нов период.
        По хоризонтала са последните {windowHours} {windowHours === 1 ? "час" : "часа"}.
        {speedFactor > 1
          ? ` Живата генерация е ×${speedFactor} спрямо честотата от администрацията.`
          : ""}
      </p>
      {error && <p className="dash-error">{error}</p>}
      <section className="trend-list" aria-label="Графики по машини">
        {reading?.machines.map((machine) => (
          <MachineTrend
            key={machine.id}
            machine={machine}
            orderedIds={orderedIds}
            timeDomain={timeDomain}
            onStatusChanged={() => void reloadDashboard()}
          />
        ))}
      </section>
      <section className="trend-list" aria-label="План и отчет по машини">
        {reading?.machines.map((machine) => (
          <MachinePlanChart
            key={machine.id}
            machine={machine}
            orderedIds={orderedIds}
            timeDomain={timeDomain}
          />
        ))}
      </section>
      </div>
      <EventsColumn events={rangeEvents} />
      </div>
      <DayOverview
        machines={dayReading?.machines ?? []}
        tMin={(readAt?.getTime() ?? Date.now()) - DAY_WINDOW_MS}
        tMax={readAt?.getTime() ?? Date.now()}
      />
    </main>
  );
}
