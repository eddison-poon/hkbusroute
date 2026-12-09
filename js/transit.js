/** Pure timetable and label helpers. No DOM, so Node tests and the page share them. */

const HONG_KONG = "Asia/Hong_Kong";

const hongKongFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: HONG_KONG,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const clockFormatter = new Intl.DateTimeFormat("zh-HK", {
  timeZone: HONG_KONG,
  hour: "numeric",
  minute: "2-digit",
});

export const COMPANY = {
  KMB: "九巴",
  LWB: "龍運",
  CTB: "城巴",
  MTR: "港鐵",
};

export const SOURCE_LABEL = {
  live: "實時",
  scheduled: "原定",
};

export function addDays(parts, delta) {
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + delta));
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

export function hongKongParts(ms) {
  const parts = hongKongFormatter.formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  let year = get("year");
  let month = get("month");
  let day = get("day");
  let hour = get("hour");
  const minute = get("minute");
  const second = get("second");
  if (hour === 24) {
    hour = 0;
    const next = addDays({ year, month, day }, 1);
    year = next.year;
    month = next.month;
    day = next.day;
  }
  return { year, month, day, hour, minute, second };
}

/** Convert a Hong Kong wall-clock time to a UTC epoch in milliseconds. */
export function hongKongLocalToUtc(year, month, day, hour, minute, second = 0) {
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const want = utc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = hongKongParts(utc);
    const got = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    const diff = want - got;
    if (diff === 0) return utc;
    utc += diff;
  }
  return utc;
}

export function ymd(parts) {
  return `${parts.year}${String(parts.month).padStart(2, "0")}${String(parts.day).padStart(2, "0")}`;
}

export function parseHongKongDateTime(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text || "");
  if (!match) return null;
  return hongKongLocalToUtc(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0),
  );
}

