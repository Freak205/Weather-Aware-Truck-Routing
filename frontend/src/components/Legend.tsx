import { useState } from 'react';
import { LEVELS } from '../lib/risk.ts';

export default function Legend() {
  const [open] = useState(() => window.matchMedia('(min-width: 861px)').matches);
  return (
    <details className="legend" open={open}>
      <summary>Legend</summary>
      <ul>
        {LEVELS.map((l) => (
          <li key={l.key}>
            <span className="dot" style={{ background: l.color, color: l.ink }}>{l.level}</span>
            {l.name}
          </li>
        ))}
        <li><span className="line selected" />Selected route</li>
        <li><span className="line recommended" />Recommended (★)</li>
        <li><span className="line other" />Other route</li>
        <li><span className="pin">A</span>Origin <span className="pin">B</span>Destination</li>
      </ul>
    </details>
  );
}
