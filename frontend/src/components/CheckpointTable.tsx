import { memo } from 'react';
import type { Route } from '../api/types.ts';
import { formatDateTime, formatMiles, formatReading } from '../lib/format.ts';
import LevelBadge from './LevelBadge.tsx';

interface Props {
  route: Route;
  onFocus: (index: number) => void;
}

function CheckpointTable({ route, onFocus }: Props) {
  return (
    <section className="panel checkpoints" aria-label={`Checkpoints for ${route.name}`}>
      <h2>{route.name} checkpoints <span className="muted">({route.checkpoints.length})</span></h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Mile / ETA</th><th>Risk</th><th>Weather</th></tr>
          </thead>
          <tbody>
            {route.checkpoints.map((cp) => (
              <tr key={cp.index} onClick={() => onFocus(cp.index)}>
                <td>
                  <button type="button" className="link" title="Show on map">{formatMiles(cp.mile)}</button>
                  <div className="muted">{formatDateTime(cp.eta)}</div>
                </td>
                <td><LevelBadge level={cp.level} /></td>
                <td>
                  Wind {formatReading(cp.weather.wind_mph, 1)} mph (gust {Math.round(cp.weather.gust_mph)})
                  <div className="muted">
                    Rain {cp.weather.rain_in_hr.toFixed(2)} · Snow {cp.weather.snow_in_hr.toFixed(2)} in/h · {Math.round(cp.weather.temp_f)}°F
                  </div>
                  {cp.level > 0 && cp.reasons.map((reason) => <div key={reason} className="cp-reason">{reason}</div>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default memo(CheckpointTable);
