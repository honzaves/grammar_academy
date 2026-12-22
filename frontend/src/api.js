import { API_TIMEOUT } from "./constants.js";

const api = {
  get:  (p)               => fetch(p).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json(); }),
  post: (p, b, ms=API_TIMEOUT) => fetch(p, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify(b),
                          signal: AbortSignal.timeout(ms),
                        }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json(); }),
  del:  (p)           => fetch(p, { method: "DELETE" }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.json(); }),
};

export default api;
