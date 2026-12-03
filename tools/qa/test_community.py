"""The community (2026-12-03, the owner's wish: everyone uploads their route and everyone sees what others plan). A trip
shared to the community carries only the route: no hotel, meeting, tour, reminder, start date, notes or name. It shows in
the list for everyone (signed in or not), opens through the app's shared-link import, gets one "עזר לי" per traveler,
can be reported (and then leaves the list), and only the one who shared it removes it.
Firestore is replaced here by a small in-memory fake behind Masa.cloud.fs(), so the screen can be checked on a local copy;
the rules themselves are tested in tools/firebase/rules.test.mjs, and against the emulator in test_cloud.py."""
import asyncio, os, json
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)

FAKE = r"""
(() => {
  const store = JSON.parse(localStorage.getItem('qa-pub') || '{}');
  const save = () => localStorage.setItem('qa-pub', JSON.stringify(store));
  const path = p => p.join('/');
  const F = {
    collection: (db, ...p) => ({ p: path(p) }), doc: (db, ...p) => ({ p: path(p) }), query: c => c, orderBy: () => 0, limit: () => 0,
    serverTimestamp: () => ({ ts: 1 }), increment: n => ({ inc: n }),
    getDocs: async c => ({ docs: Object.keys(store).filter(k => k.startsWith(c.p + '/') && !k.slice(c.p.length + 1).includes('/')).sort((a, b) => store[b]._at - store[a]._at)
      .map(k => ({ id: k.split('/').pop(), data: () => ({ ...store[k], at: { toMillis: () => store[k]._at } }) })) }),
    setDoc: async (r, d) => { if (store[r.p] && /^pub\/[^/]+$/.test(r.p)) throw new Error('permission'); store[r.p] = { ...d, _at: Date.now() + Object.keys(store).length }; save(); },
    deleteDoc: async r => { delete store[r.p]; save(); },
    writeBatch: () => { const ops = []; return { set: (r, d) => ops.push(['set', r, d]), delete: r => ops.push(['del', r]), update: (r, d) => ops.push(['upd', r, d]),
      commit: async () => { for (const [k, r, d] of ops) { if (k === 'set') { if (store[r.p]) throw new Error('twice'); store[r.p] = { ...d, _at: Date.now() }; }
        else if (k === 'del') delete store[r.p]; else for (const [f, v] of Object.entries(d)) store[r.p][f] = (store[r.p][f] || 0) + (v.inc || 0); } save(); } }; }
  };
  window.__F = F; window.__store = store;
  const wait = setInterval(() => {
    if (!window.Masa || !Masa.cloud) return;
    clearInterval(wait);
    const uid = localStorage.getItem('qa-uid');
    Masa.cloud.fs = async () => ({ F, db: {}, uid });
    if (uid) { Object.assign(Masa.cloud.state, { status: 'in', user: { uid, name: uid, email: uid + '@example.com', verified: true } }); }
  }, 5);
})();
"""

