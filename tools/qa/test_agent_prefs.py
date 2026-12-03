"""The agent remembers what the travelers tell it about themselves (2026-12-03, from the owner's wish that the agent decides
by itself): "אנחנו לא אוהבים מוזיאונים", "אני לא אוכל בשר", "אנחנו שונאים תורים", "קשה לנו ללכת הרבה". The fact is kept
in the trip (t.prefs; a diet also in t.opts.diet), a statement by itself changes the trip at once on the device (one tap
undoes), and every later change keeps to it: the smart guide is told, and the places it may add leave out the kinds they
do not like. "מה אתה זוכר עלינו?" lists them with a button to forget each. A question ("איפה אוכלים כשר?") is not a fact
about them. The smart guide is simulated, to read what it is told."""
import asyncio, os, json
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)

MEALS = ("breakfast", "lunch", "dinner", "treat")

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
                txt = route.request.post_data or ""
                if "trip planner inside" in txt: asks.append(json.dumps(json.loads(txt), ensure_ascii=False))
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps({"say": "הנה רעיון ליום 2.", "actions": [], "chips": []})}]}}]})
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
        async def click(label):
            await pg.locator("#log .msg.bot:last-child [data-gact]", has_text=label).first.click(); await pg.wait_for_timeout(700)
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.setItem('masa-ai-test','1')"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent", timeout=8000)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        t0 = await trip(); places = {x["name"]: x for x in t0.get("places", [])}
        free = lambda s: not s.get("meal") and not s.get("asked") and not s.get("booked") and s.get("at") is None and not s.get("tour")

        # 1. a question is not a fact about them
        await say("איפה אוכלים כשר?")
        check(not (await trip()).get("prefs"), "a question does not become something to remember")
        n_ask = len(asks)

        # 2. "we do not like museums": the trip changes at once, on the device
        mus0 = [s["name"] for d in t0["days"] for s in d["stops"] if s.get("kind") == "museum" and free(s)]
        last = await say("אנחנו לא אוהבים מוזיאונים")
        t1 = await trip()
        check(any(x.get("k") == "no:museum" for x in t1.get("prefs") or []), f"it keeps 'no museums' in the trip ({t1.get('prefs')})")
        check(last.startswith("רשמתי") and "מעכשיו כל שינוי" in last, f"it says it wrote it down ({last[:140]!r})")
        left = [s["name"] for d in t1["days"] for s in d["stops"] if s.get("kind") == "museum" and free(s)]
        check(not left, f"no museum left in the trip that was not asked for ({left}; before {mus0})")
        if mus0:
            check("החלפתי" in last or "הורדתי" in last, "it says what it swapped or took out")
            check(any("לבטל" in x for x in await btns()), "a button to undo")
        check(len(asks) == n_ask, "a statement by itself is done on the device, without the server")
        names1 = [(s.get("osm") or s["name"]) for d in t1["days"] for s in d["stops"] if s.get("meal") != "hotel"]
        check(len(names1) == len(set(names1)), f"no place twice in the trip ({[n for n in names1 if names1.count(n) > 1]})")

        # 3. "I do not eat meat": the diet is kept, and the meals become vegetarian places where the lists have them
        last = await say("אני לא אוכל בשר")
        t2 = await trip()
        check(t2["opts"].get("diet") == "צמחוני" and any(x.get("k") == "veg" for x in t2.get("prefs") or []), f"the diet is kept ({t2['opts'].get('diet')}, {t2.get('prefs')})")
        check(last.startswith("רשמתי") and "הזמנתי" not in last, f"it says it wrote it down ({last[:160]!r})")
        ms = [s for d in t2["days"] for s in d["stops"] if s.get("meal") in MEALS and s.get("_added")]
        check(all(s.get("veg") or "veg" in (places.get(s["name"], {}).get("cuisine") or "") for s in ms if s.get("veg") is not None), f"each meal it swapped is a vegetarian place ({[(s['name'], s.get('veg')) for s in ms][:5]})")
        check(any(x.get("k") == "no:museum" for x in t2.get("prefs") or []), "the earlier fact stays")

        # 4. "we hate queues": the places with a ticket to book get a button for a timed ticket
        need = [s["name"] for d in t2["days"] for s in d["stops"] if (s.get("booking") or {}).get("needed") and not s.get("meal") and not s.get("booked")]
        last = await say("אנחנו שונאים תורים")
        check(any(x.get("k") == "queue" for x in (await trip()).get("prefs") or []), "'no queues' is kept")
        if need:
            check("תור" in last and "כרטיס מראש" in last, f"it says where the lines are and what to do ({last[:160]!r})")
            check(any("כרטיס עם שעת כניסה" in x for x in await btns()), f"a button for a timed ticket ({await btns()})")
        else:
            check("אין עכשיו מקום" in last, f"no place with a line: it says so ({last[:120]!r})")

        # 5. what it remembers, each with a button to forget it
        last = await say("מה אתה זוכר עלינו?")
        check("מוזיאונים" in last and "לא אוכלים בשר" in last and "תורים" in last, f"it lists what they told it ({last[:200]!r})")
        b5 = await btns()
        check(any(x.startswith("לשכוח") for x in b5), f"a button to forget each ({b5})")
        check(len(asks) == n_ask, "the memory question is answered on the device")

        # 6. the next change keeps to it: the smart guide is told, and it is given no museum to add
        last = await say("תוסיף משהו נחמד ליום 2", 2500)
        check(len(asks) > n_ask, "a request goes to the smart guide")
        pr = asks[-1] if asks else ""
        check("What they told you about themselves" in pr and "do not eat meat" in pr and "museums" in pr and "queues" in pr, "the guide is told what they told about themselves")
        places_part = pr.split("PLACES:")[-1]
        check("[museum" not in places_part, "no museum among the places the guide may add")
        check(not last.startswith("רשמתי"), "nothing new to note on a plain request")

        # 7. a new fact inside a request: noted, and the request goes on to the guide
        n = len(asks)
        last = await say("קשה לנו ללכת הרבה, תוסיף גלידה ליום 1", 2500)
        check(len(asks) > n and "walking is hard" in asks[-1], "the request goes to the guide, which is told that walking is hard")
        check(last.startswith("רשמתי: קשה ללכת הרבה"), f"the answer starts with what it wrote down ({last[:120]!r})")

        # 8. forget one
        await say("מה אתה זוכר עלינו?")
        await click("לשכוח: לא אוכלים בשר")
        last = await pg.inner_text("#log .msg.bot:last-child")
        t8 = await trip()
        check("שכחתי" in last and t8["opts"].get("diet") == "הכול" and not any(x.get("k") == "veg" for x in t8.get("prefs") or []), f"the diet is forgotten ({last[:80]!r}, {t8['opts'].get('diet')})")
        check(any(x.get("k") == "no:museum" for x in t8.get("prefs") or []), "the rest stays")

        # 9. it stays with the trip after a reload
        await pg.reload(); await pg.wait_for_selector(".savedtrip", timeout=10000); await pg.click(".savedtrip >> nth=0"); await pg.wait_for_selector(".triphero", timeout=15000)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        last = await say("מה אתה זוכר עלינו?")
        check("מוזיאונים" in last and "תורים" in last and "לא אוכלים בשר" not in last, f"after a reload it still remembers ({last[:160]!r})")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("ALL PASS" if not FAILS else f"{len(FAILS)} FAILED")
    if FAILS: raise SystemExit(1)

asyncio.run(main())
