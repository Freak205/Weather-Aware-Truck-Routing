import { levelMeta } from '../lib/risk.ts';

export default function LevelBadge({ level }: { level: number }) {
  const meta = levelMeta(level);
  return (
    <span className="badge" style={{ background: meta.color, color: meta.ink }}>
      {meta.level} · {meta.name}
    </span>
  );
}
