/* מסע · the agent on the route (loaded only when a trip is open).
   The traveler says in their own words what to change ("יום שני רגוע יותר", "בלי מוזיאונים", "תוסיף שוק אוכל"):
   the smart guide answers with changes to the trip (remove, move to another day, add a place of the city, replace one
   with another) and three new suggestions that fit the trip as it is now. The changes are made at once, the map and the
   times follow, and one tap undoes them. Without the smart guide, the guide's own answers on the device are used.
   The guide only picks from the stops and the city's places it is given (by id), so it cannot invent a place. */
(function () {
  "use strict";
  let U = null;
  const A = { say: "", chips: null, undo: null, busy: false, acts: null, closed: false, tripId: null };

  const nameOf = s => s._he && s._he !== s.name ? `${s.name} (${s._he})` : s.name;
  const walk = d => { let k = 0; for (let i = 1; i < d.stops.length; i++) k += U.km(d.stops[i - 1], d.stops[i]); return k * 1.25; };

  /* suggestions before the first answer, from the trip itself */
  function startChips(t) {
    const out = [];
    const heavy = t.days.map((d, i) => ({ i, k: walk(d) })).sort((a, b) => b.k - a.k)[0];
    if (heavy && heavy.k > 6) out.push(`פחות הליכה ב${t.days[heavy.i].label}`);
    const kinds = new Set(t.days.flatMap(d => d.stops.map(s => s.kind)));
    if (!kinds.has("market")) out.push("להוסיף שוק אוכל מקומי");
    if (!kinds.has("view") && !kinds.has("park")) out.push("מקום יפה לשקיעה");
    else out.push("יום רגוע יותר");
    if (kinds.has("museum")) out.push("פחות מוזיאונים");
    out.push("משהו מיוחד שתיירים לא מכירים");
    const L = ledger(t);
    if (prefsOf(t).length) out.splice(2, 0, "מה אתה זוכר עלינו?");
    // once they started booking something: what is closed and what is still open
    if (L.done.length || L.open.some(x => !x.s || x.s.reserve || x.s.bookOpen)) return [...out.slice(0, 3), "מה סגור ומה עוד פתוח?"];
    return out.slice(0, 4);
  }

  // a trip built a moment ago: the assistant says hello once, so travelers know they can just ask it to change things
  // (2.12: of 38 visitors from Facebook, 27 built a trip and almost none wrote to the assistant)
  const HI = "הטיול מוכן! אני העוזר של הטיול. כתבו לי מה לשנות, ואני אסדר את המסלול בעצמי: להחליף מקום, להוסיף מסעדה טובה, לקצר יום או לשבץ פגישה. אפשר גם ללחוץ על הצעה למטה.";
  const reset = t => {
    if (A.tripId === t.id) return;
    const fresh = !t.agentHi && t.createdAt && Date.now() - t.createdAt < 30 * 60e3 && !(U.S.chatLog || []).length;
    if (fresh) t.agentHi = 1;
    Object.assign(A, { say: fresh ? HI : "", chips: null, undo: null, acts: null, closed: false, tripId: t.id, hi: fresh, kidsTodo: fresh });
  };
  const chipsOf = t => { reset(t); return A.chips || startChips(t); };

  /* the bar at the bottom of the route: the last answer, suggestions to tap, and a box to write in */
  function bar(t) {
    if (!t || t.source === "sample") return "";
    reset(t);
    const chips = chipsOf(t), { esc, ic } = U;
    const say = A.busy ? `<div class="agentsay busy" aria-live="polite"><i></i>מסדרים את המסלול…</div>`
      : A.say && !A.closed ? `<div class="agentsay${A.say.startsWith(HI) ? " hi" : ""}" aria-live="polite"><button type="button" class="agentx" id="agentX" aria-label="סגירה">×</button>${U.richText(A.say)}${A.acts?.length ? `<div class="msgacts">${A.acts.map(a => `<button type="button" class="chipbtn" data-gact="${a.id}">${esc(a.label)}</button>`).join("")}</div>` : ""}${A.undo ? `<button type="button" class="linkbtn" id="agentUndo">${ic("back")}לבטל את השינוי</button>` : ""}</div>` : "";
    return `<div class="agentbar" id="agent">${say}
      <div class="agentchips" aria-label="הצעות">${chips.map((c, i) => `<button type="button" class="chipbtn" data-ach="${i}">${esc(c)}</button>`).join("")}</div>
      <form class="agentform" id="agentForm"><span class="sp">${ic("sparkle")}</span><input id="agentIn" type="text" maxlength="300" autocomplete="off" placeholder="מה לשנות? כתבו לסוכן…" aria-label="מה לשנות במסלול? כתבו לסוכן">${micBtn("agentMic")}<button class="btn small" type="submit" aria-label="שליחה" ${A.busy ? "disabled" : ""}>${ic("nav")}</button></form>
    </div>`;
  }
  /* speaking instead of typing: the browser's own dictation (Hebrew), when it has one. What was heard shows in the box,
     and is sent when they stop talking; nothing is recorded or kept by Masa */
  const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  const MIC = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>`;
  const micBtn = id => SR() ? `<button type="button" class="micbtn" id="${id}" aria-label="לדבר במקום לכתוב" aria-pressed="false">${MIC}</button>` : "";
  function mic(btn, input, send) {
    if (!btn || !input || !SR()) return;
    let rec = null;
    const off = () => { btn.classList.remove("on"); btn.setAttribute("aria-pressed", "false"); btn.setAttribute("aria-label", "לדבר במקום לכתוב"); };
    btn.onclick = () => {
      if (rec) { try { rec.stop(); } catch {} return; }
      try { rec = new (SR())(); } catch { rec = null; return; }
      let said = "", bad = false;
      rec.lang = "he-IL"; rec.interimResults = true; rec.maxAlternatives = 1;
      rec.onresult = e => { said = Array.from(e.results).map(r => r[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim(); input.value = said; };
      rec.onerror = e => { bad = true; const c = e?.error; if (c === "not-allowed" || c === "service-not-allowed") U.toast("כדי לדבר צריך לאשר לדפדפן להשתמש במיקרופון"); else if (c !== "aborted") U.toast("לא שמענו. נסו שוב, או כתבו"); };
      rec.onend = () => { rec = null; off(); if (said && !bad) { input.value = ""; send(said.slice(0, 300)); } else input.focus(); };
      btn.classList.add("on"); btn.setAttribute("aria-pressed", "true"); btn.setAttribute("aria-label", "מקשיבים… לחצו כדי לעצור");
      try { rec.start(); } catch { rec = null; off(); }
    };
  }

  /* "לשאול את מסע" at the bottom of the other screens of the trip (the place, discover, before the flight): a question
     or a change, said or written, opens the agent's conversation with it. On a place, the question is about that place */
  const ASK = {
    place: ["איפה לאכול קרוב לכאן?", "מה עוד יש קרוב?"],
    discover: ["מה הכי שווה שאין לנו במסלול?", "מה עושים בערב?"],
    before: ["מה לארוז?", "איך מגיעים מהשדה לעיר?"]
  };
  const stopHere = () => U.S.trip?.days[U.S.day]?.stops[U.S.stop];
  function askBar(t, where) {
    if (!t || t.source === "sample") return "";
    const { esc, ic } = U, s = where === "place" ? stopHere() : null;
    const ph = s ? `לשאול את מסע על ${s.name}…` : where === "before" ? "לשאול את מסע: טיסות, מלון, מה לארוז…" : "לשאול את מסע: מה כדאי, איפה לאכול…";
    return `<div class="agentbar askbar" id="askBar">
      <div class="agentchips" aria-label="שאלות לדוגמה">${(ASK[where] || []).map((c, i) => `<button type="button" class="chipbtn" data-ask="${i}">${esc(c)}</button>`).join("")}</div>
      <form class="agentform" id="askBarForm"><span class="sp">${ic("sparkle")}</span><input id="askBarIn" type="text" maxlength="300" autocomplete="off" placeholder="${esc(ph.length > 60 ? ph.slice(0, 58) + "…" : ph)}" aria-label="${esc(s ? `שאלה או בקשה לסוכן על ${s.name}` : "שאלה או בקשה לסוכן")}">${micBtn("askBarMic")}<button class="btn small" type="submit" aria-label="שליחה לסוכן">${ic("nav")}</button></form>
    </div>`;
  }
  function bindAskBar(t, where) {
    const el = U.$("askBar"); if (!el) return;
    const send = q => {
      q = String(q || "").trim(); if (!q) return;
      const s = where === "place" ? stopHere() : null;
      // the agent sees which place they mean, unless they named it
      if (s && !q.includes(s.name) && !(s._he && q.includes(s._he))) q = `על ${s.name}: ${q}`;
      U.S.prev = U.S.screen; U.go("guide"); U.ask(q);
    };
    el.querySelectorAll("[data-ask]").forEach(b => b.onclick = () => send(ASK[where][+b.dataset.ask]));
    U.$("askBarForm").onsubmit = e => { e.preventDefault(); send(U.$("askBarIn").value); };
    mic(U.$("askBarMic"), U.$("askBarIn"), send);
  }

  // the bar is put in its place once this file is loaded, if they are still on that screen of the same trip
  function askHere(n) {
    const t = U.S.trip, slot = U.$("composerSlot");
    if (!t || t.source === "sample" || U.S.screen !== n || !slot) return;
    slot.innerHTML = askBar(t, n); U.harden(slot); bindAskBar(t, n);
  }
  // the agent's own screen: a microphone next to the send button
  function guideMic() {
    const go = U.$("askBtn"); if (!go || U.$("askMic") || !SR()) return;
    go.insertAdjacentHTML("beforebegin", micBtn("askMic"));
    mic(U.$("askMic"), U.$("askInput"), U.ask);
  }
  // after every screen is drawn (the app replaces the screen's content): the bar or the microphone, where they belong
  const here = () => { const n = U.S.screen; if (ASK[n]) { if (!U.$("askBar")) askHere(n); } else if (n === "guide") guideMic(); else if (n === "plan") showTip(); else if (n === "book") bookAll(); };

  function bind(t) {
    const el = U.$("agent"); if (!el) return;
    const kn = A.kidsTodo ? (A.kidsTodo = false, kidsFirst(t)) : null;
    if (kn) A.say = `${HI} ${kn}`;
    homeNext(t, kn);
    mic(U.$("agentMic"), U.$("agentIn"), v => ask(U.S.trip, v));
    const chips = chipsOf(t);
    el.querySelectorAll("[data-ach]").forEach(b => b.onclick = () => ask(U.S.trip, chips[+b.dataset.ach]));
    U.$("agentForm").onsubmit = e => { e.preventDefault(); const v = U.$("agentIn").value.trim(); if (v && !A.busy) { U.$("agentIn").value = ""; ask(U.S.trip, v); } };
    U.$("agentUndo") && (U.$("agentUndo").onclick = () => undo(U.S.trip));
    U.$("agentX") && (U.$("agentX").onclick = () => { A.closed = true; U.$("agentX").parentElement.remove(); });
    U.bindGuideActs(el);
  }

  const refresh = () => { if (U.S.screen === "plan") U.rerenderKeepScroll(); };

  /* ---------- what the guide is told ---------- */
  const FREE_Q = /(חינם|חינמי|בחינם|בלי לשלם|ללא תשלום|\bfree\b)/i;
  function candidates(t, text) {
    const inTrip = new Set(t.days.flatMap(d => d.stops.map(s => s.name)));
    const pool = (t.places || []).filter(p => U.hasXY(p) && !inTrip.has(p.name) && !U.HOTEL_KINDS.includes(p.kind) && !unwanted(t, p, text, true));
    const best = (f, n) => pool.filter(f).sort((a, b) => (b.q || 0) + (b.fame || 0) / 20 - (a.q || 0) - (a.fame || 0) / 20).slice(0, n);
    const food = ["restaurant", "cafe", "bakery", "dessert", "market", "deli", "bar", "club"];
    const seen = new Set(), out = [];
    // they ask for something free: the places with free entry come first, so the guide can choose from them
    const free = FREE_Q.test(String(text || "")) ? best(p => p.fee === "no" && !food.includes(p.kind), 15) : [];
    // their diet: the eating places of that diet first (the others only when the city's lists have too few)
    const dk = dietKey(t), fit = dk ? best(p => food.includes(p.kind) && DIETS[dk].ok(p), 25) : [];
    for (const p of [...free, ...best(p => !food.includes(p.kind), 45), ...fit, ...(fit.length >= 5 ? [] : best(p => food.includes(p.kind), 25))]) if (!seen.has(p.name)) { seen.add(p.name); out.push(p); }
    return out;
  }
  function nearestDay(t, p) {
    let bi = 0, bk = Infinity;
    t.days.forEach((d, i) => d.stops.forEach(s => { const k = U.km(s, p); if (k < bk) { bk = k; bi = i; } }));
    return bi;
  }
  const SYSTEM = `You are the trip planner inside "מסע", a Hebrew travel app. The traveler looks at their trip and writes to you: something to change, something to arrange, or any question about the trip and the city. You get THE TRIP (stops by id), PLACES (the city's places not in the trip, by id) and what they wrote.
Change the trip to do what they asked, as a great local guide would:
- Use only the given ids: stops "s<day>.<n>", places "p<n>". Never invent a place. Do not list stops that stay as they are.
- Each action: {"do":"remove","stop":"s1.3"} or {"do":"move","stop":"s1.3","day":2} or {"do":"add","place":"p4","day":1} or {"do":"replace","stop":"s2.1","place":"p7"}. "move" and "add" always need "day" (a day number).
- "say" must match the actions exactly: never say you changed something you did not put in "actions". A place already in the trip cannot be added.
- A lighter or calmer day, or less walking: remove one or two of its least important sights, or replace far ones with near ones.
- Keep breakfast/lunch/dinner stops unless they ask about food; to change a meal, replace it with another eating place near it.
- A stop marked "closed at that hour" is closed then by its opening hours: when they ask to fix, arrange or check a day, replace it with an open place like it near by or move it to another day, and say why. Never remove or replace a stop marked "booked" unless they ask.
- Keep stops marked "asked" unless they ask to remove them. Add places to the day they are near. At most 6 actions, or up to 12 when they ask to change a whole day, all the meals or the whole trip (then change everything that does not fit, and keep meals, fixed hours and stops marked \"asked\").
- When they only tell you something about themselves (a diet, what they do not like, that walking is hard), change the trip to fit it at once and say what you changed. What they told you before ("What they told you about themselves") holds for every change, unless they ask otherwise now.
- Be decisive, like a personal assistant who knows the city: when what they write means the plan should change (they are tired, it rains, they are late, they want something else, "תסדר לי", "מה כדאי עכשיו", "תשנה"), make the change yourself in "actions" and tell them what you did. Do not ask them to choose and do not tell them how to do it; they can undo.
- If they only ask a question (history, how to get somewhere, what is good to eat, prices, tips), answer it fully in "say" (up to about 120 words, concrete, with real place names and their local names in parentheses) and give no actions, unless a change clearly helps. If nothing in the lists fits a change, say so (for a place not in the lists, suggest searching it in the search bar).
Appointments and reminders (the traveler is your assistant's boss, like a personal secretary):
- A fixed appointment they tell you about (a meeting, a reservation they made, a tour, a show: "יש לי פגישה ביום שני ב-14:00 ב-Rothschild 22", "הזמנתי שולחן ב-20:00 ב-X"): {"do":"appt","day":2,"time":"14:00","minutes":60,"title":"פגישה","where":"Rothschild 22"}. "where" is the address or place name exactly as they wrote it (in its original language), "" if they gave none. "minutes" is how long it takes (default 60; a dinner 90; a show 150). If it falls on a meal of that day, also remove that meal stop.
- Something to remember ("תזכיר לי לעשות צ'ק-אין מחר ב-10", "להתקשר למלון ביום 2 בבוקר"): {"do":"remind","day":1,"time":"10:00","text":"צ'ק-אין לטיסה"}. "day" is the trip day (0 = before the trip starts, then "date" "YYYY-MM-DD" if they said one). "time" "HH:MM" (09:00 if they said none).
- A table to book ("תזמין לי מסעדה ב-20:00 ביום 2", "מקום לארוחת ערב רומנטית מחר", "שולחן לארבעה בצהריים"): choose ONE restaurant from PLACES (its p-id) near that day's stops that fits what they asked (cuisine, kosher, budget, mood), and answer {"do":"appt","day":2,"time":"20:00","minutes":90,"title":"ארוחת ערב ב-<its name>","place":"p12"} (no "where"; add "party":4 when they said how many people: "לארבעה" 4, "לזוג"/"לשנינו" 2). Also remove that day's dinner (or lunch) stop. In "say" name the place and one reason, and tell them the reservation message is ready: they tap the button and send it.
- A free walking tour ("סיור הליכה חינם", "free tour", "סיור עם מדריך בלי לשלם"): {"do":"tour","day":2,"time":"10:00","minutes":150}. Choose the hour yourself if they gave none (10:00 is when most start; 15:00 or 16:00 also common). It has no place in the lists: never name a tour company, a guide or a meeting point. In "say" tell them it is in the day at that hour, that the button opens the registration (no credit card; at the end you tip the guide what you like) and that the meeting point is on the registration page.
- Free entry at a time ("מקום עם כניסה חינם", "מוזיאון בחינם ביום 3 בבוקר"): choose a place marked "free" in PLACES, near that day, and answer {"do":"appt","day":3,"time":"10:00","minutes":90,"title":"<its name>","place":"p9"}. If none is marked free, say so and do not pretend one is.
- Never say you booked, registered or paid anything: you add it to the plan and the calendar; booking or registering is done by them with the button.
"say": Hebrew, warm, speaking to them in plural (אתם, e.g. "שתיהנו", "ביקשתם"). After a change: at most 2 short sentences, what you changed and why, naming the places. For a question: the answer itself.
"chips": 3 short Hebrew suggestions (max 30 characters each) for their next change, specific to this trip and city now, each starting with an infinitive verb (e.g. "להוסיף גלידה בג'וליטי", "לקצר את יום 1").
Answer with one JSON object: {"say":"...","actions":[...],"chips":["...","...","..."]}`;
  const SHAPE = { type: "OBJECT", properties: {
    say: { type: "STRING" },
    actions: { type: "ARRAY", items: { type: "OBJECT", properties: { do: { type: "STRING", enum: ["remove", "move", "add", "replace", "appt", "remind", "tour"] }, time: { type: "STRING" }, minutes: { type: "NUMBER" }, title: { type: "STRING" }, where: { type: "STRING" }, text: { type: "STRING" }, date: { type: "STRING" }, party: { type: "NUMBER" }, stop: { type: "STRING" }, place: { type: "STRING" }, day: { type: "INTEGER" } }, required: ["do"] } },
    chips: { type: "ARRAY", items: { type: "STRING" } } }, required: ["say", "actions", "chips"], propertyOrdering: ["say", "actions", "chips"] };
  const short = n => String(n).slice(0, 48);
  // a stop the opening hours say is closed at its planned hour on its day (unknown hours: not closed)
  const shutAt = (t, di, s) => { const a = hm(s.time); if (!s.hours || a == null || s.at != null || s.meal) return false; try { return shut(s.hours, tripAt(t, di, a)); } catch { return false; } };
  function prompt(t, text, cands) {
    const date = di => { try { const x = new Date(U.tripDates(t).start); x.setDate(x.getDate() + di); return x.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "numeric" }) + ", "; } catch { return ""; } };
    const days = t.days.map((d, di) => `Day ${di + 1} (${date(di)}${walk(d).toFixed(1)} km walking): ` + d.stops.map((s, i) =>
      `s${di + 1}.${i + 1} ${s.time ? s.time + " " : ""}${short(nameOf(s))} [${s.at != null ? "appointment" : s.meal ? "meal:" + s.meal : s.kind || s.cat}${s.asked ? ",asked" : ""}${shutAt(t, di, s) ? ",closed at that hour" : ""}${s.booked ? ",booked" : ""}]`).join("; ")).join("\n");
    // the last turns of the chat, so "and also…" or "not that one" make sense (short, and only text)
    const log = (U.S.chatLog || []).slice(-7, -1).filter(m => m.t && m.t !== "חושב…" && m.t !== "מסדרים את המסלול…")
      .map(m => `${m.r === "me" ? "traveler" : "you"}: ${String(m.t).replace(/\s+/g, " ").slice(0, 160)}`).join("\n");
    let now = U.S.me ? `\nTheir live location now: ${(+U.S.me.lat).toFixed(4)},${(+U.S.me.lng).toFixed(4)}.` : "";
    // during the trip: the clock and the rain of today's next hours, so the change fits the weather
    let x = null; try { x = U.nowInfo && U.nowInfo(t); } catch {}
    if (x && x.now) {
      const wet = rainHours(t, x.now), hrs = wet ? [...wet.keys()].filter(h => h * 60 + 59 >= x.N).sort((a, b) => a - b) : [];
      now += `\nNow it is ${fmtHM(x.N)} on day ${x.di + 1}.${wet ? hrs.length ? ` Rain likely today at ${hrs.slice(0, 6).map(h => fmtHM(h * 60)).join(", ")} (up to ${Math.max(...hrs.map(h => wet.get(h)))}%): for changes in those hours prefer indoor places (museum, gallery, market, church).` : " No rain expected in the next hours." : ""}`;
    }
    const head = `City: ${t.cityEn || t.city}, ${t.country || ""}. ${t.days.length} days, moving by ${t.opts?.move || "walk"}.${t.opts?.ages?.length ? ` Travelers' ages: ${t.opts.ages.join(", ")} (baby 0-3, kids 4-12, teens 13-30, adults 30-60, senior 60+): fit every suggestion to them.` : ""}${prefsLine(t)} Today on their screen: day ${(U.S.day || 0) + 1}.${now}\nTHE TRIP:\n${days}\n${log ? `EARLIER IN THIS CHAT:\n${log}\n` : ""}THE TRAVELER WROTE (Hebrew): """${String(text).slice(0, 300)}"""\nPLACES:\n`;
    // the places fill what is left of the message (the guide server keeps 6000 characters of it)
    let out = head, n = 0;
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i], extra = [c.cuisine, c.kosher ? "kosher" : "", DIETS.vegan.ok(c) ? "vegan" : DIETS.veg.ok(c) ? "veg" : "", c.up || c.michelin ? "upscale" : c.voyage?.priceClass === "budget" ? "cheap" : "", c.fee === "no" ? "free" : c.fee === "yes" ? "paid" : ""].filter(Boolean).join(",");
      const line = `p${i + 1} ${short(nameOf(c))} [${c.kind}${extra ? ":" + extra : ""}, day ${nearestDay(t, c) + 1}]\n`;
      if (out.length + line.length > 5800) break;
      out += line; n++;
    }
    return out;
  }
  /* ---------- making the changes ---------- */
  /* the day they named ("היום האחרון", "יום 2", "ביום השני"), for a change the guide gave without a day */
  const ORD = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שביעי"];
  function dayFromText(t, text) {
    const q = String(text || ""), n = t.days.length;
    if (/(האחרון|אחרון|בסוף הטיול)/.test(q)) return n;
    const m = q.match(/יום\s*(\d{1,2})/); if (m && +m[1] >= 1 && +m[1] <= n) return +m[1];
    const o = ORD.findIndex(w => new RegExp(`(?:היום|ביום|ליום)\\s+ה?${w}`).test(q));
    return o >= 0 && o < n ? o + 1 : null;
  }
  function apply(t, actions, cands, text) {
    const stopAt = id => { const m = /^s(\d+)\.(\d+)$/.exec(String(id || "")); if (!m) return null; const d = t.days[+m[1] - 1], s = d?.stops[+m[2] - 1]; return s ? { d, s } : null; };
    const placeAt = id => { const m = /^p(\d+)$/.exec(String(id || "")); return m ? cands[+m[1] - 1] || null : null; };
    const dayAt = n => t.days[Math.round(+n) - 1] || null, said = dayFromText(t, text);
    // resolve every id against the trip as the guide saw it, before anything moves
    const plan = (Array.isArray(actions) ? actions : []).slice(0, 12).map(a => ({ a, st: stopAt(a?.stop), p: placeAt(a?.place), to: dayAt(a?.day) || (said ? dayAt(said) : null) || (a?.do === "add" && stopAt(a?.stop) ? stopAt(a.stop).d : null) }));
    const touched = new Set(), used = new Set(), done = [], cal = [], book = [], visit = [];
    for (const { a, st, p, to } of plan) {
      const k = a?.do;
      if (k === "remove" && st && st.s.meal !== "hotel") {
        const i = st.d.stops.indexOf(st.s); if (i < 0) continue;
        st.d.stops.splice(i, 1); touched.add(st.d); done.push({ c: "-", n: st.s.name });
      } else if (k === "move" && st && to && to !== st.d && st.s.meal !== "hotel") {
        const i = st.d.stops.indexOf(st.s); if (i < 0) continue;
        st.d.stops.splice(i, 1);
        if (st.s.meal && to.stops.some(x => x.meal === st.s.meal)) { delete st.s.meal; delete st.s.mealHe; }
        to.stops.push(st.s); to.manualOrder = false; touched.add(st.d); touched.add(to); done.push({ c: ">", n: st.s.name });
      } else if (k === "add" && p && !used.has(p.name)) {
        const d = to || t.days[nearestDay(t, p)];
        if (d.stops.some(s => s.name === p.name)) continue;
        const s = Object.assign(U.stopFrom({ ...p, why: p.vtext || U.planner.KIND[p.kind]?.he || "" }), { osm: p.id, kind: p.kind, kindHe: U.planner.KIND[p.kind]?.he, cuisine: p.cuisine, priceClass: p.priceClass, signals: p.signals || [], hours: p.hours, phone: p.phone, address: p.address, website: p.website, _he: p._he || null });
        d.stops.push(s); d.manualOrder = false; used.add(p.name); touched.add(d); done.push({ c: "+", n: p.name });
      } else if (k === "appt" && a.loc && (to || dayAt(1))) {
        const d = to || dayAt(1), at = hm(a.time);
        if (at == null) continue;
        const mins = Math.max(15, Math.min(300, Math.round(+a.minutes || 60)));
        const title = clean(a.title) || "פגישה";
        const s = { name: title, local: a.loc.local || a.loc.name, lat: a.loc.lat, lng: a.loc.lng, address: a.loc.address || "", kind: "appt", kindHe: "פגישה", at, asked: true,
          _min: mins, duration: U.fmtDur ? U.fmtDur(mins) : `${mins} דקות`, why: `${title}${a.loc.address ? " · " + a.loc.address : ""}`, tip: "שעה קבועה: המסלול מסתדר סביבה." };
        if (a.venue && !FOOD.includes(a.venue.kind)) {
          // a sight at a fixed hour (free entry, a time slot): the button opens its own site to register, nothing is booked here
          const v = a.venue, free = v.fee === "no";
          Object.assign(s, { name: v.name, local: v.local || v.name, osm: v.id, website: v.website, phone: v.phone, hours: v.hours, fee: v.fee || null, kindHe: free ? "כניסה חינם" : "ביקור בשעה",
            why: free ? "כניסה חינם, בשעה שקבעתם" : "ביקור בשעה שקבעתם", tip: free ? "כניסה חינם. אם יש הרשמה מראש, היא באתר של המקום." : "שעה קבועה. כרטיסים ושעות: באתר של המקום.",
            booking: { needed: true, url: U.safeUrl(v.website) || null, query: `${v.local || v.name} ${t.cityEn || t.city} ${free ? "free entry booking" : "tickets"}` } });
          visit.push({ v, s, free });
        } else if (a.venue) {
          const v = a.venue;
          Object.assign(s, { osm: v.id, cuisine: v.cuisine, phone: v.phone, website: v.website, hours: v.hours, kindHe: "שולחן", reserve: true, party: Math.round(+a.party) > 0 ? Math.min(20, Math.round(+a.party)) : undefined, tip: "שעה קבועה. להזמנת השולחן: הכפתור בצ'אט או באתר של המסעדה." });
          // the table replaces that day's meal at about the same hour
          const meal = at >= 17 * 60 ? "dinner" : at >= 11 * 60 && at < 16 * 60 ? "lunch" : null, mi = meal ? d.stops.findIndex(x => x.meal === meal) : -1;
          if (mi >= 0) { done.push({ c: "-", n: d.stops[mi].name }); d.stops.splice(mi, 1); }
          book.push({ v, s, at, di: t.days.indexOf(d), party: Math.max(1, Math.min(20, Math.round(+a.party) || 2)) });
        }
        d.stops.push(s); touched.add(d); done.push({ c: "@", n: `${title} ב-${fmtHM(at)}` }); cal.push({ day: t.days.indexOf(d), at, mins, title, where: a.loc.address || a.loc.name, lat: a.loc.lat, lng: a.loc.lng });
      } else if (k === "tour" && (to || dayAt(1))) {
        const d = to || dayAt(1), di = t.days.indexOf(d), at = hm(a.time) ?? 600, s = tourStop(t, d, di, at, a.minutes);
        if (!s) continue;
        d.stops.push(s); touched.add(d); done.push({ c: "@", n: `${s.name} ב-${fmtHM(at)}` }); visit.push({ s, tour: true, di, at });
        cal.push({ day: di, at, mins: s._min, title: s.name, where: "נקודת המפגש: בדף ההרשמה" });
      } else if (k === "remind" && clean(a.text)) {
        const at = hm(a.time) ?? 540, di = Math.round(+a.day || 0) - 1;
        const r = { text: clean(a.text), at, day: di, date: /^\d{4}-\d{2}-\d{2}$/.test(a.date || "") ? a.date : null };
        (t.reminders = t.reminders || []).push(r); done.push({ c: "!", n: r.text }); cal.push({ day: di, date: r.date, at, mins: 15, title: r.text, remind: true });
      } else if (k === "replace" && st && p && !used.has(p.name) && st.s.meal !== "hotel") {
        const di = t.days.indexOf(st.d), i = st.d.stops.indexOf(st.s); if (i < 0) continue;
        U.replaceAt(di, i, p); used.add(p.name); touched.add(st.d); done.push({ c: "~", n: p.name });
      }
    }
    for (const d of touched) {
      if (!d.manualOrder) U.planner.optimizeDay(d);
      U.planner.assignTimes(d); d.route = null; d.legs = null;
      // an appointment takes hours out of the day: the sights that no longer fit before the night go, latest first
      if (d.stops.some(s => s.at != null)) trimLate(d, done);
    }
    return { touched: [...touched], done, cal, book, visit };
  }
  const FOOD = ["restaurant", "cafe", "bakery", "dessert", "market", "deli", "bar", "club"];
  /* the sights that no longer fit before the night go, latest first (never a meal, a stop they asked for or a fixed hour) */
  function trimLate(d, done, keep = null) {
    const end = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s.time || ""); return m ? (+m[1] < 5 ? 1440 : 0) + +m[1] * 60 + +m[2] : 0; };
    for (let n = 0; n < 12; n++) {
      const late = d.stops.filter(s => !s.meal || s.meal === "dinner").some(s => end(s) > 21.5 * 60 && s.meal !== "dinner") || end(d.stops.find(s => s.meal === "dinner") || { time: "" }) > 21 * 60;
      if (!late) break;
      let k = -1, k2 = -1; d.stops.forEach((s, j) => { if (!s.meal && !s.asked && s.at == null && !s.booked) { if (keep?.has(s)) k2 = j; else k = j; } });
      if (k < 0) k = k2;
      if (k < 0) break;
      done.push({ c: "x", n: d.stops[k].name }); d.stops.splice(k, 1); U.planner.assignTimes(d);
    }
  }

  /* a free walking tour (the guide works for tips): a fixed hour in the day. We do not know the tour or its meeting point,
     so the stop sits at the heart of the city and says honestly that the meeting point is on the registration page. */
  const dayDate = (t, di, lang = "en-GB") => { try { const x = new Date(U.tripDates(t).start); x.setDate(x.getDate() + di); return isNaN(x) ? "" : x.toLocaleDateString(lang, { day: "numeric", month: "long" }); } catch { return ""; } };
  function tourStop(t, d, di, at, minutes) {
    const near = U.hasXY(t) ? t : d.stops.find(s => U.hasXY(s) && !s.meal) || d.stops.find(U.hasXY);
    if (!near || d.stops.some(s => s.tour)) return null;
    const mins = Math.max(60, Math.min(240, Math.round(+minutes || 150))), city = t.cityEn || t.city;
    return { name: "סיור הליכה חינמי", local: `Free walking tour ${city}`, lat: +near.lat, lng: +near.lng, address: "", kind: "appt", kindHe: "סיור חינמי", tour: true, at, asked: true,
      _min: mins, duration: U.fmtDur ? U.fmtDur(mins) : `${mins} דקות`, why: "סיור הליכה עם מדריך מקומי. בסוף משאירים לו טיפ כמה שרוצים.",
      tip: "נקודת המפגש המדויקת כתובה בדף ההרשמה. נרשמים בלי כרטיס אשראי.",
      booking: { needed: true, query: `free walking tour ${city} ${dayDate(t, di)}`.trim() } };
  }
  const tourUrl = s => `https://www.google.com/search?q=${encodeURIComponent(s.booking?.query || s.local)}`;
  /* the buttons for a tour or a visit it put in the day: register on their page (the traveler does it; then we ask if it is closed) */
  function visitActs(t, visit) {
    const out = [], open = u => () => window.open(u, "_blank", "noopener");
    for (const x of visit.slice(0, 2)) {
      if (x.tour) { out.push(U.act("להירשם לסיור החינמי (בלי כרטיס אשראי)", then(open(tourUrl(x.s)), t, { n: x.s.name, s: x.s }))); continue; }
      const v = x.v, site = U.safeUrl(v.website);
      out.push(site ? U.act(`${x.free ? "להירשם / לבדוק שעות" : "כרטיסים"} באתר של ${v.name}`, then(open(site), t, { n: v.name, s: x.s, id: v.id }))
        : U.act(`${v.name} בגוגל מפות (שעות והרשמה)`, open(U.gmPlace(v))));
    }
    return out;
  }
  /* "תמצא לנו סיור הליכה חינם ביום 2" also without the smart guide or the net: the device puts it in the day by itself */
  const TOUR_Q = /(סיור(?:י)?\s+(?:הליכה\s+)?(?:חינם|חינמי|בחינם|בלי לשלם)|free\s+(?:walking\s+)?tour)/i;
  function timeFromText(q) {
    const m = String(q || "").match(/(?:בשעה|ב-|ב)\s*(\d{1,2})(?:[:.](\d{2}))?(?!\s*(?:ימים|יום|אנשים|\d))/);
    if (!m || +m[1] > 23) return null;
    let h = +m[1]; if (h < 8 && !/בבוקר/.test(q)) h += 12;
    return `${String(h).padStart(2, "0")}:${m[2] || "00"}`;
  }
  function tourNow(t, text) {
    const day = dayFromText(t, text) || (/מחר/.test(text) ? Math.min(t.days.length, (U.S.day || 0) + 2) : (U.S.day || 0) + 1);
    if (t.days[day - 1].stops.some(s => s.tour)) return { say: `כבר יש סיור הליכה חינמי ב${t.days[day - 1].label}. אפשר להירשם אליו בכפתור.`, acts: visitActs(t, [{ tour: true, s: t.days[day - 1].stops.find(s => s.tour) }]) };
    const before = JSON.stringify(t.days);
    const { touched, done, cal, visit } = apply(t, [{ do: "tour", day, time: timeFromText(text) || "10:00" }], [], text);
    if (!visit.length) return null;
    const s = visit[0].s, freed = done.filter(x => x.c === "x").map(x => x.n);
    const say = `הכנסתי סיור הליכה חינמי ל${t.days[day - 1].label} ב-${fmtHM(s.at)} (כשעתיים וחצי). נרשמים בכפתור, בלי כרטיס אשראי, ובסוף משאירים למדריך טיפ. נקודת המפגש כתובה בדף ההרשמה.${freed.length ? ` כדי לפנות זמן הורדתי: ${freed.join(", ")}.` : ""}`;
    Object.assign(A, { say, undo: before, closed: false });
    finish(t, touched); U.toast("המסלול עודכן");
    const acts = [...visitActs(t, visit), U.act("להוסיף ליומן בטלפון", () => calendar(t, cal)), U.act("לבטל את השינוי", () => undo(U.S.trip))];
    A.acts = acts.slice(0, 2);
    return { say, acts, keep: true };
  }
  /* ---------- big changes in one request ----------
     "תבנה מחדש את יום 2 בשביל ילדים", "תחליף את כל הארוחות לכשרות", "תקצר את הטיול ביום": the device makes the whole
     change at once, only from the city's own places (offline too), says what it did and what it left as it is (a
     booking, a fixed hour), and one tap undoes it all. It never changes a booking: that is done with the place. */
  const placeOf = (t, s) => (t.places || []).find(p => (s.osm && p.id === s.osm) || p.name === s.name) || null;
  const fixedStop = s => s.at != null || s.booked || s.tour || s.meal === "hotel";
  const famous = (t, s) => s.must || s.asked || (s.signals || []).includes("מהמקומות המפורסמים בעיר") || (placeOf(t, s)?.fame || 0) >= 50;
  const center = d => { const p = d.stops.filter(s => U.hasXY(s) && s.meal !== "hotel"); return p.length ? { lat: p.reduce((a, s) => a + +s.lat, 0) / p.length, lng: p.reduce((a, s) => a + +s.lng, 0) / p.length } : null; };
  const inTripNames = t => new Set(t.days.flatMap(d => d.stops.flatMap(s => [s.name, s.osm, s.local, s._he].filter(Boolean))));
  const newStop = p => Object.assign(U.stopFrom({ ...p, why: p.vtext || U.planner.KIND[p.kind]?.he || "" }), { osm: p.id, kind: p.kind, kindHe: U.planner.KIND[p.kind]?.he, cuisine: p.cuisine, priceClass: p.priceClass, signals: p.signals || [], hours: p.hours, phone: p.phone, address: p.address, website: p.website, _he: p._he || null, kosher: !!p.kosher, veg: !!p.veg });
  function redo(d, done, keep) {
    if (!d.manualOrder) U.planner.optimizeDay(d);
    U.planner.assignTimes(d); trimLate(d, done, keep); d.route = null; d.legs = null;
  }
  function bulkDone(t, before, say, touched, extra = []) {
    Object.assign(A, { say, undo: before, closed: false });
    finish(t, touched); U.toast("המסלול עודכן");
    const acts = [...extra, U.act("לבטל את השינוי", () => undo(U.S.trip))];
    A.acts = acts.slice(-1);
    return { say, acts, keep: true };
  }
  const list = a => { const w = x => (/^[\u0590-\u05ff]/.test(x) ? " ו" : " ו-") + x; return a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")}${w(a[a.length - 1])}`; };
  const dayOfReq = (t, text) => dayFromText(t, text) || (/מחר/.test(text) ? Math.min(t.days.length, (U.S.day || 0) + 2) : (U.S.day || 0) + 1);

  /* 1. all the meals by a diet: each meal goes to the nearest place of that diet in the city's lists */
  const DIETS = {
    kosher: { re: /כשר/, he: "כשרות", one: "כשר", ok: p => !!p.kosher, q: "kosher restaurant" },
    vegan: { re: /טבעונ/, he: "טבעוניות", one: "טבעוני", ok: p => /vegan/i.test(`${p.cuisine || ""} ${p.name || ""}`), q: "vegan restaurant" },
    veg: { re: /צמחונ/, he: "צמחוניות", one: "צמחוני", ok: p => !!p.veg || /vegetarian|vegan/i.test(`${p.cuisine || ""} ${p.name || ""}`), q: "vegetarian restaurant" } };
  const MEAL_KINDS = { breakfast: ["cafe", "bakery", "deli", "dessert", "restaurant", "market"], lunch: ["restaurant", "deli", "market", "cafe"], dinner: ["restaurant", "deli"], treat: ["dessert", "cafe", "bakery"] };
  const DIET_Q = /(?:(?:כל|לכל|בכל)\s+ה?(?:ארוחות|מסעדות|אוכל)[^.?!]{0,30}?(?:כשר|צמחונ|טבעונ))|(?:(?:כשר|צמחונ|טבעונ)\S*[^.?!]{0,25}?(?:בכל|לכל|כל)\s+ה?(?:ארוחות|מסעדות|טיול|ימים))|(?:רק\s+(?:אוכל|מסעדות|ארוחות|מקומות)\s+(?:כשר|צמחונ|טבעונ))/;
  const DIET_DO = /(?:תחליף|תחליפו|להחליף|תשנה|תשנו|לשנות|תעביר|תעבירו|להעביר|תסדר|תסדרו|לסדר|שיהיו|שיהיה|תדאג|תדאגו|רוצים|רוצה|צריכים|צריך|אוכלים|^\s*רק)/;
  function dietAll(t, text, inner) {
    const key = Object.keys(DIETS).find(k => DIETS[k].re.test(text)), D = DIETS[key];
    if (!inner) setPref(t, { k: key }); // "כל הארוחות כשרות": the next changes are kosher too
    const meals = t.days.flatMap((d, di) => d.stops.map((s, i) => ({ d, di, s, i }))).filter(x => MEAL_KINDS[x.s.meal]);
    const fine = [], kept = [], swapped = [], none = [], touched = new Set(), used = inTripNames(t), done = [];
    const before = JSON.stringify(t.days);
    for (const x of meals) {
      const s = x.d.stops[x.i];
      if (D.ok(s) || D.ok(placeOf(t, s) || {})) { fine.push(s.name); continue; }
      if (fixedStop(s) || s.asked) { kept.push(s.name); continue; }
      const kinds = MEAL_KINDS[s.meal], far = key === "kosher" ? 5 : 3;
      const p = (t.places || []).filter(p => U.hasXY(p) && D.ok(p) && kinds.includes(p.kind) && !used.has(p.name) && !used.has(p.id) && U.km(s, p) <= far)
        .map(p => ({ p, v: U.km(s, p) + kinds.indexOf(p.kind) * 0.3 - (p.q || 0) / 10 })).sort((a, b) => a.v - b.v)[0]?.p;
      if (!p) { none.push(`${s.mealHe || "ארוחה"} ב${x.d.label}`); continue; }
      const r = U.replaceAt(x.di, x.i, p); if (!r) continue;
      Object.assign(r.ns, { kosher: !!p.kosher, veg: !!p.veg }); delete r.ns._dietMiss;
      used.add(p.name); used.add(p.id); touched.add(x.d); swapped.push(`${s.name} ← ${p.name}`); done.push(p.name);
    }
    const find = U.act(`לחפש מסעדות ${D.one}ות בגוגל מפות`, () => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(D.q + " " + (t.cityEn || t.city))}`, "_blank", "noopener"));
    if (!swapped.length) {
      const say = !meals.length ? "אין עכשיו ארוחות במסלול להחליף." : none.length && !fine.length ? `ברשימות של ${t.city} לא מצאתי מקומות ${D.one}ים מסומנים קרוב למסלול, לכן לא החלפתי כלום. כדאי לחפש בגוגל מפות ולהוסיף מהחיפוש.`
        : `כל הארוחות במסלול כבר ${D.he}${none.length ? `, חוץ מ${list(none.slice(0, 3))}, שלא מצאתי להן חלופה ${D.one}ה קרובה` : ""}.${kept.length ? ` לא נגעתי ב${list(kept.slice(0, 3))} (הזמנה או שעה קבועה).` : ""}`;
      return { say, acts: none.length ? [find] : [], extra: none.length ? [find] : [], touched: [] };
    }
    for (const d of touched) { d.route = null; d.legs = null; U.planner.assignTimes(d); }
    const say = `החלפתי ${swapped.length === 1 ? "ארוחה אחת" : `${swapped.length} ארוחות`} למקומות ${D.one}ים, כל אחת ליד המקום שהיה: ${swapped.slice(0, 4).join("; ")}${swapped.length > 4 ? ` ועוד ${swapped.length - 4}` : ""}.`
      + (kept.length ? ` לא נגעתי ב${list(kept.slice(0, 3))}, כי יש שם הזמנה או שעה קבועה.` : "")
      + (none.length ? ` ל${list(none.slice(0, 3))} לא מצאתי חלופה ${D.one}ה קרובה ברשימות.` : "")
      + (key === "kosher" ? " כדאי לוודא את הכשרות מול המקום." : "");
    if (inner) return { say, touched: [...touched], extra: none.length ? [find] : [] };
    return bulkDone(t, before, say, [...touched], none.length ? [find] : []);
  }

  /* 2. a day for children: what does not suit them goes, family places of the city come in, meals and fixed hours stay */
  const KID = { zoo: 7, themepark: 7, park: 5, beach: 5, attraction: 3, view: 2, square: 1 };
  const BIG = ["zoo", "themepark", "beach"];
  const KIDS_Q = /(?:תבנה|תבנו|לבנות|תסדר|תסדרו|לסדר|תתכנן|לתכנן|תתאים|תתאימו|להתאים|תשנה|תשנו|לשנות|תהפוך|תהפכו|להפוך)[^.?!]{0,30}?(?:יום|היום|מחר)[^.?!]{0,30}?(?:ילד|משפח|קטנים|פעוט)/;
  function kidsDay(t, text) {
    const n = dayOfReq(t, text), d = t.days[n - 1]; if (!d) return null;
    const before = JSON.stringify(t.days), done = [], gone = [], kept = [];
    for (const s of [...d.stops]) {
      if (s.meal === "drinks") { d.stops.splice(d.stops.indexOf(s), 1); gone.push(s.name); continue; }
      if (s.meal || fixedStop(s)) continue;
      if (KID[s.kind] >= 2 || famous(t, s)) { kept.push(s); continue; }
      d.stops.splice(d.stops.indexOf(s), 1); gone.push(s.name);
    }
    const c = center(d) || (U.hasXY(t) ? t : null), used = inTripNames(t);
    const pool = c ? (t.places || []).filter(p => U.hasXY(p) && KID[p.kind] && !avoidKinds(t).has(p.kind) && !used.has(p.name) && !used.has(p.id) && !U.HOTEL_KINDS.includes(p.kind) && U.km(c, p) <= (BIG.includes(p.kind) ? 7 : 2.5))
      .map(p => ({ p, v: KID[p.kind] + (p.q || 0) / 4 + (p.fame || 0) / 25 - U.km(c, p) * 0.6 })).sort((a, b) => b.v - a.v) : [];
    // about four sights for a family day (a zoo or a theme park is half a day by itself), and at least one place just for them
    let room = 4 - kept.length - kept.filter(s => BIG.includes(s.kind)).length;
    const add = [], kidOnly = s => ["zoo", "themepark", "park", "beach"].includes(s.kind);
    if (!kept.some(kidOnly)) { const o = pool.find(o => kidOnly(o.p)); if (o) { add.push(o.p); room -= BIG.includes(o.p.kind) ? 2 : 1; } }
    for (const o of pool) { if (room <= 0 || add.length >= 4) break; if (add.includes(o.p) || (BIG.includes(o.p.kind) && add.some(p => BIG.includes(p.kind)))) continue; if (BIG.includes(o.p.kind) && room < 2) continue; add.push(o.p); room -= BIG.includes(o.p.kind) ? 2 : 1; }
    if (!add.length && !gone.length) return { say: `${d.label} כבר מתאים לילדים, ולא מצאתי ברשימות של ${t.city} מקומות למשפחה קרובים להוסיף.`, acts: [] };
    for (const p of add) d.stops.push(newStop(p));
    d.manualOrder = false; d.theme = "יום למשפחה";
    redo(d, done);
    const cut2 = done.filter(x => x.c === "x").map(x => x.n), added = add.map(p => p.name).filter(n => !cut2.includes(n));
    const fixed = d.stops.filter(s => fixedStop(s) && s.meal !== "hotel").map(s => s.name);
    const say = `בניתי מחדש את ${d.label} בשביל ילדים.${added.length ? ` הוספתי: ${list(added)}.` : ""}${[...gone, ...cut2.filter(n => !added.includes(n))].length ? ` הורדתי: ${list([...gone, ...cut2.filter(n => !added.includes(n))])}.` : ""}${kept.length ? ` השארתי את ${list(kept.filter(s => d.stops.includes(s)).map(s => s.name).slice(0, 3))}.` : ""} הארוחות${fixed.length ? " והשעות הקבועות" : ""} נשארו במקום.`;
    return bulkDone(t, before, say, [d]);
  }

  /* 2b. a new trip with children: the place just for them is often outside the walking area of the first build (Rome's
     zoo is 2.3 km out, so the first build never took it). Right after the build, the agent puts the best zoo or theme
     park of the city's lists (up to 8 km) into the day that is nearest to it, takes out the two weakest sights of that day
     to make room (never a famous one, a meal or a fixed hour), says what it did, and one tap undoes it. Teens only: a
     theme park. Nothing found, or the trip has one already: it says nothing. */
  function kidsFirst(t) {
    const ages = t.opts?.ages || [], small = ages.some(a => a === "kids" || a === "baby");
    if (!small && !ages.includes("teens")) return null;
    const ok = small ? ["zoo", "themepark"] : ["themepark"];
    if (t.days.some(d => d.stops.some(s => ok.includes(s.kind)))) return null;
    const used = inTripNames(t), no = avoidKinds(t), hub = U.hasXY(t) ? t : center(t.days[0] || { stops: [] });
    if (!hub) return null;
    const p = (t.places || []).filter(p => ok.includes(p.kind) && U.hasXY(p) && !no.has(p.kind) && !used.has(p.name) && !used.has(p.id) && U.km(hub, p) <= 8)
      .map(p => ({ p, v: (p.q || 0) + (p.fame || 0) / 10 - U.km(hub, p) * 0.8 })).sort((a, b) => b.v - a.v)[0]?.p;
    if (!p) return null;
    // the day nearest to it; the arrival and the last day are short, so they are used only for a trip of 1-2 days
    const n = t.days.length, idx = t.days.map((d, i) => i).filter(i => n < 3 || (i > 0 && i < n - 1));
    let di = idx[0], bk = Infinity;
    for (const i of idx) { const c = center(t.days[i]); const k = c ? U.km(c, p) : 99; if (k < bk) { bk = k; di = i; } }
    const d = t.days[di]; if (!d) return null;
    const before = JSON.stringify(t.days), done = [];
    const weak = d.stops.filter(s => !s.meal && !fixedStop(s) && !famous(t, s) && !["park", "beach"].includes(s.kind))
      .map(s => ({ s, v: (placeOf(t, s)?.fame || 0) / 10 + (placeOf(t, s)?.q || 0) })).sort((a, b) => a.v - b.v).slice(0, 2).map(x => x.s);
    for (const s of weak) d.stops.splice(d.stops.indexOf(s), 1);
    const z = newStop(p); z.signals = [...(z.signals || []), "בשביל הילדים"];
    d.stops.push(z); d.manualOrder = false;
    redo(d, done, new Set([z]));
    if (!d.stops.includes(z)) { t.days.splice(0, t.days.length, ...JSON.parse(before)); return null; }
    const gone = [...weak.map(s => s.name), ...done.filter(x => x.c === "x").map(x => x.n)];
    Object.assign(A, { undo: before, closed: false });
    setTimeout(() => { if (U.S.trip === t) finish(t, [d]); }, 0);
    const kind = p.kind === "zoo" ? "גן החיות" : "פארק השעשועים";
    return `בגלל שאתם עם ${small ? "ילדים" : "נוער"}, הכנסתי ל${d.label} את ${kind} ${p._he || p.name}${z.time ? ` (ב-${z.time})` : ""}, ${U.km(hub, p) >= 1 ? `כ-${U.km(hub, p).toFixed(1)} ק"מ ממרכז העיר` : "קרוב למרכז העיר"}: זה חצי יום בשבילם.${gone.length ? ` כדי לפנות זמן הורדתי: ${list(gone)}.` : ""} לא מתאים? "לבטל את השינוי" מחזיר את המסלול.`;
  }

  /* 3. one day less: the trip ends a day earlier; the must-sees of that day move to the days left */
  const SHORT_Q = /(?:(?:תקצר|תקצרו|לקצר|קצר)\s+(?:לי\s+|לנו\s+)?(?:את\s+)?ה?טיול)|(?:(?:תוריד|תורידו|להוריד|תמחק|תמחקו|למחוק|לוותר על)\s+(?:לי\s+|לנו\s+)?(?:את\s+)?(?:ה?יום\s*(?:\d|ה?אחרון|ה?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שביעי))|יום אחד))|(?:(?:נחזור|חוזרים|טסים|נטוס)\s+(?:הביתה\s+)?יום\s+(?:אחד\s+)?(?:קודם|מוקדם))|(?:יום\s+אחד\s+פחות)/;
  function dropDay(t, text, di0) {
    const n = t.days.length;
    if (n < 2) return { say: "הטיול כבר של יום אחד, אין יום להוריד.", acts: [] };
    const di = di0 != null ? di0 : (/(?:קצר|קודם|מוקדם|יום אחד|פחות)/.test(text) && !/יום\s*\d|ה?יום\s+ה?(?:ראשון|שני|שלישי|רביעי|חמישי|שישי|שביעי|אחרון)/.test(text) ? n : dayFromText(t, text) || n) - 1;
    const d = t.days[di], fixedIn = e => e.stops.filter(s => fixedStop(s) && s.meal !== "hotel");
    // the days after it move a date earlier: a fixed hour there (or in it) would land on the wrong date
    const stuck = t.days.slice(di).flatMap((e, k) => fixedIn(e).map(s => `${s.name} (${e.label})`));
    if (stuck.length) {
      let ok = -1; for (let j = n - 1; j >= 0 && !fixedIn(t.days[j]).length; j--) ok = j;
      const acts = ok >= 0 && ok !== di ? [U.act(`להוריד את ${t.days[n - 1].label} במקום`, () => { const r = dropDay(t, "", n - 1); U.S.chatLog.push({ r: "bot", t: r.say, acts: r.acts }); if (U.S.screen === "guide") U.rerenderKeepScroll(); })] : [];
      return { say: `לא הורדתי את ${d.label}: יש ${list(stuck.slice(0, 3))} בשעה קבועה או עם הזמנה, ואם יום יורד הם יזוזו לתאריך אחר.${acts.length ? ` אפשר להוריד את ${t.days[n - 1].label} במקום.` : ""}`, acts };
    }
    const before = JSON.stringify(t.days), done = [], touched = new Set();
    const keep = d.stops.filter(s => !s.meal && famous(t, s)).slice(0, 3), moved = [];
    t.days.splice(di, 1);
    for (const s of keep) {
      let bi = 0, bk = Infinity; t.days.forEach((e, i) => e.stops.forEach(x => { if (U.hasXY(x) && x.meal !== "hotel") { const k = U.km(x, s); if (k < bk) { bk = k; bi = i; } } }));
      const to = t.days[bi]; delete s.time; to.stops.push(s); to.manualOrder = false; touched.add(to); moved.push(s);
    }
    t.days.forEach((e, i) => { if (/^יום \d+$/.test(e.label || "")) e.label = `יום ${i + 1}`; });
    if (t.opts) t.opts.days = t.days.length;
    if ((U.S.day || 0) >= t.days.length) U.S.day = t.days.length - 1;
    for (const e of touched) redo(e, done, new Set(moved));
    const lost = done.filter(x => x.c === "x").map(x => x.n), stayed = moved.filter(s => t.days.some(e => e.stops.includes(s))).map(s => s.name);
    let end = ""; try { const x = new Date(U.tripDates(t).start); x.setDate(x.getDate() + t.days.length - 1); if (!isNaN(x)) end = x.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" }); } catch {}
    const say = `קיצרתי את הטיול ביום: עכשיו ${t.days.length === 1 ? "יום אחד" : `${t.days.length} ימים`}${end ? `, והיום האחרון הוא ${end}` : ""}.${stayed.length ? ` העברתי את ${list(stayed)} לימים שנשארו, כדי שלא תפספסו.` : ""}${lost.length ? ` כדי לפנות להם זמן הורדתי: ${list(lost)}.` : ""} אם הזמנתם מלון או טיסה, את השינוי עושים אצלם: מסע לא משנה הזמנות.`;
    return bulkDone(t, before, say, [...touched]);
  }

  /* 4. what they told us about themselves, kept in the trip (t.prefs) and used in every change after it: "אני לא אוכל בשר",
     "אנחנו שונאים תורים", "אנחנו לא אוהבים מוזיאונים", "קשה לנו ללכת הרבה". A statement by itself changes the trip at once
     (one tap undoes); inside a request it is noted and the request goes on. "מה אתה זוכר עלינו?" lists them, each with a
     button to forget it. Masa remembers only what they wrote; it never guesses things about them. */
  const PREFS = [
    { k: "kosher", diet: "כשר", he: "אוכלים רק כשר", re: /(?:(?:אוכל|אוכלת|אוכלים)\s+(?:רק\s+)?כשר|(?:שומר|שומרת|שומרים)\s+(?:על\s+)?כשרות|(?:אנחנו|אני)\s+כשרים?(?:\s|$|[.,!]))/, ai: "they eat only kosher: every meal you add or replace must be a place marked kosher" },
    { k: "vegan", diet: "טבעוני", he: "טבעונים", re: /(?:(?:אני|אנחנו|אנו)\s+(?:\S+\s+)?טבעונ\S*|לא\s+(?:אוכל|אוכלת|אוכלים)\s+(?:שום\s+)?(?:מוצרים\s+)?מן\s+החי)/, ai: "they are vegan: every meal you add or replace must be a place marked vegan" },
    { k: "veg", diet: "צמחוני", he: "לא אוכלים בשר", re: /(?:(?:אני|אנחנו|אנו)\s+(?:\S+\s+)?צמחונ\S*|לא\s+(?:אוכל|אוכלת|אוכלים)\s+(?:בשר|עוף|דגים\s+ובשר))/, ai: "they do not eat meat: every meal you add or replace must be a place marked veg or vegan" },
    { k: "queue", he: "לא אוהבים תורים", re: /(?:(?:שונא|שונאת|שונאים|לא\s+(?:כל\s+כך\s+)?(?:אוהב|אוהבת|אוהבים|סובל|סובלת|סובלים)|אין\s+(?:לי|לנו)\s+(?:כוח|סבלנות)(?:\s+ל)?)\s*(?:ל?עמוד\s+ב)?תורים|לא\s+(?:רוצה|רוצים)\s+לעמוד\s+בתור\S*|בלי\s+תורים)/, ai: "they hate queues: prefer places without long lines, put famous sights at opening time, and tell them to take a ticket with an entry time" },
    { k: "walk", he: "קשה ללכת הרבה", re: /(?:קשה\s+(?:לי|לנו|לה|לו)\s+ללכת|לא\s+(?:יכול|יכולה|יכולים)\s+ללכת\s+הרבה|לא\s+(?:אוהב|אוהבת|אוהבים)\s+ללכת\s+הרבה|(?:עם|בכיסא|יש\s+לנו)\s+(?:עגלה|כיסא\s+גלגלים))/, ai: "walking is hard for them: short walks, places close together, rests" }];
  const AVOID = [
    { k: "museum", re: /מוזיאונ/, he: "מוזיאונים", en: "museums", kinds: ["museum"] },
    { k: "gallery", re: /גלרי/, he: "גלריות", en: "galleries", kinds: ["gallery"] },
    { k: "church", re: /כנסי/, he: "כנסיות", en: "churches", kinds: ["church"] },
    { k: "shop", re: /(?:קניות|קניונ|שופינג)/, he: "קניות", en: "shopping", kinds: ["mall", "shop", "store"] },
    { k: "night", re: /(?:ברים|פאבים|מועדונ|חיי\s+לילה)/, he: "ברים ומועדונים", en: "bars and clubs", kinds: ["bar", "club"] }];
  const AV_DONT = /(?:לא\s+(?:כל\s+כך\s+|ממש\s+)?(?:אוהב|אוהבת|אוהבים|מתחבר|מתחברת|מתחברים|סובל|סובלת|סובלים)|שונא|שונאת|שונאים)\s+([^.,!?]{2,50})/g;
  const AV_NONE = /(?:בלי|לא\s+(?:רוצה|רוצים))\s+(?:עוד\s+|יותר\s+)?([^.,!?]{2,40}?)\s*(?:בכלל|בכל\s+הטיול)/g;
  const ASKING = /\?|(?:^|\s)(?:איפה|איך|האם|אפשר|כמה|מתי|למה|יש\s+(?:פה|כאן|באזור|ליד))(?:\s|$)/;
  const SELF = /(?:^|\s)(?:אני|אנחנו|אנו)(?:\s|$)/;
  const REQ = /(?:\?|(?:^|\s)(?:ת|ל)(?:וסי|חלי|מצא|זמי|סדר|בנה|בנו|וריד|עביר|כניס|שנה|שנו|ציע|מלי|קצר|שבץ|עשה|הוסי|החלי|הזמי|הוריד|העביר|הכניס|שבץ)\S*|(?:^|\s)(?:איפה|איך|מה|כמה|מתי)\s)/;
  const prefsOf = t => (Array.isArray(t.prefs) ? t.prefs : []).filter(p => p && p.k);
  const avoidKinds = t => new Set(prefsOf(t).flatMap(p => Array.isArray(p.kinds) ? p.kinds : []));
  const OPT_DIET = { "כשר": "kosher", "צמחוני": "veg", "טבעוני": "vegan" };
  const dietKey = t => (prefsOf(t).find(p => DIETS[p.k]) || {}).k || OPT_DIET[t.opts?.diet] || null;
  // a place they told us they do not want: a kind they do not like (unless they ask for it now), or food not of their diet
  function unwanted(t, p, text = "", soft = false) {
    if (avoidKinds(t).has(p.kind) && !AVOID.some(a => a.kinds.includes(p.kind) && a.re.test(String(text)))) return true;
    const dk = dietKey(t);
    return !soft && !!dk && FOOD.includes(p.kind) && p.kind !== "market" && !DIETS[dk].ok(p);
  }
  function setPref(t, p) {
    const P = PREFS.find(x => x.k === p.k), diet = P?.diet;
    if (!P && !p.kinds) return false;
    const had = prefsOf(t).some(x => x.k === p.k);
    t.prefs = prefsOf(t).filter(x => x.k !== p.k && !(diet && DIETS[x.k]));
    t.prefs.push(P ? { k: P.k, he: P.he } : { k: p.k, he: p.he, kinds: p.kinds.slice(0, 6) });
    t.prefs = t.prefs.slice(-12);
    if (diet) t.opts = Object.assign(t.opts || {}, { diet });
    U.saveEdit();
    return !had;
  }
  function prefsLine(t) {
    const P = prefsOf(t), dk = dietKey(t), out = P.map(p => PREFS.find(x => x.k === p.k)?.ai || (p.kinds ? `they do not like ${AVOID.find(a => a.k === p.k.replace(/^no:/, ""))?.en || p.kinds.join("/")}: never add them unless they ask` : "")).filter(Boolean);
    if (dk && !P.some(p => DIETS[p.k])) out.unshift(PREFS.find(x => x.k === dk).ai);
    return out.length ? ` What they told you about themselves (keep to it in every change; never add something against it unless they ask now): ${out.join("; ")}.` : "";
  }
  // what in their words is about themselves (nothing when they only ask a question about other people's food or places)
  function learnable(text) {
    const q = String(text || ""), got = [];
    if (ASKING.test(q) && !SELF.test(q)) return { got, rest: q };
    let rest = q;
    for (const P of PREFS) { const m = P.re.exec(q); if (!m || (P.diet && got.some(g => g.diet))) continue; got.push({ k: P.k, he: P.he, diet: P.diet }); rest = rest.replace(m[0], " "); }
    for (const R of [AV_DONT, AV_NONE]) for (const m of q.matchAll(R)) {
      const hit = AVOID.filter(a => a.re.test(m[1]));
      for (const a of hit) if (!got.some(g => g.k === "no:" + a.k)) got.push({ k: "no:" + a.k, he: `לא אוהבים ${a.he}`, kinds: a.kinds });
      if (hit.length) rest = rest.replace(m[0], " ");
    }
    return { got, rest };
  }
  function learn(t, text) {
    const { got, rest } = learnable(text);
    const fresh = got.filter(g => setPref(t, g));
    return { got: fresh, pure: !!got.length && !REQ.test(rest) };
  }
  // the stops of the kinds they do not like: each one becomes a sight of another kind near it, or goes (meals, bookings,
  // fixed hours and stops they asked for stay)
  const SIGHTS = ["sight", "view", "attraction", "square", "park", "bridge", "church", "museum", "gallery", "street", "market"];
  function dropKinds(t, kinds) {
    const used = inTripNames(t), av = avoidKinds(t), swapped = [], gone = [], kept = [], touched = new Set();
    t.days.forEach((d, di) => [...d.stops].forEach(s => {
      if (!kinds.includes(s.kind) || s.meal) return;
      if (fixedStop(s) || s.asked) { kept.push(s.name); return; }
      const p = (t.places || []).filter(p => U.hasXY(p) && U.hasXY(s) && SIGHTS.includes(p.kind) && !av.has(p.kind) && ![p.name, p.id, p.local, p._he].some(n => n && used.has(n)) && U.km(s, p) <= 1.5
        && !t.days.some(e => e.stops.some(x => U.hasXY(x) && U.km(x, p) < 0.06)))
        .sort((a, b) => (b.q || 0) + (b.fame || 0) / 20 - U.km(s, b) * 2 - ((a.q || 0) + (a.fame || 0) / 20 - U.km(s, a) * 2))[0];
      const i = d.stops.indexOf(s);
      if (p && U.replaceAt(di, i, p)) { [p.name, p.id, p.local, p._he].forEach(n => n && used.add(n)); swapped.push(`${s.name} ← ${p.name}`); }
      else { d.stops.splice(i, 1); gone.push(s.name); }
      touched.add(d);
    }));
    for (const d of touched) { d.route = null; d.legs = null; U.planner.assignTimes(d); }
    return { swapped, gone, kept, touched: [...touched] };
  }
  // the stops that usually have a long line (a ticket to book ahead), each with its button
  function queueTip(t) {
    const all = t.days.flatMap(d => d.stops).filter(s => !s.meal && !s.booked && s.booking?.needed && !FOOD.includes(s.kind)).sort((a, b) => (b.early ? 1 : 0) - (a.early ? 1 : 0)).slice(0, 3);
    if (!all.length) return { say: "במסלול אין עכשיו מקום שצריך בו כרטיס מראש. כשאוסיף מקומות, אעדיף כאלה בלי תור.", acts: [] };
    const acts = all.slice(0, 2).map(s => {
      const u = U.safeUrl(s.booking.url) || `https://www.google.com/search?q=${encodeURIComponent(s.booking.query || `${s.local || s.name} ${t.cityEn || t.city} timed entry tickets`)}`;
      return U.act(`כרטיס עם שעת כניסה: ${cut(s.name)}`, then(() => window.open(u, "_blank", "noopener"), t, { n: s.name, s }));
    });
    return { say: `${/^[\u0590-\u05ff]/.test(all[0].name) ? "ב" : "ב-"}${list(all.map(s => `${s.name}${when(t, s)}`))} יש בדרך כלל תור. הכי טוב: כרטיס מראש עם שעת כניסה, ולהגיע בשעת הפתיחה.`, acts };
  }
  /* "we hate queues", in practice: in each day the best-known place with a line (a ticket to book ahead) becomes the first
     sight of the day, at its opening hour on that date (by its hours; unknown hours: 09:00), and the day starts a little
     earlier for it (not before 07:00, at most 90 minutes earlier; never a late landing day). A booking, a fixed hour, a
     free tour or a stop with an appointment stays as it is. Returns what moved; the caller says it and offers to undo. */
  function openingOn(t, di, s) {
    let dt = null; try { dt = new Date(U.tripDates(t).start); dt.setDate(dt.getDate() + di); } catch {}
    if (!dt || isNaN(dt) || !s.hours) return { m: 540, known: false };
    let seen = false;
    for (let m = 360; m <= 840; m += 15) {
      const o = U.planner.isOpen(s.hours, new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), Math.floor(m / 60), m % 60));
      if (o === true) return m <= 420 ? null : { m, known: true }; // open from early morning: no line at the door to beat
      if (o === false) seen = true;
    }
    if (seen) return null; // closed all morning that day: not this day
    // hours in words ("open daily, ... 08:30-19:15"): the earliest opening written there
    const st = [...String(s.hours).matchAll(/(\d{1,2})[:.](\d{2})\s*[-–]\s*\d{1,2}[:.]\d{2}/g)].map(x => +x[1] * 60 + +x[2]).filter(m => m >= 420 && m <= 720);
    return st.length ? { m: Math.min(...st), known: true } : { m: 540, known: false };
  }
  function queueEarly(t) {
    const moved = [], touched = [], done = [];
    t.days.forEach((d, di) => {
      if ((d.startMin || 540) > 600 || d.biz) return;
      const q = d.stops.filter(s => !s.meal && !FOOD.includes(s.kind) && s.booking?.needed && !fixedStop(s) && famous(t, s) && U.hasXY(s))
        .sort((a, b) => (placeOf(t, b)?.fame || 0) + (b.must ? 100 : 0) - (placeOf(t, a)?.fame || 0) - (a.must ? 100 : 0))[0];
      if (!q) return;
      const op = openingOn(t, di, q);
      if (!op) return;
      const target = Math.max(op.m, 450), arr = () => { const m = /^(\d{1,2}):(\d{2})$/.exec(q.time || ""); return m ? +m[1] * 60 + +m[2] : null; };
      const firstAct = d.stops.find(s => !s.meal);
      if (firstAct === q && arr() != null && arr() >= target && arr() <= target + 30) return; // already there at opening
      const keep = { stops: d.stops.slice(), startMin: d.startMin, manualOrder: d.manualOrder, times: d.stops.map(s => s.time) };
      const orig = d.startMin || 540, rest = d.stops.filter(s => s !== q), head = rest.filter(s => s.meal === "hotel" || s.meal === "breakfast");
      d.stops = [...head, q, ...rest.filter(s => !head.includes(s))]; d.manualOrder = true;
      for (let n = 0; n < 5; n++) {
        U.planner.assignTimes(d);
        const a = arr(); if (a == null || (a >= target && a <= target + 15) || n === 4) break;
        d.startMin = Math.min(660, Math.max(420, orig - 90, Math.round(((d.startMin || 540) - (a - target)) / 15) * 15));
      }
      const a = arr();
      if (a == null || a < target || a > target + 30) { Object.assign(d, { stops: keep.stops, startMin: keep.startMin, manualOrder: keep.manualOrder }); d.stops.forEach((s, i) => { s.time = keep.times[i]; }); return; }
      if (!/לפני התורים/.test(q.tip || "")) q.tip = `מגיעים בשעת הפתיחה, לפני התורים.${q.tip ? " " + q.tip : ""}`;
      q.early = 1; d.route = null; d.legs = null; trimLate(d, done, new Set([q]));
      moved.push({ name: q.name, label: d.label, time: q.time, known: op.known, earlier: (d.startMin || 540) < orig ? fmtHM(d.startMin) : "" }); touched.push(d);
    });
    return { moved, touched, gone: done.filter(x => x.c === "x" || x.c === "-").map(x => x.n) };
  }
  const QUEUE_DO = /(?:(?:תעביר|תעבירו|להעביר|תשים|תשימו|לשים|תסדר|תסדרו|לסדר|תזיז|תזיזו|להזיז)[^.?!]{0,50}(?:ל?שעת\s+ה?פתיחה|לפני\s+ה?תורים))|(?:(?:להגיע|נגיע|שנגיע|מגיעים)\s+(?:ל[^\s]+\s+)?לפני\s+ה?תורים)/;
  function queueSay(r) {
    if (!r.moved.length) return "";
    const m = r.moved.map(x => `${x.name} ב${x.label} (${x.time})`);
    const early = r.moved.filter(x => x.earlier).map(x => `${x.label} ב-${x.earlier}`);
    return `כדי לעקוף את התורים העברתי לתחילת היום, סמוך לשעת הפתיחה: ${list(m)}.${r.moved.some(x => !x.known) ? " איפה שלא ידועות שעות הפתיחה שמתי 09:00, כדאי לבדוק באתר." : ""}${early.length ? ` בשביל זה היום מתחיל מוקדם יותר: ${list(early)}.` : ""}${r.gone.length ? ` כדי שהיום לא ייגמר מאוחר הורדתי: ${list(r.gone)}.` : ""}`;
  }
  function queueAll(t) {
    const before = JSON.stringify(t.days), r = queueEarly(t), tip = queueTip(t);
    if (!r.moved.length) return { say: tip.acts.length ? `המקומות עם התור כבר בשעת הפתיחה, או שאין להם זמן מוקדם יותר באותו יום. ${tip.say}` : tip.say, acts: tip.acts };
    return bulkDone(t, before, `${queueSay(r)} ${tip.acts.length ? "והכי בטוח: כרטיס מראש עם שעת כניסה." : ""}`.trim(), r.touched, tip.acts);
  }
  // a statement about themselves, by itself: the trip changes to fit it now (on the device, also offline)
  function fitPrefs(t, got) {
    const has = k => got.find(g => g.k === k || (k === "diet" && g.diet)), only = k => got.every(g => g.k === k);
    if (only("walk") && U.ai.enabled() && navigator.onLine !== false) return null; // the smart guide makes the days lighter
    const before = JSON.stringify(t.days), says = [], extra = [], touched = new Set();
    const d = has("diet");
    if (d) {
      const r = dietAll(t, DIETS[d.k].he, true);
      if (/^אין עכשיו ארוחות/.test(r.say)) says.push("כל ארוחה שאוסיף תהיה כזאת.");
      else says.push(r.say);
      (r.touched || []).forEach(x => touched.add(x)); extra.push(...(r.extra || []));
    }
    const av = got.filter(g => g.kinds);
    if (av.length) {
      const r = dropKinds(t, av.flatMap(g => g.kinds)), what = list(av.map(g => g.he.replace(/^לא אוהבים /, "")));
      r.touched.forEach(x => touched.add(x));
      says.push(r.swapped.length || r.gone.length ? `${r.swapped.length ? `החלפתי: ${r.swapped.slice(0, 4).join("; ")}${r.swapped.length > 4 ? ` ועוד ${r.swapped.length - 4}` : ""}.` : ""}${r.gone.length ? ` הורדתי: ${list(r.gone.slice(0, 4))}.` : ""}${r.kept.length ? ` לא נגעתי ב${list(r.kept.slice(0, 3))} (ביקשתם אותו, או שיש הזמנה או שעה קבועה).` : ""}`.trim()
        : r.kept.length ? `לא נגעתי ב${list(r.kept.slice(0, 3))}, כי ביקשתם אותו או שיש הזמנה או שעה קבועה.` : `אין עכשיו ${what} במסלול, ולא אוסיף.`);
    }
    if (has("queue")) { const r = queueEarly(t), q = queueTip(t); r.touched.forEach(x => touched.add(x)); if (r.moved.length) says.push(queueSay(r)); says.push(r.moved.length && q.acts.length ? "והכי בטוח: כרטיס מראש עם שעת כניסה." : q.say); extra.push(...q.acts); }
    if (has("walk")) {
      const heavy = t.days.map((e, i) => ({ i, k: walk(e) })).sort((a, b) => b.k - a.k)[0];
      if (heavy && heavy.k > 4) { const txt = `פחות הליכה ב${t.days[heavy.i].label}`; says.push(`${t.days[heavy.i].label} הוא היום עם הכי הרבה הליכה (${heavy.k.toFixed(1)} ק"מ).`); extra.push(U.act(txt, async () => { await ask(t, txt); if (U.S.screen === "guide") U.rerenderKeepScroll(); })); }
    }
    const say = `רשמתי: ${list(got.map(g => g.he))}. מעכשיו כל שינוי יתאים לזה. ${says.join(" ")}`.trim();
    if (touched.size) return bulkDone(t, before, say, [...touched], extra.slice(0, 3));
    Object.assign(A, { say, acts: extra.slice(0, 2), undo: null, closed: false }); refresh();
    return { say, acts: extra.slice(0, 3) };
  }
  const MEM_Q = /(?:מה\s+(?:אתה|את)\s+(?:זוכר|זוכרת|יודע|יודעת)\s+(?:עלינו|עליי|עלי)|מה\s+רשמת|מה\s+אתה\s+זוכר|ההעדפות\s+שלנו|מה\s+ביקשנו\s+שתזכור)/;
  function memory(t) {
    const P = prefsOf(t).slice(), dk = dietKey(t);
    if (dk && !P.some(p => DIETS[p.k])) P.unshift({ k: dk, he: PREFS.find(x => x.k === dk).he });
    if (!P.length) return { say: "עוד לא סיפרתם לי משהו לזכור. אפשר לכתוב למשל \"אנחנו לא אוכלים בשר\" או \"אנחנו שונאים תורים\", ומעכשיו כל שינוי יתאים לזה.", acts: [] };
    return { say: `מה שסיפרתם לי, ואני שומר עליו בכל שינוי:\n${P.map(p => `- ${p.he}`).join("\n")}`, acts: P.slice(0, 4).map(p => U.act(`לשכוח: ${p.he}`, () => forget(t, p))), keep: true };
  }
  function forget(t, p) {
    t.prefs = prefsOf(t).filter(x => x.k !== p.k);
    if (DIETS[p.k] && t.opts) t.opts.diet = "הכול";
    U.saveEdit();
    tell(t, `שכחתי: ${p.he}. המסלול נשאר כמו שהוא, ומהשינוי הבא זה כבר לא ישפיע.`, []);
  }
  function bulk(t, text) {
    const q = String(text || "");
    if (DIET_Q.test(q) && DIET_DO.test(q)) return dietAll(t, q);
    if (KIDS_Q.test(q)) return kidsDay(t, q);
    if (SHORT_Q.test(q)) return dropDay(t, q);
    if (QUEUE_DO.test(q)) return queueAll(t);
    return null;
  }
  const hm = x => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(x || "").trim()) || /^(\d{1,2})$/.exec(String(x || "").trim()); return m && +m[1] < 24 ? +m[1] * 60 + (+m[2] || 0) : null; };
  const fmtHM = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const clean = x => String(x || "").replace(/[<>`"]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);

  /* the place of each appointment, found by its address or name near the city (before the changes are made) */
  async function locate(t, actions, cands) {
    for (const a of (Array.isArray(actions) ? actions : []).filter(a => a?.do === "appt")) {
      const pm = /^p(\d+)$/.exec(String(a.place || "")), v = pm ? cands[+pm[1] - 1] : null;
      if (v && U.hasXY(v)) { a.venue = v; a.loc = { name: v.name, local: v.local, lat: v.lat, lng: v.lng, address: v.address || "" }; continue; }
      const w = clean(a.where);
      if (!w) continue;
      const inList = [...t.days.flatMap(d => d.stops), ...cands].find(p => U.hasXY(p) && [p.name, p.local].some(n => n && n.toLowerCase() === w.toLowerCase()));
      if (inList) { a.loc = { name: inList.name, local: inList.local, lat: inList.lat, lng: inList.lng, address: inList.address || "" }; continue; }
      const r = await U.svc.searchPlace(w, t.lat, t.lng, t.cityEn || t.city).catch(() => []);
      if (r?.[0]) a.loc = r[0];
      else a.missing = w;
    }
  }

  /* a reservation request in the restaurant's own language, to send on WhatsApp (the traveler checks it and sends) */
  const phoneOf = v => { const p = String(v.phone || "").split(/[;,]/)[0].trim(); return p ? (p.startsWith("+") ? "+" : "") + p.replace(/\D/g, "") : ""; };
  const RESERVE = {
    he: ["בעברית", "שלום! אשמח להזמין שולחן ל-{n} אנשים ב{date} בשעה {time}.", "על שם {name}.", "תודה!"],
    en: ["באנגלית", "Hello! I would like to reserve a table for {n} on {date} at {time}.", "The name is {name}.", "Thank you!"],
    it: ["באיטלקית", "Buongiorno! Vorrei prenotare un tavolo per {n} persone {date} alle {time}.", "A nome di {name}.", "Grazie mille!"],
    fr: ["בצרפתית", "Bonjour ! Je voudrais réserver une table pour {n} personnes le {date} à {time}.", "Au nom de {name}.", "Merci beaucoup !"],
    es: ["בספרדית", "¡Hola! Quisiera reservar una mesa para {n} personas el {date} a las {time}.", "A nombre de {name}.", "¡Muchas gracias!"],
    de: ["בגרמנית", "Guten Tag! Ich möchte gerne einen Tisch für {n} Personen am {date} um {time} Uhr reservieren.", "Auf den Namen {name}.", "Vielen Dank!"],
    pt: ["בפורטוגזית", "Olá! Gostaria de reservar uma mesa para {n} pessoas para {date}, às {time}.", "Em nome de {name}.", "Muito obrigado!"],
    nl: ["בהולנדית", "Hallo! Ik wil graag een tafel reserveren voor {n} personen op {date} om {time}.", "Op naam van {name}.", "Hartelijk dank!"],
    el: ["ביוונית", "Γεια σας! Θα ήθελα να κλείσω ένα τραπέζι για {n} άτομα την {date} στις {time}.", "Στο όνομα {name}.", "Ευχαριστώ πολύ!"]
  };
  const LANG_OF = { il: "he", it: "it", sm: "it", va: "it", fr: "fr", be: "fr", lu: "fr", mc: "fr", es: "es", mx: "es", ar: "es", cl: "es", co: "es", pe: "es", cr: "es",
    de: "de", at: "de", ch: "de", pt: "pt", br: "pt", nl: "nl", gr: "el", cy: "el" };
  function reserveText(t, b) {
    const lang = LANG_OF[String(t.cc || "").toLowerCase()] || "en", L = RESERVE[lang];
    let date = `day ${b.di + 1}`;
    try { const x = new Date(U.tripDates(t).start); x.setDate(x.getDate() + b.di); if (!isNaN(x)) date = x.toLocaleDateString(lang === "he" ? "he-IL" : lang, { weekday: "long", day: "numeric", month: "long" }); } catch {}
    const name = (window.Masa?.cloud?.state?.user?.fullName || "").replace(/[<>]/g, "").trim();
    const n = lang === "en" ? (b.party === 1 ? "1 person" : `${b.party} people`) : String(b.party);
    const text = [L[1], name ? L[2] : "", L[3]].filter(Boolean).join(" ").replace("{n}", n).replace("{date}", date).replace("{time}", fmtHM(b.at)).replace("{name}", name);
    return { text, lang, he: L[0] };
  }

  /* the appointments and reminders it just added, as a calendar file for the phone */
  function calendar(t, items) {
    const start = new Date(U.tripDates(t).start), pad = n => String(n).padStart(2, "0"), tz = t.tz || "";
    const esc = x => String(x || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, " ");
    const dt = x => `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}T${pad(x.getHours())}${pad(x.getMinutes())}00`;
    const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Masa//Agent//HE"];
    items.forEach((c, i) => {
      const day = c.date ? new Date(c.date + "T00:00") : new Date(start.getTime() + Math.max(-1, c.day) * 864e5);
      const a = new Date(day); a.setHours(Math.floor(c.at / 60), c.at % 60, 0, 0);
      const b = new Date(a.getTime() + c.mins * 60000);
      L.push("BEGIN:VEVENT", `UID:masa-agent-${t.id}-${Date.now()}-${i}@masa`, `DTSTAMP:${dt(new Date())}`,
        tz && !c.remind ? `DTSTART;TZID=${tz}:${dt(a)}` : `DTSTART:${dt(a)}`, tz && !c.remind ? `DTEND;TZID=${tz}:${dt(b)}` : `DTEND:${dt(b)}`,
        `SUMMARY:${esc(c.title)}`, ...(c.where ? [`LOCATION:${esc(c.where)}`] : []),
        "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(c.title)}`, `TRIGGER:${c.remind ? "PT0M" : "-PT30M"}`, "END:VALARM", "END:VEVENT");
    });
    L.push("END:VCALENDAR");
    const blob = new Blob([L.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    const el = document.createElement("a"); el.href = URL.createObjectURL(blob); el.download = "masa-reminder.ics";
    document.body.append(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(el.href), 4000);
    U.toast("הקובץ ירד. פותחים אותו, וזה נכנס ליומן");
  }

  /* what changed, in plain words, when the guide did not say it */
  function describe(done) {
    const by = c => done.filter(x => x.c === c).map(x => x.n);
    const parts = [[by("-"), "הורדתי"], [by("+"), "הוספתי"], [by(">"), "העברתי ליום אחר"], [by("~"), "החלפתי ל"], [by("@"), "הכנסתי למסלול את"], [by("!"), "אזכיר לכם:"]].filter(([l]) => l.length).map(([l, w]) => `${w}${w.endsWith("ל") ? "" : ": "}${l.join(", ")}`);
    return parts.join(". ") + ".";
  }
  function finish(t, touched) {
    U.saveEdit(); U.renderMap(); refresh();
    for (const d of touched) U.planner.computeRoute(d).then(() => { if (U.S.trip === t) { U.renderMap(); refresh(); } }).catch(() => {});
  }

  /* from the bar on the route: the answer shows above the bar, and goes into the agent's conversation too */
  async function ask(t, text) {
    if (A.busy || !text) return;
    const r = await run(t, text);
    if (!r) return;
    U.S.chatLog.push({ r: "me", t: text }, { r: "bot", t: r.say, acts: r.acts || [] });
  }
  /* the change itself; the agent screen calls it too. Returns {say, acts} (acts: buttons, like "undo") */
  async function run(t, text) {
    if (A.busy || !text) return null;
    if (t.source !== "sample") {
      let L = { got: [] }; try { L = learn(t, text); } catch {}
      if (L.got.length && L.pure) { const r = fitPrefs(t, L.got); if (r) return r; }
      if (L.got.length) {
        const r = await run1(t, text), note = `רשמתי: ${list(L.got.map(g => g.he))}, ואזכור את זה בכל שינוי.`;
        if (r) { r.say = `${note} ${r.say || ""}`.trim(); A.say = r.say; refresh(); }
        return r;
      }
    }
    return run1(t, text);
  }
  async function run1(t, text) {
    if (A.busy || !text) return null;
    A.closed = false;
    const q = quick(t, text);
    if (q) { Object.assign(A, { say: q.say, acts: q.acts, undo: q.keep ? A.undo : null }); refresh(); return q; }
    if (!U.ai.enabled()) {
      // without the smart guide: the guide's answers on the device (remove, replace, a lighter day, food near by…)
      let r = null; try { r = U.localAnswer(text); } catch {}
      Object.assign(A, { say: r ? r.text : "בלי המדריך החכם אפשר לבקש: יום רגוע יותר, להוריד או להחליף תחנה, איפה לאכול קרוב, מה עושים בערב. או לשנות ידנית בכפתור 'לשנות את היום'.", acts: r?.acts || null, undo: null });
      refresh(); return { say: A.say, acts: A.acts };
    }
    const before = JSON.stringify(t.days);
    A.busy = true; A.acts = null; refresh();
    U.track("guide_ai", t.slug || t.cityEn, 2);
    try {
      const cands = candidates(t, text), snapshot = t.days.map(d => d.stops.map(x => x.name));
      // a slow answer (the guide server tries up to three models): after 25 seconds the device answers instead
      const j = await Promise.race([U.ai.structured(SYSTEM, prompt(t, text, cands), SHAPE),
        new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("slow"), { code: "shared_quota" })), 25000))]);
      if (U.S.trip !== t) { A.busy = false; return null; }
      // some models answer with the list of changes only: take it as the changes
      const r = Array.isArray(j) ? { actions: j } : j || {};
      await locate(t, r.actions, cands);
      if (U.S.trip !== t) { A.busy = false; return null; }
      const { touched, done, cal, book, visit } = apply(t, r.actions, cands, text);
      const missing = (r.actions || []).filter(a => a?.missing).map(a => a.missing);
      const chips = (Array.isArray(r.chips) ? r.chips : []).map(c => String(c || "").replace(/<[^>]*>/g, "").replace(/[<>"`]/g, "").trim().slice(0, 34)).filter(Boolean).slice(0, 3);
      const idName = id => { const m = /^s(\d+)\.(\d+)$/.exec(id); if (m) return snapshot[+m[1] - 1]?.[+m[2] - 1] || ""; const k = /^p(\d+)$/.exec(id); return k ? cands[+k[1] - 1]?.name || "" : ""; };
      let say = String(r.say || "").replace(/[<>`]/g, "").replace(/\b([sp]\d+(?:\.\d+)?)\b/g, (x, id) => idName(id))
        .replace(/[^\u0000-\u024F\u0590-\u05FF\u2000-\u206F\u20AA]/gu, "").replace(/\s{2,}/g, " ").replace(/\s+([.,])/g, "$1").trim().slice(0, 400);
      // it said it changed something but nothing it gave could be done: say that honestly
      if (!done.length && /(הוספ|הסר|הורד|העבר|החלפ|שינית|עדכנ|הכנסתי|אזכיר)/.test(say)) say = "";
      // a table it chose is not booked yet: never let the answer say otherwise
      if (book.length && /(הזמנתי|שמרתי שולחן|סגרתי|השולחן מוזמן|הזמנה בוצעה)/.test(say)) say = `שיבצתי את ${book[0].v.name} במסלול. כדי לשמור שולחן, לוחצים על הכפתור.`;
      // a tour or a free entry it put in the day is not registered yet either
      if (visit.length && /(רשמתי אתכם|נרשמתי|נרשמתם|ההרשמה בוצעה|שמרתי לכם מקום|הזמנתי)/.test(say)) say = `הכנסתי את ${visit[0].tour ? "סיור ההליכה החינמי" : visit[0].v.name} למסלול. כדי להירשם, לוחצים על הכפתור.`;
      const freed = done.filter(x => x.c === "x").map(x => x.n);
      if (freed.length) say = `${say} כדי לפנות זמן${visit.some(x => x.tour) ? "" : " לפגישה"}, הורדתי: ${freed.join(", ")}.`.trim();
      if (missing.length) say = `${say ? say + " " : ""}לא מצאתי את הכתובת "${missing[0]}". כתבו כתובת מלאה (רחוב ומספר) ואכניס את זה למסלול.`.trim();
      Object.assign(A, { say: say || (done.length ? describe(done) : "לא מצאתי מה לשנות. נסו לכתוב את זה אחרת, או לשאול על מקום מסוים."), chips: chips.length ? chips : startChips(t).filter(c => c !== text), undo: done.length ? before : null });
      A.busy = false;
      const calAct = cal.length ? U.act("להוסיף ליומן בטלפון", () => calendar(t, cal)) : null;
      if (calAct) A.acts = [calAct];
      if (done.length) { finish(t, touched); U.toast("המסלול עודכן"); } else refresh();
      const acts = done.length ? [U.act("לבטל את השינוי", () => undo(U.S.trip))] : [];
      if (calAct) acts.unshift(calAct);
      const open = u => () => window.open(u, "_blank", "noopener");
      for (const b of book.slice(0, 2).reverse()) {
        const v = b.v, site = U.safeUrl(v.website), num = phoneOf(v), tel = num ? `tel:${num}` : "", msg = reserveText(t, b);
        const btns = [];
        // a ready message in the restaurant's language: they check it and press send (Masa never books by itself)
        const go = u => then(open(u), t, { n: v.name, s: b.s, id: v.id });
        if (num.startsWith("+")) btns.push(U.act(`לשלוח ל-${v.name} הודעת הזמנה בוואטסאפ`, go(`https://wa.me/${num.slice(1)}?text=${encodeURIComponent(msg.text)}`)));
        btns.push(site ? U.act(`להזמין באתר של ${v.name}`, go(v.website)) : tel ? U.act(`להתקשר ל-${v.name} ולהזמין`, go(tel))
          : U.act(`${v.name} בגוגל מפות (שם אפשר להזמין)`, go(U.gmPlace(v))));
        acts.unshift(...btns);
        if (num.startsWith("+") && !/הודעת הזמנה|הודעה מוכנה/.test(A.say)) A.say = `${A.say} הכנתי הודעת הזמנה ${msg.he} לוואטסאפ: לוחצים, בודקים ושולחים.`.trim();
      }
      if (visit.length) { const va = visitActs(t, visit); acts.unshift(...va); A.acts = [...va, ...(A.acts || [])].slice(0, 2); }
      if (book.length && !A.acts?.length) A.acts = acts.slice(0, Math.min(2, book.length + 1));
      if (!done.length && say) acts.push(...options(say, t));
      return { say: A.say, acts };
    } catch (e) {
      // the smart guide is busy or offline: the guide's answers on the device still work for the common changes
      A.busy = false;
      if (TOUR_Q.test(String(text)) && U.S.trip === t) { const k = tourNow(t, String(text)); if (k) return k; }
      let r = null; try { r = U.localAnswer(text); } catch {}
      Object.assign(A, { busy: false, say: r ? r.text : U.ai.errText(e.code), acts: r?.acts || null, undo: null }); refresh();
      return { say: A.say, acts: A.acts };
    }
  }

  function undo(t) {
    if (!A.undo) return;
    const days = JSON.parse(A.undo);
    t.days.splice(0, t.days.length, ...days);
    if (t.opts && t.opts.days != null) t.opts.days = t.days.length;
    Object.assign(A, { undo: null, say: "החזרתי את המסלול למה שהיה." });
    U.saveEdit(); U.renderMap(); refresh();
    if (U.S.screen !== "plan") U.toast("המסלול חזר למה שהיה");
  }

  /* the places a guide's answer names, as things to do: go there, put it in the trip, or book it (a table, a room, a
     ticket: the booking itself is done by the traveler on the place's own site or a partner's, Masa never pays). Places
     the city's lists know get every button; a name in parentheses the lists do not know can still be opened in the map. */
  function options(text, t = U.S.trip) {
    const txt = String(text || ""), low = txt.toLowerCase(), out = [], seen = new Set();
    const known = (t.places || []).filter(p => U.hasXY(p) && (p.name || "").length > 3)
      .filter(p => [p.name, p.local].some(n => n && n.length > 3 && low.includes(n.toLowerCase())))
      .sort((a, b) => low.indexOf((a.local || a.name).toLowerCase()) - low.indexOf((b.local || b.name).toLowerCase()));
    const city = encodeURIComponent(t.cityEn || t.city || "");
    const bookFor = p => {
      const food = ["restaurant", "cafe", "bar", "bakery", "dessert", "deli", "club"].includes(p.kind);
      if (food) return U.safeUrl(p.website) ? ["להזמין שולחן באתר שלהם", p.website] : p.phone ? [`להתקשר להזמין (${p.phone})`, `tel:${String(p.phone).replace(/[^\d+]/g, "")}`] : null;
      if (U.HOTEL_KINDS.includes(p.kind)) return ["לבדוק מחירים ולהזמין", U.partnerUrl(`https://www.booking.com/searchresults.html?ss=${encodeURIComponent((p.local || p.name) + ", " + (t.cityEn || t.city))}`)];
      return ["כרטיסים וסיורים", U.partnerUrl(`https://www.getyourguide.com/s/?q=${encodeURIComponent((p.local || p.name) + " " + (t.cityEn || t.city))}`)];
    };
    const open = u => () => window.open(u, "_blank", "noopener");
    for (const p of known) {
      if (out.length >= 9 || seen.has(p.name)) continue; seen.add(p.name);
      const nm = p.name.length > 22 ? p.name.slice(0, 21) + "…" : p.name;
      const inTrip = t.days.some(d => d.stops.some(s => s.name === p.name));
      if (!inTrip) out.push(U.act(`+ ${nm} למסלול`, () => { U.addPlace(p, U.S.day); U.toast(`${p.name} נוסף ל${t.days[U.S.day].label}`); }));
      out.push(U.act(`ניווט ל${nm}`, open(U.gmPlace(p))));
      const bk = bookFor(p); if (bk) out.push(U.act(bk[0], then(open(bk[1]), t, { n: p.name })));
    }
    if (!out.length) for (const m of txt.matchAll(/\(([A-Za-zÀ-ÿ'’&.\- ]{3,40})\)/g)) {
      const n = m[1].trim(); if (seen.has(n) || out.length >= 3) continue; seen.add(n);
      out.push(U.act(`במפה: ${n}`, open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(n)},${city}`)));
    }
    return out;
  }

  window.Masa = window.Masa || {};

  /* the trip as a KML file for Google My Maps (one folder and colour per day); moved here from app.js to keep the start small */
  const xmlEsc = v => String(v ?? "").replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);
  const KMLC = ["ff6b4ae2", "ffe0a03b", "ff84a00e", "fff05a7a", "ff33c4ff"]; // the day colors, as KML wants them (aabbggrr)
  function tripKml(t) {
    const styles = KMLC.map((c, i) => `<Style id="d${i}"><IconStyle><color>${c}</color><scale>1.1</scale><Icon><href>https://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle><LineStyle><color>${c}</color><width>4</width></LineStyle></Style>`).join("");
    const days = t.days.map((d, di) => {
      const pts = d.stops.filter(U.hasXY);
      const marks = pts.map((s, i) => {
        const desc = [s.time ? `${s.time}` : "", s.mealHe || "", s.tip || "", s.booking?.needed ? "כדאי להזמין מראש" : "", s.address || ""].filter(Boolean).join(" · ");
        return `<Placemark><name>${xmlEsc(`יום ${di + 1} · ${i + 1}. ${s.name}`)}</name>${desc ? `<description>${xmlEsc(desc)}</description>` : ""}<styleUrl>#d${di % 5}</styleUrl><Point><coordinates>${(+s.lng).toFixed(6)},${(+s.lat).toFixed(6)}</coordinates></Point></Placemark>`;
      }).join("");
      const line = pts.length > 1 ? `<Placemark><name>${xmlEsc(`יום ${di + 1}: המסלול`)}</name><styleUrl>#d${di % 5}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${pts.map(s => `${(+s.lng).toFixed(6)},${(+s.lat).toFixed(6)}`).join(" ")}</coordinates></LineString></Placemark>` : "";
      return `<Folder><name>${xmlEsc(`יום ${di + 1}${d.theme ? `: ${d.theme}` : ""}`)}</name>${marks}${line}</Folder>`;
    }).join("");
    const hotel = t.hotel && U.hasXY(t.hotel) ? `<Placemark><name>${xmlEsc(`המלון: ${t.hotel.name}`)}</name><Point><coordinates>${(+t.hotel.lng).toFixed(6)},${(+t.hotel.lat).toFixed(6)}</coordinates></Point></Placemark>` : "";
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xmlEsc(`${t.days.length} ימים ב${t.city} · מסע`)}</name>${styles}${hotel}${days}</Document></kml>`;
  }
  function kml(t) {
    const blob = new Blob([tripKml(t)], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `masa-${(t.cityEn || t.slug || "trip").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.kml`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    U.toast("הקובץ ירד. עכשיו מייבאים אותו ל-My Maps, לפי השלבים");
  }

  /* the guide's free answer (news of today, things to look up on the web): a story, a fact, a place */
  async function chat(q) {
    const t = U.S.trip, cur = t.days[U.S.day].stops[U.S.stop];
    const compact = t.days.map(d => `${d.label}: ` + d.stops.map(s => `${s.name} (${s.local}, ${(+s.lat).toFixed(4)},${(+s.lng).toFixed(4)}, ${s.time || ""})`).join(" → ")).join("\n");
    const system = `You are "מסע", a warm, practical on-the-ground tour guide and storyteller in ${t.cityLocal || t.city}, ${t.country}. Answer in Hebrew, concrete and vivid, at most about 150 words. When asked about history, tell it like a guide standing on site: dates, people, details to look for. Do not invent facts you are not sure of. Give specific nearby place names with their local names (so they can be searched on Google Maps), walking times and what to do next. Never invent booking URLs. When they ask where to eat, sleep, go or what to do, give 2-3 real options (not one), each on its own "- " line starting with its name and its local name in parentheses, e.g. "- **Da Enzo** (Da Enzo al 29): …", then one short line on why, the price level and whether to reserve ahead. Answer any question about the trip, the city or travel there; if you are not sure of a fact, say so and say where to check.
Traveler's plan:
${compact}
Traveler is currently viewing: ${t.days[U.S.day].label}, stop ${U.S.stop + 1}: ${cur?.name} (${cur?.local}).${U.S.me ? `\nTraveler's live location: ${U.S.me.lat.toFixed(5)},${U.S.me.lng.toFixed(5)}.` : ""}`;
    U.S.chat.push({ role: "user", content: q });
    try {
      const fresh = U.ai.shared() && U.FRESH_Q.test(q) ? { q, city: t.cityEn || t.cityLocal || t.city } : null;
      U.track("guide_ai", t.slug || t.cityEn);
      const text = await U.ai.chat(system, U.S.chat.slice(-10), fresh);
      U.S.chat.push({ role: "assistant", content: text });
      return { t: text, links: fresh ? U.ai.lastSources() : [], acts: options(text, t) };
    } catch (e) { U.S.chat.pop(); throw e; }
  }

  /* ---------- what is closed and what is still open ----------
     After a booking button (WhatsApp, the place's site, a phone call) the agent asks whether it was closed. "Yes" puts a
     ✓ on the stop (or, for a place not in the trip, on the trip's list); the agent only writes down what the traveler
     says: it never books, so it never marks anything closed by itself. */
  const asked = new Set();
  const stopOf = (t, it) => (it.s && t.days.some(d => d.stops.includes(it.s)) ? it.s : null) || t.days.flatMap(d => d.stops).find(s => s.name === it.n || s.local === it.n || (it.id && s.osm === it.id)) || null;
  function then(fn, t, it) {
    return () => {
      fn();
      const key = t.id + "|" + it.n;
      if (asked.has(key) || (stopOf(t, it) || {}).booked) return;
      asked.add(key);
      setTimeout(() => {
        if (U.S.trip !== t) return;
        const yes = U.act("כן, נסגר ✓", () => mark(t, it, true)), no = U.act("עוד לא", () => mark(t, it, false));
        tell(t, `נסגר ב-${it.n}? ספרו לי, ואסמן את זה ברשימה של מה שסגור בטיול.`, [yes, no]);
      }, 1200);
    };
  }
  function mark(t, it, ok) {
    asked.delete(t.id + "|" + it.n);
    setBooked(t, it, ok);
    const L = status(t);
    tell(t, ok ? `מעולה, סימנתי ✓ על ${it.n}. ${L.say}` : `בסדר, ${it.n} נשאר ברשימה של מה שעוד פתוח. אפשר לחזור לזה מתי שתרצו.`, ok ? L.acts : []);
  }
  // what the traveler told us: closed (ok), not yet (false), or "not closed after all" (null: the ✓ is taken off)
  function setBooked(t, it, ok) {
    const s = stopOf(t, it);
    if (s) {
      if (ok) { s.booked = true; delete s.bookOpen; if (s.reserve) s.kindHe = "שולחן שמור"; }
      else if (ok === null) { delete s.booked; s.bookOpen = true; if (s.reserve) s.kindHe = "שולחן"; }
      else if (!s.booked) s.bookOpen = true;
    } else {
      t.bk = (t.bk || []).filter(x => x.n !== it.n);
      t.bk.push({ n: String(it.n).slice(0, 80), ok: !!ok }); t.bk = t.bk.slice(-30);
    }
    U.saveEdit();
  }
  /* an answer that goes both to the bar on the route and to the conversation */
  function tell(t, say, acts) {
    Object.assign(A, { say, acts, undo: null, closed: false });
    U.S.chatLog.push({ r: "bot", t: say, acts });
    if (U.S.screen === "guide") U.rerenderKeepScroll(); else refresh();
  }
  const when = (t, s) => { const di = t.days.findIndex(d => d.stops.includes(s)); return di < 0 ? "" : ` (${t.days[di].label}${s.time ? ", " + s.time : ""})`; };
  function ledger(t) {
    const all = t.days.flatMap(d => d.stops);
    const done = [...all.filter(s => s.booked).map(s => ({ n: s.name, s, w: when(t, s) })), ...(t.bk || []).filter(x => x.ok).map(x => ({ n: x.n, w: "" }))];
    const open = [...all.filter(s => !s.booked && (s.reserve || s.bookOpen || s.booking?.needed)).map(s => ({ n: s.name, s, w: when(t, s) })), ...(t.bk || []).filter(x => !x.ok).map(x => ({ n: x.n, w: "" }))]
      .sort((a, b) => !!(b.s?.reserve || b.s?.bookOpen || !b.s) - !!(a.s?.reserve || a.s?.bookOpen || !a.s)); // what they started to book first
    return { done, open };
  }
  function status(t) {
    const { done, open } = ledger(t), list = a => a.slice(0, 8).map(x => `- ${x.n}${x.w}`).join("\n") + (a.length > 8 ? `\n- ועוד ${a.length - 8}` : "");
    if (!done.length && !open.length) return { say: "עוד לא סגרתם כלום, ואין במסלול מקום שחייבים להזמין מראש. כשתלחצו על כפתור הזמנה, אשאל אם נסגר ואסמן ✓.", acts: [] };
    const say = [done.length ? `**סגור ✓**\n${list(done)}` : "עוד לא סימנתם שום דבר כסגור.", open.length ? `**עוד פתוח**\n${list(open)}` : "אין מה שעוד פתוח. הכל סגור!"].join("\n");
    const acts = [];
    for (const x of open.slice(0, 3)) {
      const s = x.s || {}, v = (t.places || []).find(p => p.name === x.n || (s.osm && p.id === s.osm)) || s, site = U.safeUrl(v.website || s.booking?.url);
      const u = site || (s.booking?.query ? `https://www.google.com/search?q=${encodeURIComponent(s.booking.query)}` : U.hasXY(v) ? U.gmPlace(v) : "");
      if (u) acts.push(U.act(`להזמין: ${x.n.length > 22 ? x.n.slice(0, 21) + "…" : x.n}`, then(() => window.open(u, "_blank", "noopener"), t, { n: x.n, s: x.s })));
      acts.push(U.act(`${x.n.length > 18 ? x.n.slice(0, 17) + "…" : x.n}: כבר נסגר ✓`, () => mark(t, { n: x.n, s: x.s }, true)));
    }
    if (open.length) acts.push(U.act("לכל מה שצריך להזמין, לפי דחיפות", () => { U.S.prev = U.S.screen; U.go("book"); }));
    return { say, acts };
  }
  const STATUS_Q = /(להזמין הכל|מה (?:הכי )?דחוף להזמין|מה (?:כבר )?(?:סגרנו|סגור|נסגר|הזמנו|הזמנתי|סגרתי)|מה עוד (?:צריך|פתוח|לא סגור|נשאר)|מה נשאר להזמין|מה צריך להזמין|רשימת (?:ה)?הזמנות|סגור ומה)/;
  /* questions the agent answers on the device at once (also without the smart guide or the net) */
  // "מה הבא?": the next stop and the walk to it are in the trip itself, so the device answers at once (offline too, no server call)
  const NEXT_Q = /^\s*(מה הבא|מה עכשיו|לאן עכשיו|התחנה הבאה|לאן הולכים)\s*[?!.]*\s*$/;
  function quick(t, text) {
    if (!t || t.source === "sample") return null;
    if (TOUR_Q.test(String(text || "")) && (!U.ai.enabled() || navigator.onLine === false)) return tourNow(t, String(text));
    if (MEM_Q.test(String(text || ""))) return memory(t);
    const big = bulk(t, text); if (big) return big;
    if (NEXT_Q.test(String(text || ""))) {
      let r = null; try { r = U.localAnswer(text); } catch {}
      const tip = nowTip(t), ta = tip ? tip.acts.map(a => U.act(a.label, a.run || (() => window.open(a.url, "_blank", "noopener")))) : [];
      return r || tip ? { say: [r?.text, tip?.say].filter(Boolean).join("\n"), acts: [...ta, ...(r?.acts || [])].slice(0, 4) } : null;
    }
    if (!STATUS_Q.test(String(text || ""))) return null;
    return status(t);
  }

  /* ---------- "מה עכשיו?" by itself: during the trip, under the "now" card ----------
     When the trip is open on a day of the trip, the agent looks at the next stop and the clock and says one thing that
     helps, with the buttons to do it: the next place closes soon (go now, or move it to tomorrow), or there is a free
     hour before the next stop (a place of the city near by that is open now, put in the day at once). Places only from
     the city's lists; one tap undoes; nothing is booked. */
  const NOW_KINDS = ["cafe", "dessert", "bakery", "market", "deli", "view", "park", "square", "church", "bridge", "gallery", "sight", "attraction", "museum", "street"];
  const tipOff = new Set();
  // the minute (city time) the place closes, within the next hours; null if it stays open or its hours are unknown
  function closesAt(hours, now, N, upto = 240) {
    if (!hours || U.planner.isOpen(hours, now) !== true) return null;
    for (let k = 10; k <= upto; k += 10) if (U.planner.isOpen(hours, new Date(now.getTime() + k * 6e4)) === false) return N + k - 10;
    return null;
  }
  const cut = n => (n = String(n || "")).length > 22 ? n.slice(0, 21) + "…" : n;
  const about = m => m < 60 ? `כ-${m} דק׳` : `כ${m < 120 ? "שעה" : m < 180 ? "שעתיים" : `-${Math.floor(m / 60)} שעות`}${m % 60 >= 10 ? ` ו-${m % 60} דק׳` : ""}`;
  const to_ = n => /^[\u0590-\u05ff]/.test(n) ? "ל" : "ל-";
  const walkMin = (a, b) => Math.max(1, Math.round(U.km(a, b) * 1.25 / 4.8 * 60));
  /* ---------- weather and opening hours in the decisions ----------
     The rain of the next hours (open-meteo, hourly, the city's own clock) and the opening hours of the stops still ahead
     today: rain on an outdoor stop → an indoor place of the city near it, at the same hour; a stop that is closed at its
     planned hour → an open place like it near by, or tomorrow. One tap does it, one tap undoes it. Places only from the
     city's lists; a stop with a booking, a fixed hour or that they asked for is never swapped. */
  const wxH = {};
  function rainHours(t, now) {
    const k = (+t.lat).toFixed(2) + "," + (+t.lng).toFixed(2), c = wxH[k];
    if ((!c || Date.now() - c.at > 18e5) && !(c && c.busy) && navigator.onLine !== false && U.svc?.getJSON && U.hasXY(t)) {
      wxH[k] = Object.assign(c || {}, { busy: true });
      U.svc.getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${(+t.lat).toFixed(3)}&longitude=${(+t.lng).toFixed(3)}&hourly=precipitation_probability,weather_code&timezone=auto&forecast_days=2`, {}, 10000)
        .then(j => { const h = j.hourly || {}; wxH[k] = { at: Date.now(), h: (h.time || []).map((x, i) => ({ x: String(x).slice(0, 13), p: +h.precipitation_probability?.[i] || 0, c: +h.weather_code?.[i] || 0 })) }; if (U.S.trip === t && U.S.screen === "plan") showTip(); })
        .catch(() => { wxH[k] = { at: Date.now() - 12e5, h: c?.h || [] }; });
    }
    if (!c?.h?.length || !now) return null;
    const day = ymd(now), wet = new Map();
    for (const o of c.h) if (o.x.slice(0, 10) === day && (o.p >= 60 || (o.c >= 51 && o.p >= 40))) wet.set(+o.x.slice(11, 13), o.p);
    return wet;
  }
  const OUT_KINDS = ["park", "view", "beach", "street", "square", "bridge", "garden"], IN_KINDS = ["museum", "gallery", "market", "mall", "church"];
  // closed at that moment by its hours; also on a day its hours do not list ("We-Su 10:00-18:00" on a Tuesday), which the
  // planner leaves unknown. Unknown hours are never closed.
  const WD = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  function shut(h, when) {
    if (!h || !when) return false;
    const o = U.planner.isOpen(h, when);
    if (o !== null) return o === false;
    const rules = String(h).split(";").map(r => r.trim()).filter(r => r && !/^(PH|SH)\b/.test(r)), dow = (when.getDay() + 6) % 7;
    if (!rules.length || !rules.every(r => /^(Mo|Tu|We|Th|Fr|Sa|Su)\b/.test(r))) return false;
    return !rules.some(r => (r.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?\s*)+)/) || ["", ""])[1].split(",").map(x => x.trim()).filter(Boolean)
      .some(part => { const [a, b] = part.split("-").map(x => WD.indexOf(x)), e = b >= 0 ? b : a; return a <= e ? dow >= a && dow <= e : dow >= a || dow <= e; }));
  }
  const LIKE = { museum: ["museum", "gallery"], gallery: ["gallery", "museum"], church: ["church", "sight", "museum"], market: ["market", "deli"], attraction: ["attraction", "museum", "sight"], sight: ["sight", "church", "view", "attraction"] };
  const fixed = s => s.meal || s.at != null || s.booked || s.asked || s.isHotel || s.reserve;
  // a Date on the trip's day `di` at minute m (the same clock the opening hours are in)
  const tripAt = (t, di, m) => { const x = new Date(U.tripDates(t).start); x.setDate(x.getDate() + di); x.setHours(Math.floor(m / 60), m % 60, 0, 0); return x; };
  function altFor(t, s, kinds, when, used) {
    const inTrip = new Set(t.days.flatMap(e => e.stops.flatMap(e2 => [e2.name, e2.osm].filter(Boolean))));
    const av = avoidKinds(t);
    return (t.places || []).filter(p => U.hasXY(p) && U.hasXY(s) && kinds.includes(p.kind) && !av.has(p.kind) && !inTrip.has(p.name) && !inTrip.has(p.id) && !used.has(p.id || p.name) && U.km(s, p) <= 1.5
      && !shut(p.hours, when) && !shut(p.hours, when && new Date(when.getTime() + 45 * 6e4)))
      .sort((a, b) => (U.planner.isOpen(b.hours, when || new Date()) === true) - (U.planner.isOpen(a.hours, when || new Date()) === true) || (b.q || 0) + (b.fame || 0) / 20 - U.km(s, b) * 2 - ((a.q || 0) + (a.fame || 0) / 20 - U.km(s, a) * 2))[0] || null;
  }
  // the stops of today still ahead that rain on (or that are closed at their hour), each with a place to go instead
  function rainSwapsNow(t, x, wet) {
    if (!wet || !wet.size) return [];
    const d = t.days[x.di], used = new Set(), out = [];
    d.stops.forEach((s, i) => {
      if (i < x.i || fixed(s) || !OUT_KINDS.includes(s.kind)) return;
      const a = hm(s.time) ?? x.N, h = Math.floor(a / 60);
      if (a + (s._min || 45) < x.N || !(wet.has(h) || wet.has(h + 1))) return;
      const p = altFor(t, s, IN_KINDS, tripAt(t, x.di, a), used);
      if (p) { used.add(p.id || p.name); out.push({ s, p, h: wet.has(h) ? h : h + 1, pr: wet.get(h) ?? wet.get(h + 1) }); }
    });
    return out.slice(0, 3);
  }
  function closedAhead(t, x) {
    const d = t.days[x.di];
    for (let i = x.i; i < d.stops.length; i++) {
      const s = d.stops[i], a = i === x.i ? x.at : hm(s.time);
      if (fixed(s) || !s.hours || a == null) continue;
      const when = tripAt(t, x.di, a);
      if (!shut(s.hours, when) || (i === x.i && closesAt(s.hours, x.now, x.N) != null)) continue;
      const p = altFor(t, s, LIKE[s.kind] || NOW_KINDS.filter(k => !["cafe", "dessert", "bakery", "deli"].includes(k)), when, new Set());
      return { s, i, a, p };
    }
    return null;
  }
  function swapIn(t, di, list, say) {
    const before = JSON.stringify(t.days), d = t.days[di];
    for (const o of list) {
      const i = d.stops.indexOf(o.s); if (i < 0) continue;
      const r = U.replaceAt(di, i, o.p); if (r) { r.ns.time = o.s.time; r.ns._min = o.s._min; r.ns.rain = !!o.pr; }
    }
    d.route = d.legs = null;
    didNow(t, before, say, [d]);
  }
  function nowTip(t = U.S.trip) {
    if (!t || t.source === "sample" || !U.nowInfo) return null;
    let x = null; try { x = U.nowInfo(t); } catch {}
    if (!x || x.end || !x.s) return null;
    const s = x.s, d = t.days[x.di], from = U.S.me && U.km(U.S.me, s) < 50 ? U.S.me : d.stops.slice(0, x.i).reverse().find(U.hasXY) || s;
    const go = U.hasXY(s) ? `https://www.google.com/maps/dir/?api=1&destination=${+s.lat},${+s.lng}&travelmode=walking` : "";
    // 0. rain on the outdoor stops still ahead today: indoor places near them, at the same hours
    const rs = rainSwapsNow(t, x, rainHours(t, x.now));
    if (rs.length && !tipOff.has("r" + x.di + rs.map(o => o.s.name).join())) {
      const first = Math.min(...rs.map(o => o.h)), pr = Math.max(...rs.map(o => o.pr));
      return { key: "r" + x.di + rs.map(o => o.s.name).join(), s, kind: "rain",
        say: `צפוי גשם ב${t.city} מ-${fmtHM(first * 60)} (${pr}%), ו${rs.length === 1 ? "תחנה אחת" : `-${rs.length} תחנות`} שלכם בחוץ. במקום: ${rs.map(o => `${o.s.name} ← ${o.p.name} (${U.planner.KIND[o.p.kind]?.he || "מקורה"}, ${walkMin(o.s, o.p)} דק׳ ממנו)`).join("; ")}.`,
        acts: [{ label: rs.length === 1 ? `להחליף את ${cut(rs[0].s.name)} למקום מקורה` : `להחליף את ${rs.length} התחנות למקומות מקורים`, run: () => swapIn(t, x.di, rs, `בגלל הגשם החלפתי: ${rs.map(o => `${o.s.name} ← ${o.p.name}`).join(", ")}. אותן שעות, קרוב לאותו מקום.`) }] };
    }
    // 1. the next place closes soon
    const shut = s.meal || s.at != null || s.booked ? null : closesAt(s.hours, x.now, x.N);
    if (shut != null && !tipOff.has("c" + placeKeyOf(s))) {
      const stay = shut - x.at, need = Math.min(s._min || 60, 45), next = t.days[x.di + 1];
      if (stay < need) return { key: "c" + placeKeyOf(s), s, kind: "close",
        say: `${s.name} נסגר ב-${fmtHM(shut)}, ולא יישאר לכם מספיק זמן שם${stay > 0 ? ` (רק ${stay} דק׳)` : ""}.${next ? ` כדאי להעביר אותו ל${next.label} ולהמשיך הלאה.` : " כדאי לדלג עליו היום."}`,
        acts: next ? [{ label: `להעביר את ${cut(s.name)} ל${next.label}`, run: () => moveOn(t, x.di, s) }] : [] };
      if (shut - x.N <= 120) return { key: "c" + placeKeyOf(s), s, kind: "close",
        say: `${s.name} נסגר ב-${fmtHM(shut)}. אם יוצאים עכשיו, יהיו לכם שם ${about(stay)}.`,
        acts: go ? [{ label: `ניווט ${to_(s.name)}${cut(s.name)} עכשיו`, url: go }] : [] };
    }
    // 1b. a stop still ahead today is closed at its planned hour (its day off, or it opens later): one like it near by, or tomorrow.
    // The next stop is said now; a later one after the free-hour tip.
    const cl = closedAhead(t, x), clTip = () => {
      if (cl && !tipOff.has("x" + x.di + cl.s.name)) {
        const next = t.days[x.di + 1], acts = [];
        if (cl.p) acts.push({ label: `להחליף את ${cut(cl.s.name)} ב${to_(cl.p.name) === "ל" ? "" : "-"}${cut(cl.p.name)}`, run: () => swapIn(t, x.di, [{ s: cl.s, p: cl.p }], `${cl.s.name} סגור ב-${fmtHM(cl.a)} לפי שעות הפתיחה, אז החלפתי אותו ב${to_(cl.p.name) === "ל" ? "" : "-"}${cl.p.name}, באותה שעה.`) });
        if (next) acts.push({ label: `להעביר את ${cut(cl.s.name)} ל${next.label}`, run: () => moveOn(t, x.di, cl.s) });
        return { key: "x" + x.di + cl.s.name, s: cl.s, kind: "closed",
          say: `${cl.s.name} סגור ב-${fmtHM(cl.a)}, כשתגיעו לפי התוכנית (לפי שעות הפתיחה שלו).${cl.p ? ` קרוב אליו ופתוח אז: ${cl.p.name} (${U.planner.KIND[cl.p.kind]?.he || ""}, ${walkMin(cl.s, cl.p)} דק׳ ממנו).` : ""}${next ? ` אפשר גם להעביר אותו ל${next.label}.` : ""}`, acts };
      }
      return null;
    };
    if (cl && cl.i === x.i && clTip()) return clTip();
    // 2. a free hour before the next stop: a place near by, open now, that fits in it
    const at = hm(s.time), gap = at == null ? 0 : at - (x.N + (x.walk || 0));
    if (gap >= 50 && !tipOff.has("g" + x.di + s.time)) {
      const inTrip = new Set(t.days.flatMap(e => e.stops.flatMap(e2 => [e2.name, e2.osm].filter(Boolean))));
      const fits = (t.places || []).filter(p => U.hasXY(p) && !inTrip.has(p.name) && !inTrip.has(p.id) && NOW_KINDS.includes(p.kind) && !U.HOTEL_KINDS.includes(p.kind) && !unwanted(t, p))
        .map(p => ({ p, w: walkMin(from, p), v: Math.min(U.planner.KIND[p.kind]?.min || 45, 60) }))
        .filter(o => o.w <= 15 && o.w + o.v + walkMin(o.p, s) <= gap && (U.planner.isOpen(o.p.hours, x.now) || (U.planner.isOpen(o.p.hours, x.now) == null && x.N >= 540 && x.N <= 1140)) && U.planner.isOpen(o.p.hours, new Date(x.now.getTime() + (o.w + o.v) * 6e4)) !== false)
        .sort((a, b) => (b.p.q || 0) + (b.p.fame || 0) / 20 - b.w / 10 - ((a.p.q || 0) + (a.p.fame || 0) / 20 - a.w / 10));
      const o = fits[0];
      if (o) {
        const kind = U.planner.KIND[o.p.kind]?.he || "", open = U.planner.isOpen(o.p.hours, x.now) === true;
        return { key: "g" + x.di + s.time, s, kind: "gap", p: o.p,
          say: `יש לכם ${about(gap)} פנויות עד ${s.name} (${s.time}). קרוב אליכם: ${o.p.name}${kind ? ` (${kind})` : ""}, ${o.w} דק׳ הליכה${open ? ", פתוח עכשיו" : ""}.`,
          acts: [{ label: `להכניס את ${cut(o.p.name)} עכשיו`, run: () => fillGap(t, x, o) }, { label: `ניווט ${to_(o.p.name)}${cut(o.p.name)}`, url: `https://www.google.com/maps/dir/?api=1&destination=${+o.p.lat},${+o.p.lng}&travelmode=walking` }] };
      }
    }
    return clTip();
  }
  const placeKeyOf = s => s.osm || s.name;
  // the changes the tip makes: the trip changes at once, the bar says what was done, one tap undoes it
  function didNow(t, before, say, touched) {
    Object.assign(A, { say, undo: before, closed: false, acts: null });
    U.S.chatLog?.push({ r: "bot", t: say, acts: [] });
    finish(t, touched); U.toast("המסלול עודכן");
  }
  function moveOn(t, di, s) {
    const d = t.days[di], to = t.days[di + 1], i = d.stops.indexOf(s);
    if (!to || i < 0) return;
    const before = JSON.stringify(t.days);
    d.stops.splice(i, 1); delete s.time;
    if (s.meal) { delete s.meal; delete s.mealHe; }
    to.stops.push(s); to.manualOrder = false;
    U.planner.optimizeDay(to); U.planner.assignTimes(d); U.planner.assignTimes(to); d.route = d.legs = to.route = to.legs = null;
    didNow(t, before, `העברתי את ${s.name} ל${to.label}, כי היום הוא נסגר לפני שתספיקו. ממשיכים לתחנה הבאה.`, [d, to]);
  }
  function fillGap(t, x, o) {
    const d = t.days[x.di], i = d.stops.indexOf(x.s);
    if (i < 0 || d.stops.some(e => e.name === o.p.name)) return;
    const before = JSON.stringify(t.days), p = o.p, at = Math.ceil((x.N + o.w) / 5) * 5;
    const st = Object.assign(U.stopFrom({ ...p, why: p.vtext || U.planner.KIND[p.kind]?.he || "" }), { osm: p.id, kind: p.kind, kindHe: U.planner.KIND[p.kind]?.he, cuisine: p.cuisine, priceClass: p.priceClass, signals: p.signals || [], hours: p.hours, phone: p.phone, address: p.address, website: p.website, _he: p._he || null, asked: true, at, _min: o.v });
    // only this stop gets its hour; the rest of the day keeps the times they see (the later stops still fit)
    d.stops.splice(i, 0, st); st.time = fmtHM(at); d.route = d.legs = null;
    didNow(t, before, `הכנסתי את ${p.name} עכשיו, לפני ${x.s.name}. ${o.w} דק׳ הליכה, וכ-${o.v} דק׳ שם.`, [d]);
  }
  function tipHtml(tip) {
    const { esc, ic } = U;
    return `<section class="nowtip" id="nowTip" aria-live="polite"><span class="sp">${ic("sparkle")}</span><p>${esc(tip.say)}</p>
      <div class="msgacts">${tip.acts.map((a, k) => a.url ? `<a class="chipbtn" href="${esc(U.safeUrl(a.url) || "#")}" target="_blank" rel="noopener" data-tip="${k}">${esc(a.label)}</a>` : `<button type="button" class="chipbtn" data-tip="${k}">${esc(a.label)}</button>`).join("")}
      <button type="button" class="chipbtn soft" id="nowTipX" aria-label="לא עכשיו, להסתיר את ההצעה">לא עכשיו</button></div></section>`;
  }
  // put the tip under the "now" card (again after the card is redrawn, every minute)
  function showTip() {
    const old = U.$("nowTip"), t = U.S.trip, card = U.$("nowCard");
    if (U.S.screen !== "plan" || !card) { old?.remove(); return; }
    const tip = nowTip(t);
    if (!tip) { old?.remove(); return; }
    if (old && old.dataset.key === tip.key && old.previousElementSibling === card) return;
    old?.remove();
    card.insertAdjacentHTML("afterend", tipHtml(tip));
    const el = U.$("nowTip"); el.dataset.key = tip.key; U.harden(el);
    el.querySelectorAll("[data-tip]").forEach(b => { const a = tip.acts[+b.dataset.tip]; if (a.run) b.onclick = () => { el.remove(); a.run(); }; });
    U.$("nowTipX").onclick = () => { tipOff.add(tip.key); el.remove(); };
  }

  /* ---------- "להזמין הכל": at the top of the bookings screen, everything in the trip to book, the most urgent first ----------
     Tickets, a table the agent chose, a free tour, dinners on a weekend night and what they started to book in the chat.
     Each row has the button with the date already in it (a WhatsApp message in the restaurant's language, tickets for that
     day, the tour's search for that date) and "כבר נסגר ✓". Masa never books or pays: the traveler presses, then tells us. */
  const LEAD = { ticket: 21, table: 3, tour: 2, other: 0 };
  const ymd = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const dm = x => `${x.getDate()}.${x.getMonth() + 1}`;
  // every step of its booking ticked on this screen's ticket list counts as closed too (read only: the list keeps its own ticks)
  const allTicked = (t, s) => { const n = s.booking?.steps?.length; if (!n) return false; try { const c = JSON.parse(localStorage.getItem("masa-checks") || "{}"); for (let i = 0; i < n; i++) if (!c[`${t.city}|${s.name}|${i}`]) return false; return true; } catch { return false; } };
  function bookRows(t) {
    const start = new Date(U.tripDates(t).start), today = new Date(), rows = [];
    start.setHours(12, 0, 0, 0); today.setHours(12, 0, 0, 0);
    t.days.forEach((d, di) => {
      const date = new Date(start); date.setDate(date.getDate() + di);
      const left = Math.round((date - today) / 864e5);
      for (const s of d.stops) {
        if (s.isHotel || s.meal === "hotel" || U.HOTEL_KINDS.includes(s.kind)) continue;
        const weekend = s.meal === "dinner" && (date.getDay() === 5 || date.getDay() === 6);
        if (!(s.booking?.needed || s.reserve || s.bookOpen || s.booked || weekend)) continue;
        const type = s.tour ? "tour" : s.reserve || s.meal ? "table" : "ticket";
        rows.push({ s, n: s.name, di, d, date, left, type, weekend: weekend && !s.reserve, done: !!s.booked || allTicked(t, s), started: !!s.bookOpen, due: left - LEAD[type] });
      }
    });
    for (const x of t.bk || []) rows.push({ n: x.n, bk: x, type: "other", done: !!x.ok, started: true, due: 0, left: 0 });
    // what already passed is not to book any more
    const open = rows.filter(r => !r.done && r.left >= 0).sort((a, b) => a.due - b.due || b.started - a.started || (a.di ?? -1) - (b.di ?? -1));
    return { open, done: rows.filter(r => r.done) };
  }
  // the buttons of one row: the place's own way to book first, with the date in it whenever the site takes one
  function bookLinks(t, r) {
    const s = r.s, v = (s.osm && (t.places || []).find(p => p.id === s.osm)) || s, site = U.safeUrl(s.website || v.website || s.booking?.url);
    const city = t.cityEn || t.city, out = [], num = phoneOf(v.phone ? v : s);
    if (r.type === "tour") out.push([`להירשם לסיור ל-${dm(r.date)} (בלי כרטיס אשראי)`, tourUrl(s)]);
    else if (r.type === "table") {
      if (num.startsWith("+")) { const m = reserveText(t, { di: r.di, at: hm(s.time) ?? s.at ?? 20 * 60, party: s.party || U.tripDates(t).people }); out.push([`הודעת הזמנה בוואטסאפ (${m.he})`, `https://wa.me/${num.slice(1)}?text=${encodeURIComponent(m.text)}`]); }
      if (site) out.push(["להזמין באתר שלהם", site]); else if (num) out.push(["להתקשר ולהזמין", `tel:${num}`]);
      if (!out.length && U.hasXY(v)) out.push(["בגוגל מפות (שם אפשר להזמין)", U.gmPlace(v)]);
    } else {
      if (site) out.push(["לאתר הרשמי", site]);
      out.push([`כרטיסים ל-${dm(r.date)}`, U.partnerUrl(`https://www.getyourguide.com/s/?q=${encodeURIComponent(`${s.local || s.name} ${city}`)}&date_from=${ymd(r.date)}&date_to=${ymd(r.date)}`)]);
    }
    return out.slice(0, 2);
  }
  const bkAsk = new Set(); // rows whose booking button was pressed: "נסגר?" is asked in the row itself
  let bkList = [];
  function bookAllHtml(t) {
    const { open, done } = bookRows(t), { esc, ic } = U;
    bkList = [...open, ...done];
    if (!bkList.length) return "";
    const icon = r => r.type === "table" ? "food" : r.type === "tour" ? "users" : "ticket";
    const tag = r => r.type === "other" ? `<span class="tag">מהשיחה</span>` : r.left === 0 ? `<span class="tag book">היום</span>`
      : r.due <= 0 ? `<span class="tag book">${r.weekend ? "סוף שבוע: כדאי עכשיו" : "כדאי עכשיו"}</span>` : `<span class="tag free">עד ${dm(new Date(r.date.getTime() - LEAD[r.type] * 864e5))}</span>`;
    const where = r => r.d ? `${r.d.label}${r.s.time ? `, ${r.s.time}` : ""}` : "";
    const row = (r, i) => {
      const key = r.n + "|" + (r.di ?? ""), asked = bkAsk.has(key), btn = (k, label, extra = "") => `<button type="button" class="chipbtn" data-bk="${i}" data-bkdo="${k}"${extra}>${esc(label)}</button>`;
      if (r.done) return `<li class="kit done"><div class="kithead"><span class="ic">${ic(icon(r))}</span><b>${esc(r.n)}</b><span class="tag free">✓ נסגר</span></div>${where(r) ? `<small class="muted">${esc(where(r))}</small>` : ""}${r.s && !r.s.booked ? `<small class="muted">כל השלבים סומנו ברשימת הכרטיסים למטה.</small>` : `<div class="msgacts">${btn("undo", "לא נסגר, להוריד את ה-✓", ` aria-label="${esc(`${r.n}: לא נסגר, להוריד את הסימון`)}"`)}</div>`}</li>`;
      const links = r.s ? bookLinks(t, r) : [];
      return `<li class="kit"><div class="kithead"><span class="ic">${ic(icon(r))}</span><b>${esc(r.n)}</b>${tag(r)}</div>${where(r) ? `<small class="muted">${esc(where(r))}</small>` : ""}
        ${asked ? `<p role="status">נסגר ב-${esc(r.n)}?</p><div class="msgacts">${btn("yes", "כן, נסגר ✓")}${btn("no", "עוד לא")}</div>`
          : `<div class="msgacts">${links.map(([l, u]) => `<a class="chipbtn" href="${esc(U.safeUrl(u) || u)}" target="_blank" rel="noopener" data-bk="${i}" data-bkdo="go">${ic("ext")}${esc(l)}</a>`).join("")}${btn("yes", "כבר נסגר ✓", ` aria-label="${esc(`${r.n}: כבר נסגר`)}"`)}</div>`}</li>`;
    };
    return `<section id="bookAll" class="bookall" aria-labelledby="bookAllH"><div class="eyebrow">הסוכן: להזמין הכל</div>
      <h2 id="bookAllH" style="margin-top:4px">${open.length ? `${open.length} עוד פתוחים, ${done.length} סגורים` : "הכל סגור ✓"}</h2>
      <p class="lead">${open.length ? "לפי מה שהכי דחוף. בכל כפתור כבר יש את התאריך. מסע לא מזמין ולא משלם: אתם לוחצים ומזמינים, ואחר כך מסמנים ✓." : "כל מה שצריך להזמין בטיול מסומן כסגור."}</p>
      <ul class="bklist" style="list-style:none;padding:0;margin:0">${bkList.map(row).join("")}</ul></section>`;
  }
  function bookAll(focus) {
    const t = U.S.trip, sc = document.querySelector("#screen .screen");
    if (!t || t.source === "sample" || U.S.screen !== "book" || !sc) return;
    const old = U.$("bookAll"), html = bookAllHtml(t);
    if (!html) { old?.remove(); return; }
    if (old) old.outerHTML = html; else (sc.querySelector(".steprow") || sc.firstElementChild).insertAdjacentHTML("afterend", html);
    const el = U.$("bookAll"); U.harden(el);
    el.querySelectorAll("[data-bkdo]").forEach(b => b.addEventListener("click", () => {
      const r = bkList[+b.dataset.bk], k = b.dataset.bkdo, key = r.n + "|" + (r.di ?? ""), it = { n: r.n, s: r.s };
      if (k === "go") { setTimeout(() => { bkAsk.add(key); if (r.s && !r.s.booked) { r.s.bookOpen = true; U.saveEdit(); } bookAll(key); }, 600); return; }
      bkAsk.delete(key);
      if (k === "yes") { setBooked(t, it, true); U.toast(`סימנתי ✓ על ${r.n}`); }
      else if (k === "no") setBooked(t, it, false);
      else { setBooked(t, it, null); U.toast("הורדתי את ה-✓. מסע לא מבטל הזמנות: אם צריך לבטל, עושים את זה אצל המקום."); }
      bookAll(key);
    }));
    // after a change the focus stays on the same row (for a screen reader and the keyboard)
    if (focus) { const i = bkList.findIndex(r => r.n + "|" + (r.di ?? "") === focus); el.querySelectorAll("li")[i]?.querySelector("button,a")?.focus({ preventScroll: true }); }
  }

  /* ---------- a whole trip from one sentence on the home screen ----------
     "4 ימים בפריז עם ילדים, פגישה ביום שני ב-10": the city, the days, the dates and who is coming are read here (the
     wishes reader does the rest), the trip is built at once, and what needs the trip itself (a meeting, a reminder, a
     table, a tour) is sent to the agent when the trip opens. A weekday ("ביום שני") is the date in the trip that falls on
     it, and the answer says which day that is. Nothing is booked. */
  const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  const WDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
  const LATER = /(פגיש|תזכיר|סיור|שולחן|תזמינ|להזמין|מסעדה ל?ה?ערב|ארוחת ערב ב)/;
  const HOME_KEY = "masa-home-ask";
  const sget = k => { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch { return null; } };
  const sput = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch {} };
  /* a date they wrote: "מ-20.12", "ב-20/12/2026", "מה-20 בדצמבר"; a date already past is next year's */
  function homeDate(q, now = new Date()) {
    let m = q.match(/(?:^|[\sמבל-])(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?![\d:])/), d, mo, y;
    if (m) { d = +m[1]; mo = +m[2] - 1; y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : null; }
    else if ((m = q.match(new RegExp(`(?:^|[\\sמבל-])(\\d{1,2})\\s+(?:ב|ל)?(${MONTHS.join("|")})`)))) { d = +m[1]; mo = MONTHS.indexOf(m[2]); y = null; }
    if (!m || mo < 0 || mo > 11 || d < 1 || d > 31) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let x = new Date(y || now.getFullYear(), mo, d);
    if (!y && x < today) x = new Date(now.getFullYear() + 1, mo, d);
    return x < today ? null : { iso: ymd(x), date: x, m: m[0] };
  }
  function fromHome(text) {
    const S = U.S, q = String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const c = Masa.cities.findCity(q), D = window.MASA_DATA.DESTS.find(x => q.includes(x.he));
    if (!c && !D) return false;
    const he = c?.he || D.he;
    // the parts for the trip itself, and the parts for the agent once the trip is there
    const parts = q.split(/\s*[,;\n]\s*|\.\s+|\s+(?=ו?(?:יש לי |יש לנו |יש )?(?:פגיש|תזכיר))/).map(x => x.trim()).filter(Boolean);
    const later = parts.filter(x => LATER.test(x)).map(x => x.replace(/^ו(?=\S)/, ""));
    let wish = parts.filter(x => !LATER.test(x)).join(", ");
    const dt = homeDate(wish);
    if (dt) wish = wish.replace(dt.m, " ").replace(/\s(?:מ|מה|ב|החל)\s*$/, "");
    // the city's name is not a wish ("בפריז", "לרומא")
    for (const n of [he, c?.en, c?.local, D?.country, c?.country].filter(Boolean)) wish = wish.replace(new RegExp(`(^|[\\s,])[ובלמה]?${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s,.])`, "gi"), "$1");
    wish = wish.replace(/(^|\s)(?:ל|ב|מ|של|ב-)(?=\s|$)/g, "$1").replace(/\s*,\s*(,\s*)+/g, ", ").replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s{2,}/g, " ");
    const w = Masa.intent.parse(wish), f = { ...S.form, mode: "auto", mine: [], minePick: {}, notes: wish, touched: new Set(), auto: {}, autoI: { add: [], drop: [] }, aiWish: null };
    for (const k of ["days", "people", "budget", "pace", "diet", "mobility", "move"]) if (w[k] != null) f[k] = k === "people" ? Math.min(8, w[k]) : w[k];
    if (w.days == null) { const n = /יומיים/.test(wish) ? 2 : /(?:^|\s)יום אחד|ליום(?=\s|$)/.test(wish) ? 1 : 0; if (n) f.days = n; }
    f.interests = [...new Set([...(f.interests || []).filter(x => !w.drop.includes(x)), ...w.add])];
    const ages = [(w.kids || /ילד|תינוק|פעוט/.test(wish)) && "kids", w.teens && "teens", w.senior && "senior"].filter(Boolean);
    f.ages = ages.length ? ages : undefined;
    if (dt) f.start = dt.iso;
    // a weekday is the date in the trip that falls on it
    const start = new Date(f.start + "T12:00"), notes = [];
    const fix = later.map(x => x.replace(new RegExp(`(ב|ל)?יום (?:ה)?(${WDAYS.join("|")})(?![א-ת])`), (all, pre, wd) => {
      const want = WDAYS.indexOf(wd);
      for (let i = 0; i < f.days; i++) { const x2 = new Date(start); x2.setDate(x2.getDate() + i); if (x2.getDay() === want) { notes.push(`יום ${wd} (${dm(x2)}) הוא יום ${i + 1} בטיול`); return `${pre || "ב"}יום ${i + 1}`; } }
      notes.push(`יום ${wd} לא נופל בתאריכי הטיול, אז את "${x}" לא הכנסתי`); return "\u0000";
    })).filter(x => !x.includes("\u0000"));
    const said = [`${f.days === 1 ? "יום אחד" : f.days === 2 ? "יומיים" : `${f.days} ימים`} ב${he}`, dt ? `מ-${dm(dt.date)}` : "", ...w.labels.filter(l => !/ימים|יום אחד/.test(l)).slice(0, 3)].filter(Boolean).join(", ");
    sput(HOME_KEY, { city: he, said, later: fix, notes, at: Date.now() });
    S.dest = D ? { ...D } : { q: c.he, he: c.he, lat: c.lat, lng: c.lng };
    S.form = f;
    U.planner.prefetch(S.dest.q);
    U.track("home_sentence", c?.slug || he, f.days);
    U.build();
    return true;
  }
  /* the trip from the sentence is open: say what was understood, then do the rest (once the places have loaded) */
  function homeNext(t, kn) {
    const h = sget(HOME_KEY);
    if (!h || h.city !== t.city || Date.now() - h.at > 6e5) return;
    sput(HOME_KEY, null);
    const extra = (h.notes.length ? ` ${h.notes.join(". ")}.` : "") + (kn ? ` ${kn}` : "");
    A.say = `בניתי לכם ${h.said}.${extra}${h.later.length ? ` עכשיו אני מכניס גם: ${h.later.join(", ")}.` : " רוצים לשנות משהו? כתבו לי."}`;
    A.closed = false; setTimeout(refresh, 0);
    if (!h.later.length) return;
    const text = h.later.join(". ");
    if (!U.ai.enabled() && !TOUR_Q.test(text)) { A.say = `בניתי לכם ${h.said}.${extra} את "${text}" אכניס כשהמדריך החכם יהיה זמין: כתבו לי את זה שוב בעוד רגע.`; return; }
    let n = 0;
    // the answer keeps what was understood before it, so they see the whole picture in one place
    const go = () => { if (U.S.trip !== t) return; if ((t.pending || A.busy) && n++ < 40) return setTimeout(go, 500);
      ask(t, text).then(() => { if (U.S.trip === t && A.say && !A.busy) { A.say = `בניתי לכם ${h.said}.${extra} ${A.say}`; refresh(); } }); };
    setTimeout(go, 300);
  }

  async function tripImage(t, cityColor, totalWalk) {
    const { DAYC } = window.MASA_DATA;
    const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d"), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const col = cityColor(t.city), bg = css(col.bg.slice(4, -1)) || "#d62862", ink = col.ink, navy = "#1a2150";
    try { await Promise.all(["700 90px Fredoka", "600 40px Fredoka", "500 34px 'IBM Plex Sans Hebrew'"].map(f => document.fonts.load(f, "אבג abc"))); } catch {}
    x.fillStyle = bg; x.fillRect(0, 0, W, H);
    // sticker-like circles in the background
    x.fillStyle = "rgba(255,255,255,.14)"; [[120, 160, 140], [990, 1240, 190], [960, 120, 70]].forEach(([cx, cy, r]) => { x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); });
    x.direction = "rtl"; x.textAlign = "right";
    x.fillStyle = ink; x.font = "600 42px Fredoka, sans-serif"; x.fillText(t.country || "", W - 90, 150);
    x.font = "700 104px Fredoka, sans-serif"; x.fillText(`${t.days.length === 1 ? "יום אחד" : t.days.length + " ימים"} ב${t.city}`, W - 90, 260, W - 180);
    // the ticket
    const tx = 70, ty = 330, tw = W - 140, th = 860, r = 40;
    x.fillStyle = "#fff"; x.beginPath(); x.roundRect(tx, ty, tw, th, r); x.fill();
    const stubY = ty + th - 170;
    x.fillStyle = bg; [tx, tx + tw].forEach(cx => { x.beginPath(); x.arc(cx, stubY, 26, 0, 7); x.fill(); });
    x.strokeStyle = "#c9d2ea"; x.lineWidth = 4; x.setLineDash([16, 14]); x.beginPath(); x.moveTo(tx + 40, stubY); x.lineTo(tx + tw - 40, stubY); x.stroke(); x.setLineDash([]);
    let y = ty + 90;
    const days = t.days.slice(0, 4), HEAD = 46, ROW = 40, GAP = 18;
    const per = Math.max(1, Math.min(4, Math.floor(((stubY - 40 - y) / days.length - HEAD - GAP) / ROW)));
    days.forEach((d, i) => {
      x.fillStyle = css(DAYC[i % 5]) || bg; x.beginPath(); x.arc(tx + tw - 70, y - 14, 26, 0, 7); x.fill();
      x.fillStyle = "#fff"; x.textAlign = "center"; x.font = "700 30px Fredoka, sans-serif"; x.fillText(String(i + 1), tx + tw - 70, y - 4); x.textAlign = "right";
      x.fillStyle = navy; x.font = "600 40px Fredoka, sans-serif"; x.fillText(d.label || `יום ${i + 1}`, tx + tw - 115, y, tw - 200);
      y += HEAD;
      d.stops.filter(s => !s.isHotel && !["breakfast", "treat"].includes(s.meal)).slice(0, per).forEach(s => {
        x.textAlign = "right"; x.direction = "rtl"; x.font = "500 33px 'IBM Plex Sans Hebrew', sans-serif"; x.fillStyle = "#3a426e"; x.fillText(s.name, tx + tw - 115, y, tw - 330);
        if (s.time) { x.textAlign = "left"; x.direction = "ltr"; x.font = "600 30px Fredoka, sans-serif"; x.fillStyle = "#8a92b5"; x.fillText(s.time, tx + 60, y); }
        y += ROW;
      });
      x.textAlign = "right"; x.direction = "rtl";
      y += GAP;
    });
    const all = t.days.flatMap(d => d.stops);
    const stat = [[String(all.length), "תחנות"], [totalWalk(t).toFixed(1), "ק״מ הליכה"], [String(all.filter(s => s.booking?.needed).length), "להזמין מראש"]];
    stat.forEach(([n, l], i) => {
      const cx = tx + tw - (tw / 3) * (i + .5);
      x.textAlign = "center"; x.fillStyle = navy; x.font = "700 64px Fredoka, sans-serif"; x.fillText(n, cx, stubY + 88);
      x.font = "500 28px 'IBM Plex Sans Hebrew', sans-serif"; x.fillStyle = "#5b6488"; x.fillText(l, cx, stubY + 130);
    });
    x.textAlign = "right"; x.fillStyle = ink; x.font = "700 56px Fredoka, sans-serif"; x.fillText("מסע", W - 90, H - 70);
    x.font = "500 30px 'IBM Plex Sans Hebrew', sans-serif"; x.textAlign = "left"; x.direction = "ltr"; x.fillText("shanymaderer-oss.github.io/Sm", 90, H - 78);
    return await new Promise(res => c.toBlob(res, "image/png"));
  }

  window.Masa.agent = { install(u) { U = u; const sc = u.$("screen"); if (sc) new MutationObserver(here).observe(sc, { childList: true }); here(); setInterval(() => U.S.screen === "plan" && showTip(), 6e4); document.addEventListener("visibilitychange", () => { if (!document.hidden && U.S.screen === "plan") setTimeout(showTip, 50); }); }, fromHome, img: tripImage, _homeDate: homeDate, quick, status, nowTip, showTip, bookAll, _bookRows: bookRows, _mark: mark, _tourNow: tourNow, _bulk: bulk, _time: timeFromText, _reserve: (t, b) => reserveText(t, b), _phone: v => phoneOf(v), bar, bind, askBar, bindAskBar, askHere, guideMic, mic, micBtn, run, undo, options, chat, kml, chips: chipsOf, _state: A, _trip: () => U.S.trip, _apply: apply, _candidates: candidates, _prompt: prompt, _system: SYSTEM };
})();
