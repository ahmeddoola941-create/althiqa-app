"use strict";
/* الثقة لتكنولوجيا التسليك — تطبيق مستقل مجاني
   وضعان: تجريبي محلي (من غير مفاتيح) / مربوط بـ Supabase (قاعدة واحدة للعميل والمدير) */

const CFG = window.ALTHIQA_CONFIG || {};
const SUPABASE_ON = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
const BASE = { name: "جسر السويس — النزهة الجديدة", lat: 30.12056, lng: 31.34175 };

const DEFAULT_SETTINGS = {
  whatsappNumber: "01146509783",
  callNumber1: "01130199465",
  callNumber2: "01117637365",
  personalAlertNumber: "01130199465",
  hoursText: "كل يوم من 9 صباحًا لـ 10 مساءً، والجمعة إجازة",
  serviceAreas: "القاهرة الكبرى والجيزة: مدينة نصر، مصر الجديدة، الزيتون، جسر السويس، حدائق القبة، التجمعات، العاصمة الإدارية، العبور، الشروق، مدينتي، الرحاب، بدر، 6 أكتوبر، الشيخ زايد",
  cementPrice: 3000, greaseMinPrice: 1000, greaseMaxPrice: 1500,
  autoReplyEnabled: true, autoPriceEnabled: false
};
const CAUSE_LABEL = { grease: "دهون", cement: "أسمنت / مونة", other: "سبب تاني", unknown: "لسه مش معروف" };
const STATUS_LABEL = {
  collecting: "بيجمع بيانات", awaiting_price: "مستني موافقة سعر", priced: "السعر اتبعت",
  booked: "محجوز", done: "خلص", paid: "اتدفع", lost: "مش جاد / ضاع"
};

/* ---------- أدوات صغيرة ---------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() :
  "id-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10));
const todayStr = () => new Date().toISOString().slice(0, 10);
const fmtDate = (iso) => iso ? new Date(iso).toLocaleString("ar-EG") : "";
function normalizePhone(raw) {
  let d = String(raw || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+20")) d = "0" + d.slice(3);
  else if (d.startsWith("0020")) d = "0" + d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = "0" + d.slice(2);
  return /^01[0125]\d{8}$/.test(d) ? d : "";
}
function haversineKm(aLat, aLng, bLat, bLng) {
  const R = 6371, rad = (x) => x * Math.PI / 180;
  const dLat = rad(bLat - aLat), dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ---------- التخزين المحلي (الوضع التجريبي) ---------- */
const LS_KEY = "althiqa-demo-v1";
function emptyDB() {
  return { customers: [], messages: [], priceRequests: [], visits: [], tasks: [],
           notifications: [], priceRules: [], settings: { ...DEFAULT_SETTINGS } };
}
let db = emptyDB();
function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) db = { ...emptyDB(), ...JSON.parse(raw) };
  } catch (e) { /* تجاهل */ }
}
function saveLocal() {
  if (!SUPABASE_ON) { try { localStorage.setItem(LS_KEY, JSON.stringify(db)); } catch (e) {} }
}

