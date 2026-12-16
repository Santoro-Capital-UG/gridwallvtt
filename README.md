# GridWallVTT

[Try the sample](https://santoro-capital-ug.github.io/gridwallvtt/?demo=1) · [Open the app](https://santoro-capital-ug.github.io/gridwallvtt/) · [MIT license](LICENSE)

[![GridWallVTT sample](site/assets/og-card.png)](https://santoro-capital-ug.github.io/gridwallvtt/?demo=1)

Align a grid, trace walls and preview sight lines in your browser. The demo comes with a high-contrast dungeon and a second map for calibrating a drifting grid.

## Try the dungeon

1. Move the torch, then change a door between open and closed. Inspect the resulting shadows.
2. Export a Universal VTT file and check it in your chosen importer. The sample has 14 by 10 cells at 70 pixels per cell.
3. Try the tavern. Place the two calibration points several grid squares apart, set the count and check the far edge before exporting.

The free app includes calibration, wall tracing, a light preview and DD2VTT export for maps up to 20 by 20 cells and 40 wall or portal segments. Pro removes these export limits and adds Foundry scene JSON, a batch queue and extraction of embedded JPEGs from compatible PDFs. Available memory and importer support still matter. The ZIP includes both sample PNGs.

Use maps you have permission to edit. The app handles files in the browser. Always check scale, door positions and walls after import.

## Get the offline app

| Plan on Gumroad | Terms | Already purchased |
| --- | --- | --- |
| [Pro](https://santorocapital.gumroad.com/l/gridwallvtt-pro) | $15 once, non-expiring key | [Activate Pro](https://colony-gumroad-hub.andreas-santoro.workers.dev/activate?product=gridwallvtt-pro) |

Download the ZIP and open **START-HERE.html** after extracting it. Activation requires an internet connection. Choose your plan above and enter the order number and email on your Gumroad receipt. Keep the resulting `GWPRO` key private. Open **GridWallVTT.html** in a browser and paste the key into the license dialog. If your device cannot open local HTML files, use the same key on the website.

## Guides

- [Convert Any Dungeon Map to Universal VTT (.dd2vtt) With Auto-Walls](https://santoro-capital-ug.github.io/gridwallvtt/convert-dungeon-map-to-dd2vtt-universal-vtt.html)
- [How to Fix Battlemap Grid Drift in Foundry VTT & Export .dd2vtt](https://santoro-capital-ug.github.io/gridwallvtt/fix-battlemap-grid-drift-foundry-dd2vtt.html)
- [Extract Battlemaps from Adventure PDFs for Foundry VTT in your browser](https://santoro-capital-ug.github.io/gridwallvtt/pdf-to-foundry-vtt-battlemap-extractor.html)
- [Fix Misaligned Roll20 & Owlbear Rodeo Battlemap Grids](https://santoro-capital-ug.github.io/gridwallvtt/roll20-battlemap-grid-alignment-fixer.html)

## Take the map to your tabletop

- **Image only** saves a lossless PNG by default. Choose WebP where supported to compare size and detail. **Image ZIP** contains the selected map without scene data.
- **Universal VTT** embeds the selected image. If an importer does not support WebP, switch to PNG and export again.
- **Foundry ZIP** in Pro pairs scene JSON with the matching image. Extract the ZIP, upload the image to your world, import the JSON into a new scene, and select the uploaded file as its background. Verify grid alignment and walls before play. **JSON only** is available if you already have the image.

See [Foundry media guidance](https://foundryvtt.com/article/media/) and [Roll20 image guidance](https://help.roll20.net/hc/en-us/articles/360039734913-Tabletop-Overview). Browsers without [WebP canvas export](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toDataURL) use PNG.

## Run locally

From the repository root, serve the public folder on loopback and open [the local app](http://127.0.0.1:8080/).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory site
```

Run `node tests/verify.mjs` from the repository root with a current Node.js and Python 3 available. The test suite uses disposable license fixtures. Never submit a real receipt or license key with a bug report.

The interface lives in `site/index.html`, `site/styles.css` and `site/app.js`. The underlying operations are in `site/core.js`. Example files are in `site/samples/`.
