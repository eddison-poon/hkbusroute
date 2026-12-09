import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DEMO } from "../js/config.js";
import { FILTER_POOL, filterNearby, includesQuery, nearestStops, routeNumber } from "../js/transit.js";

const bundle = JSON.parse(fs.readFileSync(new URL("../data/stops.json", import.meta.url), "utf8"));
const appSource = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

const heads = [
  { t: "旺角(柏景灣)", e: "Mong Kok (Park Avenue)" },
  { t: "堅尼地城", e: "Kennedy Town" },
  { t: "銅鑼灣", e: "Causeway Bay" },
  { t: "深水埗(白田邨)", e: "Sham Shui Po (Pak Tin Estate)" },
  { t: "柴灣", e: "Chai Wan" },
  { t: "卑路乍街", e: "Belcher's Street" },
  { t: "德輔道中", e: "Des Voeux Road Central" },
  { t: "北角 (健康中街)", e: "North Point (Healthy Street Central)" },
];

const routes = {
  "k:16": { n: "16", t: "藍田(廣田邨)", e: "Lam Tin (Kwong Tin Estate)", d: "旺角(柏景灣)", f: "Mong Kok (Park Avenue)" },
  "k:16X": { n: "16X", t: "藍田(廣田邨)", e: "Lam Tin (Kwong Tin Estate)", d: "旺角(柏景灣)", f: "Mong Kok (Park Avenue)" },
  "k:161": { n: "161", t: "油塘", e: "Yau Tong", d: "尖沙咀", f: "Tsim Sha Tsui" },
  "k:116": { n: "116", t: "慈雲山(中)", e: "Tsz Wan Shan (Central)", d: "鰂魚涌", f: "Quarry Bay" },
  "k:10": { n: "10", t: "堅尼地城", e: "Kennedy Town", d: "北角碼頭", f: "North Point Ferry Pier" },
  "k:6": { n: "6", t: "荔枝角", e: "Lai Chi Kok", d: "尖沙咀", f: "Tsim Sha Tsui" },
  "k:61": { n: "61", t: "荃灣", e: "Tsuen Wan", d: "旺角", f: "Mong Kok" },
  "k:104": { n: "104", t: "堅尼地城", e: "Kennedy Town", d: "深水埗(白田邨)", f: "Sham Shui Po (Pak Tin Estate)" },
  "k:1": { n: "1", t: "竹園邨", e: "Chuk Yuen Estate", d: "尖沙咀碼頭", f: "Star Ferry" },
  "k:101": { n: "101", t: "觀塘(裕民坊)", e: "Kwun Tong (Yue Man Square)", d: "堅尼地城", f: "Kennedy Town" },
  "c:18": { n: "18", t: "北角 (健康中街)", e: "North Point (Healthy Street Central)", d: "堅尼地城 (卑路乍灣)", f: "Kennedy Town (Belcher Bay)" },
  "m:ISL": { n: "港島", k: "mtr", t: "港島綫", e: "Island Line" },
};

function ranked(stop, distance = 100) {
  return { s: stop, d: distance };
}

function numbers(item) {
  return item.s.r.map((pattern) => routes[pattern[0]]?.n || routeNumber(pattern[0]));
}

const routeBoard = {
  i: "k:mok",
  n: "西洋菜南街 旺角站",
  e: "Sai Yeung Choi Street South, Mong Kok Station",
  m: "bus",
  r: [
    ["k:16", 0, 0],
    ["k:16X", 0, 0],
    ["k:161", 0, 0],
    ["k:116", 0, 0],
    ["k:10", 0, 2],
    ["k:6", 0, 0],
    ["k:61", 0, 0],
  ],
};

test("an empty quick filter shows every nearby stop and route", () => {
  const board = [
    ranked(routeBoard),
    ranked({ i: "m:KET", n: "堅尼地城", e: "Kennedy Town", m: "mtr", r: [["m:ISL", 0, 4]] }, 20),
  ];
  assert.equal(filterNearby(board, "", routes, heads), board);
  assert.equal(filterNearby(board, "   ", routes, heads), board);
  const again = filterNearby(board, "", routes, heads);
  assert.deepEqual(again.map((item) => item.s.r.length), [7, 1]);
  assert.equal(routeBoard.r.length, 7);
});

