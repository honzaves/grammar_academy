import { LEVELS, LEVEL_INFO, EXERCISE_BULK_TARGET } from "../constants";

const isDone = (t) => t.theoryStatus === "done" && t.exerciseStatus === "done";
const hasError = (t) => t.theoryStatus === "error" || t.exerciseStatus === "error";
const isShort = (t) =>
  !t.writing_system && t.exerciseStatus === "done" && t.exerciseCount < EXERCISE_BULK_TARGET;

function TopicRow({ t, active }) {
  const isRunning = active && (t.theoryStatus === "running" || t.exerciseStatus === "running");
  const done = isDone(t), failed = hasError(t);
  const icon = done ? "✓" : failed ? "✗" : isRunning ? "⟳" : "·";
  const iconColor = done ? "var(--ok)" : failed ? "var(--err)" : isRunning ? "var(--gold)" : "var(--muted)";

  let detail = "";
  if (t.theoryStatus === "running") detail = "generating theory…";
  else if (t.exerciseStatus === "running") detail = `exercises ${t.exerciseCount} / ${t.exerciseTarget}`;
  else if (done) detail = t.writing_system ? "theory ✓"
    : isShort(t) ? `theory ✓ · ${t.exerciseCount} / ${EXERCISE_BULK_TARGET} exercises`
    : `theory ✓ · ${t.exerciseCount} exercises`;
  else if (t.deleteFailed) detail = "delete failed";
  else if (failed) detail = [
    t.theoryStatus === "error" && "theory failed",
    t.exerciseStatus === "error" && "exercises failed",
  ].filter(Boolean).join(", ");

  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "2px 4px" }}>
      <span style={{ width: 14, textAlign: "center", color: iconColor, fontWeight: 700, fontSize: 11, flexShrink: 0 }}>{icon}</span>
      <span style={{ flex: 1, color: t.theoryStatus === "pending" ? "var(--muted)" : "var(--fg)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span>
      <span style={{ color: isRunning ? "var(--gold)" : "var(--dim)", fontSize: 11, flexShrink: 0 }}>{detail}</span>
    </div>
  );
}

/**
 * Progress of a bulk generation run: {running, cancelling, cancelled, topics}.
 * `note` is shown under the heading.
 */
export default function BulkProgress({ run, langName, note, onCancel, onClose }) {
  const failed = run.topics.filter(hasError).length;
  const short = run.topics.filter(isShort).length;
  const title =
    run.running ? `Generating ${langName}…` :
    run.cancelled ? "Generation cancelled" :
    failed || short ? "Generation finished with gaps" :
    "✓ Generation complete";

  return (
    <div className="card" style={{ marginBottom: 16, padding: "14px 18px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{title}</span>
          <span style={{ marginLeft: 10, fontSize: 12, color: "var(--dim)" }}>
            {run.topics.filter(isDone).length} / {run.topics.length} topics done
            {failed > 0 && ` · ${failed} failed`}
            {short > 0 && ` · ${short} ${short === 1 ? "topic" : "topics"} below ${EXERCISE_BULK_TARGET}`}
          </span>
        </div>
        <button className="btn" style={{ fontSize: 12, padding: "4px 10px" }}
          disabled={run.cancelling}
          onClick={run.running ? onCancel : onClose}>
          {run.cancelling ? "Cancelling…" : run.running ? "Cancel" : "Close"}
        </button>
      </div>
      {note && <div style={{ fontSize: 12, color: "var(--dim)", marginBottom: 8 }}>{note}</div>}
      <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
        {LEVELS.map(lv => {
          const lvTopics = run.topics.filter(t => t.level === lv);
          if (!lvTopics.length) return null;
          return (
            <div key={lv}>
              <div style={{ fontSize: 10, fontWeight: 700, color: LEVEL_INFO[lv].color, textTransform: "uppercase", letterSpacing: ".05em", marginTop: 8, marginBottom: 3 }}>
                {lv} · {LEVEL_INFO[lv].label}
              </div>
              {lvTopics.map(t => <TopicRow key={t.id} t={t} active={run.running} />)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
