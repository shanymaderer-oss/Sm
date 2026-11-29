"""Big changes in one request (2026-11-29, the owner's wish: "שהוא יחליט מה לעשות ויעשה"): "תבנה מחדש את יום 2 בשביל
ילדים", "תחליף את כל הארוחות לכשרות", "תקצר את הטיול ביום". The device makes the whole change from the city's own places
(also with the smart guide on: no server call), keeps meals, bookings and fixed hours, says what it did, and one tap
undoes it. A day with a booking is not dropped. The smart guide is simulated, to see that it is not asked."""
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
        pg = await ctx.new_page(); errs = []; calls = {"n": 0}
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if "/__ai/generate" in u:
                if "trip planner inside" in (route.request.post_data or ""): calls["n"] += 1
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps({"say": "", "actions": [], "chips": []})}]}}]})
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        trip = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        async def say(q, wait=1500):
            await pg.fill("#askInput", q); await pg.press("#askInput", "Enter"); await pg.wait_for_timeout(wait)
            return await pg.inner_text("#log .msg.bot:last-child")
        async def click(label):
            await pg.locator("#log .msg.bot:last-child [data-gact]", has_text=label).first.click(); await pg.wait_for_timeout(700)
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.setItem('masa-ai-test','1')"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent", timeout=8000)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        t0 = await trip(); n0 = len(t0["days"]); places = {x["name"]: x for x in t0.get("places", [])}

        # 1. a day for children
        d2 = t0["days"][1]["stops"]; meals0 = [s["name"] for s in d2 if s.get("meal") in MEALS]
        last = await say("תבנה מחדש את יום 2 בשביל ילדים")
        d2n = (await trip())["days"][1]["stops"]
        kinds = [s.get("kind") for s in d2n]
        check("בניתי מחדש" in last, f"it says it rebuilt day 2 ({last[:120]!r})")
        check(not any(k in ("bar", "club") for k in kinds) and not any(s.get("meal") == "drinks" for s in d2n), f"no bar or club in a day for children ({kinds})")
        check(any(k in ("zoo", "themepark", "park", "beach") for k in kinds), f"a place just for children is in the day ({[(s['name'], s.get('kind')) for s in d2n]})")
        check([s["name"] for s in d2n if s.get("meal") in MEALS] == meals0 or set(s["name"] for s in d2n if s.get("meal") in MEALS) == set(meals0), "the meals stay")
        check(all(s.get("time") for s in d2n if s.get("meal") != "hotel"), "every stop has its hour again")
        btns = await pg.locator("#log .msg.bot:last-child [data-gact]").all_inner_texts()
        check(any("לבטל" in x for x in btns), f"a button to undo ({btns})")
        await click("לבטל")
        check([s["name"] for s in (await trip())["days"][1]["stops"]] == [s["name"] for s in d2], "undo brings day 2 back")

        # 2. all the meals kosher
        last = await say("תחליף את כל הארוחות לכשרות")
        t2 = await trip(); ms = [s for d in t2["days"] for s in d["stops"] if s.get("meal") in MEALS]
        kosher = [s for s in ms if s.get("kosher") or places.get(s["name"], {}).get("kosher")]
        check("הזמנתי" not in last and ("החלפתי" in last or "לא מצאתי" in last or "כבר כשרות" in last), f"it says honestly what it did ({last[:140]!r})")
        if "החלפתי" in last:
            check(len(kosher) >= 1 and all(places.get(s["name"], {}).get("kosher") for s in ms if s.get("_added")), f"each new meal is a kosher place of the city ({[(s['name'], s.get('kosher')) for s in ms]})")
            check("לוודא את הכשרות" in last, "it says to check the kashrut with the place")
            await click("לבטל")
            check([s["name"] for d in (await trip())["days"] for s in d["stops"]] == [s["name"] for d in t0["days"] for s in d["stops"]], "undo brings the meals back")
        # 3. one day less
        famous = [s["name"] for s in t0["days"][-1]["stops"] if not s.get("meal") and ("מהמקומות המפורסמים בעיר" in (s.get("signals") or []) or (places.get(s["name"], {}).get("fame") or 0) >= 50)]
        last = await say("תקצר את הטיול ביום")
        t3 = await trip()
        check(len(t3["days"]) == n0 - 1 and t3["opts"]["days"] == n0 - 1, f"the trip is a day shorter ({n0} -> {len(t3['days'])}, opts {t3['opts'].get('days')})")
        check("קיצרתי" in last and "מסע לא משנה הזמנות" in last, f"it says what it did, and that bookings are changed with them ({last[:160]!r})")
        names3 = [s["name"] for d in t3["days"] for s in d["stops"]]
        check(not famous or any(n in names3 for n in famous[:3]), f"the must-sees of the day left move to the other days ({famous[:3]})")
        check([d["label"] for d in t3["days"]] == [f"יום {i + 1}" for i in range(n0 - 1)], "the days keep their numbers")
        await click("לבטל")
        t4 = await trip()
        check(len(t4["days"]) == n0 and t4["opts"]["days"] == n0, f"undo brings the day back ({len(t4['days'])})")

        # 4. a booking on the last day: that day is not dropped
        await pg.evaluate("""(() => { const all = JSON.parse(localStorage.getItem('masa-trips')); const t = all[0];
          const s = t.days[t.days.length - 1].stops.find(s => !s.meal); s.booked = true;
          // and two restaurants of the city marked kosher, so the meals surely have where to go
          const used = new Set(t.days.flatMap(d => d.stops.map(s => s.name)));
          const c = t.days[0].stops.find(s => s.meal === 'lunch') || t.days[0].stops[0], km = p => Math.hypot(p.lat - c.lat, (p.lng - c.lng) * 0.75);
          t.places.filter(p => p.kind === 'restaurant' && !used.has(p.name) && !p.kosher).sort((a, b) => km(a) - km(b)).slice(0, 2).forEach(p => p.kosher = true);
          localStorage.setItem('masa-trips', JSON.stringify(all)); })()""")
        await pg.reload(); await pg.wait_for_selector(".savedtrip", timeout=10000); await pg.click(".savedtrip >> nth=0"); await pg.wait_for_selector(".triphero", timeout=15000)
        await pg.wait_for_selector("#agent", timeout=8000)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        last = await say("תקצר את הטיול ביום")
        check(len((await trip())["days"]) == n0 and "לא הורדתי" in last, f"a day with a booking stays ({last[:120]!r})")
        # 5. a named day with nothing fixed after it... day 1 here is followed by the booking, so it stays too
        last = await say("תוריד את יום 1")
        check(len((await trip())["days"]) == n0, f"no day drops while a booking would move to another date ({last[:100]!r})")

        kos = {x["name"] for x in (await trip())["places"] if x.get("kosher")}
        last = await say("תחליף את כל הארוחות לכשרות")
        ms = [s for d in (await trip())["days"] for s in d["stops"] if s.get("meal") in ("lunch", "dinner")]
        check("החלפתי" in last and any(s["name"] in kos for s in ms), f"with kosher places in the lists, meals go there ({last[:120]!r})")
        check(all(s["name"] in kos for s in ms if s.get("_added")), "every meal it swapped is a kosher place")
        check(any(s.get("booked") for d in (await trip())["days"] for s in d["stops"]), "the booking stays as it was")
        check(calls["n"] == 0, f"the device did it all, without asking the server ({calls['n']} calls)")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("ALL PASS" if not FAILS else f"{len(FAILS)} FAILED")
    if FAILS: raise SystemExit(1)

asyncio.run(main())
