#!/usr/bin/env python3
"""Build the Hong Kong stop index from official open data.

Buses: KMB/LWB route, stop, and route-stop feeds (data.etabus.gov.hk) and the
Citybus route, route-stop, and stop feeds (rt.data.gov.hk). Minute-by-minute
timetables are not published there. The same APIs return ETA in the browser,
including rows marked 原定班次, so this index stores stops, routes, and
destinations. The page asks for arrival times when it draws a stop.

MTR: heavy-rail lines and stations, including Airport Express and the
Disneyland Resort Line. Light rail is not in this feed. Station coordinates
come from the Lands Department map search (map.gov.hk), converted from the
Hong Kong 1980 grid to WGS84. Racecourse is in the next-train API but not the
line CSV, so it is added as a race-day station.

Outputs:
  data/stops.json
  data/version.json
"""

from __future__ import annotations

import csv
import io
import json
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
DATA = ROOT / "data"
UA = "hkbusroute/1.0 (+https://github.com/eddison-poon/hkbusroute)"
GRID = Transformer.from_crs("EPSG:2326", "EPSG:4326", always_xy=True)
GRID_LOCK = threading.Lock()

KMB_ROUTE = "https://data.etabus.gov.hk/v1/transport/kmb/route/"
KMB_STOP = "https://data.etabus.gov.hk/v1/transport/kmb/stop"
KMB_ROUTE_STOP = "https://data.etabus.gov.hk/v1/transport/kmb/route-stop"
CTB_ROUTE = "https://rt.data.gov.hk/v2/transport/citybus/route/CTB"
CTB_ROUTE_STOP = "https://rt.data.gov.hk/v2/transport/citybus/route-stop/CTB/{route}/{direction}"
CTB_STOP = "https://rt.data.gov.hk/v2/transport/citybus/stop/{stop}"
MTR_LINES = "https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv"
MAP_SEARCH = "https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q="

ATTRIBUTION = (
    "運輸署九巴及龍運開放數據、城巴開放數據、香港鐵路有限公司港鐵開放數據，以及地政總署地圖"
)

# White-on-colour badges. South Island and East Rail are darkened so the
# white route name stays readable.
LINES = {
    "AEL": {"t": "機場快綫", "e": "Airport Express", "n": "機場", "c": "#0f6e68"},
    "TCL": {"t": "東涌綫", "e": "Tung Chung Line", "n": "東涌", "c": "#e07a1f"},
    "TML": {"t": "屯馬綫", "e": "Tuen Ma Line", "n": "屯馬", "c": "#8c3a12"},
    "TKL": {"t": "將軍澳綫", "e": "Tseung Kwan O Line", "n": "將軍澳", "c": "#6b208a"},
    "EAL": {"t": "東鐵綫", "e": "East Rail Line", "n": "東鐵", "c": "#1683c4"},
    "SIL": {"t": "南港島綫", "e": "South Island Line", "n": "南港島", "c": "#6f7c00"},
    "TWL": {"t": "荃灣綫", "e": "Tsuen Wan Line", "n": "荃灣", "c": "#d01018"},
    "ISL": {"t": "港島綫", "e": "Island Line", "n": "港島", "c": "#007dc5"},
    "KTL": {"t": "觀塘綫", "e": "Kwun Tong Line", "n": "觀塘", "c": "#00843d"},
    "DRL": {"t": "迪士尼綫", "e": "Disneyland Resort Line", "n": "迪士尼", "c": "#d63b8a"},
}

# Next-train station that the line CSV does not list. Race days only.
RACECOURSE = {
    "code": "RAC",
    "t": "馬場",
    "e": "Racecourse",
    "lat": 22.400194,
    "lon": 114.202775,
    "line": "EAL",
    "dir": 1,
    "dest": "ADM",
}

KEEP_EN = {
    "Hku": "HKU",
    "Bbi": "BBI",
    "Mtr": "MTR",
    "Ifc": "IFC",
    "Icc": "ICC",
    "Hkust": "HKUST",
    "Cuhk": "CUHK",
    "Pti": "PTI",
    "Gtc": "GTC",
}


def nice_en(text: str) -> str:
    collapsed = " ".join((text or "").split())
    letters = [ch for ch in collapsed if ch.isalpha()]
    if not letters or not all(ch.isupper() for ch in letters):
        return collapsed
    titled = collapsed.title().replace("'S", "'s")
    for src, dst in KEEP_EN.items():
        titled = titled.replace(src, dst)
    return titled