async def main():
    if "localhost" not in URL and "127.0.0.1" not in URL: print("SKIP: runs on a local copy (Firestore is simulated)"); return
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        await ctx.add_init_script(FAKE)
        pg = await ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        async def r(route):
            u = route.request.url
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        async def as_user(uid):
            await pg.evaluate(f"localStorage.setItem('qa-uid', {json.dumps(uid)})" if uid else "localStorage.removeItem('qa-uid')")
        async def community():
            await pg.goto(URL + "/index.html"); await pg.wait_for_selector("#pubBtn", timeout=10000)
            await pg.click("#pubBtn"); await pg.wait_for_selector("#pubBack", timeout=10000); await pg.wait_for_timeout(600)

        # Alice builds a trip and adds private things to it: a meeting, a start date, a note, a reminder
        await pg.goto(URL + "/index.html"); await as_user("alice")
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000)
        await pg.evaluate("""(() => { const all = JSON.parse(localStorage.getItem('masa-trips')); const t = all[0];
          t.days[0].stops.push({ name: 'פגישה עם דנה', local: 'Via Secret 1', kind: 'appt', at: 600, lat: t.days[0].stops[0].lat, lng: t.days[0].stops[0].lng, address: 'Via Secret 1' });
          t.opts.start = '2026-12-20'; t.opts.notes = 'הטלפון של דנה 050'; t.reminders = [{ text: 'להתקשר לדנה', at: 600, day: 0 }];
          t.fam = { notes: { x: [{ by: 'אליס', text: 'פרטי', at: 1 }] }, visited: {} };
          localStorage.setItem('masa-trips', JSON.stringify(all)); })()""")
        t0 = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")

        # 1. the community screen, signed in: the share card offers her trip, and says what is (not) shared
        await community()
        txt = await pg.inner_text("#screen")
        check("טיולים של מטיילים" in txt and "עוד אין כאן טיולים" in txt, "the screen opens, with an honest empty list")
        check("מה לא: שם, תאריכים, מלון, פגישות" in txt, "it says what is not shared")
        await pg.click("[data-share]"); await pg.wait_for_timeout(1500)
        store = await pg.evaluate("window.__store")
        pubs = {k: v for k, v in store.items() if k.count("/") == 1}
        check(len(pubs) == 1 and list(pubs)[0].startswith("pub/alice_"), f"the trip is in the community under her id ({list(pubs)})")
        doc = list(pubs.values())[0] if pubs else {}
        check(set(doc) - {"_at"} == {"owner", "city", "slug", "days", "tags", "data", "likes", "reports", "at"} and doc.get("likes") == 0, f"only the fields the rules allow ({sorted(doc)})")
        inside = await pg.evaluate("async d => { const u = Uint8Array.from(atob(d.slice(1).replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0)); return await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text(); }", doc.get("data", "z"))
        check(not any(w in inside for w in ["דנה", "Secret", "2026-12-20", "פרטי", "אליס", "hotel\"", "isHotel"]), "no meeting, date, note, reminder, name or hotel in what was shared")
        sj = json.loads(inside)
        check(sum(len(d["stops"]) for d in sj["days"]) >= 6 and all(s.get("kind") != "appt" for d in sj["days"] for s in d["stops"]), "the route itself is there")
        txt = await pg.inner_text("#screen")
        check("בקהילה" in txt and "להוריד" in txt, "her trip is marked as in the community, with a way to remove it")
        check(await pg.locator(".pubcard").count() == 1, "it shows in the list")

        # 2. Bob, signed in: sees it, marks "עזר לי" once, opens it
        await as_user("bob"); await community()
        card = pg.locator(".pubcard").first
        h = await card.locator("h2").inner_text()
        check("ב" in h and ("רומא" in h), f"the card says days and city ({h!r})")
        check(await card.locator("[data-report]").count() == 1 and await card.locator("[data-unshare]").count() == 0, "Bob may report it, not remove it")
        await card.locator("[data-like]").click(); await pg.wait_for_timeout(500)
        likes = await pg.evaluate("Object.values(window.__store).filter(x => 'owner' in x)[0].likes")
        check(likes == 1 and await pg.locator(".pubcard [data-like]").first.get_attribute("aria-pressed") == "true", f"one like counted ({likes})")
        await pg.locator(".pubcard [data-like]").first.click(); await pg.wait_for_timeout(500)
        check(await pg.evaluate("Object.values(window.__store).filter(x => 'owner' in x)[0].likes") == 0, "a second tap takes it back")
        n_before = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips') || '[]').length")
        await pg.locator(".pubcard [data-open]").first.click(); await pg.wait_for_selector(".triphero", timeout=15000); await pg.wait_for_timeout(800)
        trips = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))")
        got = trips[0]
        check(len(trips) == n_before + 1 and got.get("source") == "shared" and got["city"] == t0["city"], "the trip opens like a shared link, as a trip of his")
        check(not got["opts"].get("start") and not got.get("hotel") and not got.get("reminders"), "with no date, hotel or reminders of Alice")

        # 3. not signed in: the list still shows; sharing asks to sign in
        await as_user(None); await community()
        check(await pg.locator(".pubcard").count() == 1 and await pg.locator("#pubIn").count() == 1, "without an account: the list, and a button to sign in to share")

        # 4. a report takes it out of Carol's list (and three reports out of everyone's)
        await as_user("carol"); await community()
        await pg.locator(".pubcard [data-report]").first.click(); await pg.wait_for_timeout(600)
        check(await pg.locator(".pubcard").count() == 0 and await pg.evaluate("Object.values(window.__store).filter(x => 'owner' in x)[0].reports") == 1, "the report is counted and the card leaves")
        await pg.evaluate("(() => { const k = Object.keys(window.__store).find(k => k.split('/').length === 2); window.__store[k].reports = 3; localStorage.setItem('qa-pub', JSON.stringify(window.__store)); })()")
        await as_user("dave"); await community()
        check(await pg.locator(".pubcard").count() == 0, "after three reports it is hidden for everyone")
        await pg.evaluate("(() => { const k = Object.keys(window.__store).find(k => k.split('/').length === 2); window.__store[k].reports = 0; localStorage.setItem('qa-pub', JSON.stringify(window.__store)); })()")

        # 5. Alice removes it
        await as_user("alice"); await community()
        await pg.locator(".pubcard [data-unshare]").first.click(); await pg.wait_for_timeout(600)
        check(await pg.evaluate("Object.keys(window.__store).filter(k => k.split('/').length === 2).length") == 0, "she removes it from the community")
        # 6. a broken entry written by someone else does not break the screen
        await pg.evaluate("""(() => { window.__store['pub/x_bad1'] = { owner: 'x', city: '<img src=x onerror=alert(1)>', days: 99, tags: ['<b>', 'kids'], data: 'zAAAAAAAAAAAAAAAAAAAAAAAAAAAA', likes: -5, reports: 0, _at: 1 };
          window.__store['pub/x_bad2'] = { owner: 'x', city: 'רומא', days: 2, tags: [], data: 'javascript:alert(1)', likes: 0, reports: 0, _at: 2 };
          localStorage.setItem('qa-pub', JSON.stringify(window.__store)); })()""")
        await community()
        check(await pg.locator(".pubcard").count() == 0 and await pg.locator("#screen img").count() == 0, "entries that are not real trips are left out, and nothing in them runs")
        # 7. phone sizes: buttons a finger can hit
        small = await pg.evaluate("[...document.querySelectorAll('#screen button:not(.iconbtn)')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 40).map(b => b.textContent.trim())")
        check(not small, f"every button on the screen is at least 40px tall ({small})")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("ALL PASS" if not FAILS else f"{len(FAILS)} FAILED")
    if FAILS: raise SystemExit(1)

asyncio.run(main())
