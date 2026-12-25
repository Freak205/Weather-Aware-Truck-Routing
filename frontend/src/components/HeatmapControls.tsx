import { useEffect, useState } from 'react';
import type { HeatmapFrame } from '../api/types.ts';
import { LAYERS, type HeatLayer } from '../lib/colorScale.ts';
import { formatDateTime } from '../lib/format.ts';
import { LEVELS } from '../lib/risk.ts';

const STEP_MS = 350;

interface Props {
  status: 'loading' | 'error' | 'ready';
  error?: string;
  warnings: string[];
  frames: HeatmapFrame[];
  frameIndex: number;
  layer: HeatLayer;
  visible: boolean;
  onFrame: (update: (current: number) => number) => void;
  onLayer: (layer: HeatLayer) => void;
  onVisible: (visible: boolean) => void;
  onRetry: () => void;
}

function Scale({ layer }: { layer: HeatLayer }) {
  const { stops, unit } = LAYERS[layer];
  if (!stops) {
    return (
      <ul className="scale levels">
        {LEVELS.map((l) => (
          <li key={l.key} style={{ background: l.color, color: l.ink }}>{l.name}</li>
        ))}
      </ul>
    );
  }
  // Stops are spaced evenly in the key so the tight low thresholds stay readable.
  const gradient = stops.map((s, i) => `${s.color} ${(i / (stops.length - 1)) * 100}%`).join(', ');
  return (
    <div className="scale">
      <div className="ramp" style={{ background: `linear-gradient(90deg, ${gradient})` }} />
      <div className="ticks">
        {stops.map((s, i) => (
          <span key={s.value}>{s.value}{i === stops.length - 1 ? `+ ${unit}` : ''}</span>
        ))}
      </div>
    </div>
  );
}

export default function HeatmapControls(props: Props) {
  const { status, frames, frameIndex, layer, visible, onFrame } = props;
  const [playing, setPlaying] = useState(false);
  const frame = frames[frameIndex];

  useEffect(() => setPlaying(false), [frames]);
  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const timer = setInterval(() => onFrame((i) => (i + 1) % frames.length), STEP_MS);
    return () => clearInterval(timer);
  }, [playing, frames, onFrame]);

  if (status === 'loading') {
    return <div className="heat" role="status"><span className="spinner dark" /> Loading corridor weather for 48 hours…</div>;
  }
  if (status === 'error' || !frame) {
    return (
      <div className="heat">
        <span className="field-error" role="alert">{props.error ?? 'No forecast frames are available for this corridor.'}</span>{' '}
        <button type="button" onClick={props.onRetry}>Retry weather map</button>
        {props.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
      </div>
    );
  }

  return (
    <div className="heat">
      <div className="heat-row">
        <label className="toggle">
          <input type="checkbox" checked={visible} onChange={(e) => props.onVisible(e.target.checked)} />
          Weather heatmap
        </label>
        <div className="segmented" role="group" aria-label="Heatmap layer">
          {(Object.keys(LAYERS) as HeatLayer[]).map((key) => (
            <label key={key}>
              <input type="radio" name="heat-layer" checked={layer === key} onChange={() => props.onLayer(key)} />
              <span>{LAYERS[key].label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="heat-row">
        <button type="button" className="play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? '❚❚' : '▶'}
        </button>
        <input
          type="range"
          min={0}
          max={frames.length - 1}
          value={frameIndex}
          aria-label="Forecast hour after departure"
          aria-valuetext={`Plus ${frame.hour} hours, ${formatDateTime(frame.time)}`}
          onChange={(e) => {
            const next = Number(e.target.value);
            setPlaying(false);
            onFrame(() => next);
          }}
        />
        <output className="valid-time">
          <strong>+{frame.hour} h</strong> {formatDateTime(frame.time)}
        </output>
      </div>
      <Scale layer={layer} />
      {props.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
    </div>
  );
}