def clean_tc(text: str) -> str:
    return " ".join((text or "").split())


def get_json(url: str, cache_name: str | None = None, allow_missing: bool = False) -> dict:
    path = CACHE / cache_name if cache_name else None
    if path and path.exists() and path.stat().st_size > 0:
        return json.loads(path.read_text(encoding="utf-8"))
    delay = 1.0
    last_error: Exception | None = None
    for _attempt in range(4):
        request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            if path:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            return payload
        except urllib.error.HTTPError as error:
            if error.code == 422 and allow_missing:
                payload = {"data": []}
                if path:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(json.dumps(payload), encoding="utf-8")
                return payload
            last_error = error
            if error.code not in {429, 500, 502, 503, 504}:
                raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as error:
            last_error = error
        time.sleep(delay)
        delay *= 2
    raise SystemExit(f"failed {url}: {last_error}")


def route_sort_key(number: str) -> tuple:
    import re

    parts = re.findall(r"\d+|\D+", number.upper())
    key = []
    for part in parts:
        if part.isdigit():
            key.append((0, int(part)))
        else:
            key.append((1, part))
    return tuple(key)


def dumps(obj: object) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


def atomic_write(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(payload)
    temporary.replace(path)


def direction_bucket(label: str) -> int | None:
    if label.endswith("UT"):
        return 0
    if label.endswith("DT"):
        return 1
    return None


def destinations_for(station: str, sequences: list[list[str]]) -> list[str]:
    """Terminals a train can be signed to from this station.

    Each published sequence contributes its final station when this station
    sits before that end. A branch that starts mid-line (LOHAS Park) is also
    offered to upstream stations that can reach the branch, without running
    the branch service past its own terminus onto the main line.
    """
    edges: dict[str, set[str]] = {}
    for sequence in sequences:
        for origin, nxt in zip(sequence, sequence[1:]):
            edges.setdefault(origin, set()).add(nxt)
            edges.setdefault(nxt, set())

    def reachable(start: str) -> set[str]:
        seen = set()
        stack = [start]
        while stack:
            node = stack.pop()
            if node in seen:
                continue
            seen.add(node)
            stack.extend(edges.get(node, ()))
        return seen

    found: list[str] = []
    ahead = reachable(station)
    for sequence in sequences:
        if station in sequence:
            index = sequence.index(station)
            if index < len(sequence) - 1:
                found.append(sequence[-1])
            continue
        if sequence and sequence[0] in ahead and sequence[0] != station:
            found.append(sequence[-1])
    ordered = []
    for code in found:
        if code not in ordered and code != station:
            ordered.append(code)
    return ordered


def load_mtr_rows() -> list[dict[str, str]]:
    request = urllib.request.Request(MTR_LINES, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=60) as response:
        text = response.read().decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def geocode_station(code: str, chinese: str, english: str) -> tuple[float, float]:
    cache = CACHE / "mtr-geo" / f"{code}.json"
    if cache.exists():
        saved = json.loads(cache.read_text(encoding="utf-8"))
        return saved["lat"], saved["lon"]
    queries = [f"港鐵{chinese}站", f"MTR {english} Station", f"{chinese}站"]
    if "茘" in chinese:
        queries.insert(1, f"港鐵{chinese.replace('茘', '荔')}站")
    if "啓" in chinese:
        queries.insert(1, f"港鐵{chinese.replace('啓', '啟')}站")
    for query in queries:
        url = MAP_SEARCH + urllib.parse.quote(query)
        request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        results = None
        for _attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    results = json.load(response)
                break
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
                time.sleep(0.6)
        if not results:
            continue
        for item in results:
            name = item.get("nameZH") or ""
            english_name = (item.get("nameEN") or "").lower()
            if name == query or english_name == f"mtr {english.lower()} station":
                with GRID_LOCK:
                    lon, lat = GRID.transform(item["x"], item["y"])
                if not (22.1 <= lat <= 22.6 and 113.8 <= lon <= 114.5):
                    continue
                cache.parent.mkdir(parents=True, exist_ok=True)
                cache.write_text(
                    json.dumps({"lat": lat, "lon": lon, "query": query}, ensure_ascii=False),
                    encoding="utf-8",
                )
                return lat, lon
    raise SystemExit(f"no map.gov.hk hit for {code} {chinese} / {english}")


def build_mtr(stations: dict[str, dict], routes: dict, heads: list[dict], head_index: dict) -> list[dict]:
    rows = load_mtr_rows()
    names: dict[str, tuple[str, str]] = {}
    grouped: dict[tuple[str, str], list[tuple[float, str]]] = {}
    for row in rows:
        line = (row.get("Line Code") or "").strip()
        code = (row.get("Station Code") or "").strip()
        if not line or not code or line not in LINES:
            continue
        names[code] = (clean_tc(row["Chinese Name"]), " ".join((row.get("English Name") or "").split()))
    sequences: dict[str, dict[int, list[list[str]]]] = {}
    for row in rows:
        line = (row.get("Line Code") or "").strip()
        code = (row.get("Station Code") or "").strip()
        direction = (row.get("Direction") or "").strip()
        if not line or not code or line not in LINES:
            continue
        if direction_bucket(direction) is None:
            continue
        grouped.setdefault((line, direction), []).append((float(row["Sequence"]), code))
    for (line, direction), items in grouped.items():
        bucket = direction_bucket(direction)
        ordered = [code for _seq, code in sorted(items)]
        sequences.setdefault(line, {}).setdefault(bucket, []).append(ordered)

    print(f"mtr stations in CSV {len(names)}", flush=True)

    coords: dict[str, tuple[float, float]] = {}
    items = list(names.items())
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {
            pool.submit(geocode_station, code, chinese, english): code
            for code, (chinese, english) in items
        }
        done = 0
        for future in as_completed(futures):
            code = futures[future]
            coords[code] = future.result()
            done += 1
            if done % 20 == 0:
                print(f"  geocoded {done}/{len(items)}", flush=True)

    names["RAC"] = (RACECOURSE["t"], RACECOURSE["e"])
    coords["RAC"] = (RACECOURSE["lat"], RACECOURSE["lon"])

    for code, (chinese, english) in sorted(names.items()):
        stations[code] = {"t": chinese, "e": english}

    for line, meta in LINES.items():
        routes[f"m:{line}"] = {
            "n": meta["n"],
            "k": "mtr",
            "co": "MTR",
            "t": meta["t"],
            "e": meta["e"],
            "c": meta["c"],
        }

    def head_for(codes: list[str]) -> int:
        ordered = sorted(codes, key=lambda item: stations[item]["t"])
        tc = " / ".join(stations[code]["t"] for code in ordered)
        en = " / ".join(stations[code]["e"] for code in ordered if stations[code]["e"])
        key = (tc, en)
        if key not in head_index:
            head_index[key] = len(heads)
            heads.append({"t": tc, "e": en})
        return head_index[key]

    emitted = []
    membership: dict[str, list[list]] = {code: [] for code in names}
    for line, by_dir in sequences.items():
        for bucket, seqs in by_dir.items():
            seen_stations = []
            for sequence in seqs:
                for code in sequence:
                    if code not in seen_stations:
                        seen_stations.append(code)
            for code in seen_stations:
                dests = destinations_for(code, seqs)
                if not dests:
                    continue
                head = head_for(dests)
                row = [f"m:{line}", bucket, head]
                if row not in membership[code]:
                    membership[code].append(row)
    race_head = head_for([RACECOURSE["dest"]])
    membership["RAC"].append([f"m:{RACECOURSE['line']}", RACECOURSE["dir"], race_head])

    for code in sorted(membership):
        patterns = membership[code]
        if not patterns:
            continue
        lat, lon = coords[code]
        chinese, english = names[code]
        emitted.append(
            {
                "i": f"m:{code}",
                "c": code,
                "n": chinese,
                "e": english,
                "a": round(lat, 6),
                "o": round(lon, 6),
                "m": "mtr",
                "co": "MTR",
                "r": patterns,
            }
        )
    print(f"mtr stops {len(emitted)}", flush=True)
    return emitted


def boarding_stops(sequence: list[str]) -> list[str]:
    if len(sequence) >= 2:
        return sequence[:-1]
    return sequence


def add_bus_patterns(
    company: str,
    prefix: str,
    route_rows: list[dict],
    route_stops: dict[tuple[str, str, str], list[str]],
    stop_lookup: dict[str, dict],
    routes: dict,
    heads: list[dict],
    head_index: dict,
    stop_patterns: dict[str, list],
) -> None:
    meta: dict[str, dict] = {}
    grouped: dict[tuple[str, str, str, str], set[str]] = {}
    for row in route_rows:
        number = str(row["route"])
        bound = "I" if str(row.get("bound") or row.get("dir") or "O").upper().startswith("I") else "O"
        service = str(row.get("service_type") or "1")
        if bound == "O":
            dest_tc, dest_en = clean_tc(row.get("dest_tc") or ""), nice_en(row.get("dest_en") or "")
            orig_tc, orig_en = clean_tc(row.get("orig_tc") or ""), nice_en(row.get("orig_en") or "")
        else:
            dest_tc, dest_en = clean_tc(row.get("orig_tc") or ""), nice_en(row.get("orig_en") or "")
            orig_tc, orig_en = clean_tc(row.get("dest_tc") or ""), nice_en(row.get("dest_en") or "")
        if service == "1" and bound == "O":
            meta[number] = {
                "n": number,
                "k": "bus",
                "co": company,
                "t": clean_tc(row.get("orig_tc") or ""),
                "e": nice_en(row.get("orig_en") or ""),
                "d": clean_tc(row.get("dest_tc") or ""),
                "f": nice_en(row.get("dest_en") or ""),
            }
        sequence = route_stops.get((number, bound, service), [])
        key = (number, bound, dest_tc, dest_en)
        grouped.setdefault(key, set()).update(boarding_stops(sequence))
        if number not in meta:
            meta[number] = {
                "n": number,
                "k": "bus",
                "co": company,
                "t": orig_tc,
                "e": orig_en,
                "d": dest_tc,
                "f": dest_en,
            }

    for number, record in meta.items():
        routes[f"{prefix}:{number}"] = record

    for (number, bound, dest_tc, dest_en), stops in grouped.items():
        if not stops or (not dest_tc and not dest_en):
            continue
        key = (dest_tc, dest_en)
        if key not in head_index:
            head_index[key] = len(heads)
            heads.append({"t": dest_tc, "e": dest_en})
        head = head_index[key]
        bucket = 0 if bound == "O" else 1
        pattern = [f"{prefix}:{number}", bucket, head]
        for stop_id in stops:
            if stop_id not in stop_lookup:
                continue
            stop_patterns.setdefault(f"{prefix}:{stop_id}", []).append(pattern)


def load_kmb(routes, heads, head_index, stop_patterns) -> dict[str, dict]:
    print("downloading KMB routes, stops, route-stops", flush=True)
    route_payload = get_json(KMB_ROUTE, "kmb-route.json")
    stop_payload = get_json(KMB_STOP, "kmb-stop.json")
    join_payload = get_json(KMB_ROUTE_STOP, "kmb-route-stop.json")
    lookup = {}
    for row in stop_payload["data"]:
        try:
            lat = float(row["lat"])
            lon = float(row["long"])
        except (TypeError, ValueError, KeyError):
            continue
        if not (22.1 <= lat <= 22.6 and 113.8 <= lon <= 114.5):
            continue
        lookup[row["stop"]] = {
            "n": clean_tc(row.get("name_tc") or ""),
            "e": nice_en(row.get("name_en") or ""),
            "a": round(lat, 6),
            "o": round(lon, 6),
        }
    sequences: dict[tuple[str, str, str], list[tuple[int, str]]] = {}
    for row in join_payload["data"]:
        bound = "I" if str(row.get("bound") or "O").upper().startswith("I") else "O"
        key = (str(row["route"]), bound, str(row.get("service_type") or "1"))
        try:
            seq = int(row["seq"])
        except (TypeError, ValueError):
            continue
        sequences.setdefault(key, []).append((seq, row["stop"]))
    ordered = {key: [stop for _seq, stop in sorted(items)] for key, items in sequences.items()}
    # Route list has no separate inbound rows' dest when bound is I: orig/dest
    # are still the route's overall ends. add_bus_patterns flips them.
    shaped = []
    for row in route_payload["data"]:
        shaped.append(
            {
                "route": row["route"],
                "bound": row["bound"],
                "service_type": row["service_type"],
                "orig_tc": row.get("orig_tc"),
                "orig_en": row.get("orig_en"),
                "dest_tc": row.get("dest_tc"),
                "dest_en": row.get("dest_en"),
            }
        )
    add_bus_patterns("KMB", "k", shaped, ordered, lookup, routes, heads, head_index, stop_patterns)
    print(f"kmb stops {len(lookup)} route-stop groups {len(ordered)}", flush=True)
    return lookup


def load_citybus(routes, heads, head_index, stop_patterns) -> dict[str, dict]:
    print("downloading Citybus routes", flush=True)
    route_payload = get_json(CTB_ROUTE, "ctb-route.json")
    numbers = sorted({str(row["route"]) for row in route_payload["data"]}, key=route_sort_key)
    print(f"citybus routes {len(numbers)}", flush=True)

    def fetch_direction(number: str, direction: str) -> tuple[str, str, list[str]]:
        safe = urllib.parse.quote(number, safe="")
        url = CTB_ROUTE_STOP.format(route=safe, direction=direction)
        cache = f"ctb/route-stop/{safe}-{direction}.json"
        payload = get_json(url, cache, allow_missing=True)
        rows = payload.get("data") or []
        rows = sorted(rows, key=lambda item: int(item.get("seq") or 0))
        return number, "O" if direction == "outbound" else "I", [row["stop"] for row in rows]

    sequences: dict[tuple[str, str, str], list[str]] = {}
    stop_ids: set[str] = set()
    jobs = [(number, direction) for number in numbers for direction in ("outbound", "inbound")]
    failed = []
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(fetch_direction, number, direction): (number, direction) for number, direction in jobs}
        done = 0
        for future in as_completed(futures):
            number, direction = futures[future]
            try:
                route_number, bound, stops = future.result()
            except Exception as error:  # noqa: BLE001 - collect and retry policy is below
                failed.append((number, direction, str(error)))
                continue
            sequences[(route_number, bound, "1")] = stops
            stop_ids.update(stops)
            done += 1
            if done % 100 == 0:
                print(f"  citybus route-stops {done}/{len(jobs)}", flush=True)
    if len(failed) > 8:
        raise SystemExit(f"too many Citybus route-stop failures: {failed[:8]}")
    if failed:
        print(f"citybus route-stop skipped {len(failed)}", flush=True)

    def fetch_stop(stop_id: str) -> tuple[str, dict | None]:
        url = CTB_STOP.format(stop=urllib.parse.quote(stop_id, safe=""))
        payload = get_json(url, f"ctb/stop/{stop_id}.json")
        data = payload.get("data") or {}
        try:
            lat = float(data["lat"])
            lon = float(data.get("long") or data.get("lng") or data["lon"])
        except (TypeError, ValueError, KeyError):
            return stop_id, None
        if not (22.1 <= lat <= 22.6 and 113.8 <= lon <= 114.5):
            return stop_id, None
        return stop_id, {
            "n": clean_tc(data.get("name_tc") or ""),
            "e": nice_en(data.get("name_en") or ""),
            "a": round(lat, 6),
            "o": round(lon, 6),
        }

    lookup: dict[str, dict] = {}
    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = {pool.submit(fetch_stop, stop_id): stop_id for stop_id in sorted(stop_ids)}
        done = 0
        for future in as_completed(futures):
            stop_id, record = future.result()
            if record:
                lookup[stop_id] = record
            done += 1
            if done % 200 == 0:
                print(f"  citybus stops {done}/{len(stop_ids)}", flush=True)
    shaped = []
    for row in route_payload["data"]:
        shaped.append(
            {
                "route": row["route"],
                "bound": "O",
                "service_type": "1",
                "orig_tc": row.get("orig_tc"),
                "orig_en": row.get("orig_en"),
                "dest_tc": row.get("dest_tc"),
                "dest_en": row.get("dest_en"),
            }
        )
        shaped.append(
            {
                "route": row["route"],
                "bound": "I",
                "service_type": "1",
                "orig_tc": row.get("orig_tc"),
                "orig_en": row.get("orig_en"),
                "dest_tc": row.get("dest_tc"),
                "dest_en": row.get("dest_en"),
            }
        )
    add_bus_patterns("CTB", "c", shaped, sequences, lookup, routes, heads, head_index, stop_patterns)
    print(f"citybus stops kept {len(lookup)}", flush=True)
    return lookup


