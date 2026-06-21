export default function Spinner({ size = 20 }) {
  return (
    <div
      style={{
        width: size, height: size,
        border: "2px solid var(--b)",
        borderTopColor: "var(--gold)",
        borderRadius: "50%",
        flexShrink: 0,
      }}
      className="spin"
    />
  );
}
