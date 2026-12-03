/* מסע · the community: trips travelers shared for everyone to see (only the route: no names, dates, appointments,
   hotel, notes or what they wrote to the agent). Loaded when the screen is first opened (LAZY in app.js); sw.js keeps it
   for offline. Reads and writes the "pub" collection through Masa.cloud.fs(); firestore.rules decides who may do what.
   Everything read back was written by someone else: it is checked here (types, sizes, known tags) and a trip is opened
   through the app's own shared-link import (#t=…, cleaned by cleanShared). */
(function () {
"use strict";
let U = null;
const TAGS = { kids: "עם ילדים", baby: "עם תינוקות", teens: "עם נוער", senior: "גיל הזהב", kosher: "כשר", veg: "צמחוני", vegan: "טבעוני",
  calm: "קצב רגוע", busy: "קצב אינטנסיבי", car: "ברכב", transit: "בתחבורה ציבורית", budget: "חסכוני", lux: "מפנק" };
const P = { list: null, err: null, city: "", sort: "new", uid: null, busy: "" };
const LIKED = "masa-pub-liked";
const liked = () => { try { return new Set(JSON.parse(localStorage.getItem(LIKED) || "[]")); } catch { return new Set(); } };
const setLiked = (id, on) => { const s = liked(); on ? s.add(id) : s.delete(id); try { localStorage.setItem(LIKED, JSON.stringify([...s].slice(-500))); } catch {} };

/* ---------- what goes out: only the route ---------- */
const KEYS = ["name", "local", "cat", "kind", "meal", "lat", "lng", "time", "duration", "_min", "osm", "wikidata", "cuisine", "priceClass", "fee", "mich", "wheel", "website", "hours", "must", "signals", "cost", "_he", "_en", "whyLang"];
function tagsOf(t) {
  const o = t.opts || {}, a = o.ages || [], out = ["baby", "kids", "teens", "senior"].filter(k => a.includes(k));
  out.push(...({ "כשר": ["kosher"], "צמחוני": ["veg"], "טבעוני": ["vegan"] }[o.diet] || []));
  if (o.pace === "רגוע") out.push("calm"); else if (o.pace === "אינטנסיבי") out.push("busy");
  if (o.move === "car") out.push("car"); else if (o.move === "transit") out.push("transit");
  if (o.budget === "חסכוני") out.push("budget"); else if (o.budget === "מפנק") out.push("lux");
  return out.slice(0, 8);
}
// a stop goes out only when it is a place of the city's lists (not the hotel, a meeting, a tour, a fixed hour or a place of their own)
function pack(t) {
  const known = new Set((t.places || []).flatMap(p => [p.name, p.id].filter(Boolean)));
  const ok = s => s && s.meal !== "hotel" && !s.isHotel && s.kind !== "appt" && s.at == null && !s.tour && !s.mine && U.hasXY(s)
    && (known.size ? known.has(s.name) || known.has(s.osm) : !!(s.osm || s.wikidata));
  const days = t.days.map((d, i) => ({ label: `יום ${i + 1}`, theme: String(d.theme || "").slice(0, 80),
    stops: d.stops.filter(ok).slice(0, 16).map(s => { const o = {}; for (const k of KEYS) if (s[k] != null && s[k] !== "") o[k] = s[k]; return o; }) })).filter(d => d.stops.length);
  const o = t.opts || {};
  return { id: `t${Date.now()}`, city: t.city, slug: t.slug || null, cityLocal: t.cityLocal || "", cityEn: t.cityEn || "", country: t.country || "", cc: t.cc || "", tz: t.tz || null,
    lat: t.lat, lng: t.lng, opts: { days: days.length, budget: o.budget, pace: o.pace, diet: o.diet, move: o.move, interests: o.interests || [] }, days };
}
const b64 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = s => { const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
async function zip(str) {
  const bytes = new TextEncoder().encode(str);
  if (typeof CompressionStream === "undefined") return "u" + b64(bytes);
  return "z" + b64(new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()));
}
async function unzip(s) {
  const u = unb64(s.slice(1));
  if (s[0] === "u") return new TextDecoder().decode(u);
  return await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
}
const docId = (uid, t) => `${uid}_${String(t.id || "").replace(/[^A-Za-z0-9]/g, "").slice(-20) || "t" + Date.now()}`;

/* ---------- what comes in: written by others, so checked ---------- */
function clean(id, x) {
  if (!x || typeof x.data !== "string" || x.data.length > 60000 || !/^[uz][\w-]{10,}$/.test(x.data)) return null;
  const at = x.at && typeof x.at.toMillis === "function" ? x.at.toMillis() : 0;
  return { id: String(id).slice(0, 160), owner: String(x.owner || "").slice(0, 128), city: String(x.city || "").slice(0, 60), slug: /^[a-z-]{2,40}$/.test(x.slug || "") ? x.slug : "",
    days: Math.max(1, Math.min(7, Math.round(+x.days) || 1)), tags: Array.isArray(x.tags) ? [...new Set(x.tags.filter(k => typeof k === "string" && TAGS[k]))].slice(0, 8) : [],
    data: x.data, likes: Math.max(0, Math.min(1e6, Math.round(+x.likes) || 0)), reports: Math.max(0, Math.round(+x.reports) || 0), at };
}
// a short look at the route, from the shared trip itself (the place names, as the app will show them)
async function peek(c) {
  const j = JSON.parse(await unzip(c.data));
  if (!j || !Array.isArray(j.days)) throw new Error("bad");
  const all = j.days.slice(0, 7).flatMap(d => Array.isArray(d?.stops) ? d.stops.slice(0, 16) : []);
  c.n = all.length;
  c.names = all.filter(s => s && !s.meal && typeof s.name === "string").map(s => String(s._he || s.name).slice(0, 40)).slice(0, 5);
  if (!c.n) throw new Error("empty");
}
const cityHe = c => { try { const k = c.slug && Masa.cities?.findCity?.(c.slug); return k?.he || c.city; } catch { return c.city; } };
const daysHe = n => n === 1 ? "יום אחד" : n === 2 ? "יומיים" : `${n} ימים`;

async function load() {
  P.err = null; P.list = null; redraw();
  try {
    const { F, db, uid } = await U.cloud.fs();
    P.uid = uid;
    const snap = await F.getDocs(F.query(F.collection(db, "pub"), F.orderBy("at", "desc"), F.limit(80)));
    const out = [], owner = U.cloud.isOwner();
    for (const d of snap.docs) {
      const c = clean(d.id, d.data());
      if (!c || (c.reports >= 3 && !owner)) continue;
      try { await peek(c); } catch { continue; }
      out.push(c);
    }
    P.list = out;
  } catch (e) { P.err = e?.message === "off" ? "off" : navigator.onLine === false ? "net" : "err"; }
  redraw();
}
const redraw = () => { if (U.S.screen === "community") U.rerenderKeepScroll(); };

/* ---------- sharing a trip of mine ---------- */
async function share(t) {
  if (P.busy) return;
  const data = pack(t);
  if (!data.days.length) { U.toast("אין במסלול מקומות לשתף"); return; }
  P.busy = t.id; redraw();
  try {
    const { F, db, uid } = await U.cloud.fs();
    if (!uid) throw new Error("signin");
    const z = await zip(JSON.stringify(data));
    if (z.length > 60000) throw new Error("big");
    await F.setDoc(F.doc(db, "pub", docId(uid, t)), { owner: uid, city: String(t.city || "").slice(0, 60), ...(t.slug ? { slug: t.slug } : {}), days: data.days.length, tags: tagsOf(t), data: z, likes: 0, reports: 0, at: F.serverTimestamp() });
    U.track("pub_share", t.slug || t.cityEn);
    U.toast(`הטיול ל${t.city} בקהילה. תודה ששיתפתם!`);
    P.busy = ""; await load();
  } catch (e) {
    P.busy = ""; redraw();
    U.toast(e?.message === "big" ? "הטיול גדול מדי לשיתוף" : e?.message === "signin" ? "כדי לשתף מתחברים עם Google" : "לא הצלחנו לשתף. נסו שוב.");
  }
}
async function unshare(id) {
  try {
    const { F, db } = await U.cloud.fs();
    await F.deleteDoc(F.doc(db, "pub", id));
    U.toast("הטיול ירד מהקהילה");
    P.list = (P.list || []).filter(c => c.id !== id); redraw();
  } catch { U.toast("לא הצלחנו להוריד. נסו שוב."); }
}
async function like(c) {
  if (!P.uid) { U.toast("כדי לסמן \"עזר לי\" מתחברים עם Google (למטה)"); return; }
  const on = !liked().has(c.id);
  c.likes = Math.max(0, c.likes + (on ? 1 : -1)); setLiked(c.id, on); redraw(`[data-like="${c.id}"]`);
  try {
    const { F, db, uid } = await U.cloud.fs(), b = F.writeBatch(db), ref = F.doc(db, "pub", c.id);
    if (on) b.set(F.doc(db, "pub", c.id, "likes", uid), { at: F.serverTimestamp() }); else b.delete(F.doc(db, "pub", c.id, "likes", uid));
    b.update(ref, { likes: F.increment(on ? 1 : -1) });
    await b.commit();
  } catch {
    // already liked on another device (or not liked there): keep what the server says, without counting twice
    c.likes = Math.max(0, c.likes + (on ? -1 : 1)); if (!on) setLiked(c.id, true); else setLiked(c.id, false);
    redraw(); U.toast("לא הצלחנו לסמן. נסו שוב.");
  }
}
async function report(c) {
  if (!P.uid) { U.toast("כדי לדווח מתחברים עם Google (למטה)"); return; }
  if (!window.confirm("לדווח שהטיול הזה לא מתאים לקהילה? אחרי כמה דיווחים הוא יורד.")) return;
  try {
    const { F, db, uid } = await U.cloud.fs(), b = F.writeBatch(db);
    b.set(F.doc(db, "pub", c.id, "reports", uid), { at: F.serverTimestamp() });
    b.update(F.doc(db, "pub", c.id), { reports: F.increment(1) });
    await b.commit();
  } catch {}
  P.list = (P.list || []).filter(x => x.id !== c.id); redraw();
  U.toast("תודה, הדיווח התקבל");
}
function open(c) {
  U.track("pub_open", c.slug || c.city);
  location.hash = "#t=" + c.data; // the app's shared-link import opens it (and cleans it)
}

/* ---------- the screen ---------- */
function shareCard() {
  const { esc, ic, cloud } = U;
  const st = cloud.state.status;
  const what = `<p class="pubwhat">${ic("shield")}<span>מה יראו: העיר, מספר הימים והמקומות במסלול. מה לא: שם, תאריכים, מלון, פגישות, הערות ומה שכתבתם לסוכן.</span></p>`;
  if (st !== "in") return `<div class="card pubshare"><h2>${ic("share")} שתפו את הטיול שלכם</h2><p class="lead">מסלול טוב יכול לעזור למטיילים אחרים. כדי לשתף (ורק אתם תוכלו להוריד אותו) מתחברים עם Google.</p>${what}
    <button type="button" class="btn block" id="pubIn">${st === "loading" ? "מתחברים…" : "התחברות עם Google"}</button></div>`;
  const mine = new Set((P.list || []).filter(c => c.owner === P.uid).map(c => c.id));
  const trips = U.savedTrips().filter(t => t && t.id && t.source !== "sample" && t.source !== "shared" && Array.isArray(t.days)).slice(0, 8);
  if (!trips.length) return `<div class="card pubshare"><h2>${ic("share")} שתפו את הטיול שלכם</h2><p class="lead">בנו טיול, ואז תוכלו לשתף אותו כאן.</p></div>`;
  return `<div class="card pubshare"><h2>${ic("share")} שתפו את הטיול שלכם</h2>${what}<div class="pubmine">${trips.map(t => {
    const id = docId(P.uid, t), on = mine.has(id), busy = P.busy === t.id;
    return `<div class="pubrow"><span><b>${esc(t.city)}</b> · ${daysHe(t.days.length)}</span>${on
      ? `<span class="tag free">${ic("check")}בקהילה</span><button type="button" class="linkbtn" data-unshare="${esc(id)}">להוריד</button>`
      : `<button type="button" class="chipbtn" data-share="${esc(t.id)}" ${busy ? "disabled" : ""}>${busy ? "משתפים…" : `לשתף את ${esc(t.city)}`}</button>`}</div>`;
  }).join("")}</div></div>`;
}
function listHtml() {
  const { esc, ic } = U;
  if (P.err) return `<p class="lead" role="status">${P.err === "net" ? "אין חיבור לאינטרנט. הטיולים של הקהילה ייטענו כשתחזרו לרשת." : P.err === "off" ? "הקהילה לא זמינה כרגע." : "לא הצלחנו לטעון את הטיולים."}</p>${P.err !== "off" ? `<button type="button" class="btn soft" id="pubRetry">לנסות שוב</button>` : ""}`;
  if (!P.list) return `<p class="lead" role="status">טוענים טיולים…</p>`;
  if (!P.list.length) return `<p class="lead" role="status">עוד אין כאן טיולים. אתם יכולים להיות הראשונים לשתף!</p>`;
  const L = liked(), owner = U.cloud.isOwner();
  let a = P.list.filter(c => !P.city || cityHe(c) === P.city);
  if (P.sort === "top") a = a.slice().sort((x, y) => y.likes - x.likes || y.at - x.at);
  return a.map(c => {
    const on = L.has(c.id), mine = c.owner && c.owner === P.uid, title = `${daysHe(c.days)} ב${cityHe(c)}`;
    return `<article class="card pubcard" aria-label="${esc(title)}"><h2>${esc(title)}</h2>
      ${c.tags.length ? `<div class="pubtags">${c.tags.map(k => `<span class="tag">${esc(TAGS[k])}</span>`).join("")}</div>` : ""}
      <p class="lead">${esc(c.names.join(" · "))}${c.n > c.names.length ? ` ועוד` : ""} <small>(${c.n} תחנות)</small></p>
      ${owner && c.reports ? `<p class="status">דיווחים: ${c.reports}</p>` : ""}
      <div class="chiprow"><button type="button" class="btn small" data-open="${esc(c.id)}">לפתוח את המסלול</button>
        <button type="button" class="chipbtn" data-like="${esc(c.id)}" aria-pressed="${on}">${ic("check")}עזר לי${c.likes ? ` · ${c.likes}` : ""}</button>
        ${mine || owner ? `<button type="button" class="linkbtn" data-unshare="${esc(c.id)}">להוריד מהקהילה</button>` : `<button type="button" class="linkbtn" data-report="${esc(c.id)}">לדווח</button>`}</div></article>`;
  }).join("");
}
function view() {
  const { esc, ic } = U;
  const cities = [...new Set((P.list || []).map(cityHe))].slice(0, 12);
  return `<div class="screen">
    <div class="topnav"><button class="iconbtn" id="pubBack" aria-label="חזרה">${ic("back")}</button><h1 style="font-size:1.5rem">טיולים של מטיילים</h1><span style="width:38px"></span></div>
    <p class="lead">מסלולים שמטיילים בנו במסע ושיתפו. אפשר לפתוח כל אחד, לשנות אותו עם הסוכן ולסמן מה עזר לכם. רואים רק את המסלול, בלי שמות ובלי פרטים אישיים.</p>
    ${P.list && P.list.length ? `<div class="seg" id="pubSort" role="group" aria-label="סדר"><button type="button" data-v="new" aria-pressed="${P.sort === "new"}">החדשים</button><button type="button" data-v="top" aria-pressed="${P.sort === "top"}">הכי עזרו</button></div>
    ${cities.length > 1 ? `<div class="chiprow" id="pubCity" role="group" aria-label="עיר"><button type="button" class="chipbtn" data-c="" aria-pressed="${!P.city}">הכל</button>${cities.map(c => `<button type="button" class="chipbtn" data-c="${esc(c)}" aria-pressed="${P.city === c}">${esc(c)}</button>`).join("")}</div>` : ""}` : ""}
    <div id="pubList" aria-live="polite">${listHtml()}</div>
    ${shareCard()}
  </div>`;
}
function bind() {
  const { $ } = U, root = $("screen"), find = id => (P.list || []).find(c => c.id === id);
  $("pubBack").onclick = () => U.go("home");
  $("pubIn") && ($("pubIn").onclick = () => U.cloud.signIn());
  $("pubRetry") && ($("pubRetry").onclick = load);
  root.querySelectorAll("#pubSort button").forEach(b => b.onclick = () => { P.sort = b.dataset.v; redraw(); });
  root.querySelectorAll("#pubCity button").forEach(b => b.onclick = () => { P.city = b.dataset.c; redraw(); });
  root.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { const c = find(b.dataset.open); if (c) open(c); });
  root.querySelectorAll("[data-like]").forEach(b => b.onclick = () => { const c = find(b.dataset.like); if (c) like(c); });
  root.querySelectorAll("[data-report]").forEach(b => b.onclick = () => { const c = find(b.dataset.report); if (c) report(c); });
  root.querySelectorAll("[data-unshare]").forEach(b => b.onclick = () => { if (window.confirm("להוריד את הטיול מהקהילה?")) unshare(b.dataset.unshare); });
  root.querySelectorAll("[data-share]").forEach(b => b.onclick = () => { const t = U.savedTrips().find(x => x.id === b.dataset.share); if (t) share(t); });
  if (P.list == null && !P.err && !P.loading) { P.loading = true; load().finally(() => { P.loading = false; }); }
}
function install(u) {
  U = u;
  U.SCREENS.community = { view, bind };
  // signing in or out changes what the share card offers
  try { U.cloud.on(s => { const u = s.status === "in" ? s.user?.uid || null : null; if (s.status !== "loading" && u !== P.uid) { P.uid = u; redraw(); } }); } catch {}
}
window.Masa = window.Masa || {};
Masa.community = { install, _pack: t => pack(t), _tags: tagsOf };
})();
