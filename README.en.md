# SoilSection Mapper

[English](README.en.md) | [简体中文](README.md)

A desktop application for drawing soil profile sections: draw a section line and sampling points on top of an imagery basemap, DEM hillshade, and soil type map, then generate a soil type section figure (terrain profile, soil species color band, section point table, zonal boundary lines, and direction pointer).

Tech stack: Rust · Tauri 2 · MapLibre GL · GDAL 3.10 (dynamically loaded via FFI); the section figure is rendered as vector SVG.

## Screenshots

**Map workbench** — online imagery + DEM hillshade + soil type map coloring (a county-level map, 20k polygons); the yellow line is the section line with sampling points along it:

![Map workbench](screenshots/main-view.jpg)

**Soil type section figure (Report Plate · default)** — boxed publication table header, uniform normal-offset 3% surface soil mantle (vibrant across crests, steep cliffs, and valleys), 15% parent-rock weathering layer over airy undifferentiated underlying strata (`?`), elevation pill badges, baseline elevation tick, alternating graphic scale bar, high-contrast zonal boundary labels, and compact aligned legend:

![Soil type section figure](screenshots/section-figure.png)

**Multi-level Taxonomy Switch (Soil Group / Suborder / Soil Order)** — switch the table and surface soil mantle between **Soil Species (1–855)**, **Soil Group (1–124)**, **Suborder (1–33)**, and **Soil Order (1–14)** sequential numeric codes and level-matched colors from either the Elements or Layout tab, automatically syncing the second classification name row, adjacent band merges, bottom table header, and sorted code table:

![Soil-group level section figure](screenshots/section-level-ts.png)

**Academic Journal theme (one-click preset)** — tailored for *Geoderma* / *Catena* publication standards: clean three-line table, `Times New Roman + SimSun` typography, symmetrical dual elevation axes, graphic scale bar + `VE ×N`, crisp white legend, real fault-offset rock strata, and zero-overlap global label placement:

![Academic Journal theme](screenshots/section-journal.png)

**Section decoration** — lithology pattern fill (matched from parent material), fault-offset strata, horizontal-surface rivers hugging valley slopes, peaks, vegetation avoiding water and faults, and a unified legend:

![Section decoration](screenshots/section-decoration.png)

**Large soil map** — A city-level soil type map (69k polygons / 34M vertices): the whole map appears within seconds, and zooming in automatically swaps in detailed geometry for the viewport:

![Large soil map](screenshots/big-data-map.jpg)

## Features

### Map Workbench (Step 1 · Data & Section Line)
- Three-step top navigation: Data & Section Line → Section Figure → Map Review; each workspace keeps a single primary CTA, with project actions grouped under "File ▾"
- Basemaps: online imagery basemap (WMTS raster tiles, can be hidden in the layer panel), DEM hillshade, vector soil type map coloring
- Modes: pan/browse, draw section line (double-click to finish), place points (snapped to the section line, with an equidistant-point popover), identify (polygon attributes), measure (geodesic distance); context actions ("Finish" / "Equidistant points") appear only in their active modes
- Layer panel: top of list = top of map (QGIS convention); drag to reorder, eye toggle for visibility, restyle (color, line width, point size), locate layer, remove
- Multiple drawn sections and multiple imported line/point layers can coexist; equally spaced points along the line; draggable points; Ctrl+Z undo
- Large soil maps: layers with hundreds of thousands of polygons load and render normally (measured: 69k polygons / 34M vertices in about 5 s; 300k polygons / 114M vertices in about 20 s). A spatial index and a level-of-detail display cache are built on load; the whole-map view first draws simplified coarse geometry (tolerance derived from the layer extent, under half a pixel at full extent), and zooming in fetches only the polygons in the viewport at a finer tolerance; data is transferred in binary. Small layers (few polygons and vertices) are still fetched whole at full precision, as before; section computation and point queries use the spatial index and give the same results as a per-polygon scan
- Soil maps whose attribute fields are not named TL / YL / TS / TZ (e.g. the "soil order / suborder / group / species" fields of city-level layers) are matched automatically on the first load

