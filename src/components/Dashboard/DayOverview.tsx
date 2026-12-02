import { useMemo } from "react";
import fundingMark from "../../assets/eu-funding.png";
import { buildDayStatus } from "../../domain/dayStatus";
import { formatTime } from "../../domain/format";
import type { DashboardMachine } from "../../server/blondina";

const DONUT_R = 40;
const DONUT_C = 2 * Math.PI * DONUT_R;

function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 8.2V12l2.6 1.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function PulseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M7.5 12h2.2l1.2-2.4 2.2 4.8 1.2-2.4H16.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DayOverview({
  machines,
  tMin,
  tMax,
}: {
  machines: DashboardMachine[];
  tMin: number;
  tMax: number;
}) {
  const model = useMemo(() => buildDayStatus(machines, tMin, tMax), [machines, tMin, tMax]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => formatTime(new Date(tMin + (tMax - tMin) * fraction).toISOString()));
  let offset = 0;
  const arcs = model.shares
    .filter((share) => share.percent > 0)
    .map((share) => {
      const length = (share.percent / 100) * DONUT_C;
      const gap = length > 16 ? 6 : 0;
      const dash = Math.max(length - gap, Math.min(length, 2));
      const arc = { ...share, dash, offset };
      offset += length;
      return arc;
    });
  const summary = model.shares.map((share) => `${share.label} ${share.percent}%`).join(", ");

  return (
    <section className="day-row" aria-label="Последните 24 часа">
      <article className="day-card">
        <header className="day-head">
          <i className="day-icon" aria-hidden="true">
            <ClockIcon />
          </i>
          <h2>
            Разпределение на времето <span>(всички машини)</span>
          </h2>
        </header>
        <div className="day-split">
          <div className="day-donut" aria-label={summary || "Няма статус за 24 часа"}>
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <g transform="rotate(-90 60 60)">
                <circle className="day-donut-track" cx="60" cy="60" r={DONUT_R} />
                {arcs.map((arc) => (
                  <circle
                    key={`${arc.label}-${arc.color}`}
                    cx="60"
                    cy="60"
                    r={DONUT_R}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth="14"
                    strokeLinecap="butt"
                    strokeDasharray={`${arc.dash} ${DONUT_C - arc.dash}`}
                    strokeDashoffset={-arc.offset}
                  />
                ))}
              </g>
            </svg>
            <p>
              <span>Общо време</span>
              <strong>24 ч</strong>
            </p>
          </div>
          {model.shares.length > 0 ? (
            <ul className="day-legend">
              {model.shares.map((share) => (
                <li key={`${share.label}-${share.color}`}>
                  <i style={{ background: share.color }} aria-hidden="true" />
                  <span>{share.label}</span>
                  <b>{share.percent > 0 ? `${share.percent}%` : "<1%"}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="day-empty">Няма статус за последните 24 часа.</p>
          )}
        </div>
      </article>
      <article className="day-card">
        <header className="day-head">
          <i className="day-icon" aria-hidden="true">
            <PulseIcon />
          </i>
          <h2>
            Състояние на машините <span>(динамика)</span>
          </h2>
        </header>
        <div className="day-bars">
          {model.rows.map((row) => (
            <div className="day-line" key={row.id}>
              <span className="day-name" title={row.name}>
                {row.name}
              </span>
              <div className="day-track" aria-label={`${row.name}: ${row.segments.map((segment) => segment.label).join(", ") || "няма статус"}`}>
                {row.segments.map((segment) => {
                  const span = tMax - tMin;
                  const brief = segment.fraction < 0.012;
                  const startPct = ((segment.t0 - tMin) / span) * 100;
                  const midPct = (((segment.t0 + segment.t1) / 2 - tMin) / span) * 100;
                  return (
                    <i
                      key={`${row.id}-${segment.t0}`}
                      className={brief ? "day-mark" : undefined}
                      style={
                        brief
                          ? { left: `calc(${midPct}% - 4px)`, width: "8px", zIndex: 2, background: segment.color }
                          : { left: `${startPct}%`, width: `${segment.fraction * 100}%`, zIndex: 1, background: segment.color }
                      }
                      title={`${segment.label} · ${formatTime(new Date(segment.t0).toISOString())} – ${formatTime(new Date(segment.t1).toISOString())}`}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          <div className="day-line day-axis-line" aria-hidden="true">
            <span />
            <div className="day-axis">
              {ticks.map((tick, index) => (
                <span key={`${tick}-${index}`}>{tick}</span>
              ))}
            </div>
          </div>
        </div>
        {model.shares.length > 0 ? (
          <ul className="day-key">
            {model.shares.map((share) => (
              <li key={`${share.label}-${share.color}`}>
                <i style={{ background: share.color }} aria-hidden="true" />
                {share.label}
              </li>
            ))}
          </ul>
        ) : null}
      </article>
      <article className="day-card day-funding">
        <img
          src={fundingMark}
          alt="Съфинансирано от Европейския съюз. Програма „Конкурентоспособност и иновации в предприятията“. Проект BG16RFPR001-1.001-0068-C01."
        />
      </article>
    </section>
  );
}
