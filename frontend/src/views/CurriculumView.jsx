import { useState, useEffect, useRef } from "react";
import {
  LEVELS, LEVEL_INFO, LANGS, NATIVE_LANGS,
  EXERCISE_POOL_TARGET, EXERCISE_BULK_TARGET, PREGEN_TIMEOUT, THEORY_TIMEOUT,
} from "../constants";
import { getTopics } from "../topics";
import api from "../api";
import XpBar from "../components/XpBar";
import TopicRing from "../components/TopicRing";
import TheoryPanel from "../components/TheoryPanel";

export default function CurriculumView({ lang, progress, xp, cfg, onStart, onBack }) {
  const [activeLevel, setActiveLevel] = useState("A1");
  const [theoryTopic, setTheoryTopic] = useState(null);
  // pregenning[topic.id] = { count: N, target: N } while generating, false/absent otherwise
  const [pregenning, setPregenning] = useState({});
  const [resetProgress, setResetProgress] = useState(null);
  const pollRefs = useRef({});
  const cancelRef = useRef(false);

  const langInfo = LANGS[lang];
  const topics = getTopics(lang);
  const langXp = xp[lang] || 0;
  const getTP = (id) => progress[lang]?.[id] || { attempts: 0, correct: 0, best_streak: 0 };

  useEffect(() => {
    const refs = pollRefs.current;
    return () => Object.values(refs).forEach(clearInterval);
  }, []);

  const getPoolCount = async (topicId) => {
    try {
      const stats = await api.get("/api/cache/stats");
      return stats.find(s => s.lang === lang && s.topic_id === topicId)?.cached ?? 0;
    } catch { return 0; }
  };

  const stopPolling = (topicId, delay = 0) => {
    clearInterval(pollRefs.current[topicId]);
    delete pollRefs.current[topicId];
    setTimeout(() => setPregenning(p => ({ ...p, [topicId]: false })), delay);
  };

  const handlePregen = async (topic, level) => {
    if (pollRefs.current[topic.id]) clearInterval(pollRefs.current[topic.id]);

    const initial = await getPoolCount(topic.id);
    setPregenning(p => ({ ...p, [topic.id]: { count: initial, target: initial + 10 } }));

    let new_target = initial + 10;
    try {
      const res = await api.post("/api/pregenerate", {
        lang, level, topic_id: topic.id, topic_title: topic.title, topic_desc: topic.desc,
        exercise_types: cfg.types?.length ? cfg.types : ["multiple_choice", "fill_blank"],
        native_lang: NATIVE_LANGS[cfg.nativeLang] || "English",
        model: cfg.model, count: 10,
      });
      if (res?.new_target) {
        new_target = res.new_target;
        setPregenning(p => p[topic.id] ? { ...p, [topic.id]: { ...p[topic.id], target: new_target } } : p);
      }
    } catch (e) { console.warn("Pregen failed", e); }

    pollRefs.current[topic.id] = setInterval(async () => {
      const count = await getPoolCount(topic.id);
      setPregenning(p => p[topic.id] ? { ...p, [topic.id]: { ...p[topic.id], count } } : p);
      if (count >= new_target) stopPolling(topic.id, 1500);
    }, 1500);

    setTimeout(() => stopPolling(topic.id), PREGEN_TIMEOUT);
  };

  const patchReset = (state, topicId, updates) => ({
    ...state,
    topics: state.topics.map(t => t.id === topicId ? { ...t, ...updates } : t),
  });

  const handleResetAndGenerate = async () => {
    const allTopics = LEVELS.flatMap(lv =>
      (topics[lv] || []).filter(t => !t.writing_system).map(t => ({ ...t, level: lv }))
    );
    const nativeLang = NATIVE_LANGS[cfg.nativeLang] || "English";

    if (!confirm(
      `Reset and regenerate ALL content for ${langInfo.name}?\n\n` +
      `• Deletes all exercises and theory for ${allTopics.length} topics\n` +
      `• Generates detailed theory for each topic\n` +
      `• Generates ${EXERCISE_BULK_TARGET} exercises per topic\n\n` +
      `This is a multi-hour operation. The tab must stay open.`
    )) return;

    cancelRef.current = false;

    setResetProgress({
      running: true, cancelled: false, done: false,
      topics: allTopics.map(t => ({
        id: t.id, title: t.title, level: t.level,
        theoryStatus: "pending", exerciseStatus: "pending",
        exerciseCount: 0, exerciseTarget: EXERCISE_BULK_TARGET,
      })),
    });

    // Wipe all existing data for this language
    for (const t of allTopics) {
      if (cancelRef.current) break;
      await api.del(`/api/cache/${lang}/${t.id}`).catch(() => {});
      await api.del(`/api/theory/${lang}/${t.id}`).catch(() => {});
    }

    // Generate each topic sequentially
    for (const t of allTopics) {
      if (cancelRef.current) break;

      // Theory
      setResetProgress(p => patchReset(p, t.id, { theoryStatus: "running" }));
      try {
        await api.post("/api/theory", {
          lang, level: t.level, topic_id: t.id, topic_title: t.title, topic_desc: t.desc,
          native_lang: nativeLang, model: cfg.model,
        }, THEORY_TIMEOUT);
        setResetProgress(p => patchReset(p, t.id, { theoryStatus: "done" }));
      } catch {
        setResetProgress(p => patchReset(p, t.id, { theoryStatus: "error" }));
      }

      if (cancelRef.current) break;

      // Exercises — fire pregenerate then poll until stable or target reached
      setResetProgress(p => patchReset(p, t.id, { exerciseStatus: "running", exerciseCount: 0 }));
      try {
        const res = await api.post("/api/pregenerate", {
          lang, level: t.level, topic_id: t.id, topic_title: t.title, topic_desc: t.desc,
          exercise_types: cfg.types?.length ? cfg.types : ["multiple_choice", "fill_blank"],
          native_lang: nativeLang, model: cfg.model, count: EXERCISE_BULK_TARGET,
        });
        const target = res?.new_target ?? EXERCISE_BULK_TARGET;
        setResetProgress(p => patchReset(p, t.id, { exerciseTarget: target }));

        // Poll until count reaches target OR count stops changing (fill_pool gave up)
        await new Promise(resolve => {
          let lastCount = 0, stableFor = 0;
          const interval = setInterval(async () => {
            if (cancelRef.current) { clearInterval(interval); resolve(); return; }
            const count = await getPoolCount(t.id);
            setResetProgress(p => patchReset(p, t.id, { exerciseCount: count }));
            if (count >= target) {
              clearInterval(interval);
              setResetProgress(p => patchReset(p, t.id, { exerciseStatus: "done", exerciseCount: count }));
              resolve();
              return;
            }
            if (count === lastCount) {
              if (++stableFor >= 5) {  // 5 × 5s = 25s with no new exercises → done
                clearInterval(interval);
                setResetProgress(p => patchReset(p, t.id, { exerciseStatus: "done", exerciseCount: count }));
                resolve();
              }
            } else { stableFor = 0; lastCount = count; }
          }, 5000);
        });
      } catch {
        setResetProgress(p => patchReset(p, t.id, { exerciseStatus: "error" }));
      }
    }

    setResetProgress(p => ({ ...p, running: false, cancelled: cancelRef.current, done: !cancelRef.current }));
  };

  return (
    <div className="fade-in">
      {theoryTopic && (
        <TheoryPanel lang={lang} level={activeLevel} topic={theoryTopic}
          nativeLang={cfg.nativeLang} model={cfg.model}
          onClose={() => setTheoryTopic(null)} />
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "24px 0 20px" }}>
        <button className="btn" onClick={onBack} style={{ fontSize: 13, padding: "6px 12px" }}>← Back</button>
        <span style={{ fontSize: 22 }}>{langInfo.flag}</span>
        <h2 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 26, fontWeight: 600 }}>{langInfo.name}</h2>
        <div style={{ marginLeft: "auto", minWidth: 160 }}><XpBar xp={langXp} size="md" /></div>
      </div>

      {/* Reset & Generate All progress panel — persists until user closes it */}
      {resetProgress && (
        <div className="card" style={{ marginBottom: 16, padding: "14px 18px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
            <div style={{ flex: 1 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>
                {resetProgress.done ? "✓ Generation complete" :
                 resetProgress.cancelled ? "Generation cancelled" :
                 `Generating ${langInfo.name}…`}
              </span>
              <span style={{ marginLeft: 10, fontSize: 12, color: "var(--dim)" }}>
                {resetProgress.topics.filter(t => t.exerciseStatus === "done").length} / {resetProgress.topics.length} topics done
              </span>
            </div>
            {resetProgress.running && (
              <button className="btn" style={{ fontSize: 12, padding: "4px 10px" }}
                onClick={() => { cancelRef.current = true; }}>
                Cancel
              </button>
            )}
            {!resetProgress.running && (
              <button className="btn" style={{ fontSize: 12, padding: "4px 10px" }}
                onClick={() => setResetProgress(null)}>
                Close
              </button>
            )}
          </div>
          <div style={{ maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
            {LEVELS.map(lv => {
              const lvTopics = resetProgress.topics.filter(t => t.level === lv);
              if (!lvTopics.length) return null;
              return (
                <div key={lv}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: LEVEL_INFO[lv].color, textTransform: "uppercase", letterSpacing: ".05em", marginTop: 8, marginBottom: 3 }}>
                    {lv} · {LEVEL_INFO[lv].label}
                  </div>
                  {lvTopics.map(t => {
                    const bothDone = t.theoryStatus === "done" && t.exerciseStatus === "done";
                    const isRunning = t.theoryStatus === "running" || t.exerciseStatus === "running";
                    const hasError = t.theoryStatus === "error" || t.exerciseStatus === "error";
                    const icon = bothDone ? "✓" : hasError ? "✗" : isRunning ? "⟳" : "·";
                    const iconColor = bothDone ? "var(--ok)" : hasError ? "var(--err)" : isRunning ? "var(--gold)" : "var(--muted)";
                    let detail = "";
                    if (t.theoryStatus === "running") detail = "generating theory…";
                    else if (t.exerciseStatus === "running") detail = `exercises ${t.exerciseCount} / ${t.exerciseTarget}`;
                    else if (bothDone) detail = `theory ✓ · ${t.exerciseCount} exercises`;
                    else if (hasError) detail = [
                      t.theoryStatus === "error" && "theory failed",
                      t.exerciseStatus === "error" && "exercises failed",
                    ].filter(Boolean).join(", ");
                    return (
                      <div key={t.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "2px 4px" }}>
                        <span style={{ width: 14, textAlign: "center", color: iconColor, fontWeight: 700, fontSize: 11, flexShrink: 0 }}>{icon}</span>
                        <span style={{ flex: 1, color: t.theoryStatus === "pending" ? "var(--muted)" : "var(--fg)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.title}</span>
                        <span style={{ color: isRunning ? "var(--gold)" : "var(--dim)", fontSize: 11, flexShrink: 0 }}>{detail}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 6, marginBottom: 20, flexWrap: "wrap", alignItems: "center" }}>
        {LEVELS.map(lv => {
          const info = LEVEL_INFO[lv], lvTopics = topics[lv] || [];
          const done = lvTopics.filter(t => getTP(t.id).attempts > 0).length;
          const isActive = activeLevel === lv;
          return (
            <button key={lv} onClick={() => setActiveLevel(lv)} style={{
              fontFamily: "'DM Sans',sans-serif", fontSize: 13, fontWeight: 500,
              padding: "7px 16px", borderRadius: 20, cursor: "pointer", transition: "all .15s",
              background: isActive ? info.color + "22" : "var(--card2)",
              border: `1px solid ${isActive ? info.color : "var(--b)"}`,
              color: isActive ? info.color : "var(--dim)",
            }}>
              {lv} · {info.label}
              {done > 0 && (
                <span style={{ marginLeft: 6, fontSize: 10, background: info.color + "33", borderRadius: 10, padding: "1px 5px" }}>
                  {done}/{lvTopics.length}
                </span>
              )}
            </button>
          );
        })}
        <button className="btn" style={{ marginLeft: "auto", fontSize: 12, padding: "6px 14px", color: "var(--err)", borderColor: "var(--err)", opacity: resetProgress?.running ? 0.5 : 1 }}
          disabled={!!resetProgress?.running}
          onClick={handleResetAndGenerate}>
          ⟳ Reset &amp; Generate All
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {(topics[activeLevel] || []).map(topic => {
          const tp = getTP(topic.id);
          const pct = tp.attempts > 0 ? Math.round((tp.correct / tp.attempts) * 100) : null;
          const pregenState = pregenning[topic.id];
          const isPregenning = !!pregenState;
          const isScript = topic.writing_system;
          return (
            <div key={topic.id} className="card" style={{
              padding: "16px 20px",
              borderColor: isScript ? "#3a2e6e" : undefined,
              background: isScript ? "#0e0c1f" : undefined,
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                {isScript
                  ? <div style={{
                      width: 40, height: 40, borderRadius: "50%", background: "#1e1840",
                      border: "1px solid #4a3a8e", display: "flex", alignItems: "center",
                      justifyContent: "center", fontSize: 18, flexShrink: 0,
                    }}>✍</div>
                  : <TopicRing tp={tp} size={40} />
                }
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
                    <div style={{ fontWeight: 500, fontSize: 15 }}>{topic.title}</div>
                    {isScript && (
                      <span style={{
                        fontSize: 10, fontWeight: 600, padding: "2px 7px", borderRadius: 20,
                        background: "#1e1840", border: "1px solid #4a3a8e", color: "#a888ee", letterSpacing: ".04em",
                      }}>SCRIPT</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--dim)" }}>{topic.desc}</div>
                </div>
                {!isScript && (
                  <div style={{ textAlign: "right", flexShrink: 0, display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-end" }}>
                    {tp.attempts > 0 ? (
                      <>
                        <span style={{ fontSize: 12, color: "var(--dim)" }}>{tp.attempts} tries · {pct}% correct</span>
                        {tp.best_streak > 0 && <span style={{ fontSize: 11, color: "var(--gold)" }}>🔥 best streak: {tp.best_streak}</span>}
                      </>
                    ) : (
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>Not started</span>
                    )}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                <button className="btn" style={{ fontSize: 12, padding: "5px 12px", borderColor: isScript ? "#4a3a8e" : undefined, color: isScript ? "#a888ee" : undefined }}
                  onClick={() => setTheoryTopic(topic)}>
                  {isScript ? "📖 Learn script" : "📖 Theory"}
                </button>
                {!isScript && (
                  <>
                    <button className="btn btn-gold" style={{ fontSize: 12, padding: "5px 14px" }}
                      onClick={() => onStart(topic, activeLevel, lang)}>
                      {tp.attempts > 0 ? "Practice →" : "Start →"}
                    </button>
                    <button className="btn" style={{ fontSize: 12, padding: "5px 12px", marginLeft: "auto" }}
                      disabled={isPregenning}
                      onClick={() => handlePregen(topic, activeLevel)}>
                      {isPregenning ? "Generating…" : "⟳ Generate more"}
                    </button>
                  </>
                )}
              </div>

              {pregenState && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--dim)", marginBottom: 5 }}>
                    <span>Building exercise pool…</span>
                    <span style={{ color: pregenState.count >= pregenState.target ? "var(--ok)" : "var(--dim)" }}>
                      {pregenState.count} / {pregenState.target}
                    </span>
                  </div>
                  <div style={{ height: 4, background: "var(--b)", borderRadius: 4, overflow: "hidden" }}>
                    <div style={{
                      width: `${Math.min(100, (pregenState.count / pregenState.target) * 100)}%`,
                      height: "100%",
                      background: pregenState.count >= pregenState.target ? "var(--ok)" : "var(--gold)",
                      borderRadius: 4,
                      transition: "width .6s ease",
                    }} />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