### Section Generation and Cartography (Step 2 · Section Figure)
- Data source: drawn section or imported line/point files (shp / gdb / geojson / gpkg), chosen in a dialog via the top-right "Generate section" CTA
- Left vertical 4-tab inspector (Parameters / Elements / Decoration / Layout), focusing on one group per screen, each with a "Reset to defaults" footer button
- Section computation: sampling interval, end extension, smoothing tolerance (meters, independent of the sampling interval: auto = 2× interval / fixed manual value, 0 = no smoothing), curve rounding (a monotone cubic curve fitted between samples, 0 = polyline), orientation (high-to-low / reversed / along the line), vertical exaggeration (auto or manual)
- Maximin cell-width algorithm: midpoint segmentation between adjacent points + bisection for minimum cell width, keeping labels readable in narrow cells
- Figure elements: toggle pills for names / elevation / zonal lines / compass / distance axis / elevation axis; table rows with visibility switches (hiding a row dims and disables its height and merge switches), drag to reorder, per-row height; independent font scale and font family scopes; figure width 0–6000 px; dual slider and numeric inputs
- Cross-cell band rows (on by default): adjacent equal cells in any table row merge into one wide band (soil codes and profile sequences merge when equal; landform bands span soil cells); band boundaries are independent of soil cell boundaries, draggable, double-click to merge/split, click a band to edit its text; landform/parent-material rows prefer values from the section-point table (falling back to elevation/soil-order inference); click empty canvas to deselect
- Elevation axis and distance axis can be toggled independently; the distance-axis tick unit is selectable (auto: coarser ticks for longer sections so labels never overlap; or 100 m – 200 km)
- Zonal boundary lines (grouped under the Elements tab) automatically take the soil order color when the name contains one
- Terrain coloring (soil-color default): a surface blanket follows the terrain — each soil segment's color fills a fixed depth below the surface (valleys included), fading into a globally consistent gray gradient; classic gray gradient available as an alternative with adjustable lower stops; the surface band thickness is automatic (follows the terrain height) or manual, and manual 0 = no band
- Zoomable figure preview: compact zoomer in the studio header (zoom out / zoom in / fit), or Ctrl+wheel (trackpad pinch) to zoom around the pointer; scroll, or drag with Space / the middle mouse button held to pan — for fine adjustments on the figure
- Section point table: all fields editable with live figure sync (manual edits survive recomputation), soil species and elevation extracted along the line, drag to reorder, "Add point" & "Equidistant points" toolbar actions, 5-second undo toast on point deletion; deleting end points trims the section line automatically
- Map review (Step 3): enter from the top step bar, the studio "Map review" button, or any table row's locate icon; the sidebar collapses for a full-width map and the toolbar narrows to "Browse / Identify". The map zooms to the section with the active section line highlighted and points numbered (dense points collapse to dots until zoomed in), browsable previous/next in figure order, resuming at the last reviewed point. Clicking a point opens a right-docked floating card (never obscuring the section line or surrounding imagery) showing the soil polygon actually at that location and DEM elevation (adoptable in one click), with live figure/table sync and a "synced" acknowledgement. Toggle soil map / DEM / imagery from the floating bar to inspect place names; drag points of a drawn section with live snap preview; jump straight to the point ("Locate") or back to the highlighted table row ("View in table")

