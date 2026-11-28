# SoilSection Mapper

[English](README.en.md) | [简体中文](README.md)

A desktop application for drawing soil profile sections: draw a section line and sampling points on top of an imagery basemap, DEM hillshade, and soil type map, then generate a soil type section figure (terrain profile, soil species color band, section point table, zonal boundary lines, and direction pointer).

Tech stack: Rust · Tauri 2 · MapLibre GL · GDAL 3.10 (dynamically loaded via FFI); the section figure is rendered as vector SVG.

## Screenshots

**Map workbench** — DEM hillshade + soil type map coloring; the yellow line is the section line with sampling points along it:

![Map workbench](screenshots/main-view.png)

**Soil type section figure** — terrain profile, soil species color band, and a table of soil code / soil species / parent material / landform type (3 landform bands spanning multiple soil cells, boundaries not aligned):

![Soil type section figure](screenshots/section-figure.png)

## Features

### Map Workbench
- Basemaps: online imagery basemap (WMTS raster tiles, can be hidden in the layer panel), DEM hillshade, vector soil type map coloring
- Modes: pan/browse, draw section line (double-click to finish), place points (snapped to the section line), identify (polygon attributes), measure (geodesic distance)
- Layer panel: top of list = top of map (QGIS convention); drag to reorder, toggle visibility, restyle (color, line width, point size), zoom to layer, remove
- Multiple drawn profiles and multiple imported line/point layers can coexist; equally spaced points along the line; draggable points; Ctrl+Z undo
- Large soil maps: layers with hundreds of thousands of polygons load and render normally (measured: a city-level map with 300k polygons / 114M vertices in 15 s). A spatial index and a level-of-detail display cache are built on load; the whole-map view first draws simplified coarse geometry (tolerance derived from the layer extent, under half a pixel at full extent), and zooming in fetches only the polygons in the viewport at a finer tolerance; data is transferred in binary. Small layers (few polygons and vertices) are still fetched whole at full precision, as before; section computation and point queries use the spatial index and give the same results as a per-polygon scan

### Section Generation and Cartography
- Data source: drawn profile or imported line/point files (shp / gdb / geojson / gpkg), chosen in a dialog at generation time
- Section computation: sampling interval, end extension, smoothing tolerance (meters, independent of the sampling interval: auto = 2× interval / fixed manual value, 0 = no smoothing), curve rounding (a monotone cubic curve fitted between samples, 0 = polyline), orientation (high-to-low / reversed / along the line), vertical exaggeration (auto or manual)
- Maximin cell-width algorithm: midpoint segmentation between adjacent points + bisection for minimum cell width, keeping labels readable in narrow cells
- Table rows: toggle, drag to reorder, per-row height; global font scale applied to all text; figure width 0–6000 px; slider and numeric input for every parameter
- Cross-cell band rows (on by default): adjacent equal cells in any table row merge into one wide band (soil codes and profile sequences merge when equal; landform bands span soil cells); band boundaries are independent of soil cell boundaries, draggable, double-click to merge/split, click a band to edit its text; landform/parent-material rows prefer values from the section-point table (falling back to elevation/soil-order inference); click empty canvas to deselect
- Elevation axis and distance axis can be toggled independently; the distance-axis tick unit is selectable (auto: coarser ticks for longer sections so labels never overlap; or 100 m – 200 km)
- Zonal boundary lines automatically take the soil order color when the name contains one
- Terrain coloring (soil-color default): a surface blanket follows the terrain — each soil segment's color fills a fixed depth below the surface (valleys included), fading into a globally consistent gray gradient; classic gray gradient available as an alternative with adjustable lower stops
- Section point table: all fields editable with live figure sync (manual edits survive recomputation), soil species and elevation extracted along the line, drag to reorder, add/delete synced; deleting end points trims the profile line automatically
- Map review: return to the map from the studio ("🗺 Return to map review" button), from the 📍 on any table row, or from the "📐 Section review" toggle in the map toolbar; the map zooms to the section with the active section line highlighted and section points numbered (dense points collapse to dots until zoomed in), browsable previous/next in figure order, resuming at the last reviewed point. Clicking a point opens an editable card showing the soil polygon actually at that location and the DEM elevation (adoptable in one click) — name, soil species/group, landform, chainage, etc. can be edited with live figure/table sync and a "synced" acknowledgement. The soil map / DEM can be toggled from the floating bar to read place names on the imagery. Changing the chainage moves the point along the line with the map following; points of a drawn profile can be dragged with a live snap preview and the card opens at the new position on release; "View in table" jumps back to the studio and highlights the row

