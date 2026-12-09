import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DEMO } from "../js/config.js";
import { haversine, nearestStops, walkingUrl } from "../js/transit.js";

const bundle = JSON.parse(fs.readFileSync(new URL("../data/stops.json", import.meta.url), "utf8"));

function stop(id) {
  return bundle.stops.find((item) => item.i === id);
}

function headText(item, routeId, direction) {
  const row = item.r.find((pattern) => pattern[0] === routeId && pattern[1] === direction);
  if (!row) return "";
  const head = bundle.heads[row[2]];
  return `${head.t} ${head.e}`;
}

test("the built index is Hong Kong heavy rail and franchised buses", () => {
  assert.match(bundle.attribution, /九巴及龍運/);
  assert.match(bundle.attribution, /城巴/);
  assert.match(bundle.attribution, /香港鐵路有限公司/);
  assert.match(bundle.attribution, /地政總署/);
  assert.equal(bundle.tz, "Asia/Hong_Kong");
  const modes = new Set(bundle.stops.map((item) => item.m));
  assert.deepEqual([...modes].sort(), ["bus", "mtr"]);
  const kinds = new Set(Object.values(bundle.routes).map((route) => route.k));
  assert.deepEqual([...kinds].sort(), ["bus", "mtr"]);
  const companies = new Set(bundle.stops.map((item) => item.co));
  assert.deepEqual([...companies].sort(), ["CTB", "KMB", "MTR"]);
  const lines = Object.keys(bundle.routes).filter((id) => id.startsWith("m:")).sort();
  assert.deepEqual(lines, ["m:AEL", "m:DRL", "m:EAL", "m:ISL", "m:KTL", "m:SIL", "m:TCL", "m:TKL", "m:TML", "m:TWL"]);
  assert.equal(bundle.routes["m:LRT"], undefined);
  assert.ok(bundle.stops.length > 4000);
});

test("Central demo has the MTR station and a nearby bus stop", () => {
  const central = stop("m:CEN");
  assert.ok(central);
  assert.equal(central.n, "中環");
  assert.match(central.e, /Central/);
  assert.ok(haversine(DEMO.lat, DEMO.lon, central.a, central.o) < 80);
  assert.match(headText(central, "m:ISL", 0), /柴灣/);
  assert.match(headText(central, "m:ISL", 1), /堅尼地城/);
  assert.match(headText(central, "m:TWL", 0), /荃灣/);
  assert.equal(headText(central, "m:TWL", 1), "");

  const buses = nearestStops(bundle.stops.filter((item) => item.m === "bus"), central.a, central.o, 8);
  assert.ok(buses[0].d < 350, `nearest bus was ${buses[0].d} m`);
  assert.ok(buses.some(({ s }) => s.co === "KMB") || buses.some(({ s }) => s.co === "CTB"));
  const href = walkingUrl(central.a, central.o, buses[0].s);
  assert.match(href, /travelmode=walking/);
  assert.match(href, new RegExp(String(buses[0].s.a)));
});

test("Mong Kok has its station and nearby buses", () => {
  const mongKok = stop("m:MOK");
  assert.equal(mongKok.n, "旺角");
  assert.match(headText(mongKok, "m:TWL", 0), /荃灣|中環/);
  assert.ok(headText(mongKok, "m:KTL", 0));
  assert.ok(headText(mongKok, "m:KTL", 1));
  const east = stop("m:MKK");
  assert.equal(east.n, "旺角東");
  assert.ok(haversine(mongKok.a, mongKok.o, east.a, east.o) > 200);

  const buses = nearestStops(bundle.stops.filter((item) => item.m === "bus"), mongKok.a, mongKok.o, 5);
  assert.ok(buses[0].d < 400, `nearest Mong Kok bus was ${buses[0].d} m`);
  const point = nearestStops(bundle.stops.filter((item) => item.m === "mtr"), 22.3193, 114.1694, 1);
  assert.equal(point[0].s.i, "m:MOK");
  assert.ok(point[0].d < 80);
});

test("Admiralty, LOHAS Park, and Disneyland keep the published directions", () => {
  const admiralty = stop("m:ADM");
  assert.match(headText(admiralty, "m:SIL", 0), /海怡半島/);
  assert.equal(headText(admiralty, "m:SIL", 1), "");
  assert.match(headText(admiralty, "m:EAL", 0), /羅湖/);
  assert.match(headText(admiralty, "m:EAL", 0), /落馬洲/);

  const lohas = stop("m:LHP");
  assert.match(headText(lohas, "m:TKL", 1), /調景嶺/);
  assert.equal(headText(lohas, "m:TKL", 0), "");

  const disneyland = stop("m:DIS");
  assert.match(headText(disneyland, "m:DRL", 0), /欣澳/);
  const racecourse = stop("m:RAC");
  assert.equal(racecourse.n, "馬場");
  assert.ok(bundle.stations.CEN.t === "中環");
  assert.ok(bundle.stations.CHW.e);
});