### Section Decoration (toggleable, saved with the project)
- River symbols: enable "drag-select a valley on the figure" and drag along the terrain line to add a river; the symbol looks like a real water surface — the bottom edge follows the terrain curve of the selected valley, the top is a gently curved water-surface line joining both ends, closed at both ends, with wave lines and a flow arrow; big/small river weights, name and water-level labels toggled separately, the name avoids section-point labels and can be dragged (movement under 7 px in a direction is snapped away, so a slight jitter still keeps it level / vertical); dragging the water body slides the whole river along the section, and the ends are adjusted with round handles (enlarged hit area)
- Lithology pattern fill: patterns matched automatically from the "parent rock / parent material" row bands, with soft rock-unit tints; editable per band or set to no fill, with the drop-down grouped into four categories
- Layered rock units: fill range "below soil layer / whole subsurface"; top-unit thickness (% of the terrain height, not filling to the bottom by default), underlying units ①/② (default "Blank", with an "Undifferentiated / Unknown strata" symbol plus all 62 lithology patterns) and unit-① thickness — deeper units can differ from the surface
- Pattern dip: default dip adjustable per band; meaning is either "figure angle" or "true dip" (converted to the figure angle using the vertical exaggeration); the monocline / syncline / anticline presets spread the dip across the bands by position and follow later changes of the default dip, while per-band manual values still win
- Bedding boundaries: inter-unit contacts (thin dashed lines, positioned from the section points, draggable on the figure, double-click to reset) and unit base lines (thin solid) toggled separately; boundary dip opposite to / same as the pattern or vertical, straight or slightly curved
- Legend (patterns, rock names, river symbol, inferred contacts) toggleable; three pattern sizes; handles and other UI elements are removed automatically when exporting PNG

**Geological symbol library** — 62 patterns drawn after GB/T 958 "Geological legends for regional geological maps", in four categories:

![Geological symbol library](screenshots/lith-patterns.png)

- Sedimentary rocks, 22: limestone, dolomite, dolomitic limestone, argillaceous limestone, marl, siliceous rock, sandstone, quartz sandstone, arkose, calcareous sandstone, argillaceous sandstone, siltstone, shale, carbonaceous shale, mudstone, conglomerate, breccia, phosphorite, bauxite, plus limestone/dolomite, mudstone/shale and sandstone/shale interbeds
- Igneous rocks, 11: granite, granodiorite, diorite, syenite, gabbro, peridotite, basalt, andesite, rhyolite, tuff, volcanic breccia
- Metamorphic rocks, 7: slate, phyllite, schist, gneiss, quartzite, marble, migmatite
- Unconsolidated deposits and soils, 22: alluvial, proluvial, eluvial, colluvial (slope) deposits, alluvial/colluvial, eluvial/colluvial, colluvial (landslide), lacustrine, swamp deposits, aeolian sand, gravel, sand-gravel, sand, silt, muck, peat, organic clay, calcareous clay, reticulate red clay, clay, loess, red clay
- Automatic matching: rock names first ("limestone/dolomite weathering residue" → limestone/dolomite interbed, "argillaceous siltstone" → siltstone, "feldspathic quartz sandstone" → quartz sandstone, longest match first; suffixes such as "eluvial-colluvial" do not change the rock), then the deposit type when no rock is named ("river alluvium" → alluvial, "alluvial/colluvial" → combined pattern, "lacustrine-swamp deposits" → swamp deposits); units whose name contains "purple" automatically get a purple tint