test("堅尼 matches a stop name, an origin, and a destination", () => {
  const kennedyStation = {
    i: "m:KET",
    n: "堅尼地城",
    e: "Kennedy Town",
    m: "mtr",
    r: [["m:ISL", 0, 4]],
  };
  const central = {
    i: "m:CEN",
    n: "中環",
    e: "Central",
    m: "mtr",
    r: [["m:ISL", 1, 1], ["m:ISL", 0, 4]],
  };
  const fromKennedy = {
    i: "k:des-voeux",
    n: "德輔道中",
    e: "Des Voeux Road Central",
    m: "bus",
    r: [["k:104", 1, 3], ["k:1", 0, 2]],
  };
  const toKennedy = {
    i: "k:pedder",
    n: "畢打街",
    e: "Pedder Street",
    m: "bus",
    r: [["k:10", 1, 1], ["k:6", 0, 0]],
  };
  const unrelated = {
    i: "k:other",
    n: "旺角",
    e: "Mong Kok",
    m: "bus",
    r: [["k:6", 0, 0]],
  };
  const board = [kennedyStation, central, fromKennedy, toKennedy, unrelated].map((stop, index) => ranked(stop, index * 40));
  const filtered = filterNearby(board, "堅尼", routes, heads);
  const ids = filtered.map((item) => item.s.i);
  assert.deepEqual(ids, ["m:KET", "m:CEN", "k:des-voeux", "k:pedder"]);

  const station = filtered.find((item) => item.s.i === "m:KET");
  assert.equal(station.s.r.length, 1);
  assert.equal(heads[station.s.r[0][2]].t, "柴灣");

  const mtr = filtered.find((item) => item.s.i === "m:CEN");
  assert.deepEqual(mtr.s.r.map((pattern) => heads[pattern[2]].t), ["堅尼地城"]);

  const origin = filtered.find((item) => item.s.i === "k:des-voeux");
  assert.deepEqual(origin.s.r.map((pattern) => pattern[0]), ["k:104"]);
  assert.equal(heads[origin.s.r[0][2]].t.includes("堅尼"), false);
  assert.match(routes["k:104"].t, /堅尼/);

  const destination = filtered.find((item) => item.s.i === "k:pedder");
  assert.deepEqual(destination.s.r.map((pattern) => pattern[0]), ["k:10"]);
  assert.equal(heads[destination.s.r[0][2]].t, "堅尼地城");

  assert.equal(fromKennedy.r.length, 2);
  assert.equal(filterNearby(board, "kennedy", routes, heads).length, filtered.length);
  assert.equal(filterNearby(board, "KENNEDY", routes, heads).map((item) => item.s.i).includes("m:KET"), true);

  const variants = ranked({
    i: "k:variants",
    n: "砵典乍街",
    e: "Pottinger Street",
    m: "bus",
    r: [["k:101", 0, 1], ["k:101", 0, 5], ["k:101", 1, 6], ["c:18", 1, 7]],
  });
  const kept = filterNearby([variants], "堅尼", routes, heads)[0].s.r.map((pattern) => heads[pattern[2]].t);
  assert.deepEqual(kept, ["堅尼地城", "北角 (健康中街)"]);
});

test("16 matches route numbers 16, 16X, and 161", () => {
  const board = [ranked(routeBoard)];
  const filtered = filterNearby(board, "16", routes, heads);
  assert.equal(filtered.length, 1);
  assert.deepEqual(numbers(filtered[0]), ["16", "16X", "161", "116"]);
  assert.equal(numbers(filtered[0]).includes("10"), false);
  assert.equal(numbers(filtered[0]).includes("6"), false);
  assert.equal(numbers(filtered[0]).includes("61"), false);
  assert.deepEqual(numbers(filterNearby(board, "16x", routes, heads)[0]), ["16X"]);
  assert.deepEqual(numbers(filterNearby(board, "16X", routes, heads)[0]), ["16X"]);
  assert.equal(routeBoard.r.length, 7);

  const trap = ranked({
    i: "k:3B487B85E3F07416",
    n: "置地廣場",
    e: "The Landmark",
    m: "bus",
    c: "3B487B85E3F07416",
    r: [["k:6", 0, 0]],
  });
  assert.equal(filterNearby([trap], "16", routes, heads).length, 0);
});

