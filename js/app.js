import { DEMO, REFRESH_MS } from "./config.js";
import { requestPosition } from "./geo.js";
import { fetchStopBoard } from "./realtime.js";
import {
  COMPANY,
  FILTER_POOL,
  directionOrigin,
  filterNearby,
  formatClock,
  formatDistance,
  formatRelative,
  includesQuery,
  matchArrivals,
  nearestStops,
  routeNumber,
  sourceLabel,
  toggleMode,
  walkMinutes,
  walkingUrl,
} from "./transit.js";

const state = {
  bundle: null,
  place: { ...DEMO, source: "demo" },
  followGeo: true,
  geo: "idle",
  accuracy: null,
  showCount: 8,
  live: null,
  liveError: "",
  renderToken: 0,
  liveToken: 0,
  modes: { mtr: true, bus: true },
  query: "",
  filterTimer: 0,
  abort: null,
};

function $(id) {
  return document.getElementById(id);
}

function el(tag, attrs = {}, kids = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "style") node.style.cssText = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (value != null) node.setAttribute(key, String(value));
  }
  for (const kid of [].concat(kids)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function pinIcon() {
  return L.divIcon({
    className: "pin-icon",
    html: "<span></span>",
    iconSize: [24, 24],
    iconAnchor: [12, 22],
  });
}

function initMap() {
  if (!globalThis.L) {
    $("map").textContent = "地圖未能載入。你可以搜尋地址，或輸入座標。";
    return;
  }
  state.map = L.map("map", { zoomControl: true });
  L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    {
      maxZoom: 19,
      attribution: "&copy; Esri, TomTom, OpenStreetMap",
    },
  ).addTo(state.map);
  state.pin = L.marker([DEMO.lat, DEMO.lon], { icon: pinIcon(), draggable: true, autoPan: true }).addTo(state.map);
  state.stopLayer = L.layerGroup().addTo(state.map);
  state.map.setView([DEMO.lat, DEMO.lon], 16);
  state.pin.on("dragend", () => {
    const ll = state.pin.getLatLng();
    state.followGeo = false;
    setPlace({ lat: ll.lat, lon: ll.lng, source: "pin" }, { moveMap: false });
  });
  state.map.on("click", (event) => {
    state.followGeo = false;
    state.pin.setLatLng(event.latlng);
    setPlace({ lat: event.latlng.lat, lon: event.latlng.lng, source: "pin" }, { moveMap: false });
  });
}

function setPlace(place, { moveMap = true } = {}) {
  state.place = place;
  state.showCount = 8;
  state.live = null;
  if (moveMap && state.map && state.pin) {
    const ll = [place.lat, place.lon];
    state.pin.setLatLng(ll);
    state.map.setView(ll, Math.max(state.map.getZoom() || 16, 15));
  }
  renderBanner();
  renderPlace();
  void renderBoard();
}

let geoToken = 0;

function applyGeo(result) {
  if (!result.ok) {
    state.geo = result.status;
    renderBanner();
    return;
  }
  const position = result.position;
  state.geo = "granted";
  state.accuracy = position.coords.accuracy;
  if (state.followGeo) {
    setPlace({
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      source: "geo",
      accuracy: position.coords.accuracy,
    });
  } else {
    renderBanner();
  }
}

function requestGeo() {
  if (!window.isSecureContext) {
    state.geo = "insecure";
    renderBanner();
    return;
  }
  if (!navigator.geolocation) {
    state.geo = "unsupported";
    renderBanner();
    return;
  }
  const token = ++geoToken;
  state.geo = "requesting";
  renderBanner();
  requestPosition((success, error, options) => {
    navigator.geolocation.getCurrentPosition(success, error, options);
  }).then((result) => {
    if (token !== geoToken) return;
    applyGeo(result);
  });
}

function geoSentence() {
  const source = state.place.source;
  if (source === "geo") {
    const accuracy = state.place.accuracy ?? state.accuracy;
    const extra = accuracy && accuracy < 5000 ? `準確度大約 ${Math.round(accuracy)} 米。` : "";
    return `正在使用你的位置。${extra}`;
  }
  if (source === "pin") return "正在使用地圖上的圖釘。";
  if (source === "search") return `正在使用${state.place.label}。`;
  if (source === "coords") return "正在使用你輸入的座標。";
  if (state.geo === "requesting") return "正在詢問定位，先顯示中環示範。";
  if (state.geo === "denied") {
    return "這個瀏覽器封鎖了定位。先顯示中環示範。你可以搜尋、在地圖釘選，或輸入座標。";
  }
  if (state.geo === "timeout") return "定位逾時。先顯示中環示範。";
  if (state.geo === "unavailable" || state.geo === "unsupported" || state.geo === "insecure") {
    return "未能取得定位。先顯示中環示範。你可以搜尋、在地圖釘選，或輸入座標。";
  }
  return "先顯示中環示範，身在香港以外都可以查看附近的港鐵站和巴士站。";
}

