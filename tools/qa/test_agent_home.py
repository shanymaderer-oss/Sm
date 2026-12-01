"""A whole trip from one sentence on the home screen (2026-12-01, the owner's wish: "לבנות טיול מתוך שיחה"). "4 ימים בפריז
עם ילדים מ-<date>, פגישה ביום שני ב-10" builds the trip at once (city, days, dates, kids), and the meeting goes to the
agent when the trip opens, on the trip day that is that Monday; the answer says which day it is. A sentence with no
meeting just builds and says what was understood. The smart guide is simulated."""
import asyncio, os, json, re, datetime
from playwright.async_api import async_playwright
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)

async def main():
    if "localhost" not in URL and "127.0.0.1" not in URL: print("SKIP: runs on a local copy (the guide is simulated)"); return
    start = datetime.date.today() + datetime.timedelta(days=10)
    start += datetime.timedelta(days=(5 - start.weekday()) % 7)  # a Saturday: Monday is day 3
    monday = 2
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        pg = await ctx.new_page(); errs = []; seen = {"n": 0}
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if "/__ai/generate" in u:
                body = json.loads(route.request.post_data or "{}"); txt = json.dumps(body, ensure_ascii=False)
                if "trip planner inside" not in txt: return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})
                prm = body["contents"][-1]["parts"][0]["text"]; seen["prm"] = prm; seen["n"] += 1
                m = re.search(r'THE TRAVELER WROTE \(Hebrew\): """(.*?)"""', prm, re.S); wrote = m.group(1) if m else ""
                d = re.search(r"יום (\d)", wrote); pl = re.search(r"^p\d+ (.+?) \[(?!restaurant|cafe|bar|bakery|dessert|market|deli|club)", prm, re.M)
                j = {"say": "הכנסתי את הפגישה.", "actions": [{"do": "appt", "day": int(d.group(1)) if d else 1, "time": "10:00", "minutes": 60, "title": "פגישה", "where": pl.group(1).split(" (")[0] if pl else "x"}], "chips": []}
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps(j, ensure_ascii=False)}]}}]})
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        trip = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.setItem('masa-ai-test','1')"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        lead = await pg.inner_text("#screen .lead")
        check("משפט" in lead, f"the home screen says a whole sentence works ({lead!r})")
        sent = f"4 ימים בפריז עם ילדים מ-{start.day}.{start.month}, פגישה ביום שני ב-10"
        await pg.fill("#destInput", sent); await pg.press("#destInput", "Enter")
        await pg.wait_for_selector(".triphero", timeout=40000)
        t = await trip()
        check(t["city"] == "פריז" and len(t["days"]) == 4, f"a 4-day trip in Paris, built at once ({t['city']}, {len(t['days'])})")
        check(t["opts"].get("start") == start.isoformat(), f"from the date they wrote ({t['opts'].get('start')} vs {start.isoformat()})")
        check("kids" in (t["opts"].get("ages") or []), f"with kids ({t['opts'].get('ages')})")
        check("פריז" not in t["opts"]["notes"] and "פגישה" not in t["opts"]["notes"], f"the wishes are without the city and the meeting ({t['opts']['notes']!r})")
        for _ in range(40):
            if seen["n"]: break
            await pg.wait_for_timeout(500)
        await pg.wait_for_timeout(1500)
        wrote = re.search(r'THE TRAVELER WROTE \(Hebrew\): """(.*?)"""', seen.get("prm", ""), re.S)
        check(bool(wrote) and f"ביום {monday + 1}" in wrote.group(1) and "10" in wrote.group(1), f"the meeting goes to the agent on the Monday's trip day ({wrote.group(1) if wrote else None!r}, Monday = day {monday + 1})")
        t = await trip(); ap = [s for s in t["days"][monday]["stops"] if s.get("at") is not None]
        check(len(ap) == 1 and ap[0].get("time") == "10:00", f"the meeting is in day {monday + 1} at 10:00 ({[(s.get('time'), s['name']) for s in ap]})")
        say = await pg.inner_text("#agent .agentsay") if await pg.locator("#agent .agentsay").count() else ""
        log = await pg.evaluate("JSON.stringify(Masa.agent._state.say)")
        check("הכנסתי את הפגישה" in say and "בניתי לכם 4 ימים בפריז" in say and f"יום שני (" in say and f"יום {monday + 1} בטיול" in say, f"the answer: what was understood, which day Monday is, and the meeting ({say[:160]!r})")
        # what was understood is said once, before the meeting
        check(seen["n"] == 1, f"the agent was asked once ({seen['n']})")
        # a sentence with no meeting: build and say what was understood, from the search bar on the map
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600); n0 = seen["n"]
        await pg.fill("#gq", "סופ\"ש בלונדון, אנחנו 3, בלי מוזיאונים"); await pg.press("#gq", "Enter")
        await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent .agentsay", timeout=8000)
        t = await trip(); say = await pg.inner_text("#agent .agentsay")
        check(t["city"] == "לונדון" and len(t["days"]) == 2 and t["opts"]["people"] == 3, f"London, 2 days, 3 travelers ({t['city']}, {len(t['days'])}, {t['opts']['people']})")
        check(not any(s.get("kind") == "museum" for d in t["days"] for s in d["stops"]), "no museums, as they wrote")
        check("בניתי לכם" in say and "לונדון" in say, f"the agent says what it understood ({say[:90]!r})")
        check(seen["n"] == n0, "nothing else is sent to the agent")
        # a weekday that is not in the trip's dates: said honestly, nothing invented
        st2 = start + datetime.timedelta(days=(1 - start.weekday()) % 7)  # a Tuesday
        r2 = await pg.evaluate(f"""(() => {{ const S0 = Masa.agent; let built = 0; const keep = window.__b;
            const out = S0._homeDate('מ-20 בדצמבר', new Date(2026, 11, 1)); const back = S0._homeDate('20.11', new Date(2026, 11, 1));
            return [out && out.iso, back && back.iso, S0.fromHome('3 ימים בקוקולנד')]; }})()""")
        check(r2[0] == "2026-12-20" and r2[1] == "2027-11-20", f"dates: '20 בדצמבר' and a past date is next year ({r2[:2]})")
        check(r2[2] is False, "a sentence with no city we know: not built (the usual steps instead)")
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600); n0 = seen["n"]
        await pg.fill("#destInput", f"יומיים ברומא מ-{st2.day}.{st2.month}, פגישה ביום שישי ב-10"); await pg.press("#destInput", "Enter")
        await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent .agentsay", timeout=8000); await pg.wait_for_timeout(1200)
        say = await pg.inner_text("#agent .agentsay")
        check("לא נופל בתאריכי הטיול" in say and "יומיים ברומא" in say and seen["n"] == n0, f"a Friday outside the dates is said, not guessed ({say[:120]!r})")
        # the trip picture (drawn in agent.js now) still comes out
        size = await pg.evaluate("(async () => { const t = JSON.parse(localStorage.getItem('masa-trips'))[0]; const b = await Masa.agent.img(t, () => ({ bg: 'var(--coral)', ink: '#fff' }), () => 1.5); return b ? b.size : 0; })()")
        check(size > 20000, f"the trip picture is drawn ({size} bytes)")
        # keyboard and screen reader: the home box keeps its label
        check(await pg.get_attribute("#destInput", "aria-label") == "יעד" if await pg.locator("#destInput").count() else True, "the home box keeps its label")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILS:", FAILS)
    raise SystemExit(1 if FAILS else 0)
asyncio.run(main())
