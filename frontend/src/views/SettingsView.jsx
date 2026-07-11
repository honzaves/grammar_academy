import { useState } from "react";
import { NATIVE_LANGS, ALL_TYPES, LANGS, MLX_MODELS } from "../constants";

export default function SettingsView({ cfg, onSave, onCancel, cacheStats }) {
  const [draft, setDraft] = useState({ ...cfg });

  const toggleType = id => {
    const cur = draft.types || [];
    setDraft(d => ({ ...d, types: cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id] }));
  };

  return (
    <div className="fade-in" style={{ maxWidth: 560, margin: "0 auto", padding: "24px 0" }}>
      <h2 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 26, fontWeight: 600, marginBottom: 24 }}>Settings</h2>

      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div>
          <label style={{ fontSize: 13, color: "var(--dim)", display: "block", marginBottom: 6 }}>Model</label>
          <select value={draft.model} onChange={e => setDraft(d => ({ ...d, model: e.target.value }))}>
            {MLX_MODELS.map(m => (<option key={m} value={m}>{m}</option>))}
          </select>
          <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>Model for the mlx-lm backend (switching reloads the model).</p>
        </div>

        <div>
          <label style={{ fontSize: 13, color: "var(--dim)", display: "block", marginBottom: 8 }}>Explanation Language</label>
          <select value={draft.nativeLang} onChange={e => setDraft(d => ({ ...d, nativeLang: e.target.value }))}>
            {Object.entries(NATIVE_LANGS).map(([k, v]) => (<option key={k} value={k}>{v}</option>))}
          </select>
        </div>

        <div>
          <label style={{ fontSize: 13, color: "var(--dim)", display: "block", marginBottom: 8 }}>Exercise Types</label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {ALL_TYPES.map(t => (
              <button key={t.id} className={`chip${(draft.types || []).includes(t.id) ? " active" : ""}`}
                onClick={() => toggleType(t.id)}>
                <span style={{ fontSize: 13 }}>{t.icon}</span>{t.label}
              </button>
            ))}
          </div>
          {(!draft.types || draft.types.length === 0) && (
            <p style={{ fontSize: 12, color: "var(--err)", marginTop: 6 }}>Select at least one type</p>
          )}
        </div>

        <div>
          <label style={{ fontSize: 13, color: "var(--dim)", display: "block", marginBottom: 8 }}>
            Questions per Session: <strong style={{ color: "var(--gold)" }}>{draft.perSession}</strong>
          </label>
          <input type="range" min={3} max={30} step={1} value={draft.perSession}
            onChange={e => setDraft(d => ({ ...d, perSession: +e.target.value }))}
            style={{ background: "transparent", border: "none", padding: 0, width: "100%", cursor: "pointer" }} />
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
            <span>3 (quick)</span><span>15</span><span>30 (deep)</span>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, paddingTop: 8 }}>
          <button className="btn btn-gold" onClick={() => draft.types?.length > 0 && onSave(draft)}
            style={{ opacity: draft.types?.length > 0 ? 1 : .45 }}>Save Settings</button>
          <button className="btn" onClick={onCancel}>Cancel</button>
        </div>
      </div>

      {cacheStats.length > 0 && (
        <div style={{ marginTop: 32 }}>
          <h3 style={{ fontFamily: "'Cormorant Garamond',serif", fontSize: 18, fontWeight: 600, marginBottom: 12, color: "var(--dim)" }}>
            Exercise Cache
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {cacheStats.map(s => (
              <div key={`${s.lang}-${s.topic_id}`} style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "8px 12px", background: "var(--card)", borderRadius: 8, fontSize: 12,
              }}>
                <span style={{ color: "var(--dim)", minWidth: 20 }}>{LANGS[s.lang]?.flag || s.lang}</span>
                <span style={{ flex: 1, color: "var(--dim)", fontSize: 11 }}>{s.topic_id}</span>
                <span style={{ color: "var(--ok)", minWidth: 60, textAlign: "right" }}>{s.cached} cached</span>
                <span style={{ color: "var(--muted)", minWidth: 60, textAlign: "right" }}>{s.total_serves || 0} served</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