function feedSentence() {
  if (!state.bundle) return "正在載入車站…";
  if (state.live && !state.liveError) {
    const when = state.live.fetchedAt;
    const clock = new Intl.DateTimeFormat("zh-HK", {
      timeZone: "Asia/Hong_Kong",
      hour: "numeric",
      minute: "2-digit",
    }).format(when);
    const partial = state.live.error ? "部分路線未能更新。" : "";
    return `到站時間 · ${clock} 更新。大約每 25 秒自動更新。巴士列明實時或原定，港鐵為下一班車。${partial}`;
  }
  if (state.liveError) return "暫時連不到到站時間，先顯示附近車站和路線。";
  return "正在向九巴、龍運、城巴和港鐵取得到站時間。";
}

function renderBanner() {
  const banner = $("banner");
  banner.className = "banner";
  if (state.place.source === "geo") banner.classList.add("here");
  else if (state.geo === "denied" && state.place.source === "demo") banner.classList.add("denied");
  banner.replaceChildren(
    el("p", {}, geoSentence()),
    el("span", { class: "feed" }, feedSentence()),
  );
}

function renderPlace() {
  const place = state.place;
  if (place.source === "demo") $("place").textContent = "中環示範 · Central";
  else if (place.source === "search") $("place").textContent = place.label;
  else if (place.source === "geo") $("place").textContent = "你的位置";
  else if (place.source === "pin") $("place").textContent = "地圖圖釘";
  else $("place").textContent = `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}`;
}

async function loadBundle() {
  const versionUrl = new URL("data/version.json", document.baseURI);
  const versionResponse = await fetch(versionUrl, { cache: "no-store" });
  if (!versionResponse.ok) throw new Error("version");
  const version = await versionResponse.json();
  const stopsUrl = new URL(`data/stops.json?v=${encodeURIComponent(version.v)}`, document.baseURI);
  const stopsResponse = await fetch(stopsUrl);
  if (!stopsResponse.ok) throw new Error("stops");
  const bundle = await stopsResponse.json();
  bundle.version = version.v;
  return bundle;
}

function modeEnabled(mode) {
  return state.modes[mode] !== false;
}

function stopsForModes() {
  return state.bundle.stops.filter((stop) => modeEnabled(stop.m));
}

function rankedStops(limit = 16) {
  const query = String(state.query || "").trim();
  const pool = query ? Math.max(limit, FILTER_POOL) : limit;
  const nearest = nearestStops(stopsForModes(), state.place.lat, state.place.lon, pool);
  return filterNearby(nearest, state.query, state.bundle.routes, state.bundle.heads);
}

function boardFor(stop) {
  if (!state.live) return null;
  return state.live.byStop[stop.i] || null;
}

function rowsFor(stop, now) {
  const board = boardFor(stop);
  let status = "loading";
  let arrivals = [];
  if (board) {
    status = board.error && !(board.arrivals || []).length ? "error" : "ready";
    arrivals = board.arrivals || [];
  }
  return matchArrivals(stop.r, arrivals, state.bundle.heads, now, status);
}

function fillArrival(node, now) {
  const when = Number(node.dataset.when);
  const minutes = Math.round((when - now) / 60000);
  const big = node.querySelector(".big");
  const unit = node.querySelector(".unit");
  const clock = node.querySelector(".clock");
  node.classList.toggle("later", minutes >= 180);
  if (minutes <= 0) {
    big.textContent = "即將到達";
    unit.textContent = "";
    clock.textContent = formatClock(when, now);
  } else if (minutes < 180) {
    big.textContent = String(minutes);
    unit.textContent = "分鐘";
    clock.textContent = formatClock(when, now);
  } else {
    big.textContent = formatClock(when, now);
    unit.textContent = "";
    clock.textContent = formatRelative(when, now);
  }
}