### Data and Export
- Coding scheme & table taxonomy level: built-in sequential numeric codes across all four taxonomy levels (855 soil species `1–855`, 124 soil groups `1–124`, 33 suborders `1–33`, and 14 soil orders `1–14`) paired with 1,026 level-aware standard colors; supports unified coding and county re-coding (species are renumbered `1..N` with area-graded shades, while soil groups/suborders/orders keep unified sequential numbers and receive county area-graded shades); synced **Table Taxonomy Level** selectors in both Elements and Layout automatically update the color-band header, sequential code, level color, terrain surface mantle, second-row classification name visibility and band merges, bottom point-table column header, on-figure inline code-to-color editing, numerically sorted code table, CSV export, and Ctrl+Z undo; supports user JSON import, template export, and restore built-in
- Export (unified topbar "Export ▾"): PNG (1×–4× resolution), SVG vector figure, per-segment CSV, current code table CSV (Hex + RGB), and drawn line/points as GeoJSON or UTF-8 Shapefile (re-importable); project open/save/save-as grouped under topbar "File ▾" and "Save"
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
│   │   └── bin/fulltest.rs  Backend self-test (47 checks)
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
cargo run --release --bin fulltest  # 47 backend self-test checks
```

## Portable Edition

Download `SoilSection-Mapper-vX.Y.Z-portable.zip` from the releases page, unzip, and run `土壤断面制图工具.exe` (SoilSection Mapper). The archive includes the GDAL runtime and a detailed user guide (in Chinese).

## Version History

- 0.0.16 (2026-12-07) — comprehensive code review & stability hardening (fixing legacy point import/identification scrambling and multi-level edge cases): fixed re-importing legacy exported Shapefiles (prefixed point IDs such as `"点1"`, unmatched `"name"` field) and mixed LineString+Point GeoJSON files (filtering non-point/non-line geometries to eliminate ghost `no=0` points, supporting MultiPoint, deduplicating colliding IDs, and writing clean numeric IDs with safe overwrite on SHP export); fixed opening legacy `.json` projects (re-submitting drawn line/points to backend, re-activating `genLineId`/`genPtsId`, resetting `S.__srcKey`, preserving user/saved soil field mappings instead of overwriting via unconditional `autoMatchFields()`, and clearing stale legacy codes); added filter parameters to `srcKey` and prevented un-moved imported points from mirroring when changing section orientation; fixed off-by-one ID shift on drawn-point deletion and fixed manual rows losing codes or reverting to species colors on taxonomy-level switches; removed cross-level fallback in `code_of_level` to prevent sequential code collisions; fixed `confirmPreflight` and batch-export cancel `TypeError`, band split/merge losing colors, merged bands resetting on recompute, 3°-zone mismatch between drawn line and points, WKT-only CRS skips in compute/query, and dynamic taxonomy-level headers in segment CSV export (backend self-test expanded to 47 passing checks)
- 0.0.15 (2026-12-07) — table taxonomy level and sequential numeric coding across all four soil levels: upgraded Soil Group (`1–124`, matching the standard soil-group numbering schedule), Suborder (`1–33`), and Soil Order (`1–14`) to sequential numeric codes paired with all 1,026 level-specific standard colors; added bidirectionally synced **Table Taxonomy Level** selectors at the top of **Elements → Table Rows** and inside **Layout**; switching levels automatically updates the band label, moves and enables the matching classification name row directly below the color strip (hiding the other classification rows while still allowing manual multi-row overrides), rebuilds band merges and terrain surface colors, updates the bottom point-table header and code-table tab title, sorts the code table and CSV export in ascending numeric order, syncs on-figure inline code edits to the active level's color, and integrates with Reset and Ctrl+Z undo; refined county re-coding so Soil Group / Suborder / Soil Order retain their unified sequential numbers while adopting county area-graded shades, and fixed fallback mapping when a county map contains non-standard local species names
- 0.0.14 (2026-12-01) — publication-grade rendering engine, global label avoidance, and print-ready export (tailored for academic journal figures and formal survey report plates): replaced bounding-box soil gradients with a uniform normal-hybrid offset surface soil mantle (eliminating valley fade-out and steep-slope pinching); redesigned the "Undifferentiated / Unknown" strata pattern into an airy `38×28` paper texture with 3-tier visual depth across surface soil, parent rock, and underlying strata; linked normal/reverse faults directly to subsurface rock-base displacement steps while preserving true surface DEM; added subtle vector horizon micro-textures to the soil profile sequence row (`O/A/B/E/G/C/R`); built a unified global label-placement engine (`PLACER`) shared by compass, translucent white elevation pill badges, point names, peaks (with automatic leader lines), rivers, reservoirs, and fault tags, while vegetation automatically skips water spans, faults, peaks, and points; added 3 one-click publication theme presets (**Report Plate** boxed table / **Academic Journal** three-line table + dual elevation axes + `Times New Roman + SimSun` / **Geological Structure** thicker parent rock + vertical guides) with Ctrl+Z undo and non-destructive rock preservation; retained the baseline elevation tick, added optional right elevation axis, alternating graphic scale bar, WCAG-AA readable zonal boundary colors with original-hue swatches, and dynamic right margin; hardened print export with IEEE CRC32 `pHYs` physical DPI chunks in PNG (150/300/600 DPI) and Illustrator/CorelDRAW/Word-compatible semantically layered SVG (`<g id="layer-...">`, zero empty decoration layers when decorations are off, double-layer halo text replacing `paint-order`), plus full-element preflight overlap checking
- 0.0.13 (2026-12-01) — aesthetic defaults, multi-level color bands, and interactive polish: added one-click **Color-Band Level** switching across Soil Species / Soil Group / Suborder / Soil Order (enriched built-in table with GB/T 17296-2009 codes for all 14 orders, 33 suborders, and 124 groups, synced with the 1,026-entry level-aware color table, county area-graded ramps, band merging, and CSV export); curated out-of-the-box publication defaults (lithology enabled at 15% surface thickness with "Undifferentiated / Unknown" underlying strata, delicate 3% surface soil blanket, 25% curve rounding, endpoint orientation tags, scale ratio notation, and tightened table-to-legend spacing); fixed "Curve rounding" having no visible effect on densely sampled sections; unified river and reservoir/lake rendering onto a horizontal water-basin fill with zero artificial vertical end walls; added manual on-figure drag-selection and draggable end handles for vegetation; changed default point labels to "地点1, 地点2…"; added immediate first-vertex marker, rubber-band preview line, live point-snapping dot with chainage readout on the map, live hover chainage/elevation readout on the section figure, resizable/collapsible studio bottom table, and collapsible decoration accordions
- 0.0.12 (2026-12-01) — major interactive cartography and productivity upgrade: direct on-figure point dragging (enlarged 14 px hit radius, live DEM terrain glide with drop-line and chainage/elevation bubble, automatic soil/elevation/map sync on release, Shift-drag to keep original attributes, Ctrl+Z undo) plus "Add point on figure" / Alt+click insertion; optional soil-segment vertical guides, terrain range highlight on cell selection, and direct start/end km numeric inputs in the cell bar; expanded section decorations with Peaks (plus prominence-based auto-detection), Reservoirs/Lakes (flat water surface + optional left/right dam), Faults (normal/reverse half-arrows + draggable dip), Vegetation/Land-use line art (6 symbols + auto-generation from soil order and elevation), and Valley auto-detection — all integrated into the legend; publication elements (centered main title, endpoint orientation tags, horizontal/vertical scale & VE notation, real along-line soil reference strip, and 300 DPI physical print-size hints); GIS-driven smart point placement along real soil transitions, style template save/apply, multi-section batch export (PNG 3× / SVG / CSV), non-blocking pre-export figure preflight check, and unsaved-changes guard with automatic draft recovery
- 0.0.11 (2026-12-01) — comprehensive UI and interaction redesign: three-step workflow navigation in the topbar (Data & Section Line → Section Figure → Map Review) with a single primary CTA per workspace; unified linear SVG icon library, 4-tier button system, and consistent menus/dialogs/undo toasts; unified Chinese terminology; studio sidebar reorganized into four focused tabs (Parameters / Elements / Decoration / Layout), each with one-click reset and linked row-disable states; unified "Export ▾" menu with new SVG vector export; section-point table upgraded with equidistant-point placement, readable column widths, and live placeholders for auto-derived landform and parent material; map review promoted to Step 3 with full-width map, streamlined "Browse / Identify" toolbar, and a right-docked floating info card that never blocks the section line; added an "Undifferentiated / Unknown strata" symbol for underlying rock units (default remains blank); upgraded automatic parent-material and landform inference across all 14 soil orders (855 species) based on geology, genetic soil taxonomy, and elevation × relief geomorphology, and refreshed the built-in classification code table (855 entries) and standard color table (1,026 entries); README screenshots refreshed
- 0.0.10 (2026-11-29) — zoomable figure preview (header buttons, Ctrl+wheel; scroll or drag to pan when zoomed) for fine adjustments on the figure; easier river adjustment: drag the water body to slide the whole river, enlarged hit area for the end handles, and slight jitter no longer tilts a dragged label; surface band thickness now has explicit "auto / manual" modes and manual 0 = no band (previously 0 meant auto, which still filled at least 42 px); region names removed from the README
- 0.0.9 (2026-11-29) — geological symbol library expanded from 15 to 62 patterns (sedimentary 22 / igneous 11 / metamorphic 7 / unconsolidated deposits and soils 22, after GB/T 958) with automatic matching of rock names, composition modifiers and deposit types, interbed patterns for paired rock names, and automatic purple tint for "purple" units; fold presets no longer freeze the per-band dips; fixed soil maps whose attribute fields are not named TL/YL/TS/TZ (e.g. city-level layers with "soil order / species" fields) loading without their attributes mapped on the first load (grey map, no soil species found); fixes from the code review: guard for null-geometry features in point queries, tolerance conversion for geographic coordinate systems, duplicate fetches during continuous zooming, an extra viewport fetch after a failed map refresh, and a rendering error when a manually assigned pattern no longer exists; README screenshots updated to the current interface
- 0.0.8 (2026-11-29) — new "section decoration" (toggleable): river symbols (following the valley terrain like a real water surface, name/level labels toggleable, drag-select and drag on the figure), lithology pattern fill (15 patterns matched from parent rock/material, per-band dip, monocline/syncline/anticline presets, layered rock units, inter-unit contacts and base lines, legend); large soil maps optimized: layers with hundreds of thousands of polygons load and render normally (previously the map never appeared with ~100k polygons) — spatial index, level-of-detail display with viewport-based fetching, binary transfer; fixed geometries of a replaced layer never being released (memory growing with every reload)
- 0.0.7 (2026-11-28) — new section parameters: distance-axis tick unit (auto: coarser ticks on long sections so labels never overlap; or 100 m–200 km), smoothing tolerance in meters (independent of the sampling interval; auto = 2× interval), and curve rounding (a fitted curve between samples, 0 = polyline); fixed "Generate section" never returning when the sampling interval exceeds 250 m; default output unchanged
- 0.0.6 (2026-11-25) — map "section review" (return to the map to inspect and edit section points: numbered markers, info card with the soil polygon at the location, soil-map/DEM toggles, live drag preview); fixes for flipped sections (points and soil bands mirrored against the terrain), "Generate section" clearing point fields/filter in import mode, chainage mismatch with projected distances (ellipsoidal along-line distances), DEM stretched over the soil-map extent, broken point dragging, Delete typed in an input deleting points, and the map jumping as the status text changed
- 0.0.5 (2026-11-24) — fix for map load failure after importing soil map/DEM (Invalid LngLat latitude value): root cause was PROJ failing to locate proj.db under non-ASCII paths on GBK code-page Windows (always reproduced in v0.0.4 when the app sits in a non-ASCII path); compound-CRS and WKT-only layers now handled; reload error when switching datasets fixed; coordinate-conversion failures now give a clear Chinese message
- 0.0.4 (2026-09-10) — dual fix for soil-color terrain rendering (band-snapshot data sync, low-elevation band clamp above X-axis), copyright in section-studio footer, sidebar numbering removed & restyled (status dot badges), parent-material mapping fixes
- 0.0.3 (2026-09-08) — Shapefile export (UTF-8), endpoints-anchored equal-distance points, mid-line placement for added points with precise chainage move, delete-point semantics (only ends shorten the profile) with live figure sync, code-table CSV export, per-part font size/family, home-footer copyright and border polish
- 0.0.2 (2026-09-08) — county re-coding with area-based shading, terrain surface blanket and profile-line color ramp, cross-cell bands (on by default), live table-figure sync, end-point deletion trims the line, GeoJSON/CSV export, per-part font size and family, elevation-axis toggle
- 0.0.1 (2026-08-22) — initial release