export function haversine(lat1, lon1, lat2, lon2) {
  const radius = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function nearestStops(stops, lat, lon, limit = 8) {
  const ranked = stops.map((stop) => ({
    s: stop,
    d: haversine(lat, lon, stop.a, stop.o),
  }));
  ranked.sort((a, b) => a.d - b.d);
  return ranked.slice(0, limit);
}

/** Nearest stops the quick filter reads. Wide enough that a route one street over still appears. */
export const FILTER_POOL = 80;

export function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)} 米`;
  return `${(meters / 1000).toFixed(1)} 公里`;
}

export function walkMinutes(meters) {
  return Math.max(1, Math.round(meters / 80));
}

export function walkingUrl(lat, lon, stop) {
  const origin = `${lat},${lon}`;
  const destination = `${stop.a},${stop.o}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=walking`;
}

export function compareRoutes(a, b) {
  const parts = (value) => String(value || "").toUpperCase().match(/\d+|\D+/g) || [];
  const left = parts(a);
  const right = parts(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index];
    const y = right[index];
    if (x == null) return -1;
    if (y == null) return 1;
    const xn = /^\d+$/.test(x) ? Number(x) : null;
    const yn = /^\d+$/.test(y) ? Number(y) : null;
    if (xn != null && yn != null && xn !== yn) return xn - yn;
    if (xn != null && yn == null) return -1;
    if (xn == null && yn != null) return 1;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export function routeNumber(routeId) {
  return String(routeId).split(":").slice(1).join(":");
}

export function routePrefix(routeId) {
  return String(routeId).split(":")[0];
}

/** Keep at least one mode selected. */
export function toggleMode(modes, mode) {
  if (!modes || !(mode in modes)) return { ...modes };
  const next = { ...modes };
  if (!next[mode]) {
    next[mode] = true;
    return next;
  }
  const enabled = Object.values(next).filter(Boolean).length;
  if (enabled <= 1) return next;
  next[mode] = false;
  return next;
}

/** Case-insensitive substring. An empty query matches every field. */
export function includesQuery(query, ...parts) {
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return true;
  return parts.some((part) => String(part ?? "").toLowerCase().includes(needle));
}

function compactPlace(text) {
  return String(text || "").toLowerCase().replace(/[\s()（）／/.,，、\-]+/g, "");
}

function sameTerminus(signed, terminus) {
  const left = compactPlace(signed);
  const right = compactPlace(terminus);
  if (!left || !right) return false;
  if (left === right || left.startsWith(right) || right.startsWith(left)) return true;
  let shared = 0;
  const length = Math.min(left.length, right.length);
  while (shared < length && left[shared] === right[shared]) shared += 1;
  return shared >= 2;
}

/**
 * The other end of this trip. Used when the card signs one terminus
 * (往 銅鑼灣) and the rider still means the origin (堅尼地城).
 * A short-working such as 往 德輔道中 does not inherit the route's other terminus.
 */
export function directionOrigin(route, destTc, destEn) {
  if (!route) return ["", ""];
  const signed = [destTc, destEn];
  const outboundOrigin = [route.t, route.e];
  const outboundDest = [route.d, route.f];
  const hits = (terminus) => signed.some((name) => terminus.some((end) => sameTerminus(name, end)));
  const towardDest = hits(outboundDest);
  const towardOrigin = hits(outboundOrigin);
  if (towardDest && !towardOrigin) return outboundOrigin;
  if (towardOrigin && !towardDest) return outboundDest;
  return ["", ""];
}

function patternMatches(pattern, query, routes, heads) {
  const route = routes[pattern[0]] || {};
  const head = heads[pattern[2]] || {};
  const number = route.n || routeNumber(pattern[0]);
  const origin = directionOrigin(route, head.t, head.e);
  return includesQuery(query, number, head.t, head.e, origin[0], origin[1]);
}

/**
 * Shortlist nearby stops.
 * Matches the route number, the stop name, and the signed destination
 * in Chinese and English — the text on the card — plus that trip's origin.
 * A stop whose name matches keeps every route. Otherwise only matching
 * routes stay, and a stop with none is dropped.
 * An empty or blank query returns the list unchanged.
 * `ranked` items are `{ s, d }` from nearestStops, or plain stop objects.
 */
export function filterNearby(ranked, query, routes = {}, heads = []) {
  const needle = String(query ?? "").trim();
  if (!needle) return ranked || [];
  const out = [];
  for (const item of ranked || []) {
    const stop = item?.s || item;
    if (!stop) continue;
    if (includesQuery(needle, stop.n, stop.e)) {
      out.push(item);
      continue;
    }
    const patterns = (stop.r || []).filter((pattern) => patternMatches(pattern, needle, routes, heads));
    if (!patterns.length) continue;
    const nextStop = { ...stop, r: patterns };
    out.push(item?.s ? { ...item, s: nextStop } : nextStop);
  }
  return out;
}

export function companyMatches(routeId, company) {
  const prefix = routePrefix(routeId);
  if (prefix === "k") return !company || company === "KMB" || company === "LWB";
  if (prefix === "c") return !company || company === "CTB";
  if (prefix === "m") return !company || company === "MTR";
  return false;
}

const ENGLISH_KEEP = new Set(["HKU", "MTR", "IFC", "ICC", "BBI", "PTI", "GTC", "HKUST", "CUHK"]);

/** Official feeds often send destinations in capitals. */
export function niceEnglish(text) {
  const collapsed = (text || "").replace(/\s+/g, " ").trim();
  const letters = [...collapsed].filter((ch) => /[A-Za-z]/.test(ch));
  if (!letters.length || letters.some((ch) => ch !== ch.toUpperCase())) return collapsed;
  return collapsed.replace(/[A-Za-z]+(?:'[A-Za-z]+)?/g, (word) => {
    const upper = word.toUpperCase();
    if (ENGLISH_KEEP.has(upper)) return upper;
    const lower = word.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

export function etaKind(remarkTc, remarkEn) {
  const tc = (remarkTc || "").trim();
  const en = (remarkEn || "").trim();
  if (tc === "原定班次" || /scheduled bus/i.test(en)) return "scheduled";
  return "live";
}

export function parseBusEtas(rows, nowMs = Date.now()) {
  const out = [];
  const seen = new Set();
  for (const row of rows || []) {
    const route = String(row.route || "");
    const dir = String(row.dir || "O").toUpperCase().startsWith("I") ? "I" : "O";
    const destTc = (row.dest_tc || "").replace(/\s+/g, " ").trim();
    const destEn = niceEnglish(row.dest_en || "");
    const remarkTc = (row.rmk_tc || "").trim();
    const eta = row.eta || "";
    const dedup = `${row.co || ""}|${route}|${dir}|${destTc}|${eta}|${remarkTc}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const when = eta ? Date.parse(eta) : null;
    const fresh = Number.isFinite(when) ? when : null;
    if (fresh != null && fresh < nowMs - 45000) continue;
    const kind = fresh == null ? "note" : etaKind(row.rmk_tc, row.rmk_en);
    out.push({
      co: row.co || "",
      route,
      dir,
      destTc,
      destEn,
      when: fresh,
      kind,
      remark: remarkTc === "原定班次" ? "" : remarkTc,
      plat: "",
    });
  }
  return out;
}

