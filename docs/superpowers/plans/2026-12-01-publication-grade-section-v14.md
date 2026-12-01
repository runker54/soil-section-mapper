# 出版级断面图设计与渲染引擎（v0.0.14）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `SoilSection Mapper` 的断面图渲染与导出引擎升级至学术期刊插图与正式调查报告附图的最高出版标准，完成全量自动化验证并走完打包、插图/文档更新与 GitHub Release `v0.0.14` 交付闭环。

**Architecture:** 全部视觉渲染、避让排版与印刷级导出加固集中在前端纯 JS/CSS 层（`dist/app.js`、`dist/style.css`），保持稳定的 Rust/GDAL 后端零侵入。通过 `THEME_PALETTES` 统一墨色与纹理灰度体系，通过 `offsetTerrainDown` + `faultShiftAt` 重建物理级表土/岩层几何，通过共享 `PLACER` 统一多要素避让，通过语义 `<g id="layer-...">`、双层兼容光晕文字与 PNG `pHYs` DPI 块打通出版交付。

**Tech Stack:** Tauri 2 (Rust 1.94.1) + Vanilla JS SVG Renderer (`dist/app.js`) + CSS (`dist/style.css`) + Python CDP 隐藏窗口自动化验机。

**Spec:** `docs/superpowers/specs/2026-12-01-publication-grade-section-design.md`

## Global Constraints

- 前端修改后必须 `cargo build --release`（零警告）嵌入 exe，不可跳过重编。
- 后端 `cargo run --release --bin fulltest` 必须全量通过（43/43）。
- 隐藏窗口 CDP 自动化验机：测试窗口必须隐藏（可见窗口数为 0），同时只运行一个实例。
- 旧项目（缺新增字段）打开必须优雅兜底；装饰全关时不得产生装饰图元、空装饰 `<g>` 分组或多余图例高度。
- `exportPng` 必须保留 `cloneNode(true)` 与 `querySelectorAll("[data-ui]")` 剔除手柄。
- 公开仓库 `README.md`、`README.en.md`、实机插图、公开提交说明和 Release 说明严禁出现具体县/市/省等地区名称。

## Review Focus

1. **极陡 V 型峡谷或高差极大段落的表层法向偏移**：相邻顶点法向交叉时不得产生自交蝴蝶结多边形，且谷底表层土色不得渐隐透明。
2. **断层穿过薄岩层或贴近基线区域**：`faultShiftAt` 错断后母岩底界不得突破表层土带底界或穿透底基线 `baseY`。
3. **关闭地带性界线 + 开启右高程轴 / 两者同开 / 两者全关四种组合**：右边距与刻度/界线文字均不得裁切或重叠。
4. **密集点名 + 山峰 + 河流 + 断层共存场景**：统一 `PLACER` 应避免文字重叠，且植被图标不得长在水面或断层出露点上。
5. **PNG `pHYs` 块写入与 SVG `paint-order` 拆层后**：PNG 仍可被图像解码器正常读取且物理 DPI 精确匹配（150/300/600），SVG 仍保持合法 XML、无残留 `paint-order="stroke"` 且包含完整语义 `<g id="layer-...">`。

---

### Task 1: 主题色板体系、出版预设与侧栏状态接入

**Files:**
- Modify: `dist/app.js` (`S.cfg.show`, `S.cfg.layout`, `THEME_PALETTES`, `applyThemePreset`, `buildSidebar`, `wireSidebar`, `applyProject`, `buildStyleTemplate`, `applyStyleTemplateObj`)
- Modify: `dist/style.css`（主题分段按钮紧凑样式 `.theme-seg`）

**Interfaces:**
- Produces:
  - `THEME_PALETTES`: `{ report, journal, geology }` 统一色板对象
  - `themeOf(lay)`: 返回当前有效主题对象
  - `applyThemePreset(name)`: 一键应用主题预设（不覆盖用户数据/点位/非空真实下伏岩性，压入撤销栈）
  - 持久化字段：`S.cfg.layout.theme` (`"report"`), `S.cfg.layout.tableStyle` (`"boxed"`), `S.cfg.show.elevAxisRight` (`false`), `S.cfg.show.scaleBar` (`true`)

