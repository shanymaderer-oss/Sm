"""Weather and opening hours in the agent's decisions, during the trip: rain in the next hours on an outdoor stop of
today → the tip offers an indoor place of the city near it at the same hour (one tap, undo); a stop closed at its planned
hour (its day off) → an open place like it near by, or tomorrow. The AI is told the rain hours and which stops are closed
at their hour. Nothing when the forecast is dry and every stop is open."""
import asyncio, os, sys
from playwright.async_api import async_playwright
import flow as Q
URL = os.environ.get("QA_URL", "http://localhost:8790")
OUT = os.environ.get("QA_OUT", "/tmp/masa-qa/")
RAIN = {"on": True}
def meteo():
  times = [f"2026-11-0{d}T{h:02d}:00" for d in (3, 4) for h in range(24)]
  wet = lambda x: RAIN["on"] and x.startswith("2026-11-03") and 12 <= int(x[11:13]) <= 14
  return {"hourly": {"time": times, "precipitation_probability": [85 if wet(x) else 5 for x in times], "weather_code": [63 if wet(x) else 1 for x in times]},
          "daily": {"time": [], "temperature_2m_max": [], "temperature_2m_min": []}}
# day 1 at 10:50: the stops before the k-th are passed, the k-th is next at 11:00 (open), stop k+1 gets (kind, time, hours)
EDIT = """([kind, time, hours, nextHours]) => { const L = JSON.parse(localStorage.getItem('masa-trips')), t = L[0], d = t.days[0];
  t.opts.start = '2026-11-03'; t.done = {};
  const k = d.stops.findIndex((s, i) => i > 0 && !s.isHotel && !s.meal);
  d.stops.forEach((s, i) => { delete s.hours; if (i < k && !s.isHotel) { s.time = '07:00'; s._min = 30; } else if (!s.meal && !s.isHotel && i > k + 1) { s.kind = 'museum'; } });
  const s = d.stops[k]; s.time = '11:00'; s._min = 60; s.hours = nextHours; s.kind = 'museum'; delete s.at; delete s.booked; delete s.asked;
  let j = k + 1; while (d.stops[j] && (d.stops[j].meal || d.stops[j].isHotel)) j++;
  const o = d.stops[j]; o.kind = kind; o.time = time; o._min = 60; o.hours = hours; o.lat = 50.0875; o.lng = 14.4213; delete o.at; delete o.booked; delete o.asked; delete o.meal;
  localStorage.setItem('masa-trips', JSON.stringify(L)); return [s.name, o.name]; }"""
