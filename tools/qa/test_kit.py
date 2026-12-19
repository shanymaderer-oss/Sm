"""The trip kit ('everything a trip needs'): each item links to the sites already filled with the city, dates and travelers;
marking an item closed is kept; a partner id from settings is added to that site's links only, and a bad one is ignored."""
import asyncio, os, sys, re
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
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block", accept_downloads=True)
        pg = await ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": [{"id": "bg", "type": "background", "paint": {"background-color": "#ece6da"}}]})
            return await route.abort()
        await pg.route("**/*", r)
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(800)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(400); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=30000); await pg.wait_for_timeout(600)
        start = await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0].opts.start")
        await pg.click(".folders [data-folder=book]"); await pg.wait_for_selector("div.kit [data-kit]")
        titles = await pg.evaluate("[...document.querySelectorAll('.kithead b')].map(b => b.innerText)")
        check(len(titles) >= 8, f"the kit lists what a trip needs ({titles})")
        for need in ["טיסות", "לינה", "ביטוח", "מהשדה", "eSIM", "סיורים", "כניסה"]:
            check(any(need in t for t in titles), f"kit has '{need}'")
        links = await pg.evaluate("[...document.querySelectorAll('.kit a.chipbtn')].map(a => a.href)")
        ours = await pg.evaluate("[...document.querySelectorAll('.kit')].filter(k => !k.querySelector('[data-kit=tables]')).flatMap(k => [...k.querySelectorAll('a.chipbtn')].map(a => a.href))")
        # the agent's "book everything" rows may call a restaurant with no site: only a bare tel: number, nothing else
        bad = [l for l in ours if not l.startswith("https://") and not re.fullmatch(r"tel:\+?\d{6,15}", l)]; check(not bad, f"every link we build is https or a restaurant's phone number (a restaurant's own site may be http) ({bad[:2]})")
        from urllib.parse import unquote
        kiwi = [unquote(l) for l in links if "kiwi.com" in unquote(l)]
        check(kiwi and "/fco/" in kiwi[0] and start in kiwi[0], f"flights are filled with the airport and dates ({kiwi[:1]})")
        check(not any(x in l for l in links for x in ("skyscanner.", "kayak.", "google.com/travel", "discovercars.", "viator.")), "only our partner sites for flights, cars and tours")
        bk = [l for l in links if "booking.com" in unquote(l)]
        check(bk and f"checkin={start}" in unquote(bk[0]) and bk[0].startswith("https://www.stay22.com/allez/booking?aid=masaplanner&"), "lodging search has the dates, through our Stay22 partner link")
        tp = [l for l in links if l.startswith("https://tp.media/r?")]
        check(any("klook.com" in l and "Rome" in l for l in tp) and any("tiqets.com" in l and "Rome" in l for l in tp), "tours are searched in the trip's city, through our Klook and Tiqets partner links")
        check(all("marker=799451" in l and "trs=594662" in l for l in tp), "every partner redirect carries our partner id and site id")
        for brand in ["airalo.com", "saily.com", "welcomepickups.com", "kiwitaxi.com"]:
            check(any(brand in l for l in tp) and not any(brand in l for l in links if not l.startswith("https://tp.media/")), f"{brand} links go through our partner redirect")
        av = [l for l in links if "aviasales.com/search/TLV" in l]
        check(av and "marker=799451" in av[0], f"flights on Aviasales, with our partner id ({av[:1]})")
        # partnerships (Travelpayouts): Aviasales, Tiqets and Klook only; no id on other sites, and the notice says links may be partner links
        check(not any("aid=" in l or "marker=" in l for l in links if "aviasales" not in l and not l.startswith("https://tp.media/r?") and not l.startswith("https://www.stay22.com/allez/")) and await pg.locator("text=חלק מהקישורים הם של שותפים").count() > 0, "partner ids only where there is a partnership, and the partner notice is shown")
        # mark closed, kept after reload
        await pg.click("[data-kit=insurance]"); await pg.wait_for_timeout(300)
        await pg.reload(); await pg.wait_for_timeout(1000)
        await pg.click(".savedtrip >> nth=0"); await pg.wait_for_selector(".triphero"); await pg.click(".folders [data-folder=book]"); await pg.wait_for_selector("div.kit [data-kit]")
        check(await pg.is_checked("[data-kit=insurance]"), "a closed item stays closed")
        check(await pg.evaluate("document.querySelector('[data-kit=insurance]').closest('.kit').classList.contains('done')"), "a closed item is folded")
        # partners: one line of settings adds our id to that site only; a bad value is ignored
        await pg.evaluate("""window.MASA_PARTNERS = { "booking.com": { aid: "1234567" }, "getyourguide.com": { partner_id: "bad\\"><x" } }""")
        await pg.click("#nav button[data-k=plan]"); await pg.wait_for_timeout(300); await pg.click(".folders [data-folder=book]"); await pg.wait_for_selector("div.kit [data-kit]")
        links = await pg.evaluate("[...document.querySelectorAll('.kit a.chipbtn')].map(a => a.href)")
        check(all("aid=1234567" in l for l in links if "booking.com" in l) and any("booking.com" in l for l in links), "the partner id is on every Booking link")
        check(not any("aid=" in l for l in links if "booking.com" not in l), "and only on Booking links")
        check(not any("partner_id" in l for l in links), "a bad partner value is ignored")
        check(await pg.locator("text=חלק מהקישורים הם של שותפים").count() > 0, "with partners, the notice is shown")
        await pg.evaluate("window.MASA_PARTNERS = null")
        # live events search (Tavily, through our server): shown, never saved. The test server is mocked on localhost only.
        if "localhost" not in URL and "127.0.0.1" not in URL:
            print("SKIP live events search: needs the local test server")
        else:
          await pg.route("**/__ai/fresh", lambda route: route.fulfill(json={"results": [{"title": "Zzyzx Winter Festival", "url": "https://www.turismoroma.it/en/xmas", "snippet": "Dec 1 to Jan 6"}], "via": "Tavily"}))
          await pg.evaluate("localStorage.setItem('masa-ai-test','1')")
          await pg.reload(); await pg.wait_for_timeout(1000)
          await pg.click(".savedtrip >> nth=0"); await pg.wait_for_selector(".triphero"); await pg.click(".folders [data-folder=book]"); await pg.wait_for_selector("div.kit [data-kit]")
          await pg.click("#freshEvents"); await pg.wait_for_selector(".freshlist", timeout=5000)
          check("Zzyzx" in await pg.inner_text(".freshlist"), "events in the city come from a live search")
          check(await pg.evaluate("!JSON.stringify(Object.assign({}, localStorage)).includes('Zzyzx')"), "search results are never saved")
          await pg.evaluate("localStorage.removeItem('masa-ai-test')")
        await pg.screenshot(path=os.environ.get("QA_OUT", "/tmp/masa-qa/") + "kit.png", full_page=False)
        # the trip in the calendar
        await pg.click(".folders [data-folder=book]"); await pg.wait_for_selector("#toCal")
        async with pg.expect_download() as dl:
            await pg.click("#toCal")
        d = await dl.value; ics = open(await d.path(), encoding="utf-8", newline="").read()
        events = ics.count("BEGIN:VEVENT")
        check(ics.startswith("BEGIN:VCALENDAR") and "TZID=Europe/Rome" in ics and events >= 15, f"the calendar file has the stops at Rome time ({events} events)")
        check("BEGIN:VALARM" in ics and "לסגור לטיול לרומא" in ics, "it reminds when to close what is still open")
        check(all(len(l.encode()) <= 75 for l in ics.split("\r\n")), "long lines are folded as calendars expect")
        # the trip as a picture to share
        await pg.click("#nav button[data-k=plan]"); await pg.wait_for_selector("#shareTrip")
        async with pg.expect_download() as dl:
            await pg.click("#shareTrip")
        d = await dl.value; path = await d.path()
        size = os.path.getsize(path)
        check(d.suggested_filename.endswith(".png") and size > 30000, f"the trip becomes a picture to share ({d.suggested_filename}, {size // 1000}KB)")
        # before you fly: the country's info loads when the screen opens
        await pg.click("#nav button[data-k=plan]"); await pg.wait_for_timeout(400)
        await pg.click(".folders [data-folder=before]"); await pg.wait_for_selector("#infoCard")
        if await pg.locator("#infoCard").count():
            await pg.click("#infoCard"); await pg.wait_for_selector(".factgrid", timeout=8000); await pg.wait_for_timeout(300)
            txt = await pg.inner_text(".screen")
            check("חירום" in txt and "112" in txt and "שקעים" in txt and "מי ברז" in txt, "before you fly: emergency number, plugs and tap water for the country")
            check("משפטים" not in txt, "no phrases card")
            await pg.click("#backInfo"); await pg.wait_for_timeout(300)
        # how to get around: taxi and transport apps for the country
        await pg.wait_for_selector("#moveCard")
        if await pg.locator("#moveCard").count():
            await pg.click("#moveCard"); await pg.wait_for_timeout(600)
            txt = await pg.inner_text(".screen"); hrefs = await pg.eval_on_selector_all(".screen a", "a => a.map(x => x.href)")
            check("אפליקציות להוריד" in txt and any("free-now.com" in h or "uber.com" in h for h in hrefs) and any("moovitapp" in h for h in hrefs), "taxi and transport apps to download")
            await pg.click("#backMove"); await pg.wait_for_timeout(300)
        # a city that is not one of our ready cities (Miami, built live) has no slug: every trip screen still opens
        await pg.evaluate("(() => { const a = JSON.parse(localStorage.getItem('masa-trips')); a[0].slug = null; a[0].city = 'מיאמי'; a[0].cityEn = 'Miami'; a[0].cc = 'us'; localStorage.setItem('masa-trips', JSON.stringify(a)); })()")
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(800)
        e0 = len(errs)
        await pg.click(".savedtrip >> nth=0"); await pg.wait_for_selector(".triphero")
        for sel in [".folders [data-folder=book]", ".folders [data-folder=before]", ".folders [data-folder=together]", "#nav button[data-k=discover]", "#nav button[data-k=guide]", "#nav button[data-k=plan]"]:
            await pg.click(sel); await pg.wait_for_timeout(600)
        check(len(errs) == e0, f"a city that is not ready: bookings, discover and the guide open with no errors {errs[e0:e0+2]}")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILED:" if FAILS else "ALL PASSED", FAILS)
    sys.exit(1 if FAILS else 0)
asyncio.run(main())
