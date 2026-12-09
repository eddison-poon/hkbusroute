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
