import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  HIGH_ACCURACY_OPTIONS,
  LOW_ACCURACY_OPTIONS,
  requestPosition,
  shouldRetryLowAccuracy,
} from "../js/geo.js";

const appSource = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

function bootSource() {
  const start = appSource.indexOf("async function boot()");
  const end = appSource.indexOf("\nboot();");
  assert.ok(start > 0 && end > start);
  return appSource.slice(start, end);
}

test("the page does not ask for location until the button is clicked", () => {
  assert.equal(bootSource().includes("requestGeo"), false);
  assert.equal(bootSource().includes("geolocation"), false);
  assert.match(
    appSource,
    /\$\("use-location"\)\.addEventListener\("click", \(\) => \{[\s\S]*?requestGeo\(\);/,
  );
});

test("a high-accuracy timeout is retried once at low accuracy", async () => {
  const calls = [];
  const result = await requestPosition((success, error, options) => {
    calls.push({ ...options });
    if (calls.length === 1) error({ code: 3 });
    else {
      success({
        coords: { latitude: 22.3193, longitude: 114.1694, accuracy: 80 },
      });
    }
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], HIGH_ACCURACY_OPTIONS);
  assert.equal(calls[0].enableHighAccuracy, true);
  assert.equal(calls[0].timeout, 12000);
  assert.deepEqual(calls[1], LOW_ACCURACY_OPTIONS);
  assert.equal(calls[1].enableHighAccuracy, false);
  assert.equal(result.ok, true);
  assert.equal(result.position.coords.latitude, 22.3193);
  assert.equal(result.attempt, 1);
});

test("an unavailable high-accuracy fix is retried once", async () => {
  const calls = [];
  const result = await requestPosition((success, error, options) => {
    calls.push(options.enableHighAccuracy);
    if (calls.length === 1) error({ code: 2 });
    else error({ code: 2 });
  });
  assert.deepEqual(calls, [true, false]);
  assert.equal(result.ok, false);
  assert.equal(result.status, "unavailable");
  assert.equal(result.attempt, 1);
});

test("a permission denial is not retried", async () => {
  let calls = 0;
  const result = await requestPosition((success, error) => {
    calls += 1;
    error({ code: 1 });
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.status, "denied");
  assert.equal(shouldRetryLowAccuracy(1, 0), false);
  assert.equal(shouldRetryLowAccuracy(3, 1), false);
});
