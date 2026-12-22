import { LANGS } from "../constants";
import { getTopics } from "../topics";
import XpBar from "../components/XpBar";

export default function HomeView({ onSelect, progress, xp, backendOk, copyStatus }) {
  return (
    <div className="fade-in">
      {!backendOk && (
        <div style={{
          margin: "16px 0", padding: "12px 16px", background: "#3d1014",
          border: "1px solid var(--err)", borderRadius: 8, fontSize: 13, color: "var(--err)",
        }}>
          ⚠ Cannot reach the backend. Start it with <code>./run.sh</code>
        </div>
      )}
      <div style={{ textAlign: "center", padding: "48px 0 40px" }}>
        <h1 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 42, fontWeight: 600, color: "var(--gold)", lineHeight: 1.1 }}>
          Grammar Academy
        </h1>
        <p style={{ color: "var(--dim)", marginTop: 8, fontSize: 15 }}>
          AI-powered grammar practice. Choose a language to begin.
        </p>
        {copyStatus && <p style={{ color: "var(--dim)", marginTop: 14, fontSize: 13 }}>{copyStatus}</p>}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: 12 }}>
        {Object.entries(LANGS).map(([code, lang]) => {
          const lp = progress[code] || {}, topics = Object.values(getTopics(code)).flat();
          const attempted = Object.values(lp).filter(t => t.attempts > 0).length;
          const xpVal = xp[code] || 0;
          return (
            <div key={code} className="card" style={{ cursor: "pointer", transition: "all .15s" }}
              onClick={() => onSelect(code)}
              onMouseEnter={e => { e.currentTarget.style.borderColor = "var(--gold)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--b)"; e.currentTarget.style.transform = ""; }}>
              <div style={{ fontSize: 28, marginBottom: 10 }}>{lang.flag}</div>
              <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 2 }}>{lang.name}</div>
              <div style={{ fontSize: 12, color: "var(--dim)", marginBottom: 12 }}>{attempted}/{topics.length} topics started</div>
              {xpVal > 0 ? <XpBar xp={xpVal} /> : <div style={{ fontSize: 11, color: "var(--muted)" }}>Not started</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
