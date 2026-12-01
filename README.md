# GridWallVTT — Zero-Upload 3-Minute Battlemap Prep Studio

[![Live Demo](https://img.shields.io/badge/Live_App-GitHub_Pages-blue?style=flat-square)](https://santoro-capital-ug.github.io/gridwallvtt/)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg?style=flat-square)](./LICENSE)
[![Zero-Upload CSP](https://img.shields.io/badge/Privacy-Zero--Upload_CSP-purple?style=flat-square)](#zero-upload-privacy-pledge)
[![Test Suite](https://img.shields.io/badge/Tests-10%2F10_Passing-brightgreen?style=flat-square)](#automated-verification)

> **Zero-Upload 3-Minute Battlemap Prep Studio for Foundry VTT, Roll20, and Owlbear Rodeo.**  
> Deterministic 2-point sub-pixel grid resampler, hybrid auto-walling with Douglas-Peucker simplification, live 60fps raycast Fog-of-War, and instant `.dd2vtt` / Foundry v12-v13 Scene JSON export.

🌐 **Try it Live**: [https://santoro-capital-ug.github.io/gridwallvtt/](https://santoro-capital-ug.github.io/gridwallvtt/)  
📖 **Technical Guide**: [How to Fix Battlemap Grid Drift in Foundry VTT & Export .dd2vtt](https://santoro-capital-ug.github.io/gridwallvtt/fix-battlemap-grid-drift-foundry-dd2vtt.html)

---

## The Problem GridWallVTT Solves

When Game Masters import flat battlemaps (PNG, JPG, PDF) into Virtual Tabletops, two major issues waste hours of preparation:

1. **Fractional Grid Drift (e.g. 71.3px vs 70px)**: An artist's map or adventure PDF scan often has non-integer square dimensions. By square 15 or 20, tokens drift 20+ pixels off center.
2. **Tedious Manual Walling**: Tracing every stone corridor and dungeon wall by hand takes 20–40 minutes per encounter map.

**GridWallVTT fixes both in under 3 minutes:**

- 🎯 **Sub-Pixel 2-Point Resampler**: Eliminates fractional drift with 0.00px residual error by setting 2 reference points across multiple grid cells, resampling to exact 70px / 100px / 140px cells, and trimming uneven margins.
- 📉 **WebP Compression**: Shrinks bloated 15–30 MB PNG battlemaps by up to ~80% in modern WebP format for fast player load times.
- 🏰 **1-Click Auto-Wall (B&W Dungeons)**: Edge contour detection with Douglas-Peucker simplification reduces vertices by >85% to keep Foundry VTT smooth and lag-free.
- 🎨 **Smart Color-Flood Room Tracer (Patreon Maps)**: Click room floors on full-color maps to auto-trace perimeter walls around rugs and furniture.
- 🚪 **1-Click Wall ↔ Door ↔ Window Toggle**: Rapidly change wall types and toggle open/closed door states.
- 🕯️ **Live 60fps 2D Raycast Fog-of-War**: Move a torch token across the map to inspect line-of-sight and catch light leaks before game night.
- 📦 **Universal VTT (.dd2vtt) & Foundry v12/v13 Export**: Compatible with Foundry VTT (Universal Battlemap Importer), Roll20, and Owlbear Rodeo.

---

## Zero-Upload Privacy Pledge

GridWallVTT is engineered with an uncompromising browser privacy architecture:

- **Strict Content Security Policy (CSP)**:  
  `default-src 'self' 'unsafe-inline' blob: data:; connect-src 'none';`
- **Zero Server Uploads**: The browser is cryptographically prevented from establishing outbound network connections (`connect-src 'none'`). Battlemap files, images, and adventure PDFs never leave your machine.
- **Zero External CDNs**: All code, icons, themes, and dependencies are 100% self-contained. Works entirely offline.

---

## Free vs. Pro Tier

| Feature | Free Tier | Pro Unlock ($15 One-Time) |
|---|:---:|:---:|
| Sub-Pixel 2-Point Grid Resampler | ✅ Full | ✅ Full |
| WebP Compression Preview | ✅ Full | ✅ Full |
| 1-Click Auto-Wall (B&W Dungeons) | ✅ Full | ✅ Full |
| Smart Room Flood-Fill Tracer | ✅ Full | ✅ Full |
| Live 60fps Raycast Fog-of-War | ✅ Full | ✅ Full |
| `.dd2vtt` Universal VTT Export | Up to 20×20 grid / 40 walls | **Unlimited 8K** |
| Native Foundry v12 / v13 Scene JSON | — | ✅ Full |
| Multi-Map Batch Queue | 1 map | **Unlimited** |
| Adventure PDF Embedded-JPEG Extractor | — | ✅ Full (Zero-Upload) |
| Offline License Validation | Free | **Ed25519 WebCrypto** |

Purchase a lifetime Pro license on [Gumroad](https://santorocapital.gumroad.com/l/gridwallvtt-pro) for a one-time payment of $15.

---

## Running Locally

Because GridWallVTT has zero external dependencies and zero backend requirements, you can run it with any static web server:

```bash
# Clone repository
git clone https://github.com/Santoro-Capital-UG/gridwallvtt.git
cd gridwallvtt

# Serve the site directory locally
python3 -m http.server 8080 --directory site
# Then open http://localhost:8080 in your browser
```

---

## Automated Verification

The repository includes a pure Node.js verification suite covering geometry resampling math, Douglas-Peucker reduction, auto-wall contour extraction, raycast occlusion, `.dd2vtt`/Foundry JSON schemas, and CSP compliance:

```bash
node tests/verify.mjs
```

---

## License

This project is open-source under the [MIT License](./LICENSE).  
Copyright (c) 2026 GridWallVTT Contributors.
