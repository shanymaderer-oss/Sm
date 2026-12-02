"""The assistant says hello under a trip built a moment ago (2026-12-02: of 38 visitors from a Facebook post, 27 built a
trip and almost none wrote to the assistant, which waited silently at the bottom of the route). Once per trip, only on
a fresh trip, closable; an older trip or the sample trip show no greeting."""
import asyncio, os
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
        pg = await ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        async def r(route):
            u = route.request.url
            if u.startswith(URL): return await route.continue_()
            if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": []})
            return await route.abort()
        await pg.route("**/*", r)
        await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(500)
        await pg.fill("#gq", "רומא"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
        await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=40000)
        await pg.wait_for_selector("#agent .agentsay", timeout=10000)
        say = await pg.inner_text("#agent .agentsay")
        check("הטיול מוכן" in say and "כתבו לי מה לשנות" in say, f"a fresh trip: the assistant says hello ({say[:60]!r})")
        check(await pg.locator("#agent .agentchips button").count() >= 2, "with suggestions to tap")
        await pg.click("#agentX"); await pg.wait_for_timeout(300)
        check(await pg.locator("#agent .agentsay").count() == 0, "× closes it")
        # the same trip opened again later: no greeting
        await pg.reload(); await pg.wait_for_timeout(1500)
        await pg.evaluate("document.querySelector('[data-open], .tripcard, .savedtrip')?.click()")
        await pg.wait_for_timeout(1500)
        print("agent bar after reload:", await pg.locator("#agent").count(), "saved flag:", await pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0].agentHi"))
        if await pg.locator("#agent").count():
            check(await pg.locator("#agent .agentsay").count() == 0, "the same trip again: no second greeting")
        check(not errs, f"no page errors {errs[:2]}")
        await b.close()
    print("FAILS:", FAILS)
    raise SystemExit(1 if FAILS else 0)
asyncio.run(main())