async def main():
  ok = []
  async with async_playwright() as p:
    b = await p.chromium.launch()
    ctx = await b.new_context(viewport={"width": 400, "height": 860}, timezone_id="Europe/Prague", geolocation={"latitude": 50.087, "longitude": 14.421}, permissions=["geolocation"])
    async def r(route):
      u = route.request.url
      if "/__ai/" in u: return await route.fulfill(status=503, json={"error": "off"})
      if u.startswith(URL): return await route.continue_()
      if "api.open-meteo.com" in u: return await route.fulfill(json=meteo(), headers={"access-control-allow-origin": "*"})
      if "openfreemap.org/styles" in u: return await route.fulfill(json={"version": 8, "sources": {}, "layers": [{"id": "bg", "type": "background", "paint": {"background-color": "#ece6da"}}]}, headers={"access-control-allow-origin": "*"})
      return await route.abort()
    await ctx.route("**/*", r)
    pg = await ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    await pg.clock.install(time="2026-11-03T10:50:00+01:00")
    await pg.goto(URL + "/index.html"); await pg.wait_for_timeout(500)
    await pg.fill("#gq", "פראג"); await pg.press("#gq", "Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
    await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero", timeout=25000); await pg.wait_for_timeout(1000)
    tip = lambda: pg.evaluate("document.getElementById('nowTip')?.innerText || ''")
    stops = lambda: pg.evaluate("JSON.parse(localStorage.getItem('masa-trips'))[0].days[0].stops.map(s => [s.name, s.time, s.kind])")
    async def reopen(edit):
      names = await pg.evaluate(EDIT, edit)
      await pg.reload(); await pg.wait_for_selector(".savedtrip", timeout=10000); await pg.click(".savedtrip >> nth=0")
      await pg.wait_for_selector(".triphero"); await pg.wait_for_selector("#agent", timeout=10000); await pg.wait_for_timeout(900)
      return names
    # 1. rain from 12:00 on a park at 12:30: an indoor place near it, at the same hour
    nxt, park = await reopen(["park", "12:30", None, "Mo-Su 09:00-18:00"])
    t1 = await tip(); print("rain:", park, "|", t1.replace("\n", " | ")); ok.append("צפוי גשם" in t1 and "12:00" in t1 and park in t1 and "מקורה" in t1)
    btn = pg.locator("#nowTip button[data-tip]").first
    h = await btn.evaluate("e => e.getBoundingClientRect().height"); print("button height:", h); ok.append(h >= 44)
    places = await pg.evaluate("Object.fromEntries(JSON.parse(localStorage.getItem('masa-trips'))[0].places.map(p => [p.name, p.kind]))")
    await btn.click(); await pg.wait_for_timeout(500)
    d1 = await stops(); say = await pg.evaluate("document.querySelector('.agentsay')?.innerText || ''")
    swapped = [s for s in d1 if s[1] == "12:30"]
    print("swapped:", swapped, "|", say[:140]); ok.append(park not in [s[0] for s in d1] and swapped and swapped[0][0] in places and swapped[0][2] in ("museum", "gallery", "market", "mall", "church", "attraction") and "בגלל הגשם" in say)
    await pg.click("#agentUndo"); await pg.wait_for_timeout(400)
    back = park in [s[0] for s in await stops()]; print("undo:", back); ok.append(back)
    # 2. dry, and a museum later today on its day off (Tuesday): an open place like it, or tomorrow
    RAIN["on"] = False
    nxt, mus = await reopen(["museum", "15:00", "We-Su 10:00-18:00", "Mo-Su 09:00-18:00"])
    t2 = await tip(); print("closed:", mus, "|", t2.replace("\n", " | ")); ok.append("סגור ב-15:00" in t2 and mus in t2 and "צפוי גשם" not in t2)
    labels = await pg.evaluate("[...document.querySelectorAll('#nowTip [data-tip]')].map(b => b.innerText)")
    print("buttons:", labels); ok.append(any(l.startswith("להחליף") for l in labels) and any("ליום 2" in l or "להעביר" in l for l in labels))
    os.makedirs(OUT, exist_ok=True); await pg.screenshot(path=os.path.join(OUT, "agent_wx.png"))
    await pg.locator("#nowTip button[data-tip]").first.click(); await pg.wait_for_timeout(500)
    d1 = await stops(); at15 = [s for s in d1 if s[1] == "15:00"]
    say = await pg.evaluate("document.querySelector('.agentsay')?.innerText || ''")
    print("replaced:", at15, "|", say[:140]); ok.append(mus not in [s[0] for s in d1] and at15 and at15[0][0] in places and "סגור ב-15:00" in say)
    # 3. the next stop is closed all day: said first, before a free hour
    nxt, _ = await reopen(["museum", "16:00", None, "We-Su 10:00-18:00"])
    t3 = await tip(); print("next closed:", nxt, "|", t3.replace("\n", " | ")); ok.append(nxt in t3 and "סגור ב-11:" in t3)
    # 4. the AI is told: closed at that hour, and the rain hours
    RAIN["on"] = True
    nxt, mus = await reopen(["museum", "15:00", "We-Su 10:00-18:00", "Mo-Su 09:00-18:00"])
    text = await pg.evaluate("() => Masa.agent._prompt(Masa.agent._trip(), 'תסדר את היום', [])")
    line = [l for l in text.split("\n") if mus in l]
    print("prompt:", [l for l in text.split("\n") if "Rain" in l or "Now it is" in l], "|", (line[0] if line else "")[-160:])
    ok.append("Rain likely today at 12:00" in text and "closed at that hour" in text and "Now it is 10:5" in text)
    ok.append("closed at that hour" in await pg.evaluate("Masa.agent._system"))
    print("errors:", errs); ok.append(not errs)
    await b.close()
  print("checks:", ok)
  return all(ok)
sys.exit(0 if asyncio.run(main()) else 1)
