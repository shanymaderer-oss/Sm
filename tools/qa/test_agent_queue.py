"""'We hate queues', in practice (2026-12-05): when the travelers say they hate lines, the device moves the best-known place
with a line in each day (a ticket to book ahead) to the first sight of the day, at its opening hour on that date, and the
day starts a little earlier for it. One tap undoes. "תעבירו את המקומות עם התורים לשעת הפתיחה" does the same. All on the
device, without the smart guide (simulated here, to see it is not asked). Meals, bookings and fixed hours stay."""
import asyncio, os, json, re
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)
mins = lambda x: (lambda m: int(m[1]) * 60 + int(m[2]) if m else None)(re.match(r"^(\d{1,2}):(\d{2})$", x or ""))

async def main():
    if "localhost" not in URL and "127.0.0.1" not in URL: print("SKIP: runs on a local copy (the guide is simulated)"); return
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        pg = await ctx.new_page(); errs = []; asks = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if "/__ai/generate" in u:
                asks.append(1)
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps({"say": "בסדר.", "actions": [], "chips": []})}]}}]})
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        trip = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        async def say(q, wait=1500):
            await pg.fill("#askInput", q); await pg.press("#askInput", "Enter"); await pg.wait_for_timeout(wait)
            return await pg.inner_text("#log .msg.bot:last-child")
        async def btns():
            return await pg.locator("#log .msg.bot:last-child [data-gact]").all_inner_texts()
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.setItem('masa-ai-test','1')"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent", timeout=8000)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        t0 = await trip(); n0 = len(asks)
        q0 = [(d["label"], s["name"], s.get("time")) for d in t0["days"] for s in d["stops"] if (s.get("booking") or {}).get("needed") and not s.get("meal")]
        print("places with a ticket:", q0)

        # 1. the statement: the places with a line go to the opening hour
        last = await say("אנחנו שונאים תורים")
        t1 = await trip()
        check(any(x.get("k") == "queue" for x in t1.get("prefs") or []), "'no queues' is kept")
        early = [(di, s) for di, d in enumerate(t1["days"]) for s in d["stops"] if s.get("early")]
        print("moved:", [(di + 1, s["name"], s.get("time"), s.get("hours")) for di, s in early]); print("said:", last[:300])
        check(len(early) >= 1, "at least one place with a line moved to the opening hour")
        check("שעת הפתיחה" in last and last.startswith("רשמתי"), f"it says what it moved ({last[:200]!r})")
        for di, s in early:
            d = t1["days"][di]; acts = [x for x in d["stops"] if not x.get("meal")]
            check(acts and acts[0]["name"] == s["name"], f"{s['name']} is the first sight of day {di + 1}")
            check((s.get("booking") or {}).get("needed") and not s.get("booked"), f"{s['name']} is a place with a ticket")
            check(s["name"] in last and s.get("time") in last, f"the answer names {s['name']} and its hour {s.get('time')}")
            m = mins(s.get("time")); check(m is not None and 450 <= m <= 690, f"{s['name']} is in the morning ({s.get('time')})")
            check("לפני התורים" in (s.get("tip") or ""), "the stop says why it is early")
            others = [x["name"] for x in d["stops"] if x.get("early")]
            check(len(others) == 1, f"one such place a day ({others})")
            hotel = next((x for x in d["stops"] if x.get("meal") == "hotel"), None)
            check(not hotel or mins(hotel.get("time")) is None or mins(hotel["time"]) >= 420 - 30, "the day does not start before 07:00")
        b1 = await btns()
        check(any("לבטל" in x for x in b1), f"a button to undo ({b1})")
        check(any("כרטיס עם שעת כניסה" in x for x in b1), f"a button for a timed ticket ({b1})")
        check(len(asks) == n0, "done on the device, without the server")
        check("הזמנתי" not in last and "קניתי" not in last, "it never says it booked or bought")
        names = [(s.get("osm") or s["name"]) for d in t1["days"] for s in d["stops"] if s.get("meal") != "hotel"]
        check(len(names) == len(set(names)), "no place twice")
        m1 = [s["name"] for d in t1["days"] for s in d["stops"] if s.get("meal") in ("lunch", "dinner")]
        m0 = [s["name"] for d in t0["days"] for s in d["stops"] if s.get("meal") in ("lunch", "dinner")]
        check(m1 == m0, "the meals stay")

        # 2. undo brings the days back
        await pg.locator("#log .msg.bot:last-child [data-gact]", has_text="לבטל").first.click(); await pg.wait_for_timeout(800)
        t2 = await trip()
        check(not any(s.get("early") for d in t2["days"] for s in d["stops"]), "undo: nothing marked early")
        check([[s["name"] for s in d["stops"]] for d in t2["days"]] == [[s["name"] for s in d["stops"]] for d in t0["days"]], "undo: the days are as before")

        # 3. as a request, also offline
        await ctx.set_offline(True)
        last = await say("תעבירו את המקומות עם התורים לשעת הפתיחה")
        t3 = await trip()
        check(any(s.get("early") for d in t3["days"] for s in d["stops"]), f"the request moves them too, offline ({last[:160]!r})")
        check("שעת הפתיחה" in last, "it says so")
        check(len(asks) == n0, "without the server")
        # 4. asked again: already there
        last = await say("תעבירו את המקומות עם התורים לשעת הפתיחה")
        check("כבר בשעת הפתיחה" in last, f"asked again, it says they are already there ({last[:140]!r})")
        await ctx.set_offline(False)
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("ALL PASS" if not FAILS else f"{len(FAILS)} FAILED")
    if FAILS: raise SystemExit(1)

asyncio.run(main())
