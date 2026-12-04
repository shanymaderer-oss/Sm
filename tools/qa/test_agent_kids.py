"""A new trip with children gets the place just for them (2026-12-04, the assistant's backlog: "גילאים לעומק"). The zoo or
theme park of a city is often outside the walking area of the first build (Rome's Bioparco is 2.3 km out, so a family
trip in Rome had no zoo at all). Right after the build the agent puts the best one (up to 8 km) into the nearest day,
takes out the weakest sights of that day to make room (never a famous one, a meal or a fixed hour), says so in its
hello, and one tap undoes it. Adults only: nothing changes. From the home screen sentence too. All on the device: the
smart guide is never asked."""
import asyncio, os, json
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        pg = await ctx.new_page(); errs = []; ai = {"n": 0}
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if "/__ai/generate" in u:
                ai["n"] += 1
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        trip = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        kidsKinds = lambda t: [(i, s["name"]) for i, d in enumerate(t["days"]) for s in d["stops"] if s.get("kind") in ("zoo", "themepark")]

        async def build(city, ages):
            await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.clear(); sessionStorage.clear()"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(500)
            await pg.fill("#gq", city); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
            for a in ages: await pg.click(f"#ages button[data-v={a}]")
            await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000)
            await pg.wait_for_selector("#agent .agentsay", timeout=10000); await pg.wait_for_timeout(1200)

        # Rome with kids: the zoo comes in, and the hello says where and what made room
        await build("רומא", ["kids", "adults"])
        t = await trip(); z = kidsKinds(t)
        say = await pg.inner_text("#agent .agentsay")
        check(len(z) == 1, f"Rome with kids: one zoo or theme park in the trip ({z})")
        if z:
            di, name = z[0]
            check(0 < di < len(t["days"]) - 1, f"not on the arrival or the last day (day {di + 1} of {len(t['days'])})")
            check("הטיול מוכן" in say and "בגלל שאתם עם ילדים" in say and name in say and t["days"][di]["label"] in say, f"the hello says what it did and on which day ({say[:200]!r})")
            check(any("בשביל הילדים" in (s.get("signals") or []) for s in t["days"][di]["stops"]), "the stop says why it is there")
            meals = [s for s in t["days"][di]["stops"] if s.get("meal") and s.get("meal") != "hotel"]
            check(len(meals) >= 2, f"the meals of that day stay ({[s['name'] for s in meals]})")
            times = [s.get("time") for s in t["days"][di]["stops"]]
            check(all(times) and times == sorted(times, key=lambda x: (int(x.split(':')[0]) < 5, x)), f"the day has times in order ({times})")
        check(not any(k in ("bar", "club") for d in t["days"] for s in d["stops"] for k in [s.get("kind")]), "still no bars with kids")
        # undo: everything back
        await pg.click("#agentUndo"); await pg.wait_for_timeout(800)
        t2 = await trip()
        check(not kidsKinds(t2), f"one tap undoes it ({kidsKinds(t2)})")
        check("החזרתי" in await pg.inner_text("#agent .agentsay"), "and says so")
        # opened again later: it does not come back by itself
        await pg.reload(); await pg.wait_for_timeout(1200)
        await pg.evaluate("document.querySelector('[data-open], .tripcard, .savedtrip')?.click()"); await pg.wait_for_timeout(1500)
        check(not kidsKinds(await trip()), "opening the trip again does not put it back")

        # adults only: nothing added, the plain hello
        await build("רומא", ["adults"])
        t = await trip(); say = await pg.inner_text("#agent .agentsay")
        check(not kidsKinds(t) and "בגלל שאתם עם" not in say and "הטיול מוכן" in say, f"adults only: no zoo, the plain hello ({kidsKinds(t)})")
        check(await pg.locator("#agentUndo").count() == 0, "and nothing to undo")

        # a sentence on the home screen with kids: the same, after what was understood
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.clear(); sessionStorage.clear()"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        await pg.fill("#destInput", "3 ימים ברומא עם ילדים"); await pg.press("#destInput", "Enter")
        await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent .agentsay", timeout=8000); await pg.wait_for_timeout(1200)
        t = await trip(); say = await pg.inner_text("#agent .agentsay")
        check(len(kidsKinds(t)) == 1 and "בניתי לכם" in say and "בגלל שאתם עם ילדים" in say, f"from the home sentence: built, and the zoo is in ({kidsKinds(t)}, {say[:160]!r})")
        check(say.index("בניתי לכם") < say.index("בגלל שאתם"), "what was understood comes first")
        btn = pg.locator("#agentUndo")
        check(await btn.count() == 1 and (await btn.bounding_box())["height"] >= 40, "the undo button is there and big enough to tap")

        check(ai["n"] == 0, f"the smart guide is never asked for this ({ai['n']})")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILS:", FAILS)
    raise SystemExit(1 if FAILS else 0)
asyncio.run(main())
