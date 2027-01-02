/* מסע · understanding what the traveler wrote in their own words.
   Works without any AI: Hebrew and English phrases are mapped to settings (diet, pace, budget, who is coming),
   to what to add or leave out, and to the names of places they want to see.
   Everything understood is shown back to the traveler, so nothing is guessed silently. */
window.Masa = window.Masa || {};
Masa.intent = (() => {
  const HE = "֐-׿";
  /* light normalizing: no niqqud or punctuation marks, one spelling for doubled letters (ותיקן = וותיקן) */
  const norm = s => String(s || "").toLowerCase()
    .normalize("NFD").replace(/[̀-֑ͯ-ׇ]/g, "")
    .replace(/\b(l|d|j|m|n|s|t|qu|dell|all|nell|sull)['’`](?=[a-z])/g, "$1 ") // "l'Entrecôte" is "l Entrecôte", "dell'Arte" is "dell Arte"
    .replace(/[׳'`"״”“‘’]/g, "").replace(/[-–—_/\\]+/g, " ")
    .replace(/וו/g, "ו").replace(/יי/g, "י")
    .replace(/[^a-z0-9א-תÀ-ɏͰ-ϿЀ-ӿ぀-ヿ一-鿿 ]+/g, " ")
    .replace(/\s+/g, " ").trim();
  /* a Hebrew word with its little prefixes (ו ה ב ל מ ש כ) and any ending */
  const word = stem => new RegExp(`(?:^|[^${HE}a-z])(?:[ובלמהשכ]{0,3})${stem}`, "i");
  const NEG = /(?:^|\s)(?:ו?לא|ו?בלי|ללא|אין|פחות|בלי הרבה|שונא\S*|שונאת|מספיק עם|לא אוהב\S*|לא מתחבר\S*|לא רוצ\S*|לא מעניין\S*|לא צריך\S*|לא בא לנו|no|not|without|hate|avoid|skip|dont|don't|less)\s+(?:\S+\s+){0,2}$/i;

  const FLY_LBL = "שעות הטיסה: כתבו את השעה (למשל נוחתים ב-16:00) ונקצר את היום הראשון והאחרון";
  /* the landing and the flight home, in minutes after midnight: "נוחתים ב-16:00", "טסים חזרה ב-10 בבוקר", "we land at 4pm" */
  const AT = "\\D{0,14}?(?:ב-?|בשעה\\s*|at\\s*|-)(\\d{1,2})(?:[:.](\\d{2}))?\\s*(בבוקר|בצהריים|אחה\"?צ|אחרי הצהריים|אחר הצהריים|בערב|בלילה|am|pm)?";
  const FLY_IN = new RegExp(`(?:נוחת\\S*|נחית\\S*|we land|landing|arriv\\S*)${AT}`, "i");
  const FLY_OUT = new RegExp(`(?:טס\\S* חזרה|טיסת? (?:ה)?חזר\\S*|הטיסה חוזרת|המרא\\S*|flight back|fly back|flying back|fly home)${AT}`, "i");
  const hourOf = m => {
    if (!m) return null;
    let h = +m[1]; const min = +(m[2] || 0), q = (m[3] || "").toLowerCase();
    if (h > 23 || min > 59) return null;
    if (h < 12 && (/pm|ערב|צ|צהריים/.test(q) || (q === "בלילה" && h >= 8))) h += 12;
    if (h === 12 && (q === "am" || q === "בלילה")) h = 0;
    return h * 60 + min;
  };
  const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  function flightTimes(w) {
    const a = hourOf(FLY_IN.exec(w.text)), d = hourOf(FLY_OUT.exec(w.text));
    if (a != null) w.arrive = a;
    if (d != null) w.depart = d;
    const i = w.labels.indexOf(FLY_LBL);
    if (i < 0 || (a == null && d == null)) return;
    w.labels[i] = "שעות הטיסה: " + [a != null && `נחיתה ב-${hhmm(a)}, היום הראשון מתחיל אחרי ההגעה למלון`, d != null && `טיסה חזרה ב-${hhmm(d)}, ביום האחרון מסיימים שעתיים וחצי לפני`].filter(Boolean).join("; ");
  }

  const SENIOR = "מטיילים מבוגרים: בוקר בלי לחץ, הפסקת קפה בכל יום וארוחת ערב מוקדמת";
  /* ages: "ההורים בני 72", "בגיל 80", "בני 8 ו-11", "70+", "בני שבעים". From 65 the day is calmer (as SENIOR says);
     from 75 also less walking, unless a stroller or a wheelchair was already said */
  const DECADE = { "שישים": 60, "שבעים": 70, "שמונים": 80, "תשעים": 90 };
  function readAges(w) {
    const ages = [];
    for (const m of w.text.matchAll(/(?:^|[\s(])(?:ה?בני|ה?בנות|בן|בת|בגיל|גיל|גילאי|aged?)\s*[-:]?\s*(\d{1,2}|שישים|שבעים|שמונים|תשעים)((?:\s*(?:,|ו-?|-|–|and)\s*\d{1,2})*)/gi))
      ages.push(DECADE[m[1]] || +m[1], ...(m[2].match(/\d{1,2}/g) || []).map(Number));
    for (const m of w.text.matchAll(/(?:^|\s)\+?([5-9]\d)\s*(?:\+|פלוס)/g)) ages.push(+m[1]);
    w.ages = ages;
    const old = Math.max(0, ...ages);
    if (old >= 65) { w.senior = true; if (w.pace == null) w.pace = "רגוע"; if (!w.labels.includes(SENIOR)) w.labels.push(SENIOR); }
    if (old >= 75 && !w.mobility) w.mobility = "walking";
    // the relaxed pace is said only when it is the pace ("בני 66, קצב אינטנסיבי" keeps theirs)
    const i = w.labels.indexOf(SENIOR);
    if (i >= 0 && w.pace === "רגוע") w.labels[i] = SENIOR.replace(":", ": קצב רגוע,");
  }

  /* each rule: test, what it means, and how it reads back to the traveler */
  const T = (re, on, off) => ({ re: Array.isArray(re) ? re : [re], on, off });
  const RULES = [
    // who is coming
    T([word("ילד"), word("ילדים"), word("נכד"), word("תינוק"), word("פעוט"), word("משפחה"), word("משפחתי"), /\b(kids?|children|family|toddler|baby)\b/], { add: ["family"], kids: true, label: "עם ילדים: פארקים, גני חיות ופחות שעות במוזיאונים" }),
    T([word("נוער"), word("בני נוער"), word("מתבגרים"), word("מתבגר"), word("טינאייג'רים"), /\b(teens?|teenagers?)\b/], { add: ["family"], teens: true, label: "עם נוער: חוויות, אקסטרים ופחות שעות במוזיאונים" }),
    T([word("עגל(?:ה|ת)"), word("טיולון"), /\bstroller|pram\b/], { mobility: "stroller", label: "עם עגלה: מקומות נגישים ופחות מדרגות" }),
    T([word("כיסא גלגלים"), word("כסא גלגלים"), word("נכה"), word("נגיש"), /\bwheelchair\b/], { mobility: "wheelchair", label: "כיסא גלגלים: על רבים אין לנו מידע, כדאי לוודא" }),
    T([word("קש(?:ה|יים) ללכת"), word("פחות הליכה"), word("בלי הרבה הליכה"), word("מתקש\\S* (?:ב)?הליכה"), word("קושי (?:ב)?הליכה"), word("קושי ללכת"), word("לא ללכת הרבה"), word("הליכה קצרה"), word("ברכיים"), word("סב(?:א|תא)(?=\\s|$)"), word("לא הרבה הליכה"), word("הורים מבוגרים"), word("אנשים מבוגרים"), word("קשישים"), word("גיל הזהב"), /\b(elderly|bad knees|can'?t walk much)\b/], { mobility: "walking", label: "פחות הליכה: תחנות קרובות יותר וזמני מנוחה" }),
    // "בלי מדרגות" is about walking, not a place to leave out (it showed "לא נכניס למסלול: מדרגות"); only the "no" side, and
    // never the Spanish Steps. It does not replace a stroller or a wheelchair said in the same text.
    T([word("מדרגות(?!\\s+ה?ספרד)"), /\bstairs\b/], null, { mobility: "walking", softMobility: true, label: "בלי מדרגות: פחות הליכה ותחנות קרובות. על מדרגות במקומות עצמם אין לנו מידע, כדאי לוודא" }),
    // older travelers: a relaxed pace, a café break every day and dinner early (planner); ages like "בני 72" are read in readAges.
    // "2 מבוגרים" means adults, so "מבוגרים" counts only as "יותר מבוגרים", "זוג מבוגר", "טיול למבוגרים" and the like
    T([word("פנסיונר"), word("גמלאי"), word("גיל ה?זהב"), word("גיל ה?שלישי"), word("סב(?:א|תא)(?=\\s|$)"), word("קשישים"), /(?:יותר|ה?זוג|טיול|אנחנו|הורים|אנשים)\s+[לה]?מבוגר\S*|מבוגר\S*\s+יותר/, /\b(seniors?|retirees?|retired|elderly)\b/], { senior: true, pace: "רגוע", label: SENIOR }),
    // "בלי עליות" is about walking, like "בלי מדרגות", not a place to leave out
    T([word("עליות"), word("טיפוס"), word("גבעות"), /\b(hills?|uphill|climbing)\b/], null, { mobility: "walking", softMobility: true, label: "בלי עליות: פחות הליכה ותחנות קרובות. על שיפועים אין לנו מידע מלא, כדאי להציץ במפה" }),
    T([word("ירח דבש"), word("רומנטי"), word("יום נישואין"), word("זוגי"), /\b(honeymoon|romantic|anniversary)\b/], { romantic: true, boost: { view: 3, dessert: 2 }, label: "טיול זוגי: תצפיות, שקיעות וארוחת ערב טובה" }),
    // food and diet
    // no restaurant in our data says gluten free (0 of 135 cities), so say that plainly instead of promising
    T([word("גלוטן"), word("צליאק"), /\b(gluten|celiac|coeliac)\b/], { label: "ללא גלוטן: אין לנו מידע אמין על המסעדות, כדאי לוודא מולן לפני שמגיעים" }, { label: "ללא גלוטן: אין לנו מידע אמין על המסעדות, כדאי לוודא מולן לפני שמגיעים" }),
    // same for halal: no data on the restaurants, and a steakhouse can stay in the trip
    T(word("חלאל"), { label: "חלאל: אין לנו מידע אמין על המסעדות, כדאי לוודא מולן לפני שמגיעים" }, { label: "חלאל: אין לנו מידע אמין על המסעדות, כדאי לוודא מולן לפני שמגיעים" }),
    // flight times: with an hour written ("נוחתים ב-16:00", "טסים חזרה ב-10") the first and last days are shortened (flightTimes below)
    T([word("נוחת\\S*"), word("נחית\\S*"), word("טס\\S* חזרה"), word("טיסת? חזר\\S*"), word("המרא\\S*"), /\b(we land|landing|flight back|fly back)\b/], { label: FLY_LBL }),
    T([word("סהרה"), /(?:^|\s)(?:רוצ\S*|לראות|טיול\S*|יום|לילה)\s+[בלה]{0,2}מדבר(?=[\s,.]|$)/], { label: "מדבר: רחוק מהעיר ולא נכנס למסלול, כדאי טיול יום מאורגן" }),
    T([word("צמחוני"), /\b(vegetarian|veggie)\b/], { diet: "צמחוני", label: "אוכל צמחוני" }),
    T([word("טבעוני"), word("ויגן"), /\bvegan\b/], { diet: "טבעוני", label: "אוכל טבעוני" }),
    T([word("כשר"), word("כשרות"), /\bkosher\b/], { diet: "כשר", label: "אוכל כשר, ובית הכנסת הקרוב בכל יום" }),
    // "לשבת" alone is "to sit" ("הפסקות לשבת", "מקום לשבת"), not the Sabbath; "בשבת", "השבת", "שבתות" still are
    T([word("שומר\\S* שבת"), new RegExp(`(?:^|[^${HE}a-z])(?!ו?לשבת(?![${HE}]))[ובלמהשכ]{0,3}שבת(?:ות)?(?![${HE}])`), /\bshabbat|sabbath\b/], { shabbat: true, label: "שומרים שבת: נסמן את השבת במסלול" }),
    T([word("אוכל(?!ים|ת)(?!\\s+(?:ללא|בלי|לא|חריף|חריפ))"), word("קולינרי"), word("לטעום"), word("טעימות"), word("מסעדות טובות"), word("פודי"), /\b(food|foodie|eat well|restaurants)\b/], { add: ["food"], label: "אוכל טוב בכל יום" }, { drop: ["food"], label: "פחות עצירות אוכל" }),
    T([word("אוכל מקומי"), word("אותנטי"), word("מקומי(?:ים|ות)?(?=\\s|$)"), /\b(local food|authentic)\b/], { local: true, label: "אוכל מקומי ואותנטי" }),
    T([word("אוכל רחוב"), /\bstreet food\b/], { add: ["food"], boost: { market: 4 }, cheapFood: true, label: "אוכל רחוב ושווקים" }),
    T([word("שו(?:ק(?!ולד|ו(?=\\s|$))|וקים)"), word("סוק(?:ים)?(?=[\\s,.]|$)"), word("בזאר"), /\b(markets?|souks?|souqs?|bazaars?)\b/], { add: ["food"], boost: { market: 5 }, label: "שווקים" }),
    T([word("גלידה"), word("קינוח"), word("מתוק"), word("עוגות"), word("שוקולד"), /\b(gelato|ice cream|dessert|sweets)\b/], { boost: { dessert: 4 }, label: "קינוחים וגלידה" }),
    T([word("בתי קפה"), word("בית קפה"), word("קפה טוב"), /\b(coffee|cafes?)\b/], { boost: { cafe: 3 }, label: "בתי קפה טובים" }),
    // "קפה ועוגה" (Vienna) and afternoon tea (London) are a sit-down break in a café every day, not a market stall; it was "לא הבנו"
    T([word("קפה ועוג(?:ה|ות)"), word("עוג(?:ה|ות) וקפה"), word("תה של אחר ה?צהריים"), word("תה של אחה[\"״]?צ"), word("אפטרנון טי"), word("היי טי"), word("(?:בית )?קפה וינאי"), word("בתי קפה וינאיים"), word("שטרודל"), word("(?:עוגת )?זאכר"), /\b(afternoon tea|high tea|kaffee und kuchen|viennese caf[eé]s?|strudel|sachertorte)\b/], { cafeBreak: true, boost: { cafe: 3, dessert: 2 }, label: "קפה ועוגה: הפסקה מתוקה בבית קפה בכל יום" }),
    T([word("יין"), word("יקב"), /\bwine\b/], { wine: true, label: "ברים ליין" }),
    T([word("בשר"), word("סטייק"), /\b(meat|steak)\b/], { cuisine: ["steak", "grill", "barbecue", "bbq"], label: "בשרים" }, { diet: "צמחוני", label: "בלי בשר: אוכל צמחוני" }),
    // what interests them
    T([word("היסטורי"), word("היסטוריה"), word("עתיק"), word("ארכ(?:י)?אולוג"), word("חורבות"), word("ימי הביניים"), word("טיר(?:ה|ות)"), word("ארמו(?:ן|נות)"), /\b(history|historic|ancient|ruins|castles?|palaces?)\b/], { add: ["history"], label: "היסטוריה" }, { drop: ["history"], avoid: ["sight"], label: "פחות היסטוריה" }),
    // street art is its own wish (painted walls and streets, outside), not "museums": "אמנות רחוב" gave museums only
    T([word("א(?:ו)?מנות רחוב"), word("גרפיטי"), word("גרפיטים"), word("ציורי קיר"), word("ציור(?:י)? רחוב"), word("מורל(?:ים)?(?=\\s|$)"), word("סטריט ארט"), /\b(street art|graffiti|murals?)\b/], { add: ["art"], streetArt: true, label: "אמנות רחוב: קיר או רחוב מצויר במסלול" }, { label: "בלי אמנות רחוב" }),
    // Christmas markets (late November to early January): one of the city's best-known markets; outside the season we say so
    T([word("שו(?:ק|וקי) (?:של )?(?:חג המולד|כריסמס)"), word("חג המולד"), word("כריסמס"), word("אדוונט"), /\b(christmas|xmas|christkindl\w*|weihnachtsm\w*|advent markets?)\b/], { xmas: true, label: "חג המולד: שוק חג המולד במסלול" }, { label: "בלי שווקי חג המולד" }),
    T([word("מוזיאו"), word("אמנות(?! רחוב)"), word("אומנות(?! רחוב)"), word("גלרי"), word("ציורים"), /\b(museums?|(?<!street )art|galler(?:y|ies))\b/], { add: ["art"], label: "מוזיאונים ואמנות" }, { drop: ["art"], avoid: ["museum", "gallery"], label: "בלי מוזיאונים" }),
    T([word("כנסי(?:ה|ות|יה|יות)"), word("קתדרל"), word("מקדש"), /\b(churche?s?|cathedrals?|temples?)\b/], { boost: { church: 3 }, label: "כנסיות ומקדשים" }, { avoid: ["church"], label: "בלי כנסיות" }),
    // "בלי מסגדים" is a kind, not a place name (it was read as a skip and the Blue Mosque stayed in); plural only, so "המסגד הכחול" is still a place
    T([word("מסגדים"), /\bmosques\b/], { boost: { church: 3 }, label: "מסגדים ובתי תפילה" }, { avoid: ["church"], label: "בלי מסגדים ובתי תפילה" }),
    T([word("בית כנסת"), word("בתי כנסת"), word("יהודי"), word("רובע היהודי"), /\b(synagogues?|jewish)\b/], { jewish: true, label: "מורשת יהודית: בתי כנסת והרובע היהודי" }),
    T([word("טבע(?!וני)"), word("פארק(?:ים)?(?!\\s*שעשועים)"), word("גנים"), word("ירוק"), word("אגם"), /\b(nature|parks?|gardens?)\b/], { add: ["nature"], label: "טבע ופארקים" }, { drop: ["nature"], label: "פחות פארקים" }),
    T([word("חו(?:ף|פים)"), /(?:^|\s)[ובלה]{0,2}ים(?=\s|$)/, /\bbeach(es)?\b/], { add: ["nature"], boost: { beach: 7 }, label: "חוף ים" }),
    T([word("חיי לילה"), word("ברים"), word("פאב"), word("מועדו"), word("מסיבות"), word("לבלות בלילה"), word("לצאת בלילה"), word("קוקטייל"), word("בירה"), /\b(nightlife|bars|clubs?|party|cocktails?|beer|pubs?)\b/], { add: ["night"], label: "בילוי בערב" }, { drop: ["night"], label: "בלי בילויי לילה" }),
    T([word("קניות"), word("שופינג"), word("לקנות"), /\bshopping\b/], { add: ["shopping"], label: "קניות: רחובות הקניות והשווקים" }, { drop: ["shopping"], avoid: ["street", "mall", "store", "shop"], label: "בלי קניות" }),
    T([word("קניו(?:ן|נים)"), word("אאוטלט"), word("מותגים"), word("חנויות"), word("חנות"), word("כלבו"), /\b(malls?|outlets?|shops|stores?|department store)\b/], { add: ["shopping"], stores: true, label: "קניות: גם קניונים וחנויות" }, { drop: ["shopping"], avoid: ["street", "mall", "store", "shop"], label: "בלי קניות" }),
    // "תצפיות" was not read at all (the stem "תצפית" is not in it), and "בלי תצפיות" left out only a place named so, while
    // the trip kept its viewpoints; now it leaves them all out. Photos have no "no" side: "לא אוהבים לצלם" is not "no views".
    T([word("נו(?:ף|פים)"), word("תצפי(?:ת|ות)"), /\b(views?|viewpoints?)\b/], { add: ["view"], label: "תצפיות ומקומות לצילום" }, { drop: ["view"], avoid: ["view"], label: "בלי תצפיות" }),
    T([word("לצלם"), word("צילום"), word("אינסטגרמ"), /\b(photos?|instagram)\b/], { add: ["view"], label: "תצפיות ומקומות לצילום" }),
    T([word("שקיע"), /\bsunsets?\b/], { add: ["view"], sunset: true, label: "שקיעה יפה בסוף היום" }),
    T([word("גג(?:ות)?(?=\\s|$)"), word("רופטופ"), /\brooftops?\b/], { rooftop: true, label: "ברים ומקומות על הגג" }),
    T([word("מרחצ"), word("ספא(?=\\s|$)"), word("ח(?:א)?מאם"), word("מעיינות חמ"), word("בריכות תרמ"), /\b(spa|thermal baths?|hammam|bath ?house|hot springs)\b/], { baths: true, label: "מרחצאות: מרחץ תרמי או חמאם במסלול" }),
    T([word("גשם"), word("גשום"), word("מקומות סגורים"), word("מקור(?:ה|ים|ות)(?=\\s|$)"), /\b(rain(?:s|y|ing)?|indoors?)\b/], { indoor: true, boost: { museum: 2, gallery: 2, market: 2 }, label: "גשם: נעדיף מקומות מקורים, וכשיש גשם בתחזית נציע להחליף תחנות שבחוץ" }),
    // cold and "inside" is a wish for this trip, unlike rain, which only asks to swap when it really rains
    T([word("בפנים(?=\\s|$)"), word("קר מאוד"), word("קר בחוץ"), word("קר לנו"), word("בקור(?=\\s|$)"), /\b(freezing|very cold|stay inside)\b/], { indoor: true, cold: true, boost: { museum: 3, gallery: 2, market: 2 }, label: "קר בחוץ: בעיקר מקומות סגורים" }),
    T([word("ג['׳’`]א?ז(?=\\s|$)"), word("בלוז"), word("מוזיקה חיה"), word("הופע(?:ה|ות) חי(?:ה|ות)"), /\b(jazz|blues|live music)\b/], { add: ["night"], music: true, label: "מוזיקה חיה: מועדון ג'אז או בלוז בערב" }),
    T([word("פאדו"), /\bfado\b/], { fado: true, label: "פאדו: ארוחת ערב אחת בבית פאדו" }),
    T([word("פלמנקו"), /\bflamenco\b/], { add: ["night"], flamenco: true, label: "פלמנקו: מופע אחד בערב" }),
    T([word("תעל(?:ה|ות)(?=\\s|$)"), word("שיט(?=\\s|$)"), word("גונדול"), /\b(canals?|gondolas?|boat (?:tour|ride|trip)s?)\b/], { canals: true, label: "תעלות ושיט: תחנה אחת על המים" }),
    // no data for these yet, so say so instead of promising
    T([word("אופני(?:ים|י)(?=\\s|$)"), /\b(bikes?|bicycles?|cycling)\b/], { label: "אופניים: המסלול נבנה ברגל ואין לנו מידע על השכרה, אפשר לשאול במלון" }),
    T([word("עיסוי"), word("מסאז"), /\bmassages?\b/], { label: "עיסוי: כמעט אין לנו מקומות עיסוי במפה, אפשר לשאול במלון" }),
    T([word("להתאמן"), word("אימו(?:ן|נים)"), word("כושר"), word("חדר כושר"), word("מכון כושר"), word("יוגה"), word("פילאטיס"), word("קרוספיט"), word("ריצ(?:ה|ות)"), word("לרוץ"), word("שחי(?:ה|יה)"), word("לשחות"), /\b(gym|fitness|yoga|pilates|workout|crossfit|running|swim(?:ming)?)\b/], { fitness: true, label: "אימונים: מכוני כושר, שיעורים ומסלול ריצה ליד המלון" }),
    T([word("כדורגל"), word("אצטדיו"), word("סטדיו"), /\b(football|soccer|stadium)\b/], { football: true, label: "כדורגל: האצטדיון המפורסם של העיר במסלול" }),
    T([word("גן חיות"), word("אקווריום"), /\b(zoo|aquarium)\b/], { add: ["family"], boost: { zoo: 8 }, label: "גן חיות או אקווריום" }),
    T([word("פארק שעשועים"), word("לונה פארק"), word("דיסני"), /\b(theme park|disney|amusement)\b/], { add: ["family"], boost: { themepark: 8 }, label: "פארק שעשועים" }),
    T([word("פחות תיירים"), word("לא תיירותי"), word("פינות נסתרות"), word("מקומות סודיים"), word("כמו מקומיים"), word("הצד הפחות מוכר"), /\b(hidden gems?|off the beaten|less touristy|like locals?)\b/], { offbeat: true, label: "פחות תיירותי: גם פינות שהמקומיים אוהבים" }),
    T([word("הכי מפורסמים"), word("האטרקציות המרכזיות"), word("הקלאסיקות"), word("חובה"), word("הדברים המפורסמים"), /\b(must see|famous|highlights|top sights)\b/], { famous: true, label: "המקומות המפורסמים קודם" }),
    T([word("חינם"), word("בחינם"), /\bfree\b/], { free: true, budget: "חסכוני", label: "הרבה דברים בחינם" }),
    // pace, budget, moving around, time of day
    T([word("רגוע"), word("בנחת"), word("לא לחוץ"), word("לא להתאמץ"), word("לנוח"), word("מנוחה"), word("לאט(?=\\s|$)"), word("קצב איטי"), /\b(relaxed|slow|chill|easy)\b/], { pace: "רגוע", label: "קצב רגוע" }),
    T([word("אינטנסיבי"), word("כמה שיותר(?=\\s*$|\\s+(?:מקומות|דברים|תחנות|אתרים|אטרקציות))"), word("לראות הכ(?:ו)?ל"), word("מקסימום"), word("לא לבזבז זמן"), /\b(intense|packed|see everything|as much as)\b/], { pace: "אינטנסיבי", label: "קצב מלא: יותר תחנות ביום" }),
    T([word("זול"), word("חסכוני"), word("תקציב (?:נמוך|מוגבל|קטן)"), word("בלי להוציא הרבה"), word("סטודנט"), /\b(cheap|budget|low cost|students?)\b/], { budget: "חסכוני", label: "תקציב חסכוני" }),
    T([word("יוקר"), word("מפנק"), word("לפנק"), word("מישלן"), word("פיין דיינינג"), /\b(luxury|fancy|michelin|fine dining|splurge)\b/], { budget: "מפנק", label: "מפנקים: מסעדות טובות במיוחד" }),
    T([word("רכב(?![תל])"), word("אוטו(?!ב|סטר)"), word("שוכרים רכב"), /\b(car|rent a car|driving)\b/], { move: "car", label: "מתניידים ברכב" }),
    T([word("תחבורה ציבורית"), word("מטרו"), word("רכבת תחתית"), word("אוטובוס"), /\b(metro|subway|public transport|bus)\b/], { move: "transit", label: "תחבורה ציבורית" }),
    T([word("ברגל"), word("ללכת ברגל"), /\bon foot|walking\b/], { move: "walk", label: "הכול ברגל" }),
    // crowds are not a place to leave out, and we have no data on them
    T(word("(?:לא \\S+|בלי) (?:תיירים|תורים)"), { label: "אין לנו מידע על עומס" }),
    // a work trip: meetings fill the middle of the day, so the plan is a good breakfast and the evening
    T([word("פגישות"), word("פגישה"), word("טיסת עבודה"), word("נסיעת עבודה"), word("נסיעת עסקים"), word("טיול עסקים"), word("כנס(?=\\s|$)"), word("בשביל העבודה"), /\b(business trip|work trip|meetings?|conference)\b/], { biz: true, label: "טיסת עבודה: בוקר וערב, באמצע היום פגישות" }),
    T([word("קמים מאוחר"), word("לא מוקדם"), word("לישון עד מאוחר"), word("בלי השכמות"), /\b(sleep in|late start|not early)\b/], { start: 600, label: "מתחילים את היום ב-10:00" }),
    // "אנחנו לא אוהבים לקום מוקדם" showed "לא נכניס למסלול: לקום מוקדם" (as if a place) and the day still began at 9:00
    T([word("קמים מוקדם"), word("להתחיל מוקדם"), word("מוקדם בבוקר"), word("לקום מוקדם"), word("להשכים"), /\b(early start|early bird)\b/], { start: 480, label: "מתחילים את היום ב-8:00: קודם הרוב סגור" }, { start: 600, label: "מתחילים את היום ב-10:00" })
  ];
  const CUISINES = [
    ["פיצה", "pizza", ["pizza"]], ["סושי", "sushi", ["sushi"]], ["ראמן", "ramen", ["ramen", "noodle"]], ["המבורגר", "burger", ["burger"]],
    ["איטלקי", "italian", ["italian", "pizza", "pasta"]], ["פסטה", "pasta", ["pasta", "italian"]], ["יפני", "japanese", ["japanese", "sushi", "ramen"]],
    ["תאילנדי", "thai", ["thai"]], ["הודי", "indian", ["indian"]], ["סיני", "chinese", ["chinese"]], ["מקסיקני", "mexican", ["mexican", "taco"]],
    ["טאפאס", "tapas", ["tapas", "spanish"]], ["פירות ים", "seafood", ["seafood", "fish"]], ["דגים", "fish", ["fish", "seafood"]],
    ["יווני", "greek", ["greek"]], ["צרפתי", "french", ["french"]], ["ספרדי", "spanish", ["spanish", "tapas"]], ["טורקי", "turkish", ["turkish", "kebab"]],
    ["וייטנאמי", "vietnamese", ["vietnamese"]], ["קוריאני", "korean", ["korean"]], ["ים תיכוני", "mediterranean", ["mediterranean", "greek", "lebanese"]],
    ["אסייתי", "asian", ["asian", "thai", "chinese", "japanese", "vietnamese"]], ["חומוס", "hummus", ["lebanese", "middle_eastern", "falafel"]],
    // a famous dish names its kitchen: "גולאש" in Budapest was silently dropped (neither understood nor "לא הבנו")
    ["גולאש", "goulash", ["hungarian", "goulash"]], ["הונגרי", "hungarian", ["hungarian"]], ["שניצל", "schnitzel", ["schnitzel", "austrian"]],
    ["אוסטרי", "austrian", ["austrian", "schnitzel"]], ["פאייה", "paella", ["paella", "spanish"]],
    // "אוכל הולנדי" in Amsterdam was read as place names (the Dutch Water Defence Lines, the Dutch Resistance Museum)
    ["הולנדי", "dutch", ["dutch"]],
    // "פירוגי" in Krakow, "חצ'אפורי" in Tbilisi and "טאג'ין" in Marrakech were silently dropped
    ["פירוגי", "pierogi", ["polish", "pierogi"]], ["פולני", "polish", ["polish", "pierogi"]],
    ["חצאפורי", "khachapuri", ["georgian"]], ["חצ'אפורי", "khachapuri", ["georgian"]], ["חינקלי", "khinkali", ["georgian"]], ["גאורגי", "georgian", ["georgian"]],
    ["טאג׳ין", "tagine", ["moroccan", "tagine"]], ["טאג'ין", "tagine", ["moroccan", "tagine"]], ["מרוקאי", "moroccan", ["moroccan", "tagine"]],
    // "סובלקי" in Athens was silently dropped; gyros and dim sum are asked for the same way
    ["סובלקי", "souvlaki", ["souvlaki", "greek"]], ["גירוס", "gyros", ["gyros", "souvlaki", "greek"]], ["דים סאם", "dim sum", ["dim_sum", "cantonese", "chinese"]]
  ];
  /* one word may stand between: "מוזיאון המחתרת ההולנדית", "גן הפסלים היפני" */
  const PLACE_BEFORE = /(?:^|\s)[ובלמשה]{0,3}(?:מדרגות|גן|גני|גנים|רובע|שכונה|שכונת|כיכר|מרחץ|מרחצאות|חמאם|גשר|מקדש|ארמון|מוזיאון|קתדרלה|כנסייה|כנסיה|שער|חומה|מצודה|מבצר|נמל|בית (?:ה)?כנסת|בית (?:ה)?קברות)(?:\s+ה[א-ת]+)?\s+$/;
  const CUISINE_HE = Object.fromEntries(CUISINES.map(([h, e]) => [e, h]));

  /* "we have been to X", "we do not want X", "skip X": the places in that part of the text are left out of the trip,
     and a kind of place there ("כבר היינו בהרבה מוזיאונים") counts as "less of it" */
  const BEEN = /(?:^|\s)(?:ו?כבר\s+(?:\S+\s+)?(?:היינו|הייתי|ראינו|ראיתי|ביקרנו|ביקרתי|עשינו|עשיתי|הלכנו|טיילנו|עלינו|נכנסנו)|(?:היינו|הייתי|ראינו|ראיתי|ביקרנו|ביקרתי|עשינו)\s+כבר|(?:have|we've|i've|already)\s+(?:been|seen|visited|done|saw)|been\s+to)(?=\s|$)/i;
  const SKIP = /(?:^|\s)(?:ו?לא\s+(?:רוצ\S*|צריכ\S*|צריך|מעוניינ\S*|מתעניינ\S*|אוהב\S*|בא\s+(?:לנו|לי))(?:\s+(?:לראות|לבקר|ללכת|להגיע|לעלות|להיכנס|לעשות))?|ו?בלי|ו?ללא|חוץ\s+מ|לדלג\s+על|לוותר\s+על|תוותר\S*\s+על|תוריד\S*|don'?t\s+want|no|skip|except|not)(?=\s|$)/i;
  const FILL = new Set("בלי ללא לא את הרבה מספיק יותר פחות כל מדי שום דבר דברים מקומות מקום אתרים תורים תיירים עוד too many much more any".split(" "));
  /* the names in "את X ואת Y": "כיכר ואצלב" and "מוזיאון ואן גוך" stay one name */
  function splitNames(part) {
    part = part.split(/\s+(?:כי|אבל|גם|ובערב|בערב|ביום|ואז|but|because)\s/)[0].trim().replace(/^(?:את|the)\s+/i, "");
    const pieces = [];
    for (const [i, x] of part.split(/\s+(?=ו(?:גם\s+)?(?:את\s+)?\S|and\s)/).entries()) {
      if (i && pieces.length && (norm(pieces[pieces.length - 1]).split(" ").every(t => GENERIC.has(t)) || /^ו\S{1,3}$/.test(x.trim()))) pieces[pieces.length - 1] += " " + x;
      else pieces.push(i ? x.replace(/^(?:ו(?:גם\s+)?(?:את\s+)?|and\s+)/, "") : x);
    }
    return pieces.map(ph => ph.trim().replace(/^(?:את|the)\s+/i, "").replace(/^[בלה](?=[א-ת]{3})/, m => m)).filter(ph => ph.length >= 2 && ph.split(/\s+/).length <= 4);
  }
  /* split into short clauses, so "בלי מוזיאונים, אבל אוהבים אוכל" negates only the museums */
  const clauses = text => String(text || "").split(/[.,;!?\n]|\s(?:אבל|אך|but)\s/i).map(s => s.trim()).filter(Boolean);
  function hit(clause, re) {
    const m = clause.match(re);
    if (!m) return null;
    const before = clause.slice(0, m.index + (m[0].match(/^[^א-תa-z]/i) ? 1 : 0));
    return { neg: NEG.test(before + " "), m: m[0] };
  }

  function parse(text) {
    const w = { add: new Set(), drop: new Set(), avoid: new Set(), boost: {}, likeCuisine: [], dislikeCuisine: [], labels: [], text: String(text || ""), ruleWords: new Set() };
    const used = m => norm(m).split(" ").forEach(x => { if (x.length >= 3) { w.ruleWords.add(x); w.ruleWords.add(x.replace(/^[ובלמהשכ]{1,2}/, "")); } });
    const say = l => { if (l && !w.labels.includes(l)) w.labels.push(l); };
    const want = [], skip = [];
    w.skips = [];
    for (const c of clauses(text)) {
      const been = BEEN.exec(c), no = !been && SKIP.exec(c);
      const t = been || no;
      // a place named after the trigger is one to leave out ("לא רוצים את מגדל אייפל"); a clause with no place name in it
      // ("בלי הרבה הליכה") changes nothing here
      if (t) {
        skip.push(c);
        const after = c.slice(t.index + t[0].length).trim().replace(/^(?:(?:לראות|לבקר|ללכת|להגיע|לעלות|את|ב|ל|in|at|to|the)\s+)+/i, "");
        // "היינו בסגרדה פמיליה ובפארק גואל": the ב of "in" is not part of the name
        for (let n of splitNames(after)) { if (been) n = n.replace(/^ב(?=[א-ת]{3})/, ""); if (!w.skips.includes(n)) w.skips.push(n); }
      } else want.push(c);
    }
    w.wantText = want.join(", "); w.skipText = skip.join(", ");
    const nohit = [];
    for (const c of clauses(text)) {
      const cn = c.toLowerCase();
      let any = false;
      const beenHere = BEEN.test(c);
      for (const r of RULES) {
        let found = null;
        for (const re of r.re) { found = hit(cn, re); if (found) break; }
        if (!found) continue;
        used(found.m); any = true;
        // "כבר היינו בפארק גואל" is about one park, not about parks: only "כבר ראינו הרבה מוזיאונים" means less of a kind
        if (beenHere) {
          const mw = norm(found.m).split(" ").map(x => x.replace(/^[ובלמהשכ]{1,3}(?=[א-ת]{3})/, "")).filter(x => x.length >= 3);
          const inName = w.skips.some(n => { const ws = norm(n).split(" "); return mw.some(m => ws.some(x => x.includes(m))) && ws.some(x => !FILL.has(x) && !GENERIC.has(x) && !mw.some(m => x.includes(m))); });
          if (inName) continue;
        }
        const eff = found.neg || beenHere ? r.off : r.on;
        if (!eff) continue;
        (eff.add || []).forEach(x => { w.add.add(x); w.drop.delete(x); });
        (eff.drop || []).forEach(x => { w.drop.add(x); w.add.delete(x); });
        (eff.avoid || []).forEach(x => w.avoid.add(x));
        for (const [k, v] of Object.entries(eff.boost || {})) w.boost[k] = Math.max(w.boost[k] || 0, v);
        for (const k of ["diet", "mobility", "pace", "budget", "move", "start"]) if (eff[k] != null && !(k === "mobility" && eff.softMobility && w.mobility) && !(k === "diet" && w.diet === "טבעוני" && eff[k] === "צמחוני")) w[k] = eff[k]; // "טבעונים, בלי בשר" stays vegan
        for (const k of ["kids", "romantic", "shabbat", "local", "wine", "stores", "sunset", "rooftop", "offbeat", "famous", "free", "jewish", "cheapFood", "baths", "indoor", "cold", "music", "canals", "fado", "flamenco", "football", "fitness", "biz", "streetArt", "xmas", "senior", "teens", "cafeBreak"]) if (eff[k]) w[k] = true;
        if (eff.cuisine) w.likeCuisine.push(...eff.cuisine);
        say(eff.label);
      }
      for (const [he, en, keys] of CUISINES) {
        const f = hit(cn, word(he)) || hit(cn, new RegExp(`\\b${en}\\b`));
        if (!f) continue;
        // a kind of food inside a place's name is not a meal: "המדרגות הספרדיות", "הגן היפני", "מרחץ טורקי", "הרובע הצרפתי"
        if (PLACE_BEFORE.test(cn.slice(0, cn.indexOf(f.m) + (/^[^א-תa-z]/i.test(f.m) ? 1 : 0)))) continue;
        used(f.m); any = true;
        (f.neg ? w.dislikeCuisine : w.likeCuisine).push(...keys);
        say(f.neg ? `בלי ${he}` : `מסעדות: ${he}`);
      }
      if (!any) nohit.push(c);
    }
    // numbers of people: "אנחנו 4", "משפחה של 5", "זוג"
    const ppl = w.text.match(/(?:אנחנו|משפחה של|קבוצה של|we are|family of)\s*(\d{1,2})/i) || w.text.match(/(\d{1,2})\s*(?:אנשים|מבוגרים|חברים|נפשות|people|adults)/i);
    // "2 מבוגרים ו-3 ילדים" is 5 travelers ("מבוגרים" here means adults, not elderly)
    const parts = [...w.text.matchAll(/(\d{1,2})\s*(?:מבוגרים|מבוגרות|ילדים|ילדות|נערים|תינוקות|adults|kids|children)/gi)].map(m => +m[1]);
    const sum = parts.length > 1 ? parts.reduce((a, b) => a + b, 0) : 0;
    if (sum >= 2 && sum <= 12) { w.people = sum; say(`${w.people} מטיילים`); }
    else if (ppl && +ppl[1] >= 1 && +ppl[1] <= 12) { w.people = +ppl[1]; say(`${w.people} מטיילים`); }
    else if (/(?:^|\s)(?:ו?זוג|אני ו(?:בעלי|אשתי|בן הזוג|בת הזוג|החבר|החברה))(?=\s|$)|\bcouple\b/i.test(w.text)) {
      // "זוג עם ילד בן 6" is 3, "זוג ושני ילדים" is 4: the children come on top of the couple
      const NUM = { "שני": 2, "שתי": 2, "שלושה": 3, "שלוש": 3, "ארבעה": 4, "ארבע": 4, "two": 2, "three": 3, "four": 4 };
      const many = w.text.match(/(?:^|[\s+])ו?(\d|שני|שתי|שלושה|שלוש|ארבעה|ארבע|two|three|four)\s*(?:ה?ילדים|ה?ילדות|תינוקות|kids|children)/i);
      const one = /(?:^|[\sוה+])(?:ילד|ילדה|תינוק|תינוקת|פעוט|פעוטה|הבן|הבת)(?=\s|$|[,.])|\b(?:a (?:kid|child|baby|toddler))\b/i.test(w.text);
      const kids = many ? (NUM[many[1].toLowerCase()] || +many[1]) : one ? 1 : 0;
      w.people = 2 + kids;
      if (kids) say(`${w.people} מטיילים`);
    }
    // "5 ימים", "10 days", "שבוע", "שבועיים", "סופ״ש": up to two weeks
    const days = w.text.match(/(\d{1,2})\s*(?:ימים|days|לילות|nights)/i);
    const words = /שבועיים|two weeks/i.test(w.text) ? 14 : /(?:^|\s)ה?שבוע(?=\s|$|[,.])|\ba week\b/i.test(w.text) && !/בשבוע הבא|השבוע ה/.test(w.text) ? 7 : /סופ[״"']?ש|סוף שבוע|weekend/i.test(w.text) ? 2 : null;
    const nDays = days ? +days[1] : words;
    if (nDays && nDays >= 1 && nDays <= 14) { w.days = nDays; say(nDays === 1 ? "יום אחד" : `${nDays} ימים`); }
    // a place they want, written after "לראות", "לבקר ב", "חייבים", "לא לפספס"
    w.asks = [];
    const ASK = /(?:רוצ\S* לראות|לראות את|חייבי\S*(?: לראות| לבקר ב| להגיע ל)?|לבקר ב|להגיע ל|לא לפספס(?: את)?|חובה(?: לראות)?|ללכת ל|לאכול ב|must see|want to see|visit)\s+([^,.;!?\n]{2,80})/gi;
    for (const m of w.wantText.matchAll(ASK)) {
      // "את מגדל אייפל ואת מונמארטר" is two places; stop at words that start a new thought
      // a leading "את" goes first, so a name that starts with ו ("את וילה בורגזה", "את וישהרד") is not read as "and ..."
      const part = m[1].split(/\s+(?:כי|אבל|גם|ובערב|בערב|ביום|ואז|but|because)\s/)[0].trim().replace(/^(?:את|the)\s+/i, "");
      // ... but "כיכר ואצלב" and "מוזיאון ואן גוך" are one name: a piece that is only a kind word joins the next one
      const pieces = [];
      for (const [i, x] of part.split(/\s+(?=ו(?:גם\s+)?(?:את\s+)?\S|and\s)/).entries()) {
        // ... and so are "גראן ויה" and "פונטה וקיו": a short word after ו is part of the name, not a new place
        if (i && pieces.length && (norm(pieces[pieces.length - 1]).split(" ").every(t => GENERIC.has(t)) || /^ו\S{1,3}$/.test(x.trim()))) pieces[pieces.length - 1] += " " + x;
        else pieces.push(i ? x.replace(/^(?:ו(?:גם\s+)?(?:את\s+)?|and\s+)/, "") : x);
      }
      for (let ph of pieces) {
        ph = ph.trim().replace(/^(?:את|the)\s+/i, "");
        if (ph.length >= 2 && ph.split(/\s+/).length <= 4 && !w.asks.includes(ph)) w.asks.push(ph);
      }
    }
    // the hotel they already booked
    const h = w.text.match(/(?:גרים ב|ישנים ב|המלון שלנו(?: הוא)?|מלון|hotel|staying at)\s*[-:]?\s*([^,.;!?\n]{3,40})/i);
    if (h && !/^(זול|טוב|קרוב|במרכז|ליד|בלי|מומלץ|cheap|near|in the)/i.test(h[1].trim())) w.hotelName = h[1].trim().replace(/^(?:מלון|hotel)\s+/i, "");
    w.add = [...w.add]; w.drop = [...w.drop]; w.avoid = [...w.avoid];
    // a name in both lists ("לא את הלובר, כן את אורסיי") stays only where it was said last: here, simply out wins
    w.asks = w.asks.filter(a => !w.skips.some(k => norm(k) === norm(a)));
    // "בלי הרבה הליכה", "כבר ראינו הרבה מוזיאונים": not a place, the rules above already took care of it
    const rw = [...w.ruleWords].filter(x => x.length >= 4);
    w.skips = w.skips.filter(n => !norm(n).split(" ").every(x => FILL.has(x) || GENERIC.has(x) || w.ruleWords.has(x) || rw.some(r => x.replace(/^[ובלמהשכ]{1,2}/, "").startsWith(r) || x.startsWith(r))));
    if (w.skips.length) say(`לא נכניס למסלול: ${w.skips.join(", ")}`);
    flightTimes(w);
    readAges(w);
    // a sentence nothing above understood: the planner says so, unless it turns out to name a place
    w.unread = nohit.filter(c => c.split(/\s+/).length >= 2 && !/\d/.test(c) && !BEEN.test(c) && !SKIP.test(c) && c.search(ASK) < 0 && !/מלון|hotel/i.test(c)
      && !/^(?:אנחנו|אני|זוג|טסים|נוסעים|מגיעים|יש לנו|we are|we're|i am|i'm)(?=\s)/i.test(c));
    w.empty = !w.unread.length && !w.labels.length && !w.asks.length && !w.hotelName && !w.skips.length;
    return w;
  }

  /* ---------- finding the places they named ---------- */
  const GENERIC = new Set(("מוזיאון מוזיאוני כנסייה כנסיה כנסיית כנסית כיכר ככר גשר ארמון מגדל גן גני פארק שוק רחוב מבצר טירה טירת קתדרלה קתדרלת בזיליקה בזיליקת תיאטרון מסעדה " +
    "בית הקדוש הקדושה הקדושים סנט מרכז העיר העתיקה עתיקה הלאומי לאומי לאומית גלריה גלריית אמנות חוף נמל תחנה תחנת מקדש שער רובע אי הר נהר אגם מזרקה מזרקת אנדרטה אנדרטת קבר " +
    "של את עם על גם רוצים רוצה לראות חייבים לבקר אנחנו מאוד הרבה יום ימים בבוקר בערב טוב יפה ילדים אוכל מקום מקומות אתר מלון בית כנסת " +
    "the of and de la le del di da des du san santa st saint museum church cathedral basilica square plaza piazza place park garden bridge tower palace castle market street " +
    "gate hall house old new city national royal art gallery center centre station beach " +
    "hotel hostel gelato pizza pizzeria sushi coffee cafe caffe bar pub wine beer sunset view views kids family food shopping love like want see visit museums " +
    "trattoria osteria ristorante restaurant bistro gelateria bakery market roof rooftop terrace sky garden " +
    "פיצה סושי קפה גלידה בר יין בירה שקיעה נוף משפחה קניות חוף ים גג שוק מסעדות טבע פארקים " +
    "museu museo musee musees musei basilique basilica chiesa iglesia kirche kostel most ponte pont puente brucke placa praca namesti platz palazzo palais palacio schloss " +
    "castello chateau torre tour fontana fuente fontaine parc parco parque jardin giardino mercato mercado marche markt rua rue calle via carrer strasse ulice").split(" "));
  const PRE = "ובלמהשכ";
  const strip = w => {
    if (!/^[א-ת]/.test(w) || w.length < 4) return [w];
    const out = [w];
    if (PRE.includes(w[0]) && w.length - 1 >= 3) out.push(w.slice(1));
    if (PRE.includes(w[0]) && PRE.includes(w[1]) && w.length - 2 >= 3) out.push(w.slice(2));
    return out;
  };
  const lev1 = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, e = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++e > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return e + (a.length - i) + (b.length - j) <= 1;
  };
  const same = (a, b) => a === b || (a.length >= 6 && b.length >= 6 && lev1(a, b));
  const nameWords = (s, city) => {
    let n = norm(String(s || "").replace(/\s*\([^)]*\)\s*$/, ""));
    for (const c of city) if (c) n = n.replace(new RegExp(`\\s(?:ב|of |in )?${c}$`), "");
    return n.split(" ").filter(Boolean).map(w => /^[א-ת]/.test(w) && w.length > 3 ? w.replace(/^ה/, "") : w).filter(w => w.length >= 2);
  };
  /* items: [{names:[...], fame, ...}] ; returns matched items with the phrase that found them */
  function findPlaces(text, items, cityNames = [], opt = {}) {
    const skip = opt.skip || new Set();
    const city = cityNames.map(norm).filter(Boolean);
    const nt = norm(text);
    const toks = nt.split(" ").filter(Boolean);
    const variants = toks.map(t => strip(t));
    const has = w => variants.some(v => v.some(x => same(x, w)));
    const cityW = new Set(city.flatMap(c => c.split(" ")).filter(w => w.length >= 3).flatMap(w => [w, w.replace(/^ה/, "")]));
    const isCity = w => [...cityW].some(c => same(c, w));
    // a rule word also covers its forms in a name: "אוכל הולנדי" is not "קווי הגנת המים ההולנדיים"
    const isRule = w => skip.has(w) || [...skip].some(r => same(r, w));
    // how many places use each word: a word that many places share is not a name
    const freq = new Map();
    const prepared = items.map(it => {
      const sets = it.names.filter(Boolean).map(n => nameWords(n, city)).filter(ws => ws.length);
      new Set(sets.flat()).forEach(w => freq.set(w, (freq.get(w) || 0) + 1));
      return { it, sets };
    });
    const out = [];
    for (const { it, sets } of prepared) {
      let best = 0, by = "", whole = false;
      for (const ws of sets) {
        const core = ws.filter(w => !GENERIC.has(w) && w.length >= 3);
        if (!core.length) continue;
        const matched = core.filter(has);
        // words that already told us a wish ("תחבורה ציבורית", "חוף ים") are not a place name on their own
        if (matched.length && matched.every(isRule)) continue;
        // "Transport Museum" is not found by "transport" alone: a one-word name needs its kind written too, unless the place is very famous
        const gen = ws.filter(w => GENERIC.has(w) && w.length >= 3);
        // the city's own name is not a place: "הקונצרטהאוס של ברלין" must not find "Berlin sculpture" or Berlin-Tempelhof;
        // only "קתדרלת ברלין", where the kind is written and the rest of the name is the city, still finds it
        if (matched.length && matched.every(w => isCity(w)) && !(core.every(w => isCity(w)) && gen.some(has))) continue;
        if (core.length === 1 && matched.length === 1 && gen.length && !gen.some(has) && (it.fame || 0) < 40) continue;
        // a one-word name of a little-known place counts only when written exactly ("Da Enzo", not just "Enzo")
        if (core.length === 1 && (it.fame || 0) < 10 && !(` ${nt} `).includes(` ${ws.filter(w => !GENERIC.has(w)).join(" ")} `)) continue;
        // the whole name (all its telling words), or for long names most of them
        if (matched.length === core.length || (core.length >= 3 && matched.length >= core.length - 1)) {
          const sc = 10 + matched.join("").length + Math.min(8, (it.fame || 0) / 8) + (it.fame || 0) / 100 + (ws.filter(w => GENERIC.has(w) && has(w)).length * 2) - 3 * (core.length - matched.length);
          if (sc > best) { best = sc; by = ws.join(" "); whole = true; }
        } else if (matched.length === 1 && !isRule(matched[0]) && matched[0].length >= 5 && (freq.get(matched[0]) || 0) <= 2 && (it.fame || 0) >= 20) {
          // one rare word of a famous place ("ותיקן", "אקרופוליס")
          const sc = 4 + matched[0].length / 2 + (it.fame || 0) / 20;
          if (sc > best) { best = sc; by = ws.join(" "); whole = false; }
        }
      }
      // whole: every telling word of the name was written (not one rare word of a famous place)
      if (best) out.push({ it, score: best, by, whole });
    }
    out.sort((a, b) => b.score - a.score);
    // one place per phrase: a famous place and its twins all match "Colosseum", keep the best one
    const taken = [];
    const kept = [];
    for (const o of out) {
      const words = o.by.split(" ").filter(w => !GENERIC.has(w));
      if (taken.some(t => words.every(w => t.includes(w)))) continue;
      taken.push(words);
      kept.push(o);
      if (kept.length >= 8) break;
    }
    return kept;
  }

  /* ---------- a name written in Hebrew letters against a name in Latin letters, by how it sounds ----------
     "לה אנטריקוט" and "Le Relais de l'Entrecôte" both have the consonants l-n-t-r-k-t. Vowels are left out on both
     sides (Hebrew does not write most of them), and letters that sound alike count as one (c/k/q, v/w/b, f/p, s/z/sh). */
  const HEB = { "ב": "b", "ג": "g", "ד": "d", "ז": "s", "ט": "t", "כ": "k", "ך": "k", "ל": "l", "מ": "m", "ם": "m", "נ": "n", "ן": "n", "ס": "s", "פ": "p", "ף": "p", "צ": "s", "ץ": "s", "ק": "k", "ר": "r", "ש": "s", "ת": "t" };
  function skel(str) {
    let t = String(str || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f\u0591-\u05c7]/g, "");
    if (/[א-ת]/.test(t)) t = t.replace(/וו/g, "b").replace(/[א-ת]/g, c => HEB[c] || "");
    t = t.replace(/[^a-z]/g, "").replace(/ph/g, "p").replace(/sch|sh|ch/g, "s").replace(/th/g, "t").replace(/ck|qu/g, "k").replace(/gn/g, "n")
      .replace(/[cq]/g, "k").replace(/x/g, "ks").replace(/[vw]/g, "b").replace(/f/g, "p").replace(/z/g, "s").replace(/j/g, "g").replace(/[aeiouyh]/g, "");
    return t.replace(/(.)\1+/g, "$1");
  }
  /* the vowels written in Hebrew (י is i/e, ו is o/u) in the same order in the Latin name: 1, otherwise 0 */
  function vowelsFit(he, latin) {
    const hv = String(he).replace(/[^א-ת ]/g, "").split(" ").map(w => w.slice(1).replace(/וו/g, "").replace(/[^יו]/g, "").replace(/י/g, "I").replace(/ו/g, "O")).join("");
    if (!hv) return 0;
    const lv = String(latin).toLowerCase().normalize("NFD").replace(/[^a-z]/g, "").replace(/[^aeiouy]/g, "").replace(/[eiy]/g, "I").replace(/[ou]/g, "O").replace(/a/g, "A");
    let i = 0;
    for (const c of lv) if (c === hv[i]) i++;
    return i >= hv.length ? 1 : 0;
  }
  /* does the Hebrew name sound like (part of) this Latin name? */
  function soundsLike(he, latin) {
    const q = skel(String(he).split(/\s+/).filter(w => !GENERIC.has(norm(w)) || /^(לה|לו|לס|דה|דל|אל)$/.test(w)).join(" "));
    if (q.length < 4) return false;
    const n = skel(latin);
    if (n.includes(q)) return true;
    if (q.length < 5) return false;
    for (let i = 0; i + q.length - 1 <= n.length; i++) for (const L of [q.length - 1, q.length, q.length + 1]) if (lev1(q, n.slice(i, i + L))) return true;
    return false;
  }
  /* a name they typed for a place that is not famous ("Entrecote", "לה אנטריקוט"): all the telling words they wrote are in the
     place's name, or, written in Hebrew, it sounds like it. items: [{names, fame, ...}]; best first */
  function looseFind(q, items) {
    const words = norm(q).split(" ").filter(w => w.length >= 3 && !GENERIC.has(w));
    const heb = /[א-ת]/.test(q);
    if (!words.length && !heb) return [];
    const all = n => { const ws = norm(n).split(" "); return words.length && words.every(w => ws.some(x => same(x, w) || (w.length >= 5 && x.startsWith(w)))); };
    const out = items.filter(it => it.names.filter(Boolean).some(n => all(n) || (heb && !/[א-ת]/.test(n) && soundsLike(q, n))));
    // two names can sound the same in Hebrew letters (Entrecôte, Entracte): the vowels י and ו that were written decide
    const score = it => heb ? Math.max(0, ...it.names.filter(n => n && !/[א-ת]/.test(n)).map(n => vowelsFit(q, n))) : 0;
    return out.map(it => [it, score(it)]).sort((a, b) => b[1] - a[1] || (b[0].fame || 0) - (a[0].fame || 0) || (b[0].q || 0) - (a[0].q || 0)).map(x => x[0]);
  }
  return { parse, findPlaces, looseFind, norm, CUISINE_HE, skel, soundsLike };
})();