/* ---------- Supabase REST ---------- */
let managerToken = sessionStorage.getItem("althiqa-manager-token") || "";
async function sb(path, opts = {}) {
  const headers = {
    "apikey": CFG.SUPABASE_ANON_KEY,
    "Authorization": "Bearer " + (opts.auth && managerToken ? managerToken : CFG.SUPABASE_ANON_KEY),
    "Content-Type": "application/json"
  };
  if (opts.prefer) headers["Prefer"] = opts.prefer;
  const res = await fetch(CFG.SUPABASE_URL.replace(/\/$/, "") + path, {
    method: opts.method || "GET", headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  if (!res.ok) throw new Error("Supabase " + res.status + ": " + (await res.text()).slice(0, 200));
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
const sbInsert = (table, row, auth) =>
  sb("/rest/v1/" + table, { method: "POST", body: row, auth, prefer: "return=minimal" });
const sbPatch = (table, query, row) =>
  sb("/rest/v1/" + table + "?" + query, { method: "PATCH", body: row, auth: true, prefer: "return=representation" });
const sbSelect = (table, query) =>
  sb("/rest/v1/" + table + "?" + query, { auth: true });

/* تحويل صفوف Supabase لشكل التطبيق */
const mapCustomer = (r) => ({
  id: r.id, chatToken: r.chat_token, name: r.name || "", phone: r.phone || "",
  area: r.area || "", lat: r.lat, lng: r.lng, problemLocation: r.problem_location || "",
  cause: r.cause || "unknown", problemDetails: r.problem_details || "",
  preferredTime: r.preferred_time || "", status: r.status || "collecting",
  priceStatus: r.price_status || "none", quotedPrice: r.quoted_price,
  source: r.source || "smart_chat", notes: r.notes || "", createdAt: r.created_at
});
const customerRow = (c) => ({
  ...(c.id ? { id: c.id } : {}),
  chat_token: c.chatToken, name: c.name, phone: c.phone, area: c.area,
  lat: c.lat, lng: c.lng, problem_location: c.problemLocation, cause: c.cause,
  problem_details: c.problemDetails, preferred_time: c.preferredTime,
  status: c.status, price_status: c.priceStatus, quoted_price: c.quotedPrice,
  source: c.source, notes: c.notes
});

async function loadManagerData() {
  if (!SUPABASE_ON) { loadLocal(); return; }
  const [customers, messages, priceRequests, visits, tasks, notifications, priceRules, settings] =
    await Promise.all([
      sbSelect("customers", "select=*&order=created_at.desc"),
      sbSelect("messages", "select=*&order=created_at.asc"),
      sbSelect("price_requests", "select=*&order=created_at.desc"),
      sbSelect("visits", "select=*&order=scheduled_date.asc"),
      sbSelect("tasks", "select=*&order=created_at.desc"),
      sbSelect("notifications", "select=*&order=created_at.desc&limit=100"),
      sbSelect("price_rules", "select=*&order=created_at.desc"),
      sbSelect("settings", "select=*&id=eq.1")
    ]);
  db.customers = customers.map(mapCustomer);
  db.messages = messages.map((r) => ({ id: r.id, customerId: r.customer_id, sender: r.sender, body: r.body, createdAt: r.created_at }));
  db.priceRequests = priceRequests.map((r) => ({ id: r.id, customerId: r.customer_id, suggestedPrice: r.suggested_price, approvedPrice: r.approved_price, status: r.status, createdAt: r.created_at }));
  db.visits = visits.map((r) => ({ id: r.id, customerId: r.customer_id, scheduledDate: r.scheduled_date, scheduledTime: r.scheduled_time, agreedPrice: r.agreed_price, collectedAmount: r.collected_amount, paymentMethod: r.payment_method, status: r.status, assignee: r.assignee, outcomeNotes: r.outcome_notes }));
  db.tasks = tasks.map((r) => ({ id: r.id, title: r.title, done: r.done, dueDate: r.due_date, customerId: r.customer_id, createdAt: r.created_at }));
  db.notifications = notifications.map((r) => ({ id: r.id, type: r.type, title: r.title, body: r.body, customerId: r.customer_id, isRead: r.is_read, createdAt: r.created_at }));
  db.priceRules = priceRules.map((r) => ({ id: r.id, areaPattern: r.area_pattern, cause: r.cause, price: r.price, approvalsCount: r.approvals_count, active: r.active }));
  if (settings[0] && settings[0].data) db.settings = { ...DEFAULT_SETTINGS, ...settings[0].data };
}

/* ---------- عقل البوت: قواعد ثابتة بالعامية، من غير ذكاء اصطناعي ---------- */
const AREAS = ["مدينة نصر","مصر الجديدة","الزيتون","جسر السويس","النزهة الجديدة","حدائق القبة",
  "التجمع","التجمع الأول","التجمع الخامس","العاصمة الإدارية","العبور","الشروق","مدينتي","الرحاب",
  "بدر","6 أكتوبر","الشيخ زايد","المهندسين","الدقي","الجيزة","الهرم","فيصل","شبرا","حلوان",
  "المعادي","المقطم","عين شمس","المطرية","المرج","السلام","القاهرة الجديدة","زهراء مدينة نصر"];
const LOCATIONS = [
  { key: "حوض مطبخ", words: ["حوض المطبخ","حوض مطبخ","مطبخ"] },
  { key: "حمام / بيبة", words: ["بيبة","حمام","بانيو","دش"] },
  { key: "بلاعة", words: ["بلاعة","بلاعات","بالوعة"] },
  { key: "صرف رئيسي / منهل", words: ["منهل","صرف رئيسي","خط رئيسي","مجاري"] },
  { key: "قاعدة حمام", words: ["قاعدة","تواليت","سيفون"] }
];

function numbersText() {
  const s = db.settings;
  return "واتساب: " + s.whatsappNumber + "\nاتصال: " + s.callNumber1 + " - " + s.callNumber2;
}
function suggestedPrice(c) {
  const s = db.settings;
  if (c.cause === "cement") return s.cementPrice;
  if (c.cause === "grease") {
    const rule = db.priceRules.find((r) => r.active && r.cause === "grease" &&
      (r.areaPattern === "*" || (c.area && c.area.includes(r.areaPattern))));
    if (rule) return rule.price;
    return s.greaseMinPrice;
  }
  return null;
}
function parseMessage(c, text) {
  const t = " " + text.trim() + " ";
  const phoneMatch = text.replace(/[^\d+]/g, " ").split(/\s+/).map(normalizePhone).find(Boolean);
  if (phoneMatch) c.phone = phoneMatch;
  for (const a of AREAS) if (t.includes(a)) { c.area = a; break; }
  for (const loc of LOCATIONS) if (loc.words.some((w) => t.includes(w))) { c.problemLocation = loc.key; break; }
  if (/أسمنت|اسمنت|مونة|خرسانة|رمل/.test(t)) c.cause = "cement";
  else if (/دهون|دهن|زيت|شحم/.test(t)) c.cause = "grease";
  else if (/شعر|مناديل|حاجة وقعت|لعبة/.test(t)) c.cause = "other";
  const timeMatch = text.match(/(النهارده|النهاردة|بكره|بكرة|بعد بكره|بعد بكرة|السبت|الأحد|الاثنين|الثلاثاء|الأربعاء|الخميس|الصبح|الضهر|العصر|المغرب|بالليل|الساعة\s*\d{1,2})/);
  if (timeMatch && !/الجمعة|الجمعه/.test(text)) c.preferredTime = timeMatch[0];
  const nameMatch = text.match(/(?:اسمي|أنا اسمي|انا اسمي|أنا|انا|معاك|مع حضرتك)\s+([\u0600-\u06FF]{2,}(?:\s+[\u0600-\u06FF]{2,})?)/);
  if (nameMatch && !/عندي|من|في/.test(nameMatch[1])) {
    const parts = nameMatch[1].trim().split(/\s+/);
    const stop = ["ورقمي", "رقمي", "ومن", "في", "من", "عندي"];
    c.name = (parts[1] && !stop.includes(parts[1]) ? parts.join(" ") : parts[0]);
  }
  const bareName = text.match(/(?:^|\s)انا\s+([\u0600-\u06FF]{2,}(?:\s+[\u0600-\u06FF]{2,}){0,2})\s+01\d{9}/);
  if (bareName && !c.name) c.name = bareName[1].trim();
  const mapsMatch = text.match(/(-?\d{1,2}\.\d{4,})\s*,\s*(-?\d{1,3}\.\d{4,})/);
  if (mapsMatch) { c.lat = parseFloat(mapsMatch[1]); c.lng = parseFloat(mapsMatch[2]); }
  if (!c.problemDetails && text.length > 8) c.problemDetails = text.trim().slice(0, 300);
}
function missingFields(c) {
  const miss = [];
  if (!c.problemLocation) miss.push("problemLocation");
  if (!c.cause || c.cause === "unknown") miss.push("cause");
  if (!c.area && !(c.lat && c.lng)) miss.push("area");
  if (!c.name) miss.push("name");
  if (!c.phone) miss.push("phone");
  if (!c.preferredTime) miss.push("preferredTime");
  return miss;
}
const ASK = {
  problemLocation: { text: "السدد فين بالظبط؟ حوض مطبخ، ولا حمام وبيبة، ولا بلاعة، ولا صرف رئيسي؟",
    chips: ["حوض مطبخ", "حمام / بيبة", "بلاعة", "صرف رئيسي"] },
  cause: { text: "تعرف سبب السدد إيه؟ دهون وزيوت، ولا أسمنت ومونة من تشطيب، ولا سبب تاني؟",
    chips: ["دهون", "أسمنت ومونة", "مش عارف"] },
  area: { text: "إنت في منطقة إيه؟ المنطقة لوحدها كفاية، أو ابعت اللوكيشن من الزرار اللي تحت الشات.",
    chips: ["مدينة نصر", "مصر الجديدة", "الزيتون", "التجمع", "6 أكتوبر"] },
  name: { text: "تمام، اسم حضرتك إيه؟", chips: [] },
  phone: { text: "ورقم موبايلك إيه عشان نتواصل معاك؟ اكتبه 11 رقم بيبدأ بـ 01.", chips: [] },
  preferredTime: { text: "الوقت المناسب ليك إمتى؟ النهارده ولا بكره، والصبح ولا بعد الضهر؟",
    chips: ["النهارده", "بكره الصبح", "بكره بعد الضهر"] }
};
function botReply(c, userText) {
  const s = db.settings;
  const asksPrice = /بكام|السعر|كام|تكلفة|فلوس/.test(userText);
  const miss = missingFields(c);
  if (miss.length === 0) {
    if (asksPrice && c.priceStatus !== "approved") {
      return { text: "سؤالك عن السعر وصل يا فندم. السعر ثابت وبيتحدد بعد ما المدير يراجع منطقتك وسبب السدد، وهنبعتهولك هنا على طول. ومفيش دفع غير بعد ما تشوف المية نزلت.", chips: [], complete: true };
    }
    if (c.priceStatus === "approved" && c.quotedPrice) {
      return { text: "تمام يا فندم، بياناتك كاملة والسعر الثابت " + c.quotedPrice +
        " جنيه، والدفع بعد ما تتأكد بنفسك إن الصرف شغال.\n" + numbersText(), chips: ["تمام، احجزوا الزيارة"] };
    }
    const fridayNote = (/بكره|بكرة/.test(c.preferredTime || "") && new Date().getDay() === 4)
      ? "ملحوظة صغيرة: بكرة الجمعة إجازة عندنا، فهنأكد معاك زيارة السبت بدري إن شاء الله. " : "";
    return { text: fridayNote + "تمام يا فندم، بياناتك كاملة عندنا. السعر بيتحدد بعد ما المدير يراجع المنطقة وسبب السدد، " +
      "وهنبعتلك السعر الثابت هنا على طول. الدفع بعد جريان المياه، كاش أو اتصالات كاش أو فودافون كاش.\n" +
      numbersText(), chips: [], complete: true };
  }
  const next = ASK[miss[0]];
  let intro = "";
  if (/ضمان/.test(userText)) intro = "ضماننا العملي يا فندم إنك متدفعش غير بعد ما تشوف المية نزلت والصرف اشتغل قدامك. ";
  else if (/جمعه|جمعة/.test(userText)) intro = "الجمعة إجازة يا فندم، شغالين كل يوم ما عدا الجمعة من 9 صباحًا لـ10 مساءً، ونقدر نحجزلك السبت بدري. ";
  else if (/خصم|تخفيض|نزل.*سعر|رخص/.test(userText)) intro = "السعر عندنا ثابت وواضح من الأول يا فندم، من غير مفاجآت، والدفع بعد ما الصرف يشتغل قدامك. ";
  else if (/انتو فين|انتوا فين|مكانكم|عنوانكم/.test(userText)) intro = "إحنا بنخدم القاهرة الكبرى والجيزة يا فندم، وبنيجي لحد عندك. ";
  else if (c.cause === "cement" && miss[0] === "area") intro = "سدد الأسمنت ده تخصصنا يا فندم، بنطلعه من جوه الماسورة من غير تكسير. ";
  if (asksPrice && !intro) {
    chat.priceAsks = (chat.priceAsks || 0) + 1;
    intro = chat.priceAsks === 1
      ? "أهلًا بيك يا فندم. السعر ثابت وبيتحدد بعد ما نعرف المنطقة وسبب السدد بالظبط، والدفع بعد ما تتأكد بنفسك إن الصرف شغال. "
      : "حقك تعرف السعر قبل أي حاجة يا فندم، وأنا مش هخبيه عليك. بس الرقم الغلط هيضرك، فخلينا نعرف المنطقة وسبب السدد الأول، والسعر الثابت هيوصلك هنا قبل أي زيارة، ولو معجبكش متدفعش حاجة. ";
  }
  else if (/السلام|اهلا|أهلا|صباح|مساء/.test(userText)) intro = "وعليكم السلام، أهلًا بيك في الثقة لتكنولوجيا التسليك. ";
  return { text: intro + next.text, chips: next.chips };
}

/* ---------- واجهة الشات ---------- */
let chat = null; // { customer, savedId }
function newChatState() {
  chat = { customer: {
    id: null, chatToken: uid(), name: "", phone: "", area: "", lat: null, lng: null,
    problemLocation: "", cause: "unknown", problemDetails: "", preferredTime: "",
    status: "collecting", priceStatus: "none", quotedPrice: null,
    source: "smart_chat", notes: "", createdAt: new Date().toISOString()
  }, greeted: false };
}
function addMsg(text, who) {
  const log = $("#chatLog");
  const div = document.createElement("div");
  div.className = "msg " + who;
  div.textContent = text;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}
function setChips(chips) {
  const box = $("#chatChips");
  box.innerHTML = "";
  (chips || []).forEach((label) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.textContent = label;
    b.onclick = () => handleUserText(label);
    box.appendChild(b);
  });
}
async function persistChat(userText, botText, complete) {
  const c = chat.customer;
  if (!SUPABASE_ON) {
    if (!c.id) {
      c.id = uid();
      db.customers.unshift(c);
      db.notifications.unshift({ id: uid(), type: "new_customer", title: "عميل جديد في الشات الذكي",
        body: userText.slice(0, 200), customerId: c.id, isRead: false, createdAt: new Date().toISOString() });
    }
    db.messages.push({ id: uid(), customerId: c.id, sender: "customer", body: userText, createdAt: new Date().toISOString() });
    db.messages.push({ id: uid(), customerId: c.id, sender: "bot", body: botText, createdAt: new Date().toISOString() });
    if (complete && c.priceStatus === "none") {
      c.priceStatus = "awaiting"; c.status = "awaiting_price";
      const price = suggestedPrice(c);
      db.priceRequests.unshift({ id: uid(), customerId: c.id, suggestedPrice: price,
        approvedPrice: null, status: "pending", createdAt: new Date().toISOString() });
      db.notifications.unshift({ id: uid(), type: "price_approval", title: "محتاج موافقتك على السعر",
        body: (c.name || "عميل") + " — " + (c.area || "لوكيشن") + " — " + CAUSE_LABEL[c.cause] +
          " — المقترح " + (price ?? "؟") + " جنيه — " + c.phone,
        customerId: c.id, isRead: false, createdAt: new Date().toISOString() });
      maybeAutoPrice(c);
    }
    saveLocal();
    return;
  }
  // Supabase: العميل بيكتب بس، والمدير بيقرأ بحسابه
  try {
    if (!c.id) {
      c.id = uid();
      await sbInsert("customers", customerRow(c));
      await sbInsert("notifications", { type: "new_customer", title: "عميل جديد في الشات الذكي",
        body: userText.slice(0, 200), customer_id: c.id });
    } else {
      await sb("/rest/v1/rpc/update_my_customer", { method: "POST",
        body: { p_token: c.chatToken, p_data: customerRow(c) } });
    }
    await sbInsert("messages", { customer_id: c.id, sender: "customer", body: userText });
    await sbInsert("messages", { customer_id: c.id, sender: "bot", body: botText });
    if (complete && c.priceStatus === "none") {
      c.priceStatus = "awaiting"; c.status = "awaiting_price";
      await sbInsert("price_requests", { customer_id: c.id, suggested_price: suggestedPrice(c), status: "pending" });
      await sbInsert("notifications", { type: "price_approval", title: "محتاج موافقتك على السعر",
        body: (c.name || "عميل") + " — " + (c.area || "لوكيشن") + " — " + CAUSE_LABEL[c.cause] + " — " + c.phone,
        customer_id: c.id });
      await sb("/rest/v1/rpc/update_my_customer", { method: "POST",
        body: { p_token: c.chatToken, p_data: customerRow(c) } });
    }
  } catch (e) {
    addMsg("حصلت مشكلة في الحفظ، بس رسالتك وصلتنا. كلمنا واتساب على " + db.settings.whatsappNumber, "system");
  }
}
function maybeAutoPrice(c) {
  if (!db.settings.autoPriceEnabled || c.priceStatus !== "awaiting") return;
  const rule = db.priceRules.find((r) => r.active && r.cause === c.cause &&
    (r.areaPattern === "*" || (c.area && c.area.includes(r.areaPattern))));
  const price = c.cause === "cement" ? db.settings.cementPrice : (rule ? rule.price : null);
  if (!price) return;
  c.quotedPrice = price; c.priceStatus = "approved"; c.status = "priced";
  const req = db.priceRequests.find((r) => r.customerId === c.id && r.status === "pending");
  if (req) { req.status = "approved"; req.approvedPrice = price; }
  const text = "تمام يا فندم، السعر الثابت لشغلانة حضرتك هو " + price +
    " جنيه، والدفع بعد ما تتأكد بنفسك إن الصرف شغال. الدفع كاش أو اتصالات كاش أو فودافون كاش.\n" + numbersText();
  db.messages.push({ id: uid(), customerId: c.id, sender: "bot", body: text, createdAt: new Date().toISOString() });
  addMsg(text, "bot");
  saveLocal();
}
async function handleUserText(text) {
  text = String(text || "").trim();
  if (!text) return;
  addMsg(text, "user");
  $("#chatInput").value = "";
  if (!db.settings.autoReplyEnabled) {
    addMsg("وصلتنا رسالتك يا فندم، وهنرد عليك في مواعيد الشغل " + db.settings.hoursText + ".\n" + numbersText(), "bot");
    await persistChat(text, "(رد تلقائي مطفي)", false);
    return;
  }
  // لو البوت سأل عن الاسم والرد قصير، اعتبره الاسم
  const before = missingFields(chat.customer);
  parseMessage(chat.customer, text);
  if (before[0] === "name" && !chat.customer.name && text.length <= 40 && !/\d{5,}/.test(text)) {
    chat.customer.name = text.replace(/^(اسمي|أنا)\s+/, "").trim();
  }
  if (before[0] === "cause" && /مش عارف/.test(text)) chat.customer.cause = "other";
  if (before[0] === "area" && !chat.customer.area && text.length <= 40 &&
      !/عايز|عاوز|اتصل|كلمني|يتصل|بكام|السعر|كام|ممكن|لو سمحت|حد/.test(text)) chat.customer.area = text;
  const reply = botReply(chat.customer, text);
  addMsg(reply.text, "bot");
  setChips(reply.chips);
  await persistChat(text, reply.text, Boolean(reply.complete));
  if (reply.complete) pollApprovedPrice();
}
let pricePollTimer = null;
function pollApprovedPrice() {
  clearInterval(pricePollTimer);
  let tries = 0;
  pricePollTimer = setInterval(async () => {
    tries++;
    if (tries > 60) { clearInterval(pricePollTimer); return; }
    try {
      if (!SUPABASE_ON) {
        loadLocal();
        const c = db.customers.find((x) => x.id === chat.customer.id);
        if (c && c.priceStatus === "approved" && chat.customer.priceStatus !== "approved") {
          chat.customer = { ...chat.customer, ...c };
          addMsg("تمام يا فندم، السعر الثابت لشغلانة حضرتك هو " + c.quotedPrice +
            " جنيه، والدفع بعد ما تتأكد بنفسك إن الصرف شغال.\n" + numbersText(), "bot");
          clearInterval(pricePollTimer);
        }
      } else {
        const rows = await sb("/rest/v1/rpc/get_my_chat", { method: "POST",
          body: { p_token: chat.customer.chatToken } });
        const c = rows && rows.customer;
        if (c && c.price_status === "approved" && chat.customer.priceStatus !== "approved") {
          chat.customer.priceStatus = "approved"; chat.customer.quotedPrice = c.quoted_price;
          addMsg("تمام يا فندم، السعر الثابت لشغلانة حضرتك هو " + c.quoted_price +
            " جنيه، والدفع بعد ما تتأكد بنفسك إن الصرف شغال.\n" + numbersText(), "bot");
          clearInterval(pricePollTimer);
        }
      }
    } catch (e) { /* كمّل المحاولة */ }
  }, 5000);
}
function greet() {
  if (chat.greeted) return;
  chat.greeted = true;
  addMsg("أهلًا بيك في الثقة لتكنولوجيا التسليك 👋\n" +
    "بنسلّك المطابخ والحمامات والبلاعات من غير تكسير سيراميك ومن غير مواد كيماوية، " +
    "والدفع بعد ما تتأكد بنفسك إن الصرف شغال.\n" +
    "قولي: السدد فين بالظبط؟\n" + numbersText(), "bot");
  setChips(ASK.problemLocation.chips);
}

/* ---------- لوحة المدير ---------- */
let managerIn = false;
const customerById = (id) => db.customers.find((c) => String(c.id) === String(id));

async function managerLogin(email, password) {
  if (!SUPABASE_ON) { managerIn = true; loadLocal(); return; }
  const res = await fetch(CFG.SUPABASE_URL.replace(/\/$/, "") + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { "apikey": CFG.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  if (!res.ok) throw new Error("الإيميل أو كلمة السر غلط، جرّب تاني.");
  const data = await res.json();
  managerToken = data.access_token;
  sessionStorage.setItem("althiqa-manager-token", managerToken);
  managerIn = true;
  await loadManagerData();
}
async function refreshManager() {
  if (SUPABASE_ON) await loadManagerData(); else loadLocal();
  renderManager(); renderRoute(); fillSettings();
}

function renderManager() {
  const today = todayStr();
  const pending = db.priceRequests.filter((r) => r.status === "pending");
  const visitsToday = db.visits.filter((v) => v.scheduledDate === today && v.status === "booked");
  const collected = db.visits.filter((v) => v.status === "done")
    .reduce((sum, v) => sum + (Number(v.collectedAmount) || 0), 0);
  const newToday = db.customers.filter((c) => (c.createdAt || "").slice(0, 10) === today).length;
  const openTasks = db.tasks.filter((t) => !t.done).length;
  const unread = db.notifications.filter((n) => !n.isRead).length;

  $("#dailySummary").innerHTML = [
    [newToday, "عملاء جداد النهارده"], [pending.length, "مستنيين موافقة سعر"],
    [visitsToday.length, "زيارات النهارده"], [collected + " ج", "إجمالي التحصيل"],
    [openTasks, "مهام مفتوحة"], [unread, "تنبيهات جديدة"]
  ].map(([n, l]) => `<div class="stat"><div class="num">${esc(n)}</div><div class="lbl">${esc(l)}</div></div>`).join("");

  // اقتراحات القرارات
  const sug = [];
  pending.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).forEach((r, i) => {
    const c = customerById(r.customerId);
    if (c) sug.push(`<div class="item"><h4>${i + 1}. اعتمد سعر ${esc(c.name || "العميل")} الأول</h4>
      <div class="muted">${esc(c.area || "لوكيشن")} — ${esc(CAUSE_LABEL[c.cause])} — المقترح ${esc(r.suggestedPrice ?? "؟")} جنيه.
      كل ما تعتمد بدري فرصة الحجز تكبر.</div></div>`);
  });
  visitsToday.forEach((v) => {
    const c = customerById(v.customerId);
    if (c) sug.push(`<div class="item"><h4>زيارة النهارده: ${esc(c.name || "عميل")} — ${esc(c.area || "")}</h4>
      <div class="muted">${esc(v.scheduledTime || "")} — المتفق عليه ${esc(v.agreedPrice ?? "؟")} جنيه</div></div>`);
  });
  if (!sug.length) sug.push(`<div class="item"><h4>الدنيا هادية — مفيش حاجة مستعجلة</h4>
    <div class="muted">شارك لينك الشات الذكي على الصفحة، وأي عميل جديد هيظهر هنا بترتيبه.
    زرار السعر التلقائي ${db.settings.autoPriceEnabled ? "شغال" : "مطفي — كل سعر بيعدي عليك الأول"}.</div></div>`);
  $("#suggestions").innerHTML = sug.join("");

  // طابور الأسعار
  $("#priceQueue").innerHTML = pending.length ? pending.map((r) => {
    const c = customerById(r.customerId) || {};
    return `<div class="item">
      <h4>${esc(c.name || "عميل")} <span class="badge warn">مستني موافقة</span></h4>
      <div class="muted">${esc(c.area || "لوكيشن مبعوت")} — ${esc(c.problemLocation || "")} —
        السبب: ${esc(CAUSE_LABEL[c.cause] || "")} — ${esc(c.phone || "")} — الوقت: ${esc(c.preferredTime || "—")}</div>
      <div class="actions">
        <input class="price-input" type="number" min="1" id="price-${esc(r.id)}" value="${esc(r.suggestedPrice ?? "")}">
        <button class="btn btn-gold btn-small" data-approve="${esc(r.id)}">اعتماد وبعت السعر</button>
        <button class="btn btn-ghost btn-small" data-reject="${esc(r.id)}">رفض</button>
        ${c.phone ? `<a class="btn btn-ghost btn-small" href="tel:+20${esc(c.phone.slice(1))}">اتصال</a>
        <a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://wa.me/20${esc(c.phone.slice(1))}">واتساب</a>` : ""}
      </div></div>`;
  }).join("") : `<p class="muted">مفيش أسعار مستنية موافقتك دلوقتي.</p>`;

  renderCustomers();
  renderVisits();
  renderTasks();
  renderPriceBook();
  $("#notificationList").innerHTML = db.notifications.length ? db.notifications.slice(0, 30).map((n) =>
    `<div class="item"><h4>${esc(n.title)} ${n.isRead ? "" : '<span class="badge warn">جديد</span>'}</h4>
     <div class="muted">${esc(n.body || "")}</div><div class="muted small">${esc(fmtDate(n.createdAt))}</div></div>`
  ).join("") : `<p class="muted">مفيش تنبيهات.</p>`;

  $$("[data-approve]").forEach((b) => b.onclick = () => approvePrice(b.dataset.approve));
  $$("[data-reject]").forEach((b) => b.onclick = () => rejectPrice(b.dataset.reject));
}

function renderCustomers() {
  const q = ($("#customerSearch").value || "").trim();
  const list = db.customers.filter((c) => !q ||
    (c.name + c.phone + c.area).includes(q));
  $("#customerList").innerHTML = list.length ? list.map((c) => `
    <div class="item">
      <h4>${esc(c.name || "عميل من غير اسم")} <span class="badge">${esc(STATUS_LABEL[c.status] || c.status)}</span>
      ${c.quotedPrice ? `<span class="badge ok">${esc(c.quotedPrice)} جنيه</span>` : ""}</h4>
      <div class="muted">${esc(c.area || (c.lat ? "لوكيشن مبعوت" : "منطقة مش معروفة"))} —
        ${esc(c.problemLocation || "مشكلة مش محددة")} — السبب: ${esc(CAUSE_LABEL[c.cause] || "")} —
        ${esc(c.phone || "من غير رقم")} — الوقت: ${esc(c.preferredTime || "—")}</div>
      ${c.problemDetails ? `<div class="muted small">${esc(c.problemDetails)}</div>` : ""}
      <div class="actions">
        ${c.phone ? `<a class="btn btn-gold btn-small" href="tel:+20${esc(c.phone.slice(1))}">📞 اتصال</a>
        <a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://wa.me/20${esc(c.phone.slice(1))}">واتساب</a>` : ""}
        ${c.lat && c.lng ? `<a class="btn btn-ghost btn-small" target="_blank" rel="noopener"
          href="https://www.google.com/maps/search/?api=1&query=${c.lat}%2C${c.lng}">الاتجاهات</a>` : ""}
        <button class="btn btn-ghost btn-small" data-book="${esc(c.id)}">حجز زيارة</button>
        <button class="btn btn-ghost btn-small" data-msg="${esc(c.id)}">رسالة في الشات</button>
        <button class="btn btn-ghost btn-small" data-del-customer="${esc(c.id)}">حذف</button>
      </div>
    </div>`).join("") : `<p class="muted">مفيش عملاء لسه. أول عميل يدخل الشات هيظهر هنا.</p>`;
  $$("[data-book]").forEach((b) => b.onclick = () => bookVisit(b.dataset.book));
  $$("[data-msg]").forEach((b) => b.onclick = () => managerMessage(b.dataset.msg));
  $$("[data-del-customer]").forEach((b) => b.onclick = () => deleteCustomer(b.dataset.delCustomer));
}

function renderVisits() {
  const sorted = db.visits.slice().sort((a, b) =>
    String(a.scheduledDate).localeCompare(String(b.scheduledDate)));
  $("#visitList").innerHTML = sorted.length ? sorted.map((v) => {
    const c = customerById(v.customerId) || {};
    return `<div class="item">
      <h4>${esc(c.name || "عميل")} — ${esc(c.area || "")}
      <span class="badge ${v.status === "done" ? "ok" : ""}">${esc({ booked: "محجوزة", done: "خلصت", cancelled: "اتلغت", no_solution: "مفيش حل" }[v.status] || v.status)}</span></h4>
      <div class="muted">${esc(v.scheduledDate || "")} ${esc(v.scheduledTime || "")} —
        المتفق: ${esc(v.agreedPrice ?? "؟")} جنيه
        ${v.collectedAmount ? "— اتحصّل: " + esc(v.collectedAmount) + " جنيه (" +
          esc({ cash: "كاش", etisalat: "اتصالات كاش", vodafone: "فودافون كاش" }[v.paymentMethod] || "") + ")" : ""}
        ${v.assignee ? "— " + esc(v.assignee) : ""}</div>
      ${v.status === "booked" ? `<div class="actions">
        <button class="btn btn-gold btn-small" data-done="${esc(v.id)}">خلصت واتدفع</button>
        <button class="btn btn-ghost btn-small" data-nosol="${esc(v.id)}">مفيش حل</button>
        <button class="btn btn-ghost btn-small" data-cancel-visit="${esc(v.id)}">إلغاء</button>
      </div>` : ""}
    </div>`;
  }).join("") : `<p class="muted">مفيش زيارات محجوزة لسه.</p>`;
  $$("[data-done]").forEach((b) => b.onclick = () => finishVisit(b.dataset.done));
  $$("[data-nosol]").forEach((b) => b.onclick = () => updateVisit(b.dataset.nosol, { status: "no_solution" }));
  $$("[data-cancel-visit]").forEach((b) => b.onclick = () => updateVisit(b.dataset.cancelVisit, { status: "cancelled" }));
}

function renderTasks() {
  $("#taskList").innerHTML = db.tasks.length ? db.tasks.map((t) => `
    <div class="item"><label class="check">
      <input type="checkbox" data-task="${esc(t.id)}" ${t.done ? "checked" : ""}>
      <span style="${t.done ? "text-decoration:line-through" : ""}">${esc(t.title)}</span>
    </label>${t.dueDate ? `<div class="muted small">${esc(t.dueDate)}</div>` : ""}</div>`
  ).join("") : `<p class="muted">مفيش مهام. ضيف مهمة من الزرار اللي فوق.</p>`;
  $$("[data-task]").forEach((box) => box.onchange = async () => {
    const t = db.tasks.find((x) => String(x.id) === box.dataset.task);
    if (t) { t.done = box.checked; await persistTask(t); renderManager(); }
  });
}

function renderPriceBook() {
  $("#priceBook").innerHTML = db.priceRules.length ? db.priceRules.map((r) => `
    <div class="item"><h4>${esc(r.areaPattern === "*" ? "كل المناطق" : r.areaPattern)} — ${esc(CAUSE_LABEL[r.cause])}: ${esc(r.price)} جنيه</h4>
    <div class="muted">اتعلم من ${esc(r.approvalsCount)} موافقة ${r.active ? "" : "— (موقوف)"}</div>
    <div class="actions"><button class="btn btn-ghost btn-small" data-del-rule="${esc(r.id)}">حذف القاعدة</button></div></div>`
  ).join("") : `<p class="muted">لسه فاضي. كل سعر تعتمده هيتسجل هنا، والبوت هيتعلم منه لحد ما تشغّل زرار السعر التلقائي بنفسك من الإعدادات.</p>`;
  $$("[data-del-rule]").forEach((b) => b.onclick = async () => {
    db.priceRules = db.priceRules.filter((r) => String(r.id) !== b.dataset.delRule);
    if (SUPABASE_ON) await sb("/rest/v1/price_rules?id=eq." + b.dataset.delRule, { method: "DELETE", auth: true });
    saveLocal(); renderManager();
  });
}

/* ---------- أفعال المدير ---------- */
async function approvePrice(requestId) {
  const req = db.priceRequests.find((r) => String(r.id) === String(requestId));
  const c = req && customerById(req.customerId);
  const price = parseInt($("#price-" + requestId).value, 10);
  if (!req || !c || !price) { alert("اكتب سعر صحيح الأول."); return; }
  req.status = "approved"; req.approvedPrice = price;
  c.quotedPrice = price; c.priceStatus = "approved"; c.status = "priced";
  const text = "تمام يا فندم، السعر الثابت لشغلانة حضرتك هو " + price +
    " جنيه، والدفع بعد ما تتأكد بنفسك إن الصرف شغال. الدفع كاش أو اتصالات كاش أو فودافون كاش.\n" +
    "لو السعر مناسب، ابعتلنا اللوكيشن من زرار «ابعت لوكيشني» أو قولنا المنطقة بس، دي كفاية، ونحجز الزيارة على طول.\n" +
    numbersText();
  // دفتر الأسعار بيتعلم
  const areaKey = c.cause === "cement" ? "*" : (c.area || "*");
  let rule = db.priceRules.find((r) => r.cause === c.cause && r.areaPattern === areaKey);
  if (rule) { rule.price = price; rule.approvalsCount = (rule.approvalsCount || 0) + 1; rule.active = true; }
  else { rule = { id: uid(), areaPattern: areaKey, cause: c.cause, price, approvalsCount: 1, active: true }; db.priceRules.unshift(rule); }

  if (!SUPABASE_ON) {
    db.messages.push({ id: uid(), customerId: c.id, sender: "manager", body: text, createdAt: new Date().toISOString() });
    db.notifications.unshift({ id: uid(), type: "price_approved", title: "اعتمدت سعر وبعتناه للعميل",
      body: (c.name || "عميل") + " — " + (c.area || "") + " — " + price + " جنيه",
      customerId: c.id, isRead: false, createdAt: new Date().toISOString() });
    saveLocal();
  } else {
    await sbPatch("price_requests", "id=eq." + req.id, { status: "approved", approved_price: price });
    await sbPatch("customers", "id=eq." + c.id, { quoted_price: price, price_status: "approved", status: "priced" });
    await sbInsert("messages", { customer_id: c.id, sender: "manager", body: text }, true);
    await sb("/rest/v1/price_rules?on_conflict=area_pattern,cause", { method: "POST", auth: true,
      prefer: "resolution=merge-duplicates",
      body: { area_pattern: areaKey, cause: c.cause, price, approvals_count: rule.approvalsCount, active: true } });
    await loadManagerData();
  }
  renderManager();
  alert("السعر اتبعت للعميل في الشات ✅");
}
async function rejectPrice(requestId) {
  const req = db.priceRequests.find((r) => String(r.id) === String(requestId));
  if (!req) return;
  req.status = "rejected";
  const c = customerById(req.customerId);
  if (c) { c.priceStatus = "none"; c.status = "collecting"; }
  if (SUPABASE_ON) {
    await sbPatch("price_requests", "id=eq." + req.id, { status: "rejected" });
    if (c) await sbPatch("customers", "id=eq." + c.id, { price_status: "none", status: "collecting" });
    await loadManagerData();
  }
  saveLocal(); renderManager();
}
async function bookVisit(customerId) {
  const c = customerById(customerId);
  const date = prompt("تاريخ الزيارة (سنة-شهر-يوم):", todayStr());
  if (!date) return;
  const time = prompt("الوقت:", c.preferredTime || "12:00 ظهرًا") || "";
  const price = parseInt(prompt("السعر المتفق عليه:", c.quotedPrice || suggestedPrice(c) || "") || "0", 10) || null;
  const visit = { id: uid(), customerId: c.id, scheduledDate: date, scheduledTime: time,
    agreedPrice: price, collectedAmount: null, paymentMethod: "none", status: "booked",
    assignee: "", outcomeNotes: "" };
  c.status = "booked";
  if (!SUPABASE_ON) {
    db.visits.unshift(visit);
    db.notifications.unshift({ id: uid(), type: "booking", title: "زيارة اتحجزت",
      body: (c.name || "عميل") + " — " + date + " " + time, customerId: c.id,
      isRead: false, createdAt: new Date().toISOString() });
    saveLocal();
  } else {
    await sbInsert("visits", { customer_id: c.id, scheduled_date: date, scheduled_time: time,
      agreed_price: price, status: "booked" }, true);
    await sbPatch("customers", "id=eq." + c.id, { status: "booked" });
    await loadManagerData();
  }
  renderManager(); renderRoute();
}
async function updateVisit(id, patch) {
  const v = db.visits.find((x) => String(x.id) === String(id));
  if (!v) return;
  Object.assign(v, patch);
  if (SUPABASE_ON) {
    const row = {};
    if (patch.status) row.status = patch.status;
    if (patch.collectedAmount != null) row.collected_amount = patch.collectedAmount;
    if (patch.paymentMethod) row.payment_method = patch.paymentMethod;
    await sbPatch("visits", "id=eq." + v.id, row);
    await loadManagerData();
  }
  saveLocal(); renderManager(); renderRoute();
}
async function finishVisit(id) {
  const v = db.visits.find((x) => String(x.id) === String(id));
  const amount = parseInt(prompt("اتحصّل كام؟", v.agreedPrice || "") || "0", 10);
  if (!amount) return;
  const method = prompt("طريقة الدفع: اكتب 1 كاش، 2 اتصالات كاش، 3 فودافون كاش", "1");
  const paymentMethod = { "1": "cash", "2": "etisalat", "3": "vodafone" }[method] || "cash";
  const c = customerById(v.customerId);
  if (c) c.status = "paid";
  if (!SUPABASE_ON) {
    db.notifications.unshift({ id: uid(), type: "payment", title: "فلوس اتحصّلت",
      body: amount + " جنيه", customerId: v.customerId, isRead: false, createdAt: new Date().toISOString() });
  }
  await updateVisit(id, { status: "done", collectedAmount: amount, paymentMethod });
  if (SUPABASE_ON && c) { await sbPatch("customers", "id=eq." + c.id, { status: "paid" }); await loadManagerData(); renderManager(); }
}
async function managerMessage(customerId) {
  const text = prompt("اكتب الرسالة اللي هتوصل للعميل في الشات:");
  if (!text) return;
  if (!SUPABASE_ON) {
    db.messages.push({ id: uid(), customerId, sender: "manager", body: text, createdAt: new Date().toISOString() });
    saveLocal();
  } else {
    await sbInsert("messages", { customer_id: customerId, sender: "manager", body: text }, true);
  }
  alert("الرسالة اتبعتت ✅");
}
async function deleteCustomer(id) {
  if (!confirm("متأكد؟ العميل وكل بياناته هيتمسحوا.")) return;
  db.customers = db.customers.filter((c) => String(c.id) !== String(id));
  db.messages = db.messages.filter((m) => String(m.customerId) !== String(id));
  db.priceRequests = db.priceRequests.filter((r) => String(r.customerId) !== String(id));
  db.visits = db.visits.filter((v) => String(v.customerId) !== String(id));
  if (SUPABASE_ON) {
    await sb("/rest/v1/customers?id=eq." + id, { method: "DELETE", auth: true });
    await loadManagerData();
  }
  saveLocal(); renderManager(); renderRoute();
}
async function persistTask(t) {
  if (SUPABASE_ON) await sbPatch("tasks", "id=eq." + t.id, { done: t.done, title: t.title });
  saveLocal();
}

/* ---------- خط السير ---------- */
function renderRoute() {
  const date = $("#routeDate").value || todayStr();
  const dayVisits = db.visits.filter((v) => v.scheduledDate === date && v.status === "booked")
    .map((v) => ({ v, c: customerById(v.customerId) || {} }));
  const withPin = dayVisits.filter(({ c }) => c.lat && c.lng)
    .map((x) => ({ ...x, km: haversineKm(BASE.lat, BASE.lng, x.c.lat, x.c.lng) }))
    .sort((a, b) => a.km - b.km);
  const noPin = dayVisits.filter(({ c }) => !(c.lat && c.lng));

  $("#routeList").innerHTML = withPin.length ? withPin.map(({ v, c }, i) => `
    <div class="item"><h4>${i + 1}. ${esc(c.name || "عميل")} — ${esc(c.area || "")}</h4>
      <div class="muted">${esc(v.scheduledTime || "")} — ${esc(c.problemLocation || "")} —
        ${esc(CAUSE_LABEL[c.cause] || "")} — المتفق: ${esc(v.agreedPrice ?? "؟")} جنيه</div>
      <div class="actions">
        <a class="btn btn-gold btn-small" target="_blank" rel="noopener"
           href="https://www.google.com/maps/dir/?api=1&origin=${BASE.lat}%2C${BASE.lng}&destination=${c.lat}%2C${c.lng}">الاتجاهات</a>
        ${c.phone ? `<a class="btn btn-ghost btn-small" href="tel:+20${esc(c.phone.slice(1))}">اتصال</a>
        <a class="btn btn-ghost btn-small" target="_blank" rel="noopener" href="https://wa.me/20${esc(c.phone.slice(1))}">واتساب</a>` : ""}
      </div></div>`).join("")
    : `<p class="muted">مفيش زيارات بلوكيشن في اليوم ده.</p>`;

  const link = $("#routeMapsLink");
  if (withPin.length) {
    const stops = withPin.map(({ c }) => c.lat + "," + c.lng);
    link.href = "https://www.google.com/maps/dir/?api=1&origin=" + BASE.lat + "," + BASE.lng +
      "&destination=" + stops[stops.length - 1] +
      (stops.length > 1 ? "&waypoints=" + stops.slice(0, -1).join("|") : "");
    link.style.display = "";
  } else link.style.display = "none";

  $("#routeNoPin").innerHTML = noPin.length ? noPin.map(({ v, c }) => `
    <div class="item"><h4>${esc(c.name || "عميل")} — ${esc(c.area || "منطقة مش معروفة")}</h4>
      <div class="muted">${esc(v.scheduledTime || "")} — ${esc(c.problemLocation || "")}</div>
      <div class="actions">
        ${c.phone ? `<a class="btn btn-ghost btn-small" target="_blank" rel="noopener"
          href="https://wa.me/20${esc(c.phone.slice(1))}?text=${encodeURIComponent("أهلًا يا فندم، مع حضرتك الثقة لتكنولوجيا التسليك. ممكن تبعتلنا اللوكيشن عشان نوصل لحضرتك بسرعة؟")}">اطلب اللوكيشن واتساب</a>
        <a class="btn btn-ghost btn-small" href="tel:+20${esc(c.phone.slice(1))}">اتصال</a>` : ""}
      </div></div>`).join("")
    : `<p class="muted">مفيش زيارات من غير لوكيشن في اليوم ده.</p>`;
}

/* ---------- الإعدادات ---------- */
function fillSettings() {
  const form = $("#settingsForm");
  const s = db.settings;
  ["whatsappNumber","callNumber1","callNumber2","personalAlertNumber","hoursText","serviceAreas",
   "cementPrice","greaseMinPrice","greaseMaxPrice"].forEach((k) => { form.elements[k].value = s[k] ?? ""; });
  form.elements.autoReplyEnabled.checked = Boolean(s.autoReplyEnabled);
  form.elements.autoPriceEnabled.checked = Boolean(s.autoPriceEnabled);
  $("#connectionStatus").textContent = SUPABASE_ON
    ? "مربوط بقاعدة بيانات Supabase: العميل والمدير على نفس البيانات ✅"
    : "الوضع التجريبي المحلي: البيانات على الجهاز ده بس. املأ مفاتيح Supabase في config.js عشان العميل والمدير يبقوا على نفس البيانات (الخطوات في README).";
}
async function saveSettings(e) {
  e.preventDefault();
  const form = e.target;
  const s = db.settings;
  ["whatsappNumber","callNumber1","callNumber2","personalAlertNumber","hoursText","serviceAreas"]
    .forEach((k) => s[k] = form.elements[k].value.trim());
  ["cementPrice","greaseMinPrice","greaseMaxPrice"]
    .forEach((k) => s[k] = parseInt(form.elements[k].value, 10) || 0);
  s.autoReplyEnabled = form.elements.autoReplyEnabled.checked;
  s.autoPriceEnabled = form.elements.autoPriceEnabled.checked;
  if (SUPABASE_ON) {
    if (!managerIn) { alert("سجّل دخول المدير الأول عشان تحفظ الإعدادات."); return; }
    await sb("/rest/v1/settings?on_conflict=id", { method: "POST", auth: true,
      prefer: "resolution=merge-duplicates", body: { id: 1, data: s } });
  }
  saveLocal();
  $("#settingsSaved").hidden = false;
  setTimeout(() => $("#settingsSaved").hidden = true, 2500);
}

/* ---------- تشغيل الواجهة ---------- */
function setManagerTabs(show) {
  $$(".tab").forEach((t) => { if (t.dataset.view !== "chat") t.hidden = !show; });
}
function switchView(name) {
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  if (name === "route") renderRoute();
  if (name === "settings") fillSettings();
}
async function init() {
  loadLocal();
  if (!SUPABASE_ON) {
    const banner = $("#modeBanner");
    banner.hidden = false;
    banner.textContent = "وضع تجريبي محلي: البيانات بتتخزن على الجهاز ده بس. اربط Supabase المجاني من config.js عشان بيانات العملاء توصلك من أي جهاز (الخطوات في README).";
    $("#loginHint").textContent = "وضع تجريبي: دوس دخول على طول من غير إيميل وكلمة سر.";
  }
  setManagerTabs(false);
  newChatState();
  greet();
  $("#routeDate").value = todayStr();
  fillSettings();
  renderRoute();

  $$(".tab").forEach((t) => t.onclick = () => switchView(t.dataset.view));
  const meb = $("#managerEntryBtn");
  if (meb) meb.onclick = () => { $$(".tab").forEach((t) => { if (t.dataset.view === "manager") t.hidden = false; }); switchView("manager"); };
  $("#chatForm").onsubmit = (e) => { e.preventDefault(); handleUserText($("#chatInput").value); };
  $("#newChatBtn").onclick = () => {
    clearInterval(pricePollTimer);
    $("#chatLog").innerHTML = ""; newChatState(); greet();
  };
  let locationFailed = false;
  $("#sendLocationBtn").onclick = () => {
    if (locationFailed) { addMsg("المنطقة لوحدها كفاية يا فندم، اكتبلنا اسم المنطقة بس.", "bot"); return; }
    if (!navigator.geolocation) {
      addMsg("جهازك مش بيدعم اللوكيشن. المنطقة لوحدها كفاية، اكتبلنا اسم المنطقة.", "bot");
      return;
    }
    const locBubble = addMsg("بنحدد اللوكيشن…", "system");
    navigator.geolocation.getCurrentPosition(
      async (pos) => { locBubble.remove();
        chat.customer.lat = pos.coords.latitude;
        chat.customer.lng = pos.coords.longitude;
        const reply = botReply(chat.customer, "بعت اللوكيشن");
        addMsg("وصل اللوكيشن ✅", "user");
        addMsg(reply.text, "bot");
        setChips(reply.chips);
        await persistChat("📍 لوكيشن: " + chat.customer.lat.toFixed(5) + "," + chat.customer.lng.toFixed(5),
          reply.text, Boolean(reply.complete));
        if (reply.complete) pollApprovedPrice();
      },
      () => { locBubble.remove(); locationFailed = true; addMsg("معرفناش ناخد اللوكيشن. المنطقة لوحدها كفاية، اكتبلنا اسم المنطقة.", "bot"); },
      { timeout: 10000 }
    );
  };

  $("#loginForm").onsubmit = async (e) => {
    e.preventDefault();
    $("#loginError").hidden = true;
    try {
      await managerLogin($("#loginEmail").value.trim(), $("#loginPassword").value);
      setManagerTabs(true);
      $("#managerLogin").hidden = true;
      $("#managerPanel").hidden = false;
      renderManager(); renderRoute(); fillSettings();
    } catch (err) {
      const el = $("#loginError");
      el.textContent = err.message || "حصلت مشكلة في الدخول.";
      el.hidden = false;
    }
  };
  $("#logoutBtn").onclick = () => {
    managerIn = false; managerToken = ""; setManagerTabs(false); switchView("chat");
    sessionStorage.removeItem("althiqa-manager-token");
    $("#managerPanel").hidden = true;
    $("#managerLogin").hidden = false;
  };
  $("#refreshBtn").onclick = () => refreshManager();
  $("#customerSearch").oninput = () => renderCustomers();
  $("#markReadBtn").onclick = async () => {
    db.notifications.forEach((n) => n.isRead = true);
    if (SUPABASE_ON) await sbPatch("notifications", "is_read=eq.false", { is_read: true });
    saveLocal(); renderManager();
  };
  $("#addTaskBtn").onclick = async () => {
    const title = prompt("المهمة إيه؟ مثال: اتصل بعميل الزيتون");
    if (!title) return;
    const task = { id: uid(), title, done: false, dueDate: todayStr(), customerId: null, createdAt: new Date().toISOString() };
    if (!SUPABASE_ON) { db.tasks.unshift(task); saveLocal(); }
    else {
      await sbInsert("tasks", { title, due_date: task.dueDate }, true);
      await loadManagerData();
    }
    renderManager();
  };
  $("#addCustomerBtn").onclick = async () => {
    const name = prompt("اسم العميل:");
    if (!name) return;
    const phone = normalizePhone(prompt("رقم الموبايل:") || "");
    const area = prompt("المنطقة:") || "";
    const c = { id: uid(), chatToken: uid(), name, phone, area, lat: null, lng: null,
      problemLocation: "", cause: "unknown", problemDetails: "", preferredTime: "",
      status: "collecting", priceStatus: "none", quotedPrice: null, source: "manual",
      notes: "", createdAt: new Date().toISOString() };
    if (!SUPABASE_ON) { db.customers.unshift(c); saveLocal(); }
    else { await sbInsert("customers", customerRow(c), true); await loadManagerData(); }
    renderManager();
  };
  $("#routeDate").onchange = () => renderRoute();
  $("#settingsForm").onsubmit = saveSettings;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  // لو المدير كان مسجل دخول في نفس الجلسة
  if (SUPABASE_ON && managerToken) {
    try {
      await loadManagerData();
      managerIn = true; setManagerTabs(true);
      $("#managerLogin").hidden = true;
      $("#managerPanel").hidden = false;
      renderManager(); renderRoute(); fillSettings();
    } catch (e) { managerToken = ""; }
  }
}
document.addEventListener("DOMContentLoaded", init);