test("a mode that is already off stays hidden", () => {
  const board = [
    ranked({ i: "m:KET", n: "堅尼地城", e: "Kennedy Town", m: "mtr", r: [["m:ISL", 0, 4]] }),
    ranked({ i: "k:pool", n: "堅尼地城游泳池", e: "Kennedy Town Swimming Pool", m: "bus", r: [["k:10", 0, 2]] }),
  ];
  const busOff = board.filter((item) => item.s.m !== "bus");
  const filtered = filterNearby(busOff, "堅尼", routes, heads);
  assert.deepEqual(filtered.map((item) => item.s.m), ["mtr"]);
});

test("the text filter runs after the mode bubbles", () => {
  const start = appSource.indexOf("function rankedStops");
  const end = appSource.indexOf("function boardFor");
  const body = appSource.slice(start, end);
  assert.match(body, /stopsForModes\(\)/);
  assert.match(body, /filterNearby\(/);
  assert.ok(body.indexOf("stopsForModes") < body.indexOf("filterNearby"));
});

function keptFieldsMatch(item, query) {
  const stop = item.s;
  if (includesQuery(query, stop.n, stop.e)) return true;
  return stop.r.every((pattern) => {
    const route = bundle.routes[pattern[0]] || {};
    const head = bundle.heads[pattern[2]] || {};
    const number = route.n || routeNumber(pattern[0]);
    return includesQuery(query, number, head.t, head.e, route.t, route.e, route.d, route.f);
  });
}

test("堅尼 shortlists the Central nearby board by stop, origin, and destination", () => {
  const nearest = nearestStops(bundle.stops, DEMO.lat, DEMO.lon, 16);
  assert.equal(filterNearby(nearest, "", bundle.routes, bundle.heads), nearest);
  const filtered = filterNearby(nearest, "堅尼", bundle.routes, bundle.heads);
  assert.ok(filtered.length > 0);
  assert.ok(filtered.length < nearest.length);
  assert.ok(filtered.every((item) => keptFieldsMatch(item, "堅尼")));

  const central = filtered.find((item) => item.s.i === "m:CEN");
  assert.ok(central);
  const dests = central.s.r.map((pattern) => bundle.heads[pattern[2]].t);
  assert.deepEqual(dests, ["堅尼地城"]);
  const signed = filtered.flatMap((item) => item.s.r.map((pattern) => bundle.heads[pattern[2]].t));
  assert.equal(signed.includes("卑路乍街"), false);
  assert.equal(signed.includes("德輔道中"), false);

  const originOnly = filtered.some((item) => item.s.m === "bus" && item.s.r.some((pattern) => {
    const route = bundle.routes[pattern[0]];
    const head = bundle.heads[pattern[2]];
    const origin = `${route.t || ""} ${route.e || ""}`;
    const signed = `${head.t || ""} ${head.e || ""}`;
    return origin.includes("堅尼") && !signed.includes("堅尼") && !/kennedy/i.test(signed);
  }));
  assert.equal(originOnly, true);

  const kennedyTown = bundle.stops.find((stop) => stop.i === "m:KET");
  assert.equal(bundle.heads[kennedyTown.r[0][2]].t.includes("堅尼"), false);
  const named = filterNearby([{ s: kennedyTown, d: 1 }], "堅尼", bundle.routes, bundle.heads);
  assert.equal(named.length, 1);
  assert.equal(named[0].s.r.length, kennedyTown.r.length);
  assert.equal(filterNearby([{ s: kennedyTown, d: 1 }], "kEnNeDy", bundle.routes, bundle.heads).length, 1);
});

test("16 shortlists nearby Mong Kok routes whose numbers contain 16", () => {
  const mongKok = bundle.stops.find((stop) => stop.i === "m:MOK");
  const nearest = nearestStops(bundle.stops, mongKok.a, mongKok.o, FILTER_POOL);
  const filtered = filterNearby(nearest, "16", bundle.routes, bundle.heads);
  const found = new Set();
  for (const item of filtered) {
    assert.equal(keptFieldsMatch(item, "16"), true);
    for (const pattern of item.s.r) {
      if (!includesQuery("16", item.s.n, item.s.e)) {
        found.add(bundle.routes[pattern[0]].n);
      }
    }
  }
  assert.equal(found.has("16"), true);
  assert.equal(found.has("16X"), true);
  for (const number of found) assert.match(number.toLowerCase(), /16/);
});
