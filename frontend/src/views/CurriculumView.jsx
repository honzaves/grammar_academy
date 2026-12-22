import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { LEVELS, LEVEL_INFO, LANGS, EXERCISE_BULK_TARGET } from "../constants";
import { getTopics } from "../topics";
import { count } from "../data/rules";
import {
  requestExercises, waitForFill,
  subscribeBulk, getBulkRun, startBulk, cancelBulk, closeBulk,
} from "../utils/bulkGenerate";
import BulkProgress from "../components/BulkProgress";
import XpBar from "../components/XpBar";
import TopicRing from "../components/TopicRing";
import TheoryPanel from "../components/TheoryPanel";

/**
 * `counts`: on the phone, what can be opened by topic id; null until that is known.
 * `canGenerate`: whether to show the generate buttons.
 */
export default function CurriculumView({ lang, progress, xp, cfg, onStart, onBack, phone, counts, canGenerate }) {
  const [activeLevel, setActiveLevel] = useState("A1");
  const [theoryTopic, setTheoryTopic] = useState(null);
  // pregenning[topic.id] = { count: N, target: N } while generating, absent/null otherwise
  const [pregenning, setPregenning] = useState({});
  const bulk = useSyncExternalStore(subscribeBulk, getBulkRun);
  const leftRef = useRef(false);

  const langInfo = LANGS[lang];
  const topics = getTopics(lang);
  const langXp = xp[lang] || 0;
  const getTP = (id) => progress[lang]?.[id] || { attempts: 0, correct: 0, best_streak: 0 };

  // Stops "Generate more" from polling after the view is left. A bulk run is
  // deliberately left going: it takes hours.
  useEffect(() => {
    leftRef.current = false;
    return () => { leftRef.current = true; };
  }, []);

  const handlePregen = async (topic, level) => {
    const show = (state) => setPregenning(p => ({ ...p, [topic.id]: state }));
    show({ count: 0, target: 10 });   // before any await, so a second click finds the button disabled
    try {
      const res = await requestExercises(lang, { ...topic, level }, cfg, 10);
      await waitForFill({
        lang, topicId: topic.id, cancelled: () => leftRef.current,
        onCount: (count) => show({ count, target: res.new_target }),
      });
    } catch (e) {
      console.warn("Pregen failed", e);
    } finally {
      show(null);
    }
  };

  const handleBulk = (wipe) => {
    const all = LEVELS.flatMap(lv => (topics[lv] || []).map(t => ({ ...t, level: lv })));
    const selected = wipe ? all.filter(t => !t.writing_system) : all;

    if (!confirm(wipe
      ? `Reset and regenerate ALL content for ${langInfo.name}?\n\n` +
        `• Deletes all exercises and theory for ${selected.length} topics\n` +
        `• Generates detailed theory for each topic\n` +
        `• Generates ${EXERCISE_BULK_TARGET} exercises per topic\n\n` +
        `This is a multi-hour operation. The tab must stay open.`
      : `Generate missing content for ${langInfo.name}?\n\n` +
        `• Keeps everything you have\n` +
        `• Adds a lesson where there is none\n` +
        `• Tops up each topic to ${EXERCISE_BULK_TARGET} exercises\n\n` +
        `This can take hours. The tab must stay open.`
    )) return;

    startBulk({ lang, topics: selected, cfg, wipe });
  };

  return (
    <div className="fade-in">
      {theoryTopic && (
        <TheoryPanel lang={lang} level={activeLevel} topic={theoryTopic}
          nativeLang={cfg.nativeLang} model={cfg.model} canGenerate={canGenerate}
          onClose={() => setTheoryTopic(null)} />
      )}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "24px 0 20px" }}>
        <button className="btn" onClick={onBack} style={{ fontSize: 13, padding: "6px 12px", whiteSpace: "nowrap" }}>← Back</button>
        <span style={{ fontSize: 22 }}>{langInfo.flag}</span>
        <h2 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 26, fontWeight: 600 }}>{langInfo.name}</h2>
        {/* 160px where there is room, shrinking to 130px, below that on a line of its own */}
        <div style={{ marginLeft: "auto", flex: "1 1 130px", maxWidth: 160 }}><XpBar xp={langXp} size="md" /></div>
      </div>

      {/* The app's one bulk run, whatever its language — persists until closed */}
      {bulk && !phone && (
        <BulkProgress run={bulk} langName={LANGS[bulk.lang].name}
          note={bulk.running && bulk.lang !== lang &&
            `Only one bulk run at a time. This one is for ${LANGS[bulk.lang].name}.`}
          onCancel={cancelBulk} onClose={closeBulk} />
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
        {canGenerate && (
          <>
            <button className="btn" style={{ marginLeft: "auto", fontSize: 12, padding: "6px 14px" }}
              disabled={!!bulk?.running}
              onClick={() => handleBulk(false)}>
              ＋ Generate missing
            </button>
            <button className="btn" style={{ fontSize: 12, padding: "6px 14px", color: "var(--err)", borderColor: "var(--err)" }}
              disabled={!!bulk?.running}
              onClick={() => handleBulk(true)}>
              ⟳ Reset &amp; Generate All
            </button>
          </>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {(topics[activeLevel] || []).map(topic => {
          const tp = getTP(topic.id);
          const pct = tp.attempts > 0 ? Math.round((tp.correct / tp.attempts) * 100) : null;
          const pregenState = pregenning[topic.id];
          const isPregenning = !!pregenState;
          const isScript = topic.writing_system;
          const { exercises, lesson } = counts?.[topic.id] ?? { exercises: 0, lesson: false };
          const nothingHere = !lesson && (isScript || !exercises);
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
                  disabled={phone && !lesson}
                  onClick={() => setTheoryTopic(topic)}>
                  {isScript ? "📖 Learn script" : "📖 Theory"}
                </button>
                {!isScript && (
                  <button className="btn btn-gold" style={{ fontSize: 12, padding: "5px 14px" }}
                    disabled={phone && !exercises}
                    onClick={() => onStart(topic, activeLevel, lang)}>
                    {tp.attempts > 0 ? "Practice →" : "Start →"}
                  </button>
                )}
                {!isScript && canGenerate && (
                  <button className="btn" style={{ fontSize: 12, padding: "5px 12px", marginLeft: "auto" }}
                    disabled={isPregenning}
                    onClick={() => handlePregen(topic, activeLevel)}>
                    {isPregenning ? "Generating…" : "⟳ Generate more"}
                  </button>
                )}
                {phone && counts && (nothingHere || !isScript) && (
                  <span style={{ marginLeft: "auto", alignSelf: "center", fontSize: 12, color: "var(--dim)" }}>
                    {nothingHere ? "Not on this phone yet" : count(exercises, "exercise")}
                  </span>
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