def emit_bus_stops(prefix: str, company: str, lookup: dict[str, dict], stop_patterns: dict[str, list]) -> list[dict]:
    emitted = []
    for stop_id, info in lookup.items():
        patterns = stop_patterns.get(f"{prefix}:{stop_id}") or []
        if not patterns:
            continue
        unique = []
        seen = set()
        for pattern in patterns:
            key = tuple(pattern)
            if key in seen:
                continue
            seen.add(key)
            unique.append(pattern)
        unique.sort(key=lambda item: (route_sort_key(item[0].split(":", 1)[1]), item[1], item[2]))
        emitted.append(
            {
                "i": f"{prefix}:{stop_id}",
                "c": stop_id,
                "n": info["n"],
                "e": info["e"],
                "a": info["a"],
                "o": info["o"],
                "m": "bus",
                "co": company,
                "r": unique,
            }
        )
    return emitted


def assert_demo(stops: list[dict], heads: list[dict]) -> None:
    def by_id(stop_id: str) -> dict:
        for stop in stops:
            if stop["i"] == stop_id:
                return stop
        raise SystemExit(f"missing {stop_id}")

    def head_text(stop: dict, route_id: str, direction: int) -> str:
        for route, bucket, head in stop["r"]:
            if route == route_id and bucket == direction:
                return heads[head]["t"]
        return ""

    central = by_id("m:CEN")
    assert "柴灣" in head_text(central, "m:ISL", 0)
    assert "堅尼地城" in head_text(central, "m:ISL", 1)
    assert "荃灣" in head_text(central, "m:TWL", 0)
    assert head_text(central, "m:TWL", 1) == ""

    admiralty = by_id("m:ADM")
    assert "海怡半島" in head_text(admiralty, "m:SIL", 0)
    assert head_text(admiralty, "m:SIL", 1) == ""
    assert "羅湖" in head_text(admiralty, "m:EAL", 0)
    assert "落馬洲" in head_text(admiralty, "m:EAL", 0)

    north_point = by_id("m:NOP")
    tkl = head_text(north_point, "m:TKL", 0)
    assert "寶琳" in tkl and "康城" in tkl

    lohas = by_id("m:LHP")
    assert "調景嶺" in head_text(lohas, "m:TKL", 1)
    assert head_text(lohas, "m:TKL", 0) == ""

    tko = by_id("m:TKO")
    tko_up = head_text(tko, "m:TKL", 0)
    tko_down = head_text(tko, "m:TKL", 1)
    assert "寶琳" in tko_up and "康城" in tko_up
    assert "北角" in tko_down and "調景嶺" in tko_down

    mongkok = by_id("m:MOK")
    assert head_text(mongkok, "m:TWL", 0) and head_text(mongkok, "m:TWL", 1)
    assert head_text(mongkok, "m:KTL", 0) and head_text(mongkok, "m:KTL", 1)

    disneyland = by_id("m:DIS")
    assert "欣澳" in head_text(disneyland, "m:DRL", 0)

    import math

    def nearest(mode: str, lat: float, lon: float) -> float:
        best = 1e12
        for stop in stops:
            if stop["m"] != mode:
                continue
            metres = math.hypot((stop["a"] - lat) * 111_320, (stop["o"] - lon) * 111_320 * math.cos(math.radians(lat)))
            best = min(best, metres)
        return best

    bus = nearest("bus", central["a"], central["o"])
    if bus > 350:
        raise SystemExit(f"no bus stop within 350 m of Central (nearest {bus:.0f} m)")
    print(f"nearest bus to Central station {bus:.0f} m", flush=True)


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    routes: dict[str, dict] = {}
    heads: list[dict] = []
    head_index: dict[tuple[str, str], int] = {}
    stop_patterns: dict[str, list] = {}
    stations: dict[str, dict] = {}

    kmb_lookup = load_kmb(routes, heads, head_index, stop_patterns)
    ctb_lookup = load_citybus(routes, heads, head_index, stop_patterns)
    mtr_stops = build_mtr(stations, routes, heads, head_index)
    bus_stops = emit_bus_stops("k", "KMB", kmb_lookup, stop_patterns)
    bus_stops.extend(emit_bus_stops("c", "CTB", ctb_lookup, stop_patterns))
    stops = bus_stops + mtr_stops
    stops.sort(key=lambda stop: (stop["m"], stop["i"]))
    assert_demo(stops, heads)

    from datetime import datetime, timezone

    built = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    central = next(stop for stop in stops if stop["i"] == "m:CEN")
    bundle = {
        "v": built,
        "built": built,
        "tz": "Asia/Hong_Kong",
        "attribution": ATTRIBUTION,
        "demo": {"lat": central["a"], "lon": central["o"], "label": "中環 Central"},
        "stations": stations,
        "heads": heads,
        "routes": dict(sorted(routes.items(), key=lambda item: (item[0].split(":")[0], route_sort_key(item[0].split(":", 1)[1])))),
        "stops": stops,
    }
    atomic_write(DATA / "stops.json", dumps(bundle))
    atomic_write(
        DATA / "version.json",
        dumps({"v": built, "built": built, "demo": bundle["demo"], "attribution": ATTRIBUTION}),
    )
    print(
        f"wrote stops.json {(DATA / 'stops.json').stat().st_size} bytes, "
        f"stops {len(stops)} routes {len(routes)} heads {len(heads)}",
        flush=True,
    )


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
