import { useState, useEffect, useMemo, useRef } from "react";
import api from "./api.js";
import { DEFAULT_MODEL, LEVELS, LEVEL_INFO, LANGS, ALL_TYPES, SELF_GRADE_TYPES, XP_BASE, XP_STREAK_BONUS, STORAGE_UNREADABLE } from "./constants.js";
import TOPICS, { getTopics } from "./topics.js";
import { getData } from "./data/index.js";
import { describeCopy } from "./data/rules.js";
import { fuzzyGrade } from "./utils/fuzzyGrade.js";
import Spinner from "./components/Spinner.jsx";
import XpBar from "./components/XpBar.jsx";
import TopicRing from "./components/TopicRing.jsx";
import SourceBadge from "./components/SourceBadge.jsx";
import TheoryPanel from "./components/TheoryPanel.jsx";
import HomeView from "./views/HomeView.jsx";
import CurriculumView from "./views/CurriculumView.jsx";
import SessionView from "./views/SessionView.jsx";
import ResultsView from "./views/ResultsView.jsx";
import SettingsView from "./views/SettingsView.jsx";




// ── CSS ───────────────────────────────────────────────────────────────────────

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#070d1a;--surf:#0c1628;--card:#111f38;--card2:#162844;
  --b:#1e3352;--gold:#e8c97a;--gold2:#b8943a;
  --t:#e2d5c0;--dim:#7a8fa8;--muted:#3a4f65;
  --ok:#4fc97a;--err:#e8535a;--r:12px
}
body{background:var(--bg);color:var(--t);font-family:'DM Sans',sans-serif}
::selection{background:var(--gold);color:var(--bg)}
::-webkit-scrollbar{width:4px}
::-webkit-scrollbar-track{background:var(--surf)}
::-webkit-scrollbar-thumb{background:var(--b);border-radius:2px}
input,textarea{font-family:'DM Sans',sans-serif;font-size:16px;background:var(--surf);border:1px solid var(--b);color:var(--t);border-radius:8px;padding:10px 14px;width:100%;transition:border .15s;outline:none}
input:focus,textarea:focus{border-color:var(--gold)}
textarea{resize:vertical;min-height:80px}
select{font-family:'DM Sans',sans-serif;font-size:16px;background:var(--card);border:1px solid var(--b);color:var(--t);border-radius:8px;padding:8px 12px;outline:none;cursor:pointer}
select:focus{border-color:var(--gold)}
.btn{font-family:'DM Sans',sans-serif;font-size:14px;font-weight:500;border-radius:8px;padding:9px 18px;cursor:pointer;transition:all .15s;border:1px solid var(--b);background:var(--card2);color:var(--t);display:inline-flex;align-items:center;gap:6px}
.btn:hover{background:var(--b);border-color:var(--dim)}
.btn:disabled{opacity:.4;cursor:default}
.btn-gold{background:var(--gold);color:var(--bg);border-color:var(--gold)}
.btn-gold:hover{background:var(--gold2);border-color:var(--gold2)}
.btn-ok{background:#143d22;color:var(--ok);border-color:#1e5e33}
.btn-ok:hover{background:#1e5e33}
.btn-err{background:#3d1014;color:var(--err);border-color:#5e1a20}
.btn-err:hover{background:#5e1a20}
.btn-ghost{background:transparent;border-color:transparent;color:var(--dim)}
.btn-ghost:hover{background:var(--card);color:var(--t);border-color:var(--b)}
.chip{display:inline-flex;align-items:center;gap:6px;font-size:13px;padding:5px 12px;border-radius:20px;background:var(--card2);border:1px solid var(--b);cursor:pointer;transition:all .15s}
.chip.active{background:#1a2e14;border-color:#3a6e28;color:var(--ok)}
.card{background:var(--card);border:1px solid var(--b);border-radius:var(--r);padding:20px}
.fade-in{animation:fadeIn .25s ease}
@keyframes fadeIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
.spin{animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
`;


export default function App() {
  const data = useMemo(getData, []);
  const [view, setView] = useState("home");
  const [lang, setLang] = useState(null);
  const [topic, setTopic] = useState(null);
  const [level, setLevel] = useState(null);

  const [exercise, setExercise] = useState(null);
  const [answer, setAnswer] = useState("");
  const [answerState, setAnswerState] = useState(null); // null|correct|close|wrong|pending_self_grade
  const [retryCount, setRetryCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [session, setSession] = useState({correct:0,total:0,streak:0,maxStreak:0,xp:0});
  const [questionNum, setQuestionNum] = useState(0);
  const [seenIds, setSeenIds] = useState([]);   // exercise IDs seen this session
  const asked = useRef(0);                      // number of the latest question request; leaving a session counts too
  const sessionNo = useRef(0);                  // number of the latest session
  const [saveFailedAt, setSaveFailedAt] = useState(null);   // `asked` when a result of this session could not be saved
  const saving = useRef(Promise.resolve());     // settles once every result so far is saved or has failed

  const [showTheory, setShowTheory] = useState(false);

  const [progress, setProgress] = useState({});
  const [xp, setXp] = useState({});
  const [cfg, setCfg] = useState({
    model:DEFAULT_MODEL, nativeLang:"en",
    types:["multiple_choice","fill_blank","correction","translation"], perSession:10,
  });
  const [cacheStats, setCacheStats] = useState([]);
  const [dataOk, setDataOk] = useState(true);   // Mac: backend reachable; phone: storage readable
  const [canGenerate, setCanGenerate] = useState(false);    // never on the phone
  const settingsFixed = useRef(false);          // load() no longer changes them until the app is reopened

  // Phone only
  const [status, setStatus] = useState(null);   // of its copy; a new object after every load()
  const [counts, setCounts] = useState(null);   // {lang, nativeLang, topics}: what can be opened
  const [syncing, setSyncing] = useState(false); // a "Sync now" is under way

  const answerRef = useRef(null);

  useEffect(()=>{
    let started = 0, shown = 0;
    const load = async () => {
      const turn = ++started;
      let stored, saved;
      do {
        saved = saving.current;
        if (!data.phone) await saved;
        stored = await data.load();
      } while (!data.phone && saved !== saving.current);    // it may lack a result given meanwhile
      if (turn < shown) return;       // a newer answer is on screen, or the app is closed
      shown = turn;
      setDataOk(stored.ok);
      if (data.phone && !stored.ok) return;     // nothing was read: keep what is on screen
      setStatus(stored.status);
      if (stored.ok) setCanGenerate(!!stored.canGenerate);
      // null: that request failed
      if (stored.progress) setProgress(stored.progress);
      if (stored.xp) setXp(stored.xp);
      if (stored.settings && !settingsFixed.current) {
        setCfg(v=>({...v,...stored.settings}));
        // The Mac's are read once: another tab must not change a session under way in this one.
        settingsFixed.current = !data.phone;
      }
    };
    load();
    const unsubscribe = data.subscribe(load);
    const stop = data.start();
    return () => { shown = Infinity; unsubscribe(); stop(); };
  },[data]);

  // `status` is new whenever the stored data may have changed.
  useEffect(()=>{
    if (!data.phone || !lang) return;
    const {nativeLang} = cfg;
    let current = true;
    data.counts({lang,nativeLang})
      .then(topics=>{if(current)setCounts({lang,nativeLang,topics});})
      .catch(e=>console.warn("The topics' contents could not be counted", e));
    return () => { current = false; };
  },[data,lang,cfg.nativeLang,status]);

  // Leaving a session, whichever way, drops a question still on its way.
  useEffect(()=>{
    if (view==="session") return () => { asked.current++; };
  },[view]);

  // The end of a session. Its last result may still be on its way into the storage.
  useEffect(()=>{
    if (data.phone && view==="results") saving.current.then(()=>data.sync());
  },[data,view]);

  const syncNow = async () => { setSyncing(true); await data.sync(); setSyncing(false); };

  const loadCacheStats = () => api.get("/api/cache/stats").then(setCacheStats).catch(()=>{});

  // ── Get the next exercise ──────────────────────────────────────────────────

  const genExercise = async (topicData, langCode, levelCode, currentSeenIds=[]) => {
    const turn = ++asked.current;
    const isLate = () => turn !== asked.current;    // another was asked for since, or the session was left
    setLoading(true); setError(null); setAnswerState(null); setAnswer(""); setExercise(null); setRetryCount(0);
    try {
      const next = await data.nextExercise({
        lang: langCode, level: levelCode, topic: topicData, cfg, seenIds: currentSeenIds,
      });
      if (isLate()) return;
      if (next === null) { setView("results"); return; }    // none left
      setExercise(next);
      // Not a failure since this question was asked for: the user has hardly seen that one.
      setSaveFailedAt(at => at < turn ? null : at);
      // Track this exercise ID so we don't repeat it this session
      if (next.exercise_id) setSeenIds(ids => [...new Set([...ids, next.exercise_id])]);
      setTimeout(()=>answerRef.current?.focus(), 100);
    } catch(e) {
      console.warn("The next exercise could not be read", e);
      if (!isLate()) setError(data.phone ? STORAGE_UNREADABLE : e.message || "Could not reach backend. Is it running?");
    } finally {
      if (!isLate()) setLoading(false);
    }
  };

  const newSession = (topicData, levelCode, langCode) => {
    sessionNo.current++;
    setSaveFailedAt(null);
    setSession({correct:0,total:0,streak:0,maxStreak:0,xp:0});
    setQuestionNum(0); setSeenIds([]); setView("session");
    genExercise(topicData, langCode, levelCode, []);
  };

  const startSession = (topicData, levelCode, langCode) => {
    setTopic(topicData); setLevel(levelCode); setLang(langCode);
    newSession(topicData, levelCode, langCode);
  };

  const recordResult = (correct, newStreak) => {
    const bonus = correct ? Math.max(0,(newStreak-1))*XP_STREAK_BONUS : 0;
    const xpEarned = correct ? XP_BASE+bonus : 0;
    const ns = {
      correct: session.correct+(correct?1:0), total: session.total+1,
      streak: newStreak, maxStreak: Math.max(session.maxStreak,newStreak), xp: session.xp+xpEarned,
    };
    setSession(ns);
    const recordedIn = sessionNo.current;
    const saved = data.record({
      lang, topicId: topic.id, exerciseId: exercise.exercise_id, correct, streak: newStreak, xp: xpEarned,
    }).catch(e=>{
      console.warn("A result could not be saved", e);
      if(recordedIn===sessionNo.current) setSaveFailedAt(asked.current);
    });
    saving.current = Promise.all([saving.current, saved]);
    if(!data.phone){    // the phone's next load() includes the result
      setProgress(p=>{
        const old=p[lang]?.[topic.id]||{attempts:0,correct:0,best_streak:0};
        return{...p,[lang]:{...(p[lang]||{}),[topic.id]:{
          attempts:old.attempts+1, correct:old.correct+(correct?1:0),
          best_streak:Math.max(old.best_streak,newStreak),
          last_played:new Date().toISOString(),
        }}};
      });
      setXp(x=>({...x,[lang]:(x[lang]||0)+xpEarned}));
    }
    setQuestionNum(n=>n+1);
    return ns;
  };

  const handleSubmit = () => {
    if(!exercise||!answer.trim()||answerState!==null) return;
    if(SELF_GRADE_TYPES.includes(exercise.type)){
      setAnswerState("pending_self_grade");
    } else {
      const {grade} = fuzzyGrade(answer, exercise.correct_answer, exercise.type);
      if(grade==="correct"){
        recordResult(true, session.streak+1);
        setAnswerState("correct");
      } else if(grade==="close"&&retryCount===0){
        setAnswerState("close");
      } else {
        recordResult(false, 0);
        setAnswerState("wrong");
      }
    }
  };

  // "Almost" — re-enable input for one more try (same question, no score impact yet)
  const handleRetryClose = () => { setRetryCount(1); setAnswerState(null); setAnswer(""); setTimeout(()=>answerRef.current?.focus(),50); };

  // "Try this again" after a wrong answer — requeue the SAME question but clears state
  const handleRetryWrong = () => { setAnswerState(null); setAnswer(""); setRetryCount(0); setTimeout(()=>answerRef.current?.focus(),50); };

  const handleSelfGrade = (wasCorrect) => { recordResult(wasCorrect, wasCorrect?session.streak+1:0); setAnswerState(wasCorrect?"correct":"wrong"); };
  const handleNext = () => { if(questionNum>=cfg.perSession) setView("results"); else genExercise(topic,lang,level,seenIds); };
  const handleRetry = () => newSession(topic,level,lang);

  const saveSettings = async nc => {
    settingsFixed.current = true;       // storing them may fail, or not be finished at the next load()
    setCfg(nc);
    await data.saveSettings(nc).catch(e=>console.warn("The settings could not be saved", e));
    setView(lang?"curriculum":"home");
  };

  const copyStatus = !data.phone ? null : !dataOk ? STORAGE_UNREADABLE : status && describeCopy(status);
  const isCounted = counts?.lang===lang && counts?.nativeLang===cfg.nativeLang;

  return (
    <>
      <style>{CSS}</style>
      <div style={{fontFamily:"'DM Sans',sans-serif",background:"var(--bg)",color:"var(--t)",
        minHeight:"100vh",maxWidth:820,margin:"0 auto",padding:"0 16px 80px"}}>

        {/* Theory overlay during session */}
        {showTheory && topic && (
          <TheoryPanel lang={lang} level={level} topic={topic}
            nativeLang={cfg.nativeLang} model={cfg.model} canGenerate={canGenerate}
            onClose={()=>setShowTheory(false)}/>
        )}

        {/* Top bar */}
        <div style={{display:"flex",alignItems:"center",padding:"14px 0 10px",borderBottom:"1px solid var(--b)"}}>
          <button onClick={()=>setView("home")} style={{
            fontFamily:"'Cormorant Garamond',serif",fontSize:18,fontWeight:600,
            color:"var(--gold)",background:"none",border:"none",cursor:"pointer",padding:0}}>
            Grammar Academy
          </button>
          <div style={{marginLeft:"auto",display:"flex",gap:8}}>
            {lang&&view!=="home"&&view!=="settings"&&(
              <button className="btn" onClick={()=>setView("curriculum")} style={{fontSize:12,padding:"5px 12px"}}>
                {LANGS[lang]?.flag} Curriculum
              </button>
            )}
            <button className="btn" onClick={()=>{setView("settings");if(!data.phone)loadCacheStats();}} style={{fontSize:12,padding:"5px 12px"}}>
              ⚙ Settings
            </button>
          </div>
        </div>

        {view==="home"&&<HomeView onSelect={lc=>{setLang(lc);setView("curriculum");}} progress={progress} xp={xp} backendOk={data.phone||dataOk} copyStatus={copyStatus}/>}
        {view==="curriculum"&&lang&&<CurriculumView lang={lang} progress={progress} xp={xp} cfg={cfg} onStart={startSession} onBack={()=>setView("home")} phone={data.phone} counts={isCounted?counts.topics:null} canGenerate={canGenerate}/>}
        {view==="session"&&topic&&(
          <SessionView lang={lang} topic={topic} level={level}
            exercise={exercise} answer={answer} setAnswer={setAnswer}
            answerState={answerState} loading={loading} error={error}
            session={session} questionNum={questionNum} perSession={cfg.perSession}
            onSubmit={handleSubmit} onSelfGrade={handleSelfGrade}
            onRetryClose={handleRetryClose} onRetryWrong={handleRetryWrong}
            onNext={handleNext} onRegenerate={()=>genExercise(topic,lang,level,seenIds)}
            onQuit={()=>setView("results")}
            onTheory={()=>setShowTheory(true)}
            answerRef={answerRef} saveFailed={saveFailedAt!==null} phone={data.phone}/>
        )}
        {view==="results"&&(
          <ResultsView session={session} topic={topic} level={level} lang={lang}
            onRetry={handleRetry} onCurriculum={()=>setView("curriculum")} onHome={()=>setView("home")}
            saveFailed={saveFailedAt!==null}/>
        )}
        {view==="settings"&&(
          <SettingsView cfg={cfg} onSave={saveSettings} onCancel={()=>setView(lang?"curriculum":"home")} cacheStats={cacheStats}
            phone={data.phone} copyStatus={copyStatus} syncing={syncing} onSync={syncNow}/>
        )}
      </div>
    </>
  );
}