function paintTimes() {
  const now = Date.now();
  document.querySelectorAll(".arrival").forEach((node) => fillArrival(node, now));
}

function relevantAlerts(stops) {
  const alerts = [];
  const seen = new Set();
  for (const { s } of stops) {
    const board = boardFor(s);
    for (const alert of board?.alerts || []) {
      if (seen.has(alert.text)) continue;
      seen.add(alert.text);
      alerts.push(alert);
    }
  }
  return alerts.slice(0, 4);
}

function renderAlerts(stops) {
  const root = $("alerts");
  root.replaceChildren();
  for (const alert of relevantAlerts(stops)) {
    const body = alert.url
      ? el("a", { href: alert.url, target: "_blank", rel: "noopener noreferrer" }, alert.text)
      : alert.text;
    root.append(
      el("article", { class: "alert" }, [
        el("span", { class: "alert-effect" }, "通知"),
        el("p", {}, body),
      ]),
    );
  }
}

function routeMeta(routeId) {
  return state.bundle.routes[routeId] || {
    n: routeNumber(routeId),
    k: routePrefixKind(routeId),
    co: "",
    c: "",
  };
}

function routePrefixKind(routeId) {
  return String(routeId).startsWith("m:") ? "mtr" : "bus";
}

function operatorLabel(row, route) {
  if (row.operator && COMPANY[row.operator]) return COMPANY[row.operator];
  return COMPANY[route.co] || "";
}

function rowVisible(stop, row) {
  const query = String(state.query || "").trim();
  if (!query || includesQuery(query, stop.n, stop.e)) return true;
  const route = state.bundle.routes[row.routeId] || {};
  const number = route.n || routeNumber(row.routeId);
  const origin = directionOrigin(route, row.destTc, row.destEn);
  return includesQuery(query, number, row.destTc, row.destEn, origin[0], origin[1]);
}

function renderStops(shown, more) {
  const root = $("stops");
  const now = Date.now();
  root.replaceChildren();
  if (!shown.length) {
    const query = String(state.query || "").trim();
    const message = query
      ? "沒有符合快速篩選的車站或路線。"
      : "沒有符合所選交通工具的車站。";
    root.append(el("p", { class: "empty" }, message));
    return;
  }
  if (shown[0].d > 1200) {
    root.append(el("p", { class: "note" }, `最近的車站距離 ${formatDistance(shown[0].d)}。`));
  }
  for (const { s: stop, d } of shown) {
    const rows = rowsFor(stop, now).filter((row) => rowVisible(stop, row));
    const card = el("article", { class: "stop", id: `stop-${stop.i}` });
    card.append(el("h2", {}, stop.n));
    if (stop.e) card.append(el("p", { class: "en-name" }, stop.e));
    const meta = el("p", { class: "meta" });
    const who = `${COMPANY[stop.co] || ""}${stop.m === "mtr" ? ` ${stop.c}` : ""}`;
    meta.append(`${who} · ${formatDistance(d)} · `);
    meta.append(el("a", {
      class: "walk",
      href: walkingUrl(state.place.lat, state.place.lon, stop),
      target: "_blank",
      rel: "noopener noreferrer",
    }, `${walkMinutes(d)} 分鐘步行`));
    card.append(meta);
    if (!rows.length) card.append(el("p", { class: "empty" }, "暫無到站時間。"));
    for (const row of rows) {
      const metaRoute = routeMeta(row.routeId);
      const label = sourceLabel(row.times);
      const sourceClass = label === "實時" ? "src live" : "src";
      const subtitle = [
        row.destEn,
        operatorLabel(row, metaRoute),
        row.platform ? `${row.platform} 號月台` : "",
        row.remark,
      ].filter(Boolean).join(" · ");
      const times = el("div", { class: "times" });
      if (row.loading) {
        times.append(el("p", { class: "wait" }, "載入中"));
      } else if (row.error) {
        times.append(el("p", { class: "wait" }, "未能更新"));
      } else if (!row.times.length) {
        times.append(el("p", { class: "wait" }, "暫無到站時間"));
      } else {
        for (const arrival of row.times) {
          const node = el("div", {
            class: arrival.kind === "live" ? "arrival live" : "arrival",
            dataset: { when: String(arrival.when) },
          }, [
            el("div", { class: "big" }),
            el("div", { class: "unit" }),
            el("div", { class: "clock" }),
          ]);
          fillArrival(node, now);
          times.append(node);
        }
      }
      const badgeStyle = metaRoute.c ? `background:${metaRoute.c}` : "";
      card.append(
        el("div", { class: "route" }, [
          el("div", { class: `badge ${metaRoute.k || "bus"}`, style: badgeStyle }, [
            metaRoute.n || routeNumber(row.routeId),
            el("span", { class: "sr-only" }, metaRoute.k === "mtr" ? " 港鐵" : " 巴士"),
          ]),
          el("div", {}, [
            el("div", { class: "dest" }, [
              row.destTc ? `往 ${row.destTc}` : "往",
              label ? el("span", { class: sourceClass }, label) : null,
            ]),
            subtitle ? el("div", { class: "sub" }, subtitle) : null,
          ]),
          times,
        ]),
      );
    }
    root.append(card);
  }
  if (more) {
    const button = el("button", { class: "btn more", type: "button" }, "顯示更多車站");
    button.addEventListener("click", () => {
      state.showCount = 16;
      void renderBoard();
    });
    root.append(button);
  }
}