- [ ] **Step 1**: 在 `dist/app.js` 顶部常量区定义 `THEME_PALETTES`、`themeOf(lay)` 与 `applyThemePreset(name)`，并在 `S.cfg.show`、`S.cfg.layout`、`btnLayReset`、`btnElemsReset`、`applyProject` 中补齐默认值与兜底。
- [ ] **Step 2**: 在 `buildSidebar()` 的「要素」芯片栏增加「右高程轴 (`showElevAxisRight`)」与「图形比例尺 (`showScaleBar`)」；在「版式」顶部增加「出版主题」三段按钮（报告附图 / 学术期刊 / 地质构造）与「表格样式」下拉框（闭口全框 / 期刊三线 / 经典简洁），并在 `wireSidebar()` 绑定事件。
- [ ] **Step 3**: 在 `dist/style.css` 添加 `.theme-seg` 样式，确保三按钮紧凑不换行不越界。

---

### Task 2: 物理级表层土壤色带、岩性景深、断层错断与发生层微纹理

**Files:**
- Modify: `dist/app.js` (`LITH.unknown`, `lithPatternEl`, `renderLith`, `decoLine`, `renderFigure` 地形表层与剖面构型行)

**Interfaces:**
- Consumes: `themeOf(LAY)`（取 `lithOp`、`underOp`）
- Produces:
  - `offsetTerrainDown(ptsPx, D, capY, xMin, xMax)`：法向混合等厚底边点集（单调防自交）
  - `horizonPatternId(defs, layerName, bgHex)`：土壤发生层微纹理 `<pattern>` 生成器
  - `renderLith(svg, defs, P, G, targetG)`：支持主题透明度分层、疏朗 `unknown` 与断层错断联动 `faultShiftAt`

- [ ] **Step 1**: 更新 `LITH.unknown` 为 `38×28` 疏朗纸灰底纹，扩展 `lithPatternEl(p, id, scale, dip, strong, opOverride)` 支持表层母岩/下伏岩层两档透明度阶梯及 `softLine` 淡雅墨色。
- [ ] **Step 2**: 实现 `offsetTerrainDown`，将 `renderFigure` 中 `terrStyle === "soil"` 改造为等厚实色高保真表层带 + 柔和底缘过渡线（废弃导致谷底消失的 `terrG0..N` 包围盒渐变），地形轮廓线加圆角收口。
- [ ] **Step 3**: 在 `renderLith` 中引入断层错断位移 `faultShiftAt(x, yRef)` 与断层点加密采样，使正/逆断层真实错断母岩底界与下伏岩层界线（同时严格钳制在表层土带之下、底基线之上）。
- [ ] **Step 4**: 实现 `horizonPatternId` 并在常规格与合并格的 `profile` 构型绘制中叠加发生层细微纹理与微圆角细框。

---

### Task 3: 全局统一标注避让引擎 (`PLACER`) 与植被智能避让

**Files:**
- Modify: `dist/app.js` (`renderFigure`, `renderRivers`, `renderReservoirs`, `renderPeaks`, `renderFaults`, `renderVeg`)

**Interfaces:**
- Produces:
  - `createPlacer(left, right, topY, terrainH, terrY, kmOf)`：`{ boxes, waterSpans, faultXs, peakXs, addBox, clashes, clearOfTerrain, placeBox }`
  - 透传 `DEC_G.placer` 给全部装饰层。

- [ ] **Step 1**: 实现 `createPlacer` 并将其接入方向指针、断面点高程（升级为半透明白底圆角胶囊 + 防重叠微错层）与断面点地名。
- [ ] **Step 2**: 调整装饰渲染管线顺序：先绘制断层/水体（登记 `faultXs` 与 `waterSpans`）→ 绘制植被（避开 `ptXs`、`waterSpans`、`peakXs`、`faultXs`）→ 绘制点位与山峰 → 所有标注共用 `PLACER` 自动避让与引线连结。
- [ ] **Step 3**: `renderPeaks`、`renderRivers`、`renderReservoirs`、`renderFaults` 全部接入 `DEC_G.placer`，取消 `renderRivers` 孤立的局部 `placed` 数组，偏移较大时自动补细引线。

---

### Task 4: 出版级图幅规范（可读界线、动态右边距、双侧高程轴、三式表格、图形比例尺、语义分层 SVG）

**Files:**
- Modify: `dist/app.js` (`renderFigure`, `renderLegend`)

**Interfaces:**
- Consumes: `themeOf(LAY)`
- Produces:
  - `readableZoneColor(hex)`：高亮度色自动压暗至 WCAG AA 可读色
  - `renderScaleBar(g, left, right, y, spanKm, axesW, ve, showScaleText, th)`：黑白交替图形比例尺 + `VE ×N` + 可选名义比例尺
  - 语义分层 `<g id="layer-...">` 树结构

