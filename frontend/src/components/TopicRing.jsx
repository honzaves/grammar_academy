export default function TopicRing({ tp, size = 36 }) {
  const pct = tp.attempts > 0 ? Math.round((tp.correct / tp.attempts) * 100) : 0;
  const r = (size - 6) / 2, circ = 2 * Math.PI * r, dash = (pct / 100) * circ;
  const color = pct >= 80 ? "var(--ok)" : pct >= 50 ? "var(--gold)" : "var(--err)";
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--b)" strokeWidth="3" />
      {tp.attempts > 0 && (
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="3"
          strokeDasharray={`${dash} ${circ}`} strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      )}
      <text x={size / 2} y={size / 2 + 1} textAnchor="middle" dominantBaseline="middle"
        fill={tp.attempts > 0 ? color : "var(--muted)"}
        style={{ fontSize: 9, fontWeight: 600, fontFamily: "'DM Sans',sans-serif" }}>
        {tp.attempts > 0 ? `${pct}%` : "—"}
      </text>
    </svg>
  );
}
