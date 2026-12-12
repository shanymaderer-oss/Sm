"""Book everything (2026-11-30): at the top of the bookings screen the agent lists everything in the trip to book, the most
urgent first (tickets, a table it chose, a free tour), each with a button that already has the date in it and
"כבר נסגר ✓". Pressing a booking button asks "נסגר?" in the row; yes puts ✓ on the stop (s.booked), the ✓ can be taken
off again, and "מה צריך להזמין?" in the chat leads to this list. Masa never books by itself. The smart guide is simulated."""
import asyncio, os, json, re
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
FAILS = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: FAILS.append(what)

async def main():
    if "localhost" not in URL and "127.0.0.1" not in URL: print("SKIP: runs on a local copy (the guide is simulated)"); return
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx = await b.new_context(viewport={"width": 400, "height": 860}, service_workers="block")
        pg = await ctx.new_page(); errs = []; seen = {"calls": 0}
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if "/__ai/generate" in u:
                body = json.loads(route.request.post_data or "{}"); txt = json.dumps(body, ensure_ascii=False)
                if "trip planner inside" not in txt: return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})
                seen["calls"] += 1
                prm = body["contents"][-1]["parts"][0]["text"]
                m = re.findall(r"^p(\d+) (.+?) \[restaurant", prm, re.M)[0]
                seen["rest"] = m[1].strip()
                j = {"say": f"בחרתי את {m[1].strip()}. כדי לשמור שולחן, לוחצים על הכפתור.", "actions": [{"do": "appt", "day": 1, "time": "20:00", "minutes": 90, "title": f"ארוחת ערב ב-{m[1].strip()}", "place": f"p{m[0]}", "party": 4}], "chips": []}
                return await route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps(j, ensure_ascii=False)}]}}]})
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await ctx.route("**/*", r)
        trip = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0]")
        await pg.goto(URL + "/index.html"); await pg.evaluate("localStorage.setItem('masa-ai-test','1')"); await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(600)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000); await pg.wait_for_selector("#agent", timeout=8000)
        await pg.evaluate("window.open = () => null")
        # a table the agent chose, for four
        # on a slow runner the plan screen may still be drawn again right after the build, which empties the box before
        # Enter reaches it (the nightly run asked the guide 0 times on 10.12 and 11.12): send again while nothing was asked
        tries = 0
        while not seen["calls"] and tries < 3:
            tries += 1
            await pg.wait_for_selector("#agentIn", timeout=8000)
            await pg.fill("#agentIn", "תזמין לנו שולחן להערב ב-8 לארבעה"); await pg.press("#agentIn", "Enter"); await pg.wait_for_timeout(2500)
            # the (simulated) guide may answer later: wait for it rather than a fixed time
            for _ in range(20):
                if seen["calls"]: break
                await pg.wait_for_timeout(300)
        for _ in range(50):
            if "rest" in seen and [s for s in (await trip())["days"][0]["stops"] if s.get("reserve")]: break
            await pg.wait_for_timeout(300)
        if tries > 1: print(f"note: the message went through on try {tries}")
        check("rest" in seen, f"the guide was asked to choose a restaurant ({seen['calls']} calls)")
        if "rest" not in seen:
            bar = await pg.evaluate("document.querySelector('#agent')?.innerText.slice(0, 300) || 'no #agent'")
            print("agent bar:", bar, "| box:", await pg.evaluate("document.querySelector('#agentIn')?.value"), "| errors:", errs[:2])
            print("FAILS:", FAILS); raise SystemExit(1)
        rest = seen["rest"]
        st = [s for s in (await trip())["days"][0]["stops"] if s.get("reserve")]
        check(st and st[0].get("party") == 4 and not st[0].get("booked"), f"the table keeps the party size and is not marked closed ({st and st[0].get('party')})")
        # the bookings screen
        await pg.click("[data-folder=book]"); await pg.wait_for_selector("#bookAll", timeout=8000)
        rows = pg.locator("#bookAll li")
        names = [re.sub(r"\s+", " ", x) for x in await pg.locator("#bookAll li b").all_inner_texts()]
        t = await trip()
        need = [s["name"] for d in t["days"] for s in d["stops"] if (s.get("booking") or {}).get("needed") or s.get("reserve")]
        check(len(names) >= len(need) and all(n in names for n in need), f"every place to book is listed ({len(names)} rows, {len(need)} needed)")
        check(any(rest in n for n in names), "the table it chose is in the list")
        # the most urgent first: tickets are booked ~3 weeks ahead, a table ~3 days ahead, so on a trip in 3 weeks tickets come first
        rows_info = await pg.evaluate("Masa.agent._bookRows(JSON.parse(localStorage.getItem('masa-trips'))[0]).open.map(r => r.due)")
        check(rows_info == sorted(rows_info), f"sorted by urgency ({rows_info[:6]})")
        tags = await pg.locator("#bookAll li .tag").all_inner_texts()
        check(all(re.search(r"היום|כדאי עכשיו|עד \d+\.\d+|מהשיחה", x) for x in tags), f"each row says when to book ({tags[:4]})")
        # buttons carry the date
        hrefs = await pg.locator("#bookAll a[data-bkdo=go]").evaluate_all("a => a.map(x => x.href)")
        check(any("date_from=" in h for h in hrefs) or any("wa.me" in h and "%" in h for h in hrefs), f"booking buttons carry the date ({hrefs[:3]})")
        trow = rows.filter(has_text=rest).first
        th = await trow.locator("a[data-bkdo=go]").evaluate_all("a => a.map(x => x.href)")
        check(len(th) >= 1, f"the table row has a booking button ({th})")
        wa = [h for h in th if "wa.me" in h]
        if wa: check(("4" in wa[0]) and "20%3A00" in wa[0], f"the WhatsApp message has 4 people and 20:00 ({wa[0][:120]})")
        all_btn = await pg.locator("#bookAll .chipbtn").evaluate_all("a => a.map(x => x.getBoundingClientRect().height)")
        check(all_btn and min(all_btn) >= 40, f"buttons are big enough to tap ({min(all_btn) if all_btn else None})")
        txt = await pg.inner_text("#bookAll")
        check(not re.search(r"הזמנתי|שילמתי|ההזמנה בוצעה", txt) and "לא מזמין ולא משלם" in txt, "never claims it booked; says Masa does not book or pay")
        # press the table's booking button: the row asks if it was closed
        async with ctx.expect_page() as pop:
            await trow.locator("a[data-bkdo=go]").first.click()
        await (await pop.value).close()
        await pg.wait_for_timeout(1000)
        trow = pg.locator("#bookAll li").filter(has_text=rest).first
        check(await trow.locator("p", has_text="נסגר ב-").count() == 1, "after the button, the row asks whether it was closed")
        check((await trip())["days"][0]["stops"] and any(s.get("bookOpen") for s in (await trip())["days"][0]["stops"] if s.get("reserve")), "the table is marked as started")
        await trow.locator("[data-bkdo=yes]").click(); await pg.wait_for_timeout(500)
        st = [s for s in (await trip())["days"][0]["stops"] if s.get("reserve")][0]
        check(st.get("booked") is True and st.get("kindHe") == "שולחן שמור", "yes: ✓ on the stop (saved)")
        drow = pg.locator("#bookAll li.done").filter(has_text=rest)
        check(await drow.count() == 1, "the row moves to the closed ones")
        foc = await pg.evaluate("document.activeElement?.closest('#bookAll li')?.innerText || ''")
        check(rest in foc, "the focus stays on the same row")
        check("סגורים" in await pg.inner_text("#bookAllH"), "the header counts open and closed")
        # a ticket marked closed straight away
        first_open = pg.locator("#bookAll li:not(.done)").first
        nm = (await first_open.locator("b").inner_text()).strip() if await first_open.count() else ""
        if nm:
            await first_open.locator("[data-bkdo=yes]").click(); await pg.wait_for_timeout(400)
            check(any(s["name"] == nm and s.get("booked") for d in (await trip())["days"] for s in d["stops"]), f"'כבר נסגר ✓' marks {nm}")
        # taking the ✓ off again
        await pg.locator("#bookAll li.done").filter(has_text=rest).locator("[data-bkdo=undo]").click(); await pg.wait_for_timeout(400)
        st = [s for s in (await trip())["days"][0]["stops"] if s.get("reserve")][0]
        check(not st.get("booked") and st.get("kindHe") == "שולחן", "the ✓ can be taken off")
        # still there after the screen is drawn again (a kit tick redraws it)
        await pg.click("[data-folder=plan]"); await pg.wait_for_timeout(500); await pg.click("[data-folder=book]"); await pg.wait_for_selector("#bookAll", timeout=5000)
        check(await pg.locator("#bookAll").count() == 1, "the list is drawn once when coming back")
        # from the chat: "מה צריך להזמין?" leads to the list
        n = seen["calls"]
        await pg.click("[data-folder=plan]"); await pg.wait_for_timeout(500)
        await pg.locator("#nav button", has_text="הסוכן").first.click(); await pg.wait_for_selector("#askInput", timeout=8000)
        await pg.fill("#askInput", "מה צריך להזמין?"); await pg.press("#askInput", "Enter"); await pg.wait_for_timeout(700)
        check(seen["calls"] == n, "answered on the device")
        go = pg.locator("#log .msg.bot:last-child [data-gact]", has_text="לפי דחיפות")
        check(await go.count() == 1, "the answer has a button to the list by urgency")
        if await go.count():
            await go.click(); await pg.wait_for_selector("#bookAll", timeout=8000)
            check(True, "the button opens the bookings screen with the list")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILS:", FAILS)
    raise SystemExit(1 if FAILS else 0)
asyncio.run(main())