export function parseMtrSchedule(payload, line, stationCode, names) {
  const block = payload?.data?.[`${line}-${stationCode}`] || null;
  const arrivals = [];
  if (block) {
    for (const [dirName, dir] of [["UP", "O"], ["DOWN", "I"]]) {
      for (const row of block[dirName] || []) {
        if (row.valid && row.valid !== "Y") continue;
        const when = parseHongKongDateTime(row.time);
        if (when == null) continue;
        const code = row.dest || "";
        const name = names?.[code] || { t: code, e: "" };
        arrivals.push({
          co: "MTR",
          route: line,
          dir,
          destTc: name.t || code,
          destEn: name.e || "",
          destCode: code,
          plat: row.plat || "",
          when,
          kind: "live",
          remark: "",
        });
      }
    }
  }
  return {
    arrivals,
    delay: payload?.isdelay === "Y" || payload?.Isdelay === "Y",
    message: (payload?.message || "").trim(),
    status: payload?.status,
    url: payload?.url || "",
  };
}

export function mtrAlert(payload) {
  if (!payload) return null;
  const delayed = payload.isdelay === "Y" || payload.Isdelay === "Y";
  const message = (payload.message || "").trim();
  const useful = message && message.toLowerCase() !== "successful";
  if (payload.status === 0 || delayed || payload.url) {
    if (!useful && !delayed && !payload.url) return null;
    return {
      text: useful ? message : "港鐵列車稍有延誤",
      url: payload.url || "",
    };
  }
  return null;
}

function dirCode(dir) {
  return dir === 1 || dir === "I" ? "I" : "O";
}

function takeTimes(items, nowMs, limit) {
  const fresh = items
    .filter((item) => item.when != null && item.when >= nowMs - 45000)
    .sort((a, b) => a.when - b.when);
  const times = [];
  for (const item of fresh) {
    if (times.length && item.when - times[times.length - 1].when < 20000) continue;
    times.push({ when: item.when, kind: item.kind === "scheduled" ? "scheduled" : "live" });
    if (times.length === limit) break;
  }
  return times;
}

function rowFrom(pattern, head, group, nowMs, limit) {
  const sample = group[0];
  const platforms = [...new Set(group.map((item) => item.plat).filter(Boolean))];
  const remarks = [...new Set(group.map((item) => item.remark).filter(Boolean))];
  const times = takeTimes(group, nowMs, limit);
  const destTc = sample?.destTc || head?.t || "";
  const destEn = sample?.destEn || head?.e || "";
  return {
    routeId: pattern[0],
    dir: pattern[1],
    destTc,
    destEn,
    operator: sample?.co || "",
    platform: platforms.length === 1 ? platforms[0] : "",
    remark: remarks[0] || "",
    times,
    loading: false,
    error: false,
  };
}