- [ ] **Step 1**: 实现 `readableZoneColor(hex)`、动态 `rightMargin` 计算、修复 `zones` 垂向推开公式（`prevY + 15`）并给右侧界线标签配原色短色标线。
- [ ] **Step 2**: 保留高程轴底端基线刻度 `y_base`（与距离轴错开不压盖）；实现可选右侧高程刻度 `show.elevAxisRight`（与界线共存时无冲突排版）。
- [ ] **Step 3**: 实现 `tableStyle` 三种渲染（`boxed` 闭口全框表头栏、`journal` 期刊三线表、`classic` 简洁式）及 `renderLegend` 主题色板适配。
- [ ] **Step 4**: 实现 `renderScaleBar`，并将 `renderFigure` 全部图元收拢进标准 `<g id="layer-...">` 语义分层（装饰关闭时不生成空的装饰 `<g>`）。

---

### Task 5: 科研印刷级导出加固（PNG DPI `pHYs` + AI/Word 兼容 SVG + 全要素体检）

**Files:**
- Modify: `dist/app.js` (`injectPngDpi`, `figureToPngBytes`, `figureSvgXml`, `pickExportScale`, `exportPng`, `batchExportProfiles`, `checkFigurePreflight`)

- [ ] **Step 1**: 实现纯 JS `crc32` 与 `injectPngDpi(pngBytes, dpi)`，接入 `figureToPngBytes(svg, scale, dpi)`；更新 `pickExportScale` 展示 `150 / 300 / 300 / 600 DPI` 印刷语义并回传 `{ scale, dpi }`（兼容旧数字调用）。
- [ ] **Step 2**: 升级 `figureSvgXml(svg)`：剔除 `[data-ui]`、补全根 `font-family`、将含 `paint-order="stroke"` 的 `<text>` 自动转为底层白描边克隆 + 顶层实色填充的双层兼容结构。
- [ ] **Step 3**: 扩展 `checkFigurePreflight()` 的标注重叠检测范围至全图面所有可拖动文字标注（地名/山峰/河流/水库）。

---

### Task 6: 版本号升级 `0.0.14`、编译、全量回归与实机视觉验收

**Files:**
- Modify: `src-tauri/tauri.conf.json` (`0.0.13` -> `0.0.14`)
- Create (scratch): `verify_v14.py`（隐藏窗口 CDP 专项验机脚本）

- [ ] **Step 1**: 更新 `tauri.conf.json` 版本至 `0.0.14`，杀旧进程后执行 `cargo build --release`（要求 0 警告）。
- [ ] **Step 2**: 运行后端 `cargo run --release --bin fulltest`（验证 43/43 PASS）。
- [ ] **Step 3**: 隐藏窗口启动新版 exe，运行 `verify_v14.py` 全面验证：表层等厚与谷底色值、3 主题切换与撤销、断层错断岩层底界、全局防压盖零重叠、植被避水/避断层、高对比界线与动态右边距、基线与右高程刻度、图形比例尺、PNG `pHYs` DPI 字节校验、SVG 分层与零 `paint-order` 校验、装饰全关零空层校验，并截出 `report` / `journal` / `geology` 实机样图逐张视觉检查。

---

### Task 7: 交付闭环（README & 插图更新、便携打包验机、净化同步推送、GitHub Release `v0.0.14`）

- [ ] **Step 1**: 运行 `_dev_tmp/shot_readme.py` 刷新 `screenshots/`（零地区名）并视觉复核；同步更新 `README.md` 与 `README.en.md`（零地区名）。
- [ ] **Step 2**: 运行 `_dev_tmp/make_pkg.py 0.0.13 0.0.14` 构建 `_pkg_v14` 便携包、更新工作区 `土壤断面制图工具.exe`，独立解压跑 `_dev_tmp/test_pkg.py` 隐藏窗口验机 PASS。
- [ ] **Step 3**: 提交本地 `main`；用 `git commit-tree HEAD^{tree} -p origin/main` 创建净化公开提交并快进推送 `origin/main`；打附注标签 `v0.0.14` 并推送；用 `gh release create v0.0.14` 上传便携包与详细 Release Notes；核验 `origin/main`、`v0.0.14^{}` 与 Release 附件 SHA-256 完全一致。