function renderMarkers(shown) {
  if (!state.stopLayer) return;
  state.stopLayer.clearLayers();
  for (const { s: stop } of shown) {
    const mtr = stop.m === "mtr";
    const marker = L.circleMarker([stop.a, stop.o], {
      radius: mtr ? 7 : 6,
      color: mtr ? "#8e0e2d" : "#111827",
      weight: 2,
      fillColor: mtr ? "#8e0e2d" : "#ffffff",
      fillOpacity: 1,
    });
    marker.bindTooltip(stop.e ? `${stop.n} ${stop.e}` : stop.n, { direction: "top" });
    marker.on("click", (event) => {
      L.DomEvent.stopPropagation(event);
      document.getElementById(`stop-${stop.i}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    marker.addTo(state.stopLayer);
  }
}

function paintBoard() {
  const ranked = rankedStops(16);
  const shown = ranked.slice(0, state.showCount);
  state.hasMore = ranked.length > shown.length;
  state.shown = shown;
  renderAlerts(shown);
  renderStops(shown, state.hasMore);
  renderMarkers(shown);
  return shown;
}

function stopNeedsLive(stop) {
  if (state.live?.byStop?.[stop.i]) return false;
  if (state.fetching?.has(stop.i)) return false;
  return true;
}

function scheduleLiveFill() {
  clearTimeout(state.filterTimer);
  state.filterTimer = setTimeout(() => {
    const shown = state.shown || [];
    if (!shown.length) return;
    if (shown.some(({ s }) => stopNeedsLive(s))) void refreshLive(shown);
  }, 250);
}

async function renderBoard() {
  if (!state.bundle) return;
  clearTimeout(state.filterTimer);
  const shown = paintBoard();
  void refreshLive(shown);
}

async function mapPool(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift();
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function refreshLive(shown) {
  if (!state.bundle) return;
  if (document.hidden) return;
  const stops = shown || state.shown || rankedStops(state.showCount);
  if (!stops.length) return;
  const token = ++state.liveToken;
  state.fetching = new Set(stops.map(({ s }) => s.i));
  state.abort?.abort();
  const abort = new AbortController();
  state.abort = abort;
  const next = {};
  let anyError = false;
  try {
    await mapPool(stops, 3, async ({ s: stop }) => {
      if (token !== state.liveToken) return;
      try {
        next[stop.i] = await fetchStopBoard(stop, state.bundle.stations, abort.signal);
      } catch (error) {
        if (error?.name === "AbortError") return;
        anyError = true;
        next[stop.i] = { arrivals: [], alerts: [], error: true };
      }
    });
  } catch (error) {
    if (error?.name === "AbortError") return;
    anyError = true;
  }
  if (token !== state.liveToken) return;
  state.fetching = null;
  state.live = {
    byStop: { ...(state.live?.byStop || {}), ...next },
    fetchedAt: Date.now(),
    error: anyError,
  };
  state.liveError = anyError && Object.values(next).every((item) => item.error) ? "offline" : "";
  renderBanner();
  const visible = paintBoard();
  if (visible.some(({ s }) => !state.live.byStop[s.i])) void refreshLive(visible);
}

function shortPlace(result) {
  const parts = result.display_name.split(",").map((part) => part.trim());
  const named = (result.name || "").trim();
  if (named && !/^\d+$/.test(named)) return named;
  if (/^\d+$/.test(parts[0]) && parts[1]) return `${parts[0]} ${parts[1]}`;
  return named || parts[0];
}

async function searchAddress(query) {
  const list = $("search-results");
  list.hidden = false;
  list.replaceChildren(el("li", {}, "搜尋中…"));
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "6");
  // Nominatim tags Hong Kong as country code cn, so a hk filter hides every hit.
  // The viewbox keeps the search inside the territory.
  url.searchParams.set("viewbox", "113.82,22.58,114.51,22.13");
  url.searchParams.set("bounded", "1");
  url.searchParams.set("accept-language", "zh-HK");
  const response = await fetch(url, { headers: { "Accept-Language": "zh-HK" } });
  if (!response.ok) throw new Error("search");
  const results = await response.json();
  list.replaceChildren();
  if (!results.length) {
    list.append(el("li", {}, "找不到香港的地址。"));
    return;
  }
  for (const result of results) {
    const button = el("button", { type: "button" }, result.display_name);
    button.addEventListener("click", () => {
      state.followGeo = false;
      list.hidden = true;
      setPlace({
        lat: Number(result.lat),
        lon: Number(result.lon),
        source: "search",
        label: shortPlace(result),
      });
    });
    list.append(el("li", {}, button));
  }
}

function paintModes() {
  document.querySelectorAll(".chip").forEach((button) => {
    const mode = button.getAttribute("data-mode");
    button.setAttribute("aria-pressed", state.modes[mode] ? "true" : "false");
  });
}

function wire() {
  $("use-location").addEventListener("click", () => {
    state.followGeo = true;
    requestGeo();
  });
  $("use-demo").addEventListener("click", () => {
    state.followGeo = false;
    state.geo = state.geo === "requesting" ? "requesting" : "demo";
    setPlace({ ...DEMO, source: "demo" });
  });
  $("refresh").addEventListener("click", () => {
    paintTimes();
    const shown = state.shown || (state.bundle ? rankedStops(state.showCount) : null);
    void refreshLive(shown || undefined);
  });
  $("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const query = $("search").value.trim();
    if (query.length < 2) return;
    searchAddress(query).catch(() => {
      const list = $("search-results");
      list.hidden = false;
      list.replaceChildren(el("li", {}, "地址搜尋失敗。請輸入座標。"));
    });
  });
  document.querySelectorAll(".chip").forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.getAttribute("data-mode");
      state.modes = toggleMode(state.modes, mode);
      paintModes();
      state.showCount = 8;
      void renderBoard();
    });
  });
  const applyQuickFilter = () => {
    state.query = $("quick-filter").value;
    if (!state.bundle) return;
    const shown = paintBoard();
    if (shown.some(({ s }) => stopNeedsLive(s))) scheduleLiveFill();
  };
  $("quick-filter").addEventListener("input", applyQuickFilter);
  $("quick-filter").addEventListener("search", applyQuickFilter);
  $("coord-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const lat = Number($("lat").value);
    const lon = Number($("lng").value);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      $("place").textContent = "請輸入緯度和經度。";
      return;
    }
    state.followGeo = false;
    setPlace({ lat, lon, source: "coords" });
  });
}

async function boot() {
  initMap();
  wire();
  renderBanner();
  renderPlace();
  try {
    state.bundle = await loadBundle();
    if (state.bundle.demo && state.place.source === "demo") {
      state.place = {
        lat: state.bundle.demo.lat,
        lon: state.bundle.demo.lon,
        source: "demo",
        label: state.bundle.demo.label || DEMO.label,
      };
      if (state.map && state.pin) {
        const ll = [state.place.lat, state.place.lon];
        state.pin.setLatLng(ll);
        state.map.setView(ll, 16);
      }
    }
    renderBanner();
    renderPlace();
    await renderBoard();
    setInterval(() => {
      if (!document.hidden) paintTimes();
    }, 15000);
    setInterval(() => {
      if (!document.hidden && state.bundle) void refreshLive(state.shown || rankedStops(state.showCount));
    }, REFRESH_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || !state.bundle) return;
      paintTimes();
      void refreshLive(state.shown || rankedStops(state.showCount));
    });
  } catch {
    $("stops").replaceChildren(
      el("p", { class: "empty" }, "未能載入車站資料。請檢查連線，然後再更新。"),
    );
  }
}

boot();
