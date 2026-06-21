export default function SourceBadge({ source }) {
  if (!source) return null;
  const cached = source === "cache";
  return (
    <span style={{
      fontSize: 10, fontWeight: 600, letterSpacing: ".04em",
      padding: "2px 7px", borderRadius: 20,
      background: cached ? "#1a2e14" : "#1a1a2e",
      border: `1px solid ${cached ? "#3a6e28" : "#3a3a6e"}`,
      color: cached ? "var(--ok)" : "#8888cc",
    }}>
      {cached ? "⚡ cached" : "✦ live"}
    </span>
  );
}
