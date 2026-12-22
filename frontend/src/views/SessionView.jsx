import { ALL_TYPES, SELF_GRADE_TYPES, LANGS, LEVEL_INFO } from "../constants";
import Spinner from "../components/Spinner";
import SourceBadge from "../components/SourceBadge";
import SaveError from "../components/SaveError";

// The phone's keyboard must not change what is typed: it would be graded.
const AS_TYPED = { autoCorrect: "off", autoCapitalize: "none", autoComplete: "off", spellCheck: false };

export default function SessionView({
  lang, topic, level, exercise, answer, setAnswer, answerState,
  loading, error, session, questionNum, perSession,
  onSubmit, onSelfGrade, onRetryClose, onRetryWrong, onNext,
  onRegenerate, onQuit, onTheory, answerRef, saveFailed, phone,
}) {
  const isSelfGrade = exercise && SELF_GRADE_TYPES.includes(exercise.type);
  const levelInfo = LEVEL_INFO[level] || { color: "#888" };
  const { correct, total, streak } = session;
  const handleKey = e => {
    // Enter that only confirms composed text (Chinese, Japanese, Korean). Safari reports it as 229.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey && !answerState) { e.preventDefault(); onSubmit(); }
  };

  return (
    <div className="fade-in">
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "20px 0 16px", flexWrap: "wrap" }}>
        <button className="btn" onClick={onQuit} style={{ fontSize: 12, padding: "5px 10px" }}>✕ End</button>
        <span style={{
          fontSize: 11, fontWeight: 600, color: levelInfo.color,
          background: levelInfo.color + "22", border: `1px solid ${levelInfo.color}44`,
          borderRadius: 20, padding: "3px 10px",
        }}>{level} · {levelInfo.label}</span>
        <span style={{ fontSize: 13, color: "var(--dim)", flex: 1, textAlign: "center", fontWeight: 500, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {topic.title}
        </span>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {streak > 1 && <span style={{ fontSize: 13, color: "var(--gold)" }}>🔥{streak}</span>}
          <span style={{ fontSize: 13, color: "var(--dim)" }}>{correct}/{total}</span>
          <span style={{ fontSize: 12, color: "var(--dim)", opacity: .6 }}>{questionNum}/{perSession}</span>
        </div>
      </div>

      {/* Progress bar */}
      <div style={{ height: 3, background: "var(--b)", borderRadius: 2, marginBottom: 20, overflow: "hidden" }}>
        <div style={{ width: `${(questionNum / perSession) * 100}%`, height: "100%", background: "var(--gold)", transition: "width .3s" }} />
      </div>

      {saveFailed && <SaveError />}

      {/* Exercise card */}
      <div className="card fade-in" style={{ marginBottom: 14 }}>
        {loading && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "40px 0" }}>
            <Spinner size={26} /><span style={{ color: "var(--dim)", fontSize: 14 }}>Fetching question…</span>
          </div>
        )}

        {error && !loading && (
          <div style={{ textAlign: "center", padding: "24px 0" }}>
            <div style={{ color: "var(--err)", marginBottom: 12, fontSize: 14 }}>{error}</div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <button className="btn btn-gold" onClick={onRegenerate}>↺ Try Again</button>
              <button className="btn" onClick={onNext}>Skip →</button>
            </div>
          </div>
        )}

        {exercise && !loading && (
          <>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11, color: "var(--dim)", background: "var(--surf)", border: "1px solid var(--b)", borderRadius: 20, padding: "3px 10px", fontWeight: 500 }}>
                {ALL_TYPES.find(t => t.id === exercise.type)?.icon} {ALL_TYPES.find(t => t.id === exercise.type)?.label}
              </span>
              {LANGS[lang] && <span style={{ fontSize: 11, color: "var(--dim)" }}>{LANGS[lang].flag}</span>}
              {!phone && <SourceBadge source={exercise.source} />}
              <button className="btn-ghost btn" style={{ marginLeft: "auto", fontSize: 11, padding: "2px 8px" }} onClick={onTheory}>📖 theory</button>
            </div>

            <p style={{ fontSize: 18, lineHeight: 1.6, marginBottom: 18, fontFamily: "'Cormorant Garamond',serif", fontStyle: "italic" }}>
              {exercise.question}
            </p>

            {exercise.type === "multiple_choice" && exercise.options?.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
                {exercise.options.map((opt, i) => {
                  const letter = opt.charAt(0);
                  const isCorrect = answerState && letter.toLowerCase() === exercise.correct_answer.toLowerCase();
                  const isSelected = answer.toLowerCase() === letter.toLowerCase();
                  const isWrong = answerState === "wrong" && isSelected && !isCorrect;
                  return (
                    <button key={i} onClick={() => { if (!answerState) setAnswer(letter); }}
                      style={{
                        fontFamily: "'DM Sans',sans-serif", textAlign: "left", padding: "10px 16px",
                        borderRadius: 8, cursor: answerState ? "default" : "pointer", transition: "all .15s", fontSize: 14,
                        background: isCorrect ? "#143d22" : isWrong ? "#3d1014" : isSelected ? "var(--card2)" : "var(--surf)",
                        border: `1px solid ${isCorrect ? "var(--ok)" : isWrong ? "var(--err)" : isSelected ? "var(--dim)" : "var(--b)"}`,
                        color: isCorrect ? "var(--ok)" : isWrong ? "var(--err)" : "var(--t)",
                      }}>
                      {opt}
                    </button>
                  );
                })}
              </div>
            )}

            {exercise.type !== "multiple_choice" && (
              exercise.type === "translation"
                ? <textarea ref={answerRef} value={answer} onChange={e => setAnswer(e.target.value)}
                    {...AS_TYPED} onKeyDown={handleKey} disabled={answerState !== null && answerState !== "close"}
                    placeholder="Type your translation here…"
                    style={{ marginBottom: 12, borderColor: answerState === "close" ? "var(--gold)" : undefined }} />
                : <input ref={answerRef} value={answer} onChange={e => setAnswer(e.target.value)}
                    {...AS_TYPED} onKeyDown={handleKey} disabled={answerState !== null && answerState !== "close"}
                    placeholder={exercise.type === "fill_blank" ? "Type the missing word(s)…" : "Type the corrected sentence…"}
                    style={{ marginBottom: 12, borderColor: answerState === "close" ? "var(--gold)" : undefined }} />
            )}

            {!answerState && (
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-gold" onClick={onSubmit} disabled={!answer.trim()} style={{ opacity: answer.trim() ? 1 : .45 }}>
                  {isSelfGrade ? "Reveal Answer →" : "Check Answer →"}
                </button>
                <button className="btn" onClick={onNext} style={{ fontSize: 12 }}>Skip</button>
              </div>
            )}
            {answerState === "close" && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn btn-gold" onClick={onRetryClose}>↺ Try Again</button>
                <button className="btn" onClick={onNext}>{questionNum >= perSession ? "See Results →" : "Next →"}</button>
              </div>
            )}
            {answerState === "wrong" && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <button className="btn btn-gold" onClick={onNext}>{questionNum >= perSession ? "See Results →" : "Next Question →"}</button>
                <button className="btn" onClick={onRetryWrong} style={{ fontSize: 12 }}>↺ Try this again</button>
              </div>
            )}
            {answerState === "pending_self_grade" && (
              <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ color: "var(--dim)", fontSize: 13 }}>Did you get it right?</span>
                <button className="btn btn-ok" onClick={() => onSelfGrade(true)}>✓ Yes</button>
                <button className="btn btn-err" onClick={() => onSelfGrade(false)}>✗ No</button>
              </div>
            )}
            {answerState === "correct" && (
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button className="btn btn-gold" onClick={onNext}>{questionNum >= perSession ? "See Results →" : "Next Question →"}</button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Feedback panels */}
      {exercise && answerState === "correct" && (
        <div className="card fade-in" style={{ border: "1px solid var(--ok)44", background: "#0d2b16", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 18 }}>✓</span>
            <span style={{ fontWeight: 600, color: "var(--ok)" }}>Correct!{streak > 1 ? ` · 🔥 ${streak} streak!` : ""}</span>
            {streak > 0 && <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--gold)" }}>+{10 + Math.max(0, (streak - 1) * 5)} xp</span>}
          </div>
          <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--dim)" }}>{exercise.explanation}</p>
        </div>
      )}

      {exercise && answerState === "wrong" && (
        <div className="card fade-in" style={{ border: "1px solid var(--err)44", background: "#2b0d10", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 18 }}>✗</span>
            <span style={{ fontWeight: 600, color: "var(--err)" }}>Incorrect</span>
          </div>
          <div style={{ marginBottom: 10, padding: "8px 12px", background: "var(--card)", borderRadius: 8 }}>
            <span style={{ fontSize: 12, color: "var(--dim)" }}>Correct answer: </span>
            <span style={{ fontSize: 14, fontWeight: 500, color: "var(--ok)" }}>{exercise.correct_answer}</span>
          </div>
          <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--dim)" }}>{exercise.explanation}</p>
        </div>
      )}

      {exercise && answerState === "close" && (
        <div className="card fade-in" style={{ border: "1px solid #a08040aa", background: "#1f1700", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 18 }}>~</span>
            <span style={{ fontWeight: 600, color: "var(--gold)" }}>Almost! Check for small mistakes.</span>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
            <div style={{ flex: 1, minWidth: 120, padding: "8px 12px", background: "var(--card)", borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: "var(--dim)", marginBottom: 3 }}>Your answer</div>
              <div style={{ fontSize: 14, color: "var(--err)" }}>{answer}</div>
            </div>
            <div style={{ flex: 1, minWidth: 120, padding: "8px 12px", background: "var(--card)", borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: "var(--dim)", marginBottom: 3 }}>Expected</div>
              <div style={{ fontSize: 14, color: "var(--ok)" }}>{exercise.correct_answer}</div>
            </div>
          </div>
          <p style={{ fontSize: 13, color: "var(--dim)", lineHeight: 1.6 }}>Spot the difference and try again — or move on.</p>
        </div>
      )}

      {exercise && answerState === "pending_self_grade" && (
        <div className="card fade-in" style={{ marginBottom: 12 }}>
          <div style={{ marginBottom: 8 }}>
            <span style={{ fontSize: 12, color: "var(--dim)" }}>Model answer: </span>
            <span style={{ fontSize: 14, fontWeight: 500, color: "var(--ok)" }}>{exercise.correct_answer}</span>
          </div>
          <p style={{ fontSize: 14, lineHeight: 1.7, color: "var(--dim)" }}>{exercise.explanation}</p>
        </div>
      )}

      {exercise && !loading && exercise.pool_size < 5 && (
        <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", marginTop: 8 }}>
          Running low on cached exercises — more are being generated in the background.
        </div>
      )}
    </div>
  );
}
