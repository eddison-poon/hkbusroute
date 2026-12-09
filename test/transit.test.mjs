import assert from "node:assert/strict";
import test from "node:test";
import {
  compareRoutes,
  etaKind,
  formatDistance,
  niceEnglish,
  formatRelative,
  hongKongLocalToUtc,
  hongKongParts,
  matchArrivals,
  mtrAlert,
  parseBusEtas,
  parseHongKongDateTime,
  parseMtrSchedule,
  sourceLabel,
  toggleMode,
  walkMinutes,
  walkingUrl,
} from "../js/transit.js";

const heads = [
  { t: "尖沙咀碼頭", e: "Star Ferry" },
  { t: "柴灣", e: "Chai Wan" },
  { t: "寶琳 / 康城", e: "Po Lam / LOHAS Park" },
];

test("Hong Kong time stays at UTC+8", () => {
  assert.equal(hongKongLocalToUtc(2026, 12, 9, 10, 0), Date.parse("2026-12-09T02:00:00Z"));
  assert.equal(hongKongLocalToUtc(2026, 7, 8, 12, 0), Date.parse("2026-07-08T04:00:00Z"));
  const morning = hongKongParts(Date.parse("2026-12-09T02:00:00Z"));
  assert.equal(morning.hour, 10);
  assert.equal(morning.day, 9);
});

test("official ETA remarks distinguish live and scheduled buses", () => {
  assert.equal(etaKind("", ""), "live");
  assert.equal(etaKind("原定班次", "Scheduled Bus"), "scheduled");
  const now = Date.parse("2026-12-09T02:20:00Z");
  const rows = parseBusEtas([
    {
      co: "KMB",
      route: "1",
      dir: "O",
      service_type: 1,
      dest_tc: "尖沙咀碼頭",
      dest_en: "STAR FERRY",
      eta_seq: 1,
      eta: "2026-12-09T10:25:00+08:00",
      rmk_tc: "",
      rmk_en: "",
    },
    {
      co: "KMB",
      route: "1",
      dir: "O",
      service_type: 2,
      dest_tc: "尖沙咀碼頭",
      dest_en: "STAR FERRY",
      eta_seq: 1,
      eta: "2026-12-09T10:25:00+08:00",
      rmk_tc: "",
      rmk_en: "",
    },
    {
      co: "KMB",
      route: "1",
      dir: "O",
      service_type: 1,
      dest_tc: "尖沙咀碼頭",
      dest_en: "STAR FERRY",
      eta_seq: 2,
      eta: "2026-12-09T10:40:00+08:00",
      rmk_tc: "原定班次",
      rmk_en: "Scheduled Bus",
    },
  ], now);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kind, "live");
  assert.equal(rows[1].kind, "scheduled");
  assert.equal(rows[1].remark, "");
});

test("MTR next-train times are Hong Kong local and labelled live", () => {
  const parsed = parseMtrSchedule({
    status: 1,
    message: "successful",
    data: {
      "ISL-CEN": {
        UP: [{ seq: "1", dest: "CHW", plat: "3", time: "2026-12-09 10:21:47", ttnt: "1", valid: "Y" }],
        DOWN: [{ seq: "1", dest: "KET", plat: "4", time: "2026-12-09 10:22:00", ttnt: "2", valid: "N" }],
      },
    },
  }, "ISL", "CEN", {
    CHW: { t: "柴灣", e: "Chai Wan" },
    KET: { t: "堅尼地城", e: "Kennedy Town" },
  });
  assert.equal(parsed.arrivals.length, 1);
  assert.equal(parsed.arrivals[0].destTc, "柴灣");
  assert.equal(parsed.arrivals[0].dir, "O");
  assert.equal(parsed.arrivals[0].when, parseHongKongDateTime("2026-12-09 10:21:47"));
  assert.equal(mtrAlert({ status: 1, message: "successful" }), null);
  assert.equal(mtrAlert({ status: 1, message: "successful", isdelay: "Y" }).text, "港鐵列車稍有延誤");
});

test("arrivals replace the placeholder and keep a scheduled label", () => {
  const now = Date.parse("2026-12-09T02:20:00Z");
  const patterns = [["k:1", 0, 0], ["m:TKL", 0, 2]];
  const arrivals = [
    {
      co: "KMB",
      route: "1",
      dir: "O",
      destTc: "尖沙咀碼頭",
      destEn: "Star Ferry",
      when: now + 5 * 60000,
      kind: "live",
      remark: "",
      plat: "",
    },
    {
      co: "KMB",
      route: "1",
      dir: "O",
      destTc: "尖沙咀碼頭",
      destEn: "Star Ferry",
      when: now + 18 * 60000,
      kind: "scheduled",
      remark: "",
      plat: "",
    },
    {
      co: "MTR",
      route: "TKL",
      dir: "O",
      destTc: "寶琳",
      destEn: "Po Lam",
      when: now + 3 * 60000,
      kind: "live",
      remark: "",
      plat: "1",
    },
    {
      co: "MTR",
      route: "TKL",
      dir: "O",
      destTc: "康城",
      destEn: "LOHAS Park",
      when: now + 6 * 60000,
      kind: "live",
      remark: "",
      plat: "1",
    },
  ];
  const rows = matchArrivals(patterns, arrivals, heads, now, "ready");
  const bus = rows.find((row) => row.routeId === "k:1");
  assert.equal(sourceLabel(bus.times), "實時");
  assert.equal(bus.times[1].kind, "scheduled");
  const mtr = rows.filter((row) => row.routeId === "m:TKL");
  assert.equal(mtr.length, 2);
  assert.deepEqual(mtr.map((row) => row.destTc).sort(), ["康城", "寶琳"].sort());
});

test("the last mode bubble cannot be turned off", () => {
  assert.deepEqual(toggleMode({ mtr: true, bus: true }, "bus"), { mtr: true, bus: false });
  assert.deepEqual(toggleMode({ mtr: true, bus: false }, "mtr"), { mtr: true, bus: false });
  assert.deepEqual(toggleMode({ mtr: false, bus: true }, "mtr"), { mtr: true, bus: true });
});

test("all-caps feed names become normal English", () => {
  assert.equal(niceEnglish("STAR FERRY"), "Star Ferry");
  assert.equal(niceEnglish("BELCHER'S STREET"), "Belcher's Street");
  assert.equal(niceEnglish("Central (Macao Ferry)"), "Central (Macao Ferry)");
  assert.equal(niceEnglish("HKU"), "HKU");
});

test("walking link, distance, and route order", () => {
  const href = walkingUrl(22.28, 114.15, { a: 22.281, o: 114.158 });
  assert.match(href, /travelmode=walking/);
  assert.match(href, /origin=22\.28,114\.15/);
  assert.match(href, /destination=22\.281,114\.158/);
  assert.equal(formatDistance(80), "80 米");
  assert.equal(formatDistance(1400), "1.4 公里");
  assert.equal(walkMinutes(40), 1);
  assert.equal(formatRelative(0, 60000), "即將到達");
  assert.deepEqual(["10", "2", "1A", "1", "A11", "N118"].sort(compareRoutes), ["1", "1A", "2", "10", "A11", "N118"]);
});