/**
 * Attach live or scheduled arrivals to the prebuilt route patterns.
 * `status` is "loading", "error", or "ready".
 */
export function matchArrivals(patterns, arrivals, heads, nowMs = Date.now(), status = "ready", limit = 3) {
  const rows = [];
  const used = new Set();
  const list = arrivals || [];
  for (const pattern of patterns || []) {
    const head = heads?.[pattern[2]] || { t: "", e: "" };
    const number = routeNumber(pattern[0]);
    const wanted = dirCode(pattern[1]);
    const matches = [];
    list.forEach((arrival, index) => {
      if (arrival.route !== number || arrival.dir !== wanted) return;
      if (!companyMatches(pattern[0], arrival.co)) return;
      matches.push(arrival);
      used.add(index);
    });
    if (status === "loading" || (status === "error" && !matches.length)) {
      rows.push({
        routeId: pattern[0],
        dir: pattern[1],
        destTc: head.t || "",
        destEn: head.e || "",
        operator: "",
        platform: "",
        remark: "",
        times: [],
        loading: status === "loading",
        error: status === "error",
      });
      continue;
    }
    if (!matches.length) {
      rows.push(rowFrom(pattern, head, [{ destTc: head.t, destEn: head.e, co: "", plat: "", remark: "", when: null, kind: "note" }], nowMs, limit));
      continue;
    }
    const groups = new Map();
    for (const arrival of matches) {
      const key = `${arrival.destTc}|${arrival.destEn}`;
      const bucket = groups.get(key) || [];
      bucket.push(arrival);
      groups.set(key, bucket);
    }
    for (const group of groups.values()) rows.push(rowFrom(pattern, head, group, nowMs, limit));
  }
  list.forEach((arrival, index) => {
    if (used.has(index) || arrival.when == null) return;
    const routeId = arrival.co === "CTB" ? `c:${arrival.route}` : arrival.co === "MTR" ? `m:${arrival.route}` : `k:${arrival.route}`;
    rows.push(rowFrom(
      [routeId, arrival.dir === "I" ? 1 : 0, -1],
      { t: arrival.destTc, e: arrival.destEn },
      [arrival],
      nowMs,
      limit,
    ));
  });
  rows.sort((a, b) => {
    const aw = a.times[0]?.when ?? Number.POSITIVE_INFINITY;
    const bw = b.times[0]?.when ?? Number.POSITIVE_INFINITY;
    return aw - bw || compareRoutes(routeNumber(a.routeId), routeNumber(b.routeId)) || a.dir - b.dir;
  });
  return rows;
}

export function sourceLabel(times) {
  if (!times?.length) return "";
  if (times.every((item) => item.kind === "scheduled")) return SOURCE_LABEL.scheduled;
  if (times.some((item) => item.kind === "live")) return SOURCE_LABEL.live;
  return "";
}

export function formatRelative(whenMs, nowMs) {
  const minutes = Math.round((whenMs - nowMs) / 60000);
  if (minutes <= 0) return "即將到達";
  if (minutes < 60) return `${minutes} 分鐘`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return `${hours} 小時`;
  return `${hours} 小時 ${rest} 分鐘`;
}

export function formatClock(whenMs, nowMs) {
  const when = hongKongParts(whenMs);
  const now = hongKongParts(nowMs);
  const clock = clockFormatter.format(whenMs);
  const whenKey = ymd(when);
  const nowKey = ymd(now);
  if (whenKey === nowKey) return clock;
  if (whenKey === ymd(addDays(now, 1))) return `明天 ${clock}`;
  return `${when.month}月${when.day}日 ${clock}`;
}
