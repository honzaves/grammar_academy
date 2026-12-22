import { useState, useEffect } from "react";
import { LANGS, LESSON_MISSING, STORAGE_UNREADABLE } from "../constants";
import { getData } from "../data/index";
import Spinner from "./Spinner";

export default function TheoryPanel({ lang, level, topic, nativeLang, model, onClose, canGenerate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { phone, theory } = getData();

  const errorText = (e) => {
    if (!phone) return e.message ? `Could not load theory: ${e.message}` : "Could not load theory.";
    if (e.message === LESSON_MISSING) return LESSON_MISSING;
    console.warn("The lesson could not be read", e);
    return STORAGE_UNREADABLE;
  };

  /** Returns a function that makes a late answer count for nothing. */
  const load = (force) => {
    const prev = data;
    let current = true;
    const show = (apply) => (value) => { if (current) { apply(value); setLoading(false); } };
    setLoading(true); setError(null); setData(null);
    theory({ lang, level, topic, nativeLang, model, force })
      .then(show(setData), show(e => { setError(errorText(e)); if (force) setData(prev); }));
    return () => { current = false; };
  };

  useEffect(() => load(false), [topic.id]);

  return (
    <div style={{
      position: "fixed", inset: 0, background: "rgba(7,13,26,.92)", zIndex: 100,
      display: "flex", alignItems: "flex-start", justifyContent: "center",
      overflowY: "auto", padding: "24px 16px",
    }}>
      <div style={{
        background: "var(--card)", border: "1px solid var(--b)", borderRadius: 16,
        maxWidth: 680, width: "100%", padding: "28px", marginBottom: 24,
      }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 20 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 11, color: "var(--dim)", fontWeight: 600, letterSpacing: ".06em", marginBottom: 4 }}>
              📖 GRAMMAR THEORY · {LANGS[lang]?.flag} {LANGS[lang]?.name} · {level}
            </div>
            <h2 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 24, fontWeight: 600, color: "var(--gold)" }}>
              {topic.title}
            </h2>
            <p style={{ fontSize: 13, color: "var(--dim)", marginTop: 4 }}>{topic.desc}</p>
          </div>
          {data && !loading && canGenerate && (
            <button className="btn btn-ghost" onClick={() => load(true)}
                    style={{ fontSize: 13, padding: "6px 12px", whiteSpace: "nowrap" }}>
              ↻ Regenerate
            </button>
          )}
          <button className="btn btn-ghost" onClick={onClose} style={{ fontSize: 18, padding: "4px 10px" }}>✕</button>
        </div>

        {loading && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, padding: "40px 0" }}>
            <Spinner size={28} />
            <span style={{ color: "var(--dim)", fontSize: 14 }}>{phone ? "Loading lesson…" : "Generating lesson…"}</span>
            {!phone && <span style={{ color: "var(--muted)", fontSize: 12 }}>This can take a minute for large models</span>}
          </div>
        )}

        {error && !loading && (
          <div style={{ color: "var(--err)", padding: "16px", background: "#2b0d10", borderRadius: 8, fontSize: 14 }}>
            {error}
          </div>
        )}

        {data && !loading && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ padding: "14px 18px", background: "var(--surf)", borderRadius: 10, borderLeft: "3px solid var(--gold)" }}>
              <p style={{ fontSize: 15, lineHeight: 1.7, color: "var(--t)", fontStyle: "italic" }}>{data.summary}</p>
            </div>

            {data.sections?.map((s, i) => (
              <div key={i}>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--gold)", marginBottom: 8, letterSpacing: ".02em" }}>{s.title}</h3>
                <p style={{ fontSize: 14, lineHeight: 1.8, color: "var(--dim)" }}>{s.body}</p>
                {s.bullets?.length > 0 && (
                  <ul style={{ margin: "8px 0 0", paddingLeft: 20, display: "flex", flexDirection: "column", gap: 5 }}>
                    {s.bullets.map((b, j) => (
                      <li key={j} style={{ fontSize: 14, lineHeight: 1.7, color: "var(--dim)" }}>{b}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {data.examples?.length > 0 && (
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--gold)", marginBottom: 10, letterSpacing: ".02em" }}>Examples</h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.examples.map((ex, i) => (
                    <div key={i} style={{ padding: "10px 14px", background: "var(--surf)", borderRadius: 8, border: "1px solid var(--b)" }}>
                      <div style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 17, fontStyle: "italic", marginBottom: 3, color: "var(--t)" }}>{ex.target}</div>
                      <div style={{ fontSize: 13, color: "var(--dim)" }}>{ex.translation}</div>
                      {ex.note && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, fontStyle: "italic" }}>{ex.note}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.mistakes?.length > 0 && (
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--err)", marginBottom: 10, letterSpacing: ".02em" }}>Common Mistakes</h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {data.mistakes.map((m, i) => (
                    <div key={i} style={{ padding: "10px 14px", background: "#2b0d10", borderRadius: 8, border: "1px solid #5e1a2044" }}>
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
                        <span style={{ fontSize: 13, color: "var(--err)" }}>✗ {m.wrong}</span>
                        <span style={{ fontSize: 13, color: "var(--ok)" }}>✓ {m.right}</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--dim)" }}>{m.why}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button className="btn btn-gold" onClick={onClose} style={{ alignSelf: "flex-start", marginTop: 4 }}>
              Start Practising →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
