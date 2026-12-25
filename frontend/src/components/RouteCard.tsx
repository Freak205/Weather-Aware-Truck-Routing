import { memo } from 'react';
import type { Route } from '../api/types.ts';
import { formatDateTime, formatDuration, formatMiles, formatReading } from '../lib/format.ts';
import { LEVELS } from '../lib/risk.ts';
import LevelBadge from './LevelBadge.tsx';

interface Props {
  route: Route;
  selected: boolean;
  reason?: string;
  onSelect: (id: string) => void;
}

function RouteCard({ route, selected, reason, onSelect }: Props) {
  const { summary } = route;
  const present = LEVELS.filter((l) => summary.miles_by_level[l.key] > 0);
  const total = present.reduce((sum, l) => sum + summary.miles_by_level[l.key], 0);

  return (
    <article className={`card${selected ? ' selected' : ''}`} onClick={() => onSelect(route.id)}>
      <header>
        <button type="button" className="card-title" aria-pressed={selected}>
          <span className="rank">#{route.rank}</span> {route.name}
        </button>
        {route.recommended && <span className="tag">★ Recommended</span>}
        <LevelBadge level={summary.max_level} />
      </header>

      {summary.no_travel && (
        <p className="alert alert-danger">
          No Travel conditions on {formatMiles(summary.miles_by_level.no_travel)} of this route.
        </p>
      )}

      <dl className="stats">
        <div><dt>Distance</dt><dd>{formatMiles(summary.distance_miles)}</dd></div>
        <div><dt>Drive time</dt><dd>{formatDuration(summary.duration_hours)}</dd></div>
        <div className="wide"><dt>Arrival</dt><dd>{formatDateTime(summary.arrival)}</dd></div>
      </dl>

      <div className="stack" aria-hidden="true">
        {present.map((l) => (
          <span
            key={l.key}
            style={{ flexGrow: summary.miles_by_level[l.key] / total, background: l.color }}
            title={`${l.name}: ${formatMiles(summary.miles_by_level[l.key])}`}
          />
        ))}
      </div>
      <ul className="stack-key" aria-label="Miles by risk level">
        {present.map((l) => (
          <li key={l.key}>
            <span className="swatch" style={{ background: l.color }} />
            {l.name} <strong>{formatMiles(summary.miles_by_level[l.key])}</strong>
          </li>
        ))}
      </ul>

      <dl className="stats four">
        <div><dt>Avg risk (0-4)</dt><dd>{summary.average_risk.toFixed(2)}</dd></div>
        <div><dt>Max wind</dt><dd>{formatReading(summary.max_wind_mph, 1)} mph</dd></div>
        <div><dt>Max rain</dt><dd>{summary.max_rain_in_hr.toFixed(2)} in/h</dd></div>
        <div><dt>Max snow</dt><dd>{summary.max_snow_in_hr.toFixed(2)} in/h</dd></div>
      </dl>

      {reason && <p className="reason">{reason}</p>}
    </article>
  );
}

export default memo(RouteCard);