### Section Decoration (toggleable, saved with the project)
- River symbols: enable "drag-select a valley on the figure" and drag along the terrain line to add a river; the symbol looks like a real water surface — the bottom edge follows the terrain curve of the selected valley, the top is a gently curved water-surface line joining both ends, closed at both ends, with wave lines and a flow arrow; big/small river weights, name and water-level labels toggled separately, the name avoids section-point labels and can be dragged, and the ends are adjusted with round handles
- Lithology pattern fill: 15 common rock patterns (limestone, dolomite, marl, sandstone, siltstone, shale, mudstone, interbedded sandstone/shale, granite, basalt, conglomerate, sand-gravel, loess, red clay, clay; per GB/T 958 regional geology legend) with soft rock-unit tints; matched automatically by keyword from the "parent rock / parent material" row bands, editable per band or set to no fill
- Layered rock units: fill range "below soil layer / whole subsurface"; top-unit thickness (% of the terrain height, not filling to the bottom by default), underlying units ①/② and unit-① thickness — deeper units can differ from the surface
- Pattern dip: default dip adjustable per band; meaning is either "figure angle" or "true dip" (converted to the figure angle using the vertical exaggeration); monocline / syncline / anticline presets apply in one click
- Bedding boundaries: inter-unit contacts (thin dashed lines, positioned from the section points, draggable on the figure, double-click to reset) and unit base lines (thin solid) toggled separately; boundary dip opposite to / same as the pattern or vertical, straight or slightly curved
- Legend (patterns, rock names, river symbol, inferred contacts) toggleable; three pattern sizes; handles and other UI elements are removed automatically when exporting PNG

### Data and Export
- Coding scheme: province-wide (built-in code table of 1,329 + color table of 1,505 entries) or county re-coding — species found in the loaded soil map are renumbered 1..N (keeping the provincial classification order); within a soil order the hue family is shared and shades are assigned by polygon area (large→light, rare→saturated, per the color-recommendation standard); user JSON import, template export, restore built-in
- Export PNG (1×–4× resolution), per-cell detail CSV, and drawn line/points as GeoJSON or UTF-8 Shapefile (re-importable); current code table export to CSV (Hex + RGB); project save/open
- Soil-map field mapping aligned with table columns (order/suborder/group/species/admin/parent material/landform); CRS auto-detection; EPSG:4326/4490 auto-converted to CGCS2000 3-degree zones; warning for files missing a CRS

## Basemap Notice

The online imagery basemap is served by a third-party web map service; its copyright and terms of use belong to that provider. This project is for soil survey and cartography research and learning only — do not use the basemap for commercial distribution. For production use, apply for the appropriate map service license and comply with its terms. The basemap can be hidden at any time in the layer panel (Layers → imagery basemap).

## Requirements

- Windows 10/11 (64-bit), WebView2 runtime
- Building from source requires the Rust toolchain and a GDAL runtime directory

## Repository Layout

