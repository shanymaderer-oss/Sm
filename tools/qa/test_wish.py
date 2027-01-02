import asyncio, sys, json, re
from playwright.async_api import async_playwright
import flow as Q
import os; HERE=os.path.dirname(os.path.abspath(__file__)); SP=os.environ.get("QA_OUT", "/tmp/masa-qa/"); os.makedirs(SP, exist_ok=True)
ML=os.environ.get("MAPLIBRE_DIST", os.path.join(HERE, "../../vendor/maplibre-gl-5.24.0/"))
CASES=[("רומא","אנחנו זוג עם ילד בן 6, לא אוכלים בשר, חייבים לראות את הקולוסיאום ואת מזרקת טרווי, ובערב שקיעה יפה"),
       ("פריז","בלי מוזיאונים, רוצים לראות את מגדל אייפל ואת מונמארטר, קמים מאוחר, אוהבים קינוחים"),
       ("ברצלונה","קצב רגוע, סבתא מתקשה בהליכה, חייבים את סגרדה פמיליה ופארק גואל, חוף ים"),
       ("פראג","חיי לילה, בירה, בלי כנסיות, לא לפספס את גשר קארל, גרים במלון Hotel Josef"),
       ("לונדון","שומרים כשרות, רוצים לראות את הביג בן ואת הלונדון איי, תחבורה ציבורית")]
PARSE=[("אנחנו 2 מבוגרים ו-3 ילדים",5,None),("2 מבוגרים",2,None),("אנחנו 4",4,None),
       ("טסים עם הורים מבוגרים",None,"walking"),
       # 2026-12-14: "קושי בהליכה" (the name of the site's own button) was not understood; "אין לנו קושי" stays as is
       ("יש לנו קושי בהליכה",None,"walking"),("אבא עם קושי בהליכה",None,"walking"),("אין לנו קושי בהליכה",None,None),("לא הרבה הליכה",None,"walking"),("בלי הרבה הליכה",None,"walking"),
       ("זוג עם ילד בן 6",3,None),("אנחנו זוג ושני ילדים",4,None),("זוג + 2 ילדים",4,None),("זוג עם תינוקת",3,None),("זוג",2,None),("זוג בלי ילדים",2,None),
       # 2026-11-11: "בלי מדרגות" is walking, not a place; a stroller said with it stays a stroller; the Spanish Steps stay a place
       ("בלי מדרגות",None,"walking"),("עם עגלה, בלי מדרגות",None,"stroller"),("רוצים לראות את המדרגות הספרדיות",None,None)]
# food words that are not "we want good food": "אוכל ללא גלוטן" / "בלי אוכל חריף" must not add or drop food stops
FOOD=[("אוכל ללא גלוטן",[False,False]),("בלי אוכל חריף",[False,False]),("אוכל לא חריף בבקשה",[False,False]),
      ("אוהבים אוכל טוב",[True,False]),("לא בא לנו לעצור לאוכל",[False,True])]
