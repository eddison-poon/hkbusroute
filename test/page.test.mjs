import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("the page is Traditional Chinese and only offers MTR and bus", () => {
  assert.match(html, /lang="zh-Hant"/);
  assert.match(html, /港鐵 MTR/);
  assert.match(html, /巴士 Bus/);
  assert.match(html, /中環示範/);
  assert.match(html, /使用我的位置/);
  assert.match(html, /data-mode="mtr"/);
  assert.match(html, /data-mode="bus"/);
  assert.equal(html.includes("streetcar"), false);
  assert.equal(html.includes("電車"), false);
  assert.equal(html.includes("小巴"), false);
  assert.equal(html.includes("渡輪"), false);
  assert.equal(html.includes("輕鐵"), false);
  assert.match(html, /DATA\.GOV\.HK 使用條款/);
  assert.match(html, /香港鐵路有限公司/);
  assert.match(html, /地政總署地圖/);
});

test("the quick filter sits directly under the mode bubbles", () => {
  const modes = html.indexOf('class="modes"');
  const filter = html.indexOf('id="quick-filter"');
  const alerts = html.indexOf('id="alerts"');
  assert.ok(modes !== -1 && filter > modes && alerts > filter);
  assert.match(html, /快速篩選/);
  const block = html.slice(html.indexOf('class="quick-filter"'), alerts);
  assert.match(block, /路線、車站、起點或目的地/);
  assert.equal(block.includes("<button"), false);
  assert.equal(block.includes('type="submit"'), false);
});
