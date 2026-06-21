const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,600;1,400&family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600&display=swap');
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
input,textarea{font-family:'DM Sans',sans-serif;font-size:15px;background:var(--surf);border:1px solid var(--b);color:var(--t);border-radius:8px;padding:10px 14px;width:100%;transition:border .15s;outline:none}
input:focus,textarea:focus{border-color:var(--gold)}
textarea{resize:vertical;min-height:80px}
select{font-family:'DM Sans',sans-serif;font-size:14px;background:var(--card);border:1px solid var(--b);color:var(--t);border-radius:8px;padding:8px 12px;outline:none;cursor:pointer}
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

export default CSS;