# yes/no wishes: (text, flag, expected)
# Hebrew names of famous places and areas (data/he-names.json): (city, wish, a word that must be in the asked stops, a word that must not)
NAMED=[("פריז","רוצים לראות את מונמארטר","Montmartre",None),("טוקיו","חייבים לראות את מגדל טוקיו","מגדל טוקיו","Forum"),
       ("פראג","רוצים לראות את כיכר ואצלב","Václavské",None),("לונדון","לבקר בשוק קמדן","קמדן",None),("לונדון","הילדים אוהבים הארי פוטר","Platform 9",None),("ליסבון","לא לפספס את מגדל בלם","מגדל בלם",None),
       ("רומא","רוצים לראות את וילה בורגזה","בורגזה","Chiesa"),("ברצלונה","אוהבים כדורגל","קאמפ נואו",None),
       ("מדריד","חייבים לראות את סנטיאגו ברנבאו","ברנבאו","Metropolitano"),("סביליה","רוצים לראות את הקתדרלה של סביליה","קתדרל","Pizjuán"),
       ("פראג","רוצים לראות את גשר קארל","קארל","hrad"),("מדריד","לטייל בגראן ויה","Gran Vía",None),("ברלין","חייבים לראות את שער ברנדנבורג","Brandenburger",None),
       # 2026-11-15: street art is painted walls, not museums (tag "streetart" in data/he-names.json)
       ("ברלין","אוהבים אמנות רחוב","איסט סייד",None),("פראג","גרפיטי וציורי קיר","לנון",None),
       # 2026-11-16: famous places that were missed or matched to the wrong place ("הווסט אנד" -> a synagogue, "שאן דה מרס" -> a fountain)
       ("לונדון","הולכים להופעה בווסט אנד","ווסט אנד","Synagogue"),("פריז","פיקניק בשאן דה מרס","שאן דה מרס","Fontaine"),
       ("רומא","רוצים לראות את גבעת הפלטין","פלטין",None),("איסטנבול","לעלות למגדל גלטה","Galata",None),("לונדון","לראות את מגדל לונדון","מגדל לונדון",None),
       # 2026-11-18: Jerusalem had no Hebrew names: "הכותל" found the Small Kotel, "מגדל דוד" King David's tomb, and
       # "יד ושם", "כנסיית הקבר", "הר הזיתים", "עין כרם" were silently dropped
       ("ירושלים","רוצים לראות את הכותל","הכותל המערבי","הקטן"),("ירושלים","מגדל דוד ויד ושם","מגדל דוד","קבר"),
       ("ירושלים","כנסיית הקבר והר הזיתים","הר הזיתים",None),("ירושלים","הכותל, העיר העתיקה ושוק מחנה יהודה","שוק מחנה יהודה","חצ'אפוריה"),
       # 2026-11-19: Tel Aviv, Haifa, Akko, Eilat and Tiberias had (almost) no Hebrew names: "נמל יפו", "נווה צדק", "שרונה",
       # "סטלה מאריס", "חומות עכו", "שונית האלמוגים" were silently dropped
       ("תל אביב","נמל יפו ונווה צדק","Neve Tzedek",None),("תל אביב","שרונה ושדרות רוטשילד","Rothschild",None),("תל אביב","שוק הכרמל","Carmel Market","Nachalat"),
       ("חיפה","סטלה מאריס","Stella Maris",None),("עכו","חומות עכו והנמל","Walls of Acre",None),("אילת","שונית האלמוגים","Coral Beach",None),("טבריה","קבר הרמב\"ם","Rambam",None),
       # 2026-11-20: "בר חורבות" in Budapest and "אנימה"/"מנגה" in Tokyo were silently dropped
       ("בודפשט","מרחצאות תרמיים ובר חורבות","Szimpla",None),("טוקיו","אוהבים אנימה, ראמן ומקדשים","Akihabara",None),("טוקיו","מעריצים של מנגה","Akihabara",None),
       # 2026-11-22: Lisbon's viewpoints and pastel de nata, Vienna's Sacher were not understood; a named café or bakery was dropped when food was not an interest
       ("ליסבון","חשמלית 28, תצפיות ופסטל דה נאטה","Manteigaria",None),("ליסבון","תצפיות בשקיעה","Senhora do Monte",None),("וינה","קפה וזאכר טורטה","Sacher",None),
       # 2026-11-25: "שיט על הסן" in Paris put a gym called CanalCentral in the trip; the Seine boats (Bateaux-Mouches) are the boat
       ("פריז","טיול רומנטי, שיט על הסן בערב","Bateaux","CanalCentral"),
       # 2026-11-17: Christmas markets (tag "xmas"): "שווקי חג המולד" in Vienna was silently dropped, "שווקי כריסמס" in Prague not understood
       ("וינה","רוצים שווקי חג המולד ויין חם","Christkindlmarkt",None),("פראג","שווקי כריסמס בערב","Vánoční",None),("שטרסבורג","christmas markets","Christkindels",None),
       # 2026-12-22: Kyoto had no Hebrew names: "יער הבמבוק" and "פושימי אינארי" were not understood, the trip had a railway museum instead
       ("קיוטו","יער הבמבוק, פושימי אינארי","Fushimi Inari",None),("קיוטו","חייבים לראות את יער הבמבוק","Bamboo Forest",None),("קיוטו","מקדש הזהב, גיון, שוק נישיקי","金閣寺",None),
       # 2026-12-24: "מזרקות" in Dubai was silently dropped (only "המזרקה" was known)
       ("דובאי","בורג' ח'ליפה, מזרקות, קניונים","Dubai Fountain",None),
       # 2026-12-25: Larnaca, Paphos and Batumi had no Hebrew names: "כנסיית לזרוס", "קברי המלכים", "פסל עלי ונינו", "הגן הבוטני" were silently dropped
       ("לרנקה","כנסיית לזרוס, טיילת פיניקודס, אגם המלח","אגם המלח",None),("פאפוס","קברי המלכים, הפסיפסים, המצודה","קברי המלכים",None),
       ("בטומי","פסל עלי ונינו, הגן הבוטני, רכבל","Ali and Nino",None),("בטומי","מגדל האלפבית, הפיאצה","מגדל האלפבית",None),
       # 2026-12-26: Rhodes and Antalya had no Hebrew names: "ארמון המאסטר הגדול", "קאלייצ'י", "מפלים" were silently dropped
       ("רודוס","העיר העתיקה, ארמון המאסטר הגדול, חוף ים","ארמון המאסטר הגדול",None),("רודוס","רחוב האבירים, טחנות הרוח במנדרקי, בית הכנסת קהל שלום","רחוב האבירים",None),
       ("אנטליה","העיר העתיקה קאלייצ'י, מפלים, חוף קונייאלטי","מפלי דודן",None),("אנטליה","שער אדריאנוס ומגדל השעון","שער אדריאנוס",None),
       # 2026-12-29: "בית אנה פרנק, בלי מוזיאונים" dropped the Anne Frank House and put the Theo Thijssen Museum next door in as "asked";
       # a place written by its whole name comes even when its kind is unwanted, a name shared with a museum still finds the hill
       ("אמסטרדם","בית אנה פרנק, בלי מוזיאונים","אנה פרנק","Thijssen"),("פריז","בלי מוזיאונים, רוצים לראות את מונמארטר","Montmartre","Musée")]
FLAGS=[("רוצים מרחצאות",'baths',True),("חמאם טורקי",'baths',True),("thermal baths",'baths',True),("בלי ספא",'baths',False),("ספארי",'baths',False),("רוצים לראות את ספאקה נאפולי",'baths',False),
       ("חם לנו, נעדיף מקומות סגורים כשיורד גשם",'indoor',True),("if it rains, indoors",'indoor',True),("אוהבים פארקים",'indoor',False),
       ("אוהבים כדורגל",'football',True),("רוצים לראות משחק בסטדיום",'football',True),("בלי כדורגל",'football',False),("soccer fans",'football',True),
       ("קפה ועוגה",'cafeBreak',True),("תה של אחר הצהריים",'cafeBreak',True),("afternoon tea",'cafeBreak',True),("בלי קפה ועוגה",'cafeBreak',False),("קפה וינאי ושטרודל",'cafeBreak',True),("בתי קפה וינאיים",'cafeBreak',True),("בלי שטרודל",'cafeBreak',False),("שניצל וינאי",'cafeBreak',False),("קפה טוב",'cafeBreak',False),
       # 2026-11-14: "הפסקות לשבת" is sitting down, not the Sabbath; the Sabbath itself still is
       ("עם סבא וסבתא, קצב איטי, הרבה הפסקות לשבת",'shabbat',False),("רוצים מקום לשבת עם קפה",'shabbat',False),("ולשבת על הדשא",'shabbat',False),
       ("אנחנו שומרים שבת",'shabbat',True),("בשבת לא נוסעים",'shabbat',True),("מה פתוח בשבתות?",'shabbat',True),("shabbat observant",'shabbat',True),
       ("אוהבים אמנות רחוב",'streetArt',True),("גרפיטי",'streetArt',True),("street art and murals",'streetArt',True),("בלי אמנות רחוב",'streetArt',False),("שוק חג המולד",'xmas',True),("שווקי כריסמס",'xmas',True),("christmas market",'xmas',True),("בלי שווקי חג המולד",'xmas',False),("אוהבים שוקולד",'xmas',False),("שוק הכרמל",'xmas',False),
       ("אוהבים אמנות",'streetArt',False),("רוצים את המוזיאון לאמנות",'streetArt',False),("ציורים של ואן גוך",'streetArt',False)]
