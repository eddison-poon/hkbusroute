# 附近車站

香港版的附近交通看板，跟 [Toronto busroute](https://github.com/eddison-poon/busroute) 用同一種做法：GitHub Pages 靜態網站、預先做好的車站索引，加上地圖、附近車站、地址搜尋、圖釘、座標、定位（失敗就用中環示範）、自動更新，以及每個月台步行時間的 Google Maps 步行路線。

畫面是繁體中文。站名和路線目的地會一併顯示英文。時區是 `Asia/Hong_Kong`。

只包括兩種交通工具，氣泡預設都開着，而且最後一個不能關掉：

- **港鐵 MTR**：重鐵，包括機場快綫和迪士尼綫。不包括輕鐵。
- **巴士 Bus**：九巴、龍運和城巴。不包括電車、小巴和渡輪。

## 開啟網站

**網站：** https://eddison-poon.github.io/hkbusroute/

GitHub Pages 由 `main` 分支的根目錄提供這個網站。頁面在手機和電腦都可以用。打開時先停在中環示範，不會詢問定位。要看自己附近的車站，再按「使用我的位置」。

如果這個網址還沒有內容，在倉庫的 **Settings → Pages** 選擇 **Deploy from a branch**，分支 `main`，資料夾 **`/ (root)`**。倉庫有 `.nojekyll`，Pages 會原樣提供 `data/` 裏的檔案。

## 可以做甚麼

- 按「使用我的位置」，或者留在 **中環** 示範。高精度定位逾時或失敗時，會再試一次普通精度。瀏覽器拒絕定位就不會再試。
- 搜尋香港地址、在地圖放圖釘，或輸入緯度和經度。
- 用「港鐵 MTR」和「巴士 Bus」氣泡篩選。至少保留一個。
- 看每個車站的步行距離、路線、目的地，以及接下來幾班車（分鐘和時間）。步行時間會打開 Google Maps 步行路線。
- 大約每 25 秒，在分頁可見時再取一次到站時間。畫面上的分鐘會自己倒數。

## 資料從哪裏來

沒有 API 金鑰。瀏覽器可以直接讀取這些官方 JSON，因為它們都回傳 `Access-Control-Allow-Origin: *`。多倫多的 TTC 即時資料沒有這個標頭，所以那邊需要 Cloudflare Worker。香港這幾個來源不需要。

| 內容 | 來源 |
| --- | --- |
| 九巴及龍運車站、路線、站序 | [九巴及龍運預計到站時間](https://data.gov.hk/en-data/dataset/hk-td-tis_21-etakmb)，`https://data.etabus.gov.hk/v1/transport/kmb/` |
| 九巴及龍運到站時間 | 同一個 API 的 `stop-eta`。空備註是實時預計，`原定班次` 會標成「原定」 |
| 城巴車站、路線、站序、到站時間 | [城巴實時抵站時間](https://data.gov.hk/en-data/dataset/ctb-eta-transport-realtime-eta)，`https://rt.data.gov.hk/v2/transport/citybus/` |
| 港鐵路綫和車站 | [MTR lines and stations](https://data.gov.hk/en-data/dataset/mtr-data-routes-fares-barrier-free-facilities) |
| 港鐵下一班車 | [Real-time MTR train information](https://data.gov.hk/en-data/dataset/mtr-data2-nexttrain-data)，大約每 10 秒更新 |
| 港鐵站座標 | [地政總署地圖](https://www.map.gov.hk/) 地點搜尋，由香港 1980 方格網轉成 WGS84 |
| 馬場站 | 下一班車 API 有這個站，路綫 CSV 沒有。只在賽馬日有車，其他時間會顯示暫無到站時間 |

這些巴士 API 沒有公開逐分鐘時間表。索引只保存車站、路線和目的地。頁面在顯示車站時才向官方 ETA API 取接下來的班次。取不到時，路線仍然列出，並寫明「未能更新」或「暫無到站時間」，不會編造班次。

`scripts/build_data.py` 會寫出：

- `data/stops.json`：車站位置、雙語名稱，以及每個車站的路線和目的地
- `data/version.json`：索引版本

每日 GitHub Action（`.github/workflows/refresh-data.yml`）會在香港時間早上約 5:15 重建索引，跟在九巴每日 5:00 的更新之後。預設分支是 `main` 之後，排程才會執行。也可以自己跑：

```bash
pip install pyproj
python3 scripts/build_data.py
python3 -m http.server 8787
```

打開 http://127.0.0.1:8787 。不需要 `npm install`。

地址搜尋使用 [OpenStreetMap Nominatim](https://nominatim.openstreetmap.org/)。地圖用 Esri World Street Map（來源包括 TomTom 和 OpenStreetMap）。

龍運路線在九巴開放數據裏，API 的公司欄位是 `KMB`。頁面因此把這個數據集的巴士標成九巴，頁尾說明當中包括龍運。

## 版權聲明

包含運輸署、九巴、龍運、城巴、香港鐵路有限公司和地政總署的開放數據，按 [DATA.GOV.HK 使用條款](https://data.gov.hk/en/terms-and-conditions) 提供。同一段說明在頁尾。Leaflet 以 BSD-2-Clause 包括在 `vendor/leaflet/LICENSE`。

## 測試

```bash
node --test
```

測試檢查香港時區、實時和原定班次的分別、港鐵下一班車、模式氣泡不能全關、中環和旺角附近確實有巴士站和港鐵站，以及頁面只有港鐵和巴士。
