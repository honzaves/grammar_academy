export default function SaveError() {
  return (
    <div role="alert" style={{
      marginBottom: 14, padding: "10px 16px", background: "#3d1014",
      border: "1px solid var(--err)", borderRadius: 8, fontSize: 13, color: "var(--err)",
    }}>
      A result could not be saved.
    </div>
  );
}
