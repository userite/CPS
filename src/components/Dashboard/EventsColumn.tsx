import { formatNumber, formatTime } from "../../domain/format";
import { rangeEventDetail, rangeEventTitle, type RangeEvent } from "../../domain/rangeEvents";

export function EventsColumn({ events }: { events: RangeEvent[] }) {
  return (
    <aside className="dash-events" aria-label="Последни събития">
      <header className="dash-events-head">
        <h2 className="dash-events-title">
          <svg className="dash-events-bell" viewBox="0 0 24 24" aria-hidden="true">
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
        </h2>
        {events.length > 0 && (
          <span className="dash-events-all" title="Всички събития в прозореца">
            Всички →
          </span>
        )}
      </header>
      {events.length === 0 ? (
        <p className="dash-events-empty">Няма събития в прозореца.</p>
      ) : (
        <ul className="dash-event-list">
          {events.map((event) => (
            <EventRow key={eventKey(event)} event={event} />
          ))}
        </ul>
      )}
    </aside>
  );
}

function eventKey(event: RangeEvent): string {
  return `${event.machineId}-${event.parameterId}-${event.timestamp}-${event.kind}-${event.comment ?? ""}`;
}

function EventRow({ event }: { event: RangeEvent }) {
  const title = rangeEventTitle(event);
  const detail = rangeEventDetail(event, formatNumber);
  return (
    <li className={`dash-event dash-event-${event.kind}`}>
      <span className="dash-event-rail" aria-hidden="true">
        <i style={{ background: event.color }} />
      </span>
      <div className="dash-event-body">
        <span className="dash-event-time">{formatTime(event.timestamp)}</span>
        <p className="dash-event-title">
          <strong>{event.machineName}</strong>
          {" – "}
          <span>{title}</span>
        </p>
        <p className="dash-event-detail">{detail}</p>
      </div>
    </li>
  );
}
