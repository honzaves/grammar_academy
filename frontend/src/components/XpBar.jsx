export default function XpBar({ xp = 0, size = "sm" }) {
  const lvl = Math.floor(xp / 100) + 1, pct = xp % 100;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontSize: size === "sm" ? 11 : 13, color: "var(--gold)", fontWeight: 600, whiteSpace: "nowrap" }}>
        Lv {lvl}
      </span>
      <div style={{ flex: 1, height: size === "sm" ? 4 : 6, background: "var(--b)", borderRadius: 4, overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: "100%", background: "var(--gold)", borderRadius: 4, transition: "width .4s" }} />
      </div>
      <span style={{ fontSize: 10, color: "var(--dim)", whiteSpace: "nowrap" }}>{pct}/100 xp</span>
    </div>
  );
}