```
soil-section-studio/
├── dist/                 Frontend (vanilla JS + MapLibre, Tauri frontendDist)
│   ├── app.js            Interaction logic + SVG section rendering engine
│   ├── index.html / style.css
│   └── vendor/           Local maplibre-gl dependency
├── src-tauri/
│   ├── src/
│   │   ├── commands.rs   Tauri command layer (load / compute / query / table import)
│   │   ├── pipeline.rs   Section computation pipeline
│   │   ├── gdal_ffi.rs   Dynamic GDAL FFI loading
│   │   ├── builtin.rs    Built-in code/color tables + user overrides
│   │   └── bin/fulltest.rs  Backend self-test (38 checks)
│   ├── resources/        soil_codes.json / soil_colors.json
│   └── tauri.conf.json
├── test-fixtures/        Fixed datasets for fulltest
└── CLAUDE.md             Build / test / packaging workflow (Chinese)
```

## Build and Test

```bash
# GDAL runtime: a directory containing gdal*.dll (with gdal_data/ and proj_data/
# alongside). The app auto-detects a gdal\ folder next to the exe; it can also
# be set manually in the UI.
cd src-tauri
cargo build --release               # The frontend is embedded at build time via
                                    # frontendDist — rebuild after any change to dist/
cargo run --release --bin fulltest  # 38 backend self-test checks
```

## Portable Edition

Download `SoilSection-Mapper-vX.Y.Z-portable.zip` from the releases page, unzip, and run `土壤断面制图工具.exe` (SoilSection Mapper). The archive includes the GDAL runtime and a detailed user guide (in Chinese).

## Version History

- 0.0.8 (2026-11-29) — new "section decoration" (toggleable): river symbols (following the valley terrain like a real water surface, name/level labels toggleable, drag-select and drag on the figure), lithology pattern fill (15 patterns matched from parent rock/material, per-band dip, monocline/syncline/anticline presets, layered rock units, inter-unit contacts and base lines, legend); large soil maps optimized: layers with hundreds of thousands of polygons load and render normally (previously the map never appeared with ~100k polygons) — spatial index, level-of-detail display with viewport-based fetching, binary transfer; fixed geometries of a replaced layer never being released (memory growing with every reload)
- 0.0.7 (2026-11-28) — new section parameters: distance-axis tick unit (auto: coarser ticks on long sections so labels never overlap; or 100 m–200 km), smoothing tolerance in meters (independent of the sampling interval; auto = 2× interval), and curve rounding (a fitted curve between samples, 0 = polyline); fixed "Generate section" never returning when the sampling interval exceeds 250 m; default output unchanged
- 0.0.6 (2026-11-25) — map "section review" (return to the map to inspect and edit section points: numbered markers, info card with the soil polygon at the location, soil-map/DEM toggles, live drag preview); fixes for flipped sections (points and soil bands mirrored against the terrain), "Generate section" clearing point fields/filter in import mode, chainage mismatch with projected distances (ellipsoidal along-line distances), DEM stretched over the soil-map extent, broken point dragging, Delete typed in an input deleting points, and the map jumping as the status text changed
- 0.0.5 (2026-11-24) — fix for map load failure after importing soil map/DEM (Invalid LngLat latitude value): root cause was PROJ failing to locate proj.db under non-ASCII paths on GBK code-page Windows (always reproduced in v0.0.4 when the app sits in a non-ASCII path); compound-CRS and WKT-only layers now handled; reload error when switching datasets fixed; coordinate-conversion failures now give a clear Chinese message
- 0.0.4 (2026-09-10) — dual fix for soil-color terrain rendering (band-snapshot data sync, low-elevation band clamp above X-axis), copyright in section-studio footer, sidebar numbering removed & restyled (status dot badges), parent-material mapping fixes
- 0.0.3 (2026-09-08) — Shapefile export (UTF-8), endpoints-anchored equal-distance points, mid-line placement for added points with precise chainage move, delete-point semantics (only ends shorten the profile) with live figure sync, code-table CSV export, per-part font size/family, home-footer copyright and border polish
- 0.0.2 (2026-09-08) — county re-coding with area-based shading, terrain surface blanket and profile-line color ramp, cross-cell bands (on by default), live table-figure sync, end-point deletion trims the line, GeoJSON/CSV export, per-part font size and family, elevation-axis toggle
- 0.0.1 (2026-08-22) — initial release