# words that only look like a rule: (text, a piece of a label that must or must not show)
LABELS=[("אוהבים אמנות רחוב","מוזיאונים",False),("street art","מוזיאונים",False),("אוהבים אמנות","מוזיאונים",True),("בלי תורים, לא אוהבים תיירים","מידע על עומס",True),("פחות תיירים","אין לנו מידע",False),("להתחיל מוקדם ב-6 בבוקר","קודם הרוב סגור",True),("אוכלים רק חלאל","חלאל: אין לנו מידע",True),("כיסא גלגלים","נגישים בלבד",False),("כיסא גלגלים","לוודא",True),
        ("נוחתים ב-16:00 ביום הראשון","שעות הטיסה",True),("טסים חזרה ב-10 בבוקר","שעות הטיסה",True),("הטיסה חוזרת ואז נחיתה מאוחרת","שעות הטיסה",True),("טסים עם הורים מבוגרים","שעות הטיסה",False),("אוהבים לטייל","שעות הטיסה",False),("חורף, קר מאוד, כמה שיותר בפנים","קר בחוץ",True),("חורף, קר מאוד, כמה שיותר בפנים","קצב מלא",False),("לראות כמה שיותר","קצב מלא",True),("כמה שיותר מקומות","קצב מלא",True),("אוהבים ג'אז","מוזיקה חיה",True),("רוצים מוזיקה חיה","מוזיקה חיה",True),("שיט בתעלות","תעלות",True),("לשכור אופניים","אופניים",True),("עיסוי תאילנדי","עיסוי",True),("מקורי וטעים","קר בחוץ",False),("אני צליאקית","ללא גלוטן",True),("אוכל ללא גלוטן","ללא גלוטן",True),("רוצים מדבר וסוק","מדבר",True),("המדריך מדבר עברית","מדבר:",False),("רוצים לראות סוק","שווקים",True),("הבזאר הגדול","שווקים",True),("סוקר מקומות","שווקים",False),("אוהבים שוקולד","שווקים",False),("שוקולד בלגי","קינוחים",True),("שוק פשפשים","שווקים",True),("שוקי איכרים","שווקים",True),
        ("נוסעים באוטובוס","ברכב",False),("נוסעים באוטובוס","ציבורית",True),("שוכרים אוטו","ברכב",True),("לעלות ברכבל","ברכב",False),("שוכרים רכב","ברכב",True),("סבא וסבתא, קצב איטי","קצב רגוע",True)]
