"""'Where do you sleep?' on the goals screen: the trip starts from that hotel each day and stays closer to it.
Also checks the simpler goals screen: the extras are folded and the mode is explained in one line."""
import asyncio, os, sys, math
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)
def km(a, b):
    R = 6371; p1, p2 = math.radians(a["lat"]), math.radians(b["lat"]); dp = p2 - p1; dl = math.radians(b["lng"] - a["lng"])
    return 2 * R * math.asin(math.sqrt(math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        pg = await ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": [{"id": "bg", "type": "background", "paint": {"background-color": "#ece6da"}}]})
            return await route.abort()
        await pg.route("**/*", r)
        async def build(hotel):
            await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(700)
            await pg.evaluate("localStorage.removeItem('masa-trips')")
            await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(400); await Q.to_stay(pg)
            if hotel: await pg.fill("#hotelInput", hotel)
            await Q.to_goals(pg)
            await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=30000); await pg.wait_for_timeout(500)
            return await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(700)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(400); await Q.to_stay(pg)
        check(await pg.locator("#hotelInput").is_visible(), "'where do you sleep' is its own step")
        # the hotel field is a search: the city's hotels as you type, pick one, and it says it found it
        await pg.fill("#hotelInput", "Concilia"); await pg.wait_for_timeout(600)
        opts = await pg.locator("#hotelSug [data-h]").all_inner_texts()
        check(any("Conciliazione" in o for o in opts), f"typing suggests the city's hotels ({opts[:3]})")
        if opts:
            await pg.click("#hotelSug [data-h] >> nth=0")
            ok = await pg.inner_text("#hotelOk")
            check("מצאנו" in ok and "Conciliazione" in ok, f"after choosing, it says it found the hotel ({ok!r})")
            await pg.fill("#hotelInput", "Concilia"); await pg.wait_for_timeout(300)
            check("מצאנו" not in await pg.inner_text("#hotelOk"), "changing the text takes the confirmation away")
            await pg.click("#hotelSug [data-h] >> nth=0")
            await Q.to_goals(pg)
            check(await pg.locator("details.moreprefs:not([open])").count() == 1, "budget, food, transport, access and pace are folded under 'more'")
            await pg.click("[data-mode=mine]")
            check("סביבם" in await pg.inner_text("#modeHint"), "the chosen way to build is explained in one line")
            await pg.click("[data-mode=auto]")
            await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=30000); await pg.wait_for_timeout(400)
            tp = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
            check("Conciliazione" in (tp.get("hotel") or {}).get("name", ""), "the chosen hotel is the trip's hotel")
        # a hotel from the map search, right next to another hotel: the chosen one, not its neighbor
        HR = [{"osm_type": "node", "osm_id": 77, "category": "tourism", "type": "hotel", "lat": "41.9009", "lon": "12.4935", "name": "Hotel Artemide", "display_name": "Hotel Artemide, 22, Via Nazionale, Roma", "address": {"road": "Via Nazionale", "house_number": "22"}, "namedetails": {"name": "Hotel Artemide"}}]
        await pg.route("**/nominatim.openstreetmap.org/search**", lambda rt: rt.fulfill(json=HR if "artemide" in rt.request.url.lower() else []))
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(700)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(400); await Q.to_stay(pg)
        await pg.fill("#hotelInput", "Hotel Artemide"); await pg.wait_for_timeout(1500)
        await pg.locator("#hotelSug [data-h]", has_text="Artemide").first.click()
        await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=30000); await pg.wait_for_timeout(400)
        tp = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        check("Artemide" in (tp.get("hotel") or {}).get("name", ""), f"a hotel picked from the map is the trip's hotel, not the one next door ({(tp.get('hotel') or {}).get('name')})")
        base = await build("")
        t = await build("Hotel della Conciliazione")
        h = t.get("hotel")
        check(bool(h) and "Conciliazione" in h["name"], f"the hotel is found ({h and h['name']})")
        firsts = [d["stops"][0] for d in t["days"]]
        check(all(s.get("meal") == "hotel" for s in firsts), "every day starts from the hotel")
        if h:
            stops = lambda tr: [s for d in tr["days"] for s in d["stops"] if s.get("meal") != "hotel"]
            # each day is one area and the must-sees are spread over the city, so a far day can stay; what the hotel changes
            # is how much of the trip is close to it: a bigger share of the stops within a kilometer (days that run late lose
            # their last sights, so the count alone can drop), and the average no farther than before (10%).
            # Measured with a hotel by Termini, an area a 3-day trip without a hotel does not reach: since Rome's data of
            # 5.12 the trip without a hotel already has a Vatican day, so next to the Vatican there is nothing left to change.
            tc = await build("Palladium Palace"); hc = tc.get("hotel")
            check(bool(hc) and "Palladium" in hc["name"], f"a hotel by Termini is found ({hc and hc['name']})")
            if hc:
                avg = lambda tr: sum(km(hc, s) for s in stops(tr)) / max(1, len(stops(tr)))
                a0, a1 = avg(base), avg(tc)
                near = lambda tr: sum(1 for s in stops(tr) if km(hc, s) <= 1)
                n0, n1 = near(base), near(tc)
                c0, c1 = len(stops(base)), len(stops(tc))
                check(n1 / max(1, c1) > n0 / max(1, c0) and a1 <= a0 * 1.1, f"the trip stays closer to the hotel ({n0}/{c0} stops within 1 km without it, {n1}/{c1} with it; {a0:.2f} km on average without it, {a1:.2f} with it)")
            # leaving the hotel takes no time: the first stop of the day is not later than without a hotel
            first = lambda tr: [next(s["time"] for s in d["stops"] if s.get("meal") != "hotel") for d in tr["days"]]
            f0, f1 = first(base), first(t)
            check(all(b <= a for a, b in zip(f0, f1)), f"the hotel does not make the day start later ({f0} without it, {f1} with it)")
            # a day that runs late loses its last minor sights, never a must-see like the Colosseum
            check(any(s.get("must") and "קולוסיאום" in s["name"] for s in stops(t)), "the Colosseum stays in the trip with a hotel")
        t2 = await build("Hotel Nowhere Imaginary 123")
        check(not t2.get("hotel") and "לא מצאנו" in await pg.inner_text(".screen"), "a hotel we cannot find is said plainly, and the trip is still built")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILED:" if FAILS else "ALL PASSED", FAILS)
    sys.exit(1 if FAILS else 0)
asyncio.run(main())
