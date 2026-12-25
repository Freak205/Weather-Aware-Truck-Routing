import type { Checkpoint } from '../api/types.ts';
import { formatDateTime, formatMiles, formatReading } from '../lib/format.ts';
import { levelMeta } from '../lib/risk.ts';

/** Built with DOM nodes and textContent so server strings are never parsed as HTML. */
export function checkpointPopup(routeName: string, cp: Checkpoint): HTMLElement {
  const root = document.createElement('div');
  root.className = 'cp-popup';
  const add = (tag: string, text: string, className = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    root.appendChild(node);
    return node;
  };

  const meta = levelMeta(cp.level);
  const badge = add('span', `${meta.level} · ${meta.name}`, 'badge');
  badge.style.background = meta.color;
  badge.style.color = meta.ink;
  add('h3', `${routeName}, mile ${formatMiles(cp.mile).replace(' mi', '')}`);
  add('p', `ETA ${formatDateTime(cp.eta)}`);
  const w = cp.weather;
  add('p', `Wind ${formatReading(w.wind_mph, 1)} mph, gusts ${Math.round(w.gust_mph)} mph`);
  add('p', `Rain ${w.rain_in_hr.toFixed(2)} in/h, snow ${w.snow_in_hr.toFixed(2)} in/h, ${Math.round(w.temp_f)}°F`);
  for (const reason of cp.reasons) add('p', reason, 'cp-reason');
  return root;
}
