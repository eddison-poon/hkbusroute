import { CTB_ETA, KMB_ETA, MTR_ETA } from "./config.js";
import { mtrAlert, parseBusEtas, parseMtrSchedule } from "./transit.js";

async function fetchJson(url, signal) {
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

let mtrQueue = Promise.resolve();

function enqueueMtr(task) {
  const run = mtrQueue.then(task, task);
  mtrQueue = run.then(() => {}, () => {});
  return run;
}

async function fetchMtr(stop, stations, signal) {
  const lines = [...new Set((stop.r || []).map((row) => String(row[0]).slice(2)))];
  const arrivals = [];
  const alerts = [];
  let failed = 0;
  for (const line of lines) {
    try {
      const payload = await enqueueMtr(() => {
        const url = new URL(MTR_ETA);
        url.searchParams.set("line", line);
        url.searchParams.set("sta", stop.c);
        url.searchParams.set("lang", "TC");
        return fetchJson(url, signal);
      });
      const parsed = parseMtrSchedule(payload, line, stop.c, stations);
      arrivals.push(...parsed.arrivals);
      const alert = mtrAlert(payload);
      if (alert) alerts.push(alert);
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      failed += 1;
    }
  }
  if (lines.length && failed === lines.length) throw new Error("mtr");
  return { arrivals, alerts, error: failed > 0 };
}

async function fetchCitybus(stop, signal) {
  const numbers = [...new Set((stop.r || []).map((row) => String(row[0]).slice(2)))];
  const lists = await Promise.all(numbers.map(async (number) => {
    try {
      const url = `${CTB_ETA}/eta/CTB/${encodeURIComponent(stop.c)}/${encodeURIComponent(number)}`;
      const payload = await fetchJson(url, signal);
      return payload.data || [];
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      return null;
    }
  }));
  if (numbers.length && lists.every((item) => item == null)) throw new Error("citybus");
  return {
    arrivals: parseBusEtas(lists.filter(Boolean).flat()),
    alerts: [],
    error: lists.some((item) => item == null),
  };
}

async function fetchKmb(stop, signal) {
  const payload = await fetchJson(`${KMB_ETA}/stop-eta/${encodeURIComponent(stop.c)}`, signal);
  return { arrivals: parseBusEtas(payload.data || []), alerts: [], error: false };
}

export async function fetchStopBoard(stop, stations, signal) {
  if (stop.m === "mtr") return fetchMtr(stop, stations, signal);
  if (stop.co === "CTB") return fetchCitybus(stop, signal);
  return fetchKmb(stop, signal);
}
