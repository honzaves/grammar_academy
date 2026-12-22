import { LANGS, GRADE_THRESHOLDS } from "../constants";
import SaveError from "../components/SaveError";

export default function ResultsView({ session, topic, level, lang, onRetry, onCurriculum, onHome, saveFailed }) {
  const pct = session.total > 0 ? Math.round((session.correct / session.total) * 100) : 0;
  const { S, A, B, C } = GRADE_THRESHOLDS;
  const grade = pct >= S ? "S" : pct >= A ? "A" : pct >= B ? "B" : pct >= C ? "C" : "D";
  const gc = pct >= S ? "#a855f7" : pct >= A ? "var(--ok)" : pct >= B ? "var(--gold)" : pct >= C ? "var(--err)" : "#e8535a";

  return (
    <div className="fade-in" style={{ maxWidth: 480, margin: "0 auto", textAlign: "center", padding: "40px 0" }}>
      {saveFailed && <SaveError />}
      <div style={{ fontSize: 80, fontFamily: "'Cormorant Garamond',serif", fontWeight: 600, color: gc, lineHeight: 1 }}>{grade}</div>
      <div style={{ fontSize: 14, color: "var(--dim)", marginBottom: 24, marginTop: 4 }}>
        {LANGS[lang]?.name} · {level} · {topic?.title}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 10, marginBottom: 24 }}>
        {[
          { label: "Correct",     val: `${session.correct}/${session.total}`, color: "var(--ok)" },
          { label: "Accuracy",    val: `${pct}%`,                             color: "var(--t)" },
          { label: "Best Streak", val: `🔥 ${session.maxStreak}`,             color: "var(--gold)" },
          { label: "XP Earned",   val: `+${session.xp}`,                      color: "var(--gold)" },
        ].map(({ label, val, color }) => (
          <div key={label} style={{ background: "var(--card)", border: "1px solid var(--b)", borderRadius: 12, padding: "16px" }}>
            <div style={{ fontSize: 11, color: "var(--dim)", marginBottom: 4 }}>{label}</div>
            <div style={{ fontSize: 22, fontWeight: 600, color }}>{val}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        <button className="btn btn-gold" onClick={onRetry}>↺ Retry Topic</button>
        <button className="btn" onClick={onCurriculum}>← Topics</button>
        <button className="btn" onClick={onHome}>Home</button>
      </div>
    </div>
  );
}