# diet: vegan is its own diet, not vegetarian ("טבעונים, בלי בשר" stays vegan)
DIET=[("אנחנו טבעונים","טבעוני"),("אוכלים טבעוני","טבעוני"),("vegan food","טבעוני"),("טבעונים, בלי בשר","טבעוני"),
      ("אנחנו צמחוניים","צמחוני"),("בלי בשר","צמחוני"),("אוהבים טבע ונופים",None)]
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    sel = [int(x) for x in sys.argv[1:]] or range(len(CASES))
    # the parser alone: text -> (travelers, mobility); a wrong reading fails the run
    pg=await b.new_page(); await pg.goto(os.environ.get("QA_URL","http://localhost:8790")+"/index.html"); await pg.wait_for_timeout(500)
    for txt,ppl,mob in PARSE:
      got=await pg.evaluate("t=>{const w=Masa.intent.parse(t);return [w.people||null,w.mobility||null]}",txt)
      ok=got==[ppl,mob]; print("PARSE","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    for txt,want in FOOD:
      got=await pg.evaluate("t=>{const w=Masa.intent.parse(t);const h=(s,x)=>[...(s||[])].includes(x);return [h(w.add,'food'),h(w.drop,'food')]}",txt)
      ok=got==want; print("FOOD","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    # 2026-11-24: a kind of food inside a place's name is not a meal ("המדרגות הספרדיות" asked for a Spanish restaurant in Rome)
    for txt,want in [("רוצים לראות את המדרגות הספרדיות ואת מזרקת טרווי",[]),("הגן היפני",[]),("הרובע הצרפתי",[]),("בית הכנסת הספרדי",[]),
                     ("אוהבים אוכל ספרדי",["spanish","tapas"]),("מסעדה יפנית",["japanese","sushi","ramen"]),("ארוחה יוונית ליד הנמל",["greek"]),
                     # 2026-12-10: a famous dish names its kitchen ("גולאש" was silently dropped in Budapest)
                     ("רוצים לאכול גולאש",["hungarian","goulash"]),("פאייה ליד הים",["paella","spanish"]),("שניצל וינאי",["schnitzel","austrian"]),("בלי שניצל",[]),
                     # 2026-12-15: "אוכל הולנדי" in Amsterdam was read as place names; a museum named after the Dutch is not a meal
                     ("רכיבה על אופניים, ואן גוך, אוכל הולנדי",["dutch"]),("מסעדה הולנדית",["dutch"]),("רוצים לראות את מוזיאון המחתרת ההולנדית",[]),("גן הפסלים היפני",[]),
                     # 2026-12-17: "פירוגי" in Krakow, "חצ'אפורי" in Tbilisi and "טאג'ין" in Marrakech were silently dropped
                     ("הרובע היהודי, אושוויץ, פירוגי",["polish","pierogi"]),("יין גאורגי, מרחצאות, חצ'אפורי",["georgian","georgian"]),
                     ("סוק, חמאם, טאג'ין",["moroccan","tagine"]),("בלי פירוגי",[]),("הכנסייה הגאורגית העתיקה",[]),
                     # 2026-12-20: "סובלקי" in Athens was silently dropped
                     ("אקרופוליס, סובלקי, שקיעה יפה",["souvlaki","greek"]),("גירוס",["gyros","souvlaki","greek"]),("דים סאם",["dim_sum","cantonese","chinese"]),("בלי סובלקי",[])]:
      got=await pg.evaluate("t=>Masa.intent.parse(t).likeCuisine",txt)
      ok=got==want; print("CUISINE","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    # 2026-12-15: "אוכל הולנדי" put the Dutch Water Defence Lines and the Dutch Resistance Museum in the trip
    for txt,want in [("רכיבה על אופניים, ואן גוך, אוכל הולנדי",["מוזיאון ואן גוך"]),("ואן גוך ואוכל הולנדי",["מוזיאון ואן גוך"])]:
      got=await pg.evaluate("""async t=>{const w=Masa.intent.parse(t);const items=await Masa.planner.wishIndex('amsterdam');
        return Masa.intent.findPlaces(w.wantText,items,['אמסטרדם','Amsterdam'],{skip:w.ruleWords}).map(o=>o.it.he)}""",txt)
      ok=sorted(got)==sorted(want); print("NAMED","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    for txt,flag,want in FLAGS:
      got=await pg.evaluate("([t,f])=>!!Masa.intent.parse(t)[f]",[txt,flag])
      ok=got==want; print("FLAG","ok " if ok else "BAD",txt,flag,"->",got)
      if not ok: FAILS.append(txt)
    # 2026-11-06: crowds are not places, the hour written counts, halal is an honest note
    for txt,want in [("בלי תורים, לא אוהבים תיירים",[]),("לא אוהבים את מגדל אייפל",["מגדל אייפל"]),("בלי מסגדים",[]),("בלי מדרגות כי ברכיים לא טובות",[]),("בלי המדרגות הספרדיות",["המדרגות הספרדיות"]),("אנחנו לא אוהבים לקום מוקדם",[])]:
      got=await pg.evaluate("t=>Masa.intent.parse(t).skips",txt)
      ok=got==want; print("SKIPS","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    for txt,want in [("להתחיל מוקדם ב-6 בבוקר",480),("קמים מוקדם",480),("קמים מוקדם, טסים חזרה ב-10 בבוקר",480),("אוהבים לקום מוקדם",480),("אנחנו לא אוהבים לקום מוקדם",600),("לא קמים מוקדם",600),("בלי להשכים",600)]:
      got=await pg.evaluate("t=>Masa.intent.parse(t).start",txt)
      ok=got==want; print("START","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    # 2026-11-09: mosques are a kind (avoid), "המסגד הכחול" is still a place to see
    for txt,want in [("בלי מסגדים",[True,False]),("רוצים לראות מסגדים",[False,True]),("רוצים לראות את המסגד הכחול",[False,False])]:
      got=await pg.evaluate("t=>{const w=Masa.intent.parse(t);return [w.avoid.includes('church'),(w.boost.church||0)>0]}",txt)
      ok=got==want; print("MOSQ","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    # 2026-11-23: "תצפיות" is read, and "בלי תצפיות" leaves out every viewpoint (a kind), not one place named so; photos have no "no" side
    for txt,want in [("בלי תצפיות",[True,True,[]]),("רוצים תצפיות",[False,False,[]]),("בלי נוף",[True,True,[]]),("לא אוהבים לצלם",[False,False,[]]),("חשמלית 28, תצפיות ופסטל דה נאטה",[False,False,[]])]:
      got=await pg.evaluate("t=>{const w=Masa.intent.parse(t);return [w.avoid.includes('view'),w.drop.includes('view'),w.skips]}",txt)
      ok=got==want; print("VIEW","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    got=await pg.evaluate("t=>Masa.intent.parse(t).add.includes('view')","רוצים תצפיות")
    print("VIEW","ok " if got else "BAD","רוצים תצפיות adds view ->",got)
    if not got: FAILS.append("רוצים תצפיות add")
    # 2026-11-23: ages. From 65 (or "פנסיונרים", "סבתא", "טיול ליותר מבוגרים") a calmer day; from 75 also less walking.
    # "2 מבוגרים" is adults, children's ages are not old, and a pace they chose stays theirs
    for txt,want in [("ההורים שלי בני 72 ו-75",[True,"רגוע","walking"]),("אנחנו פנסיונרים",[True,"רגוע",None]),("זוג בגיל 80",[True,"רגוע","walking"]),
                     ("טיול ליותר מבוגרים",[True,"רגוע",None]),("70+",[True,"רגוע",None]),("זוג בני שבעים",[True,"רגוע",None]),("retired couple",[True,"רגוע",None]),
                     ("2 מבוגרים ו-3 ילדים",[False,None,None]),("ילדים בני 8 ו-11",[False,None,None]),("טיול עם ילדים ומבוגרים",[False,None,None]),
                     ("אנחנו בני 66, קצב אינטנסיבי",[True,"אינטנסיבי",None]),("בני 40",[False,None,None]),("בלי עליות",[False,None,"walking"]),("בלי טיפוס",[False,None,"walking"])]:
      got=await pg.evaluate("t=>{const w=Masa.intent.parse(t);return [!!w.senior,w.pace||null,w.mobility||null]}",txt)
      ok=got==want; print("AGE","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    got=await pg.evaluate("t=>Masa.intent.parse(t).skips","טיול עם סבתא, בלי עליות")
    print("AGE","ok " if got==[] else "BAD","בלי עליות is not a place ->",got)
    if got!=[]: FAILS.append("בלי עליות skip")
    # the day itself: starts at 9:30, a café break, dinner by 19:45 (without it, dinner is often after 21:00)
    got=await pg.evaluate("""async()=>{const w=Masa.intent.parse('ההורים שלי בני 75, אוהבים היסטוריה');
      const t=await Masa.planner.build({query:'רומא',days:3,interests:['food','history','view'],budget:'בינוני',pace:w.pace,mobility:w.mobility,notes:'ההורים שלי בני 75, אוהבים היסטוריה'},()=>{},null);
      const m=x=>{const [h,mm]=x.split(':');return +h*60+ +mm};
      return t.days.map(d=>[m(d.stops[0].time),d.stops.some(s=>s.meal==='treat'),Math.max(...d.stops.filter(s=>s.meal==='dinner').map(s=>m(s.time)))])}""")
    ok=all(a>=570 and b and c<=19.75*60 for a,b,c in got); print("AGE","ok " if ok else "BAD","older travelers' days in Rome ->",got)
    if not ok: FAILS.append("senior days")
    for txt,lab,want in LABELS:
      got=await pg.evaluate("([t,l])=>Masa.intent.parse(t).labels.some(x=>x.includes(l))",[txt,lab])
      ok=got==want; print("LABEL","ok " if ok else "BAD",txt,lab,"->",got)
      if not ok: FAILS.append(txt)
    for txt,want in DIET:
      got=await pg.evaluate("t=>Masa.intent.parse(t).diet||null",txt)
      ok=got==want; print("DIET","ok " if ok else "BAD",txt,"->",got)
      if not ok: FAILS.append(txt)
    await pg.close()
    pg=await b.new_page()
    async def only_local(route):
      if route.request.url.startswith(os.environ.get("QA_URL","http://localhost:8790")): return await route.continue_()
      return await route.abort()
    await pg.route("**/*",only_local)
    await pg.goto(os.environ.get("QA_URL","http://localhost:8790")+"/index.html"); await pg.wait_for_function("window.Masa&&Masa.planner")
    for city,txt,want,bad in NAMED:
      t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",[city,txt])
      names=[x["name"] for x in t["wish"]["places"]]+[s["local"] or "" for d in t["days"] for s in d["stops"] if s.get("asked")]
      ok=not t["wish"]["missed"] and any(want in n for n in names) and not (bad and any(bad in n for n in names))
      print("NAMED","ok " if ok else "BAD",city,txt,"->",names,t["wish"]["missed"])
      if not ok: FAILS.append(txt)
    # 2026-12-27: "גלידה" in Florence made breakfast an ice-cream parlour tagged as a café (Gelateria La Carraia, opens at noon)
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history","food"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["פירנצה","הדוד של מיכלאנג'לו, אופיצי, גלידה"])
    bf=[s["name"] for d in t["days"] for s in d["stops"] if s.get("meal")=="breakfast"]
    ok=len(bf)==3 and not any(re.search(r"gelat|ice ?cream",n,re.I) for n in bf); print("MEAL","ok " if ok else "BAD","no gelateria for breakfast in Florence ->",bf)
    if not ok: FAILS.append("florence gelato breakfast")
    # 2026-12-26: "כבר היינו בארמון המאסטר הגדול" keeps the Palace of the Grand Master out of the Rhodes trip
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["רודוס","כבר היינו בארמון המאסטר הגדול, רוצים חוף ים"])
    gm=[s["name"] for d in t["days"] for s in d["stops"] if re.search(r"Grand Master|המאסטר|Μεγάλου Μάγιστρου",(s.get("local") or "")+" "+s["name"])]
    ok=not gm; print("SKIP","ok " if ok else "BAD","Grand Master's palace left out in Rhodes ->",gm)
    if not ok: FAILS.append("rhodes skip grand master")
    # 2026-12-25: "כבר היינו בכנסיית לזרוס" keeps Agios Lazaros out of the Larnaca trip
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["לרנקה","כבר היינו בכנסיית לזרוס, אוהבים ים"])
    lz=[s["name"] for d in t["days"] for s in d["stops"] if re.search(r"Lazar|לזרוס|Λαζάρ",(s.get("local") or "")+" "+s["name"])]
    ok=not lz; print("SKIP","ok " if ok else "BAD","Agios Lazaros left out in Larnaca ->",lz)
    if not ok: FAILS.append("larnaca skip lazaros")
    # 2026-12-22: "כבר היינו בפושימי אינארי" keeps Fushimi Inari out of the Kyoto trip
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["קיוטו","כבר היינו בפושימי אינארי, אוהבים מקדשים"])
    fu=[s["name"] for d in t["days"] for s in d["stops"] if re.search(r"Fushimi Inari|פושימי|伏見稲荷",(s.get("local") or "")+" "+s["name"])]
    ok=not fu; print("SKIP","ok " if ok else "BAD","Fushimi Inari left out in Kyoto ->",fu)
    if not ok: FAILS.append("kyoto skip fushimi")
    # 2026-12-01: "האקרופוליס" was its own place next to Wikivoyage's "Acropolis of Athens", so the trip went there twice in a row
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["אתונה","חייבים את האקרופוליס"])
    acro=[s["name"] for d in t["days"] for s in d["stops"] if re.search(r"אקרופוליס|Acropolis|Ακρόπολ",(s.get("local") or "")+" "+s["name"]) and not re.search(r"Museum|Μουσείο|מוזיאון",(s.get("local") or "")+" "+s["name"])]
    ok=len(acro)==1; print("ONCE","ok " if ok else "BAD","the Acropolis once in Athens ->",acro)
    if not ok: FAILS.append("acropolis once")
    # 2026-12-08: "פארק רטירו" put Parque del Retiro on day 2 and Hebrew Wikipedia's "רטירו" on day 3; "כבר היינו ברטירו" keeps it out
    for txt,n in [("פארק רטירו, הפראדו, טאפאס",1),("כבר היינו ברטירו, טאפאס",0)]:
      t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["מדריד",txt])
      ret=[s["name"] for d in t["days"] for s in d["stops"] if re.search(r"Parque del Retiro|רטירו",(s.get("local") or "")+" "+s["name"])]
      ok=len(ret)==n; print("ONCE","ok " if ok else "BAD",f"Retiro {n} time(s) in Madrid:",txt,"->",ret)
      if not ok: FAILS.append("retiro "+txt)
    # 2026-12-09: "קפה ועוגה" was "לא הבנו" in Vienna; now every sweet break is a sit-down café or dessert place, not a market stall
    for city,txt in [("וינה","שווקי חג המולד, קפה ועוגה"),("לונדון","תה של אחר הצהריים, שוק בורו")]:
      t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history","food"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",[city,txt])
      tr=[(s["name"],s.get("kind")) for d in t["days"] for s in d["stops"] if s.get("meal")=="treat"]
      ok=len(tr)==len(t["days"]) and all(k in ("cafe","dessert") for _,k in tr) and not t["wish"]["unread"]
      print("CAFE","ok " if ok else "BAD",city,txt,"->",tr,t["wish"]["unread"])
      if not ok: FAILS.append("cafe break "+city)
    # 2026-12-10: "גולאש" in Budapest was neither understood nor "לא הבנו"; now it is "מסעדות: גולאש" and a Hungarian meal is in the trip
    t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history","food"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",["בודפשט","מרחצאות, גולאש ובר חורבות"])
    hu=[s["name"] for d in t["days"] for s in d["stops"] if s.get("meal") in ("lunch","dinner") and re.search(r"hungarian|goulash",(s.get("cuisine") or "").lower())]
    ok=bool(hu) and not t["wish"]["unread"]; print("DISH","ok " if ok else "BAD","goulash in Budapest ->",hu,t["wish"]["unread"])
    if not ok: FAILS.append("goulash budapest")
    # 2026-11-12: Wikipedia articles about events (a famous concert, attacks, sieges) are not places: "קונצרט" in Vienna
    # matched "קונצרט השנה החדשה בווינה" and put a Brahms statue in the trip
    for city,txt,bad,want in [("וינה","רוצים לשמוע קונצרט של מוזיקה קלאסית בערב",["Brahms","קונצרט השנה"],None),
                              ("ברצלונה","היסטוריה, אוהבים אדריכלות",[],None)]:
      t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:3, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",[city,txt])
      names=[x["name"] for x in t["wish"]["places"]]+[s["local"] or "" for d in t["days"] for s in d["stops"] if s.get("asked")]
      allst=[(s.get("local") or "")+" "+(s.get("name") or "") for d in t["days"] for s in d["stops"]]
      ok=not any(b in n for b in bad for n in names) and (not want or any(want in n for n in names)) and not any(re.search(r"פיגוע|טבח |המצור על|bombing|massacre|siege of",n,re.I) for n in allst)
      print("EVENT","ok " if ok else "BAD",city,txt,"->",names)
      if not ok: FAILS.append(txt)
    # 2026-11-13: the city's own name is not a place: "הקונצרטהאוס של ברלין" put Tempelhof, "Berlin sculpture" and two busts in
    # the trip as asked, and "קתדרלת ברלין" the Olympic stadium; a name with the city in it still counts
    for city,txt,bad,want in [("ברלין","רוצים לראות את הקונצרטהאוס של ברלין",["Tempelhof","Berlin sculpture","Hugo Haase","Beuth"],None),
                              ("ברלין","רוצים לראות את קתדרלת ברלין",["Olympia","Tempelhof","Berlin sculpture"],None),
                              ("ברלין","אנדרטת השואה וחומת ברלין","Olympia Tempelhof".split(),"חומת ברלין"),
                              ("פראג","רוצים לראות את טירת פראג",[],"טירת פראג"),
                              ("לונדון","לאכול ב Dishoom בלונדון",[],"Dishoom")]:
      t=await pg.evaluate("""async ([q,notes]) => await Masa.planner.build({ query:q, days:2, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-01", people:2 }, ()=>{}, null)""",[city,txt])
      names=[x["name"] for x in t["wish"]["places"]]+[s["local"] or "" for d in t["days"] for s in d["stops"] if s.get("asked")]
      ok=not any(b in n for b in bad for n in names) and (not want or any(want in n for n in names))
      print("CITYNAME","ok " if ok else "BAD",city,txt,"->",names)
      if not ok: FAILS.append(txt)
    # kosher: every meal and sweet stop is kosher or says it is not; Roman-Jewish cuisine alone is not kosher
    for city in ["לונדון","רומא"]:
      t=await pg.evaluate("""async q => await Masa.planner.build({ query:q, days:3, interests:["food","history"], budget:"בינוני", pace:"מאוזן", diet:"כשר", move:"walk", notes:"", start:"2026-12-01", people:2 }, ()=>{}, null)""",city)
      meals=[s for d in t["days"] for s in d["stops"] if s.get("meal") in ("breakfast","lunch","dinner","treat") and s.get("kind")!="market"]
      silent=[s["name"] for s in meals if "כשר" not in (s.get("signals") or []) and not s.get("notKosher")]
      ok=not silent; print("KOSHER","ok " if ok else "BAD",city,"not kosher and not marked:",silent)
      if not ok: FAILS.append("kosher "+city)
    # vegan: lunch and dinner are vegan places (Paris has 141), or say a vegan one was not found
    t=await pg.evaluate("""async q => await Masa.planner.build({ query:q, days:3, interests:["food","history"], budget:"בינוני", pace:"מאוזן", diet:"טבעוני", move:"walk", notes:"", start:"2026-12-01", people:2 }, ()=>{}, null)""","פריז")
    meals=[s for d in t["days"] for s in d["stops"] if s.get("meal") in ("lunch","dinner")]
    silent=[s["name"] for s in meals if "אפשרויות טבעוניות" not in (s.get("signals") or []) and "טבעונית" not in (s.get("tip") or "") and "vegan" not in (s.get("cuisine") or "")]
    ok=bool(meals) and not silent; print("VEGAN","ok " if ok else "BAD","פריז",len(meals),"meals, not vegan:",silent)
    if not ok: FAILS.append("vegan")
    # readable names: in cities with their own script, stops with an English/Latin name show it (Tokyo was 7 of 14 in Japanese, Belgrade 10 in Cyrillic)
    for city,most in [("טוקיו",3),("בלגרד",0),("אתונה",0),("סופיה",1)]:
      t=await pg.evaluate("""async q => await Masa.planner.build({ query:q, days:2, interests:["history","food"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes:"", start:"2026-12-01", people:2 }, ()=>{}, null)""",city)
      bad=[s["name"] for d in t["days"] for s in d["stops"] if not re.search(r"[A-Za-zÀ-ɏ֐-׿]",s["name"])]
      ok=len(bad)<=most; print("NAMES","ok " if ok else "BAD",city,"unreadable:",bad)
      if not ok: FAILS.append("names "+city)
    # an evening of live music, a stop on the water, a cold day inside, and a sentence we did not understand is said aloud
    build="""async ([q,notes,days,ints]) => await Masa.planner.build({ query:q, days, interests:ints, budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes, start:"2026-12-05", people:2 }, ()=>{}, null)"""
    stops=lambda t:[s for d in t["days"] for s in d["stops"]]
    t=await pg.evaluate(build,["ניו יורק","אוהבים ג'אז, ערב במועדון",2,["art","night"]])
    bars=[s["name"] for s in stops(t) if s.get("meal")=="drinks"]
    ok=len(bars)==2 and all(re.search("jazz|blues|vanguard",b,re.I) for b in bars) and not re.search("wine",bars[0]+bars[1],re.I); print("MUSIC","ok " if ok else "BAD",bars)
    if not ok: FAILS.append("music")
    t=await pg.evaluate(build,["פריז","אוהבים ג'אז",1,["art"]])
    ok="מועדון ג'אז או בלוז" in t["wish"]["missed"] and not any("מוזיקה חיה" in l for l in t["wish"]["labels"]); print("MUSIC none","ok " if ok else "BAD",t["wish"])
    if not ok: FAILS.append("music none")
    # 2026-12-30: "ערב פאדו" in Lisbon was silently unread although the city has ~30 fado houses; one dinner is at one now,
    # a city with none says so, and "בלי פאדו" asks for nothing
    t=await pg.evaluate(build,["ליסבון","ערב פאדו, תצפיות",2,["history"]])
    dn=[s["name"] for s in stops(t) if s.get("meal")=="dinner"]
    ok=sum("fado" in n.lower() for n in dn)==1 and not t["wish"]["unread"] and any(l.startswith("פאדו") for l in t["wish"]["labels"]); print("FADO","ok " if ok else "BAD",dn,t["wish"]["unread"])
    if not ok: FAILS.append("fado")
    t=await pg.evaluate(build,["רומא","פאדו",1,["history"]])
    ok="בית פאדו" in t["wish"]["missed"] and not any(l.startswith("פאדו") for l in t["wish"]["labels"]); print("FADO none","ok " if ok else "BAD",t["wish"])
    if not ok: FAILS.append("fado none")
    ok=not await pg.evaluate("t=>Masa.intent.parse(t).fado","בלי פאדו"); print("FADO neg","ok " if ok else "BAD")
    if not ok: FAILS.append("fado neg")
    # 2027-01-02: Madrid "מופע פלמנקו בערב" was silently unread though Tablao Flamenco 1911 is in the data;
    # now one evening stop after dinner is a flamenco show, a city with none says so, and "בלי פלמנקו" asks for nothing
    for city in ["מדריד","סביליה"]:
      t=await pg.evaluate(build,[city,"מופע פלמנקו בערב",2,["history"]])
      ev=[s["name"] for s in stops(t) if s.get("meal")=="drinks"]
      ok=sum(bool(re.search("flamenco|tablao",(s.get("local") or "")+" "+s["name"],re.I)) for s in stops(t) if s.get("meal")=="drinks")==1 and not t["wish"]["unread"] and any(l.startswith("פלמנקו") for l in t["wish"]["labels"]); print("FLAMENCO",city,"ok " if ok else "BAD",ev,t["wish"]["unread"])
      if not ok: FAILS.append("flamenco "+city)
    t=await pg.evaluate(build,["ליסבון","פלמנקו",1,["history"]])
    ok="מופע פלמנקו" in t["wish"]["missed"] and not any(l.startswith("פלמנקו") for l in t["wish"]["labels"]); print("FLAMENCO none","ok " if ok else "BAD",t["wish"])
    if not ok: FAILS.append("flamenco none")
    ok=not await pg.evaluate("t=>Masa.intent.parse(t).flamenco","בלי פלמנקו"); print("FLAMENCO neg","ok " if ok else "BAD")
    if not ok: FAILS.append("flamenco neg")
    for city,want in [("אמסטרדם","rachten|canal"),("ונציה","ondol")]:
      t=await pg.evaluate(build,[city,"רוצים שיט בתעלות",2,["history"]])
      names=[f'{s.get("local") or ""} {s["name"]}' for s in stops(t)]
      ok=any(re.search(want,n,re.I) for n in names) and not t["wish"]["missed"]; print("WATER","ok " if ok else "BAD",city,names[:4])
      if not ok: FAILS.append("water "+city)
    t=await pg.evaluate(build,["רומא","שיט בתעלות",1,["history"]])
    ok="תעלות או שיט" in t["wish"]["missed"]; print("WATER none","ok " if ok else "BAD",t["wish"]["missed"])
    if not ok: FAILS.append("water none")
    # Christmas markets out of season (July) and in a city without one: said, not planned
    t=await pg.evaluate("""async q => await Masa.planner.build({ query:q, days:2, interests:["history"], budget:"בינוני", pace:"מאוזן", diet:"הכול", move:"walk", notes:"שוק חג המולד", start:"2027-07-10", people:2 }, ()=>{}, null)""","וינה")
    ok=any("תחילת ינואר" in m for m in t["wish"]["missed"]) and not any("Christkindl" in (s.get("local") or "") for s in stops(t)); print("XMAS july","ok " if ok else "BAD",t["wish"]["missed"])
    if not ok: FAILS.append("xmas july")
    t=await pg.evaluate(build,["רומא","שוק חג המולד",1,["history"]])
    ok="שוק חג המולד" in t["wish"]["missed"]; print("XMAS none","ok " if ok else "BAD",t["wish"]["missed"])
    if not ok: FAILS.append("xmas none")
    # flight times: landing at 16:00 and flying home at 10:00 shorten the first and the last day
    t=await pg.evaluate(build,["אמסטרדם","נוחתים ב-16:00 וטסים חזרה ב-10 בבוקר",3,["history"]])
    hm=lambda x:int(x[:2])*60+int(x[3:5])
    d1,d3=t["days"][0]["stops"],t["days"][-1]["stops"]
    ok=len(t["days"])==3 and 1<=len(d1)<=5 and min(hm(s["time"]) for s in d1 if s.get("meal")!="hotel")>=17*60+30 and 1<=len(d3)<=2 and max(hm(s["time"]) for s in d3)<=7*60+30 and any("נחיתה ב-16:00" in l for l in t["wish"]["labels"])
    print("FLIGHT","ok " if ok else "BAD",[(s["time"],s.get("meal") or "") for s in d1],[(s["time"],s.get("meal") or "") for s in d3])
    if not ok: FAILS.append("flight times")
    # a day never runs past 22:00 to dinner (Paris day 2 had dinner at 01:15, Barcelona at 00:00); after midnight counts as late
    for city,txt in [("פריז","אוכל צמחוני, שוקי פשפשים ומונמארטר"),("ברצלונה","גאודי, חוף ים וטאפאס, בלי מוזיאונים")]:
      t=await pg.evaluate(build,[city,txt,3,["food","history","view"]])
      late=[(s["time"],s["name"]) for d in t["days"] for s in d["stops"] if s.get("meal")=="dinner" and (hm(s["time"])<5*60 or hm(s["time"])>22*60)]
      ok=not late; print("LATE","ok " if ok else "BAD",city,late)
      if not ok: FAILS.append("late dinner "+city)
    plain=await pg.evaluate(build,["בודפשט","",2,["history"]]); cold=await pg.evaluate(build,["בודפשט","קר מאוד, כמה שיותר בפנים",2,["history"]])
    out=lambda t:sum(s.get("kind") in ("park","view","bridge","square","beach","street") for s in stops(t))
    ok=out(cold)<out(plain); print("COLD","ok " if ok else "BAD",out(plain),"->",out(cold))
    if not ok: FAILS.append("cold")
    t=await pg.evaluate(build,["רומא","הכלב בא איתנו לכל מקום, אוהבים היסטוריה",1,["history"]])
    ok=t["wish"]["unread"]==["הכלב בא איתנו לכל מקום"]; print("UNREAD","ok " if ok else "BAD",t["wish"]["unread"])
    if not ok: FAILS.append("unread")
    t=await pg.evaluate(build,["ברלין","אנדרטת השואה וחומת ברלין, אוהבים היסטוריה",1,["history"]])
    ok=not t["wish"]["unread"]; print("UNREAD place","ok " if ok else "BAD",t["wish"]["unread"])
    if not ok: FAILS.append("unread place")
    await pg.close()
    for i in sel:
      city,txt=CASES[i]
      pg=await b.new_page(viewport={"width":400,"height":860}); errs=[]
      pg.on("pageerror",lambda e: errs.append(str(e)))
      async def r(route):
        u=route.request.url
        if u.startswith(os.environ.get("QA_URL", "http://localhost:8790")): return await route.continue_()
        if "maplibre-gl.js" in u: return await route.fulfill(path=ML+"maplibre-gl.js",content_type="text/javascript")
        if "openfreemap.org/styles" in u: return await route.fulfill(json={"version":8,"sources":{},"layers":[{"id":"bg","type":"background","paint":{"background-color":"#ece6da"}}]})
        return await route.abort()
      await pg.route("**/*",r)
      await pg.goto(""+os.environ.get("QA_URL","http://localhost:8790")+"/index.html"); await pg.wait_for_timeout(900)
      await pg.fill("#gq",city); await pg.press("#gq","Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
      await pg.fill("#notes",txt); await pg.wait_for_timeout(1500)
      print("\n=====",city,"|",txt)
      print("PREVIEW:",(await pg.inner_text("#wishOut")).replace("\n"," / "))
      print("FORM:",await pg.evaluate("JSON.stringify({i:Masa?1:0})"), await pg.evaluate("[...document.querySelectorAll('[aria-pressed=true]')].map(b=>b.innerText.trim()).join(',')"))
      await pg.screenshot(path=SP+f"w{i}_goals.png")
      await pg.click("#buildBtn"); await pg.wait_for_selector(".triphero",timeout=25000); await pg.wait_for_timeout(800)
      print("CARD:",(await pg.evaluate("document.querySelector('.wishcard')?.innerText||'-'")).replace("\n"," / "))
      n=await pg.evaluate("document.querySelectorAll('.daytab').length")
      for d in range(n):
        await pg.click(f".daytab >> nth={d}"); await pg.wait_for_timeout(300)
        print(f" day{d+1}:", " | ".join(await pg.evaluate("[...document.querySelectorAll('button.stop')].map(b=>(b.querySelector('.mealtag')?.innerText||'')+':'+b.querySelector('.t').innerText+' '+(b.querySelector('.meta')?.innerText.split('\\n')[0]||''))")))
      await pg.click(".daytab >> nth=0"); await pg.wait_for_timeout(300)
      await pg.screenshot(path=SP+f"w{i}_plan.png")
      if errs: print("ERRORS",errs); FAILS.append(city)
      await pg.close()
    # 2026-12-13: Lisbon "חשמלית 28, פסטל דה נאטה, פאדו בערב" said "לא זיהינו בקשה מסוימת" right above "נכניס למסלול: מנטייגריה, טראם 28";
    # when places are found the "not recognised" line goes, and it stays for words with nothing in them
    for city,txt,want in [("ליסבון","חשמלית 28, פסטל דה נאטה, פאדו בערב",False),("רומא","הכלב בא איתנו לכל מקום",True)]:
      pg=await b.new_page(viewport={"width":400,"height":860})
      async def r2(route):
        u=route.request.url
        if u.startswith(os.environ.get("QA_URL", "http://localhost:8790")): return await route.continue_()
        return await route.abort()
      await pg.route("**/*",r2)
      await pg.goto(os.environ.get("QA_URL","http://localhost:8790")+"/index.html"); await pg.wait_for_timeout(900)
      await pg.fill("#gq",city); await pg.press("#gq","Enter"); await pg.wait_for_timeout(500); await Q.to_goals(pg)
      await pg.fill("#notes",txt)
      txt_out=""
      for _ in range(20):
        await pg.wait_for_timeout(250); txt_out=await pg.inner_text("#wishOut")
        # wait for the answer we expect (a slow runner may not have rendered it after 250ms); give up after 5s
        if ("לא זיהינו" if want else "נכניס למסלול") in txt_out: break
      ok=("לא זיהינו" in txt_out)==want and (want or "נכניס למסלול" in txt_out)
      print("NOWISH","ok " if ok else "BAD",city,"->",txt_out.replace("\n"," / "))
      if not ok: FAILS.append("nowish "+city)
      await pg.close()
    await b.close()
FAILS = []
asyncio.run(main())
import sys; sys.exit(1 if FAILS else 0)
