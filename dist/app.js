/* 土壤断面制图工具 —— 前端逻辑与 SVG 渲染引擎（版式规则移植自 make_sections.py） */
"use strict";

const invoke = window.__TAURI__.core.invoke;
const PX = 100 / 72; // pt -> px（按 100dpi）

/* ---------------- 土壤发生学知识表 ----------------
 * 剖面构型：土类 -> 发生层序列 [层名, 颜色, 相对厚度]（颜色取土壤颜色惯例 Munsell 近似）
 * 水稻土按亚类（淹育/渗育/潴育/漂洗/潜育）修正构型 */
const SOIL_PROFILES = {
  "黄壤":    [["O", "#5e4f36", 0.06], ["A", "#8a6d46", 0.16], ["B", "#d3b62e", 0.54], ["C", "#b8b09a", 0.24]],
  "红壤":    [["A", "#8a6d46", 0.16], ["B", "#c1653f", 0.59], ["C", "#b0a894", 0.25]],
  "黄棕壤":  [["O", "#5e4f36", 0.06], ["A", "#7d6440", 0.15], ["B", "#c09055", 0.55], ["C", "#b2aa96", 0.24]],
  "燥红土":  [["A", "#9c7a4e", 0.18], ["B", "#b56f45", 0.57], ["C", "#b5a68e", 0.25]],
  "石灰岩土":[["A", "#7d6440", 0.16], ["Bk", "#d9d2bd", 0.55], ["R", "#8f8a7c", 0.29]],
  "紫色土":  [["A", "#7d6440", 0.15], ["C", "#a97fa0", 0.85]],
  "潮土":    [["A", "#7d6440", 0.16], ["C", "#bfb49a", 0.84]],
  "泥炭土":  [["O", "#4f4232", 0.30], ["H", "#5d4c37", 0.40], ["G", "#6a8291", 0.30]],
  "水稻土":  [["Ap", "#6d5b3e", 0.18], ["P", "#8a6f52", 0.12], ["W", "#b9a06a", 0.45], ["G", "#6a8291", 0.25]],
  "棕壤":    [["O", "#554632", 0.06], ["A", "#755c3c", 0.17], ["Bt", "#9e6b3b", 0.52], ["C", "#b3a895", 0.25]],
  "山地草甸土":[["As", "#4a3e2e", 0.22], ["A", "#68553c", 0.34], ["AC", "#8e7b5e", 0.24], ["C", "#b0a692", 0.20]],
  "粗骨土":  [["A", "#847052", 0.14], ["AC", "#a69880", 0.24], ["C", "#bdb5a6", 0.62]],
  "石质土":  [["A", "#847052", 0.14], ["R", "#8f8a7c", 0.86]],
  "沼泽土":  [["O", "#463b2d", 0.22], ["Ag", "#656d66", 0.26], ["G", "#6a8291", 0.52]],
};
const PADDY_VARIANTS = [
  [/潜育/, [["Ap", "#6d5b3e", 0.16], ["P", "#8a6f52", 0.10], ["G", "#5a7484", 0.74]]],
  [/漂洗/, [["Ap", "#6d5b3e", 0.16], ["P", "#8a6f52", 0.10], ["E", "#d8d3c6", 0.36], ["W", "#b9a06a", 0.38]]],
  [/淹育/, [["Ap", "#6d5b3e", 0.20], ["P", "#8a6f52", 0.12], ["C", "#b8b09a", 0.68]]],
  [/渗育/, [["Ap", "#6d5b3e", 0.18], ["P", "#8a6f52", 0.12], ["We", "#c4ac72", 0.30], ["C", "#b8b09a", 0.40]]],
];
/* 土类 -> 默认成土母岩/母质（按三普土壤发生分类体系，补齐全部 14 个土类） */
const SOIL_PARENT = {
  "石灰岩土": "石灰岩/白云岩风化物",
  "紫色土": "紫色砂页岩风化物",
  "黄壤": "砂页岩风化物",
  "红壤": "砂页岩/第四纪红土",
  "黄棕壤": "砂页岩残坡积物",
  "棕壤": "砂页岩/结晶岩残坡积物",
  "燥红土": "干热河谷砂页岩/老冲积物",
  "潮土": "河流冲积物",
  "水稻土": "冲积/坡积物",
  "沼泽土": "湖沼沉积物",
  "泥炭土": "泥炭沉积物",
  "山地草甸土": "高山基岩残坡积物",
  "粗骨土": "基岩风化残积物",
  "石质土": "基岩风化残积物",
};
/* 三普土属/土种名中的成土母质词根 → 地质母岩母质（按特异性与长词优先，避免「砂泥质」被「泥质」截胡） */
const SOIL_PARENT_RULES = [
  [/硅质岩/, "硅质岩风化物"],
  [/硅质|白粉泥田/, "硅质岩/石英砂岩风化物"],
  [/灰泥质|灰泥田/, "石灰岩/白云岩风化物"],
  [/暗泥质|暗泥田/, "玄武岩风化物"],
  [/麻砂质|麻砂泥田/, "花岗岩风化物"],
  [/紫泥田|紫泥质/, "紫色砂页岩风化物"],
  [/红砂质|红砂泥田/, "红色砂页岩风化物"],
  [/红泥质|红泥田/, "第四纪红土"],
  [/黄斑泥田|黄斑黏田/, "第四纪网纹红土"],
  [/潮泥砂田/, "河流冲积物"],
  [/泥炭土田|泥炭沼泽土/, "泥炭沉积物"],
  [/砂泥质|泥砂质|砂泥田/, "砂页岩风化物"],
  [/鳝泥田|泥质/, "泥岩/页岩风化物"],
];
/** 母岩母质预填充：综合土种(tz) + 土属(ts) + 亚类(yl) + 土类(tl) 的发生学成土母质指示关系 */
function parentOf(tz, tl, ts = "", yl = "") {
  const s = `${tz || ""} ${ts || ""} ${yl || ""}`;
  // 1) 土属/土种显式母质词根（三普土属按成土母质划分，最为精确）
  for (const [re, val] of SOIL_PARENT_RULES) {
    if (re.test(s)) return val;
  }
  // 2) 特定土类 + 亚类/土属细分（紫色土钙质分异、潮土石灰性、山地草甸土质地分异）
  if (tl === "紫色土") return /石灰性/.test(s) ? "钙质紫色砂页岩风化物" : "紫色砂页岩风化物";
  if (tl === "潮土") return /石灰性/.test(s) ? "钙质河流冲积物" : "河流冲积物";
  if (tl === "山地草甸土") {
    if (/砂质/.test(s)) return "高山砂岩残坡积物";
    if (/黏质/.test(s)) return "高山泥岩/页岩残坡积物";
    return "高山基岩残坡积物";
  }
  return SOIL_PARENT[tl] || "";
}
/** 断面点表格同号点的字段值（地貌/母岩等：表格有值优先，自动推导兜底） */
function tblVal(no, key) {
  const r = S.table.find(t => String(t.no) === String(no));
  const v = r && r[key];
  return v == null ? "" : String(v);
}
/** 由土种名解析断面层厚调制（薄/中/厚腐 × 薄/中/厚层） */
function profileSequence(tl, yl, tz) {
  let seq = SOIL_PROFILES[tl];
  if (!seq) return null;
  if (tl === "水稻土") {
    for (const [re, s] of PADDY_VARIANTS) {
      if (re.test(yl || "") || re.test(tz || "")) { seq = s; break; }
    }
  }
  const name = tz || "";
  const hum = /薄腐/.test(name) ? 0.6 : /厚腐/.test(name) ? 1.4 : 1.0;
  const dep = /薄层/.test(name) ? 0.62 : /厚层/.test(name) ? 1.3 : 1.0;
  // A 层 ×hum，B/Bk/W 主层 ×dep，归一化
  const mod = seq.map(([l, c, w]) => {
    if (l === "O" || l === "A") return [l, c, w * hum];
    if (l === "B" || l === "Bk" || l === "W" || l === "We") return [l, c, w * dep];
    return [l, c, w];
  });
  const sum = mod.reduce((a, [, , w]) => a + w, 0);
  return mod.map(([l, c, w]) => [l, c, w / sum]);
}

/* ---------------- 出版主题色板（v0.0.14：报告附图 / 学术期刊 / 地质构造） ---------------- */
const THEME_PALETTES = {
  report: {
    name: "报告附图",
    frame: "#2b2723", ink: "#24201c", subInk: "#4a443e", axisInk: "#3a352f",
    grid: "#e2dcd2", tblHeadBg: "#f7f5f0", tblRule: "#bdb5a8", bandDiv: "#6d655c",
    legBg: "#faf8f4", legStroke: "#c5bdb0", legTitle: "#6e4722", legSep: "#dfd8cc",
    lithOp: 0.66, underOp: 0.50,
  },
  journal: {
    name: "学术期刊",
    frame: "#1a1a1a", ink: "#141414", subInk: "#3a3a3a", axisInk: "#222222",
    grid: "#e6e6e6", tblHeadBg: "transparent", tblRule: "#cccccc", bandDiv: "#555555",
    legBg: "#ffffff", legStroke: "#b8b8b8", legTitle: "#1a1a1a", legSep: "#dcdcdc",
    lithOp: 0.54, underOp: 0.40,
  },
  geology: {
    name: "地质构造",
    frame: "#2b2723", ink: "#24201c", subInk: "#4a443e", axisInk: "#3a352f",
    grid: "#e2dcd2", tblHeadBg: "#f6f3ec", tblRule: "#b6aea0", bandDiv: "#5c4d3e",
    legBg: "#faf8f4", legStroke: "#bfb6a8", legTitle: "#5e3b1b", legSep: "#dbd3c5",
    lithOp: 0.76, underOp: 0.60,
  },
};
function themeOf(lay) {
  const k = lay && THEME_PALETTES[lay.theme] ? lay.theme : "report";
  return THEME_PALETTES[k];
}
function defaultLayoutCfg() {
  return {
    theme: "report", tableStyle: "boxed",
    figW: 0, terrainH: 440, topPad: 1.22, stripH: 40, rowH: 52,
    fontScale: 1, fontScaleScope: "all", terrStyle: "soil", terrBandH: 0, terrBandAuto: true,
    terrLine: "color", terrLineColor: "#2b2723", fontFamily: "", fontScope: "all",
    terr1: "#b0a99f", terr2: "#ccc7be", terr3: "#e5e2db", figTitle: "", endLeft: "", endRight: "",
  };
}
function defaultShowCfg() {
  return {
    points: true, names: true, elev: true, zones: true, compass: true, axis: true,
    elevAxis: true, elevAxisRight: false, segGuides: false, endTags: true,
    scaleBar: true, scaleText: true, soilStrip: false, soilStripExport: false,
  };
}
/* 一键切换出版主题：仅改版式/显示/岩纹审美参数，不改动数据、点位、地名偏移或用户指定的真实下伏岩性 */
function applyThemePreset(name) {
  if (!THEME_PALETTES[name]) return;
  const snap = snapshotState(), c = S.cfg;
  if (!c.layout) c.layout = defaultLayoutCfg();
  if (!c.show) c.show = defaultShowCfg();
  if (!c.deco) c.deco = decoDefaults();
  c.layout.theme = name;
  if (name === "report") {
    c.layout.tableStyle = "boxed";
    c.layout.terrLineColor = "#2b2723";
    c.layout.fontFamily = "";
    c.show.elevAxis = true;
    c.show.elevAxisRight = false;
    c.show.scaleBar = true;
    c.show.scaleText = true;
    c.show.endTags = true;
    c.show.segGuides = false;
  } else if (name === "journal") {
    c.layout.tableStyle = "journal";
    c.layout.terrLineColor = "#1a1a1a";
    c.layout.fontFamily = "'Times New Roman', SimSun, serif";
    c.layout.fontScope = "all";
    c.show.elevAxis = true;
    c.show.elevAxisRight = true;
    c.show.scaleBar = true;
    c.show.scaleText = false;
    c.show.endTags = true;
    c.show.segGuides = false;
  } else if (name === "geology") {
    c.layout.tableStyle = "boxed";
    c.layout.terrLineColor = "#2b2723";
    c.layout.fontFamily = "";
    c.show.elevAxis = true;
    c.show.elevAxisRight = false;
    c.show.scaleBar = true;
    c.show.scaleText = true;
    c.show.endTags = true;
    c.show.segGuides = true;
    c.deco.lithOn = true;
    c.deco.lithLines = true;
    c.deco.lithBases = true;
    c.deco.topT = 28;
    if (!c.deco.under1 || c.deco.under1 === "none") c.deco.under1 = "unknown";
  }
  pushUndo(snap);
  buildSidebar();
  if (S.result) renderFigure(S.result);
  log(`已切换出版主题：${THEME_PALETTES[name].name}`);
}

/* ---------------- 全局状态 ---------------- */
const S = {
  gdal: { dir: "", ok: false, version: "" },
  line: { path: "", layers: [], layer: "", meta: null, selIdx: 0 },
  points: { path: "", layers: [], layer: "", meta: null },
  soil: { path: "", layers: [], layer: "", meta: null },
  dem: { path: "", meta: null },
  cfg: {
    lineIndex: 0,
    sampleStep: 20, extendsM: 0, codeScheme: "province", colorLevel: "tz",   // 色带层级：tz=土种 / ts=土属 / yl=亚类 / tl=土类
    axisStep: 0,   // 水平距离轴刻度（km）；0 = 自动（沿用原刻度，放不下时逐级放大到不压盖）
    smoothAuto: true, smoothTol: 40,   // 平滑容差（米）：自动 = 2×采样间距；手动按米数固定（0 = 不平滑）
    curveRound: 25,  // 曲线圆滑（0~100）：按图面像素尺度圆滑轮廓并细分拟合；0 = 原始折线
    deco: decoDefaults(),   // 断面装饰（默认开启岩性花纹+下伏未详岩层+表层15%）
    orientation: "high_left", veAuto: true, ve: 10,
    ptNameField: "", ptNoField: "",
    filterMode: "field", filterField: "", filterValue: "", filterDist: 600,
    soilTL: "", soilYL: "", soilTS: "", soilTZ: "", soilAdmin: "", soilLith: "", soilGEO: "",
    zones: [
      { elev: 600, name: "红壤带", key: "红壤" },
      { elev: 800, name: "黄壤带", key: "黄壤" },
      { elev: 1600, name: "黄棕壤带", key: "黄棕壤" },
    ],
    rows: [
      { key: "code", label: "土种编号", on: true, band: true },
      { key: "tz", label: "三普土种", on: true, band: true },
      { key: "profile", label: "剖面构型", on: false, band: true },
      { key: "lith", label: "母岩母质", on: true, band: true },
      { key: "geo", label: "地貌类型", on: true, band: true },
      { key: "ts", label: "土属", on: false, band: true },
      { key: "yl", label: "亚类", on: false, band: true },
      { key: "tl", label: "土类", on: false, band: true },
      { key: "admin", label: "行政区", on: false, band: true },
    ],
    show: defaultShowCfg(),
    sourceMode: "draw",   // 断面数据来源：draw=自绘当前断面 / import=导入线点文件
    boundsOverride: null,   // 手动分段边界（拖拽产生；null = 自动 maximin）
    labelOffsets: null,     // 地名手动放置偏移 { [no]: {dx,dy} }
    pointerPos: null,       // 方向指针手动位置
    cellSel: null,          // 当前选中格子
    rowBands: null,         // 行级独立分段 { [rowKey]: [{a,b,text},...] }（与土种格不对齐；相邻同值合并初始化）
    bandSel: null,          // 当前选中的行分段 { key, k }
    layout: defaultLayoutCfg(),
  },
  table: [],
  result: null,
  useCustom: false,
  profiles: [{ id: 1, name: "断面 1", drawLine: [], drawPts: [] }],
  activeProfile: 1,
  nextProfileId: 2,
  projPath: "",           // 当前项目文件（「保存」直接写回；「另存为」另选路径）
  // 图层面板（QGIS Contents 风格）：固定层 + 导入套层 + 断面层
  layerList: [],          // [{id, kind:"base"|"dem"|"soil"|"imp"|"prof", sub, name, visible, fixed, profileId?, impId?, style?}]
  imports: [],            // 导入套 [{id, kind:"line"|"pts", name, path, layer, meta, lines?, points?, config, style}]
  genLineId: "",          // 生成用的导入线套 id
  genPtsId: "",           // 生成用的导入点套 id
  nextImpId: 1,
  map: { ov: null, mode: "view", draw: [], drawing: false, pts: [], drawHist: [], ptsHist: [], mouse: null, customLine: null, customPts: null, view: { z: 1, px: 0, py: 0 }, base: null, eRange: null, __panMoved: false, layers: { basemap: true, dem: true, soil: true, lines: true, points: true }, ptsLoaded: false, lodTimer: null, loading: false },
  builtin: { codes: [], colors: [], tlNames: [], colorByName: {}, codeByTz: {} },
  builtinCounty: null,   // 区县重编方案表（后端按土壤图面积生成）：{ codes, colorByName }
};

/* ---------------- 工具 ---------------- */
const $ = (id) => document.getElementById(id);
/* ---------------- 界面小部件：图标 / 菜单 / 对话框 / 提示条（三个工作区共用一套） ---------------- */
const ic = (name, cls = "") => `<svg class="ic${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
let __menuEl = null, __menuAnchor = null;
/* 下拉菜单：items = [{icon, label, sub, danger, disabled, onClick} | {sep: true} | {title: "…"}]
   在锚点下方右对齐展开；点外面 / Esc 关闭；再点锚点收起 */
function openMenu(anchor, items) {
  if (__menuEl && __menuAnchor === anchor) return closeMenu();
  closeMenu();
  const m = document.createElement("div");
  m.className = "menu";
  m.innerHTML = items.map((it, i) => it.sep ? '<div class="msep"></div>' : it.title ? `<div class="mt">${esc(it.title)}</div>`
    : `<button type="button" class="mi${it.danger ? " danger" : ""}" data-i="${i}"${it.disabled ? " disabled" : ""}>${it.icon ? ic(it.icon, "sm") : ""}${esc(it.label)}${it.sub ? `<span class="sub">${esc(it.sub)}</span>` : ""}</button>`).join("");
  m.querySelectorAll("button.mi").forEach(b => b.onclick = e => { e.stopPropagation(); const it = items[+b.dataset.i]; closeMenu(); if (it.onClick) it.onClick(); });
  __attachPop(m, anchor);
}
/* 带输入框的弹出面板（html 里的控件由调用方自己绑定）；点外面 / Esc 关闭 */
function openPopover(anchor, html) {
  if (__menuEl && __menuAnchor === anchor) return closeMenu();
  closeMenu();
  const m = document.createElement("div");
  m.className = "menu"; m.style.padding = "8px 10px";
  m.innerHTML = html;
  __attachPop(m, anchor);
  return m;
}
function __attachPop(m, anchor) {
  document.body.appendChild(m);
  m.classList.add("open");
  const r = anchor.getBoundingClientRect();
  let left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8));
  let top = r.bottom + 4;
  if (top + m.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - m.offsetHeight - 4);
  m.style.left = left + "px"; m.style.top = top + "px";
  __menuEl = m; __menuAnchor = anchor;
  setTimeout(() => document.addEventListener("mousedown", __popOutside), 0);
}
function __popOutside(e) { if (__menuEl && !__menuEl.contains(e.target) && !(__menuAnchor && __menuAnchor.contains(e.target))) closeMenu(); }
function closeMenu() {
  if (!__menuEl) return;
  __menuEl.remove(); __menuEl = null; __menuAnchor = null;
  document.removeEventListener("mousedown", __popOutside);
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
/* 对话框：确认框 / 输入框 / 选择内容共用。返回 Promise：取消 = null，确定 = onSubmit 的返回值（false = 内容无效、不关闭） */
function uiDialog({ title, sub = "", body = "", ok = "确定", cancel = "取消", danger = false, sm = true, onSubmit }) {
  return new Promise(resolve => {
    const ov = document.createElement("div");
    ov.className = "ov";
    ov.innerHTML = `<div class="dlg${sm ? " sm" : ""}" role="dialog" aria-label="${esc(title)}">
      <div class="dh"><div class="t">${esc(title)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>
      <div class="db">${body}</div>
      <div class="df"><span class="r"><button type="button" class="btn" data-r="0">${esc(cancel)}</button><button type="button" class="btn ${danger ? "dang" : "primary"} lg" data-r="1">${esc(ok)}</button></span></div></div>`;
    document.body.appendChild(ov);
    const onKey = e => {
      if (e.key === "Escape") { e.preventDefault(); done(null); }
      else if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && !e.isComposing) {
        e.preventDefault();
        ov.querySelector('[data-r="1"]').click();
      }
    };
    const done = v => { document.removeEventListener("keydown", onKey, true); ov.remove(); resolve(v); };
    ov.querySelector('[data-r="0"]').onclick = () => done(null);
    ov.querySelector('[data-r="1"]').onclick = () => { const v = onSubmit ? onSubmit(ov) : true; if (v !== false) done(v); };
    ov.addEventListener("mousedown", e => { if (e.target === ov) done(null); });
    document.addEventListener("keydown", onKey, true);
    const f = ov.querySelector("input, select, textarea") || ov.querySelector(danger ? '[data-r="0"]' : '[data-r="1"]');
    if (f) { f.focus(); if (f.type === "text") f.select(); }
  });
}
const uiConfirm = o => uiDialog({ ...o, onSubmit: () => true }).then(v => v === true);
const uiPrompt = ({ title, sub = "", label = "", value = "", ok = "确定" }) =>
  uiDialog({ title, sub, ok, body: `<div class="row"><label>${esc(label)}</label><span class="fill"><input type="text" id="uiPromptIn" value="${esc(value)}"/></span></div>`,
    onSubmit: ov => { const v = ov.querySelector("#uiPromptIn").value.trim(); return v ? v : false; } });
/* 底部提示条：可带一个动作（如“撤销”），ms 毫秒后自动消失 */
let __toastT = null;
function uiToast(msg, action, onAction, ms = 5000) {
  let t = $("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  const hide = () => { t.classList.remove("show"); clearTimeout(__toastT); };
  t.innerHTML = `${ic("checkc")}<span>${esc(msg)}</span>${action ? `<button type="button" class="u">${esc(action)}</button>` : ""}`;
  const u = t.querySelector(".u");
  if (u) u.onclick = () => { hide(); onAction(); };
  t.classList.add("show");
  clearTimeout(__toastT); __toastT = setTimeout(hide, ms);
}
/* ---------------- 工作区：map（第 1 步）/ studio（第 2 步）/ review（第 3 步） ---------------- */
const WS = ["map", "studio", "review"];
/* 只管界面：顶栏高亮哪一步、哪个主按钮出现、侧栏是否收起；业务进入/退出由 openFigModal / reviewEnter 等负责 */
function setWorkspace(ws) {
  const app = $("app");
  if (!app) return;
  app.dataset.ws = ws;
  const cur = WS.indexOf(ws);
  app.querySelectorAll(".step").forEach(b => {
    const i = WS.indexOf(b.dataset.step);
    b.classList.toggle("active", i === cur);
    b.classList.toggle("done", i < cur);
    b.disabled = b.dataset.step === "studio" ? !S.result : b.dataset.step === "review" ? !reviewOrder().length : false;
    b.querySelector(".n").innerHTML = i < cur ? ic("check") : String(i + 1);
  });
  const bc = $("btnCompute");
  if (bc) bc.disabled = !(S.soil.meta && S.dem.meta);
}
/* 步骤条点击：进入某一步（没生成断面图时第 2、3 步不可进） */
function goStep(step) {
  if (step === "studio") { if (!S.result) return log("请先生成断面图", "err"); openFigModal(); }
  else if (step === "review") { if (!reviewOrder().length) return log("请先生成断面图，再进入地图核对", "err"); reviewEnter(REVIEW.last); }
  else { if ($("figModal").classList.contains("open")) closeFigModal(); if (REVIEW.on) reviewExit(); }
}
/* 页脚版权（年份取当前年）：主页页脚归位到 #app 末尾（避开弹窗嵌套），版权居中；
   断面绘图页页脚同样居中展示（绝对定位，不与左右状态信息互相推挤） */
(function fillCopyright() {
  const app = document.getElementById("app");
  const footer = document.getElementById("appFooter");
  if (app && footer && footer.parentElement !== app) app.appendChild(footer);
  const txt = `© ${new Date().getFullYear()} 贵州雏阳生态环保科技有限公司`;
  const el = document.getElementById("appCopyright");
  if (el) el.textContent = txt;
  const fig = document.getElementById("figCopyright");
  if (fig) fig.textContent = txt;
})();
/* 窄输入框完整内容浮层：聚焦/输入时显示被截断的值（侧栏窄列、界线描述等），失焦即隐藏 */
(function initInputTip() {
  const tip = document.createElement("div");
  tip.id = "inputTip"; tip.style.display = "none";
  document.body.appendChild(tip);
  let cur = null;
  const show = (inp) => {
    if (inp !== cur) { cur = inp; }
    tip.textContent = inp.value || inp.placeholder || "";
    const r = inp.getBoundingClientRect();
    tip.style.display = "block";
    const tw = tip.offsetWidth, vw = window.innerWidth;
    tip.style.left = Math.max(8, Math.min(r.left, vw - tw - 8)) + "px";
    tip.style.top = Math.min(r.bottom + 5, window.innerHeight - tip.offsetHeight - 6) + "px";
  };
  const hide = () => { tip.style.display = "none"; cur = null; };
  document.addEventListener("focusin", e => {
    const t = e.target;
    // 断面核对信息卡的输入框不弹（会压在卡片上；土种名已在卡片内整行显示）
    if (t.tagName === "INPUT" && !t.closest(".sp-card") && !["checkbox", "radio", "color", "button", "file", "range"].includes(t.type)) show(t);
  });
  document.addEventListener("focusout", () => setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) hide(); }, 80));
  document.addEventListener("input", e => {
    const t = e.target;
    if (t === cur) { tip.textContent = t.value || t.placeholder || ""; }
  }, true);
})();
function log(msg, kind = "info") {
  const t = new Date().toTimeString().slice(0, 8);
  $("logPre").textContent += `[${t}] ${msg}\n`;
  $("logPre").scrollTop = 1e9;
  if (kind === "err") $("statusLeft").textContent = "错误：" + msg;
  else $("statusLeft").textContent = msg;
}
function statusRight(txt, isHover = false) {
  if (!isHover) S.__statusRightBase = txt;
  $("statusRight").textContent = txt;
}
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function contrast(hex) {
  const h = hex.replace("#", "");
  if (h.length !== 6) return "#000";
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#000000" : "#ffffff";
}
/* 通用拖动排序（QGIS 图层树风格）：⠿ 手柄按住跟手拖动，插入线指示落点。
 * 纯指针实现（mousedown/mousemove/mouseup）——不用 HTML5 draggable：
 * Tauri/WebView2 会拦截原生 drag 会话（dragstart 不派发且吞掉后续鼠标事件），
 * draggable 反而导致完全拖不动。手柄 mousedown preventDefault 阻止文本选择拖动。
 * bindDragSort(容器, 行选择器, (fromIdx, toIdx) => {...})
 * 行元素需含 .gripd 手柄与 data-i 序号。容器级事件幂等（重渲染重复调用安全） */
function bindDragSort(host, itemSel, onReorder) {
  if (!host.__dragSort) {
    host.__dragSort = { itemSel, onReorder, fb: null };
    const st = host.__dragSort;
    const clearMarks = () => host.querySelectorAll(st.itemSel).forEach(r => r.classList.remove("drop-above", "drop-below", "dragging"));
    const markAt = (over, clientY) => {
      clearMarks();
      if (!over || +over.dataset.i === st.fromIdx) return;
      const r = over.getBoundingClientRect();
      over.classList.add(clientY < r.top + r.height / 2 ? "drop-above" : "drop-below");
    };
    const targetOf = (x, y) => {
      const els = document.elementsFromPoint(x, y) || [];
      for (const el of els) { const row = el.closest && el.closest(st.itemSel); if (row && host.contains(row)) return row; }
      return null;
    };
    document.addEventListener("mousemove", e => {
      const fb = st.fb;
      if (!fb || !fb.armed) return;
      if (!fb.active) {
        if (Math.hypot(e.clientX - fb.sx, e.clientY - fb.sy) < 6) return;
        fb.active = true;
        st.fromIdx = fb.from;
        fb.row.classList.add("dragging");
        document.body.style.cursor = "grabbing";
        e.preventDefault();
      }
      e.preventDefault();
      markAt(targetOf(e.clientX, e.clientY), e.clientY);
    }, { passive: false });
    document.addEventListener("mouseup", e => {
      const fb = st.fb;
      if (!fb) return;
      st.fb = null;
      document.body.style.cursor = "";
      if (fb.active) {
        const over = targetOf(e.clientX, e.clientY);
        if (over) {
          const r = over.getBoundingClientRect();
          let to = +over.dataset.i + (e.clientY >= r.top + r.height / 2 ? 1 : 0);
          if (to > st.fromIdx) to--;
          if (to !== st.fromIdx) st.onReorder(st.fromIdx, to);
        }
      }
      clearMarks();
      st.fromIdx = null;
    });
  }
  const st = host.__dragSort;
  st.itemSel = itemSel;
  st.onReorder = onReorder;
  host.querySelectorAll(itemSel).forEach(row => {
    const grip = row.querySelector(".gripd");
    if (!grip || row.__dragBound) return;
    row.__dragBound = true;
    grip.addEventListener("mousedown", e => {
      e.preventDefault();   // 阻止文本选择/图片拖动起始（防触发原生 drag 会话）
      st.fb = { sx: e.clientX, sy: e.clientY, from: +row.dataset.i, row, armed: true, active: false };
    });
  });
}

/* ---------------- GDAL 初始化 ---------------- */
async function initGdal(dir) {
  try {
    const info = await invoke("gdal_init", { dir });
    S.gdal.ok = true; S.gdal.version = info.version;
    const b = $("gdalBadge");
    b.textContent = "GDAL " + info.version.split(",")[0].replace("GDAL ", "");
    b.classList.add("on");
    log("GDAL 初始化成功: " + info.version);
  } catch (e) {
    S.gdal.ok = false;
    log("GDAL 初始化失败: " + e, "err");
    throw e;
  }
}

/* ---------------- 文件与图层 ---------------- */
async function pickVector(kind, pickDir = false) {
  const p = await invoke("dlg_open", {
    title: (pickDir ? "选择 GDB 目录（" : "选择") + ({ line: "断面线", points: "断面点", soil: "土壤图" }[kind]) + "）",
    filterName: "GIS 矢量", filterExt: "*.shp;*.geojson;*.json;*.gpkg", pickDir: pickDir,
  });
  if (!p) return;
  const src = S[kind === "line" ? "line" : kind === "points" ? "points" : "soil"];
  src.path = p.replace(/\\?\?/g, "");
  try {
    src.layers = await invoke("vector_layers", { path: src.path });
    src.layer = "";
    src.meta = null;
    log(`${kind} 文件已打开：${src.path}（${src.layers.length} 个图层）`);
    buildSidebar();
  } catch (e) { log("打开失败: " + e, "err"); }
}

async function useLayerNow(kind, keepFields = false) {
  const src = S[kind]; const cfg = S.cfg;
  if (!src.path || !src.layer) return;
  const path = src.path, layer = src.layer;
  // 去重：仅对线/点导入套生效（不含 soil）
  if (kind === "line" || kind === "points") {
    const dup = S.imports.find(x => x.kind === (kind === "line" ? "line" : "pts") && x.path === path && x.layer === layer);
    if (dup) {
      log(`「${dup.name}」已装载过（选择现有套即可，未重复添加）`, "warn");
      return;
    }
  }
  try {
    if (kind === "line") {
      src.meta = await invoke("use_line", { path, layer });
      if (src.meta.lines.length) {
        cfg.lineIndex = 0;
        cfg.filterValue = "";
      }
    } else if (kind === "points") {
      src.meta = await invoke("use_points", { path, layer });
      const flds = src.meta.fields || [];
      if (!cfg.ptNoField || !flds.includes(cfg.ptNoField)) {
        cfg.ptNoField = ["点编号", "编号", "NO", "no", "ID", "OBJECTID"].find(f => flds.includes(f)) || "";
      }
      if (!cfg.ptNameField || !flds.includes(cfg.ptNameField)) {
        cfg.ptNameField = ["地名", "地点名称", "名称", "点名", "NAME", "name", "Name", "名字"].find(f => flds.includes(f)) || "";
      }
      if (cfg.filterField && !flds.includes(cfg.filterField)) { cfg.filterField = ""; cfg.filterValue = ""; }
    } else {
      // 校验现有土壤字段映射是否存在于新图层字段表中；缺失或全空时自动匹配（不覆写用户已设且存在的字段）
      const soilKeys = ["soilTL", "soilYL", "soilTS", "soilTZ", "soilAdmin", "soilLith", "soilGEO"];
      const lyrFlds = ((src.layers || []).find(l => l.name === layer) || {}).fields || (src.meta && src.meta.fields) || [];
      if (lyrFlds.length) {
        soilKeys.forEach(k => { if (cfg[k] && !lyrFlds.includes(cfg[k])) cfg[k] = ""; });
      }
      const noMapped = !soilKeys.some(k => cfg[k]);
      if (!keepFields && ((!src.meta && noMapped) || (lyrFlds.length && !cfg.soilTL && !cfg.soilTZ))) autoMatchFields(true);
      src.meta = await invoke("use_soil", {
        path, layer,
        tl: cfg.soilTL, yl: cfg.soilYL, ts: cfg.soilTS, tz: cfg.soilTZ,
        admin: cfg.soilAdmin, lithology: cfg.soilLith, geo: cfg.soilGEO,
      });
    }
    log(`图层已装载：${layer}（${src.meta.count} 要素，EPSG:${src.meta.epsg ?? "?"}）`);
    if (kind === "soil") { buildSidebar(); return; }
    // 线/点：创建新导入套（多套并存，追加到图层面板），并自动设为生成用套
    try {
      const lg = await invoke("layer_geojson", { kind });
      // 坐标系防御：epsg 未知或坐标像投影米制（显示/高程会错位）——明确提示而非静默错绘
      const firstPt = kind === "line" ? (lg.lines || [])[0]?.[0] : (lg.points || [])[0];
      if (!src.meta.epsg) {
        log(`注意：「${layer}」缺少坐标系定义（.prj）${firstPt && (Math.abs(firstPt[0]) > 360 || Math.abs(firstPt[1]) > 360) ? "，且坐标为投影米制——无法当经纬度使用，请先在 GIS 中为其定义坐标系后重试" : "——将按经纬度处理"}`, "err");
      }
      const impId = "imp" + (S.nextImpId++);
      const imp = {
        id: impId,
        kind: kind === "line" ? "line" : "pts",
        name: `${path.split(/[\\/]/).pop()}（${kind === "line" ? "线" : "点"}）`,
        path, layer,
        meta: src.meta,
        lines: kind === "line" ? (lg.lines || []) : [],
        points: kind === "points" ? (lg.points || []) : [],
        // 线套存线序号；点套存点字段/筛选（此前判断写成 "pts" 而调用方传 "points"，点套一直存着线配置）
        config: kind === "line"
          ? { lineIndex: cfg.lineIndex }
          : { noField: cfg.ptNoField, nameField: cfg.ptNameField, filterMode: cfg.filterMode, filterField: cfg.filterField, filterValue: cfg.filterValue, filterDist: cfg.filterDist },
        style: kind === "line" ? { color: "#d40000", width: 2.4 } : { color: "#1a1a1a", size: 6 },
      };
      S.imports.push(imp);
      S.layerList.unshift({ id: impId, kind: "imp", sub: imp.kind, name: imp.name, visible: true, fixed: false, impId, style: imp.style });
      if (kind === "line") S.genLineId = impId; else S.genPtsId = impId;
      src.layers = [];   // 已建成导入套，收起待选图层行（再次点击「导入 ▾」时重新出现）
      log(`导入套已添加：${imp.name}（${imp.kind === "line" ? (imp.lines.length + " 条线") : (imp.points.length + " 个点")}，已设为生成用）`);
      if (ML && S.map.ov) {
        ensureDynamicSource(S.layerList[0]);   // 新导入套置于列表顶部（QGIS：新层在顶）
        updateDrawSources();
        applyLayerOrder();
      }
    } catch (e2) { log(`线/点坐标提取失败: ${e2}`, "err"); }
    buildSidebar();
    if (S.genLineId && S.genPtsId &&
        S.imports.find(i => i.id === S.genLineId) && S.imports.find(i => i.id === S.genPtsId)) {
      S.cfg.sourceMode = "import";   // 线点套齐备自动切导入模式（生成弹层可随时换）
      S.useCustom = false;
      buildSidebar();
      computeDebounced();
    }
  } catch (e) { log("装载图层失败: " + e, "err"); }
}

async function pickDem() {
  const p = await invoke("dlg_open", { title: "选择 DEM 栅格", filterName: "GeoTIFF", filterExt: "*.tif;*.tiff" });
  if (!p) return;
  S.dem.path = p;
  S.dem.meta = null;
  buildSidebar();
  return loadBase(false);   // 选完 DEM 即刻载入渲染地图（不依赖土壤图，支持仅凭 DEM 与断面线自由出图）
}
/* 装载底图：DEM 必选，土壤图可选（reloadSoil = true 且已选土壤图时重新装载），随后渲染地图 */
async function loadBase(reloadSoil = true) {
  if (!S.dem.path) return log("请先选择 DEM 高程文件", "err");
  try {
    if (S.soil.path && S.soil.layer && (reloadSoil || !S.soil.meta)) await useLayerNow("soil");
    S.dem.meta = await invoke("use_dem", { path: S.dem.path });
    log(`底图已载入：DEM ${S.dem.meta.xsize}×${S.dem.meta.ysize} · EPSG:${S.dem.meta.epsg ?? "?"}${S.soil.meta ? "" : "（未载土壤图 · 纯 DEM 自由出图模式）"}`);
    buildSidebar();
    refreshMap();
  } catch (e) { log("底图载入失败: " + e, "err"); }
}

/* ---------------- 计算请求 ---------------- */
function buildReq() {
  const c = S.cfg;
  return {
    use_custom: !!S.useCustom,
    no_points: !S.useCustom && !S.genPtsId,
    code_scheme: c.codeScheme || "province",
    color_level: c.colorLevel || "tz",
    sample_interval_m: +c.sampleStep || 20,
    extend_m: +c.extendsM || 0,
    smooth_tol_m: c.smoothAuto === false ? Math.max(0, +c.smoothTol || 0) : null,   // null = 自动（2×采样间距）
    orientation: c.orientation,
    ve: c.veAuto ? null : +c.ve || null,
    line_index: +c.lineIndex || 0,
    point_name_field: c.ptNameField,
    point_no_field: c.ptNoField,
    point_filter: {
      mode: c.filterMode,
      field: c.filterField,
      value: c.filterValue,
      max_dist_m: +c.filterDist || 600,
    },
    zones: c.zones.filter(z => z.elev).map(z => ({ elev: +z.elev, name: z.name, color_key: z.key })),
    // 自绘模式：点已由 set_custom_points 全量提交（吸附/增减即时生效），
    // 不再叠加表格 override（避免后端按旧 no 过滤/补回造成点数不同步）
    points_override: S.useCustom ? [] : S.table.map(r => ({
      no: r.no, name: r.name, elev: r.elev, ch_km: r.ch,
      code: r.code, tz: r.tz, ts: r.ts, yl: r.yl, tl: r.tl,
      admin: r.admin, lith: r.lith, geo: r.geo || "", color: "",
      ch_manual: !!r.chManual, code_manual: !!r.codeManual,
    })),
  };
}

async function compute(manual = false) {
  const baseReady = !!S.dem.meta;
  if (baseReady && S.cfg.sourceMode !== "import") S.useCustom = true;    // draw 模式始终自绘
  if (baseReady && S.cfg.sourceMode === "import") S.useCustom = false;   // import 模式用文件
  const ready = baseReady && (S.useCustom || !!S.line.meta);
  if (!ready) {
    if (manual) log(baseReady
      ? (S.cfg.sourceMode === "import"
        ? "请先在「导入的线、点文件」卡片导入断面线"
        : `断面「${currentProfile().name}」还没有画线：请在地图上画断面线后再生成`)
      : "请先在「数据」卡片装载 DEM 高程文件", "err");
    return;
  }
  // ---- 数据源指纹：源切换（自绘↔导入、换断面、换图层/字段）即失效旧表格 ----
  // 否则旧表作为 points_override 会篡改/丢弃新源的同号点（耦合缺陷根源）
  const c2 = S.cfg;
  const srcKey = S.useCustom
    ? `custom|${S.activeProfile}`
    : `file|${S.line.path}|${S.line.layer}|${c2.lineIndex}|${S.genPtsId || ""}|${S.points.path}|${S.points.layer}|${c2.ptNoField}|${c2.ptNameField}|${c2.filterMode}|${c2.filterField}|${c2.filterValue}|${c2.filterDist}`;
  const srcChanged = S.__srcKey !== undefined && S.__srcKey !== srcKey;
  S.__srcKey = srcKey;
  if (srcChanged) {
    S.table = [];
    S.cfg.elevEdits = [];
    if (manual) log("数据源已切换：断面点表格按新源重建");
  }
  try {
    const res = await invoke("compute_section", { req: buildReq() });
    // 定向翻转同步镜像：当 res.flip 相对上次结果翻转时，同步镜像格宽、合并段与装饰要素坐标，防止表层色带与表格左右倒置
    const flipChanged = !srcChanged && S.__lastFlip !== undefined && S.__lastFlip !== !!res.flip;
    S.__lastFlip = !!res.flip;
    if (flipChanged) {
      const tot = +res.total_km || 0;
      if (Array.isArray(S.cfg.boundsOverride) && S.cfg.boundsOverride.length >= 2) {
        S.cfg.boundsOverride = S.cfg.boundsOverride.slice().reverse().map(v => +(tot - v).toFixed(4));
      }
      if (S.cfg.rowBands) {
        Object.keys(S.cfg.rowBands).forEach(k => {
          const arr = S.cfg.rowBands[k];
          if (Array.isArray(arr) && arr.length) {
            S.cfg.rowBands[k] = arr.slice().reverse().map(sg => ({
              ...sg,
              a: Math.max(0, +(tot - (sg.b ?? tot)).toFixed(4)),
              b: Math.min(tot, +(tot - (sg.a ?? 0)).toFixed(4)),
              nos: Array.isArray(sg.nos) ? sg.nos.slice().reverse() : sg.nos,
            }));
          }
        });
      }
      const d = S.cfg.deco;
      if (d && tot > 0) {
        const mirSpan = (o, ka, kb) => { const a = tot - o[kb], b = tot - o[ka]; o[ka] = +Math.max(0, a).toFixed(3); o[kb] = +Math.min(tot, b).toFixed(3); };
        (d.rivers || []).forEach(r => mirSpan(r, "km0", "km1"));
        (d.reservoirs || []).forEach(r => { mirSpan(r, "km0", "km1"); if (r.dam === "left") r.dam = "right"; else if (r.dam === "right") r.dam = "left"; });
        (d.veg || []).forEach(v => mirSpan(v, "a_km", "b_km"));
        (d.peaks || []).forEach(pk => { pk.km = +Math.max(0, Math.min(tot, tot - pk.km)).toFixed(2); });
        (d.faults || []).forEach(ft => { ft.km = +Math.max(0, Math.min(tot, tot - ft.km)).toFixed(2); if (ft.dip != null) ft.dip = -ft.dip; });
        d.bnd = {};
      }
      if (Array.isArray(S.cfg.elevEdits) && S.cfg.elevEdits.length && tot > 0) {
        S.cfg.elevEdits = S.cfg.elevEdits.map(ed => ({ ...ed, km: +Math.max(0, Math.min(tot, tot - ed.km)).toFixed(4) }));
      }
      S.cfg.labelOffsets = null;
    }
    S.result = res;
    mergeTable(res);
    // 自绘模式：表格人工编辑行（manual）属性回填计算结果（按当前 colorLevel 同步编号与色带）
    if (S.useCustom) {
      const lv = S.cfg.colorLevel || "tz";
      const tblB = S.cfg.codeScheme === "county" && S.builtinCounty ? S.builtinCounty : S.builtin;
      S.table.forEach(row => {
        if (!row || !row.manual) return;
        const noS = String(row.no);
        const pR = res.points.find(q => String(q.no) === noS);
        const sgR = res.segments.find(q => String(q.no) === noS);
        for (const f of ["name", "tz", "ts", "yl", "tl", "geo", "admin", "lith"]) {
          const v = row[f];
          if (v != null && v !== "") {
            if (pR && f in pR) pR[f] = v;
            if (sgR && f in sgR) sgR[f] = v;
          }
        }
        if (row.codeManual && row.code != null && row.code !== "") {
          if (pR) pR.code = row.code;
          if (sgR) sgR.code = row.code;
        }
        if (pR && row.elev != null && row.elev !== "") pR.elev = row.elev;
        if (sgR && (sgR.tz || sgR.ts || sgR.yl || sgR.tl)) {
          if (!row.codeManual || !row.code) {
            const keyVal = sgR[lv];
            const rec = keyVal ? (tblB.codes || []).find(r2 => r2[lv] === keyVal) : null;
            const cd = rec ? levelRecCode(rec, lv) : "";
            if (cd) { sgR.code = cd; if (pR) pR.code = cd; row.code = cd; }
          }
          const col = levelColorOf(tblB, lv, sgR.tz, sgR.ts, sgR.yl, sgR.tl);
          if (col) { sgR.color = col; if (pR) pR.color = col; }
        }
      });
    }
    renderFigure(res);
    // 默认开启跨格合并的行：首次生成（渲染上下文就绪后）自动初始化分段；已有分段仅刷新文字
    let bandInit = false;
    if (!S.cfg.rowBands) S.cfg.rowBands = {};
    S.cfg.rows.forEach(r => {
      if (r.band && !S.cfg.rowBands[r.key]) {
        const sg = initBandSegs(r);
        if (sg) { S.cfg.rowBands[r.key] = sg; bandInit = true; }
      }
    });
    // 保护自由编辑成果：含用户自定义文字/颜色或自定义行的 band 分段，只要覆盖当前总长就锁定保留；
    // 未自定义过的行在点集结构变化时自动按新格重建
    const nosNow = new Set(res.points.map(q => String(q.no)));
    Object.keys(S.cfg.rowBands).forEach(key => {
      const arr = S.cfg.rowBands[key];
      if (!Array.isArray(arr) || !arr.length) return;
      const rw = S.cfg.rows.find(r => r.key === key);
      const validGeom = bandSegsValid(arr, res.total_km);
      const userLocked = !srcChanged && validGeom && ((rw && rw.custom) || arr.some(sg => sg.edited || sg.colorManual));
      if (userLocked) return;
      const bandNos = new Set();
      let hasInvalidNo = false;
      arr.forEach(sg => {
        const list = Array.isArray(sg.nos) && sg.nos.length ? sg.nos : (sg.no != null ? [sg.no] : []);
        list.forEach(n => {
          const ns = String(n);
          if (ns === "0") return;
          bandNos.add(ns);
          if (!nosNow.has(ns)) hasInvalidNo = true;
        });
      });
      const missingPt = bandNos.size > 0 && res.points.some(q => !bandNos.has(String(q.no)));
      const stale = srcChanged || hasInvalidNo || missingPt || !validGeom;
      if (stale) {
        if (rw && rw.band) {
          const sg = initBandSegs(rw);
          if (sg) { S.cfg.rowBands[key] = sg; bandInit = true; }
        }
      }
    });
    Object.keys(S.cfg.rowBands).forEach(refreshBandTexts);   // band 段文字跟随表格/推导刷新
    if (bandInit) renderFigure(res);
    $("previewEmpty").style.display = "none";
    statusRight(`断面 ${res.total_km.toFixed(2)} km · ${res.sample_count} 采样点 · ${res.points.length} 断面点 · VE ×${res.ve}`);
    if (manual) log(`断面计算完成：${res.total_km.toFixed(2)}km，方位 ${res.wind}${res.azimuth.toFixed(0)}°${res.flip ? "（已翻转）" : ""}`);
    renderPointsTable();
    reviewRefresh();   // 地图断面核对中：编号位置/信息卡随结果同步
    if (manual) {
      REVIEW.last = null;   // 重新生成后首次返回地图先看全断面（之后记住核对进度）
      openFigModal();
      buildSidebar();
    }
  } catch (e) {
    log("计算失败: " + e, "err");
  }
}
const computeDebounced = debounce(() => compute(false), 420);

/* 用计算结果同步表格（保留人工修改/删除；新增数据点追加） */
function mergeTable(res) {
  // 同步语义：以计算结果为基准——新增点追加、消失点删除（换断面/换来源后表格不残留旧点）；
  // 已存在的行保留（含人工编辑），并刷新数据侧字段（里程/海拔）
  const byNo = new Map(S.table.map(r => [String(r.no), r]));
  const next = [];
  for (const p of res.points) {
    const old = byNo.get(String(p.no));
    if (old && old.manual) {
      // 人工编辑行：刷新里程与未手工修改的海拔，并在切换层级/编码方案清空旧编号后自动回填新编号
      old.ch = +p.ch_km.toFixed(3);
      if (!old.elevManual) old.elev = +p.elev.toFixed(1);
      if (!old.codeManual || !old.code) old.code = p.code;
      next.push(old);
    } else if (old) {
      // 数据行：全量刷新（换断面后同名号是新点——名字/土种等一律以新结果为准）
      old.name = p.name;
      old.ch = +p.ch_km.toFixed(3);
      old.elev = +p.elev.toFixed(1);
      old.code = p.code; old.tz = p.tz; old.ts = p.ts; old.yl = p.yl; old.tl = p.tl;
      old.geo = p.geo || ""; old.profile = p.profile || "";
      old.admin = p.admin || ""; old.lith = p.lith || "";
      next.push(old);
    } else {
      next.push({
        no: p.no, name: p.name, ch: +p.ch_km.toFixed(3), elev: +p.elev.toFixed(1),
        code: p.code, tz: p.tz, ts: p.ts, yl: p.yl, tl: p.tl,
        geo: (p.geo || ""), profile: (p.profile || ""),
        admin: p.admin || "", lith: p.lith || "", manual: false, deleted: false,
      });
    }
  }
  S.table = next;
  S.table.sort((a, b) => a.ch - b.ch);
}

/* ---------------- 字段自动匹配：按别名自动选择土壤/行政区/母质字段 ---------------- */
const FIELD_AUTO = {
  soilTL: ["土类", "TL", "土壤类型", "土类名称"],
  soilYL: ["亚类", "YL", "亚类名称"],
  soilTS: ["土属", "TS", "土属名称"],
  soilTZ: ["土种", "TZ", "土种名称", "土名"],
  soilAdmin: ["乡镇", "XZQMC", "行政区", "行政区划", "县乡村", "XZ", "XZMC"],
  soilLith: ["母岩", "母质", "母岩母质", "母质名称", "MZMC", "成土母质", "母岩类型"],
  soilGEO: ["地貌", "地貌类型", "地貌名称", "GEO", "DM", "DMLX", "地貌部位"],
};
function autoMatchFields(onlyMissing = false) {
  const c = S.cfg;
  // 字段表：装载前用打开文件时取到的图层字段表（选好图层就有了），装载后用返回的字段表。
  // onlyMissing=true 时仅补全尚未映射的空字段，绝不覆写用户已手工指定的字段
  const ly = (S.soil.layers || []).find(l => l.name === S.soil.layer);
  const fields = (ly && ly.fields) || (S.soil.meta && S.soil.meta.fields) || [];
  const pick = (alts) => alts.find(a => fields.includes(a)) || "";
  for (const k of Object.keys(FIELD_AUTO)) {
    if (!onlyMissing || !c[k]) c[k] = pick(FIELD_AUTO[k]);
  }
}

/* ---------------- 图层面板（QGIS Contents 风格） ---------------- */
function initLayerList() {
  // 初始仅影像底图；DEM/土壤图在装载后按需加入（ensureBaseLayerItems），
  // 断面/导入套在创建时加入——新图层一律插到列表顶部（QGIS 惯例：列表顶 = 地图顶层）
  if (!S.layerList.find(x => x.kind === "base")) {
    S.layerList.unshift({ id: "ly-base", kind: "base", name: "天地图影像", visible: true, fixed: true });
  }
  // 有线/点的断面（启动/打开项目）恢复为图层项；空断面不占图层
  for (const pr of S.profiles) {
    if ((pr.drawLine.length || pr.drawPts.length) && !S.layerList.find(x => x.kind === "prof" && x.profileId === pr.id)) {
      S.layerList.unshift({ id: "lyp-" + pr.id, kind: "prof", name: `${pr.name}（线/点）`, visible: true, fixed: false, profileId: pr.id, style: pr.style || { color: "#ffd400", width: 2.4, size: 6 } });
    }
  }
}
/* 地图模式与工具条同步：单选框 → S.map.mode → 工具条按模式显示工具 → 光标 */
function applyMapMode() {
  const r = document.querySelector('input[name=mapmode]:checked');
  S.map.mode = r ? r.value : "view";
  const tb = $("mapToolbar");
  if (tb) tb.dataset.mode = S.map.mode;
  const cv = ML && ML.map && ML.map.getCanvas();
  if (cv) cv.style.cursor = (S.map.mode === "view" || S.map.mode === "identify") ? "" : "crosshair";
  updateDrawPreview(null);
}
/* 侧栏「断面」卡片统计实时刷新（不重建整个侧栏，避免闪烁/丢焦点） */
function updateProfileStat() {
  const pr = currentProfile();
  const el = $("profStat");
  if (el) el.innerHTML = `线 ${pr.drawLine.length} 顶点 · 点 ${pr.drawPts.length} 个<span title="在地图工具条选择「画断面线」「布点」绘制，归属当前断面">${ic("info", "sm")}</span>`;
}
/* 「完成」：结束画线/布点编辑，保存到当前断面并刷新侧栏统计 */
function finishDrawing() {
  const pr = currentProfile();
  S.map.drawing = false;
  const v = document.querySelector('input[name=mapmode][value=view]');
  if (v) v.checked = true;
  applyMapMode();
  syncMapToProfile();
  updateDrawSources();
  updateProfileStat();
  if (!pr.drawLine.length && !pr.drawPts.length) {
    $("mapStatus").textContent = "当前断面尚无绘制内容";
    log(`断面「${pr.name}」尚无线/点，无内容可保存`);
    return;
  }
  $("mapStatus").textContent = `「${pr.name}」编辑已保存：线 ${pr.drawLine.length} 顶点 · 点 ${pr.drawPts.length} 个`;
  log(`断面「${pr.name}」编辑完成并保存（线 ${pr.drawLine.length} 顶点 · 点 ${pr.drawPts.length} 个）`);
  markDirty(true);
}
/* 断面开始绘制时确保其图层项存在（置于顶部） */
function ensureProfileLayerItem(pr) {
  if (S.layerList.find(x => x.kind === "prof" && x.profileId === pr.id)) return;
  S.layerList.unshift({ id: "lyp-" + pr.id, kind: "prof", name: `${pr.name}（线/点）`, visible: true, fixed: false, profileId: pr.id, style: pr.style || { color: "#ffd400", width: 2.4, size: 6 } });
  if (ML && S.map.ov) { ensureDynamicSource(S.layerList[0]); bindProfilePtEvents(); applyLayerOrder(); }
  renderLayerPanel();
}
/* DEM/土壤图装载后加入图层列表（顶部）；未装载不出现 */
function ensureBaseLayerItems() {
  let added = false;
  if (S.dem.meta && !S.layerList.find(x => x.kind === "dem")) {
    S.layerList.unshift({ id: "ly-dem", kind: "dem", name: "DEM 高程", visible: true, fixed: false });
    added = true;
  }
  if (S.soil.meta && !S.layerList.find(x => x.kind === "soil")) {
    S.layerList.unshift({ id: "ly-soil", kind: "soil", name: "土壤类型图", visible: true, fixed: false });
    added = true;
  }
  if (added) applyLayerOrder();
}
/* 渲染顺序引擎：图层列表顶 = 地图最上层（QGIS 惯例）。
 * moveLayer(id) 把层移到最顶：按期望自顶向下序列逆序处理，最终序列首在顶 */
function applyLayerOrder() {
  const ml = ML;
  if (!ml || !ml.map.getLayer) return;
  const map = ml.map;
  // layerMapIds 返回自底向上顺序；列表顶 = 地图顶层（QGIS 惯例）。
  // 期望自顶向下序列 = 每组内反转、组间按列表正序；逆序逐个 moveLayer(id)（移到最顶）
  const seq = [];
  for (const it of S.layerList) {
    seq.push(...layerMapIds(it).slice().reverse());
  }
  for (let i = seq.length - 1; i >= 0; i--) {
    if (map.getLayer(seq[i])) map.moveLayer(seq[i]);
  }
  // 工具层（断面核对叠加层、测距、画线/布点实时反馈层）不属于图层数据，永远置顶，避免被影像/DEM 盖住
  for (const tl of [...SEC_LAYERS, "meas-line", "meas-prev", "meas-pts", "draw-prev", "draw-verts", "draw-vert0", "draw-snap"]) {
    if (map.getLayer(tl)) map.moveLayer(tl);
  }
}
function layerMapIds(it) {
  if (it.kind === "prof") return ["pl-" + it.profileId, "pp-" + it.profileId];
  if (it.kind === "imp") return [(it.sub === "line" ? "il-" : "ip-") + it.impId];
  if (it.kind === "base") return ["tdt-img-l", "tdt-cia-l"];
  if (it.kind === "dem") return ["dem-l"];
  return ["soil-fill", "soil-line"];
}
function layerColorOf(it) {
  const st = it.style || {};
  if (it.kind === "prof") return st.color || "#ffd400";
  if (it.kind === "imp") return st.color || (it.sub === "line" ? "#d40000" : "#1a1a1a");
  return { base: "#8a8f98", dem: "#5c8c3e", soil: "#c8b89a" }[it.kind] || "#888";
}
/* 图层行右侧的类型小字 */
function layerTypeOf(it) {
  if (it.kind === "base") return "在线";
  if (it.kind === "dem") return "栅格";
  if (it.kind === "soil") return S.soil.meta && S.soil.meta.count ? `面 · ${S.soil.meta.count}` : "面";
  if (it.kind === "prof") { const pr = S.profiles.find(p => p.id === it.profileId); return `线 · ${pr ? pr.drawPts.length : 0} 点`; }
  const im = S.imports.find(x => x.id === it.impId);
  return it.sub === "line" ? `线 · ${im ? (im.lines || []).length : 0} 条` : `点 · ${im ? (im.points || []).length : 0} 个`;
}
function renderLayerPanel() {
  const host = $("layerList");
  if (!host) return;
  initLayerList();
  const cnt = document.querySelector('#grpLayers .gcnt');
  if (cnt) cnt.textContent = S.layerList.length ? String(S.layerList.length) : "";
  host.innerHTML = S.layerList.map((it, i) => {
    const geo = it.kind === "prof" || it.kind === "imp";
    const st = it.style || {};
    const w = st.width || (it.sub === "line" || it.kind === "prof" ? 2.4 : 6);
    const s = st.size || 6;
    const chip = geo
      ? `<input type="color" class="ly-color" value="${layerColorOf(it)}" title="调整图层颜色"/>`
      : `<span class="ly-swatch" style="background:${layerColorOf(it)}" title="底图图层"></span>`;
    return `<div class="ly-row" data-lyid="${it.id}" data-i="${i}">
      <span class="gripd" title="拖动调整渲染顺序（列表顶部为地图最上层）">${ic("grip")}</span>
      <button type="button" class="ly-eye${it.visible ? " on" : ""}" data-lyact="eye" title="${it.visible ? "隐藏" : "显示"}">${ic(it.visible ? "eye" : "eyeoff")}</button>
      ${chip}
      <span class="ly-name" title="${esc(it.name)}">${esc(it.name)}</span>
      <span class="ly-type">${layerTypeOf(it)}</span>
      <span class="ly-acts">
        <button type="button" class="btn icon ghost sm" data-lyact="zoom" title="定位到图层">${ic("locate", "sm")}</button>
        <button type="button" class="btn icon ghost sm" data-lyact="more" title="更多">${ic("more", "sm")}</button>
      </span>
    </div>${geo ? `<div class="ly-style" id="lysty-${it.id}" data-lyid="${it.id}" style="display:none">
      ${it.kind === "prof" || it.sub === "line" ? `<label>线宽 <input type="number" class="ly-w" min="0.5" max="12" step="0.2" value="${w}"/></label>` : ""}
      ${it.kind === "prof" || it.sub === "pts" ? `<label>点大小 <input type="number" class="ly-s" min="2" max="20" step="1" value="${s}"/></label>` : ""}
    </div>` : ""}`;
  }).join("");
  host.querySelectorAll(".ly-color").forEach(inp => inp.oninput = () => setLayerStyle(inp.closest(".ly-row").dataset.lyid, { color: inp.value }));
  host.querySelectorAll(".ly-w").forEach(inp => inp.onchange = () => setLayerStyle(inp.closest(".ly-style").dataset.lyid, { width: +inp.value }));
  host.querySelectorAll(".ly-s").forEach(inp => inp.onchange = () => setLayerStyle(inp.closest(".ly-style").dataset.lyid, { size: +inp.value }));
  // 行内操作：平时不占视觉重量，悬停才出现；重命名 / 样式 / 移除收进「更多」菜单
  host.querySelectorAll("button[data-lyact]").forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const id = btn.closest(".ly-row").dataset.lyid;
    const it = S.layerList.find(x => x.id === id);
    if (!it) return;
    const act = btn.dataset.lyact;
    if (act === "eye") setLayerVisible(id, !it.visible);
    else if (act === "zoom") zoomToLayer(id);
    else if (act === "more") {
      const geo = it.kind === "prof" || it.kind === "imp";
      openMenu(btn, [
        { icon: "pencil", label: "重命名…", onClick: async () => { const n = await uiPrompt({ title: "重命名图层", label: "名称", value: it.name }); if (n) { it.name = n; renderLayerPanel(); } } },
        ...(geo ? [{ icon: "sliders", label: "样式…", sub: "线宽 / 点大小", onClick: () => { const s2 = $("lysty-" + id); if (s2) s2.style.display = s2.style.display === "none" ? "" : "none"; } }] : []),
        ...(geo ? [{ sep: true }, { icon: "trash", label: "移除图层", danger: true, onClick: () => removeLayerItem(id) }] : []),
      ]);
    }
  });
  // 拖动排序（QGIS 风格）：列表顺序 = 渲染顺序
  bindDragSort(host, ".ly-row", (from, to) => {
    const [it] = S.layerList.splice(from, 1);
    S.layerList.splice(to, 0, it);
    rebuildDynamicLayers();
    renderLayerPanel();
  });
}
function setLayerVisible(id, vis) {
  const it = S.layerList.find(x => x.id === id);
  if (!it) return;
  it.visible = vis;
  // 同步侧栏眼睛按钮状态（避免只改地图、图标停在旧状态）
  const eye = document.querySelector(`#layerList .ly-row[data-lyid="${id}"] .ly-eye`);
  if (eye) {
    eye.classList.toggle("on", vis);
    eye.title = vis ? "隐藏" : "显示";
    eye.innerHTML = ic(vis ? "eye" : "eyeoff");
  }
  const ml = ML;
  if (!ml || !ml.map.getLayer) return;
  const map = ml.map, vs = vis ? "visible" : "none";
  layerMapIds(it).forEach(l => map.getLayer(l) && map.setLayoutProperty(l, "visibility", vs));
  if (it.kind === "dem") { const el = $("elevLegend"); if (el) el.style.display = vis ? "block" : "none"; }
  if (REVIEW.on) renderReviewBar();   // 浮动条上的土壤图 / DEM 开关与面板同步
}
function setLayerStyle(id, st) {
  const it = S.layerList.find(x => x.id === id);
  if (!it) return;
  it.style = Object.assign({}, it.style || {}, st);
  if (it.kind === "prof") { const pr = S.profiles.find(x => x.id === it.profileId); if (pr) pr.style = it.style; }
  if (it.kind === "imp") { const im = S.imports.find(x => x.id === it.impId); if (im) im.style = it.style; }
  applyLayerStyle(it);
}
function applyLayerStyle(it) {
  const ml = ML;
  if (!ml || !ml.map.getLayer) return;
  const map = ml.map;
  const paint = (l, p, v) => map.getLayer(l) && map.setPaintProperty(l, p, v);
  const st = it.style || {};
  if (it.kind === "prof") {
    paint("pl-" + it.profileId, "line-color", layerColorOf(it));
    paint("pl-" + it.profileId, "line-width", st.width || 2.4);
    paint("pp-" + it.profileId, "circle-color", layerColorOf(it));
    paint("pp-" + it.profileId, "circle-radius", st.size || 6);
  } else if (it.kind === "imp") {
    if (it.sub === "line") { paint("il-" + it.impId, "line-color", layerColorOf(it)); paint("il-" + it.impId, "line-width", st.width || 2.4); }
    else { paint("ip-" + it.impId, "circle-color", layerColorOf(it)); paint("ip-" + it.impId, "circle-radius", st.size || 6); }
  }
}
/* 确保某动态图层项的地图源/层存在（源 id 与层 id 同名） */
function ensureDynamicSource(it) {
  const ml = ML;
  if (!ml || !ml.map.getSource) return;
  const map = ml.map;
  for (const lid of layerMapIds(it)) {
    if (map.getSource(lid)) continue;
    const isLine = lid.startsWith("pl") || lid.startsWith("il");
    if (isLine) {
      map.addSource(lid, { type: "geojson", data: emptyFC() });
      map.addLayer({ id: lid, type: "line", source: lid, paint: { "line-color": layerColorOf(it), "line-width": (it.style && it.style.width) || 2.4 } });
    } else {
      map.addSource(lid, { type: "geojson", data: emptyFC() });
      map.addLayer({ id: lid, type: "circle", source: lid, paint: { "circle-radius": (it.style && it.style.size) || 6, "circle-color": layerColorOf(it), "circle-stroke-color": "#fff", "circle-stroke-width": 1 } });
    }
    if (!it.visible) map.setLayoutProperty(lid, "visibility", "none");
  }
}
function rebuildDynamicLayers() {
  const ml = ML;
  if (!ml || !ml.map.getSource) return;
  const map = ml.map;
  const dyn = S.layerList.filter(x => x.kind === "prof" || x.kind === "imp");
  const ids = dyn.map(layerMapIds).flat();
  ids.forEach(l => map.getLayer(l) && map.removeLayer(l));
  ids.forEach(l => map.getSource(l) && map.removeSource(l));
  dyn.forEach(ensureDynamicSource);
  updateDrawSources();
  dyn.forEach(applyLayerStyle);
  applyLayerOrder();   // 列表顶 = 地图顶层
}
function zoomToLayer(id) {
  const it = S.layerList.find(x => x.id === id);
  if (!it || !ML) return;
  let pts = [];
  if (it.kind === "prof") { const pr = S.profiles.find(x => x.id === it.profileId); pts = pr ? [...pr.drawLine, ...pr.drawPts.map(p => [p[0], p[1]])] : []; }
  else if (it.kind === "imp") { const im = S.imports.find(x => x.id === it.impId); pts = im ? ((im.lines || []).flat().concat(im.points || [])) : []; }
  else if ((it.kind === "soil" || it.kind === "dem") && S.map.ov && S.map.ov.bounds) {
    const bb = (it.kind === "dem" && S.map.ov.demBounds) || S.map.ov.bounds;
    pts = [[bb[0], bb[1]], [bb[2], bb[3]]];
  }
  if (!pts.length) return;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const lo = Math.min(...xs), hi = Math.max(...xs), la = Math.min(...ys), ha = Math.max(...ys);
  if (isFinite(lo) && isFinite(la)) ML.map.fitBounds([[lo, la], [hi, ha]], { padding: 30 });
}
async function removeLayerItem(id) {
  const it = S.layerList.find(x => x.id === id);
  if (!it || it.fixed) return;
  // 不可撤销的操作：确认对话框说清后果
  const tip = it.kind === "prof" ? "这个断面会一起删除，它上面画的线 / 点将丢失。"
    : it.kind === "imp" ? "需要时可重新导入这个文件。" : "需要时可重新装载。";
  if (!await uiConfirm({ title: `移除图层「${it.name}」？`, body: `<p>${esc(tip)}</p>`, ok: "移除", danger: true })) return;
  const ml = ML;
  if (ml && ml.map.getLayer) {
    layerMapIds(it).forEach(l => ml.map.getLayer(l) && ml.map.removeLayer(l));
    layerMapIds(it).forEach(l => ml.map.getSource(l) && ml.map.removeSource(l));
  }
  S.layerList = S.layerList.filter(x => x.id !== id);
  if (it.kind === "prof") {
    const pr = S.profiles.find(x => x.id === it.profileId);
    if (pr && S.profiles.length > 1) {
      S.profiles = S.profiles.filter(x => x.id !== pr.id);
      if (S.activeProfile === pr.id) { S.activeProfile = S.profiles[0].id; syncProfileToMap(); }
    } else if (pr) {
      pr.drawLine = []; pr.drawPts = [];
      syncProfileToMap();
      invoke("clear_custom").catch(() => {});
    }
  } else if (it.kind === "imp") {
    S.imports = S.imports.filter(x => x.id !== it.impId);
    if (S.genLineId === it.impId) S.genLineId = "";
    if (S.genPtsId === it.impId) S.genPtsId = "";
  }
  buildSidebar();
  log(`已移除图层「${it.name}」`);
}
/* 已装载导入套列表（「导入的线、点文件」卡片内，点击设置生成用套） */
function renderImpList() {
  const host = $("impList");
  if (!host) return;
  if (!S.imports.length) { host.innerHTML = '<div class="mini" style="text-align:center;padding:6px 0 2px;color:var(--text3)">还没有导入断面线或断面点文件</div>'; return; }
  host.innerHTML = S.imports.map(im => {
    const gen = (im.kind === "line" ? S.genLineId : S.genPtsId) === im.id;
    const n = im.kind === "line" ? (im.lines || []).length : (im.points || []).length;
    return `<div class="imp-row${gen ? " sel" : ""}" data-iid="${im.id}" title="点击设为生成用的${im.kind === "line" ? "断面线" : "断面点"}">
      ${ic(/\.gdb$/i.test(im.path || "") ? "gdb" : "file", "sm")}
      <span class="ly-name">${esc(im.name)}</span>${gen ? "<b class=\"gen-tag\">生成用</b>" : ""}
      <span class="ly-type">${im.kind === "line" ? "线" : "点"} · ${n} ${im.kind === "line" ? "条" : "个"}</span>
      <span class="ly-acts">
        <button type="button" class="btn icon ghost sm" data-iact="cfg" title="生成设置：线要素 / 点字段 / 筛选">${ic("sliders", "sm")}</button>
        <button type="button" class="btn icon ghost sm danger" data-iact="rm" title="移除">${ic("trash", "sm")}</button>
      </span>
    </div>`;
  }).join("");
  host.querySelectorAll(".imp-row").forEach(r => r.onclick = async () => {
    const im = S.imports.find(x => x.id === r.dataset.iid);
    if (!im) return;
    if (im.kind === "line") {
      S.genLineId = im.id;
      try {
        S.line.path = im.path; S.line.layer = im.layer;
        S.line.meta = await invoke("use_line", { path: im.path, layer: im.layer });
        if (im.config && im.config.lineIndex != null) S.cfg.lineIndex = im.config.lineIndex;
      } catch (e) { log("切换断面线失败: " + e, "err"); }
    } else {
      S.genPtsId = im.id;
      try {
        S.points.path = im.path; S.points.layer = im.layer;
        S.points.meta = await invoke("use_points", { path: im.path, layer: im.layer });
        if (im.config) {
          if (im.config.noField != null) S.cfg.ptNoField = im.config.noField;
          if (im.config.nameField != null) S.cfg.ptNameField = im.config.nameField;
          if (im.config.filterMode) S.cfg.filterMode = im.config.filterMode;
          if (im.config.filterField != null) S.cfg.filterField = im.config.filterField;
          if (im.config.filterValue != null) S.cfg.filterValue = im.config.filterValue;
          if (im.config.filterDist != null) S.cfg.filterDist = im.config.filterDist;
        }
      } catch (e) { log("切换断面点失败: " + e, "err"); }
    }
    buildSidebar();
    if (S.cfg.sourceMode === "import" && S.line.meta && S.points.meta) computeDebounced();
  });
  host.querySelectorAll("button[data-iact]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const im = S.imports.find(x => x.id === b.closest(".imp-row").dataset.iid);
    if (!im) return;
    if (b.dataset.iact === "cfg") { const d = $("advImpConf"); if (d) d.open = true; }
    else removeLayerItem(im.id);
  });
}

/* ---------------- 侧栏 ---------------- */
function group(title, bodyHtml, open = true, id = "", ok = null, head = "", cnt = "") {
  // 折叠状态记忆：用户手动展开/折叠后，重建侧栏（导入图层等）不重置
  S.__grp = S.__grp || {};
  const closed = Object.prototype.hasOwnProperty.call(S.__grp, title) ? S.__grp[title] : !open;
  // ok：就绪状态点（null=该组无状态语义，不显示）；head：卡片头右侧的操作按钮；cnt：标题旁计数
  const state = ok == null ? "" : `<span class="gstate ${ok ? "on" : ""}" title="${ok ? "已就绪" : "待配置"}"></span>`;
  const cntHtml = cnt !== "" && cnt != null ? `<span class="gcnt">${esc(cnt)}</span>` : "";
  return `<section class="group ${closed ? "closed" : ""}" data-g="${esc(title)}" ${id ? `id="${id}"` : ""}>
    <div class="ghead"><span class="gtitle">${esc(title)}</span>${cntHtml}<span class="gact">${head}</span>${state}<span class="arrow"></span></div>
    <div class="gbody">${bodyHtml}</div></section>`;
}
function selectHtml(id, options, cur) {
  return `<select id="${id}">${options.map(o =>
    `<option value="${esc(o.v)}" ${o.v === cur ? "selected" : ""}>${esc(o.t)}</option>`).join("")}</select>`;
}

function buildSidebar() {
  const c = S.cfg;
  const layerSel = (kind) => {
    const src = S[kind];
    const opts = [{ v: "", t: "— 选择图层 —" }, ...src.layers.map(l => ({ v: l.name, t: `${l.name} (${l.count})` }))];
    return selectHtml(`sel-${kind}-layer`, opts, src.layer);
  };
  const fopts = (meta, cur) => [{ v: "", t: "（无）" }, ...(meta?.fields || []).map(f => ({ v: f, t: f }))];

  const baseReady = !!S.dem.meta;
  const pr0 = S.profiles.find(x => x.id === S.activeProfile) || S.profiles[0];
  const lineOk = pr0.drawLine.length >= 2;
  const impOk = !!S.line.meta;
  const shortName = (p) => p ? p.split(/[\\/]/).pop() : "";
  const icoFile = (p) => ic(/\.gdb$/i.test(p || "") ? "gdb" : "file", "sm");
  const fldAuto = [["soilTL", "土类"], ["soilYL", "亚类"], ["soilTS", "土属"], ["soilTZ", "土种"], ["soilAdmin", "行政区"], ["soilLith", "母岩母质"], ["soilGEO", "地貌类型"]];
  const fldHit = fldAuto.filter(([k]) => c[k]).length;
  /* 「数据」卡片：DEM 必选，土壤图可选（仅载 DEM 也可凭断面线直接出海拔图并自由编辑表格/色带） */
  const soilTitle = esc(S.soil.path) + (S.soil.layer ? " · 图层 " + S.soil.layer : "");
  const demTitle = esc(S.dem.path) + (S.dem.meta ? ` · ${S.dem.meta.xsize}×${S.dem.meta.ysize} · ${S.dem.meta.emin.toFixed(0)}~${S.dem.meta.emax.toFixed(0)} m` : "");
  const canLoad = !baseReady && S.dem.path;
  const showSoilLayerSel = S.soil.layers.length > 1 || (S.soil.layers.length === 1 && !S.soil.meta);
  const dataHtml = `
      <div class="ds-row"><span class="ds-name">土壤图</span>
        <span class="chipfile${S.soil.meta ? " ok" : ""}" title="${soilTitle}">${icoFile(S.soil.path)}${S.soil.path ? esc(shortName(S.soil.path)) : "可选（未载）"}<span class="sub">${S.soil.layer ? "· " + esc(S.soil.layer) : ""}</span></span>
        <button type="button" class="btn sm ghost" id="btnSoilReplace" title="更换土壤图或重新载入">${ic("swap", "sm")}更换${ic("chevd", "sm")}</button></div>
      ${showSoilLayerSel ? `<div class="row sub"><label>图层</label><span class="fill">${layerSel("soil")}</span></div>` : ""}
      <div class="ds-stat${S.soil.meta ? " ok" : ""}">${S.soil.meta ? `${S.soil.meta.count} 图斑 · EPSG:${S.soil.meta.epsg ?? "?"} · 已装载` : (S.soil.path ? "选好图层后自动装载" : "可选 · 不载也可仅用 DEM+断面线自由出图")}</div>
      <div class="ds-row"><span class="ds-name">DEM</span>
        <span class="chipfile${S.dem.meta ? " ok" : ""}" title="${demTitle}">${ic("file", "sm")}${S.dem.path ? esc(shortName(S.dem.path)) : "未选择"}</span>
        <button type="button" class="btn sm ghost" id="btnDemReplace" title="更换 DEM 文件">${ic("swap", "sm")}更换</button></div>
      <div class="ds-stat${S.dem.meta ? " ok" : ""}">${S.dem.meta ? `${S.dem.meta.xsize} × ${S.dem.meta.ysize} · ${S.dem.meta.emin.toFixed(0)}~${S.dem.meta.emax.toFixed(0)} m` : (S.dem.path ? "点击下方按钮载入" : "GeoTIFF 栅格（必需）")}</div>
      <div class="row sub" style="margin-top:4px"><label>字段映射</label><span class="mini">${fldHit ? `自动匹配 ${fldHit}/7` : "待匹配"}</span><span class="fill"></span><button type="button" class="btn sm ghost" id="btnFieldToggle">修改</button></div>
      <details class="adv" id="advSoilFields" title="土壤图属性字段映射（装载时自动匹配，可改）">
        <summary>字段映射<span class="adv-tag">${fldHit ? `已匹配 ${fldHit}/7` : "待设置"}</span></summary>
        ${fldAuto.map(([k, t]) => `<div class="row"><label>${t}</label><span class="fill">${selectHtml("sel-soil" + { soilTL: "TL", soilYL: "YL", soilTS: "TS", soilTZ: "TZ", soilAdmin: "AD", soilLith: "LI", soilGEO: "GE" }[k], fopts(S.soil.meta, c[k]), c[k])}</span></div>`).join("")}
      </details>
      <button type="button" class="btn sm primary" id="btnLoadBase" title="装载土壤图与 DEM，渲染地图"${canLoad ? ' style="width:100%;justify-content:center;margin-top:6px"' : ' style="display:none"'}>${ic("import", "sm")}载入并渲染地图</button>`;
  /* 「断面」卡片：断面列表（当前项高亮）+ 新建；行内悬停出现导出 / 删除 */
  const profRows = S.profiles.map(pr => `<div class="imp-row${pr.id === S.activeProfile ? " sel" : ""}" data-pid="${pr.id}" title="点击切换到这个断面（之后画线、布点都归属它）">
      ${ic("section", "sm")}<span class="ly-name">${esc(pr.name)}</span><span class="ly-type">${pr.drawPts.length} 点</span>
      <span class="ly-acts"><button type="button" class="btn icon ghost sm" data-pact="exp" title="导出断面线 / 点">${ic("export", "sm")}</button><button type="button" class="btn icon ghost sm danger" data-pact="del" title="删除断面"${S.profiles.length > 1 ? "" : " disabled"}>${ic("trash", "sm")}</button></span></div>`).join("");
  const profHtml = profRows + `<div class="ds-stat" id="profStat">线 ${pr0.drawLine.length} 顶点 · 点 ${pr0.drawPts.length} 个<span title="在地图工具条选择「画断面线」「布点」绘制，归属当前断面">${ic("info", "sm")}</span></div>
      <div class="mini" style="color:var(--text3);padding:4px 6px 0;line-height:1.5">在地图上画断面线、布点，或直接点右上角「生成断面图」。</div>`;
  /* 「导入的线、点文件」卡片：卡片头「导入」选文件；选好图层后点「导入」建套；生成设置收在折叠区 */
  const pend = (kind, label, bid) => S[kind].layers.length ? `<div class="ds-row"><span class="ds-name">${label}</span><span class="fill">${layerSel(kind)}</span>
        <button type="button" class="btn sm soft" id="${bid}" title="把所选图层导入为${label}套（可多套并存）">${ic("import", "sm")}导入</button></div>` : "";
  const impConf = `<details class="adv" id="advImpConf" title="生成设置：线要素 / 点字段 / 点筛选（用导入的线、点生成时生效）">
        <summary>生成设置<span class="adv-tag">${S.points.meta ? "已配置" : "待设置"}</span></summary>
        <div class="row" id="lineFeatSel"><label>线要素</label><span class="fill">${
          S.line.meta ? selectHtml("sel-linefeat",
            S.line.meta.lines.map(l => ({ v: l.index, t: `线${l.index + 1} ${l.label ? "· " + l.label : ""} (${l.len_km} km)` })), c.lineIndex) : '<span class="ds-file">待装载</span>'
        }</span></div>
        <div class="row"><label>编号字段</label><span class="fill">${selectHtml("sel-ptno", fopts(S.points.meta, c.ptNoField), c.ptNoField)}</span></div>
        <div class="row"><label>地名字段</label><span class="fill">${selectHtml("sel-ptname", fopts(S.points.meta, c.ptNameField), c.ptNameField)}</span></div>
        <div class="row"><label>点筛选</label>
          <label class="mini opt"><input type="radio" name="fmode" value="field" ${c.filterMode === "field" ? "checked" : ""}/> 按字段</label>
          <label class="mini opt"><input type="radio" name="fmode" value="all" ${c.filterMode === "all" ? "checked" : ""}/> 全部投影</label></div>
        <div class="row" id="fmodeFieldRow"><label>字段/值</label>
          <span class="fill">${selectHtml("sel-ffield", fopts(S.points.meta, c.filterField), c.filterField)}</span>
          <input type="text" id="fvalue" value="${esc(c.filterValue)}" style="width:80px" placeholder="值"/></div>
        <div class="row" id="fmodeAllRow" style="display:none"><label>距离 m</label>
          <input type="number" id="fdist" value="${c.filterDist}"/></div>
      </details>`;
  const impHtml = pend("line", "断面线", "btnLoadLine") + pend("points", "断面点", "btnLoadPts") + `<div id="impList"></div>` + (S.imports.length ? impConf : "");

  const html = [
    group("图层", `<div id="layerList"></div>`, true, "grpLayers", null, "", S.layerList.length || ""),

    ...(S.gdal.ok ? [] : [group(`GDAL 运行时`, `
      <div class="row"><label>DLL 目录</label>
        <input type="text" class="fill" id="gdalDir" value="${esc(S.gdal.dir)}" placeholder="含 gdal*.dll 的目录"/>
        <button type="button" class="btn sm" id="btnGdalInit">初始化</button></div>`)]),

    group("数据", dataHtml, true, "", baseReady),

    group("断面", profHtml, true, "", lineOk, `<button type="button" class="btn sm soft" id="btnProfileAdd">${ic("plus", "sm")}新建断面</button>`, S.profiles.length),

    group("导入的线、点文件", impHtml, !!S.imports.length, "", impOk, `<button type="button" class="btn sm soft" id="btnImportMenu">${ic("import", "sm")}导入${ic("chevd", "sm")}</button>`, S.imports.length || ""),
  ];

  /* 工作台侧栏：四个页签面板（参数 / 要素 / 装饰 / 版式），一屏只看一组；地带性界线并入「要素」 */
  if (!S.__railTab) S.__railTab = "params";
  const rowsShown = c.rows.filter(r => r.on).length;
  const modalHtml = [
    ["params", group("断面参数", `
      <div class="row"><label>垂直夸张</label>
        <label class="mini opt"><input type="radio" name="ve" value="auto" ${c.veAuto ? "checked" : ""}/>自动</label>
        <label class="mini opt"><input type="radio" name="ve" value="man" ${!c.veAuto ? "checked" : ""}/>手动</label>
        <input type="number" id="cfgVe" class="fill" value="${c.ve}" ${c.veAuto ? "disabled" : ""}/></div>
      <div class="row"><label>断面定向</label><span class="fill">${selectHtml("cfgOri", [
        { v: "high_left", t: "左高右低（默认）" }, { v: "high_right", t: "左低右高" }, { v: "as_line", t: "按线方向" }], c.orientation)}</span></div>
      <div class="row"><label title="水平距离轴每格代表的距离（刻度单位）。自动：断面越长刻度越大，保证数字不互相压盖">距离刻度</label><span class="fill">${selectHtml("cfgAxisStep", [
        { v: "0", t: "自动（不压盖）" }, { v: "0.1", t: "100 m" }, { v: "0.2", t: "200 m" }, { v: "0.25", t: "250 m" },
        { v: "0.5", t: "0.5 km" }, { v: "1", t: "1 km" }, { v: "2", t: "2 km" }, { v: "5", t: "5 km" }, { v: "10", t: "10 km" },
        { v: "20", t: "20 km" }, { v: "25", t: "25 km" }, { v: "50", t: "50 km" }, { v: "100", t: "100 km" }, { v: "200", t: "200 km" }],
        String(c.axisStep || 0))}</span></div>
      <div class="row"><label>采样间距 m</label><input type="number" id="cfgStep" value="${c.sampleStep}" min="1"/><span class="mini">越小越精细</span></div>
      <div class="row"><label>两端外延 m</label><input type="number" id="cfgExt" value="${c.extendsM}" min="0" title="0 = 按线长自适应（每端1%，上限500m，超出DEM范围自动收缩）"/><span class="mini">0=自适应</span></div>
      <div class="row"><label title="参与平均的两侧范围（米），与采样间距无关。自动 = 2×采样间距（随采样间距联动）；手动 = 固定米数，0 表示不平滑">平滑容差 m</label>
        <label class="mini opt"><input type="radio" name="sm" value="auto" ${c.smoothAuto !== false ? "checked" : ""}/>自动</label>
        <label class="mini opt"><input type="radio" name="sm" value="man" ${c.smoothAuto === false ? "checked" : ""}/>手动</label>
        <input type="number" id="cfgSmooth" class="fill" value="${c.smoothTol ?? 40}" min="0" ${c.smoothAuto !== false ? "disabled" : ""}/></div>
      <div class="row"><label title="采样点之间连线的圆滑程度：0 = 直线连接；越大越接近拟合的圆滑曲线（曲线经过每个采样点、不会冲出采样点范围）。只改变线条画法，不改变采样高程">曲线圆滑</label>
        <input type="range" id="cfgCurve" min="0" max="100" step="1" value="${c.curveRound || 0}"/>
        <input type="number" class="lay-num" id="cfgCurveN" min="0" max="100" step="1" value="${c.curveRound || 0}"/><span class="mini lay-unit">%</span></div>
      <div class="panel-foot"><span class="mini"></span><button type="button" class="btn sm ghost" id="btnParamsReset" title="将计算参数恢复为默认值">${ic("reset", "sm")}恢复默认</button></div>`, true)],

    ["elems", group("制图要素", `
      <div class="chips">
        <label class="chip" title="关闭后一键隐藏全部断面点标记、高程胶囊与地名，仅保留海拔线与下方自由表格"><input type="checkbox" id="showPoints" ${c.show.points !== false ? "checked" : ""}/>断面点</label>
        <label class="chip"><input type="checkbox" id="showNames" ${c.show.names ? "checked" : ""}/>地名</label>
        <label class="chip"><input type="checkbox" id="showElev" ${c.show.elev ? "checked" : ""}/>高程</label>
        <label class="chip"><input type="checkbox" id="showZones" ${c.show.zones ? "checked" : ""}/>界线</label>
        <label class="chip"><input type="checkbox" id="showCompass" ${c.show.compass ? "checked" : ""}/>指针</label>
        <label class="chip"><input type="checkbox" id="showAxis" ${c.show.axis ? "checked" : ""}/>距离轴</label>
        <label class="chip"><input type="checkbox" id="showElevAxis" ${c.show.elevAxis ? "checked" : ""}/>高程轴</label>
        <label class="chip" title="在图框右侧对称显示高程刻度（学术期刊双侧读数规范）"><input type="checkbox" id="showElevAxisRight" ${c.show.elevAxisRight ? "checked" : ""}/>右高程轴</label>
        <label class="chip" title="在各土种分段界线处画从地形到距离轴的细虚垂线"><input type="checkbox" id="showSegGuides" ${c.show.segGuides ? "checked" : ""}/>土种垂线</label>
        <label class="chip" title="在图框左上/右上角标注断面端点代号与方位（如 A (西南) — A' (东北)）"><input type="checkbox" id="showEndTags" ${c.show.endTags ? "checked" : ""}/>端点方位</label>
        <label class="chip" title="在图底绘制黑白交替图形比例尺条与垂直夸张倍数（插进文档缩放依然准确）"><input type="checkbox" id="showScaleBar" ${c.show.scaleBar !== false ? "checked" : ""}/>图形比例尺</label>
        <label class="chip" title="在图底标注水平比例尺、垂直比例尺与垂直夸张倍数"><input type="checkbox" id="showScaleText" ${c.show.scaleText ? "checked" : ""}/>比例尺注记</label>
        <label class="chip" title="在距离轴下方叠加沿断面线真实采样的土壤图斑色带，便于对照核查与调界"><input type="checkbox" id="showSoilStrip" ${c.show.soilStrip ? "checked" : ""}/>真实土壤带</label>
      </div>
      ${c.show.soilStrip ? `<div class="row" style="margin:4px 0 2px"><label class="mini opt" title="默认仅在预览区作参考（导出自动隐藏），勾选后一并写入 PNG/SVG"><input type="checkbox" id="showSoilStripExport" ${c.show.soilStripExport ? "checked" : ""}/>导出时保留真实土壤带参考条</label></div>` : ""}
      ${colorLevelSelectHtml("rowColorLevel", c.colorLevel)}
      <div class="mini" style="margin:6px 0 2px;color:var(--text3)">表格行：点击行名可自由改标题；拖手柄排序；行高留空用默认</div>
      <div class="rows-list" id="rowsList"><div class="rhead"><span></span><span>显示</span><span>要素名称</span><span>行高</span><span>合并</span></div>${c.rows.map((r, i) => rowItemHtml(r, i)).join("")}</div>
      <div class="row" style="margin-top:6px"><button type="button" class="btn sm soft" id="btnAddCustomRow" style="width:100%;justify-content:center" title="新增一行完全自由编辑的自定义表格行（如土地利用、坡度、备注）">${ic("plus", "sm")}添加自定义表格行</button></div>
      <div class="panel-foot"><span class="mini" id="rowsCountStat">${c.rows.length} 项中 ${rowsShown} 项显示</span><button type="button" class="btn sm ghost" id="btnElemsReset" title="恢复默认图面要素与表格行设置">${ic("reset", "sm")}恢复默认</button></div>`, true)
      + group("地带性界线", `
      <div id="zoneRows">${c.zones.map((z, i) => zoneRowHtml(z, i)).join("")}</div>
      <button type="button" class="btn sm soft" id="btnAddZone">${ic("plus", "sm")}添加界线</button>
      <div class="mini" style="color:var(--text3);margin-top:4px">拖动手柄排序；名称含土类名时自动取土类色；点击色块删除该界线。</div>`, false)],

    ["deco", decoGroupHtml(c)],

    ["layout", group("版式", (() => {
      const L = c.layout || {};
      // 滑块 + 手动输入双绑定（输入框 id = 滑块 id + N）
      const rng = (id, label, min, max, step, val, unit = "") =>
        `<div class="row"><label>${label}</label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"/><input type="number" class="lay-num" id="${id}N" min="${min}" max="${max}" step="${step}" value="${val}"/><span class="mini lay-unit">${unit}</span></div>`;
      const bandAuto = bandAutoOf(L), bandVal = bandAuto ? autoTerrBandH(L.terrainH) : (L.terrBandH || 0);   // 自动时数值框显示自动取值（约地形区高度的 3%）
      const curTh = THEME_PALETTES[L.theme] ? L.theme : "report";
      const curTs = L.tableStyle || "boxed";
      return `<div class="mini" style="margin:0 0 3px;color:var(--text3)">出版主题预设（一键切换，不改数据与点位）</div>` +
        `<div class="theme-seg" id="themeSeg">` +
        [["report", "报告附图"], ["journal", "学术期刊"], ["geology", "地质构造"]]
          .map(([k, n]) => `<button type="button" class="theme-btn${curTh === k ? " on" : ""}" data-theme="${k}">${n}</button>`).join("") +
        `</div>` +
        `<div class="row" title="出版表格样式：闭口全框适合报告附图；期刊三线极简通透；经典简洁为左侧悬空标题"><label>表格样式</label><select id="layTableStyle" class="fill">` +
        [["boxed", "闭口全框（报告标准）"], ["journal", "期刊三线（精简高雅）"], ["classic", "经典简洁"]]
          .map(([v, n]) => `<option value="${v}" ${curTs === v ? "selected" : ""}>${n}</option>`).join("") +
        `</select></div>` +
        `<div class="row" title="居中显示在图幅顶部的正式图名（留空不显示）"><label>图幅主标题</label><input type="text" id="layFigTitle" class="fill" value="${esc(L.figTitle || "")}" placeholder="留空不显示"/></div>` +
        `<div class="row" title="开启「端点方位」时左右端显示的代号，留空自动用 A / A'"><label>端点代号</label><input type="text" id="layEndLeft" value="${esc(L.endLeft || "")}" placeholder="A" style="width:58px"/><span class="mini">–</span><input type="text" id="layEndRight" value="${esc(L.endRight || "")}" placeholder="A'" style="width:58px"/></div>` +
        rng("layTerrainH", "地形区高度", 240, 900, 10, L.terrainH || 440, "px") +
        rng("layTopPad", "顶部留白", 1.05, 3.0, 0.05, L.topPad || 1.22) +
        rng("layStripH", "色带高度", 24, 100, 2, L.stripH || 40, "px") +
        rng("layRowH", "默认行高", 34, 160, 2, L.rowH || 52, "px") +
        `<div class="row" title="区县重编：土种按面积重新编号与梯度配色；土属/亚类/土类保留全省顺序编号，仅按区县图斑面积梯度配色">
          <label>编码方案</label>
          <label class="mini opt"><input type="radio" name="codeScheme" value="province" ${(c.codeScheme || "province") === "province" ? "checked" : ""}/>全省统一</label>
          <label class="mini opt"><input type="radio" name="codeScheme" value="county" ${c.codeScheme === "county" ? "checked" : ""}/>区县重编</label>
        </div>` +
        colorLevelSelectHtml("layColorLevel", c.colorLevel) +
        rng("layFont", "整体字号", 0.5, 2.5, 0.05, L.fontScale || 1, "×") +
        `<div class="row" title="字号应用范围：全部文字，或仅表格/图面标注/轴刻度某一部位（与字体范围相互独立）">
          <label>字号范围</label>
          <select id="layFSScope" class="fill">
            ${[["all", "全部"], ["tbl", "仅表格"], ["lab", "仅图面标注"], ["axis", "仅轴刻度"]]
              .map(([v, n]) => `<option value="${v}" ${(L.fontScaleScope || "all") === v ? "selected" : ""}>${n}</option>`).join("")}
          </select>
        </div>` +
        `<div class="row" title="表层色带厚度：自动 = 随地形区高度取值（不小于 42 px）；手动 = 固定像素，0 = 不画色带">
          <label>表层色带厚</label>
          <label class="mini opt"><input type="radio" name="layBandAuto" value="auto" ${bandAuto ? "checked" : ""}/>自动</label>
          <label class="mini opt"><input type="radio" name="layBandAuto" value="man" ${bandAuto ? "" : "checked"}/>手动</label>
          <span class="mini" id="layBandHint" style="margin-left:auto;color:var(--text3)">${bandAuto ? "随图幅取值" : (bandVal > 0 ? "" : "不画色带")}</span>
        </div>
        <div class="row tight"><input type="range" id="layBandH" min="0" max="220" step="4" value="${bandVal}"/><input type="number" class="lay-num" id="layBandHN" min="0" max="220" step="4" value="${bandVal}"/><span class="mini lay-unit">px</span></div>` +
        `<div class="row" title="断面轮廓线：选择色阶（默认黑）或勾选按土种色分段着色">
          <label>断面线</label>
          <input type="color" id="layLineColor" value="${L.terrLineColor || "#3f3a36"}" style="width:30px;padding:0" title="选择断面线色阶"/>
          <label class="mini opt"><input type="checkbox" id="layTerrLineSoil" ${L.terrLine === "soil" ? "checked" : ""}/>土种色</label>
        </div>
        <div class="row" title="图面字体族">
          <label>字体</label>
          <select id="layFontFam" class="fill">
            ${[["", "跟随界面"], ["'Times New Roman', SimSun, serif", "学术混排 (Times+宋体)"], ["SimSun, serif", "宋体"], ["SimHei, sans-serif", "黑体"], ["KaiTi, serif", "楷体"], ["FangSong, serif", "仿宋"], ["'Microsoft YaHei', sans-serif", "微软雅黑"], ["DengXian, sans-serif", "等线"], ["Arial, sans-serif", "Arial"], ["'Times New Roman', serif", "Times New Roman"]]
              .map(([v, n]) => `<option value="${v}" ${(L.fontFamily || "") === v ? "selected" : ""}>${n}</option>`).join("")}
          </select>
        </div>
        <div class="row" title="字体应用范围：可整体换字体，或仅作用于表格/图面标注/轴刻度某一部位">
          <label>字体范围</label>
          <select id="layFontScope" class="fill">
            ${[["all", "全部"], ["tbl", "仅表格"], ["lab", "仅图面标注"], ["axis", "仅轴刻度"]]
              .map(([v, n]) => `<option value="${v}" ${(L.fontScope || "all") === v ? "selected" : ""}>${n}</option>`).join("")}
          </select>
        </div>` +
        `<div class="row"><label>图幅宽 px</label><input type="number" class="lay-num" id="layFigWN" min="0" max="6000" step="50" value="${L.figW || 0}"/><span class="mini lay-unit">0=自动</span></div>
        <div class="row"><label>地形配色</label>
          <label class="mini opt"><input type="radio" name="terrStyle" value="soil" ${L.terrStyle !== "classic" ? "checked" : ""}/>土种色</label>
          <label class="mini opt"><input type="radio" name="terrStyle" value="classic" ${L.terrStyle === "classic" ? "checked" : ""}/>经典灰</label>
        </div>
        <div class="row" title="土种色模式顶部自动取土种颜色，仅下两级可调；经典灰模式三级均可调">
          <label>渐变色阶</label>
          <input type="color" id="layT1" value="${L.terr1 || "#b0a99f"}" style="width:30px;padding:0"/>
          <input type="color" id="layT2" value="${L.terr2 || "#ccc7be"}" style="width:30px;padding:0"/>
          <input type="color" id="layT3" value="${L.terr3 || "#e5e2db"}" style="width:30px;padding:0"/>
        </div>
        <div class="panel-foot"><span class="mini"></span><button type="button" class="btn sm ghost" id="btnLayReset" title="将版式参数全部恢复为默认值">${ic("reset", "sm")}恢复默认</button></div>`;
    })(), true)],
  ].map(([k, h]) => `<div class="rail-panel${S.__railTab === k ? " on" : ""}" data-tab="${k}">${h}</div>`).join("");

  $("sidebar").innerHTML = html.join("");
  const ms = $("modalSidebar");
  if (ms) ms.innerHTML = modalHtml;
  const bc = $("btnCompute");
  if (bc) bc.disabled = !baseReady;
  wireSidebar();
  renderLayerPanel();
  renderImpList();
}
function zoneRowHtml(z, i) {
  const color = (S.builtin.colorByName || {})[z.key] || "#cccccc";
  return `<div class="zrow" data-i="${i}">
    <span class="gripd" title="拖动调整顺序">${ic("grip")}</span>
    <input type="number" class="z-elev" value="${z.elev}" title="高程 m"/>
    <input type="text" class="z-name" value="${esc(z.name)}" placeholder="名称"/>
    <input type="text" class="z-key" value="${esc(z.key)}" list="tlNames" placeholder="土类色"/>
    <span class="swatch" style="background:${color}" title="点击删除该界线"></span>
  </div><datalist id="tlNames">${(S.builtin.tlNames || []).map(t => `<option value="${esc(t)}"/>`).join("")}</datalist>`;
}
function rowItemHtml(r, i) {
  const off = !r.on;
  return `<div class="rrow${off ? " off" : ""}" data-i="${i}">
    <span class="gripd" title="拖动调整顺序">${ic("grip")}</span>
    <label class="sw" title="显示 / 隐藏这一行"><input type="checkbox" class="r-on" ${r.on ? "checked" : ""}/><span></span></label>
    <span class="r-lbl-wrap"><input type="text" class="r-lbl" value="${esc(r.label)}" title="可直接修改该行左侧表头标题"/>${r.custom ? `<button type="button" class="btn icon ghost sm danger r-del" title="删除自定义行">${ic("trash", "sm")}</button>` : ""}</span>
    <input type="number" class="r-rh" min="20" max="200" step="2" value="${off ? "" : (r.rh || "")}" placeholder="${off ? "—" : "自动"}"${off ? " disabled" : ""} title="本行行高 px（留空用默认）"/>
    <label class="sw" title="跨格合并：相邻同值自动合并为一条宽格，边界可拖动、双击合并/拆分">${r.custom ? `<input type="checkbox" class="r-band" checked disabled/>` : `<input type="checkbox" class="r-band" ${r.band ? "checked" : ""}${off ? " disabled" : ""}/>`}<span></span></label>
  </div>`;
}

/* band 行分段初始化：按逐格显示值（表格优先、推导兜底）相邻同值合并；自定义行生成 1 个全程自由段 */
function initBandSegs(row) {
  const svg = $("figure"), ctx = svg && svg.__dragCtx;
  const res = S.result;
  if (!res) return null;
  if (row && row.custom) {
    return [{ a: 0, b: res.total_km, text: "—", edited: true }];
  }
  if (!ctx || !Array.isArray(res.segments) || res.segments.length < 1) return null;
  const B = ctx.B;
  const valOf = (s) => {
    if (row.key === "lith") return tblVal(s.no, "lith") || s.lith || parentOf(s.tz, s.tl, s.ts, s.yl) || "—";
    if (row.key === "geo") return tblVal(s.no, "geo") || s.geo || "—";
    if (row.key === "profile") return `${s.tl || ""}|${s.yl || ""}|${s.tz || ""}`;   // 构型序列指纹（同序列合并）
    const v = s[row.key];
    return v == null || v === "" ? "—" : String(v);
  };
  const segs = [];
  res.segments.forEach((s, i) => {
    const v = valOf(s);
    const a = B[i] ?? s.x0_km ?? 0;
    const b = B[i + 1] ?? s.x1_km ?? res.total_km;
    const last = segs[segs.length - 1];
    if (last && last.text === v) {
      last.b = b;   // 相邻同值合并（跨土种）
      if (Array.isArray(last.nos)) last.nos.push(s.no);
    } else {
      segs.push({ a, b, text: v, color: s.color, tl: s.tl, yl: s.yl, ts: s.ts, tz: s.tz, no: s.no, nos: [s.no] });
    }
  });
  return segs;
}

/* band 快照几何校验：首尾覆盖全程、单调衔接、不越界。
   换线/重排后点集可能不变（no 集合相同），旧快照边界不再覆盖当前里程范围即失效——
   失效快照若被地形着色沿用，会出现色带行正常而地形表层缺失/错乱 */
function bandSegsValid(arr, totalKm) {
  if (!Array.isArray(arr) || !arr.length) return false;
  const eps = Math.max(totalKm * 1e-4, 1e-4);
  if (+(arr[0].a ?? 0) > eps) return false;
  if (+(arr[arr.length - 1].b ?? 0) < totalKm - eps) return false;
  for (let i = 0; i < arr.length; i++) {
    const sg = arr[i];
    if (sg.a == null || sg.b == null) return false;
    if (sg.a < -eps || sg.b > totalKm + eps || sg.b <= sg.a - eps) return false;
    if (i > 0 && sg.a < arr[i - 1].b - eps) return false;
  }
  return true;
}

/* 开/关行级独立分段：开启时按当前逐格值相邻同值合并初始化条带 */
function toggleBand(row, on) {
  const c = S.cfg;
  row.band = !!on;
  if (!on) {
    if (c.rowBands) delete c.rowBands[row.key];
    if (c.bandSel && c.bandSel.key === row.key) { c.bandSel = null; hideCellBar(); }
    log(`「${row.label}」已恢复逐格显示`);
    return;
  }
  if (!$("figure") || !$("figure").__dragCtx || !S.result) {
    log("请先生成断面，再开启跨土种分段");
    row.band = false;
    buildSidebar();
    return;
  }
  const segs = initBandSegs(row);
  if (!segs) return;
  if (!c.rowBands) c.rowBands = {};
  c.rowBands[row.key] = segs;
  log(`「${row.label}」跨土种分段已开启：自动合并为 ${segs.length} 段（边界可拖动 · 双击边界合并 · 双击段内拆分）`);
  buildSidebar();
}

/* band 段文字跟随数据源刷新：保留用户手工编辑文字/自定义色及边界几何 */
function refreshBandTexts(key) {
  const rw = (S.cfg.rows || []).find(r => r.key === key);
  if (rw && rw.custom) return;
  const segsB = (S.cfg.rowBands || {})[key];
  if (!Array.isArray(segsB) || !S.result) return;
  segsB.forEach(sg => {
    if (sg.no == null || sg.no === 0 || sg.edited) return;
    const p = S.result.points.find(q => String(q.no) === String(sg.no)) || {};
    const sgm = (S.result.segments || []).find(q => String(q.no) === String(sg.no));
    // 先刷新段元数据（含 ts），再推导母岩/地貌，确保 parentOf 拿到最新全层级分类
    if (sgm) {
      if (sgm.color && !sg.colorManual) sg.color = sgm.color;
      if (sgm.tl) sg.tl = sgm.tl;
      if (sgm.yl) sg.yl = sgm.yl;
      if (sgm.ts) sg.ts = sgm.ts;
      if (sgm.tz) sg.tz = sgm.tz;
    }
    let v = "";
    if (key === "lith") v = tblVal(sg.no, "lith") || p.lith || parentOf(sg.tz, sg.tl, sg.ts, sg.yl) || "";
    else if (key === "geo") v = tblVal(sg.no, "geo") || (sgm && sgm.geo) || p.geo || "";
    else v = tblVal(sg.no, key) || p[key] || "";
    if (v) sg.text = v;
  });
}

function currentProfile() {
  return S.profiles.find(x => x.id === S.activeProfile) || S.profiles[0];
}
function syncProfileToMap() {
  const pr = currentProfile();
  S.map.draw = pr.drawLine.map(p => [p[0], p[1]]);
  S.map.pts = pr.drawPts.map(p => [p[0], p[1], p[2] || ""]);
  S.map.drawing = false;
  S.map.drawHist = [];
  S.map.ptsHist = [];
  window.__selPt = -1;
  S.map.ptsLoaded = true;   // 已是编辑态，防回传覆盖
  if (ML) updateDrawSources();
}
function syncMapToProfile() {
  const pr = currentProfile();
  pr.drawLine = S.map.draw.map(p => [p[0], p[1]]);
  pr.drawPts = S.map.pts.map(p => [p[0], p[1], p[2] || ""]);
}

/* 导出某个断面的断面线 / 断面点（GeoJSON 或 Shapefile，WGS84，可再导入使用） */
async function exportProfileLinePts(pr) {
  if (!pr.drawLine.length && !pr.drawPts.length) return log(`断面「${pr.name}」还没有画线、布点，无可导出内容`, "err");
  const fmt = await pickExportFmt();
  if (!fmt) return;
  if (fmt === "shp") {
    const pth = await invoke("dlg_save", { title: `导出断面「${pr.name}」线/点（Shapefile）`, defaultName: `断面-${pr.name}-断面线点.shp`, filterName: "Shapefile", filterExt: "*.shp" });
    if (!pth) return;
    try {
      const r = await invoke("export_shp", {
        basePath: pth, name: pr.name,
        line: pr.drawLine.map(q => [+q[0], +q[1]]),
        points: pr.drawPts.map(q => [+q[0], +q[1], q[2] || ""]),
      });
      log(`断面「${pr.name}」已导出 Shapefile（UTF-8）：${(r.files || []).join("、")}`);
    } catch (e) { log("SHP 导出失败: " + e, "err"); }
    return;
  }
  const feats = [];
  if (pr.drawLine.length >= 2) {
    feats.push({ type: "Feature", properties: { profile: pr.name, kind: "断面线", vertices: pr.drawLine.length, length_km: +lineLenKm(pr.drawLine).toFixed(3) },
      geometry: { type: "LineString", coordinates: pr.drawLine.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]) } });
  }
  pr.drawPts.forEach((p, i) => {
    feats.push({ type: "Feature", properties: { profile: pr.name, kind: "断面点", no: i + 1, name: p[2] || `点${i + 1}` },
      geometry: { type: "Point", coordinates: [+p[0].toFixed(6), +p[1].toFixed(6)] } });
  });
  const gj = JSON.stringify({ type: "FeatureCollection", name: pr.name, crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } }, features: feats }, null, 1);
  const pth = await invoke("dlg_save", { title: `导出断面「${pr.name}」线/点`, defaultName: `断面-${pr.name}-断面线点.geojson`, filterName: "GeoJSON", filterExt: "*.geojson" });
  if (!pth) return;
  await invoke("write_text_file", { path: pth, content: gj });
  log(`断面「${pr.name}」已导出：${pr.drawLine.length} 线顶点 · ${pr.drawPts.length} 点（WGS84 GeoJSON）: ` + pth);
}

function wireSidebar() {
  const c = S.cfg;
  /* 断面列表：点行切换到该断面；行内（悬停出现）：导出线/点、删除 */
  document.querySelectorAll("#sidebar .imp-row[data-pid]").forEach(r => r.onclick = async e => {
    if (e.target.closest("button")) return;
    const pid = +r.dataset.pid;
    if (pid === S.activeProfile) return;
    syncMapToProfile(); S.activeProfile = pid; syncProfileToMap(); buildSidebar();
    // 切换自绘断面时同步向后端提交新断面的线/点，避免后端仍用上一个断面几何计算
    const pr = currentProfile();
    if (pr && pr.drawLine && pr.drawLine.length >= 2) {
      try {
        await invoke("set_custom_line", { pts: pr.drawLine.map(q => [q[0], q[1]]), epsg: 4326 });
        await commitCustomPoints();
      } catch (_) {}
      if (S.cfg.sourceMode !== "import" && pr.drawPts && pr.drawPts.length >= 1) computeDebounced();
    }
  });
  document.querySelectorAll("#sidebar [data-pact]").forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const pr = S.profiles.find(x => x.id === +b.closest(".imp-row").dataset.pid);
    if (!pr) return;
    if (b.dataset.pact === "exp") return exportProfileLinePts(pr);
    if (S.profiles.length <= 1) return log("至少保留一个断面");
    if (!await uiConfirm({ title: `删除断面「${pr.name}」？`, body: `<p>它上面画的断面线和 ${pr.drawPts.length} 个断面点会一起删除，其他断面不受影响。</p>`, ok: "删除", danger: true })) return;
    S.profiles = S.profiles.filter(x => x.id !== pr.id);
    S.layerList = S.layerList.filter(x => !(x.kind === "prof" && x.profileId === pr.id));
    const ml = ML;
    if (ml && ml.map.getLayer) {
      ["pl-" + pr.id, "pp-" + pr.id].forEach(l => ml.map.getLayer(l) && ml.map.removeLayer(l));
      ["pl-" + pr.id, "pp-" + pr.id].forEach(l => ml.map.getSource(l) && ml.map.removeSource(l));
    }
    S.activeProfile = S.profiles[0].id;
    syncProfileToMap();
    buildSidebar();
    log(`已删除断面「${pr.name}」`);
  });
  const pa = $("btnProfileAdd");
  if (pa) pa.onclick = async e => {
    e.stopPropagation();
    syncMapToProfile();
    const name = await uiPrompt({ title: "新建断面", label: "名称", value: `断面 ${S.nextProfileId}` });
    if (!name) return;
    const pid = S.nextProfileId;
    S.profiles.push({ id: pid, name, drawLine: [], drawPts: [] });
    // 空断面不占图层项——首次绘制时由 ensureProfileLayerItem 自动创建（顶部）
    S.activeProfile = pid;
    S.nextProfileId++;
    syncProfileToMap();
    buildSidebar();
    // 新建后的下一步就是画线：直接切到「画断面线」模式
    const r = document.querySelector('input[name=mapmode][value=line]');
    if (r && $("app").dataset.ws === "map") r.click();
    log(`已创建断面「${name}」，请在地图上画断面线`);
  };
  const __gi = $("btnGdalInit");
  if (__gi) __gi.onclick = () => initGdal($("gdalDir").value.trim()).then(loadBuiltin);
  /* 「数据」卡片：更换菜单（含重新载入）、字段映射展开 */
  const sr = $("btnSoilReplace");
  if (sr) sr.onclick = e => { e.stopPropagation(); openMenu(sr, [
    { icon: "file", label: "选择文件…", sub: "shp / gpkg / geojson", onClick: () => pickVector("soil", false) },
    { icon: "gdb", label: "选择 GDB 目录…", onClick: () => pickVector("soil", true) },
    ...(S.soil.meta && S.dem.meta ? [{ sep: true }, { icon: "reset", label: "重新载入土壤图与 DEM", onClick: () => loadBase() }] : []),
  ]); };
  const dr = $("btnDemReplace");
  if (dr) dr.onclick = e => { e.stopPropagation(); pickDem(); };
  const ft = $("btnFieldToggle");
  if (ft) ft.onclick = e => { e.stopPropagation(); const d = $("advSoilFields"); if (d) d.open = !d.open; };
  ["line", "points", "soil"].forEach(kind => {
    const sel = $("sel-" + kind + "-layer");
    if (sel) sel.onchange = () => {
      S[kind].layer = sel.value;
      // 土壤图选定即装载（字段映射）；DEM 已经选好则接着渲染地图。线/点由「导入」按钮创建新套
      if (kind === "soil" && sel.value) useLayerNow(kind).then(() => {
        if (S.dem.meta) refreshMap();
        else if (S.dem.path) loadBase(false);
      });
    };
  });
  const bll = $("btnLoadLine"); if (bll) bll.onclick = () => useLayerNow("line");
  const blp = $("btnLoadPts"); if (blp) blp.onclick = () => useLayerNow("points");
  const imn = $("btnImportMenu");
  if (imn) imn.onclick = e => { e.stopPropagation(); openMenu(imn, [
    { icon: "route", label: "断面线 · 文件…", sub: "shp / gpkg / geojson", onClick: () => pickVector("line", false) },
    { icon: "gdb", label: "断面线 · GDB 目录…", onClick: () => pickVector("line", true) },
    { sep: true },
    { icon: "pin", label: "断面点 · 文件…", sub: "shp / gpkg / geojson", onClick: () => pickVector("points", false) },
    { icon: "gdb", label: "断面点 · GDB 目录…", onClick: () => pickVector("points", true) }]); };
  window.__undoMapDraw = () => {
    if (S.map.mode === "line" && S.map.drawHist.length) {
      S.map.draw = S.map.drawHist.pop();
      S.map.drawing = S.map.draw.length > 0;
      syncMapToProfile();
      updateDrawSources();
      updateDrawPreview(null);
      $("mapStatus").textContent = `已撤销顶点（剩余 ${S.map.draw.length}）`;
    } else if (S.map.ptsHist.length) {
      S.map.pts = S.map.ptsHist.pop();
      syncMapToProfile();
      updateDrawSources();
      $("mapStatus").textContent = `已撤销布点（剩余 ${S.map.pts.length}）`;
    } else {
      $("mapStatus").textContent = "没有可撤销的绘制";
    }
  };
  /* 等距布点 / 按真实土种变化智能布点 */
  const apt = $("btnAutoPtsToggle");
  if (apt) apt.onclick = e => {
    e.stopPropagation();
    const pop = openPopover(apt, `<div class="row" style="margin:0 0 6px;gap:6px"><span class="mini">间距</span><input type="number" id="ptInterval" value="${+(c.ptInterval || 1)}" min="0.1" step="0.1" style="width:64px" title="间隔 km"/><span class="mini">km</span><button type="button" class="btn sm primary" id="btnAutoPts">${ic("pin", "sm")}等距布点</button></div>
      <div class="row" style="margin:0;padding-top:6px;border-top:1px solid var(--border)"><button type="button" class="btn sm soft" id="btnSmartPtsMap" style="width:100%" title="沿断面线自动扫描真实土壤图斑，在各主要土种带中点布点（自动过滤微小碎斑）">${ic("section", "sm")}按土种变化智能布点</button></div>`);
    if (!pop) return;
    const inp = $("ptInterval");
    inp.oninput = () => { c.ptInterval = +inp.value || 1; };
    $("btnAutoPts").onclick = () => { closeMenu(); placePointsAlongLine(+(inp.value || 1)); };
    $("btnSmartPtsMap").onclick = () => { closeMenu(); smartPlacePoints(false); };
    inp.focus();
  };
  const fdb = $("btnFinishDraw");
  if (fdb) fdb.onclick = () => finishDrawing();
  const lb = $("btnLoadBase");
  if (lb) lb.onclick = () => loadBase();
  const lf = $("sel-linefeat");
  if (lf) lf.onchange = withUndo(() => { c.lineIndex = +lf.value; computeDebounced(); });
  const bindField = (id, k) => { const e = $(id); if (e) { e.onchange = () => { const snap = snapshotState(); c[k] = e.value; pushUndo(snap); if (S.soil.meta) useLayerNow("soil", true).then(() => { if (S.dem.meta) refreshMap(); if (S.result) computeDebounced(); }); }; } };
  bindField("sel-soilTL", "soilTL"); bindField("sel-soilYL", "soilYL"); bindField("sel-soilTS", "soilTS");
  bindField("sel-soilTZ", "soilTZ"); bindField("sel-soilAD", "soilAdmin"); bindField("sel-soilLI", "soilLith"); bindField("sel-soilGE", "soilGEO");
  const pno = $("sel-ptno"), pnm = $("sel-ptname");
  if (pno && !c.ptNoField && S.points.meta) {
    const autoNo = ["点编号", "编号", "NO", "no", "ID", "OBJECTID"].find(f => S.points.meta.fields.includes(f));
    if (autoNo) { c.ptNoField = autoNo; pno.value = autoNo; }
  }
  if (pnm && !c.ptNameField && S.points.meta) {
    const autoNm = ["地名", "地点名称", "名称", "点名", "NAME", "name", "Name", "名字"].find(f => S.points.meta.fields.includes(f));
    if (autoNm) { c.ptNameField = autoNm; pnm.value = autoNm; }
  }
  if (pno) pno.onchange = withUndo(() => { c.ptNoField = pno.value; computeDebounced(); });
  if (pnm) pnm.onchange = withUndo(() => { c.ptNameField = pnm.value; computeDebounced(); });
  const fmRow = $("fmodeFieldRow"), faRow = $("fmodeAllRow");
  document.querySelectorAll('input[name="fmode"]').forEach(r => r.onchange = withUndo(() => {
    c.filterMode = document.querySelector('input[name="fmode"]:checked').value;
    if (fmRow) fmRow.style.display = c.filterMode === "field" ? "" : "none";
    if (faRow) faRow.style.display = c.filterMode === "all" ? "" : "none";
    computeDebounced();
  }));
  if (fmRow) fmRow.style.display = c.filterMode === "field" ? "" : "none";
  if (faRow) faRow.style.display = c.filterMode === "all" ? "" : "none";
  const ff = $("sel-ffield"), fv = $("fvalue"), fd = $("fdist");
  if (ff) ff.onchange = withUndo(() => { c.filterField = ff.value; computeDebounced(); });
  if (fv) { armUndo(fv); fv.oninput = () => commitArmedUndo(fv, () => { c.filterValue = fv.value; computeDebounced(); }); }
  if (fd) { armUndo(fd); fd.oninput = () => commitArmedUndo(fd, () => { c.filterDist = +fd.value || 600; computeDebounced(); }); }
  const st = $("cfgStep"), sm = $("cfgSmooth"), ori = $("cfgOri"), ex = $("cfgExt");
  if (ex) { armUndo(ex); ex.oninput = () => commitArmedUndo(ex, () => { c.extendsM = Math.max(0, +ex.value || 0); computeDebounced(); }); }
  if (st) { armUndo(st); st.oninput = () => commitArmedUndo(st, () => { c.sampleStep = Math.max(1, +st.value || 50); computeDebounced(); }); }
  if (sm) { armUndo(sm); sm.oninput = () => commitArmedUndo(sm, () => { c.smoothTol = Math.max(0, +sm.value || 0); computeDebounced(); }); }
  document.querySelectorAll('input[name="sm"]').forEach(r => r.onchange = withUndo(() => {
    c.smoothAuto = document.querySelector('input[name="sm"]:checked').value === "auto";
    $("cfgSmooth").disabled = c.smoothAuto;
    computeDebounced();
  }));
  const ax = $("cfgAxisStep");
  if (ax) ax.onchange = withUndo(() => { c.axisStep = +ax.value || 0; if (S.result) renderFigure(S.result); });   // 只影响绘图，无需重算
  const cv = $("cfgCurve"), cvN = $("cfgCurveN");
  if (cv) {
    // 曲线圆滑：滑块 / 数字框双向同步，只重绘不重算
    armUndo(cv); armUndo(cvN);
    const onCurve = (srcEl, v, syncNum) => commitArmedUndo(srcEl, () => {
      c.curveRound = Math.max(0, Math.min(100, +v || 0));
      cv.value = c.curveRound;
      if (syncNum) cvN.value = c.curveRound;
      if (S.result) renderFigure(S.result);
    });
    cv.oninput = () => onCurve(cv, cv.value, true);
    cvN.oninput = () => { if (cvN.value !== "") onCurve(cvN, cvN.value, false); };
    cvN.onchange = () => onCurve(cvN, cvN.value, true);
  }
  // 断面装饰：全部只重绘不重算；开关类改完重建侧栏（显隐对应设置区）
  const dc = S.cfg.deco || (S.cfg.deco = decoDefaults());
  const decoRedraw = () => { if (S.result) renderFigure(S.result); };
  const decoBind = (id, ev, fn) => { const e = $(id); if (e) e[ev] = fn; };
  const decoBindUndo = (id, ev, fn) => { const e = $(id); if (e) e[ev] = withUndo(fn); };
  const toggleDecoPick = (mode) => {
    if (FIG_ADD.on) setFigAddMode(false);
    DECO.pick = (DECO.pick === mode) ? false : mode;
    $("figure").style.cursor = DECO.pick ? "crosshair" : "";
    buildSidebar();
  };
  decoBindUndo("decoRiverOn", "onchange", e => { dc.riversOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBindUndo("decoPeakOn", "onchange", e => { dc.peaksOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBindUndo("decoResOn", "onchange", e => { dc.reservoirsOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBindUndo("decoFaultOn", "onchange", e => { dc.faultsOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBindUndo("decoVegOn", "onchange", e => { dc.vegOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBindUndo("decoLithOn", "onchange", e => { dc.lithOn = e.target.checked; buildSidebar(); decoRedraw(); });
  decoBind("btnRiverPick", "onclick", () => toggleDecoPick("river"));
  decoBind("btnAutoValley", "onclick", autoDetectValleys);
  decoBind("btnPeakPick", "onclick", () => toggleDecoPick("peak"));
  decoBind("btnAutoPeak", "onclick", autoDetectPeaks);
  decoBindUndo("decoPeakElev", "onchange", e => { dc.peakElev = e.target.checked; decoRedraw(); });
  decoBind("btnResPick", "onclick", () => toggleDecoPick("reservoir"));
  decoBindUndo("decoResLevel", "onchange", e => { dc.reservoirLevel = e.target.checked; decoRedraw(); });
  decoBind("btnFaultPick", "onclick", () => toggleDecoPick("fault"));
  decoBind("decoVegPickKind", "onchange", e => { dc.vegPickKind = e.target.value; });
  decoBind("btnVegPick", "onclick", () => toggleDecoPick("veg"));
  decoBind("btnAutoVeg", "onclick", autoGenVeg);
  decoBindUndo("btnAddVeg", "onclick", () => {
    const tot = S.result ? S.result.total_km : 10;
    dc.veg = dc.veg || [];
    dc.veg.push({ a_km: 0, b_km: +tot.toFixed(2), kind: dc.vegPickKind || "broadleaf" });
    buildSidebar(); decoRedraw();
  });
  decoBindUndo("decoRiverName", "onchange", e => { dc.riverName = e.target.checked; decoRedraw(); });
  decoBindUndo("decoRiverLevel", "onchange", e => { dc.riverLevel = e.target.checked; decoRedraw(); });
  decoBindUndo("decoRange", "onchange", e => { dc.lithRange = e.target.value; decoRedraw(); });
  decoBindUndo("decoTopT", "onchange", e => { dc.topT = Math.max(3, Math.min(100, +e.target.value || 42)); e.target.value = dc.topT; decoRedraw(); });
  decoBindUndo("decoUnder1", "onchange", e => { dc.under1 = e.target.value; decoRedraw(); });
  decoBindUndo("decoUnderT", "onchange", e => { dc.underT = Math.max(3, Math.min(100, +e.target.value || 28)); e.target.value = dc.underT; decoRedraw(); });
  decoBindUndo("decoUnder2", "onchange", e => { dc.under2 = e.target.value; decoRedraw(); });
  decoBindUndo("decoTint", "onchange", e => { dc.lithTint = e.target.checked; decoRedraw(); });
  decoBindUndo("decoLines", "onchange", e => { dc.lithLines = e.target.checked; decoRedraw(); });
  decoBindUndo("decoBases", "onchange", e => { dc.lithBases = e.target.checked; decoRedraw(); });
  decoBindUndo("decoLegend", "onchange", e => { dc.legend = e.target.checked; decoRedraw(); });
  decoBindUndo("decoScale", "onchange", e => { dc.lithScale = +e.target.value || 1; decoRedraw(); });
  {
    const dipEl = $("decoDip");
    if (dipEl) {
      armUndo(dipEl);
      dipEl.oninput = e => commitArmedUndo(dipEl, () => { dc.dip = Math.max(-85, Math.min(85, +e.target.value || 0)); decoRedraw(); });
      dipEl.onchange = e => { e.target.value = dc.dip; };
    }
  }
  decoBindUndo("decoFold", "onchange", e => decoApplyFold(e.target.value));
  decoBindUndo("decoBnd", "onchange", e => { dc.bndMode = e.target.value; dc.bnd = {}; decoRedraw(); });
  document.querySelectorAll('input[name="decoDipMode"]').forEach(r => r.onchange = withUndo(() => { dc.dipMode = document.querySelector('input[name="decoDipMode"]:checked').value; decoRedraw(); }));
  document.querySelectorAll('input[name="decoBend"]').forEach(r => r.onchange = withUndo(() => { dc.bndBend = document.querySelector('input[name="decoBend"]:checked').value === "1"; decoRedraw(); }));
  const decoRiver = i => dc.rivers[+i];
  document.querySelectorAll("#modalSidebar [data-rn]").forEach(e => { armUndo(e); e.oninput = () => commitArmedUndo(e, () => { const r = decoRiver(e.dataset.rn); if (r) { r.name = e.value.trim(); decoRedraw(); } }); });
  document.querySelectorAll("#modalSidebar [data-rl]").forEach(e => e.onchange = withUndo(() => { const r = decoRiver(e.dataset.rl); if (r) { r.big = e.value === "big"; decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-rx]").forEach(e => e.onclick = withUndo(() => { dc.rivers.splice(+e.dataset.rx, 1); buildSidebar(); decoRedraw(); }));
  document.querySelectorAll("#modalSidebar [data-ra]").forEach(e => e.onchange = withUndo(() => decoSetRiverKm(+e.dataset.ra, 0, +e.value)));
  document.querySelectorAll("#modalSidebar [data-rb]").forEach(e => e.onchange = withUndo(() => decoSetRiverKm(+e.dataset.rb, 1, +e.value)));
  // 山峰 / 水库 / 断层 / 植被行控件绑定
  document.querySelectorAll("#modalSidebar [data-pn]").forEach(e => { armUndo(e); e.oninput = () => commitArmedUndo(e, () => { const pk = (dc.peaks || [])[+e.dataset.pn]; if (pk) { pk.name = e.value.trim(); decoRedraw(); } }); });
  document.querySelectorAll("#modalSidebar [data-pk]").forEach(e => e.onchange = withUndo(() => {
    const pk = (dc.peaks || [])[+e.dataset.pk]; if (!pk || !S.result) return;
    pk.km = +Math.max(0, Math.min(S.result.total_km, +e.value || 0)).toFixed(2);
    const ctx = $("figure") && $("figure").__dragCtx;
    if (ctx && ctx.elevAtKm) pk.elev = Math.round(ctx.elevAtKm(pk.km));
    buildSidebar(); decoRedraw();
  }));
  document.querySelectorAll("#modalSidebar [data-px]").forEach(e => e.onclick = withUndo(() => { (dc.peaks || []).splice(+e.dataset.px, 1); buildSidebar(); decoRedraw(); }));
  document.querySelectorAll("#modalSidebar [data-qn]").forEach(e => { armUndo(e); e.oninput = () => commitArmedUndo(e, () => { const q = (dc.reservoirs || [])[+e.dataset.qn]; if (q) { q.name = e.value.trim(); decoRedraw(); } }); });
  document.querySelectorAll("#modalSidebar [data-qd]").forEach(e => e.onchange = withUndo(() => { const q = (dc.reservoirs || [])[+e.dataset.qd]; if (q) { q.dam = e.value; decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-qx]").forEach(e => e.onclick = withUndo(() => { (dc.reservoirs || []).splice(+e.dataset.qx, 1); buildSidebar(); decoRedraw(); }));
  document.querySelectorAll("#modalSidebar [data-qa]").forEach(e => e.onchange = withUndo(() => {
    const q = (dc.reservoirs || [])[+e.dataset.qa]; if (!q || !S.result) return;
    q.km0 = +Math.min(Math.max(+e.value || 0, 0), Math.max(0, q.km1 - 0.05)).toFixed(2);
    buildSidebar(); decoRedraw();
  }));
  document.querySelectorAll("#modalSidebar [data-qb]").forEach(e => e.onchange = withUndo(() => {
    const q = (dc.reservoirs || [])[+e.dataset.qb]; if (!q || !S.result) return;
    q.km1 = +Math.max(Math.min(+e.value || 0, S.result.total_km), q.km0 + 0.05).toFixed(2);
    buildSidebar(); decoRedraw();
  }));
  document.querySelectorAll("#modalSidebar [data-fn]").forEach(e => { armUndo(e); e.oninput = () => commitArmedUndo(e, () => { const f = (dc.faults || [])[+e.dataset.fn]; if (f) { f.name = e.value.trim(); decoRedraw(); } }); });
  document.querySelectorAll("#modalSidebar [data-fk]").forEach(e => e.onchange = withUndo(() => { const f = (dc.faults || [])[+e.dataset.fk]; if (f) { f.kind = e.value; decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-fm]").forEach(e => e.onchange = withUndo(() => { const f = (dc.faults || [])[+e.dataset.fm]; if (f && S.result) { f.km = +Math.max(0, Math.min(S.result.total_km, +e.value || 0)).toFixed(2); buildSidebar(); decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-fd]").forEach(e => e.onchange = withUndo(() => { const f = (dc.faults || [])[+e.dataset.fd]; if (f) { f.dip = Math.max(-55, Math.min(55, +e.value || 0)); buildSidebar(); decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-fx]").forEach(e => e.onclick = withUndo(() => { (dc.faults || []).splice(+e.dataset.fx, 1); buildSidebar(); decoRedraw(); }));
  document.querySelectorAll("#modalSidebar [data-vk]").forEach(e => e.onchange = withUndo(() => { const v = (dc.veg || [])[+e.dataset.vk]; if (v) { v.kind = e.value; decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-va]").forEach(e => e.onchange = withUndo(() => { const v = (dc.veg || [])[+e.dataset.va]; if (v && S.result) { v.a_km = +Math.max(0, Math.min(S.result.total_km, +e.value || 0)).toFixed(2); decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-vb]").forEach(e => e.onchange = withUndo(() => { const v = (dc.veg || [])[+e.dataset.vb]; if (v && S.result) { v.b_km = +Math.max(0, Math.min(S.result.total_km, +e.value || 0)).toFixed(2); decoRedraw(); } }));
  document.querySelectorAll("#modalSidebar [data-vx]").forEach(e => e.onclick = withUndo(() => { (dc.veg || []).splice(+e.dataset.vx, 1); buildSidebar(); decoRedraw(); }));
  document.querySelectorAll("#modalSidebar [data-ul]").forEach(e => e.onchange = withUndo(() => {   // 逐段花纹：改的是「这种母岩母质用哪种花纹」
    const u = decoUnitsNow()[+e.dataset.ul];
    if (!u) return;
    if (!dc.lithMap) dc.lithMap = {};
    if (e.value === "") delete dc.lithMap[u.text]; else dc.lithMap[u.text] = e.value;
    decoRedraw();
  }));
  document.querySelectorAll("#modalSidebar [data-ud]").forEach(e => {
    armUndo(e);
    e.oninput = () => commitArmedUndo(e, () => { if (!dc.dips) dc.dips = {}; dc.dips[+e.dataset.ud] = Math.max(-85, Math.min(85, +e.value || 0)); decoRedraw(); });
    e.onchange = () => { e.value = dc.dips[+e.dataset.ud]; };
  });
  if (ori) ori.onchange = withUndo(() => { c.orientation = ori.value; computeDebounced(); });
  document.querySelectorAll('input[name="ve"]').forEach(r => r.onchange = withUndo(() => {
    c.veAuto = document.querySelector('input[name="ve"]:checked').value === "auto";
    $("cfgVe").disabled = c.veAuto;
    computeDebounced();
  }));
  const ve = $("cfgVe");
  if (ve) { armUndo(ve); ve.oninput = () => commitArmedUndo(ve, () => { const v = +ve.value; c.ve = isFinite(v) && v >= 0.1 ? v : 10; computeDebounced(); }); }
  // 界线
  document.querySelectorAll(".zrow").forEach(row => {
    const i = +row.dataset.i;
    const ze = row.querySelector(".z-elev"), zn = row.querySelector(".z-name"), zk = row.querySelector(".z-key");
    armUndo(ze); armUndo(zn); armUndo(zk);
    ze.oninput = e => commitArmedUndo(ze, () => { c.zones[i].elev = +e.target.value || 0; computeDebounced(); });
    zn.oninput = e => commitArmedUndo(zn, () => {
      const nm = e.target.value;
      c.zones[i].name = nm;
      const cb = S.builtin.colorByName;
      c.zones[i].key = cb[nm] ? nm : (nm.replace(/带$/, "") && cb[nm.replace(/带$/, "")] ? nm.replace(/带$/, "") : nm);
      zk.value = c.zones[i].key;
      row.querySelector(".swatch").style.background = cb[c.zones[i].key] || "#ccc";
      computeDebounced();
    });
    zk.oninput = e => commitArmedUndo(zk, () => {
      c.zones[i].key = e.target.value;
      row.querySelector(".swatch").style.background = (S.builtin.colorByName || {})[e.target.value] || "#ccc";
      computeDebounced();
    });
    row.querySelector(".swatch").onclick = withUndo(() => { c.zones.splice(i, 1); buildSidebar(); computeDebounced(); });
  });
  const baz = $("btnAddZone");
  if (baz) baz.onclick = withUndo(() => { c.zones.push({ elev: 1000, name: "新界线", key: "" }); buildSidebar(); });
  // 表格行（勾选即时生效，绝不触发重算或重置其他已修改行；拖动手柄调整顺序）
  document.querySelectorAll("#rowsList .rrow").forEach(row => {
    const i = +row.dataset.i;
    row.querySelector(".r-on").onchange = e => {
      const snap = snapshotState();
      const on = e.target.checked;
      const rw = c.rows[i];
      rw.on = on;
      row.classList.toggle("off", !on);
      const rh = row.querySelector(".r-rh"), bd = row.querySelector(".r-band");
      if (rh) { rh.disabled = !on; rh.placeholder = on ? "自动" : "—"; if (!on) rh.value = ""; else rh.value = rw.rh || ""; }
      if (bd) bd.disabled = !on;
      const cs = $("rowsCountStat");
      if (cs) cs.textContent = `${c.rows.length} 项中 ${c.rows.filter(x => x.on).length} 项显示`;
      // 仅在首次打开某 band 行且该行尚无分段数据时初始化该单行；绝不清空或重写其他已修改行，也不触发重算
      if (on && rw.band && S.result) {
        if (!c.rowBands) c.rowBands = {};
        if (!Array.isArray(c.rowBands[rw.key]) || !c.rowBands[rw.key].length) {
          const sg = initBandSegs(rw);
          if (sg) c.rowBands[rw.key] = sg;
        }
      } else if (!on && c.bandSel && c.bandSel.key === rw.key) {
        c.bandSel = null; hideCellBar();
      }
      pushUndo(snap);
      if (S.result) renderFigure(S.result);
    };
    const lblInp = row.querySelector(".r-lbl");
    if (lblInp) {
      armUndo(lblInp);
      lblInp.oninput = () => commitArmedUndo(lblInp, () => {
        c.rows[i].label = lblInp.value;
        if (S.result) renderFigure(S.result);
      });
    }
    const delBtn = row.querySelector(".r-del");
    if (delBtn) delBtn.onclick = e => {
      e.stopPropagation();
      const snap = snapshotState();
      const rk = c.rows[i].key, rnm = c.rows[i].label;
      c.rows.splice(i, 1);
      if (c.rowBands) delete c.rowBands[rk];
      if (c.bandSel && c.bandSel.key === rk) { c.bandSel = null; hideCellBar(); }
      pushUndo(snap);
      buildSidebar();
      if (S.result) renderFigure(S.result);
      log(`已删除自定义表格行「${rnm}」`);
    };
    const rhInp = row.querySelector(".r-rh");
    if (rhInp) rhInp.onchange = withUndo(() => {
      const v = +rhInp.value;
      c.rows[i].rh = (rhInp.value === "" || !isFinite(v)) ? 0 : Math.max(20, Math.min(200, v));
      if (S.result) renderFigure(S.result);
    });
    const bandInp = row.querySelector(".r-band");
    if (bandInp) bandInp.onchange = withUndo(e => {
      toggleBand(c.rows[i], e.target.checked);
      if (S.result) renderFigure(S.result);
    });
  });
  const addRowBtn = $("btnAddCustomRow");
  if (addRowBtn) addRowBtn.onclick = async () => {
    const nm = await uiPrompt({ title: "添加自定义表格行", label: "行标题", value: "备注" });
    if (!nm || !nm.trim()) return;
    const snap = snapshotState();
    const key = "custom_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const rw = { key, label: nm.trim(), on: true, band: true, custom: true };
    c.rows.push(rw);
    if (S.result) {
      if (!c.rowBands) c.rowBands = {};
      c.rowBands[key] = initBandSegs(rw);
      renderFigure(S.result);
    }
    pushUndo(snap);
    buildSidebar();
    log(`已添加自定义表格行「${rw.label}」（单击格子可改名、双击可拆段、拖边界调宽）`);
  };
  const rl = $("rowsList");
  if (rl) bindDragSort(rl, ".rrow", (from, to) => {
    const snap = snapshotState();
    const [r] = c.rows.splice(from, 1);
    c.rows.splice(to, 0, r);
    pushUndo(snap);
    buildSidebar();
    if (S.result) renderFigure(S.result);
  });
  // 地带界线顺序拖动
  const zw = $("zoneRows");
  if (zw) bindDragSort(zw, ".zrow", (from, to) => {
    const snap = snapshotState();
    const [z] = c.zones.splice(from, 1);
    c.zones.splice(to, 0, z);
    pushUndo(snap);
    buildSidebar(); computeDebounced();
  });
  const bindShow = (id, key, rebuild = false) => { const el2 = $(id); if (el2) el2.onchange = withUndo(e => { c.show[key] = e.target.checked; if (rebuild) buildSidebar(); if (S.result) renderFigure(S.result); }); };
  bindShow("showPoints", "points"); bindShow("showNames", "names"); bindShow("showElev", "elev");
  bindShow("showZones", "zones"); bindShow("showCompass", "compass"); bindShow("showAxis", "axis"); bindShow("showElevAxis", "elevAxis");
  bindShow("showElevAxisRight", "elevAxisRight");
  bindShow("showSegGuides", "segGuides"); bindShow("showEndTags", "endTags"); bindShow("showScaleBar", "scaleBar"); bindShow("showScaleText", "scaleText");
  bindShow("showSoilStrip", "soilStrip", true); bindShow("showSoilStripExport", "soilStripExport");
  document.querySelectorAll("#themeSeg .theme-btn").forEach(b => b.onclick = () => applyThemePreset(b.dataset.theme));
  const tsSel = $("layTableStyle");
  if (tsSel) tsSel.onchange = withUndo(() => { c.layout.tableStyle = tsSel.value; if (S.result) renderFigure(S.result); });
  const bindLayText = (id, key) => { const el2 = $(id); if (el2) { armUndo(el2); el2.oninput = () => commitArmedUndo(el2, () => { c.layout[key] = el2.value; if (S.result) renderFigure(S.result); }); } };
  bindLayText("layFigTitle", "figTitle"); bindLayText("layEndLeft", "endLeft"); bindLayText("layEndRight", "endRight");
  // 版式
  if (!c.layout) c.layout = {};
  // 版式绑定：滑块/数字输入双向同步（数字框 id = 滑块 id + N）
  const bindLay = (id, key, isNum = true) => {
    const inp = $(id);
    const num = $(id + "N");
    armUndo(inp); armUndo(num);
    const onVal = (src) => {
      const srcEl = src === "num" ? num : inp;
      commitArmedUndo(srcEl, () => {
        if (isNum) {
          let v = +(src === "num" ? num.value : inp.value);
          if (!isFinite(v)) return;
          if (num && num.min !== "" ) v = Math.max(+num.min, Math.min(+num.max || 1e9, v));
          c.layout[key] = v;
          if (inp) inp.value = v;
          if (num && src !== "num") num.value = v;
        } else {
          c.layout[key] = inp.value;
        }
        if (S.result) renderFigure(S.result);
      });
    };
    if (inp) { inp.oninput = () => onVal("range"); inp.onchange = () => onVal("range"); }
    if (num) {
      // input：键入/微调箭头即时生效（去抖渲染）；change：失焦钳制
      let t = null;
      num.oninput = () => {
        onVal("num");
        clearTimeout(t);
        t = setTimeout(() => { if (S.result) renderFigure(S.result); }, 200);
      };
      num.onchange = () => onVal("num");
    }
  };
  // 图幅宽度仅数字输入
  const fw = $("layFigWN");
  if (fw) fw.onchange = withUndo(() => {
    let v = +fw.value || 0;
    v = Math.max(0, Math.min(6000, v));
    fw.value = v; c.layout.figW = v;
    if (S.result) renderFigure(S.result);
  });
  bindLay("layTerrainH", "terrainH"); bindLay("layTopPad", "topPad");
  bindLay("layStripH", "stripH"); bindLay("layRowH", "rowH"); bindLay("layFont", "fontScale");
  bindLay("layT1", "terr1", false); bindLay("layT2", "terr2", false); bindLay("layT3", "terr3", false);
  document.querySelectorAll('input[name="terrStyle"]').forEach(r => r.onchange = withUndo(e => {
    if (!e.target.checked) return;
    c.layout.terrStyle = e.target.value;
    if (S.result) renderFigure(S.result);
  }));
  bindLay("layBandH", "terrBandH");
  {   // 表层色带厚度：动滑块 / 改数字即转为手动（手动 0 = 不画色带）；选「自动」时数值框显示自动取值
    const bandInputs = [$("layBandH"), $("layBandHN")].filter(Boolean);
    const syncBand = () => {
      const auto = bandAutoOf(c.layout), v = auto ? autoTerrBandH(c.layout.terrainH) : (c.layout.terrBandH || 0);
      document.querySelectorAll('input[name="layBandAuto"]').forEach(r => { r.checked = (r.value === "auto") === auto; });
      if ($("layBandH")) $("layBandH").value = v;
      if ($("layBandHN")) $("layBandHN").value = v;
      if ($("layBandHint")) $("layBandHint").textContent = auto ? "随图幅取值" : (v > 0 ? "" : "不画色带");
    };
    bandInputs.forEach(inp => ["oninput", "onchange"].forEach(h => {
      const orig = inp[h];
      inp[h] = e => { const wasAuto = bandAutoOf(c.layout); orig(e); c.layout.terrBandAuto = false; syncBand(); if (wasAuto && S.result) renderFigure(S.result); };   // orig 画的那一帧还是自动厚度
    }));
    document.querySelectorAll('input[name="layBandAuto"]').forEach(r => r.onchange = withUndo(() => {
      const auto = document.querySelector('input[name="layBandAuto"]:checked').value === "auto";
      if (!auto) c.layout.terrBandH = +($("layBandHN").value || 0);   // 转手动：从当前显示的厚度开始，图面不跳
      c.layout.terrBandAuto = auto;
      syncBand();
      if (S.result) renderFigure(S.result);
    }));
  }
  const tlSoil = $("layTerrLineSoil");
  if (tlSoil) tlSoil.onchange = withUndo(e => {
    c.layout.terrLine = e.target.checked ? "soil" : "color";
    if (S.result) renderFigure(S.result);
  });
  const lcSel = $("layLineColor");
  if (lcSel) {
    armUndo(lcSel);
    lcSel.oninput = () => commitArmedUndo(lcSel, () => {
      c.layout.terrLine = "color";
      c.layout.terrLineColor = lcSel.value;
      if (tlSoil) tlSoil.checked = false;
      if (S.result) renderFigure(S.result);
    });
  }
  document.querySelectorAll('#figModal input[name="codeScheme"]').forEach(r => r.onchange = e => {
    if (e.target.checked) applyCodeScheme(e.target.value);
  });
  const clSel = $("layColorLevel");
  if (clSel) clSel.onchange = () => applyColorLevel(clSel.value);
  const rclSel = $("rowColorLevel");
  if (rclSel) rclSel.onchange = () => applyColorLevel(rclSel.value);
  const layReset = $("btnLayReset");
  if (layReset) layReset.onclick = () => {
    const snap = snapshotState();
    c.layout = defaultLayoutCfg();
    pushUndo(snap);
    buildSidebar();
    if (S.result) renderFigure(S.result);
    log("版式已恢复默认");
  };
  const paramsReset = $("btnParamsReset");
  if (paramsReset) paramsReset.onclick = () => {
    const snap = snapshotState();
    c.veAuto = true; c.ve = 10; c.orientation = "high_left"; c.axisStep = 0;
    c.sampleStep = 20; c.extendsM = 0; c.smoothAuto = true; c.smoothTol = 40; c.curveRound = 25;
    pushUndo(snap);
    buildSidebar(); computeDebounced();
    log("断面参数已恢复默认");
  };
  const elemsReset = $("btnElemsReset");
  if (elemsReset) elemsReset.onclick = async () => {
    const snap = snapshotState();
    const lvChanged = (c.colorLevel || "tz") !== "tz";
    c.show = defaultShowCfg();
    c.colorLevel = "tz";
    c.cellSel = null; c.bandSel = null; hideCellBar();
    c.rows = [
      { key: "code", label: "土种编号", on: true, band: true },
      { key: "tz", label: "三普土种", on: true, band: true },
      { key: "profile", label: "剖面构型", on: false, band: true },
      { key: "lith", label: "母岩母质", on: true, band: true },
      { key: "geo", label: "地貌类型", on: true, band: true },
      { key: "ts", label: "土属", on: false, band: true },
      { key: "yl", label: "亚类", on: false, band: true },
      { key: "tl", label: "土类", on: false, band: true },
      { key: "admin", label: "行政区", on: false, band: true },
    ];
    c.rowBands = null;
    if (lvChanged) {
      (S.table || []).forEach(r => { if (r) { r.code = ""; r.codeManual = false; } });
      if (S.result) await compute(true);
      renderPointsTable();
      renderCodesTable();
    } else if (S.result && $("figure") && $("figure").__dragCtx) {
      c.rowBands = {};
      c.rows.forEach(rw => { if (rw.band) { const sg = initBandSegs(rw); if (sg) c.rowBands[rw.key] = sg; } });
    }
    buildSidebar();
    if (S.result) renderFigure(S.result);
    pushUndo(snap);
    log("制图要素已恢复默认");
  };
  const decoReset = $("btnDecoReset");
  if (decoReset) decoReset.onclick = () => {
    const snap = snapshotState();
    DECO.pick = false;
    if ($("figure")) $("figure").style.cursor = "";
    c.deco = decoDefaults();
    pushUndo(snap);
    buildSidebar();
    if (S.result) renderFigure(S.result);
    log("断面装饰已恢复默认");
  };
  const ffSel = $("layFontFam"), fsSel = $("layFontScope"), fssSel = $("layFSScope");
  if (ffSel) ffSel.onchange = withUndo(() => { c.layout.fontFamily = ffSel.value; if (S.result) renderFigure(S.result); });
  if (fsSel) fsSel.onchange = withUndo(() => { c.layout.fontScope = fsSel.value; if (S.result) renderFigure(S.result); });
  if (fssSel) fssSel.onchange = withUndo(() => { c.layout.fontScaleScope = fssSel.value; if (S.result) renderFigure(S.result); });
  // 卡片头：点标题折叠 / 展开（卡片头上的按钮已阻止冒泡，不会误折叠）
  document.querySelectorAll(".ghead").forEach(h => h.onclick = () => {
    const sec = h.parentElement;
    sec.classList.toggle("closed");
    const t = sec.dataset.g;
    if (t) S.__grp[t] = sec.classList.contains("closed");
  });
}

/* ---------------- 行编辑落地（表格单元格 / 地图断面核对信息卡共用） ---------------- */
/* 行编辑落地：里程改动沿线重定位、自绘模式直改计算结果、band 行按新值重新分段，随后重绘并重算 */
function applyRowEdit(i, k, v) {
  const row = S.table[i];
  if (k === "ch" && row) row.chManual = true;
  if (k === "code" && row) row.codeManual = true;
  if (k === "elev" && row) row.elevManual = true;
  if (k === "ch" && isFinite(v) && v >= 0) autoFillRowFromChainage(i, v);   // 改里程（含 0 km）= 沿线移动该点
  const isTax = k === "tz" || k === "ts" || k === "yl" || k === "tl";
  // 改分类字段时清空旧编号，保证导入/自绘模式均按当前层级重算
  if (isTax && row) { row.code = ""; row.codeManual = false; }
  // 自绘模式：后端不接收表格 override——前端直改计算结果，图即时更新
  if (S.useCustom && S.result && row) {
    const noS = String(row.no);
    const kk = k === "ch" ? "ch_km" : k;
    const pR = S.result.points.find(q => String(q.no) === noS);
    const sgR = S.result.segments.find(q => String(q.no) === noS);
    if (pR && kk in pR) pR[kk] = v;
    if (sgR && kk in sgR) sgR[kk] = v;
    if (k === "name") {
      // 同步更新自绘点名称，避免重算/删点失配
      const pr = currentProfile();
      const idx = Number(row.no) - 1;
      if (pr && idx >= 0 && idx < pr.drawPts.length) { pr.drawPts[idx][2] = v; S.map.pts = pr.drawPts.slice(); }
    }
    if (isTax && sgR) {
      const lv = S.cfg.colorLevel || "tz";
      const tbl2 = S.cfg.codeScheme === "county" && S.builtinCounty ? S.builtinCounty : S.builtin;
      const keyVal = sgR[lv];
      const rec = keyVal ? (tbl2.codes || []).find(r2 => r2[lv] === keyVal) : null;
      const cd = rec ? levelRecCode(rec, lv) : "";
      if (cd) { sgR.code = cd; if (pR) pR.code = cd; row.code = cd; }
      const col = levelColorOf(tbl2, lv, sgR.tz, sgR.ts, sgR.yl, sgR.tl);
      if (col) { sgR.color = col; if (pR) pR.color = col; }
    }
  }
  // band 行字段被编辑：未手工修改过的 band 行按新值重新自动分段；已手工编辑/取色的行保留自定义分段，仅通过 refreshBandTexts 同步未改段
  const rebuildKeys = isTax ? [k, "code"] : [k];
  if ($("figure") && $("figure").__dragCtx) {
    rebuildKeys.forEach(rk => {
      const rw = S.cfg.rows.find(r => r.key === rk);
      if (rw && rw.band) {
        const cur = S.cfg.rowBands && S.cfg.rowBands[rk];
        const locked = Array.isArray(cur) && cur.some(sg => sg.edited || sg.colorManual);
        if (!locked) {
          const sg2 = initBandSegs(rw);
          if (sg2) { if (!S.cfg.rowBands) S.cfg.rowBands = {}; S.cfg.rowBands[rk] = sg2; }
        }
      }
    });
  }
  // 编辑影响土种名/编号时，其余 band 段的 text/色同步（保留边界几何）——地形表层色随之更新
  Object.keys(S.cfg.rowBands || {}).forEach(refreshBandTexts);
  if (isTax) renderPointsTable();
  if (S.result) renderFigure(S.result);
  computeDebounced();
  markDirty(true);
}
/* 输入写入表格行（人工编辑）并防抖落地，首个落地前压入撤销快照。
 * 落地时按行对象重新定位——期间若重算，行序可能变化 */
function queueRowEdit(row, k, v, inp, onApplied) {
  if (!inp.__uPushed) {
    const snap = inp.__snap || snapshotState();
    row[k] = v; row.manual = true;
    if (k === "ch") row.chManual = true;
    if (k === "code") row.codeManual = true;
    if (k === "elev") row.elevManual = true;
    pushUndo(snap);
    inp.__snap = null;
    inp.__uPushed = true;
  } else {
    row[k] = v; row.manual = true;
    if (k === "ch") row.chManual = true;
    if (k === "code") row.codeManual = true;
    if (k === "elev") row.elevManual = true;
  }
  clearTimeout(inp.__uResetT);
  inp.__uResetT = setTimeout(() => { inp.__uPushed = false; inp.__snap = null; }, 800);
  clearTimeout(inp.__t);
  inp.__t = setTimeout(() => {
    const i = S.table.indexOf(row);
    if (i < 0) return;
    applyRowEdit(i, k, v);
    inp.__applied = String(v);
    if (onApplied) onApplied();     // 信息卡用它给出「已同步」反馈
  }, 600);
}

/* ---------------- 断面点表格 ---------------- */
const PT_COLS = [
  { k: "no", t: "点编号", w: 60, num: true },
  { k: "name", t: "地名", w: 90 },
  { k: "ch", t: "里程 km", w: 70, num: true },
  { k: "elev", t: "海拔 m", w: 70, num: true },
  { k: "code", t: "土种编号", w: 70 },
  { k: "tz", t: "土种", w: 200 },
  { k: "ts", t: "土属", w: 150 },
  { k: "yl", t: "亚类", w: 110 },
  { k: "tl", t: "土类", w: 80 },
  { k: "geo", t: "地貌类型", w: 90 },
  { k: "profile", t: "剖面构型", w: 100 },
  { k: "admin", t: "行政区", w: 90 },
  { k: "lith", t: "母岩母质", w: 110 },
];

function renderPointsTable() {
  const tbl = $("pointsTable");
  if (!tbl) return;
  const lvMeta = COLOR_LV_META[S.cfg.colorLevel || "tz"] || COLOR_LV_META.tz;
  let html = "<thead><tr><th></th><th title=\"在地图上定位此点（进入地图核对）\">地图</th>" + PT_COLS.map(c2 => `<th style="min-width:${c2.w}px">${c2.k === "code" ? lvMeta.codeLabel : c2.t}</th>`).join("") + "<th title=\"地名/点位/高程 标注开关\">标注</th><th>来源</th><th></th></tr></thead><tbody>";
  const segByNo = new Map(((S.result && S.result.segments) || []).map(sg => [String(sg.no), sg]));
  S.table.forEach((r, i) => {
    const flash = S.__flashRow != null && r.no === S.__flashRow;
    const sg = segByNo.get(String(r.no)) || {};
    html += `<tr data-i="${i}" class="${flash ? "row-flash" : ""}"><td class="grip"><span class="gripd" title="拖动调整顺序（里程随之重新分配）">${ic("grip")}</span></td>`
      + `<td class="loc"><button type="button" class="btn icon tiny ghost" data-loc="${i}" title="在地图上定位此点（进入地图核对，对照位置修改信息）">${ic("locate", "sm")}</button></td>` + PT_COLS.map(c2 => {
        const ph = c2.k === "geo" ? (sg.geo || "") : c2.k === "lith" ? (sg.lith || parentOf(r.tz, r.tl, r.ts, r.yl) || "") : "";
        return `<td class="${c2.num ? "num" : ""}"><input data-k="${c2.k}" value="${esc(r[c2.k])}"${ph ? ` placeholder="${esc(ph)}"` : ""}/></td>`;
      }).join("")
      + `<td class="chk"><input type="checkbox" class="lbl-ck" title="地名/点位/高程 标注开关" ${r.lbl === false ? "" : "checked"}/></td>`
      + `<td><span class="tag ${r.manual ? "manual" : ""}">${r.manual ? "手工" : "数据"}</span></td>`
      + `<td class="acts"><button type="button" class="btn icon sm ghost danger" data-del="${i}" title="删除此点（5 秒内可撤销）">${ic("trash", "sm")}</button></td></tr>`;
  });
  html += "</tbody>";
  tbl.innerHTML = html;
  const tap = $("btnTableAutoPts");
  if (tap) tap.disabled = !(S.useCustom && currentProfile().drawLine.length >= 2);
  if (S.__flashRow != null) {
    const fr = tbl.querySelector("tr.row-flash");
    if (fr) { fr.scrollIntoView({ block: "center" }); setTimeout(() => fr.classList.remove("row-flash"), 2600); }
    S.__flashRow = null;
  }
  tbl.querySelectorAll("td input").forEach(inp => {
    inp.onfocus = () => { if (!inp.__snap) inp.__snap = snapshotState(); };
    inp.onblur = () => { inp.__snap = null; inp.__uPushed = false; };
    inp.oninput = () => {
      const i = +inp.closest("tr").dataset.i, k = inp.dataset.k;
      let v = inp.value;
      if (["no", "ch", "elev"].includes(k)) v = +v || 0;
      queueRowEdit(S.table[i], k, v, inp);
    };
  });
  // 表格「定位」：进入地图核对该断面点（地图上可对照位置查看/修改信息）
  tbl.querySelectorAll("button[data-loc]").forEach(b => b.onclick = () => { const r = S.table[+b.dataset.loc]; if (r) reviewEnter(r.no); });
  tbl.querySelectorAll("input.lbl-ck").forEach(ck => ck.onchange = () => {
    const snap = snapshotState();
    const i = +ck.closest("tr").dataset.i;
    S.table[i].lbl = ck.checked;
    pushUndo(snap);
    if (S.result) renderFigure(S.result);
  });
  tbl.querySelectorAll("button[data-del]").forEach(b => b.onclick = async () => {
    const delSnap = snapshotState();
    // 删除前快照：判断被删行是否为里程首/末点（仅端点删除才修剪断面线，中间点不影响）
    const chsBefore = S.table.map(r => +r.ch).filter(v => isFinite(v));
    const chMinB = chsBefore.length ? Math.min(...chsBefore) : 0;
    const chMaxB = chsBefore.length ? Math.max(...chsBefore) : 0;
    const delIdx = +b.dataset.del, prDel = currentProfile();
    const before = {
      row: S.table[delIdx], idx: delIdx, profileId: prDel.id,
      table: JSON.parse(JSON.stringify(S.table)),
      line: prDel.drawLine.map(q => q.slice()), pts: prDel.drawPts.map(q => q.slice()),
    };   // 供「撤销删除」完整恢复（含后续行 no）
    const row = S.table.splice(delIdx, 1)[0];
    pushUndo(delSnap);
    const wasFirst = row && Math.abs(+row.ch - chMinB) < 0.01;
    const wasLast = row && Math.abs(+row.ch - chMaxB) < 0.01;
    if (S.useCustom && row) {
      // 自绘模式：后端按 pr.drawPts 1-based 下标生成 no；先按编号下标、再按名称匹配删除，并同步前移后续行 no 防错位
      const pr = currentProfile();
      const num = String(row.no).replace(/^(地点|点)/, "");
      const noInt = Number(num);
      let rmIdx = (Number.isInteger(noInt) && noInt >= 1 && noInt <= pr.drawPts.length) ? (noInt - 1) : -1;
      if (rmIdx < 0) {
        rmIdx = pr.drawPts.findIndex(p => {
          const pn = String(p[2] || "").replace(/^(地点|点)/, "");
          return pn === num || (row.name && p[2] === row.name);
        });
      }
      if (rmIdx >= 0) {
        pr.drawPts.splice(rmIdx, 1);
        S.table.forEach(r2 => {
          const n2 = Number(r2.no);
          if (Number.isInteger(n2) && n2 > rmIdx + 1) r2.no = n2 - 1;
        });
        S.map.pts = pr.drawPts.slice();
        // 仅当被删的是里程首/末点才修剪对应一侧（删中间点不影响断面长度）；
        // 等距布点的末点里程天然小于线长（尾段不满一个间隔），不能以"末点距线端的差"作修剪判据
        if (pr.drawPts.length >= 2 && pr.drawLine.length >= 2) {
          const chs = S.table.map(r => +r.ch).filter(v => isFinite(v) && v >= 0);
          if (chs.length >= 2) {
            const lenM = lineLenKm(pr.drawLine) * 1000;
            let a = 0, bb = lenM;
            if (S.result && S.result.flip) {   // 翻转断面：图面左端 = 线终点，修剪方向对调
              if (wasFirst) bb = lenM - Math.min(...chs) * 1000;
              if (wasLast) a = lenM - Math.max(...chs) * 1000;
            } else {
              if (wasFirst) a = Math.min(...chs) * 1000;
              if (wasLast) bb = Math.max(...chs) * 1000;
            }
            if (a > 1 || bb < lenM - 1) {
              pr.drawLine = trimLineToCh(pr.drawLine, a, bb);
              S.map.draw = pr.drawLine.map(q => [q[0], q[1]]);
              log(`端点删除：断面线已修剪至 ${((bb - a) / 1000).toFixed(2)} km`);
            }
          }
        }
        updateDrawSources();
        try {
          await invoke("set_custom_line", { pts: pr.drawLine.map(q => [q[0], q[1]]), epsg: 4326 });   // 修剪后的线同步后端
          await commitCustomPoints();
        } catch (e) { log("线/点提交失败: " + e, "err"); }
      } else {
        log(`未匹配到断面点（${row.name || "点" + row.no}），表格行已删除；若再次生成该点可能恢复`, "warn");
      }
    }
    renderPointsTable();   // 删除后重渲染（即使自绘同步失败也保证表格更新）
    computeDebounced();    // 重算后 renderFigure 与表格以新结果为准（图/表同步）
    uiToast(`已删除断面点 ${row.no}${row.name ? "（" + row.name + "）" : ""}`, "撤销", () => undoDeletePoint(before));
  });
  const reorder = (from, to) => {
    if (to < 0 || to >= S.table.length || to === from) return;
    const snap = snapshotState();
    if (S.useCustom) {
      // 自绘模式：按行的实际 drawPts 下标重排，并同步更新编号映射（避免按里程排序下标误挪点）
      const pr = currentProfile();
      const idxF = Number(S.table[from]?.no) - 1, idxT = Number(S.table[to]?.no) - 1;
      if (idxF >= 0 && idxF < pr.drawPts.length && idxT >= 0 && idxT < pr.drawPts.length) {
        const [pp] = pr.drawPts.splice(idxF, 1);
        pr.drawPts.splice(idxT, 0, pp);
        S.map.pts = pr.drawPts.slice();
        updateDrawSources();
      }
      const [mv] = S.table.splice(from, 1);
      S.table.splice(to, 0, mv);
      renderPointsTable();
      pushUndo(snap);
      commitCustomPoints().then(() => computeDebounced()).catch(e => log("点集提交失败: " + e, "err"));
      log(`断面点顺序已调整：${mv.name}（点${mv.no}）移至第 ${to + 1} 位`);
      return;
    }
    const chsSorted = S.table.map(r => r.ch).sort((a, b) => a - b);
    const [mv] = S.table.splice(from, 1);
    S.table.splice(to, 0, mv);
    S.table.forEach((r, k) => { r.ch = chsSorted[k]; r.manual = true; r.chManual = true; });
    renderPointsTable();
    pushUndo(snap);
    computeDebounced();
    log(`断面点顺序已调整：${mv.name}（点${mv.no}）移至第 ${to + 1} 位`);
  };
  // 行顺序：统一拖动引擎（与图层面板一致，插入线指示落点）
  bindDragSort(tbl, "tbody tr", (from, to) => reorder(from, to));
}

/* 撤销上一次删点：完整还原表格（含后续行 no）与自绘线/点 */
function undoDeletePoint(snap) {
  if (!snap || !snap.row) return;
  const pr = currentProfile();
  if (snap.profileId != null && pr.id !== snap.profileId) { log("已切换断面，无法恢复上一个断面的删点", "warn"); return; }
  S.table = Array.isArray(snap.table) ? snap.table : S.table;
  if (S.useCustom && snap.pts) {
    pr.drawLine = snap.line; pr.drawPts = snap.pts;
    syncProfileToMap();
    updateDrawSources();
    invoke("set_custom_line", { pts: pr.drawLine.map(q => [q[0], q[1]]), epsg: 4326 })
      .then(() => commitCustomPoints()).then(() => computeDebounced()).catch(e => log("撤销失败: " + e, "err"));
  } else computeDebounced();
  renderPointsTable();
  log(`已撤销删除：断面点 ${snap.row.no}`);
}

const COLOR_LV_META = {
  tz: { name: "土种", codeLabel: "土种编号", lvCn: "土种" },
  ts: { name: "土属", codeLabel: "土属编号", lvCn: "土属" },
  yl: { name: "亚类", codeLabel: "亚类编号", lvCn: "亚类" },
  tl: { name: "土类", codeLabel: "土类编号", lvCn: "土类" },
};
const COLOR_LV_KEYS = ["tz", "ts", "yl", "tl"];
function levelRecCode(r, lv) {
  if (!r) return "";
  return lv === "tl" ? (r.tl_code || "") : lv === "yl" ? (r.yl_code || "") : lv === "ts" ? (r.ts_code || "") : (r.code || "");
}
function colorLevelSelectHtml(id, curLv) {
  const opts = [["tz", "土种（默认）"], ["ts", "土属（1~124）"], ["yl", "亚类（1~33）"], ["tl", "土类（1~14）"]];
  return `<div class="row" title="设置表格色带、编号、对应名称行与地形表层的分类层级：土属按《土属编号》顺序编号，亚类/土类按分类排序编号">
    <label>表格分类层级</label>
    <select id="${id}" class="fill">
      ${opts.map(([v, n]) => `<option value="${v}" ${(curLv || "tz") === v ? "selected" : ""}>${n}</option>`).join("")}
    </select>
  </div>`;
}
function syncRowsForColorLevel(rows, lv) {
  if (!Array.isArray(rows)) return;
  const meta = COLOR_LV_META[lv] || COLOR_LV_META.tz;
  const codeRow = rows.find(r => r.key === "code");
  if (codeRow) codeRow.label = meta.codeLabel;
  COLOR_LV_KEYS.forEach(k => {
    const rw = rows.find(r => r.key === k);
    if (rw) rw.on = (k === lv);
  });
  const codeIdx = rows.findIndex(r => r.key === "code");
  const lvIdx = rows.findIndex(r => r.key === lv);
  if (codeIdx >= 0 && lvIdx >= 0 && lvIdx !== codeIdx + 1) {
    const [lvRow] = rows.splice(lvIdx, 1);
    const ins = rows.findIndex(r => r.key === "code") + 1;
    rows.splice(ins, 0, lvRow);
  }
}
function levelColorOf(tbl, lv, tz, ts, yl, tl) {
  const byLv = (tbl && tbl.colorByLevel) || {}, byNm = (tbl && tbl.colorByName) || {};
  const chain = lv === "tl" ? [["土类", tl]]
    : lv === "yl" ? [["亚类", yl], ["土类", tl]]
    : lv === "ts" ? [["土属", ts], ["亚类", yl], ["土类", tl]]
    : [["土种", tz], ["土属", ts], ["亚类", yl], ["土类", tl]];
  for (const [k, nm] of chain) {
    if (!nm) continue;
    if (byLv[k + "|" + nm]) return byLv[k + "|" + nm];
    if (byNm[nm]) return byNm[nm];
  }
  return "#cccccc";
}
function levelCodeRows(all, lv) {
  const cmpCode = (a, b) => {
    const na = Number(a.code), nb = Number(b.code);
    if (Number.isFinite(na) && Number.isFinite(nb) && a.code !== "" && b.code !== "") return na - nb;
    return String(a.code || "").localeCompare(String(b.code || ""), "zh-Hans-CN");
  };
  if (lv === "tz") return all.map(r => ({ code: r.code, tl: r.tl, yl: r.yl, ts: r.ts, tz: r.tz }));
  const seen = new Set(), out = [];
  for (const r of all) {
    const key = lv === "tl" ? r.tl : lv === "yl" ? `${r.tl}|${r.yl}` : `${r.tl}|${r.yl}|${r.ts}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      code: levelRecCode(r, lv),
      tl: r.tl, yl: lv === "tl" ? "" : r.yl, ts: (lv === "ts") ? r.ts : "", tz: "",
    });
  }
  out.sort(cmpCode);
  return out;
}
function renderCodesTable() {
  const tbl = $("codesTable");
  if (!tbl) return;
  const lv = S.cfg.colorLevel || "tz", meta = COLOR_LV_META[lv] || COLOR_LV_META.tz;
  const tabBtn = $("tabCodesBtn");
  if (tabBtn) tabBtn.textContent = `${meta.name}编码表`;
  const useCounty = S.cfg.codeScheme === "county" && S.builtinCounty;
  const srcTbl = useCounty ? S.builtinCounty : S.builtin;
  const all = levelCodeRows(srcTbl.codes || [], lv);
  const q = ($("codeSearch")?.value || "").trim();
  const rows = all.filter(r => !q || [r.code, r.tz, r.ts, r.yl, r.tl].some(v => String(v || "").includes(q)));
  const cols = lv === "tl" ? "<th>编号</th><th>色</th><th>土类</th>"
    : lv === "yl" ? "<th>编号</th><th>色</th><th>土类</th><th>亚类</th>"
    : lv === "ts" ? "<th>编号</th><th>色</th><th>土类</th><th>亚类</th><th>土属</th>"
    : "<th>编号</th><th>色</th><th>土类</th><th>亚类</th><th>土属</th><th>土种</th>";
  tbl.innerHTML = `<thead><tr>${cols}</tr></thead><tbody>`
    + rows.slice(0, 500).map(r => {
      const col = levelColorOf(srcTbl, lv, r.tz, r.ts, r.yl, r.tl);
      const cells = lv === "tl" ? `<td>${esc(r.tl)}</td>`
        : lv === "yl" ? `<td>${esc(r.tl)}</td><td>${esc(r.yl)}</td>`
        : lv === "ts" ? `<td>${esc(r.tl)}</td><td>${esc(r.yl)}</td><td>${esc(r.ts)}</td>`
        : `<td>${esc(r.tl)}</td><td>${esc(r.yl)}</td><td>${esc(r.ts)}</td><td>${esc(r.tz)}</td>`;
      return `<tr><td class="num">${esc(r.code)}</td><td><span class="swatch" style="background:${esc(col)}"></span></td>${cells}</tr>`;
    }).join("") + "</tbody>";
  const cc = $("codeCount");
  if (cc) cc.textContent = `${meta.name}级 ${rows.length} 条` + (rows.length > 500 ? "（显示前 500）" : "");
}

/* ---------------- 撤销 / 重做 ---------------- */
const UNDO = { u: [], r: [], cap: 80 };
function snapshotState() {
  const pr = currentProfile();
  return JSON.stringify({
    cfg: S.cfg, table: S.table,
    prof: pr ? { id: pr.id, drawLine: pr.drawLine, drawPts: pr.drawPts } : null,
  });
}
function pushUndo(prevSnap) {
  if (!prevSnap || prevSnap === snapshotState()) return;
  if (UNDO.u.length && UNDO.u[UNDO.u.length - 1] === prevSnap) return;
  UNDO.u.push(prevSnap);
  if (UNDO.u.length > UNDO.cap) UNDO.u.shift();
  UNDO.r.length = 0;
  markDirty(true);
}
/* 撤销辅助：离散控件执行前后自动入栈；连续控件（滑块/文本/取色）一次编辑脉冲只入栈 1 步 */
function withUndo(fn) {
  return function(...args) {
    const snap = snapshotState();
    const ret = fn.apply(this, args);
    pushUndo(snap);
    return ret;
  };
}
function armUndo(el) {
  if (!el || el.__uArmed) return;
  el.__uArmed = true;
  const capture = () => { if (!el.__uSnap && !el.__uPushed) el.__uSnap = snapshotState(); };
  el.addEventListener("pointerdown", capture);
  el.addEventListener("focus", capture);
  const release = () => { el.__uSnap = null; el.__uPushed = false; clearTimeout(el.__uT); };
  el.addEventListener("blur", release);
  el.addEventListener("change", () => { clearTimeout(el.__uT); el.__uT = setTimeout(release, 50); });
}
function commitArmedUndo(el, mutateFn) {
  if (!el) return mutateFn();
  if (!el.__uPushed) {
    const snap = el.__uSnap || snapshotState();
    mutateFn();
    pushUndo(snap);
    el.__uSnap = null;
    el.__uPushed = true;
  } else {
    mutateFn();
  }
  clearTimeout(el.__uT);
  el.__uT = setTimeout(() => { el.__uPushed = false; el.__uSnap = null; }, 800);
}
function computeSigOf(cfg, table) {
  const c = cfg || {};
  return JSON.stringify({
    lineIndex: c.lineIndex, ptNoField: c.ptNoField, ptNameField: c.ptNameField,
    filterMode: c.filterMode, filterField: c.filterField, filterValue: c.filterValue, filterDist: c.filterDist,
    orientation: c.orientation, veAuto: c.veAuto, ve: c.ve,
    sampleStep: c.sampleStep, extendsM: c.extendsM, smoothAuto: c.smoothAuto, smoothTol: c.smoothTol,
    zones: c.zones, codeScheme: c.codeScheme, colorLevel: c.colorLevel,
    soilTL: c.soilTL, soilYL: c.soilYL, soilTS: c.soilTS, soilTZ: c.soilTZ,
    soilAdmin: c.soilAdmin, soilLith: c.soilLith, soilGEO: c.soilGEO,
    table: (table || []).map(r => r ? [r.no, r.name, r.ch, r.elev, r.code, r.tz, r.ts, r.yl, r.tl, r.geo, r.admin, r.lith, r.manual, r.chManual, r.codeManual, r.elevManual] : null),
  });
}
async function applyState(snap) {
  const prevCompSig = computeSigOf(S.cfg, S.table);
  const s = JSON.parse(snap);
  S.cfg = s.cfg;
  S.table = s.table;
  const nextCompSig = computeSigOf(S.cfg, S.table);
  let geoChanged = false;
  if (s.prof) {
    const pr = S.profiles.find(x => x.id === s.prof.id);
    if (pr && (JSON.stringify(pr.drawLine) !== JSON.stringify(s.prof.drawLine) || JSON.stringify(pr.drawPts) !== JSON.stringify(s.prof.drawPts))) {
      pr.drawLine = s.prof.drawLine || [];
      pr.drawPts = s.prof.drawPts || [];
      geoChanged = true;
      if (pr.id === S.activeProfile) {
        syncProfileToMap();
        updateProfileStat();
      }
    }
  }
  buildSidebar(); renderPointsTable(); renderCodesTable();
  const bar = $("cellBar");
  if (bar && bar.style.display !== "none") {
    if (S.cfg.bandSel && S.cfg.rowBands && Array.isArray(S.cfg.rowBands[S.cfg.bandSel.key]) && S.cfg.bandSel.k < S.cfg.rowBands[S.cfg.bandSel.key].length) {
      const bk = S.cfg.bandSel.key, kk = S.cfg.bandSel.k;
      const sg = S.cfg.rowBands[bk][kk];
      bar.dataset.band = bk; bar.dataset.bandK = kk;
      if ($("bandText")) { $("bandText").value = sg.text == null || sg.text === "—" ? "" : String(sg.text); $("bandText").__uSnap = null; $("bandText").__uPushed = false; }
      if ($("bandColor")) { $("bandColor").__uSnap = null; $("bandColor").__uPushed = false; }
      syncBandBarVals(bk, kk);
    } else if (FIG_SCULPT.on) {
      syncSculptBar();
    } else if (S.cfg.cellSel == null && !bar.dataset.ptNo) {
      hideCellBar();
    }
  }
  if (geoChanged && S.useCustom) {
    const pr = currentProfile();
    try {
      if (pr && pr.drawLine.length >= 2) await invoke("set_custom_line", { pts: pr.drawLine.map(q => [q[0], q[1]]), epsg: 4326 });
      await commitCustomPoints();
    } catch (_) {}
    await compute(false);
  } else {
    if (S.result) renderFigure(S.result);
    if (prevCompSig !== nextCompSig) computeDebounced();
  }
  reviewRefresh();
  markDirty(true);
}
function doUndo() {
  if (!UNDO.u.length) { log("无可撤销操作"); return; }
  UNDO.r.push(snapshotState());
  applyState(UNDO.u.pop());
  log("已撤销");
}
function doRedo() {
  if (!UNDO.r.length) { log("无可重做操作"); return; }
  UNDO.u.push(snapshotState());
  applyState(UNDO.r.pop());
  log("已重做");
}
document.addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === "s") { e.preventDefault(); saveProject(false); return; }
  // 输入框/文本域或模态框内保留浏览器原生文本撤销/重做，不劫持（同时检查 e.target 与 activeElement）
  const ae = document.activeElement, tgt = e.target;
  const isEd = el => !!(el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)));
  if (document.querySelector(".ov") || isEd(tgt) || isEd(ae)) return;
  const ws = ($("app") || {}).dataset ? $("app").dataset.ws : "map";
  const canMapDrawUndo = ws === "map" && ((S.map.mode === "line" && S.map.drawHist.length) || (S.map.mode === "point" && S.map.ptsHist.length));
  if (k === "z" && !e.shiftKey) {
    e.preventDefault();
    if (canMapDrawUndo) window.__undoMapDraw && window.__undoMapDraw();
    else doUndo();
  }
  else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); doRedo(); }
});

/* ---------------- SVG 渲染引擎 ---------------- */
const SVGNS = "http://www.w3.org/2000/svg";
function el(name, attrs, text) {
  const e = document.createElementNS(SVGNS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
const haloAttr = { "paint-order": "stroke", stroke: "#ffffff", "stroke-width": 3, "stroke-linejoin": "round" };

/* 曲线圆滑：0 = 原始折线；>0 按图面像素尺度做端点锚定高斯平滑，消除锯齿的同时保留真实峰谷骨架；
   采样点较稀疏（间距 > 2 px）时叠加单调三次 Hermite 曲线加密，只影响绘图与表面贴合，不改原始 DEM 采样高程 */
function roundStations(st, rho, pxPerKm) {
  const n = st.length;
  if (!(rho > 0) || n < 3) return st;
  const span = st[n - 1][0] - st[0][0];
  if (!(span > 0)) return st;
  const pxPerSeg = Math.max(0.05, (pxPerKm || 20) * span / (n - 1));
  const rawY = st.map(p => p[1]);
  // 1) 图面像素尺度的高斯圆滑（rho=1 约 14px 半宽，保证高密采样下拖滑块同样有清晰圆滑效果）
  const sigIdx = Math.min(n * 0.12, (rho * 14) / Math.max(pxPerSeg, 0.25));
  const smY = sigIdx > 0.25 ? smoothArr(rawY, sigIdx) : rawY.slice();
  const base = st.map((p, i) => {
    const edge = Math.min(i, n - 1 - i);
    const w = edge < 2 ? edge / 2 : 1;   // 首尾端点锚定，防止边界高程漂移
    return [p[0], rawY[i] + (smY[i] - rawY[i]) * w];
  });
  // 2) 稀疏采样时叠加单调三次 Hermite 细分，避免宽折线折角
  const sub = Math.floor(pxPerSeg / 1.2);
  if (sub < 2 || n * sub > 120000) return base;
  const h = new Array(n - 1), d = new Array(n - 1), m = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    h[i] = base[i + 1][0] - base[i][0];
    if (!(h[i] > 0)) return base;
    d[i] = (base[i + 1][1] - base[i][1]) / h[i];
  }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    const x0 = base[i][0], y0 = base[i][1], y1 = base[i + 1][1], dy = y1 - y0, hi = h[i];
    const d0 = d[i], a0 = m[i] / d0, a1 = m[i + 1] / d0;
    const k = d0 === 0 ? 0 : (a0 * a0 + a1 * a1 > 9 ? 3 / Math.sqrt(a0 * a0 + a1 * a1) : 1);
    const m0 = k * m[i], m1 = k * m[i + 1];
    for (let j = 0; j < sub; j++) {
      const t = j / sub, t2 = t * t, t3 = t2 * t;
      const yh = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * hi * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * hi * m1;
      out.push([x0 + t * hi, y0 + t * dy + rho * (yh - y0 - t * dy)]);
    }
  }
  out.push(base[n - 1]);
  return out;
}

/* ==================== 断面装饰：岩性花纹填充 / 岩层界线 / 河流 ==================== */
/* 岩性花纹：按 GB/T 958《区域地质图图例》常用花纹绘制的无缝单元（图坐标单位）。
   制图上花纹宜细宜淡、岩层色宜浅宜灰，成图才不显生硬：线宽 0.55、墨色带透明度，底色为低饱和浅色 */
const LITH_INK = "#3a332c";
/* 小工具：拼花纹单元里的路径（图坐标单位）。花纹单元必须能无缝平铺——落在单元外的部分不会显示，跨越边界的要两边各画一份 */
const triPath = (x, y, s, rot) => [0, 120, 240].map(a => { const t = (a - 90 + rot) * Math.PI / 180; return `${(x + s * Math.cos(t)).toFixed(2)} ${(y + s * Math.sin(t)).toFixed(2)}`; }).join(" L ");
const tri = (x, y, s, rot) => "M" + triPath(x, y, s, rot) + " Z";                         // 空心三角形
const hd = (x, y, len) => `M${x - len / 2} ${y}h${len}`;                                  // 横向短线
const plus = (x, y, a) => `M${x - a} ${y}H${x + a}M${x} ${y - a}V${y + a}`;               // ＋
const teeDown = (x, y, a, s) => `M${x - a} ${y}H${x + a}M${x} ${y}V${y + s}`;             // ⊤
const teeUp = (x, y, a, s) => `M${x - a} ${y}H${x + a}M${x} ${y - s}V${y}`;               // ⊥
const cross = (x, y, a) => `M${x - a} ${y - a}L${x + a} ${y + a}M${x + a} ${y - a}L${x - a} ${y + a}`;
const caret = (x, y, a, h) => `M${x - a} ${y + h / 2}L${x} ${y - h / 2}L${x + a} ${y + h / 2}`;   // ∧
const vee = (x, y, a, h) => `M${x - a} ${y - h / 2}L${x} ${y + h / 2}L${x + a} ${y - h / 2}`;     // ∨
const BRICK = (y0, y1) => { const m = (y0 + y1) / 2, x = 7, w = 14; return `M0 ${y0}H${w}M0 ${m}H${w}M0 ${y1}H${w}M0 ${y0}V${m}M${w} ${y0}V${m}M${x} ${m}V${y1}`; };   // 灰岩砖块的一行（错缝）
const WAVE = (y, amp, w) => `M0 ${y}C${w / 4} ${y - 2 * amp} ${w * 3 / 4} ${y + 2 * amp} ${w} ${y}`;   // 首尾斜率相同的长波线，可无缝平铺
const LITH_FONT = '"Times New Roman", "Noto Serif", serif';   // 成分代号（Si、Fe、C…）用衬线体
/* 岩性花纹：按 GB/T 958《区域地质图图例》绘制的无缝单元（图坐标单位）。制图上花纹宜细宜淡、岩层色宜浅宜灰：
   线宽 0.55、墨色带透明度，底色为低饱和浅色。body 描边路径；dots 实心点；circ 空心圆；ell 空心椭圆；
   triF 实心三角形 [x, y, 外接圆半径, 旋转角]；thick 粗线；txt 成分代号 [x, y基线, 文字] */
const LITH = {
  /* ---- 沉积岩 ---- */
  limestone:    { name: "石灰岩", tint: "#d6e3f1", w: 14, h: 9,    body: "M0 0H14M0 4.5H14M0 9H14M0 0V4.5M14 0V4.5M7 4.5V9" },
  dolomite:     { name: "白云岩", tint: "#dadeee", w: 14, h: 9,    body: "M0 0H14M0 4.5H14M0 9H14M0 0V4.5M14 0V4.5M7 4.5V9M2.3 3.3L4.7 1.2M9.3 3.3L11.7 1.2M-4.7 7.8L-2.3 5.7M9.3 7.8L11.7 5.7" },
  lim_dol:      { name: "石灰岩/白云岩互层", tint: "#d8e2ef", w: 14, h: 18, body: BRICK(0, 9) + BRICK(9, 18) + "M2.3 12.3L4.7 10.2M9.3 16.8L11.6 14.7" },
  dolo_lime:    { name: "白云质灰岩", tint: "#dbe3ef", w: 14, h: 9, body: "M0 0H14M0 4.5H14M0 9H14M0 0V4.5M14 0V4.5M7 4.5V9M2.3 3.2L4.6 1.2M9.3 7.7L11.6 5.7" },
  arg_lime:     { name: "泥质灰岩", tint: "#dde3ea", w: 14, h: 9, body: "M0 0H14M0 4.5H14M0 9H14M0 0V4.5M14 0V4.5M7 4.5V9" + hd(7, 2.1, 3) + hd(3.5, 6.6, 3) + hd(10.5, 6.6, 3) },
  marl:         { name: "泥灰岩", tint: "#e1e6ec", w: 9, h: 9,     body: "M-2 11L11 -2M-2 2L2 -2M7 11L11 7" },
  sil_rock:     { name: "硅质岩", tint: "#e3e6ea", w: 14, h: 12,   txt: [[3.5, 4.9, "Si"], [10.5, 4.9, "Si"], [3.5, 11.1, "Si"], [10.5, 11.1, "Si"]] },
  sandstone:    { name: "砂岩", tint: "#f2e5b4", w: 8, h: 8,       dots: [[2, 2, .95], [6, 6, .95]] },
  quartz_sst:   { name: "石英砂岩", tint: "#f3e9c4", w: 12, h: 10, body: hd(6, 5.5, 3.4), dots: [[3, 3, .9], [9, 3, .9], [3, 8, .9], [9, 8, .9]] },
  arkose:       { name: "长石砂岩", tint: "#f1e0bc", w: 12, h: 12, txt: [[3, 4.3, "N"], [9, 10.3, "N"]], dots: [[9, 3, .9], [3, 9, .9]] },
  cal_sst:      { name: "钙质砂岩", tint: "#f0e3c0", w: 12, h: 10, body: "M1.8 1.4V4.6H5M7.8 6.4V9.6H11", dots: [[9, 3, .9], [3, 8, .9]] },
  arg_sst:      { name: "泥质砂岩", tint: "#efe4c6", w: 12, h: 10, body: hd(2.8, 3, 3.4) + hd(8.8, 8, 3.4), dots: [[9, 3, .9], [3, 8, .9]] },
  siltstone:    { name: "粉砂岩", tint: "#f4ebc6", w: 7, h: 7,     dots: [[1.8, 1.8, .55], [5.3, 1.8, .55], [3.6, 3.6, .55], [1.8, 5.3, .55], [5.3, 5.3, .55]] },
  shale:        { name: "页岩", tint: "#d8e0d4", w: 8, h: 3.6,     body: "M0 1.8H8" },
  carb_shale:   { name: "碳质页岩", tint: "#dfe2dc", w: 12, h: 9,  body: "M0 1.2H12M0 7.8H12", txt: [[3.2, 6.4, "C"], [9.2, 6.4, "C"]] },
  mudstone:     { name: "泥岩", tint: "#e0e4da", w: 12, h: 6.5,    body: "M1 1.6H5.5M7 5H11.5" },
  mud_shale:    { name: "泥岩/页岩互层", tint: "#dce0d8", w: 12, h: 12, body: "M0 1.5H12" + hd(6, 6, 6) + "M0 10.5H12" },
  interbed:     { name: "砂页岩互层", tint: "#ebe2c0", w: 8, h: 14, body: "M0 1.8H8M0 4.4H8M0 7H8", dots: [[2, 11, .9], [6, 13.5, .9]] },
  conglomerate: { name: "砾岩", tint: "#eadbb8", w: 12, h: 9.5,   ell: [[3, 2.6, 2.6, 1.5, -20], [9, 7.2, 2.6, 1.5, 15]] },
  breccia:      { name: "角砾岩", tint: "#e9dcc0", w: 12, h: 12,  body: tri(3.2, 3.4, 2.7, 0) + tri(9, 3.6, 2.4, 150) + tri(6, 9, 2.7, 60) + tri(11.2, 9.8, 1.3, 200) },
  phosphorite:  { name: "磷块岩", tint: "#e6e0c8", w: 12, h: 12,  txt: [[3, 4.5, "P"], [9, 10.5, "P"]], dots: [[9, 3, .9], [3, 9, .9], [6, 6.3, .6]] },
  bauxite:      { name: "铝土岩", tint: "#ead9c4", w: 14, h: 10,  body: "M0 1.4H14M0 8.6H14", txt: [[3.6, 7.1, "Al"], [10.6, 7.1, "Al"]], fs: 5.2 },
  /* ---- 岩浆岩 ---- */
  granite:      { name: "花岗岩", tint: "#f1d1b6", w: 14, h: 14,   body: "M1 3.5H5.5M3.25 1.25V5.75M8.5 10.5H13M10.75 8.25V12.75", dots: [[10.75, 3.5, 1], [3.25, 10.5, 1]] },
  grano_diorite:{ name: "花岗闪长岩", tint: "#eed4c4", w: 14, h: 14, body: plus(3.5, 3.5, 2) + teeDown(10.5, 2.5, 2, 4) + teeDown(3.5, 9.5, 2, 4) + plus(10.5, 10.5, 2) },
  diorite:      { name: "闪长岩", tint: "#e9d3cf", w: 12, h: 12,  body: teeDown(3, 2.5, 2, 4) + teeUp(9, 4.5, 2, 4) + teeUp(3, 10.5, 2, 4) + teeDown(9, 8.5, 2, 4) },
  syenite:      { name: "正长岩", tint: "#efd6cf", w: 12, h: 12,  body: teeDown(3, 3, 2, 4) + teeDown(9, 9, 2, 4) },
  gabbro:       { name: "辉长岩", tint: "#d9d5dc", w: 12, h: 12,  body: cross(3, 3, 1.7) + cross(9, 9, 1.7) },
  peridotite:   { name: "橄榄岩", tint: "#dcdccf", w: 12, h: 10,  body: caret(3, 3.4, 1.8, 2.2) + caret(9, 7.4, 1.8, 2.2) },
  basalt:       { name: "玄武岩", tint: "#dcc5c9", w: 12, h: 10.5, body: "M1 2H5.5V6.5M6.5 7H11V11.5" },
  andesite:     { name: "安山岩", tint: "#e3cfc6", w: 12, h: 10,  body: vee(3, 2.6, 1.8, 2.2) + vee(9, 7.6, 1.8, 2.2) },
  rhyolite:     { name: "流纹岩", tint: "#ecd6dc", w: 16, h: 12,  body: WAVE(3, 1.1, 16) + WAVE(9, 1.1, 16), dots: [[4, 6, .75], [12, 6, .75]] },
  tuff:         { name: "凝灰岩", tint: "#e0d8d2", w: 12, h: 10,  body: vee(3, 3, 1.6, 2) + vee(9, 3, 1.6, 2) + vee(6, 8, 1.6, 2), dots: [[6, 3.4, .65], [3, 8.4, .65], [9, 8.4, .65]] },
  volc_breccia: { name: "火山角砾岩", tint: "#dccfc8", w: 12, h: 10, triF: [[3, 2.8, 2.3, 0], [9, 2.8, 2.3, 180], [6, 7.6, 2.3, 30], [11.2, 8.4, 1.2, 120]] },
  /* ---- 变质岩 ---- */
  slate:        { name: "板岩", tint: "#dcdfe3", w: 16, h: 10,    body: WAVE(2.5, 0.8, 16) + WAVE(7.5, 0.8, 16) },
  phyllite:     { name: "千枚岩", tint: "#e1e3df", w: 12, h: 9,   body: hd(2.5, 2, 3) + hd(8.5, 2, 3) + hd(5.5, 4.5, 3) + hd(0.5, 7, 3) + hd(6.5, 7, 3) + hd(12.5, 7, 3) },
  schist:       { name: "片岩", tint: "#dfe2e6", w: 20, h: 9,     body: WAVE(2.5, 1.3, 20) + WAVE(6.8, 1.3, 20) },
  gneiss:       { name: "片麻岩", tint: "#e6e2da", w: 20, h: 12,  body: WAVE(2.5, 1.2, 20) + WAVE(9.5, 1.2, 20) + hd(5, 6, 3) + hd(13, 6, 3) },
  quartzite:    { name: "石英岩", tint: "#e9e6e0", w: 10, h: 10,  dots: [[2.5, 2.5, .7], [7.5, 2.5, 1.1], [2.5, 7.5, 1.1], [7.5, 7.5, .7]] },
  marble:       { name: "大理岩", tint: "#eceef0", w: 14, h: 9,   body: "M0 0H14M0 4.5H14M0 9H14M0 0V4.5M14 0V4.5M7 4.5V9" + caret(3.5, 2.2, 1.3, 1.6) + caret(10.5, 6.7, 1.3, 1.6) },
  migmatite:    { name: "混合岩", tint: "#e8e3e0", w: 20, h: 12,  body: WAVE(3, 0.9, 20) + WAVE(9, 0.9, 20), ell: [[5, 6, 2.2, 1.3, -20], [15, 6, 2.2, 1.3, 15]] },
  /* ---- 松散堆积物与土层 ---- */
  q_alluvial:   { name: "冲积物", tint: "#e6e3d6", w: 12, h: 10,  circ: [[3, 3, 1.5], [9.4, 2.6, 1.2], [6, 8, 1.4], [11, 8.6, .9]] },
  q_proluvial:  { name: "洪积物", tint: "#e6e1d2", w: 12, h: 10,  circ: [[3, 3, 1.4], [9, 7.4, 1.2]], dots: [[9, 3, .8], [3, 7.6, .8], [6, 5.2, .7]] },
  q_eluvial:    { name: "残积物", tint: "#e3e0d4", w: 12, h: 10,  body: "M1.4 3.6L2.4 1.9L4.7 2.1L5.2 4.1L3.4 4.9ZM7.6 7.6L9 6.1L11 7.1L10.6 9L8.6 9.4Z" },
  q_diluvial:   { name: "坡积物", tint: "#e1ddd1", w: 12, h: 10,  body: tri(3, 3, 2.2, 0) + tri(9, 3.2, 2, 180) + tri(6, 7.8, 2.2, 90) },
  q_ald:        { name: "冲积/坡积物", tint: "#e4e0d3", w: 12, h: 10, circ: [[3, 3, 1.4], [10, 8, 1.2]], body: tri(9, 3, 2, 180) + tri(3, 8, 2, 0) },
  q_eld:        { name: "残坡积物", tint: "#e2dfd3", w: 12, h: 10, body: "M1.4 3.6L2.4 1.9L4.7 2.1L5.2 4.1L3.4 4.9Z" + tri(9, 3, 2, 180) + tri(3, 8, 2, 0) + "M7.6 7.6L9 6.1L11 7.1L10.6 9L8.6 9.4Z" },
  q_colluvial:  { name: "崩积物", tint: "#ddd9cf", w: 12, h: 10,  body: "M0.6 2.2L2 0.8L4.4 1.2L4.8 3.4L3 4.6L1 4ZM6.4 1.8L8.4 0.6L10.8 1.6L11.4 3.6L9.8 4.8L7.4 4.2ZM3 6.4L5.2 5.6L6.8 7.2L6.2 9.4L3.8 9.8L2.6 8.2ZM9.2 6.6L11.2 5.8L12 8L10.6 9.6L8.6 9Z" },
  q_lacustrine: { name: "湖积物", tint: "#dfe3e4", w: 10, h: 10,  body: "M2.5 1V4.6M7.5 1V4.6M2.5 6.2V9.8M7.5 6.2V9.8" },
  q_swamp:      { name: "沼泽堆积物", tint: "#d9dfd6", w: 10, h: 10, body: "M1.2 1.2V4.4M3.6 1.2V4.4M6 1.2V4.4M8.4 1.2V4.4M2.4 5.8V9M4.8 5.8V9M7.2 5.8V9M9.6 5.8V9" },
  q_eolian:     { name: "风积砂", tint: "#efe9d8", w: 8, h: 8,    dots: [[1.6, 1.6, .55], [4.8, 2.4, .55], [7, 1, .55], [2.6, 4.8, .55], [6, 5.6, .55], [1, 7, .55], [4.4, 7.6, .55]] },
  cobble:       { name: "砾石", tint: "#e6e0d0", w: 12, h: 10,    ell: [[3, 3, 2, 1.4, -15], [8.6, 3.2, 1.3, 1, 20], [5.8, 7.8, 1.8, 1.2, 10], [10.8, 8.4, 1.1, .8, -30]] },
  gravel:       { name: "砂砾石", tint: "#e4e8c4", w: 12, h: 10,  circ: [[3, 3, 1.5], [9, 8, 1.5]], dots: [[9, 2.8, .75], [3, 8.2, .75], [6, 5.5, .75]] },
  sand:         { name: "砂", tint: "#f1ead6", w: 10, h: 10,       dots: [[2.5, 2.5, .75], [7.5, 2.5, .75], [2.5, 7.5, .75], [7.5, 7.5, .75], [5, 5, .75]] },
  silt:         { name: "粉砂", tint: "#efebdf", w: 6, h: 6,       dots: [[1.5, 1.5, .42], [4.5, 1.5, .42], [1.5, 4.5, .42], [4.5, 4.5, .42], [3, 3, .42]] },
  muck:         { name: "淤泥", tint: "#dfe4e6", w: 10, h: 10,     txt: [[2.6, 4.7, "S"], [7.6, 9.7, "S"]] },
  peat:         { name: "泥炭土", tint: "#cfd3c4", w: 10, h: 10,   body: "M2.5 0.6V4.6M2.5 2.6L1 1.6M2.5 2.6L4 1.6M7.5 5.6V9.6M7.5 7.6L6 6.6M7.5 7.6L9 6.6" },
  org_clay:     { name: "有机质粘土", tint: "#d8d4cc", w: 10, h: 10, thick: "M2.5 1V4.2M7.5 5.8V9" },
  calc_clay:    { name: "钙质粘土", tint: "#e3ddd0", w: 10, h: 10, body: hd(2.2, 2.5, 3.2) + hd(7.8, 7.5, 3.2), txt: [[7.2, 4.9, "C"], [2.8, 9.9, "C"]] },
  worm_clay:    { name: "网纹红土", tint: "#e8cbb8", w: 10, h: 8, body: "M0.4 2.4c1-1.6 2.2 1.6 3.2 0s2.2 1.6 3.2 0 2.2 1.6 3.2 0M0.4 6c1-1.6 2.2 1.6 3.2 0s2.2 1.6 3.2 0 2.2 1.6 3.2 0" },
  loess:        { name: "黄土", tint: "#f2e0b4", w: 8, h: 8,       body: "M2 0V8M6 0V8" },
  redclay:      { name: "红土", tint: "#ebc8b0", w: 10, h: 10,     body: "M2.5 0V4M7.5 1.5V6.5M2.5 6.5V10" },
  clay:         { name: "粘土", tint: "#dcd4c6", w: 10, h: 10,     body: "M2.5 1.5V4.2M7.5 2.5V6M4.5 7V9.8" },
  /* ---- 制图约定：未详 / 不确定岩层（下伏或深部岩性未知时使用；不随倾角旋转，留白疏朗通透） ---- */
  unknown:      { name: "未详岩层", tint: "#f5f3ee", w: 38, h: 28, noDip: true, softLine: true, fs: 6.4,
                  body: "M3 7H9.5M22 7H27.5M12 21H18.5M31 21H36.5",
                  txt: [[15.5, 9.6, "?"], [33.5, 23.6, "?"]] },
};
/* 符号库分组（下拉框与图例顺序） */
const LITH_GROUPS = [
  ["沉积岩", ["limestone", "dolomite", "lim_dol", "dolo_lime", "arg_lime", "marl", "sil_rock", "sandstone", "quartz_sst", "arkose", "cal_sst", "arg_sst", "siltstone",
              "shale", "carb_shale", "mudstone", "mud_shale", "interbed", "conglomerate", "breccia", "phosphorite", "bauxite"]],
  ["岩浆岩", ["granite", "grano_diorite", "diorite", "syenite", "gabbro", "peridotite", "basalt", "andesite", "rhyolite", "tuff", "volc_breccia"]],
  ["变质岩", ["slate", "phyllite", "schist", "gneiss", "quartzite", "marble", "migmatite"]],
  ["松散堆积物与土层", ["q_alluvial", "q_proluvial", "q_eluvial", "q_diluvial", "q_ald", "q_eld", "q_colluvial", "q_lacustrine", "q_swamp", "q_eolian",
                        "cobble", "gravel", "sand", "silt", "muck", "peat", "org_clay", "calc_clay", "worm_clay", "clay", "loess", "redclay"]],
];
const LITH_KEYS = [].concat(...LITH_GROUPS.map(g => g[1]));
const LITH_NONE_TINT = "#eceae5";
const LITH_PURPLE_TINT = "#dcb8d8";   // 紫色砂页岩等：岩层色随名称里的「紫色」
/* 岩石名关键字 → 花纹；成因类型词（母质）→ 堆积物花纹。匹配时从左到右扫描，同一位置长词优先、被长词覆盖的短词不再计 */
const LITH_ROCK = [
  ["砂页岩", "interbed"], ["砂泥岩", "interbed"], ["泥页岩", "mud_shale"], ["碳质页岩", "carb_shale"],
  ["泥质灰岩", "arg_lime"], ["白云质灰岩", "dolo_lime"], ["泥灰岩", "marl"], ["石灰岩", "limestone"], ["碳酸盐岩", "limestone"], ["灰岩", "limestone"], ["石灰石", "limestone"], ["石灰", "limestone"],
  ["白云岩", "dolomite"], ["硅质岩", "sil_rock"], ["燧石岩", "sil_rock"], ["页岩", "shale"], ["泥岩", "mudstone"], ["泥质岩", "mudstone"], ["粘土岩", "clay"],
  ["粉砂岩", "siltstone"], ["石英砂岩", "quartz_sst"], ["长石砂岩", "arkose"], ["钙质砂岩", "cal_sst"], ["泥质砂岩", "arg_sst"], ["砂岩", "sandstone"],
  ["铝土页岩", "bauxite"], ["铝土岩", "bauxite"], ["磷块岩", "phosphorite"], ["磷灰岩", "phosphorite"], ["砾岩", "conglomerate"], ["角砾岩", "breccia"],
  ["花岗闪长岩", "grano_diorite"], ["花岗斑岩", "granite"], ["花岗岩", "granite"], ["闪长玢岩", "diorite"], ["闪长岩", "diorite"], ["正长斑岩", "syenite"], ["正长岩", "syenite"], ["辉长岩", "gabbro"], ["辉绿岩", "gabbro"], ["橄榄岩", "peridotite"],
  ["玄武岩", "basalt"], ["安山岩", "andesite"], ["流纹岩", "rhyolite"], ["火山角砾岩", "volc_breccia"], ["凝灰岩", "tuff"],
  ["千枚岩", "phyllite"], ["片麻岩", "gneiss"], ["片岩", "schist"], ["板岩", "slate"], ["石英岩", "quartzite"], ["大理岩", "marble"], ["混合岩", "migmatite"],
];
const LITH_DEP = [
  ["残坡积", "q_eld"], ["残积", "q_eluvial"], ["坡积", "q_diluvial"], ["冲积", "q_alluvial"], ["洪积", "q_proluvial"], ["崩积", "q_colluvial"],
  ["湖沼", "q_swamp"], ["沼泽", "q_swamp"], ["湖积", "q_lacustrine"], ["湖相", "q_lacustrine"], ["风积", "q_eolian"], ["风成", "q_eolian"],
  ["泥炭", "peat"], ["淤泥", "muck"], ["蠕虫状", "worm_clay"], ["网纹", "worm_clay"], ["红色粘土", "redclay"], ["红粘土", "redclay"], ["红土", "redclay"], ["黄土", "loess"],
  ["钙质粘土", "calc_clay"], ["有机质粘土", "org_clay"], ["砂砾石", "gravel"], ["砂砾", "gravel"], ["砾石", "cobble"], ["碎石", "cobble"],
  ["砂土", "sand"], ["细砂", "sand"], ["中砂", "sand"], ["粗砂", "sand"], ["粘土", "clay"], ["黏土", "clay"],
];
/* 两种岩石（或两种成因）并列时用的组合花纹 */
const LITH_MIX = {
  "limestone|dolomite": "lim_dol", "dolomite|limestone": "lim_dol", "mudstone|shale": "mud_shale", "shale|mudstone": "mud_shale",
  "sandstone|shale": "interbed", "shale|sandstone": "interbed",
  "q_alluvial|q_diluvial": "q_ald", "q_diluvial|q_alluvial": "q_ald",
};
/* 文字里出现的词（按位置去重）：返回 [关键字, 花纹] */
function lithScan(s, table) {
  const out = [], keys = table.slice().sort((a, b) => b[0].length - a[0].length);
  for (let i = 0; i < s.length;) {
    const hit = keys.find(r => s.startsWith(r[0], i));
    if (hit) { if (!out.some(o => o[1] === hit[1])) out.push(hit); i += hit[0].length; } else i++;
  }
  return out;
}
/* 母岩母质文字 → 花纹：面板里手工指定的优先；否则先找岩石名（有岩石名就用岩石花纹，风化物 / 残坡积物这类后缀不改变岩性），
   没有岩石名再看成因类型词（冲积物、湖沼沉积物…用第四纪堆积物花纹）；两种岩石并列用互层组合。匹配不到返回 null，由用户在面板里指定 */
function lithKeyOf(text, d) {
  const s = String(text || "").trim();
  if (!s || s === "—") return null;
  const manual = d.lithMap && d.lithMap[s];
  if (manual) return LITH[manual] ? manual : null;       // 指定的符号已不在库里（旧项目）→ 当作不填充，渲染不出错
  const rocks = lithScan(s, LITH_ROCK);
  if (rocks.length) return LITH_MIX[rocks.slice(0, 2).map(r => r[1]).join("|")] || rocks[0][1];
  const deps = lithScan(s, LITH_DEP);
  if (!deps.length) return null;
  return LITH_MIX[deps.slice(0, 2).map(r => r[1]).join("|")] || deps[0][1];
}
/* 岩层底色：名称含「紫色」的用紫色系，其余按花纹自带的浅色 */
function lithTintOf(key, text) { return /紫色/.test(String(text || "")) ? LITH_PURPLE_TINT : LITH[key].tint; }
/* 某一段的花纹倾角（填写的角度）：逐段手动值优先，其次按褶皱预设铺开，否则取默认倾角 */
function lithDipOf(d, i, n, base) {
  if (d.dips && d.dips[i] != null) return +d.dips[i];
  const f = n > 1 ? 1 - 2 * i / (n - 1) : 1;                       // 左端 +1 → 右端 −1
  return d.fold === "syn" ? base * f : d.fold === "anti" ? -base * f : base;
}
/* 花纹下拉框的选项（按符号库分组） */
function lithOptionsHtml(cur) {
  return LITH_GROUPS.map(([g, keys]) => `<optgroup label="${g}">` + keys.map(k => `<option value="${k}"${cur === k ? " selected" : ""}>${LITH[k].name}</option>`).join("") + "</optgroup>").join("");
}
/* 下伏岩层的花纹下拉：首项为空白（默认），次项为未详岩层（不确定），再按符号库四类分组 */
function lithSelectHtml(id, cur) {
  const isUnk = cur === "unknown";
  const isKnown = !!(cur && cur !== "unknown" && LITH[cur]);
  return `<select id="${id}"><option value="none"${!isUnk && !isKnown ? " selected" : ""}>空白（默认）</option>`
    + `<option value="unknown"${isUnk ? " selected" : ""}>未详岩层（不确定）</option>${lithOptionsHtml(isKnown ? cur : "")}</select>`;
}
/* 花纹单元 → <pattern>（岩层填充与图例共用）。strong：图例里墨色实一些；opOverride：按主题与表层/下伏景深控制墨色透明度 */
function lithPatternEl(p, id, scale, dip, strong, opOverride) {
  const s = scale || 1;
  const effDip = p.noDip ? 0 : dip;
  const pat = el("pattern", { id, patternUnits: "userSpaceOnUse", width: +(p.w * s).toFixed(3), height: +(p.h * s).toFixed(3) });
  const tf = ((s !== 1 ? `scale(${s}) ` : "") + (effDip ? `rotate(${effDip})` : "")).trim();
  if (tf) pat.setAttribute("patternTransform", tf);
  const op = strong ? 0.96 : (opOverride != null ? opOverride : 0.66);
  const lineOp = p.softLine ? (strong ? 0.48 : 0.24) : op;
  const txtOp = p.softLine ? (strong ? 0.72 : 0.36) : (strong ? 0.98 : Math.min(0.88, op + 0.14));
  const line = { fill: "none", stroke: LITH_INK, "stroke-width": strong ? 0.6 : 0.52, "stroke-linecap": "round", opacity: lineOp };
  const ink = { fill: LITH_INK, opacity: op };
  if (p.body) pat.appendChild(el("path", Object.assign({ d: p.body }, line)));
  if (p.thick) pat.appendChild(el("path", Object.assign({ d: p.thick }, line, { "stroke-width": 2.3 })));
  (p.dots || []).forEach(q => pat.appendChild(el("circle", Object.assign({ cx: q[0], cy: q[1], r: q[2] }, ink))));
  (p.circ || []).forEach(q => pat.appendChild(el("circle", Object.assign({ cx: q[0], cy: q[1], r: q[2] }, line))));
  (p.ell || []).forEach(q => pat.appendChild(el("ellipse", Object.assign({ cx: q[0], cy: q[1], rx: q[2], ry: q[3], transform: `rotate(${q[4]} ${q[0]} ${q[1]})` }, line))));
  (p.triF || []).forEach(q => pat.appendChild(el("path", Object.assign({ d: "M" + triPath(q[0], q[1], q[2], q[3]) + " Z" }, ink))));
  (p.txt || []).forEach(q => pat.appendChild(el("text", Object.assign({ x: q[0], y: q[1], "font-size": p.fs || 5.8, "font-weight": 700, "text-anchor": "middle", "font-family": LITH_FONT }, ink, { opacity: txtOp }), q[2])));
  return pat;
}
/* 土壤发生层微纹理 <pattern>（剖面构型行用）：按发生层前缀叠极淡结构纹饰，增强土壤发生学可读性 */
function horizonPatternId(defs, layerName, bgHex) {
  const ch = String(layerName || "").charAt(0).toUpperCase();
  const kind = (ch === "O" || ch === "A") ? "humus"
    : (ch === "B" || ch === "W" || ch === "P") ? "prism"
    : ch === "E" ? "eluv"
    : (ch === "G" || ch === "H") ? "gley"
    : ch === "R" ? "rock" : "parent";
  const ink = contrast(bgHex || "#cccccc") === "#ffffff" ? "#ffffff" : "#2b241d";
  const id = `hz-${kind}-${ink === "#ffffff" ? "l" : "d"}`;
  if (document.getElementById(id)) return id;
  const pat = el("pattern", { id, patternUnits: "userSpaceOnUse", width: 10, height: 10 });
  const op = ink === "#ffffff" ? 0.28 : 0.24;
  if (kind === "humus") {
    [[2, 2.5, 0.7], [6.5, 2, 0.55], [4.5, 6.2, 0.65], [8.5, 7.8, 0.6], [1.5, 8.2, 0.5]].forEach(([cx, cy, r]) =>
      pat.appendChild(el("circle", { cx, cy, r, fill: ink, opacity: op })));
  } else if (kind === "prism") {
    pat.appendChild(el("path", { d: "M2.5 1V4.5 M7.5 4V8.5 M5 6.5V9.5", fill: "none", stroke: ink, "stroke-width": 0.65, "stroke-linecap": "round", opacity: op }));
  } else if (kind === "eluv") {
    pat.appendChild(el("path", { d: "M1.5 3.5L3.5 1.5 M6.5 8.5L8.5 6.5", fill: "none", stroke: ink, "stroke-width": 0.55, opacity: op }));
  } else if (kind === "gley") {
    pat.appendChild(el("path", { d: "M0 3.5Q2.5 2 5 3.5T10 3.5 M0 8Q2.5 6.5 5 8T10 8", fill: "none", stroke: ink, "stroke-width": 0.6, opacity: op }));
  } else if (kind === "rock") {
    pat.appendChild(el("path", { d: "M0 5H10 M3 0V5 M8 5V10", fill: "none", stroke: ink, "stroke-width": 0.6, opacity: op + 0.06 }));
  } else {
    pat.appendChild(el("path", { d: "M2 2.5L4 1.8L3.4 3.8Z M6.8 6.5L8.8 5.8L8.2 7.8Z", fill: "none", stroke: ink, "stroke-width": 0.55, opacity: op }));
  }
  defs.appendChild(pat);
  return id;
}
/* 表层土壤带等厚法向混合偏移：避免陡坡处被压成发丝细，同时单调整理防止深 V 谷底自交翻折 */
function offsetTerrainDown(ptsPx, D, capY, xMin, xMax) {
  const n = ptsPx.length;
  if (!n) return [];
  const raw = new Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = ptsPx[Math.max(0, i - 1)], p1 = ptsPx[Math.min(n - 1, i + 1)];
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy) || 1;
    // dx >= 0 时 (-dy/len, dx/len) 为向下法向量（SVG y 轴朝下）
    const nx = -dy / len, ny = Math.max(0, dx / len);
    const ox = nx * D * 0.62;
    const oy = Math.max(ny, 0.52) * D;
    const bx = Math.min(Math.max(ptsPx[i][0] + ox, xMin), xMax);
    const by = Math.min(ptsPx[i][1] + oy, capY);
    raw[i] = [bx, by];
  }
  // 保持首尾与段界对齐并保证 x 单调不倒退（彻底杜绝尖谷自交蝴蝶结）
  raw[0][0] = ptsPx[0][0];
  raw[n - 1][0] = ptsPx[n - 1][0];
  for (let i = 1; i < n; i++) {
    if (raw[i][0] < raw[i - 1][0]) raw[i][0] = raw[i - 1][0];
  }
  for (let i = n - 2; i >= 0; i--) {
    if (raw[i][0] > raw[i + 1][0]) raw[i][0] = raw[i + 1][0];
  }
  return raw;
}
const DECO = { pick: false };   // 「在图上拖选沟谷」模式
const RIVER_FONT = '"KaiTi", "STKaiti", "楷体", "Microsoft YaHei UI", sans-serif';   // 水系名称：地图惯用的蓝色斜体楷体

/* 浅色加深 / 变亮（f：负加深、正变亮） */
function tintShift(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = v => Math.max(0, Math.min(255, Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f)));
  return "#" + [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => ch(v).toString(16).padStart(2, "0")).join("");
}
/* 高斯平滑（端点镜像） */
function smoothArr(a, sigma) {
  if (!(sigma > 0.05)) return a.slice();
  const r = Math.max(1, Math.ceil(sigma * 3)), k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-i * i / (2 * sigma * sigma)));
  const ks = k.reduce((x, y) => x + y, 0);
  return a.map((_, i) => {
    let s = 0;
    for (let j = -r; j <= r; j++) { let q = i + j; if (q < 0) q = -q; if (q > a.length - 1) q = 2 * a.length - 2 - q; q = Math.max(0, Math.min(a.length - 1, q)); s += a[q] * k[j + r]; }
    return s / ks;
  });
}
/* 地形面：采样点（里程）换成图坐标，并备一份轻度平滑的曲线（岩层顶界用，界面才不呈锯齿） */
function decoTerrain(G) {
  const sx = G.st.map(s => G.xpx(s[0])), sy = G.disp.map(v => G.ypx(v));
  const step = sx.length > 1 ? Math.max((sx[sx.length - 1] - sx[0]) / (sx.length - 1), 1e-6) : 1;
  const sig = Math.min(60, 12 / step);
  const T = { sx, sy, sySm: sig > 0.3 ? smoothArr(sy, sig) : sy };
  T.at = (arr, x) => {
    let lo = 0, hi = sx.length - 1;
    if (x <= sx[0]) return arr[0]; if (x >= sx[hi]) return arr[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; sx[m] <= x ? lo = m : hi = m; }
    const t = (x - sx[lo]) / Math.max(sx[hi] - sx[lo], 1e-9); return arr[lo] + t * (arr[hi] - arr[lo]);
  };
  return T;
}
/* 把函数曲线按步长采样成折线顶点（支持插入断层加密点使错断阶跃锐利） */
function decoLine(f, xa, xb, step, extraXs) {
  const n = Math.max(2, Math.ceil(Math.abs(xb - xa) / (step || 6)) + 1), xs = [];
  for (let k = 0; k < n; k++) xs.push(xa + (xb - xa) * k / (n - 1));
  if (Array.isArray(extraXs) && extraXs.length) {
    const lo = Math.min(xa, xb), hi = Math.max(xa, xb), asc = xb >= xa;
    extraXs.forEach(x => { if (x > lo + 0.2 && x < hi - 0.2) xs.push(x); });
    xs.sort((a, b) => asc ? a - b : b - a);
  }
  return xs.map(x => [x, f(x)]);
}

/* 装饰设置的默认值（侧栏重建与渲染前都会兜底，旧项目缺这些字段时回到默认） */
const VEG_TYPES = { conifer: "针叶林", broadleaf: "阔叶林", shrub: "灌丛", grass: "草地", paddy: "水田", dryland: "旱地" };
function decoDefaults() {
  return { riversOn: false, lithOn: true, rivers: [], riverName: true, riverLevel: true,
    peaksOn: false, peaks: [], peakElev: true,
    reservoirsOn: false, reservoirs: [], reservoirLevel: true,
    faultsOn: false, faults: [],
    vegOn: false, veg: [], vegPickKind: "broadleaf",
    lithRange: "soil", lithTint: true, lithLines: true, lithBases: true, legend: true, lithScale: 1, lithMap: {},
    dip: 15, dipMode: "view", dips: {}, bndMode: "opposite", bnd: {}, bndBend: false, topT: 15, under1: "unknown", underT: 28, under2: "none" };
}

/* 装饰方案：岩层单元跟随「母岩母质」行（有分段用分段，否则逐格），算出厚度、倾角、界线、图例版式；全部关闭时各项为 false */
function decoPlan(c, res, B, segs, axesW) {
  const d = c.deco;
  const off = { lith: false, rivers: false, peaks: false, reservoirs: false, faults: false, veg: false, legend: false, legH: 0, units: [], bounds: [], items: [] };
  if (!d || (!d.lithOn && !d.riversOn && !d.peaksOn && !d.reservoirsOn && !d.faultsOn && !d.vegOn)) return off;
  const totalKm = res.total_km;
  const P = {
    lith: !!d.lithOn,
    rivers: !!(d.riversOn && Array.isArray(d.rivers) && d.rivers.length),
    peaks: !!(d.peaksOn && Array.isArray(d.peaks) && d.peaks.length),
    reservoirs: !!(d.reservoirsOn && Array.isArray(d.reservoirs) && d.reservoirs.length),
    faults: !!(d.faultsOn && Array.isArray(d.faults) && d.faults.length),
    veg: !!(d.vegOn && Array.isArray(d.veg) && d.veg.length),
    legend: false, legH: 0, units: [], bounds: [], items: [], under: [],
  };
  if (P.lith) {
    const lithRow = (c.rows || []).find(r => r.key === "lith");
    const bl = (!lithRow || lithRow.band) && Array.isArray(c.rowBands && c.rowBands.lith) && c.rowBands.lith.length && bandSegsValid(c.rowBands.lith, totalKm) ? c.rowBands.lith : null;
    P.units = bl ? bl.map(sg => ({ a: Math.max(0, +sg.a || 0), b: Math.min(totalKm, +sg.b || totalKm), text: sg.text || "" }))
      : (segs || []).map((s, i) => ({ a: B[i], b: B[i + 1], text: tblVal(s.no, "lith") || s.lith || parentOf(s.tz, s.tl, s.ts, s.yl) || "" }));
    const base = +d.dip || 0;
    const toView = (deg) => {   // 「真实倾角」：按垂直夸张换算成图面角度
      if (d.dipMode !== "true" || !(res.ve > 1)) return deg;
      const t = Math.tan(Math.abs(deg) * Math.PI / 180) * res.ve;
      return Math.sign(deg || 1) * Math.atan(t) * 180 / Math.PI;
    };
    P.units.forEach((u, i) => {
      u.key = lithKeyOf(u.text, d);
      u.tint = u.key ? lithTintOf(u.key, u.text) : LITH_NONE_TINT;
      u.dip = toView(lithDipOf(d, i, P.units.length, base));
    });
    P.dipU = toView(base);
    /* 分层：表层岩层有厚度（地形区高度的百分比），不直接填到底；其下可再指定两层，默认不填充 */
    P.topT = Math.max(0.03, Math.min(1, (+d.topT || 42) / 100));
    if (LITH[d.under1]) P.under.push({ key: d.under1, t: Math.max(0.03, Math.min(1, (+d.underT || 28) / 100)) });
    if (LITH[d.under2]) P.under.push({ key: d.under2 });
    /* 岩层界线：与竖直方向的夹角（度），正值 = 下端向右；默认与花纹倾向相反，呈掀斜断块的形态；可逐条拖动覆盖 */
    for (let i = 1; i < P.units.length; i++) {
      const dip = (P.units[i - 1].dip + P.units[i].dip) / 2;
      const deg = d.bnd && d.bnd[i] != null ? +d.bnd[i] : d.bndMode === "vertical" ? 0 : d.bndMode === "same" ? dip : -dip;
      P.bounds.push(Math.max(-40, Math.min(40, deg)));
    }
    const used = [];
    P.units.forEach(u => { if (u.key && !used.includes(u.key)) used.push(u.key); });
    P.under.forEach(u => { if (!used.includes(u.key)) used.push(u.key); });
    P.items = used.map(k => { const u = P.units.find(x => x.key === k); return { kind: "lith", key: k, name: LITH[k].name, tint: u ? u.tint : LITH[k].tint, w: 44 + LITH[k].name.length * 13 + 26 }; });
    if (P.bounds.length && d.lithLines !== false) P.items.push({ kind: "bnd", name: "岩层界线（推断）", w: 34 + 8 * 13 + 12 });
  }
  if (P.rivers) P.items.push({ kind: "river", name: "河流", w: 48 + 26 + 26 });
  if (P.reservoirs) P.items.push({ kind: "reservoir", name: "水库/湖泊", w: 48 + 64 + 22 });
  if (P.peaks) P.items.push({ kind: "peak", name: "山峰", w: 32 + 26 + 22 });
  if (P.faults) P.items.push({ kind: "fault", name: "断层", w: 34 + 26 + 22 });
  if (P.veg) {
    const vUsed = [];
    d.veg.forEach(v => { if (VEG_TYPES[v.kind] && !vUsed.includes(v.kind)) vUsed.push(v.kind); });
    vUsed.forEach(k => P.items.push({ kind: "veg", vkind: k, name: VEG_TYPES[k], w: 32 + VEG_TYPES[k].length * 13 + 22 }));
  }
  P.legend = !!(d.legend !== false && (P.lith || P.rivers || P.peaks || P.reservoirs || P.faults || P.veg) && P.items.length);
  if (P.legend) {   // 图例：超出图宽换行（紧凑行高 24px；第 2 行起避开左侧「图例」栏分隔线）
    let x = 66, rows = 1;
    P.items.forEach(it => { if (x > 66 && x + it.w > axesW - 10) { rows++; x = 66; } x += it.w; });
    P.rows = rows;
    P.legH = 10 + rows * 24 + 8;
  }
  return P;
}

/* 岩性花纹填充 + 岩层界线 + 断层错断联动（targetG 为语义图层容器） */
function renderLith(svg, defs, P, G, targetG) {
  const d = G.c.deco, baseY = G.baseY, topOff = G.topOff, th = G.th || themeOf(G.c.layout);
  const T = decoTerrain(G), sx = T.sx, sy = T.sy, sySm = T.sySm;
  const H = baseY - G.topY, F = v => (+v).toFixed(2);
  /* 岩层顶界（土层以下时 = 土层带底界）：大起伏跟随地形，小起伏取平滑曲线，界面不呈锯齿；不越过基线 */
  const cap = y => Math.min(y, baseY - 0.6);
  const topYAt = (y, ys) => cap(topOff > 0 ? Math.max(y + topOff * 0.78, Math.min(y, ys) + topOff - 2) : y);
  const yTop = (x) => topYAt(T.at(sy, x), T.at(sySm, x));
  const smTop = (x) => topYAt(T.at(sySm, x), T.at(sySm, x));
  /* 断层错断位移：仅错断母岩底界与下伏岩层界线，绝不改变地表真实 DEM 与表层土带 */
  const activeFaults = P.faults ? (d.faults || []).map(ft => {
    const km = Math.max(0, Math.min(G.res.total_km, +ft.km || 0));
    const tx = G.xpx(km), ty = T.at(sy, tx);
    const deg = Math.max(-55, Math.min(55, (ft.dip != null && isFinite(+ft.dip)) ? +ft.dip : 22));
    const kt = Math.tan(deg * Math.PI / 180);
    const throwPx = (ft.throw != null && isFinite(+ft.throw)) ? +ft.throw : Math.min(24, Math.max(8, H * 0.055));
    const signed = (ft.kind === "reverse" ? -1 : 1) * throwPx;
    return { tx, ty, deg, kt, hangRight: deg >= 0, signed };
  }) : [];
  const faultShiftAt = (x, yRef) => {
    if (!activeFaults.length) return 0;
    let sh = 0;
    for (const f of activeFaults) {
      const xf = f.tx + Math.max(0, yRef - f.ty) * f.kt;
      const w = f.hangRight
        ? Math.max(0, Math.min(1, (x - (xf - 1.2)) / 2.4))
        : Math.max(0, Math.min(1, ((xf + 1.2) - x) / 2.4));
      sh += f.signed * w;
    }
    return sh;
  };
  const faultExtraXs = (yFn) => {
    if (!activeFaults.length) return null;
    const out = [];
    for (const f of activeFaults) {
      let xf = f.tx;
      for (let it = 0; it < 2; it++) xf = f.tx + Math.max(0, yFn(xf) - f.ty) * f.kt;
      out.push(xf - 1.4, xf + 1.4);
    }
    return out;
  };
  /* 表层岩层底界：平滑地形面 + 厚度 + 断层错断位移，钳制在表土底界与底基线之间 */
  const yBaseRaw = (x) => smTop(x) + H * P.topT;
  const yBase = (x) => {
    const t = yTop(x), r0 = yBaseRaw(x);
    return Math.min(Math.max(r0 + faultShiftAt(x, r0), t + 6), baseY - 0.3);
  };
  const baseExtras = faultExtraXs(yBaseRaw);
  const xLo = G.xpx(-G.ext), xHi = G.xpx(G.res.total_km + G.ext);
  const topPts = (xa, xb) => {                                    // 岩层顶界在 [xa, xb] 内的折线
    const out = [[xa, yTop(xa)]];
    for (let j = 0; j < sx.length; j++) if (sx[j] > xa && sx[j] < xb) out.push([sx[j], topYAt(sy[j], sySm[j])]);
    out.push([xb, yTop(xb)]);
    return out;
  };
  const toD = pts => "M " + pts.map(q => `${F(q[0])} ${F(q[1])}`).join(" L ");
  const bend = d.bndBend ? 22 : 0;
  const bd = P.bounds.map((deg, k) => {                           // 界线：从顶界斜向延伸到表层岩层底界
    const tx = G.xpx(P.units[k + 1].a), ty = yTop(tx), kt = Math.tan(deg * Math.PI / 180);
    let ex = tx, ey = ty + 6;
    for (let it = 0; it < 3; it++) { ey = Math.min(Math.max(yBase(ex), ty + 6), baseY - 0.3); ex = Math.min(Math.max(tx + (ey - ty) * kt, xLo), xHi); }
    ey = Math.min(Math.max(yBase(ex), ty + 6), baseY - 0.3);
    return { tx, ty, deg, ex, ey };
  });
  for (let k = 1; k < bd.length; k++) if (bd[k].ex < bd[k - 1].ex + 6) bd[k].ex = Math.min(xHi, bd[k - 1].ex + 6);
  bd.forEach(b => { b.cx = (b.tx + b.ex) / 2 + (b.deg >= 0 ? -1 : 1) * 2 * bend; b.cy = (b.ty + b.ey) / 2; });
  const sideUp = b => bend ? `Q ${F(b.cx)} ${F(b.cy)} ${F(b.tx)} ${F(b.ty)}` : `L ${F(b.tx)} ${F(b.ty)}`;
  const sideDown = b => bend ? `Q ${F(b.cx)} ${F(b.cy)} ${F(b.ex)} ${F(b.ey)}` : `L ${F(b.ex)} ${F(b.ey)}`;
  const unitPath = (i) => {
    const L = bd[i - 1], R = bd[i];
    const xl = L ? L.tx : xLo, xr = R ? R.tx : xHi, xa = L ? L.ex : xLo, xb = R ? R.ex : xHi;
    let p = `M ${F(xa)} ${F(yBase(xa))} ` + (L ? sideUp(L) : `L ${F(xa)} ${F(yTop(xa))}`);
    topPts(xl, xr).forEach(q => { p += ` L ${F(q[0])} ${F(q[1])}`; });
    p += " " + (R ? sideDown(R) : `L ${F(xb)} ${F(yBase(xb))}`);
    decoLine(yBase, xb, xa, 6, baseExtras).forEach(q => { p += ` L ${F(q[0])} ${F(q[1])}`; });
    return p + " Z";
  };
  const patId = (key, dip, isUnder) => {
    const effDip = LITH[key] && LITH[key].noDip ? 0 : dip;
    const s = +d.lithScale || 1;
    const op = isUnder ? th.underOp : th.lithOp;
    const id = "lith-" + key + (effDip ? "-" + effDip.toFixed(1).replace(".", "_").replace("-", "m") : "") + (s !== 1 ? "-s" + s : "") + (isUnder ? "-u" : "");
    if (!document.getElementById(id)) defs.appendChild(lithPatternEl(LITH[key], id, s, effDip, false, op));
    return id;
  };
  const host = targetG || svg;
  const put = node => host.appendChild(node);
  const fill = (path, gid, col, key, dip, isUnder) => {           // 一层岩体：底色（上浅下深）+ 花纹
    if (d.lithTint !== false) {
      if (!document.getElementById(gid)) {
        const gr = el("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
        gr.appendChild(el("stop", { offset: "0%", "stop-color": col }));
        gr.appendChild(el("stop", { offset: "100%", "stop-color": tintShift(col, isUnder ? -0.04 : -0.08) }));
        defs.appendChild(gr);
      }
      put(el("path", { d: path, fill: `url(#${gid})`, stroke: "none" }));
    }
    if (key) put(el("path", { d: path, fill: `url(#${patId(key, dip, isUnder)})`, stroke: "none" }));
  };
  const showContacts = d.lithLines !== false, showBases = d.lithBases !== false, baseLinePaths = [];
  /* 下伏岩层：底界随大起伏平行于表层底界并受断层错断；最下一层到基线 */
  let lowerTop = yBase, lowerTopExtras = baseExtras;
  P.under.forEach((u, k) => {
    const last = k === P.under.length - 1, prevTop = lowerTop, prevEx = lowerTopExtras;
    let yLow, lowEx = null;
    if (last) yLow = () => baseY - 0.3;
    else {
      const yLowRaw = x => smTop(x) + H * (P.topT + u.t);
      yLow = x => { const r0 = yLowRaw(x); return Math.min(Math.max(r0 + faultShiftAt(x, r0), prevTop(x) + 4), baseY - 0.3); };
      lowEx = faultExtraXs(yLowRaw);
    }
    let p = `M ${F(xLo)} ${F(yLow(xLo))} L ${F(xLo)} ${F(prevTop(xLo))}`;
    decoLine(prevTop, xLo, xHi, 6, prevEx).slice(1).forEach(q => { p += ` L ${F(q[0])} ${F(q[1])}`; });
    decoLine(yLow, xHi, xLo, 6, lowEx).forEach(q => { p += ` L ${F(q[0])} ${F(q[1])}`; });
    fill(p + " Z", "lithU" + k, LITH[u.key].tint, u.key, P.dipU, true);
    if (!last && showBases) baseLinePaths.push(toD(decoLine(yLow, xLo, xHi, 6, lowEx)));
    lowerTop = yLow; lowerTopExtras = lowEx;
  });
  /* 表层岩层（按母岩母质分段） */
  P.units.forEach((u, i) => fill(unitPath(i), "lithT" + i, u.tint, u.key, u.dip, false));
  if (showBases) {                                                  // 层底界线：土层底界、各岩层的底界（细、淡）
    if (topOff > 0) baseLinePaths.push(toD(topPts(sx[0], sx[sx.length - 1])));
    baseLinePaths.push(toD(decoLine(yBase, xLo, xHi, 6, baseExtras)));
    baseLinePaths.forEach(dd => put(el("path", { d: dd, fill: "none", stroke: "#6a5b4d", "stroke-width": 0.7, "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0.58 })));
  }
  if (showContacts) bd.forEach((b, k) => {                          // 段间界线：按断面点推断的分界，用细虚线 + 拖动热区
    const dd = `M ${F(b.tx)} ${F(b.ty)} ` + sideDown(b);
    put(el("path", { d: dd, fill: "none", stroke: "#4b4038", "stroke-width": 0.9, "stroke-linecap": "round", "stroke-dasharray": "7 3", opacity: 0.88 }));
    put(el("path", { d: dd, fill: "none", stroke: "rgba(0,0,0,0)", "stroke-width": 16, "data-drag": "bnd", "data-i": k + 1, "data-ui": "1", "pointer-events": "stroke", style: "cursor:ew-resize" }));
  });
  P.geo = { bounds: bd.map(b => ({ tx: b.tx, ty: b.ty, ey: b.ey })), baseY };
}

/* 统一水平水面盆地几何（河流与水库/湖泊共用）：水面恒为绝对水平线，两侧自然收尖贴合地形坡面，无两端垂直封口线 */
function waterBasinGeom(xs, top, minDepth = 3.5) {
  const n = xs.length, F = v => (+v).toFixed(2);
  const maxBot = Math.max(...top);
  let yW = Math.max(top[0], top[n - 1]);   // 取较低一岸高程为水平水面，确保水体绝不悬空越岸
  const runs = [];
  let flatMode = false;
  if (maxBot - yW >= 1.6) {
    const wet = top.map(y => y >= yW - 0.15);
    for (let k = 0; k < n; k++) if (wet[k] && (k === 0 || !wet[k - 1])) { let e = k; while (e + 1 < n && wet[e + 1]) e++; runs.push([k, e]); }
    for (let r = 1; r < runs.length; r++) if (runs[r][0] - runs[r - 1][1] <= 2) { runs[r - 1][1] = runs[r][1]; runs.splice(r, 1); r--; }
  }
  const cross = (k0, k1) => {
    const f0 = top[k0] - yW, f1 = top[k1] - yW, t = Math.abs(f0 - f1) > 1e-9 ? f0 / (f0 - f1) : 0.5;
    return [xs[k0] + t * (xs[k1] - xs[k0]), yW];
  };
  const bodies = [], surfaces = [];
  let xL = xs[0], xR = xs[n - 1], maxD = 0;
  if (runs.length) {
    xL = Infinity; xR = -Infinity;
    runs.forEach(([k0, k1]) => {
      const cs = k0 > 0 ? cross(k0 - 1, k0) : [xs[k0], yW];
      const ce = k1 < n - 1 ? cross(k1, k1 + 1) : [xs[k1], yW];
      xL = Math.min(xL, cs[0]); xR = Math.max(xR, ce[0]);
      let body = `M ${F(cs[0])} ${F(yW)} L ${F(ce[0])} ${F(yW)}`;
      for (let k = k1; k >= k0; k--) {
        const yB = Math.max(top[k], yW);
        maxD = Math.max(maxD, yB - yW);
        body += ` L ${F(xs[k])} ${F(yB)}`;
      }
      bodies.push(body + " Z");
      surfaces.push(`M ${F(cs[0])} ${F(yW)} L ${F(ce[0])} ${F(yW)}`);
    });
  } else {
    // 选段地势平缓或呈单调坡面（无明显凹谷）：在选段最低处形成贴底浅水平水面，绝不在高坡悬空填水
    flatMode = true;
    const d0 = Math.max(minDepth, 2.8);
    yW = maxBot - d0;
    let body = "";
    const wet2 = top.map((y, k) => {
      const t = k / Math.max(1, n - 1), lens = Math.sin(t * Math.PI);
      return Math.max(y, yW + d0 * lens * 0.45) >= yW;
    });
    let k0 = wet2.findIndex(Boolean), k1 = n - 1;
    while (k1 > k0 && !wet2[k1]) k1--;
    if (k0 < 0 || k1 <= k0) { k0 = Math.max(0, Math.floor(n * 0.3)); k1 = Math.min(n - 1, Math.ceil(n * 0.7)); }
    body = `M ${F(xs[k0])} ${F(yW)} L ${F(xs[k1])} ${F(yW)}`;
    for (let k = k1; k >= k0; k--) {
      const t = (k - k0) / Math.max(1, k1 - k0), lens = Math.sin(t * Math.PI);
      const yB = Math.max(top[k], yW + d0 * lens);
      maxD = Math.max(maxD, yB - yW);
      body += ` L ${F(xs[k])} ${F(yB)}`;
    }
    bodies.push(body + " Z");
    surfaces.push(`M ${F(xs[k0])} ${F(yW)} L ${F(xs[k1])} ${F(yW)}`);
    xL = xs[k0]; xR = xs[k1];
  }
  return { yW, bodies, surfaces, xL, xR, maxD, flatMode };
}

/* 全局统一标注避让引擎（v0.0.14）：方向指针 / 高程胶囊 / 地名 / 山峰 / 河流 / 水库 / 断层共享同一碰撞账本 */
function createPlacer(left, right, topY, terrainH, terrY, kmOf) {
  const boxes = [], waterSpans = [], faultXs = [], peakXs = [];
  const addBox = (x1, y1, x2, y2, tag = "", pad = 2) => {
    boxes.push({ x1: x1 - pad, y1: y1 - pad, x2: x2 + pad, y2: y2 + pad, tag });
  };
  const clashes = (r) => boxes.some(b => r.x1 < b.x2 && r.x2 > b.x1 && r.y1 < b.y2 && r.y2 > b.y1);
  const clearOfTerrain = (r, margin = 2.5) => {
    let minY = 1e9;
    for (let s = 0; s <= 4; s++) {
      const yy = terrY(kmOf(r.x1 + (r.x2 - r.x1) * s / 4));
      if (yy < minY) minY = yy;
    }
    return r.y2 <= minY - margin;
  };
  const inFrame = (r) => r.x1 >= left + 3 && r.x2 <= right - 3 && r.y1 >= topY + 2 && r.y2 <= topY + terrainH - 4;
  return { boxes, waterSpans, faultXs, peakXs, addBox, clashes, clearOfTerrain, inFrame };
}
/* 高对比度可读色映射：明黄/浅橙等高亮度土类色在白底上自动压深至 WCAG AA 可读墨色（保持原色相） */
function readableZoneColor(hex) {
  const h = String(hex || "#666666").replace("#", "");
  if (h.length !== 6) return "#4a443e";
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum <= 148) return "#" + h;
  const k = 104 / Math.max(lum, 1);
  const c = v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, "0");
  return "#" + c(r) + c(g) + c(b);
}
/* 估算中英文混排文字宽度（px） */
function estTextW(s, fs = 12) {
  let w = 0;
  for (const ch of String(s || "")) w += ch.charCodeAt(0) > 127 ? fs * 1.02 : fs * 0.58;
  return w;
}
/* 出版级图形比例尺条 + 垂直夸张倍数 + 可选名义比例尺文字（单行紧凑排版） */
function renderScaleBar(host, xLeft, xRight, yBase, spanKm, axesW, ve, showBar, showText, th) {
  const F = v => (+v).toFixed(2);
  let sTxt = "";
  if (showText) {
    const niceS = v => {
      if (!(v > 0)) return 1000;
      const p = Math.pow(10, Math.floor(Math.log10(v)) - 1);
      return Math.max(100, Math.round(v / p) * p);
    };
    const physW_m = axesW / 37.795 * 0.01;
    const hDen = niceS((spanKm * 1000) / Math.max(physW_m, 1e-3));
    const vDen = niceS(hDen / Math.max(ve, 1));
    sTxt = `水平比例尺 ≈ 1:${hDen.toLocaleString()}   ·   垂直比例尺 ≈ 1:${vDen.toLocaleString()}（垂直夸张 ${ve}×）`;
  }
  if (!showBar) {
    if (sTxt) host.appendChild(el("text", { x: (xLeft + xRight) / 2, y: yBase + 4, "font-size": 12, fill: th.subInk, "text-anchor": "middle" }, sTxt));
    return;
  }
  const ppk = axesW / Math.max(spanKm, 1e-6);
  const candKm = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 4, 5, 10, 20, 25, 40, 50, 100, 200];
  const targetPx = Math.max(84, Math.min(200, axesW * 0.145));
  let barKm = candKm[0], bestErr = Infinity;
  for (const ck of candKm) {
    const err = Math.abs(ck * ppk - targetPx);
    if (err < bestErr) { bestErr = err; barKm = ck; }
  }
  const barPx = barKm * ppk;
  const useM = barKm < 1;
  const endLbl = useM ? `${Math.round(barKm * 1000)} m` : `${barKm} km`;
  const midLbl = useM ? `${Math.round(barKm * 500)}` : (Number.isInteger(barKm / 2) ? String(barKm / 2) : (barKm / 2).toFixed(1));
  const veLbl = `VE ×${ve}`;
  const totalBarBlockW = barPx + 24 + estTextW(endLbl, 10.5) + (showText ? 0 : 18 + estTextW(veLbl, 11.5));
  const bx = showText ? (xLeft + 2) : ((xLeft + xRight) / 2 - totalBarBlockW / 2);
  const by = yBase - 4, bh = 5.2, segsN = 4, sw = barPx / segsN;
  for (let i = 0; i < segsN; i++) {
    host.appendChild(el("rect", {
      x: F(bx + i * sw), y: F(by), width: F(sw), height: F(bh),
      fill: i % 2 === 0 ? th.frame : "#ffffff", stroke: th.frame, "stroke-width": 0.85,
    }));
  }
  host.appendChild(el("text", { x: F(bx), y: F(by + bh + 11), "font-size": 10.5, fill: th.subInk, "text-anchor": "start" }, "0"));
  host.appendChild(el("text", { x: F(bx + barPx / 2), y: F(by + bh + 11), "font-size": 10.5, fill: th.subInk, "text-anchor": "middle" }, midLbl));
  host.appendChild(el("text", { x: F(bx + barPx), y: F(by + bh + 11), "font-size": 10.5, fill: th.subInk, "text-anchor": "middle" }, endLbl));
  if (showText) {
    host.appendChild(el("text", { x: F(xRight), y: F(yBase + 4), "font-size": 11.8, fill: th.subInk, "text-anchor": "end" }, sTxt));
  } else {
    host.appendChild(el("text", { x: F(bx + barPx + 22 + estTextW(endLbl, 10.5) * 0.5), y: F(by + bh + 1), "font-size": 11.5, "font-weight": 600, fill: th.ink, "text-anchor": "start" }, veLbl));
  }
}

/* 河流符号：与水库/湖泊统一水平水面绘制，贴合沟谷地形曲线自然收尖，无两端垂直线；标注接入全局 PLACER */
function renderRivers(svg, P, G, targetG) {
  const d = G.c.deco, totalKm = G.res.total_km, defs = svg.querySelector("defs");
  const T = decoTerrain(G), yAt = (x) => T.at(T.sy, x);
  const F = v => (+v).toFixed(2);
  const raw = G.res.stations;
  const elevAt = km => { let lo = 0, hi = raw.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; raw[m][0] <= km ? lo = m : hi = m; } const t = (km - raw[lo][0]) / Math.max(raw[hi][0] - raw[lo][0], 1e-9); return raw[lo][1] + t * (raw[hi][1] - raw[lo][1]); };
  const g = el("g", { class: "deco-rivers" });
  const placer = G.placer;
  P.geo = P.geo || {};
  P.geo.rlbl = [];
  d.rivers.forEach((rv, i) => {
    const a = Math.max(0, Math.min(totalKm, +rv.km0 || 0)), b = Math.max(a, Math.min(totalKm, +rv.km1 || 0));
    const xa = G.xpx(a), xb = G.xpx(b), len = xb - xa;
    if (len < 2) { P.geo.rlbl.push(null); return; }
    const big = !!rv.big;
    const xs = []; for (let x = xa; x < xb; x += 1) xs.push(x); xs.push(xb);
    const n = xs.length;
    const top = xs.map(yAt);
    const wb = waterBasinGeom(xs, top, big ? 5.2 : 3.2);
    if (placer) placer.waterSpans.push([wb.xL, wb.xR, wb.yW]);
    const gid = "rivG" + i;
    if (!document.getElementById(gid)) {
      const gr = el("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      gr.appendChild(el("stop", { offset: "0%", "stop-color": "#cfe7fb", "stop-opacity": 0.95 }));
      gr.appendChild(el("stop", { offset: "100%", "stop-color": "#7fb7ea", "stop-opacity": 0.97 }));
      defs.appendChild(gr);
    }
    const lineC = "#2a7cd2", lineW = big ? 1.6 : 1.2;
    wb.bodies.forEach(bd => g.appendChild(el("path", { d: bd, fill: `url(#${gid})`, stroke: "none", "stroke-linejoin": "round" })));
    g.appendChild(el("path", { d: wb.surfaces.join(" "), fill: "none", stroke: lineC, "stroke-width": lineW, "stroke-linecap": "round" }));
    if (wb.bodies.length) g.appendChild(el("path", { d: wb.bodies.join(" "), fill: "none", "data-drag": "riverMove", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:grab" }));
    if (big) {
      let last = -1e9;
      for (let k = 2; k < n - 2; k++) {
        const dp = top[k] - wb.yW;
        if (dp < 3.6) continue;
        const mx = xs[k], myv = wb.yW + dp * 0.48;
        if (mx - last < 15) continue;
        last = mx;
        g.appendChild(el("path", { d: "M-3.2 0q1.6 -1.6 3.2 0t3.2 0", fill: "none", stroke: "#ffffff", "stroke-width": 0.8, "stroke-linecap": "round", opacity: 0.85, transform: `translate(${F(mx)} ${F(myv)})` }));
      }
    }
    const cx0 = (wb.xL + wb.xR) / 2, fs = big ? 14.5 : 12.5, showName = d.riverName !== false && rv.name, showLv = d.riverLevel !== false;
    const half = Math.max(showName ? estTextW(rv.name, fs) : 0, showLv ? 78 : 0) / 2 + 6;
    const boxH = showName && showLv ? 31 : 17;
    const ySurf = wb.yW;
    let best = null;
    for (const dx of [0, -(len / 2 + half + 10), len / 2 + half + 10, -(len / 2 + half + 38), len / 2 + half + 38]) {
      const lx = cx0 + dx;
      if (lx - half < G.left + 4 || lx + half > G.left + G.axesW - 4) continue;
      let ym = ySurf;
      for (let x = lx - half; x <= lx + half; x += 2) ym = Math.min(ym, yAt(x));
      for (let lift = 0; lift <= 4; lift++) {
        const box = { x1: lx - half, x2: lx + half, y1: ym - 6 - boxH, y2: ym - 1 };
        if (box.y1 < G.topY + 2) break;
        if (!placer || !placer.clashes(box)) {
          if (!best || ym > best.ym) best = { x: lx, ym, box };
          break;
        }
        ym -= boxH + 7;
      }
    }
    best = best || { x: cx0, ym: Math.max(G.topY + boxH + 8, ySurf) };
    if (!best.box) best.box = { x1: best.x - half, x2: best.x + half, y1: best.ym - 6 - boxH, y2: best.ym - 1 };
    const lo = rv.lo || { dx: 0, dy: 0 }, lx = best.x + lo.dx, yb = best.ym - 5 + lo.dy;
    if (placer && (showName || showLv)) placer.addBox(lx - half, yb - boxH + 2, lx + half, yb + 3, "river");
    P.geo.rlbl.push(best);
    if (Math.hypot(lx - cx0, yb - wb.yW) > Math.max(half, 26)) {
      g.appendChild(el("line", { x1: F(lx), y1: F(yb + 3), x2: F(cx0), y2: F(wb.yW), stroke: "#6aa6dc", "stroke-width": 0.75, "stroke-dasharray": "2 2.4", opacity: 0.9 }));
    }
    if (showName || showLv) {
      const halo = { stroke: "#ffffff", "stroke-width": 3, "paint-order": "stroke", "stroke-linejoin": "round", "text-anchor": "middle", "font-family": RIVER_FONT,
        "data-drag": "riverLbl", "data-i": i, "pointer-events": "all", style: "cursor:move" };
      if (showLv) {
        const wElev = Math.round(Math.min(elevAt(a), elevAt(b)));
        g.appendChild(el("text", Object.assign({ x: F(lx), y: F(yb), "font-size": 11, fill: "#4a80bc" }, halo), `水位 ${wElev} m`));
      }
      if (showName) g.appendChild(el("text", Object.assign({ x: F(lx), y: F(yb - (showLv ? 14 : 0)), "font-size": fs, "font-style": "italic", "font-weight": 600, fill: "#1d6cc2", "letter-spacing": 0.5 }, halo), rv.name));
    }
    [0, 1].forEach(end => {
      const k = end ? n - 1 : 0;
      const hit = { cx: F(xs[k]), cy: F(top[k]), "data-drag": "riverEnd", "data-i": i, "data-bk": end, "data-ui": "1", "pointer-events": "all", style: "cursor:ew-resize" };
      g.appendChild(el("circle", Object.assign({}, hit, { r: 14, fill: "rgba(0,0,0,0)" })));
      g.appendChild(el("circle", Object.assign({}, hit, { r: 5, fill: "#ffffff", stroke: "#2a7cd2", "stroke-width": 1.8 })));
    });
  });
  (targetG || svg).appendChild(g);
}

/* 植被/土地利用极简线稿图标（以 (0,0) 为地表面基点向上绘制，高度约 11~14 px） */
function vegGlyphEl(kind, x, y) {
  const g = el("g", { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, fill: "none", stroke: "#4a6b43", "stroke-width": 1.1, "stroke-linecap": "round", "stroke-linejoin": "round" });
  if (kind === "conifer") {
    g.appendChild(el("path", { d: "M0 0 v-3 M0 -13 l-3.8 5.2 h2.1 l-2.9 4.8 h9.2 l-2.9 -4.8 h2.1 Z", fill: "#eef5eb" }));
  } else if (kind === "broadleaf") {
    g.appendChild(el("path", { d: "M0 0 v-4.8" }));
    g.appendChild(el("circle", { cx: 0, cy: -8.6, r: 4.1, fill: "#eef5eb" }));
  } else if (kind === "shrub") {
    g.appendChild(el("path", { d: "M-4.5 0 q1 -5.2 4.5 -5.5 q3.5 0.3 4.5 5.5 M-2.2 0 l-1.5 -3.6 M0 0 v-5.2 M2.2 0 l1.5 -3.6" }));
  } else if (kind === "grass") {
    g.appendChild(el("path", { d: "M-3.5 0 q-1 -4 -2.2 -5.5 M0 0 q0.2 -4.5 0 -7 M3.5 0 q1 -4 2.2 -5.5" }));
  } else if (kind === "paddy") {
    g.setAttribute("stroke", "#4f7c58");
    g.appendChild(el("path", { d: "M-6 0 h12 M-4.5 -2.5 h9 M-2.5 -2.5 l-1 -3.8 M0 -2.5 v-4.5 M2.5 -2.5 l1 -3.8" }));
  } else {   // dryland
    g.setAttribute("stroke", "#8c6d3b");
    g.appendChild(el("path", { d: "M-5.5 0 h11 M-3.2 0 v-5.5 M0 0 v-6.5 M3.2 0 v-5.5 M-4.4 -3.2 l1.2 -1.2 M1.2 -4.2 l-1.2 -1.2" }));
  }
  return g;
}
/* 植被 / 土地利用示意：沿地形线排布，智能避开断面点、山峰、断层与所有河流/水库水面区间 */
function renderVeg(svg, P, G, targetG) {
  const d = G.c.deco, totalKm = G.res.total_km, T = decoTerrain(G), yAt = x => T.at(T.sy, x), F = v => (+v).toFixed(2);
  const ptXs = (G.res.points || []).map(p => G.xpx(p.ch_km));
  const placer = G.placer;
  const waterSpans = placer ? placer.waterSpans : [];
  const faultXs = placer ? placer.faultXs : [];
  const peakXs = placer ? placer.peakXs : [];
  const g = el("g", { class: "deco-veg" });
  (d.veg || []).forEach((v, i) => {
    if (!VEG_TYPES[v.kind]) return;
    const a = Math.max(0, Math.min(totalKm, +v.a_km || 0)), b = Math.max(a, Math.min(totalKm, +v.b_km || 0));
    const xa = G.xpx(a), xb = G.xpx(b);
    if (xb - xa < 8) return;
    const step = 24;
    for (let x = xa + 12; x <= xb - 10; x += step) {
      if (ptXs.some(px => Math.abs(px - x) < 14)) continue;
      if (peakXs.some(px => Math.abs(px - x) < 13)) continue;
      if (faultXs.some(fx => Math.abs(fx - x) < 13)) continue;
      if (waterSpans.some(([xL, xR]) => x >= xL - 6 && x <= xR + 6)) continue;
      const y = yAt(x);
      if (y - 14 < G.topY + 2) continue;
      const sym = vegGlyphEl(v.kind, x, y - 1.5);
      sym.setAttribute("pointer-events", "none");
      g.appendChild(sym);
    }
    [0, 1].forEach(end => {
      const px = end ? xb : xa, py = yAt(px);
      const hit = { cx: F(px), cy: F(py - 4), "data-drag": "vegEnd", "data-i": i, "data-bk": end, "data-ui": "1", "pointer-events": "all", style: "cursor:ew-resize" };
      g.appendChild(el("circle", Object.assign({}, hit, { r: 10, fill: "rgba(0,0,0,0)" })));
      g.appendChild(el("circle", Object.assign({}, hit, { r: 3.6, fill: "#ffffff", stroke: "#4a6b43", "stroke-width": 1.4 })));
    });
  });
  (targetG || svg).appendChild(g);
}
/* 山峰符号：地形峰顶实心三角 ▲ + 智能避让山名与海拔（接入全局 PLACER，偏移时自动配细引线） */
function renderPeaks(svg, P, G, targetG) {
  const d = G.c.deco, totalKm = G.res.total_km, T = decoTerrain(G), yAt = x => T.at(T.sy, x);
  const F = v => (+v).toFixed(2);
  const raw = G.res.stations, placer = G.placer;
  const elevAt = km => { let lo = 0, hi = raw.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; raw[m][0] <= km ? lo = m : hi = m; } const t = (km - raw[lo][0]) / Math.max(raw[hi][0] - raw[lo][0], 1e-9); return raw[lo][1] + t * (raw[hi][1] - raw[lo][1]); };
  const g = el("g", { class: "deco-peaks" });
  (d.peaks || []).forEach((pk, i) => {
    const km = Math.max(0, Math.min(totalKm, +pk.km || 0)), x = G.xpx(km), y = yAt(x);
    if (placer) placer.peakXs.push(x);
    const ev = pk.elev != null && isFinite(+pk.elev) ? +pk.elev : Math.round(elevAt(km));
    g.appendChild(el("path", { d: `M ${F(x)} ${F(y - 9.5)} L ${F(x + 5.8)} ${F(y + 0.8)} L ${F(x - 5.8)} ${F(y + 0.8)} Z`, fill: "#4b3828", stroke: "#ffffff", "stroke-width": 1.3, "paint-order": "stroke" }));
    g.appendChild(el("circle", { cx: F(x), cy: F(y - 3), r: 12, fill: "rgba(0,0,0,0)", "data-drag": "peakMove", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:ew-resize" }));
    const showElev = d.peakElev !== false, showName = !!pk.name;
    const evTxt = `${Math.round(ev)} m`;
    const half = Math.max(showName ? estTextW(pk.name, 12.8) : 0, showElev ? estTextW(evTxt, 11) : 0) / 2 + 5;
    const boxH = showName && showElev ? 27 : 15;
    let lx = x, ly = Math.max(G.topY + boxH + 4, y - 16);
    if (pk.lo) {
      lx = x + pk.lo.dx;
      ly = Math.max(G.topY + 14, y - 16 + pk.lo.dy);
    } else if (placer && (showName || showElev)) {
      const cands = [[0, -16], [0, -32], [-40, -18], [40, -18], [-58, -30], [58, -30], [0, -48], [-32, -46], [32, -46]];
      let picked = null;
      for (const [dx, dy] of cands) {
        const cx = Math.min(Math.max(x + dx, G.left + half + 4), G.left + G.axesW - half - 4);
        const cy = Math.max(G.topY + boxH + 3, y + dy);
        const box = { x1: cx - half, x2: cx + half, y1: cy - boxH, y2: cy + 2 };
        if (!placer.inFrame(box)) continue;
        if (!placer.clearOfTerrain(box, 1.5)) continue;
        if (!placer.clashes(box)) { picked = { lx: cx, ly: cy, box }; break; }
      }
      if (picked) { lx = picked.lx; ly = picked.ly; }
    }
    if (placer && (showName || showElev)) placer.addBox(lx - half, ly - boxH, lx + half, ly + 2, "peak");
    if (Math.abs(lx - x) > 12 || (y - ly) > 25) {
      g.appendChild(el("line", { x1: F(x), y1: F(y - 10), x2: F(lx), y2: F(ly + 2), stroke: "#8a7968", "stroke-width": 0.75, "stroke-dasharray": "2 2.2", opacity: 0.85 }));
    }
    const halo = { stroke: "#ffffff", "stroke-width": 3, "paint-order": "stroke", "stroke-linejoin": "round", "text-anchor": "middle", "data-drag": "peakLbl", "data-i": i, "pointer-events": "all", style: "cursor:move" };
    if (showElev) g.appendChild(el("text", Object.assign({ x: F(lx), y: F(ly), "font-size": 11, fill: "#6b5540" }, halo), evTxt));
    if (showName) g.appendChild(el("text", Object.assign({ x: F(lx), y: F(ly - (showElev ? 13 : 0)), "font-size": 12.8, "font-weight": 600, fill: "#3e2d1e" }, halo), pk.name));
  });
  (targetG || svg).appendChild(g);
}
/* 水库 / 湖泊符号：与河流共用水平水面盆地填充 + 水平反光短线 + 大坝梯形 + 全局 PLACER 避让 */
function renderReservoirs(svg, P, G, targetG) {
  const d = G.c.deco, totalKm = G.res.total_km, defs = svg.querySelector("defs");
  const T = decoTerrain(G), yAt = x => T.at(T.sy, x), F = v => (+v).toFixed(2);
  const raw = G.res.stations, placer = G.placer;
  const elevAt = km => { let lo = 0, hi = raw.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; raw[m][0] <= km ? lo = m : hi = m; } const t = (km - raw[lo][0]) / Math.max(raw[hi][0] - raw[lo][0], 1e-9); return raw[lo][1] + t * (raw[hi][1] - raw[lo][1]); };
  const g = el("g", { class: "deco-reservoirs" });
  (d.reservoirs || []).forEach((rv, i) => {
    const a = Math.max(0, Math.min(totalKm, +rv.km0 || 0)), b = Math.max(a, Math.min(totalKm, +rv.km1 || 0));
    const xa = G.xpx(a), xb = G.xpx(b);
    if (xb - xa < 4) return;
    const xs = []; for (let x = xa; x < xb; x += 1) xs.push(x); xs.push(xb);
    const top = xs.map(yAt);
    const wb = waterBasinGeom(xs, top, 4.5);
    const yW = wb.yW;
    if (placer) placer.waterSpans.push([wb.xL, wb.xR, yW]);
    const gid = "resG" + i;
    if (!document.getElementById(gid)) {
      const gr = el("linearGradient", { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 });
      gr.appendChild(el("stop", { offset: "0%", "stop-color": "#c7e7fc", "stop-opacity": 0.94 }));
      gr.appendChild(el("stop", { offset: "100%", "stop-color": "#5aa0db", "stop-opacity": 0.96 }));
      defs.appendChild(gr);
    }
    wb.bodies.forEach(bd => g.appendChild(el("path", { d: bd, fill: `url(#${gid})`, stroke: "none" })));
    g.appendChild(el("path", { d: wb.surfaces.join(" "), fill: "none", stroke: "#1d70b8", "stroke-width": 1.6, "stroke-linecap": "round" }));
    const cx = (wb.xL + wb.xR) / 2, rw = Math.min(26, (wb.xR - wb.xL) * 0.42);
    if (rw >= 6 && wb.maxD >= 3.5) {
      g.appendChild(el("line", { x1: F(cx - rw / 2), y1: F(yW + 3.0), x2: F(cx + rw / 2), y2: F(yW + 3.0), stroke: "#ffffff", "stroke-width": 0.9, opacity: 0.85 }));
      if (wb.maxD >= 6.5) g.appendChild(el("line", { x1: F(cx - rw * 0.3), y1: F(yW + 6.0), x2: F(cx + rw * 0.3), y2: F(yW + 6.0), stroke: "#ffffff", "stroke-width": 0.8, opacity: 0.75 }));
    }
    if (rv.dam === "left" || rv.dam === "right") {
      const dx = rv.dam === "left" ? wb.xL : wb.xR, dir = rv.dam === "left" ? -1 : 1, dh = Math.max(8, Math.min(18, wb.maxD + 4));
      const dPath = `M ${F(dx)} ${F(yW - 2.5)} L ${F(dx + dir * 3.5)} ${F(yW - 2.5)} L ${F(dx + dir * 7.5)} ${F(yW + dh)} L ${F(dx)} ${F(yW + dh)} Z`;
      g.appendChild(el("path", { d: dPath, fill: "#7a828a", stroke: "#374151", "stroke-width": 1 }));
    }
    if (wb.bodies.length) g.appendChild(el("path", { d: wb.bodies.join(" "), fill: "none", "data-drag": "reservoirMove", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:grab" }));
    const wElev = Math.round(Math.min(elevAt(a), elevAt(b)));
    const showLv = d.reservoirLevel !== false, showName = !!rv.name;
    const half = Math.max(showName ? estTextW(rv.name, 14) : 0, showLv ? 86 : 0) / 2 + 6;
    const boxH = showName && showLv ? 31 : 17;
    let lx = cx, ly = Math.max(G.topY + boxH + 4, yW - 7);
    if (rv.lo) {
      lx = cx + rv.lo.dx; ly = Math.max(G.topY + 14, yW - 7 + rv.lo.dy);
    } else if (placer && (showName || showLv)) {
      for (const [dx, lift] of [[0, 0], [0, 1], [-half - 16, 0], [half + 16, 0], [0, 2]]) {
        const tx2 = Math.min(Math.max(cx + dx, G.left + half + 4), G.left + G.axesW - half - 4);
        let ym = yW;
        for (let x = tx2 - half; x <= tx2 + half; x += 2) ym = Math.min(ym, yAt(x));
        const ty2 = Math.max(G.topY + boxH + 3, ym - 7 - lift * (boxH + 7));
        const box = { x1: tx2 - half, x2: tx2 + half, y1: ty2 - boxH, y2: ty2 + 2 };
        if (!placer.clashes(box)) { lx = tx2; ly = ty2; break; }
      }
    }
    if (placer && (showName || showLv)) placer.addBox(lx - half, ly - boxH, lx + half, ly + 2, "reservoir");
    if (Math.hypot(lx - cx, ly - yW) > Math.max(half, 26)) {
      g.appendChild(el("line", { x1: F(lx), y1: F(ly + 3), x2: F(cx), y2: F(yW), stroke: "#5b9ad6", "stroke-width": 0.75, "stroke-dasharray": "2 2.4", opacity: 0.9 }));
    }
    const halo = { stroke: "#ffffff", "stroke-width": 3, "paint-order": "stroke", "stroke-linejoin": "round", "text-anchor": "middle", "font-family": RIVER_FONT, "data-drag": "reservoirLbl", "data-i": i, "pointer-events": "all", style: "cursor:move" };
    if (showLv) g.appendChild(el("text", Object.assign({ x: F(lx), y: F(ly), "font-size": 11, fill: "#3b7ec2" }, halo), `蓄水位 ${wElev} m`));
    if (showName) g.appendChild(el("text", Object.assign({ x: F(lx), y: F(ly - (showLv ? 14 : 0)), "font-size": 14, "font-style": "italic", "font-weight": 600, fill: "#135ca8" }, halo), rv.name));
    [0, 1].forEach(end => {
      const k = end ? xs.length - 1 : 0;
      const hit = { cx: F(xs[k]), cy: F(top[k]), "data-drag": "reservoirEnd", "data-i": i, "data-bk": end, "data-ui": "1", "pointer-events": "all", style: "cursor:ew-resize" };
      g.appendChild(el("circle", Object.assign({}, hit, { r: 12, fill: "rgba(0,0,0,0)" })));
      g.appendChild(el("circle", Object.assign({}, hit, { r: 4.5, fill: "#ffffff", stroke: "#1d70b8", "stroke-width": 1.6 })));
    });
  });
  (targetG || svg).appendChild(g);
}
/* 断层符号：自地表切至基线的断层线 + 上/下盘半箭头（正断层/逆断层） + 全局避让编号 */
function renderFaults(svg, P, G, targetG) {
  const d = G.c.deco, totalKm = G.res.total_km, T = decoTerrain(G), yAt = x => T.at(T.sy, x), F = v => (+v).toFixed(2);
  const baseY = G.baseY, g = el("g", { class: "deco-faults" }), placer = G.placer;
  P.geo = P.geo || {};
  P.geo.faults = [];
  (d.faults || []).forEach((ft, i) => {
    const km = Math.max(0, Math.min(totalKm, +ft.km || 0)), tx = G.xpx(km), ty = yAt(tx);
    if (placer) placer.faultXs.push(tx);
    const deg = Math.max(-55, Math.min(55, (ft.dip != null && isFinite(+ft.dip)) ? +ft.dip : 22));
    const rad = deg * Math.PI / 180;
    const dy = Math.max(12, baseY - ty), ex = Math.max(G.left, Math.min(G.left + G.axesW, tx + dy * Math.tan(rad))), ey = baseY;
    P.geo.faults.push({ tx, ty, ex, ey });
    g.appendChild(el("line", { x1: F(tx), y1: F(ty - 3), x2: F(ex), y2: F(ey), stroke: "#b91c1c", "stroke-width": 2, "stroke-linecap": "round" }));
    const vx = ex - tx, vy = ey - ty, L = Math.hypot(vx, vy) || 1, ux = vx / L, uy = vy / L, nx = -uy, ny = ux;
    const mx = tx + vx * 0.48, my = ty + vy * 0.48, aLen = Math.min(18, L * 0.25);
    const hangSign = deg >= 0 ? -1 : 1;
    const rev = ft.kind === "reverse" ? -1 : 1;
    [-1, 1].forEach(side => {
      const dir = (side === hangSign ? 1 : -1) * rev;
      const ox = mx + nx * side * 5, oy = my + ny * side * 5;
      const x1 = ox - ux * aLen * 0.5 * dir, y1 = oy - uy * aLen * 0.5 * dir;
      const x2 = ox + ux * aLen * 0.5 * dir, y2 = oy + uy * aLen * 0.5 * dir;
      const bx = x2 - ux * 5 * dir + nx * side * 3.5, by = y2 - uy * 5 * dir + ny * side * 3.5;
      g.appendChild(el("path", { d: `M ${F(x1)} ${F(y1)} L ${F(x2)} ${F(y2)} L ${F(bx)} ${F(by)}`, fill: "none", stroke: "#b91c1c", "stroke-width": 1.3, "stroke-linecap": "round", "stroke-linejoin": "round" }));
    });
    if (ft.name) {
      const hw = estTextW(ft.name, 12.5) / 2 + 4;
      let fx = tx, fy = Math.max(G.topY + 14, ty - 11);
      if (placer) {
        for (const [dx, ddy] of [[0, -11], [-22, -14], [22, -14], [0, -26], [-32, -24], [32, -24]]) {
          const cx2 = Math.min(Math.max(tx + dx, G.left + hw + 3), G.left + G.axesW - hw - 3);
          const cy2 = Math.max(G.topY + 14, ty + ddy);
          const box = { x1: cx2 - hw, x2: cx2 + hw, y1: cy2 - 13, y2: cy2 + 2 };
          if (!placer.clashes(box)) { fx = cx2; fy = cy2; break; }
        }
        placer.addBox(fx - hw, fy - 13, fx + hw, fy + 2, "fault");
      }
      if (Math.hypot(fx - tx, fy - ty) > 18) {
        g.appendChild(el("line", { x1: F(tx), y1: F(ty - 3), x2: F(fx), y2: F(fy + 2), stroke: "#dc2626", "stroke-width": 0.7, "stroke-dasharray": "2 2", opacity: 0.8 }));
      }
      g.appendChild(el("text", { x: F(fx), y: F(fy), "font-size": 12.5, "font-weight": 700, fill: "#b91c1c", "text-anchor": "middle", stroke: "#ffffff", "stroke-width": 3, "paint-order": "stroke" }, ft.name));
    }
    g.appendChild(el("line", { x1: F(tx), y1: F(ty), x2: F(ex), y2: F(ey), stroke: "rgba(0,0,0,0)", "stroke-width": 16, "data-drag": "faultDip", "data-i": i, "data-ui": "1", "pointer-events": "stroke", style: "cursor:ew-resize" }));
    g.appendChild(el("circle", { cx: F(tx), cy: F(ty), r: 10, fill: "rgba(0,0,0,0)", "data-drag": "faultMove", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:grab" }));
    g.appendChild(el("circle", { cx: F(tx), cy: F(ty), r: 4, fill: "#ffffff", stroke: "#b91c1c", "stroke-width": 1.6, "data-drag": "faultMove", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:grab" }));
  });
  (targetG || svg).appendChild(g);
}

/* 图例：表格下方的一条，随出版主题色板切换暖纸/期刊纯白风格 */
function renderLegend(svg, P, G, y0, targetG) {
  const d = G.c.deco, defs = svg.querySelector("defs"), th = G.th || themeOf(G.c.layout);
  const lx0 = G.legLeft != null ? G.legLeft : G.left;
  const lw = G.legW != null ? G.legW : G.axesW;
  const g = el("g", { class: "deco-legend" });
  g.appendChild(el("rect", { x: lx0, y: y0, width: lw, height: P.legH, rx: G.tableStyle === "journal" ? 0 : 2.5, fill: th.legBg, stroke: th.legStroke, "stroke-width": 0.9 }));
  g.appendChild(el("text", { x: lx0 + 12, y: y0 + 23.5, "font-size": 13.5, "font-weight": 700, fill: th.legTitle, "letter-spacing": 2 }, "图例"));
  g.appendChild(el("line", { x1: lx0 + 54, y1: y0 + 8, x2: lx0 + 54, y2: y0 + P.legH - 8, stroke: th.legSep, "stroke-width": 1 }));
  let x = lx0 + 66, row = 0;
  P.items.forEach(it => {
    if (x > lx0 + 66 && x + it.w > lx0 + lw - 10) { row++; x = lx0 + 66; }
    const cy = y0 + 10 + row * 24 + 9;
    let sw = 0;
    if (it.kind === "lith") {
      const p = LITH[it.key], id = "legLith-" + it.key;
      if (!document.getElementById(id)) defs.appendChild(lithPatternEl(p, id, 1, 0, true));
      g.appendChild(el("rect", { x, y: cy - 8.5, width: 34, height: 17, rx: 1.5, fill: d.lithTint !== false ? it.tint : "#ffffff", stroke: "#8d8478", "stroke-width": 0.7 }));
      g.appendChild(el("rect", { x, y: cy - 8.5, width: 34, height: 17, rx: 1.5, fill: `url(#${id})`, stroke: "none" }));
      sw = 34;
    } else if (it.kind === "river") {
      const y = cy - 2;
      g.appendChild(el("path", { d: `M ${x} ${y} H ${x + 36} Q ${x + 18} ${y + 11} ${x} ${y} Z`, fill: "#a9d1f3", stroke: "none" }));
      g.appendChild(el("line", { x1: x, y1: y, x2: x + 36, y2: y, stroke: "#2a7cd2", "stroke-width": 1.6, "stroke-linecap": "round" }));
      sw = 38;
    } else if (it.kind === "reservoir") {
      g.appendChild(el("path", { d: `M ${x} ${cy - 3} H ${x + 36} L ${x + 30} ${cy + 6} H ${x + 6} Z`, fill: "#90c8f2", stroke: "none" }));
      g.appendChild(el("line", { x1: x, y1: cy - 3, x2: x + 36, y2: cy - 3, stroke: "#1d70b8", "stroke-width": 1.6 }));
      g.appendChild(el("line", { x1: x + 10, y1: cy + 0.5, x2: x + 26, y2: cy + 0.5, stroke: "#ffffff", "stroke-width": 1 }));
      sw = 38;
    } else if (it.kind === "peak") {
      g.appendChild(el("path", { d: `M ${x + 11} ${cy - 6} L ${x + 17} ${cy + 5} L ${x + 5} ${cy + 5} Z`, fill: "#4b3828", stroke: "none" }));
      sw = 22;
    } else if (it.kind === "fault") {
      g.appendChild(el("line", { x1: x + 6, y1: cy - 8, x2: x + 19, y2: cy + 8, stroke: "#b91c1c", "stroke-width": 1.9, "stroke-linecap": "round" }));
      g.appendChild(el("path", { d: `M ${x + 16} ${cy - 4} L ${x + 20} ${cy + 1} L ${x + 22} ${cy - 1.5}`, fill: "none", stroke: "#b91c1c", "stroke-width": 1.1 }));
      sw = 25;
    } else if (it.kind === "veg") {
      g.appendChild(vegGlyphEl(it.vkind, x + 12, cy + 6));
      sw = 24;
    } else {
      g.appendChild(el("line", { x1: x + 6, y1: cy - 8.5, x2: x + 19, y2: cy + 8.5, stroke: "#4b4038", "stroke-width": 0.9, "stroke-dasharray": "5 2.6", "stroke-linecap": "round" }));
      sw = 25;
    }
    g.appendChild(el("text", { x: x + sw + 7, y: cy + 4.2, "font-size": 12.5, fill: th.ink }, it.name));
    x += it.w;
  });
  (targetG || svg).appendChild(g);
}

/* 「断面装饰」分组：河流 / 山峰 / 水库 / 断层 / 植被 / 岩性花纹填充，各自独立开关 */
function decoUnitsNow() {
  const svg = $("figure");
  return svg && svg.__dragCtx && svg.__dragCtx.deco ? svg.__dragCtx.deco.units : [];
}
function decoGroupHtml(c) {
  const d = c.deco || (c.deco = decoDefaults()), svg = $("figure"), has = !!(svg && svg.__dragCtx && S.result);
  const ctx = has ? svg.__dragCtx : null;
  const P = has ? decoPlan(c, S.result, ctx.B, S.result.segments, ctx.axesW) : { units: [] };
  const rivers = Array.isArray(d.rivers) ? d.rivers : [];
  const riverRows = rivers.map((r, i) => `<div class="row" style="margin-bottom:0"><input type="text" class="fill" value="${esc(r.name)}" placeholder="河流名称" data-rn="${i}" title="河流名称"/>
      <select style="width:58px" data-rl="${i}" title="大河线条粗、小河线条细"><option value="big"${r.big ? " selected" : ""}>大河</option><option value="small"${!r.big ? " selected" : ""}>小河</option></select>
      <button type="button" class="btn icon sm ghost danger" data-rx="${i}" title="删除这条河流">${ic("trash", "sm")}</button></div>
    <div class="row" style="margin-top:2px"><label class="mini" style="min-width:82px;text-align:right;padding-right:8px">起止里程</label>
      <input type="number" step="0.1" value="${+r.km0}" data-ra="${i}" style="flex:1;min-width:0;width:0" title="起点里程 km"/><span class="mini">–</span>
      <input type="number" step="0.1" value="${+r.km1}" data-rb="${i}" style="flex:1;min-width:0;width:0" title="终点里程 km"/></div>`).join("");
  const peaks = Array.isArray(d.peaks) ? d.peaks : [];
  const peakRows = peaks.map((pk, i) => `<div class="row" style="margin-bottom:2px"><input type="text" class="fill" value="${esc(pk.name)}" placeholder="山峰名" data-pn="${i}" style="min-width:0;width:0"/>
      <input type="number" step="0.1" value="${+pk.km}" data-pk="${i}" style="width:68px;flex:none" title="里程 km"/>
      <button type="button" class="btn icon sm ghost danger" data-px="${i}" title="删除山峰">${ic("trash", "sm")}</button></div>`).join("");
  const reservoirs = Array.isArray(d.reservoirs) ? d.reservoirs : [];
  const resRows = reservoirs.map((rv, i) => `<div class="row" style="margin-bottom:0"><input type="text" class="fill" value="${esc(rv.name)}" placeholder="水库/湖泊" data-qn="${i}" style="min-width:0;width:0"/>
      <select style="width:62px;flex:none" data-qd="${i}" title="大坝位置"><option value="none"${!rv.dam || rv.dam === "none" ? " selected" : ""}>无坝</option><option value="left"${rv.dam === "left" ? " selected" : ""}>左坝</option><option value="right"${rv.dam === "right" ? " selected" : ""}>右坝</option></select>
      <button type="button" class="btn icon sm ghost danger" data-qx="${i}" title="删除水库">${ic("trash", "sm")}</button></div>
    <div class="row" style="margin-top:2px"><label class="mini" style="min-width:60px;text-align:right;padding-right:6px">起止</label>
      <input type="number" step="0.1" value="${+rv.km0}" data-qa="${i}" style="flex:1;min-width:0;width:0"/><span class="mini">–</span>
      <input type="number" step="0.1" value="${+rv.km1}" data-qb="${i}" style="flex:1;min-width:0;width:0"/></div>`).join("");
  const faults = Array.isArray(d.faults) ? d.faults : [];
  const faultRows = faults.map((ft, i) => `<div class="row" style="margin-bottom:0"><input type="text" class="fill" value="${esc(ft.name)}" placeholder="F1" data-fn="${i}" style="min-width:0;width:0"/>
      <select style="width:66px;flex:none" data-fk="${i}" title="断层性质"><option value="normal"${ft.kind !== "reverse" ? " selected" : ""}>正断层</option><option value="reverse"${ft.kind === "reverse" ? " selected" : ""}>逆断层</option></select>
      <button type="button" class="btn icon sm ghost danger" data-fx="${i}" title="删除断层">${ic("trash", "sm")}</button></div>
    <div class="row" style="margin-top:2px"><span class="mini">里程</span><input type="number" step="0.1" value="${+ft.km}" data-fm="${i}" style="flex:1;min-width:0;width:0" title="里程 km"/>
      <span class="mini">倾角</span><input type="number" step="1" value="${(ft.dip != null && isFinite(+ft.dip)) ? +ft.dip : 22}" data-fd="${i}" style="width:52px;flex:none" title="倾角°"/><span class="mini">°</span></div>`).join("");
  const vegs = Array.isArray(d.veg) ? d.veg : [];
  const vegOpts = cur => Object.entries(VEG_TYPES).map(([k, v]) => `<option value="${k}"${cur === k ? " selected" : ""}>${v}</option>`).join("");
  const vegRows = vegs.map((v, i) => `<div class="row" style="margin-bottom:2px"><select style="width:68px;flex:none" data-vk="${i}">${vegOpts(v.kind)}</select>
      <input type="number" step="0.1" value="${+v.a_km}" data-va="${i}" style="flex:1;min-width:0;width:0" title="起点 km"/><span class="mini">–</span>
      <input type="number" step="0.1" value="${+v.b_km}" data-vb="${i}" style="flex:1;min-width:0;width:0" title="终点 km"/>
      <button type="button" class="btn icon sm ghost danger" data-vx="${i}" title="删除植被段">${ic("trash", "sm")}</button></div>`).join("");
  const unitRows = P.units.map((u, i) => {
    const auto = lithKeyOf(u.text, {}), cur = (d.lithMap || {})[u.text];
    const opts = `<option value=""${cur == null ? " selected" : ""}>${i + 1} · ${auto ? LITH[auto].name : "未匹配"}</option>`
      + lithOptionsHtml(cur) + `<option value="unknown"${cur === "unknown" ? " selected" : ""}>未详岩层（不确定）</option><option value="none"${cur === "none" ? " selected" : ""}>空白（不填充）</option>`;
    return `<div class="row" style="margin:3px 0"><span class="fill" title="第 ${i + 1} 段母岩母质：${esc(u.text || "—")}（同名的母岩母质一并更改）"><select data-ul="${i}" style="width:100%">${opts}</select></span><input type="number" step="1" value="${String(+lithDipOf(d, i, P.units.length, +d.dip || 0).toFixed(1)).replace(/\.0$/, "")}" data-ud="${i}" style="width:58px" title="本段花纹倾角（度，正值向右下倾）"/><span class="mini lay-unit">°</span></div>`;
  }).join("");
  const pickRiver = DECO.pick === true || DECO.pick === "river";
  const pickPeak = DECO.pick === "peak";
  const pickRes = DECO.pick === "reservoir";
  const pickFault = DECO.pick === "fault";
  const pickVeg = DECO.pick === "veg";
  return group("断面装饰", `
    <div class="chips" style="margin-bottom:6px">
      <label class="chip"><input type="checkbox" id="decoLithOn" ${d.lithOn ? "checked" : ""}/>岩性花纹填充</label>
      <label class="chip"><input type="checkbox" id="decoRiverOn" ${d.riversOn ? "checked" : ""}/>河流符号</label>
      <label class="chip"><input type="checkbox" id="decoPeakOn" ${d.peaksOn ? "checked" : ""}/>山峰</label>
      <label class="chip"><input type="checkbox" id="decoResOn" ${d.reservoirsOn ? "checked" : ""}/>水库/湖泊</label>
      <label class="chip"><input type="checkbox" id="decoFaultOn" ${d.faultsOn ? "checked" : ""}/>断层</label>
      <label class="chip"><input type="checkbox" id="decoVegOn" ${d.vegOn ? "checked" : ""}/>植被示意</label></div>
    <details open id="decoRiverBox" class="deco-acc" style="display:${d.riversOn ? "" : "none"}">
      <summary>河流符号<span class="acc-cnt">${rivers.length}</span></summary>
      <div class="row"><button type="button" class="btn sm${pickRiver ? " primary" : " soft"}" id="btnRiverPick" style="flex:1;min-width:0" title="点亮后，在断面图上沿地形线拖选出沟谷范围">${ic("pencil", "sm")}${pickRiver ? "请在图上拖选（Esc 取消）" : "在图上拖选沟谷"}</button>
        <button type="button" class="btn sm soft" id="btnAutoValley" style="flex:none" title="按地形显著度自动识别沟谷位置">自动识别</button></div>
      <div class="mini" style="color:var(--text3);margin:-2px 0 4px">水平水面自然贴合谷坡，拖动圆点调起止、拖河名挪位</div>
      <div id="decoRiverList">${riverRows || '<div class="mini" style="color:var(--text3);margin:2px 0 6px">还没有河流</div>'}</div>
      <div class="chips" style="margin:4px 0 4px"><label class="chip"><input type="checkbox" id="decoRiverName" ${d.riverName !== false ? "checked" : ""}/>名称</label><label class="chip"><input type="checkbox" id="decoRiverLevel" ${d.riverLevel !== false ? "checked" : ""}/>水位</label></div>
    </details>
    <details open id="decoPeakBox" class="deco-acc" style="display:${d.peaksOn ? "" : "none"}">
      <summary>山峰<span class="acc-cnt">${peaks.length}</span></summary>
      <div class="row"><button type="button" class="btn sm${pickPeak ? " primary" : " soft"}" id="btnPeakPick" style="flex:1;min-width:0" title="点亮后单击地形线附近，自动吸附至局部最高峰">${ic("pencil", "sm")}${pickPeak ? "请单击峰顶（Esc）" : "图上点选山峰"}</button>
        <button type="button" class="btn sm soft" id="btnAutoPeak" style="flex:none" title="按地形显著度自动识别主要山峰">自动识别</button></div>
      <div id="decoPeakList">${peakRows || '<div class="mini" style="color:var(--text3);margin:2px 0 4px">还没有山峰</div>'}</div>
      <div class="chips" style="margin:2px 0 4px"><label class="chip"><input type="checkbox" id="decoPeakElev" ${d.peakElev !== false ? "checked" : ""}/>显示海拔</label></div>
    </details>
    <details open id="decoResBox" class="deco-acc" style="display:${d.reservoirsOn ? "" : "none"}">
      <summary>水库 / 湖泊<span class="acc-cnt">${reservoirs.length}</span></summary>
      <div class="row"><button type="button" class="btn sm${pickRes ? " primary" : " soft"}" id="btnResPick" style="flex:1;min-width:0" title="点亮后在图上拖选水库/湖泊范围（水平蓄水面）">${ic("pencil", "sm")}${pickRes ? "请拖选水域（Esc）" : "在图上拖选水域"}</button></div>
      <div id="decoResList">${resRows || '<div class="mini" style="color:var(--text3);margin:2px 0 4px">还没有水库/湖泊</div>'}</div>
      <div class="chips" style="margin:2px 0 4px"><label class="chip"><input type="checkbox" id="decoResLevel" ${d.reservoirLevel !== false ? "checked" : ""}/>显示蓄水位</label></div>
    </details>
    <details open id="decoFaultBox" class="deco-acc" style="display:${d.faultsOn ? "" : "none"}">
      <summary>断层<span class="acc-cnt">${faults.length}</span></summary>
      <div class="row"><button type="button" class="btn sm${pickFault ? " primary" : " soft"}" id="btnFaultPick" style="flex:1;min-width:0" title="点亮后单击地形线放置断层（拖动断层线调倾角）">${ic("pencil", "sm")}${pickFault ? "请单击地表（Esc）" : "在图上点选断层"}</button></div>
      <div id="decoFaultList">${faultRows || '<div class="mini" style="color:var(--text3);margin:2px 0 4px">还没有断层</div>'}</div>
    </details>
    <details open id="decoVegBox" class="deco-acc" style="display:${d.vegOn ? "" : "none"}">
      <summary>植被 / 土地利用<span class="acc-cnt">${vegs.length}</span></summary>
      <div class="row"><select id="decoVegPickKind" style="width:72px;flex:none" title="手动拖选时添加的植被类型">${vegOpts(d.vegPickKind || "broadleaf")}</select>
        <button type="button" class="btn sm${pickVeg ? " primary" : " soft"}" id="btnVegPick" style="flex:1;min-width:0" title="点亮后在断面图上拖选区间，手动添加该类植被示意">${ic("pencil", "sm")}${pickVeg ? "请拖选区间（Esc）" : "在图上拖选植被"}</button></div>
      <div class="row"><button type="button" class="btn sm soft" id="btnAutoVeg" style="flex:1;min-width:0" title="依据各段土类与海拔自动生成植被/土地利用示意">按土类与海拔自动生成</button>
        <button type="button" class="btn sm soft" id="btnAddVeg" style="flex:none" title="在列表中新增一段植被示意">${ic("plus", "sm")}</button></div>
      <div id="decoVegList">${vegRows || '<div class="mini" style="color:var(--text3);margin:2px 0 4px">还没有植被示意</div>'}</div>
    </details>
    <details open id="decoLithBox" class="deco-acc" style="display:${d.lithOn ? "" : "none"}">
      <summary>岩性花纹填充<span class="acc-cnt">${P.units.length} 段</span></summary>
      <div class="row"><label>填充范围</label><span class="fill">${selectHtml("decoRange", [{ v: "soil", t: "土层以下" }, { v: "whole", t: "整个地下" }], d.lithRange)}</span></div>
      <div class="row"><label>表层厚度</label><input type="number" id="decoTopT" min="3" max="100" step="1" value="${d.topT}" style="width:62px" title="表层岩层的厚度（占地形区高度的百分比）：默认 15%，深部由下伏岩层承接；填 100 即到底"/><span class="mini lay-unit">%</span></div>
      <div class="row"><label>下伏岩层①</label><span class="fill">${lithSelectHtml("decoUnder1", d.under1 || "none")}</span></div>
      <div class="row"><label>①层厚度</label><input type="number" id="decoUnderT" min="3" max="100" step="1" value="${d.underT}" style="width:62px" title="下伏岩层①的厚度（仅在下伏岩层②有花纹时起作用）"/><span class="mini lay-unit">%</span></div>
      <div class="row"><label>下伏岩层②</label><span class="fill">${lithSelectHtml("decoUnder2", d.under2 || "none")}</span></div>
      <div class="chips" style="margin:2px 0 6px">
        <label class="chip"><input type="checkbox" id="decoTint" ${d.lithTint !== false ? "checked" : ""}/>岩层着色</label>
        <label class="chip" title="段与段之间的分界（按断面点推断）：细虚线，可在图上左右拖动"><input type="checkbox" id="decoLines" ${d.lithLines !== false ? "checked" : ""}/>段间界线</label>
        <label class="chip" title="各岩层的底界、土层底界：细实线"><input type="checkbox" id="decoBases" ${d.lithBases !== false ? "checked" : ""}/>层底界线</label>
        <label class="chip"><input type="checkbox" id="decoLegend" ${d.legend !== false ? "checked" : ""}/>图例</label></div>
      <div class="row"><label>花纹大小</label><span class="fill">${selectHtml("decoScale", [{ v: "0.7", t: "小" }, { v: "1", t: "标准（随图幅）" }, { v: "1.4", t: "大" }], String(d.lithScale || 1))}</span></div>
      <div class="row"><label>默认倾角</label><input type="number" id="decoDip" step="1" value="${d.dip}" style="width:62px" title="花纹旋转角度（度）：正值向右下倾"/><span class="mini lay-unit">°</span></div>
      <div class="row"><label>倾角含义</label><label class="mini opt" title="直接按图面上看到的角度"><input type="radio" name="decoDipMode" value="view"${d.dipMode !== "true" ? " checked" : ""}/> 图面角度</label><label class="mini opt" title="填真实地层倾角，按垂直夸张自动换算成图面角度"><input type="radio" name="decoDipMode" value="true"${d.dipMode === "true" ? " checked" : ""}/> 真实倾角</label></div>
      <div class="row"><label>褶皱预设</label><span class="fill">${selectHtml("decoFold", [{ v: "", t: "无（均取默认倾角）" }, { v: "mono", t: "单斜" }, { v: "syn", t: "向斜" }, { v: "anti", t: "背斜" }], d.fold || "")}</span></div>
      <div class="row"><label>界线倾向</label><span class="fill">${selectHtml("decoBnd", [{ v: "opposite", t: "与花纹倾向相反" }, { v: "same", t: "与花纹倾向相同" }, { v: "vertical", t: "竖直" }], d.bndMode || "opposite")}</span></div>
      <div class="row"><label>界线形态</label><label class="mini opt"><input type="radio" name="decoBend" value="0"${!d.bndBend ? " checked" : ""}/> 直线</label><label class="mini opt"><input type="radio" name="decoBend" value="1"${d.bndBend ? " checked" : ""}/> 微弯曲</label></div>
      <div class="mini" style="color:var(--text3);margin:-2px 0 3px">逐段花纹与倾角（图上左右拖动界线可单独调整该条界线，双击恢复自动）：</div>
      <div style="max-height:190px;overflow:auto">${unitRows}</div>
    </details>
    <div class="mini" style="color:var(--text3);margin-top:4px">花纹依据 GB/T 958《区域地质图图例》，共 ${LITH_KEYS.length} 种，按母岩母质名称自动匹配（可逐段改选）；岩层单元跟随「母岩母质」行的分段</div>
    <div class="panel-foot"><span class="mini"></span><button type="button" class="btn sm ghost" id="btnDecoReset" title="恢复默认装饰设置">${ic("reset", "sm")}恢复默认</button></div>`, true);   // 工作台里独占一个页签，默认展开
}
/* 地形显著度极值提取：mode="peak" 找山峰，"valley" 找河谷 */
function findProminentExtrema(stations, totalKm, mode, maxN = 4) {
  const inside = (stations || []).filter(s => s[0] >= 0 && s[0] <= totalKm);
  if (inside.length < 7) return [];
  const kms = inside.map(s => s[0]), rawE = inside.map(s => s[1]);
  const sm = smoothArr(rawE, 2);
  const val = mode === "valley" ? sm.map(v => -v) : sm;
  const eSpan = Math.max(1, Math.max(...rawE) - Math.min(...rawE));
  const cands = [];
  for (let i = 2; i < val.length - 2; i++) {
    if (kms[i] < totalKm * 0.03 || kms[i] > totalKm * 0.97) continue;
    if (val[i] >= val[i - 1] && val[i] > val[i + 1] && val[i] >= val[i - 2] && val[i] >= val[i + 2]) {
      let lMin = val[i], rMin = val[i];
      for (let j = i - 1; j >= 0; j--) { if (val[j] < lMin) lMin = val[j]; if (val[j] > val[i]) break; }
      for (let j = i + 1; j < val.length; j++) { if (val[j] < rMin) rMin = val[j]; if (val[j] > val[i]) break; }
      const prom = val[i] - Math.max(lMin, rMin);
      if (prom >= eSpan * 0.10) cands.push({ idx: i, km: kms[i], elev: rawE[i], prom });
    }
  }
  cands.sort((a, b) => b.prom - a.prom);
  const minGap = totalKm * 0.08, picked = [];
  for (const c of cands) {
    if (picked.every(p => Math.abs(p.km - c.km) >= minGap)) {
      picked.push(c);
      if (picked.length >= maxN) break;
    }
  }
  return picked.sort((a, b) => a.km - b.km);
}
function autoDetectPeaks() {
  if (!S.result) return;
  const snap = snapshotState();
  const res = S.result, ext = findProminentExtrema(res.stations, res.total_km, "peak", 4);
  if (!ext.length) return log("当前断面起伏平缓，未检测到显著山峰");
  S.cfg.deco.peaksOn = true;
  S.cfg.deco.peaks = ext.map((p, i) => ({ name: `山峰${i + 1}`, km: +p.km.toFixed(2), elev: Math.round(p.elev) }));
  pushUndo(snap);
  buildSidebar(); renderFigure(res);
  log(`已自动识别 ${ext.length} 座显著山峰`);
}
function autoDetectValleys() {
  if (!S.result) return;
  const snap = snapshotState();
  const res = S.result, inside = res.stations.filter(s => s[0] >= 0 && s[0] <= res.total_km);
  const ext = findProminentExtrema(res.stations, res.total_km, "valley", 3);
  if (!ext.length) return log("当前断面未检测到显著河谷");
  S.cfg.deco.riversOn = true;
  S.cfg.deco.rivers = ext.map((v, i) => {
    const thr = v.elev + Math.max(8, v.prom * 0.12);
    let li = v.idx, ri = v.idx;
    while (li > 0 && inside[li][1] < thr && v.km - inside[li][0] < 2.2) li--;
    while (ri < inside.length - 1 && inside[ri][1] < thr && inside[ri][0] - v.km < 2.2) ri++;
    let a = inside[li][0], b = inside[ri][0];
    const minW = Math.max(res.total_km * 0.015, 0.25);
    if (b - a < minW) { a = Math.max(0, v.km - minW / 2); b = Math.min(res.total_km, v.km + minW / 2); }
    return { name: `河谷${i + 1}`, km0: +a.toFixed(2), km1: +b.toFixed(2), big: b - a >= 1.5 };
  });
  pushUndo(snap);
  buildSidebar(); renderFigure(res);
  log(`已自动识别 ${ext.length} 处显著河谷`);
}
function autoGenVeg() {
  if (!S.result) return;
  const snap = snapshotState();
  const segs = S.result.segments || [], ctx = $("figure") && $("figure").__dragCtx;
  const B = ctx ? ctx.B : segs.map(s => s.x0_km).concat([S.result.total_km]);
  const pickKind = s => {
    const tl = s.tl || "", tz = s.tz || "", em = +s.emean || 0;
    if (tl === "水稻土" || /田$/.test(tz)) return "paddy";
    if (tl === "山地草甸土" || em >= 2000) return "grass";
    if (tl === "潮土" || (tl === "紫色土" && em < 900)) return "dryland";
    if (tl === "黄棕壤" || tl === "棕壤" || em >= 1400) return "conifer";
    if (tl === "石灰岩土" && (s.emax - s.emin) >= 150) return "shrub";
    return "broadleaf";
  };
  const out = [];
  segs.forEach((s, i) => {
    const kind = pickKind(s), a = +(B[i] ?? s.x0_km).toFixed(2), b = +(B[i + 1] ?? s.x1_km).toFixed(2);
    if (out.length && out[out.length - 1].kind === kind) out[out.length - 1].b_km = b;
    else out.push({ a_km: a, b_km: b, kind });
  });
  S.cfg.deco.vegOn = true;
  S.cfg.deco.veg = out;
  pushUndo(snap);
  buildSidebar(); renderFigure(S.result);
  log(`已按土类与海拔自动生成 ${out.length} 段植被/土地利用示意`);
}
function pickPeakAt(svg, e) {
  const ctx = svg.__dragCtx, res = S.result;
  if (!ctx || !res) return;
  const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1, ox = (rect.width - vb[2] * sc) / 2;
  const x = Math.min(Math.max((e.clientX - rect.left - ox) / sc, ctx.left), ctx.left + ctx.axesW);
  const km0 = Math.min(Math.max((x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext, 0), res.total_km);
  const win = Math.max(res.total_km * 0.03, 0.2);
  let bestKm = km0, bestE = -Infinity;
  res.stations.forEach(s => { if (s[0] >= Math.max(0, km0 - win) && s[0] <= Math.min(res.total_km, km0 + win) && s[1] > bestE) { bestE = s[1]; bestKm = s[0]; } });
  const snap = snapshotState();
  S.cfg.deco.peaks = S.cfg.deco.peaks || [];
  S.cfg.deco.peaks.push({ name: `山峰${S.cfg.deco.peaks.length + 1}`, km: +bestKm.toFixed(2), elev: Math.round(isFinite(bestE) ? bestE : ctx.elevAtKm(km0)) });
  DECO.pick = false; svg.style.cursor = "";
  pushUndo(snap);
  buildSidebar(); renderFigure(res);
  log(`已添加山峰（自动吸附局部峰顶 ${bestKm.toFixed(2)} km · ${Math.round(bestE)} m）`);
}
function pickFaultAt(svg, e) {
  const ctx = svg.__dragCtx, res = S.result;
  if (!ctx || !res) return;
  const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1, ox = (rect.width - vb[2] * sc) / 2;
  const x = Math.min(Math.max((e.clientX - rect.left - ox) / sc, ctx.left), ctx.left + ctx.axesW);
  const km0 = Math.min(Math.max((x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext, 0), res.total_km);
  const snap = snapshotState();
  S.cfg.deco.faults = S.cfg.deco.faults || [];
  S.cfg.deco.faults.push({ name: `F${S.cfg.deco.faults.length + 1}`, km: +km0.toFixed(2), dip: 22, kind: "normal" });
  DECO.pick = false; svg.style.cursor = "";
  pushUndo(snap);
  buildSidebar(); renderFigure(res);
  log(`已添加断层 F${S.cfg.deco.faults.length}（${km0.toFixed(2)} km，拖动断层线可调倾角）`);
}
function startReservoirPick(svg, e) {
  const ctx = svg.__dragCtx, res = S.result;
  if (!ctx || !res) return;
  const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1, ox = (rect.width - vb[2] * sc) / 2;
  const kmAt = ev => { const x = Math.min(Math.max((ev.clientX - rect.left - ox) / sc, ctx.left), ctx.left + ctx.axesW); return (x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext; };
  const g = el("g", { id: "decoPick", "data-ui": "1", "pointer-events": "none" });
  const rEl = el("rect", { fill: "rgba(90,160,219,0.45)", stroke: "#1d70b8", "stroke-width": 1.2, "stroke-dasharray": "4 3" });
  g.appendChild(rEl); svg.appendChild(g);
  const k0 = Math.min(Math.max(kmAt(e), 0), res.total_km);
  const draw = k1 => {
    const a = Math.min(k0, k1), b = Math.max(k0, k1), xa = ctx.xpx(a), xb = ctx.xpx(b);
    const ya = ctx.terrY(a), yb = ctx.terrY(b), yw = Math.min(ya, yb);
    rEl.setAttribute("x", xa); rEl.setAttribute("y", yw); rEl.setAttribute("width", Math.max(2, xb - xa)); rEl.setAttribute("height", 14);
  };
  draw(k0);
  const move = ev => draw(Math.min(Math.max(kmAt(ev), 0), res.total_km));
  const up = ev => {
    window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    const k1 = ev ? Math.min(Math.max(kmAt(ev), 0), res.total_km) : k0;
    g.remove(); DECO.pick = false; svg.style.cursor = "";
    const a = Math.min(k0, k1), b = Math.max(k0, k1);
    if (b - a >= Math.max(ctx.spanKm * 0.004, 0.02)) {
      const snap = snapshotState();
      S.cfg.deco.reservoirs = S.cfg.deco.reservoirs || [];
      S.cfg.deco.reservoirs.push({ name: "水库", km0: +a.toFixed(3), km1: +b.toFixed(3), dam: "none" });
      pushUndo(snap);
      log(`已添加水库/湖泊：${a.toFixed(2)}～${b.toFixed(2)} km`);
    }
    buildSidebar(); renderFigure(res);
  };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
}
function startVegPick(svg, e) {
  const ctx = svg.__dragCtx, res = S.result;
  if (!ctx || !res) return;
  const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1, ox = (rect.width - vb[2] * sc) / 2;
  const kmAt = ev => { const x = Math.min(Math.max((ev.clientX - rect.left - ox) / sc, ctx.left), ctx.left + ctx.axesW); return (x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext; };
  const g = el("g", { id: "decoPick", "data-ui": "1", "pointer-events": "none" });
  const band = el("path", { fill: "rgba(91,138,72,0.32)", stroke: "#4a6b43", "stroke-width": 1.2, "stroke-dasharray": "4 3" });
  g.appendChild(band); svg.appendChild(g);
  const k0 = Math.min(Math.max(kmAt(e), 0), res.total_km);
  const draw = k1 => {
    const a = Math.min(k0, k1), b = Math.max(k0, k1), xa = ctx.xpx(a), xb = ctx.xpx(b);
    const tp = [], bt = [];
    for (let x = xa; x <= xb; x += 2) { const km = (x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext; const y = ctx.terrY(km); tp.push(`${x.toFixed(1)} ${(y - 14).toFixed(1)}`); bt.unshift(`${x.toFixed(1)} ${y.toFixed(1)}`); }
    if (tp.length) band.setAttribute("d", `M ${tp.join(" L ")} L ${bt.join(" L ")} Z`);
  };
  draw(k0);
  const move = ev => draw(Math.min(Math.max(kmAt(ev), 0), res.total_km));
  const up = ev => {
    window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    const k1 = ev ? Math.min(Math.max(kmAt(ev), 0), res.total_km) : k0;
    g.remove(); DECO.pick = false; svg.style.cursor = "";
    const a = Math.min(k0, k1), b = Math.max(k0, k1);
    if (b - a >= Math.max(ctx.spanKm * 0.006, 0.05)) {
      const snap = snapshotState();
      const kind = (S.cfg.deco && S.cfg.deco.vegPickKind) || "broadleaf";
      S.cfg.deco.vegOn = true;
      S.cfg.deco.veg = S.cfg.deco.veg || [];
      S.cfg.deco.veg.push({ a_km: +a.toFixed(2), b_km: +b.toFixed(2), kind });
      pushUndo(snap);
      log(`已添加植被「${VEG_TYPES[kind] || kind}」：${a.toFixed(2)}～${b.toFixed(2)} km`);
    }
    buildSidebar(); renderFigure(res);
  };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
}
/* 褶皱预设：记下褶皱类型，各段倾角 = 默认倾角 × 位置系数（见 lithDipOf），默认倾角改动随之生效，逐段手动值仍优先 */
function decoApplyFold(kind) {
  S.cfg.deco.fold = kind || "";
  S.cfg.deco.dips = {};
  buildSidebar();
  if (S.result) renderFigure(S.result);
}
/* 面板里改河流起止里程：钳制在线长范围内，并保证起止间有最小长度 */
function decoSetRiverKm(i, end, v) {
  const r = S.cfg.deco.rivers[i], res = S.result;
  if (!r || !res) return;
  const minLen = Math.max(res.total_km * 0.0005, 0.01), k = end ? "km1" : "km0";
  const nv = end ? Math.max(Math.min(Math.max(v, 0), res.total_km), r.km0 + minLen) : Math.min(Math.max(Math.min(v, res.total_km), 0), r.km1 - minLen);
  r[k] = +nv.toFixed(3);
  buildSidebar(); renderFigure(res);
}
/* 河流「在图上拖选」：按下为起点、松开为终点，沿途预览贴合地形的水体带 */
function startRiverPick(svg, e) {
  const ctx = svg.__dragCtx, res = S.result;
  if (!ctx || !res) return;
  const rect = svg.getBoundingClientRect();
  const vb = svg.getAttribute("viewBox").split(" ").map(Number);
  const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1;
  const ox = (rect.width - vb[2] * sc) / 2;
  const kmAt = ev => {                                              // 页面横坐标 → 里程（先扣掉预览区留白，再扣图区左边距）
    const x = Math.min(Math.max((ev.clientX - rect.left - ox) / sc, ctx.left), ctx.left + ctx.axesW);
    return (x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext;
  };
  const raw = res.stations;
  const yAtKm = km => {
    let lo = 0, hi = raw.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; raw[m][0] <= km ? lo = m : hi = m; }
    const t = (km - raw[lo][0]) / Math.max(raw[hi][0] - raw[lo][0], 1e-9);
    return ctx.ypx((raw[lo][1] + t * (raw[hi][1] - raw[lo][1])) * res.ve);
  };
  const g = el("g", { id: "decoPick", "data-ui": "1", "pointer-events": "none" });
  const band = el("path", { fill: "rgba(70,150,230,0.45)", stroke: "#2a7cd2", "stroke-width": 1, "stroke-dasharray": "4 3" });
  g.appendChild(band); svg.appendChild(g);
  const k0 = Math.min(Math.max(kmAt(e), 0), res.total_km);
  const draw = k1 => {
    const a = Math.min(k0, k1), b = Math.max(k0, k1), xa = ctx.left + (a + ctx.ext) / ctx.spanKm * ctx.axesW, xb = ctx.left + (b + ctx.ext) / ctx.spanKm * ctx.axesW;
    const tp = [], bt = [];
    for (let x = xa; x <= xb; x += 2) { const y = yAtKm((x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext); tp.push(`${x.toFixed(1)} ${y.toFixed(1)}`); bt.unshift(`${x.toFixed(1)} ${(y + 9).toFixed(1)}`); }
    band.setAttribute("d", `M ${tp.join(" L ")} L ${bt.join(" L ")} Z`);
  };
  draw(k0);
  const move = ev => draw(Math.min(Math.max(kmAt(ev), 0), res.total_km));
  const up = ev => {
    window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    const k1 = ev ? Math.min(Math.max(kmAt(ev), 0), res.total_km) : k0;
    g.remove();
    DECO.pick = false;
    svg.style.cursor = "";
    const a = Math.min(k0, k1), b = Math.max(k0, k1);
    if (b - a >= Math.max(ctx.spanKm * 0.004, 0.02)) {
      const snap = snapshotState();
      S.cfg.deco.rivers.push({ name: "河流", km0: +a.toFixed(3), km1: +b.toFixed(3), big: b - a >= 2 });
      pushUndo(snap);
      log(`已添加河流：${a.toFixed(2)}～${b.toFixed(2)} km（可拖动图上的圆点手柄调整）`);
    }
    buildSidebar(); renderFigure(res);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
document.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (FIG_ADD.on) { setFigAddMode(false); return; }
  if (FIG_SCULPT.on) { setFigSculptMode(false); return; }
  if (!DECO.pick) return;
  DECO.pick = false;
  $("figure").style.cursor = "";
  if ($("figModal").classList.contains("open")) buildSidebar();
});

/* ---------------- 断面图预览缩放（放大后便于在图上精细调整） ---------------- */
const FIGZ = { z: 0, space: false };   // z：图幅相对原始尺寸的显示倍数；0 = 适应预览区
function figZoomEff() {                // 当前实际显示倍数（适应模式下按预览区算）
  const svg = $("figure"), r = svg && svg.getBoundingClientRect();
  return r && r.width ? r.width / (+svg.getAttribute("width") || 1) : 1;
}
/* 按当前倍数设置图幅尺寸；适应模式下清掉内联尺寸，交给样式去适配 */
function figZoomApply() {
  const svg = $("figure"), box = $("preview");
  if (!svg || !box) return;
  const w = +svg.getAttribute("width"), h = +svg.getAttribute("height");
  box.classList.toggle("zoomed", FIGZ.z > 0);
  if (!(FIGZ.z > 0) || !(w > 0)) { svg.style.width = svg.style.height = svg.style.maxWidth = svg.style.maxHeight = ""; if ($("figZoomPct")) $("figZoomPct").textContent = "适应"; return; }
  svg.style.maxWidth = svg.style.maxHeight = "none";
  svg.style.width = Math.round(w * FIGZ.z) + "px";
  svg.style.height = Math.round(h * FIGZ.z) + "px";
  if ($("figZoomPct")) $("figZoomPct").textContent = Math.round(FIGZ.z * 100) + "%";
}
/* 缩放到指定倍数（0 = 适应）；给了 anchor（鼠标相对预览区可见范围的位置）时，缩放后鼠标下的图面内容不动 */
function figZoomTo(z, anchor) {
  const svg = $("figure"), box = $("preview");
  if (!svg || !box) return;
  if (!(z > 0)) z = 0; else z = Math.max(0.2, Math.min(4, z));
  if (z === FIGZ.z) return;
  let rel = null;
  if (anchor && z > 0) {
    const br = box.getBoundingClientRect(), sr = svg.getBoundingClientRect();
    rel = { fx: (anchor.x + br.left - sr.left) / sr.width, fy: (anchor.y + br.top - sr.top) / sr.height };
  }
  FIGZ.z = z;
  figZoomApply();
  if (rel) {
    const br = box.getBoundingClientRect(), sr = svg.getBoundingClientRect();
    box.scrollLeft += sr.left + rel.fx * sr.width - (br.left + anchor.x);
    box.scrollTop += sr.top + rel.fy * sr.height - (br.top + anchor.y);
  }
}
function figFitEff() {                 // 「适应」时的显示倍数：预览区去掉内边距后刚好放得下
  const svg = $("figure"), box = $("preview"), cs = getComputedStyle(box);
  return Math.max(0.05, Math.min((box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / (+svg.getAttribute("width") || 1),
    (box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / (+svg.getAttribute("height") || 1)));
}
function figZoomStep(f) {              // 按钮用：以预览区中心为锚点放大 / 缩小；缩到不超过「适应」倍数就回到适应
  const box = $("preview"), r = box.getBoundingClientRect(), fit = figFitEff();
  const z = FIGZ.z > 0 ? FIGZ.z * f : figZoomEff() * f;
  figZoomTo(z < fit * 1.02 ? 0 : z, { x: r.width / 2, y: r.height / 2 });
}
/* 放大后平移：按住空格拖动或鼠标中键拖动（拖动期间不触发图上的拖拽） */
function startFigPan(e) {
  const box = $("preview"), sx = box.scrollLeft, sy = box.scrollTop, x0 = e.clientX, y0 = e.clientY;
  box.classList.add("panning");
  const move = ev => { box.scrollLeft = sx - (ev.clientX - x0); box.scrollTop = sy - (ev.clientY - y0); };
  const up = () => { box.classList.remove("panning"); ["pointermove", "pointerup", "pointercancel"].forEach(t => window.removeEventListener(t, t === "pointermove" ? move : up)); };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
}
(function wireFigZoom() {
  const box = $("preview");
  if (!box) return;
  $("figZoomIn").onclick = () => figZoomStep(1.25);
  $("figZoomOut").onclick = () => figZoomStep(1 / 1.25);
  $("figZoomFit").onclick = () => figZoomTo(0);
  box.addEventListener("wheel", e => {          // Ctrl+滚轮（触控板双指捏合同样带 ctrlKey）：以鼠标位置为锚点缩放；普通滚轮照常滚动
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const r = box.getBoundingClientRect(), z = FIGZ.z > 0 ? FIGZ.z : figZoomEff();
    figZoomTo(z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), { x: e.clientX - r.left, y: e.clientY - r.top });
  }, { passive: false });
  box.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });   // 中键用于拖动平移，不要触发浏览器的自动滚动
  const setSpace = v => { FIGZ.space = v; box.classList.toggle("space", v); };
  document.addEventListener("keydown", e => {   // 工作台打开时按住空格 = 平移；输入框、按钮里的空格保持原用途
    if (e.code !== "Space" || FIGZ.space || !$("figModal").classList.contains("open")) return;
    const t = e.target;
    if (t && (/^(TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || (t.tagName === "INPUT" && !/^(range|checkbox|radio)$/.test(t.type)))) return;
    setSpace(true); e.preventDefault();
  });
  document.addEventListener("keyup", e => { if (e.code === "Space") setSpace(false); });
  window.addEventListener("blur", () => setSpace(false));
})();

/* 表层色带厚度是否「自动」：自动按地形区高度约 3% 取值（薄层土体表皮，不压盖下伏母岩层） */
function bandAutoOf(L) { return L.terrBandAuto != null ? !!L.terrBandAuto : !(L.terrBandH > 0); }
function autoTerrBandH(terrainH) { return Math.max(10, Math.round((terrainH || 440) * 0.03)); }

function renderFigure(res) {
  const svg = $("figure");
  svg.innerHTML = "";
  const c = S.cfg;

  /* --- 版式常量、主题色板与动态右边距（「版式」组可调） --- */
  const totalKm = res.total_km;
  const LAY = c.layout || {};
  const th = themeOf(LAY);
  const tableStyle = LAY.tableStyle || "boxed";
  const figW = LAY.figW > 0 ? LAY.figW : (totalKm > 20 ? 1600 : 1250);
  const left = 0.09 * figW;
  const hasZones = !!(c.show.zones && Array.isArray(res.zones) && res.zones.length);
  const hasRightElev = !!c.show.elevAxisRight;
  const maxZoneW = hasZones ? Math.max(...res.zones.map(z => estTextW(`${z.elev} m·${z.name}`, 11.7))) : 0;
  const rightMargin = hasZones
    ? Math.max(96, (hasRightElev ? 54 : 22) + maxZoneW + 16)
    : (hasRightElev ? 62 : 24);
  const right = figW - rightMargin;
  const axesW = right - left;
  const hdrW = tableStyle === "boxed" ? Math.min(left - 14, 96) : 0;
  const tblLeftX = tableStyle === "boxed" ? Math.max(10, left - hdrW) : left;
  const terrainH = LAY.terrainH || 440;
  const titleStr = String(LAY.figTitle || "").trim();
  const topY = titleStr ? 56 : (c.show.endTags ? 30 : 24);
  const hasSoilStrip = !!(c.show.soilStrip && Array.isArray(res.soil_strip) && res.soil_strip.length);
  const axisGap = 26 * PX + (hasSoilStrip ? 15 : 0);
  const stripH = LAY.stripH || 40;
  const rowH = LAY.rowH || 52;
  const profileRowH = 82;

  const ve = res.ve;
  const sculptedStations = applyElevEdits(res.stations, c.elevEdits, res.y_base);
  const stations = roundStations(sculptedStations, (+c.curveRound || 0) / 100, axesW / (totalKm + 2 * (res.ext_km || 0)));
  const dispBase = res.y_base * ve;
  const disp = stations.map(s => s[1] * ve);
  let maxDisp = -Infinity;
  for (const s of res.stations) if (s[1] * ve > maxDisp) maxDisp = s[1] * ve;
  for (const d of disp) if (d > maxDisp) maxDisp = d;
  const yTop = dispBase + (maxDisp - dispBase) * (LAY.topPad || 1.22);

  /* --- 分段边界（maximin：中点基础 + 二分最小格宽 + E/La 夹逼） --- */
  const ext = res.ext_km || 0;
  const spanKm = totalKm + 2 * ext;
  const chs = res.points.map(p => p.ch_km);
  const nPts = chs.length;
  const nSeg = Math.max(nPts, (res.segments || []).length);
  const epsB = Math.max(totalKm * 1e-4, 1e-4);
  const deltaJ = (j) => Math.max((chs[j] - chs[j - 1]) * 0.02, epsB);
  const B = new Array(nSeg + 1);
  B[0] = 0; B[nSeg] = totalKm;
  for (let j = 1; j <= nPts - 1; j++) B[j] = (chs[j - 1] + chs[j]) / 2;
  if (nPts >= 2) {
    const ppk = axesW / spanKm;
    const wCap = 72 / ppk;
    const feasible = (w) => {
      let prev = 0;
      for (let j = 1; j <= nPts - 1; j++) {
        const lo = Math.max(prev + w, chs[j - 1] + deltaJ(j));
        if (lo > chs[j] - deltaJ(j)) return false;
        prev = lo;
      }
      return prev + w <= totalKm + epsB;
    };
    let wLo = 0, wHi = Math.min(wCap, totalKm / nPts);
    for (let it = 0; it < 48 && wHi - wLo > epsB; it++) {
      const mid = (wLo + wHi) / 2;
      feasible(mid) ? wLo = mid : wHi = mid;
    }
    const E = new Array(nPts + 1), La = new Array(nPts + 1);
    E[0] = 0; La[nPts] = totalKm;
    for (let j = 1; j <= nPts - 1; j++) E[j] = Math.max(E[j - 1] + wLo, chs[j - 1] + deltaJ(j));
    for (let j = nPts - 1; j >= 1; j--) La[j] = Math.min(La[j + 1] - wLo, chs[j] - deltaJ(j));
    for (let j = 1; j <= nPts - 1; j++) {
      B[j] = Math.max(E[j], Math.min(B[j], La[j]));
    }
    for (let j = 1; j < nPts; j++) if (B[j] <= B[j - 1] + epsB) B[j] = Math.min(totalKm - epsB, B[j - 1] + epsB);
    B[nPts] = totalKm;
  }
  const Bauto = B.slice();
  if (Array.isArray(c.boundsOverride) && c.boundsOverride.length === nPts + 1) {
    B[0] = 0; B[nPts] = totalKm;
    for (let j = 1; j <= nPts - 1; j++) {
      let v = +c.boundsOverride[j] || 0;
      v = Math.min(Math.max(v, chs[j - 1] + deltaJ(j)), chs[j] - deltaJ(j));
      if (v <= B[j - 1] + epsB) v = Math.min(B[j - 1] + epsB, chs[j] - deltaJ(j));
      B[j] = v;
    }
  }

  /* --- 三普土种行预算（满字号优先，行数让步） --- */
  const segs = res.segments;
  const FS = LAY.fontScale || 1;
  const FSTbl = ["all", "tbl"].includes(LAY.fontScaleScope || "all") ? FS : 1;
  const tzFit = (text, cellPx) => {
    const L = Math.max(String(text).length, 1);
    const avail = Math.max(8, cellPx - 8);
    const perFull = Math.max(2, Math.floor(avail / (15.3 * FSTbl)));
    let rowsN = Math.ceil(L / perFull), fs = 15.3, per = perFull;
    if (rowsN > 4) { rowsN = 4; per = Math.ceil(L / 4); }
    const maxFs = avail / (Math.min(L, per) * FSTbl);
    if (maxFs < fs) fs = Math.max(6, maxFs);
    const lines = [];
    for (let k = 0; k < L; k += per) lines.push(String(text).slice(k, k + per));
    return { rowsN, fs, lines };
  };
  const ppkAll = axesW / spanKm;
  const taxRowH = {};
  COLOR_LV_KEYS.forEach(tk => {
    let maxR = 1;
    segs.forEach((s, i) => {
      const wpx = (B[i + 1] - B[i]) * ppkAll + (i === 0 || i === segs.length - 1 ? ext * ppkAll : 0);
      maxR = Math.max(maxR, tzFit(s[tk] || "—", wpx).rowsN);
    });
    taxRowH[tk] = Math.max(rowH, maxR * 15.3 * FSTbl * 1.18 + 10);
  });

  const rowsOn = c.rows.filter(r => r.on && r.key !== "code");
  const rowHOf = (row) => {
    const base = row && row.rh > 0 ? +row.rh : rowH;
    if (!row) return base;
    if (row.key === "profile") return Math.max(base, profileRowH);
    if (taxRowH[row.key]) return Math.max(base, taxRowH[row.key]);
    return base;
  };
  const tableH = stripH + rowsOn.reduce((a, r) => a + rowHOf(r), 0) + 8;
  const tableTop = topY + terrainH + axisGap;
  const tableBot = tableTop + tableH - 8;
  const legW = right - tblLeftX;
  const DEC = decoPlan(c, res, B, segs, legW);
  const showScaleBar = c.show.scaleBar !== false;
  const showScaleText = !!c.show.scaleText;
  const hasScaleRow = showScaleBar || showScaleText;
  const scaleH = hasScaleRow ? (showScaleBar ? 34 : 26) : 12;
  const legY = tableBot + scaleH;
  const totalH = Math.round(DEC.legend ? (legY + DEC.legH + 14) : (tableBot + (hasScaleRow ? scaleH + 4 : 14)));

  svg.setAttribute("viewBox", `0 0 ${figW} ${totalH}`);
  svg.setAttribute("width", figW); svg.setAttribute("height", totalH);
  const xpx = (km) => left + (km + ext) / spanKm * axesW;
  const ypx = (d) => topY + (yTop - d) / (yTop - dispBase) * terrainH;

  /* --- 行级独立分段（band 行） --- */
  const bandOf = (row) => (row.band && Array.isArray((c.rowBands || {})[row.key]) && c.rowBands[row.key].length ? c.rowBands[row.key] : null);
  const rowYs = new Map();
  { let acc = tableTop + stripH; rowsOn.forEach(r => { rowYs.set(r.key, { y: acc, h: rowHOf(r) }); acc += rowHOf(r); }); }
  const bandSpans = rowsOn.map(r => ({ row: r, yv: rowYs.get(r.key) })).filter(x => bandOf(x.row));

  /* --- <defs> 渐变与图案容器 --- */
  const terrStyle = LAY.terrStyle === "classic" ? "classic" : "soil";
  const terrSegs = (() => {
    const cb = bandOf(c.rows.find(r => r.key === "code") || {});
    if (cb && bandSegsValid(cb, totalKm)) return cb.map(sg => ({ a: Math.max(0, sg.a ?? 0), b: Math.min(totalKm, sg.b ?? totalKm), color: sg.color }));
    return segs.map((s, i) => ({ a: B[i], b: B[i + 1], color: s.color }));
  })();
  const defs = el("defs", {});
  if (terrStyle === "classic") {
    const grad = el("linearGradient", { id: "terrGrad", x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.appendChild(el("stop", { offset: "0%", "stop-color": LAY.terr1 || "#b0a99f" }));
    grad.appendChild(el("stop", { offset: "55%", "stop-color": LAY.terr2 || "#ccc7be" }));
    grad.appendChild(el("stop", { offset: "100%", "stop-color": LAY.terr3 || "#e5e2db" }));
    defs.appendChild(grad);
  } else {
    const gBase = el("linearGradient", { id: "terrBase", gradientUnits: "userSpaceOnUse", x1: 0, y1: topY, x2: 0, y2: ypx(dispBase) });
    gBase.appendChild(el("stop", { offset: "0%", "stop-color": LAY.terr2 || "#ccc7be" }));
    gBase.appendChild(el("stop", { offset: "100%", "stop-color": LAY.terr3 || "#e5e2db" }));
    defs.appendChild(gBase);
  }
  svg.appendChild(defs);

  /* --- 语义分层 <g id="layer-...">：按绘图叠放顺序预建（装饰关闭时不产生空装饰层，兼顾 Illustrator 分层编辑） --- */
  const mkLayer = (id) => { const g = el("g", { id }); svg.appendChild(g); return g; };
  const gGrid = mkLayer("layer-grid");
  const gTerrBase = mkLayer("layer-terrain-base");
  const gLith = DEC.lith ? mkLayer("layer-lithology") : null;
  const gSoilMantle = mkLayer("layer-soil-mantle");
  const gFaults = DEC.faults ? mkLayer("layer-faults") : null;
  const gWater = (DEC.rivers || DEC.reservoirs) ? mkLayer("layer-water") : null;
  const gVeg = DEC.veg ? mkLayer("layer-veg") : null;
  const gPoints = mkLayer("layer-points");
  const gPeaks = DEC.peaks ? mkLayer("layer-peaks") : null;
  const gAxes = mkLayer("layer-axes");
  const gTable = mkLayer("layer-table");
  const gScale = hasScaleRow ? mkLayer("layer-scale") : null;
  const gLegend = DEC.legend ? mkLayer("layer-legend") : null;

  /* --- 地形采样辅助与全局避让器 PLACER --- */
  const kmLo = stations[0][0], kmHi = stations[stations.length - 1][0];
  const dispAt = (km) => {
    const kk = Math.min(Math.max(km, kmLo), kmHi);
    let i = 0;
    while (i < stations.length - 2 && stations[i + 1][0] < kk) i++;
    const t = (kk - stations[i][0]) / Math.max(stations[i + 1][0] - stations[i][0], 1e-9);
    return disp[i] + t * (disp[i + 1] - disp[i]);
  };
  const kmOf = (x) => (x - left) * spanKm / axesW - ext;
  const elevAtKm = (km) => {
    const raw = res.stations;
    if (!raw || !raw.length) return 0;
    let lo = 0, hi = raw.length - 1;
    if (km <= raw[0][0]) return raw[0][1];
    if (km >= raw[hi][0]) return raw[hi][1];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; raw[m][0] <= km ? lo = m : hi = m; }
    const t = (km - raw[lo][0]) / Math.max(raw[hi][0] - raw[lo][0], 1e-9);
    return raw[lo][1] + t * (raw[hi][1] - raw[lo][1]);
  };
  const terrY = (km) => {
    let lo = 0, hi = stations.length - 1;
    if (km <= stations[0][0]) return ypx(disp[0]);
    if (km >= stations[hi][0]) return ypx(disp[hi]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; stations[m][0] <= km ? lo = m : hi = m; }
    const t = (km - stations[lo][0]) / Math.max(stations[hi][0] - stations[lo][0], 1e-9);
    return ypx(disp[lo] + t * (disp[hi] - disp[lo]));
  };
  const PLACER = createPlacer(left, right, topY, terrainH, terrY, kmOf);

  /* --- 地形基体 + 岩性花纹 + 等厚法向表层土壤色带 --- */
  const D = bandAutoOf(LAY) ? autoTerrBandH(terrainH) : Math.max(0, Math.round(+LAY.terrBandH || 0));
  const DEC_G = {
    c, res, st: stations, disp, xpx, ypx, left, axesW, ext, topY, baseY: ypx(dispBase),
    topOff: DEC.lith && c.deco.lithRange !== "whole" ? D * 0.9 : 0,
    th, tableStyle, legLeft: tblLeftX, legW, placer: PLACER,
  };
  const segRange = terrSegs.map((sg, i) => ({
    a: i === 0 ? Math.min(sg.a, kmLo) : sg.a,
    b: i === terrSegs.length - 1 ? Math.max(sg.b, kmHi) : sg.b,
    color: sg.color,
  }));
  const segPts = (a, b) => {
    const ka = Math.min(Math.max(a, kmLo), kmHi), kb = Math.min(Math.max(b, kmLo), kmHi);
    const pts = [[ka, dispAt(ka)]];
    stations.forEach((s, j) => { if (s[0] > ka && s[0] < kb) pts.push([s[0], disp[j]]); });
    pts.push([kb, dispAt(kb)]);
    return pts;
  };
  const F2 = v => (+v).toFixed(2);
  if (terrStyle === "classic") {
    let dPath = `M ${F2(xpx(stations[0][0]))} ${F2(ypx(dispBase))}`;
    stations.forEach((s, i) => dPath += ` L ${F2(xpx(s[0]))} ${F2(ypx(disp[i]))}`);
    dPath += ` L ${F2(xpx(stations[stations.length - 1][0]))} ${F2(ypx(dispBase))} Z`;
    gTerrBase.appendChild(el("path", { d: dPath, fill: "url(#terrGrad)", stroke: "none" }));
    if (DEC.lith) renderLith(svg, defs, DEC, DEC_G, gLith);
  } else {
    const capY = ypx(dispBase);
    // ① 各段灰底
    segRange.forEach(sg => {
      const pts = segPts(sg.a, sg.b);
      if (Math.abs(xpx(pts[pts.length - 1][0]) - xpx(pts[0][0])) < 0.3) return;
      const ptsPx = pts.map(p => [xpx(p[0]), ypx(p[1])]);
      const botPx = D > 0 ? offsetTerrainDown(ptsPx, D * 0.85, capY, ptsPx[0][0], ptsPx[ptsPx.length - 1][0]) : ptsPx;
      let d = `M ${F2(ptsPx[0][0] - 0.7)} ${F2(capY)}`;
      botPx.forEach(p => d += ` L ${F2(p[0])} ${F2(p[1])}`);
      d += ` L ${F2(ptsPx[ptsPx.length - 1][0] + 0.7)} ${F2(capY)} Z`;
      gTerrBase.appendChild(el("path", { d, fill: "url(#terrBase)", stroke: "none" }));
    });
    if (DEC.lith) renderLith(svg, defs, DEC, DEC_G, gLith);
    // ② 等厚法向混合偏移表层土壤色带（实色高保真，彻底消除陡坡挤扁与谷底渐隐透明）
    if (D > 0) segRange.forEach((sg) => {
      const pts = segPts(sg.a, sg.b);
      if (Math.abs(xpx(pts[pts.length - 1][0]) - xpx(pts[0][0])) < 0.3) return;
      const ptsPx = pts.map(p => [xpx(p[0]), ypx(p[1])]);
      const botPx = offsetTerrainDown(ptsPx, D, capY, ptsPx[0][0], ptsPx[ptsPx.length - 1][0]);
      let d = `M ${F2(botPx[0][0] - 0.6)} ${F2(botPx[0][1])}`;
      for (let k = 0; k < botPx.length; k++) d += ` L ${F2(botPx[k][0])} ${F2(botPx[k][1])}`;
      d += ` L ${F2(botPx[botPx.length - 1][0] + 0.6)} ${F2(botPx[botPx.length - 1][1])}`;
      d += ` L ${F2(ptsPx[ptsPx.length - 1][0] + 0.6)} ${F2(ptsPx[ptsPx.length - 1][1])}`;
      for (let k = ptsPx.length - 1; k >= 0; k--) d += ` L ${F2(ptsPx[k][0])} ${F2(ptsPx[k][1])}`;
      d += ` L ${F2(ptsPx[0][0] - 0.6)} ${F2(ptsPx[0][1])} Z`;
      const col = sg.color || "#b0a99f";
      gSoilMantle.appendChild(el("path", { d, fill: col, "fill-opacity": 0.94, stroke: "none", "data-soil-mantle": "1" }));
      // 柔和表土底缘衔接线
      let dBot = `M ${F2(botPx[0][0])} ${F2(botPx[0][1])}`;
      for (let k = 1; k < botPx.length; k++) dBot += ` L ${F2(botPx[k][0])} ${F2(botPx[k][1])}`;
      gSoilMantle.appendChild(el("path", { d: dBot, fill: "none", stroke: tintShift(col, -0.22), "stroke-width": 0.65, opacity: 0.55, "stroke-linejoin": "round" }));
    });
  }
  /* --- 地形轮廓线（圆角收口，消除尖峰斜接毛刺） --- */
  if (LAY.terrLine === "soil") {
    segRange.forEach(sg => {
      const pts = segPts(sg.a, sg.b);
      if (pts.length < 2 || Math.abs(xpx(pts[pts.length - 1][0]) - xpx(pts[0][0])) < 0.3) return;
      let d = `M ${F2(xpx(pts[0][0]))} ${F2(ypx(pts[0][1]))}`;
      pts.forEach(p => d += ` L ${F2(xpx(p[0]))} ${F2(ypx(p[1]))}`);
      gSoilMantle.appendChild(el("path", { d, fill: "none", stroke: sg.color || th.frame, "stroke-width": 1.5, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    });
    gSoilMantle.appendChild(el("line", { x1: xpx(kmLo), x2: xpx(kmLo), y1: ypx(disp[0]), y2: ypx(dispBase), stroke: th.frame, "stroke-width": 1.5 }));
    gSoilMantle.appendChild(el("line", { x1: xpx(kmHi), x2: xpx(kmHi), y1: ypx(disp[disp.length - 1]), y2: ypx(dispBase), stroke: th.frame, "stroke-width": 1.5 }));
    gSoilMantle.appendChild(el("line", { x1: xpx(kmLo), x2: xpx(kmHi), y1: ypx(dispBase), y2: ypx(dispBase), stroke: th.frame, "stroke-width": 1.5 }));
  } else {
    const lineC = LAY.terrLineColor || th.frame;
    let dPath2 = `M ${F2(xpx(stations[0][0]))} ${F2(ypx(dispBase))}`;
    stations.forEach((s, i) => dPath2 += ` L ${F2(xpx(s[0]))} ${F2(ypx(disp[i]))}`);
    dPath2 += ` L ${F2(xpx(stations[stations.length - 1][0]))} ${F2(ypx(dispBase))} Z`;
    gSoilMantle.appendChild(el("path", { d: dPath2, fill: "none", stroke: lineC, "stroke-width": 1.5, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  }

  /* --- 高程刻度与网格（保留基线高程刻度；支持双侧高程轴） --- */
  if (c.show.elevAxis || hasRightElev) {
    const eSpan = res.elev_max - res.elev_min;
    const tickStep = eSpan < 400 ? 100 : (eSpan < 1200 ? 200 : 250);
    const ticks = [];
    for (let t = res.y_base; t <= res.elev_max + tickStep; t += tickStep) {
      if (t * ve <= yTop + 1e-6) ticks.push(t);
    }
    ticks.forEach((t, ti) => {
      const y = ypx(t * ve);
      const isBase = ti === 0;
      if (!isBase) {
        gGrid.appendChild(el("line", { x1: left, x2: right, y1: y, y2: y, stroke: th.grid, "stroke-width": 0.85, "stroke-dasharray": "2,3" }));
      }
      if (c.show.elevAxis) {
        gAxes.appendChild(el("line", { x1: left - 5, x2: left, y1: y, y2: y, stroke: th.frame, "stroke-width": 1 }));
        // 基线刻度略上提 1px，避免与下方「水平距离(km)」压盖
        gAxes.appendChild(el("text", { x: left - 9, y: isBase ? y - 1 : y + 4.5, "text-anchor": "end", "font-size": isBase ? 12.5 : 13.8, fill: th.axisInk, "data-scope": "axis" }, String(Math.round(t))));
      }
      if (hasRightElev) {
        // 与地带性界线共存时右刻度线朝内绘，数值贴右框外侧，界线标签自动右移避让
        gAxes.appendChild(el("line", { x1: hasZones ? right - 4 : right, x2: hasZones ? right : right + 5, y1: y, y2: y, stroke: th.frame, "stroke-width": 1 }));
        gAxes.appendChild(el("text", { x: right + (hasZones ? 6 : 9), y: isBase ? y - 1 : y + 4.5, "text-anchor": "start", "font-size": isBase ? 12.5 : 13.8, fill: th.axisInk, "data-scope": "axis" }, String(Math.round(t))));
      }
    });
    if (c.show.elevAxis) {
      const yl = el("text", { x: 0, y: 0, "font-size": 13.2, fill: th.axisInk, "text-anchor": "middle", "data-scope": "axis" }, "高程 (m)");
      yl.setAttribute("transform", `translate(${left - 52 * PX}, ${topY + terrainH / 2}) rotate(-90)`);
      gAxes.appendChild(yl);
    }
  }

  /* --- 地带性界线（高对比度可读文字 + 原色短色标 + 修复降序防重叠方向） --- */
  if (hasZones) {
    res.zones.forEach(z => {
      const y = ypx(z.elev * ve);
      if (y < topY - 1 || y > topY + terrainH) return;
      gGrid.appendChild(el("line", { x1: left, x2: right, y1: y, y2: y, stroke: z.color, "stroke-width": 1.45, "stroke-dasharray": "5.5,4", opacity: 0.9 }));
    });
    const zs = res.zones.slice().sort((a, b) => b.elev - a.elev);
    const zBaseX = right + (hasRightElev ? 48 : 6);
    let prevY = -1e9;
    zs.forEach(z => {
      const y = ypx(z.elev * ve);
      if (y < topY - 2 || y > topY + terrainH) return;
      const ty = Math.min(topY + terrainH - 2, Math.max(y + 4, prevY + 15));
      const inkC = readableZoneColor(z.color);
      gAxes.appendChild(el("line", { x1: zBaseX, x2: zBaseX + 10, y1: ty - 3.8, y2: ty - 3.8, stroke: z.color, "stroke-width": 2.2, "stroke-linecap": "round" }));
      gAxes.appendChild(el("text", { x: zBaseX + 14, y: ty, "font-size": 11.7, "font-weight": 500, fill: inkC }, `${z.elev} m·${z.name}`));
      prevY = ty;
    });
  }

  /* --- 方向指针（右上角单向箭头，可拖，优先登记 PLACER） --- */
  if (c.show.compass) {
    const half = Math.max(30, Math.min(axesW * 0.04, 46));
    let cx2 = right - 26 - half, ay = topY + 30;
    if (c.pointerPos) {
      cx2 = Math.min(Math.max(c.pointerPos.x, left + half + 10), right - half - 10);
      ay = Math.min(Math.max(c.pointerPos.y, topY + 26), topY + terrainH - 20);
    }
    const hintZ = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "pointer";
    const aw = 13;
    gAxes.appendChild(el("line", { x1: cx2 - half, x2: cx2 + half, y1: ay, y2: ay, stroke: "#ffffff", "stroke-width": 5.5, opacity: 0.85 }));
    gAxes.appendChild(el("line", { x1: cx2 - half, x2: cx2 + half, y1: ay, y2: ay, stroke: hintZ ? "#c0392b" : th.ink, "stroke-width": 2.2 }));
    gAxes.appendChild(el("path", { d: `M ${cx2 + half} ${ay} l ${-aw} -6.5 v 13 Z`, fill: hintZ ? "#c0392b" : th.ink }));
    gAxes.appendChild(el("text", { x: cx2, y: ay - 9, "font-size": 14.5, fill: hintZ ? "#c0392b" : th.ink, "text-anchor": "middle",
      ...haloAttr, "stroke-width": 4 }, `${res.wind} ${res.azimuth.toFixed(0)}°`));
    gAxes.appendChild(el("rect", { x: cx2 - half - 14, y: ay - 26, width: 2 * (half + 14), height: 42, fill: "rgba(0,0,0,0)",
      "data-drag": "pointer", "data-ui": "1", "pointer-events": "all", style: "cursor:move" }));
    PLACER.addBox(cx2 - half - 14, ay - 24 * PX, cx2 + half + 16, ay + 12, "compass");
  }

  /* --- 土种垂线（可选）与选中土种格区间联动高亮 --- */
  if (c.show.segGuides && nPts >= 2) {
    for (let j = 1; j <= nPts - 1; j++) {
      const gx = xpx(B[j]), gy = terrY(B[j]);
      gPoints.appendChild(el("line", { x1: gx, x2: gx, y1: gy, y2: topY + terrainH, stroke: "#4e4338", "stroke-width": 0.95, "stroke-dasharray": "4 3", opacity: 0.8, "pointer-events": "none" }));
    }
  }
  if (c.cellSel != null && c.cellSel >= 0 && c.cellSel < nPts) {
    const ci = c.cellSel, aKm = B[ci], bKm = B[ci + 1], wKm = bKm - aKm;
    const gx0 = ci === 0 ? left : xpx(aKm), gx1 = ci === nPts - 1 ? right : xpx(bKm);
    gPoints.appendChild(el("rect", { x: gx0, y: topY, width: Math.max(1, gx1 - gx0), height: terrainH, fill: "rgba(192,57,43,0.07)", "data-ui": "1", "pointer-events": "none" }));
    if (ci > 0) gPoints.appendChild(el("line", { x1: gx0, x2: gx0, y1: terrY(aKm), y2: tableTop, stroke: "#c0392b", "stroke-width": 1.3, "stroke-dasharray": "4 3", "data-ui": "1", "pointer-events": "none" }));
    if (ci < nPts - 1) gPoints.appendChild(el("line", { x1: gx1, x2: gx1, y1: terrY(bKm), y2: tableTop, stroke: "#c0392b", "stroke-width": 1.3, "stroke-dasharray": "4 3", "data-ui": "1", "pointer-events": "none" }));
    const pct = totalKm > 0 ? (wKm / totalKm * 100).toFixed(1) : "0.0";
    const rTxt = `起止 ${aKm.toFixed(2)}–${bKm.toFixed(2)} km · 宽 ${wKm.toFixed(2)} km (${pct}%)`;
    const rW = estTextW(rTxt, 11.5) + 18, rX = Math.min(Math.max((gx0 + gx1) / 2 - rW / 2, left + 4), right - rW - 4), rY = topY + 6;
    gPoints.appendChild(el("rect", { x: rX, y: rY, width: rW, height: 21, rx: 4, fill: "rgba(192,57,43,0.9)", "data-ui": "1", "pointer-events": "none" }));
    gPoints.appendChild(el("text", { x: rX + rW / 2, y: rY + 14.5, "font-size": 11.5, fill: "#fff", "text-anchor": "middle", "data-ui": "1", "pointer-events": "none" }, rTxt));
  }

  /* --- 点位标记 + 高程白底圆角胶囊 + 智能避让地名（关闭「断面点」可一键全隐，仅留海拔线与自由表格） --- */
  const lblHidden = {};
  S.table.forEach(r => { if (r.lbl === false) lblHidden[String(r.no)] = true; });
  const sortedPts = (c.show.points !== false ? res.points : []).slice().sort((a, b) => a.ch_km - b.ch_km);
  sortedPts.forEach(p => {
    const cx = xpx(p.ch_km);
    const cy = terrY(p.ch_km);
    if (lblHidden[String(p.no)]) return;
    const hintP = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "point" && String(svg.__dragCtx.dragHint.no) === String(p.no);
    if (hintP) {
      gPoints.appendChild(el("line", { x1: cx, x2: cx, y1: cy, y2: topY + terrainH, stroke: "#c0392b", "stroke-width": 1.3, "stroke-dasharray": "4 3", "data-ui": "1", "pointer-events": "none" }));
    }
    gPoints.appendChild(el("path", { d: `M ${F2(cx)} ${F2(cy - 4.5)} l ${hintP ? 7 : 5} ${hintP ? 10 : 8} h ${hintP ? -14 : -10} Z`,
      fill: "#b93228", stroke: "#ffffff", "stroke-width": hintP ? 2 : 1.1, "paint-order": "stroke",
      "data-drag": "point", "data-no": p.no, "pointer-events": "all", style: "cursor:ew-resize" }));
    if (c.show.elev) {
      const elevTxt = p.elev.toFixed(0);
      const pw = Math.max(28, estTextW(elevTxt, 11.8) + 8), ph = 15.5;
      let px0 = cx - pw / 2;
      if (px0 < left + 3) px0 = left + 3;
      if (px0 + pw > right - 3) px0 = right - 3 - pw;
      let py0 = Math.min(cy + 8, topY + terrainH - ph - 3);
      for (let step = 0; step < 3; step++) {
        const box = { x1: px0, x2: px0 + pw, y1: py0, y2: py0 + ph };
        if (!PLACER.clashes(box)) break;
        const nextY = py0 + ph + 2;
        if (nextY + ph <= topY + terrainH - 2) py0 = nextY; else break;
      }
      gPoints.appendChild(el("rect", { x: F2(px0), y: F2(py0), width: F2(pw), height: F2(ph), rx: 3, fill: "rgba(255,255,255,0.86)", stroke: "rgba(160,48,48,0.28)", "stroke-width": 0.7, "pointer-events": "none" }));
      gPoints.appendChild(el("text", { x: F2(px0 + pw / 2), y: F2(py0 + 11.6), "font-size": 11.8, "font-weight": 600, fill: "#9e2a24", "text-anchor": "middle", "pointer-events": "none" }, elevTxt));
      PLACER.addBox(px0, py0, px0 + pw, py0 + ph, "elev", 1.5);
    }
    if (!c.show.names) return;
    const name = p.name || "—";
    const fsName = 13.8, lh = 18;
    const lw = estTextW(name, fsName) + 10;
    const xHa = p.ch_km < 0.04 * totalKm ? "start" : (p.ch_km > 0.96 * totalKm ? "end" : "middle");
    let baseX = p.ch_km < 0.04 * totalKm ? cx + 4 : (p.ch_km > 0.96 * totalKm ? cx - 4 : cx);
    if (xHa === "middle") {
      if (baseX - lw / 2 < left + 6) baseX = left + 6 + lw / 2;
      else if (baseX + lw / 2 > right - 6) baseX = right - 6 - lw / 2;
    } else if (xHa === "start" && baseX + lw > right - 6) {
      baseX = right - 6 - lw;
    } else if (xHa === "end" && baseX - lw < left + 6) {
      baseX = left + 6 + lw;
    }
    const DXS = xHa === "start" ? [0, 0.58, 1.12] : xHa === "end" ? [0, -0.58, -1.12] : [0, 0.58, -0.58, 1.12, -1.12];
    const rectOf = (lx, yTop2, ha = xHa) => {
      const rx0 = ha === "middle" ? lx - lw / 2 : (ha === "start" ? lx : lx - lw);
      return { x1: rx0, x2: rx0 + lw, y1: yTop2, y2: yTop2 + lh + 2 };
    };
    const off = (c.labelOffsets || {})[p.no];
    const effHa = off ? "middle" : xHa;
    let pick;
    if (off) {
      const lx = Math.min(Math.max(cx + off.dx, left + lw / 2 + 4), right - lw / 2 - 4);
      const yTop2 = Math.min(Math.max(cy + off.dy, topY + 4), topY + terrainH + 24);
      pick = { lx, yTop: yTop2, up: yTop2 + lh / 2 < cy, dxf: 0, rect: rectOf(lx, yTop2, "middle") };
    } else {
      const cands = [];
      for (let k = 0; k < 3; k++) {
        cands.push({ up: true, k, dy: -(34 + k * (lh + 4)) });
        cands.push({ up: false, k, dy: 34 + k * (lh + 4) });
      }
      cands.sort((a, b) => (a.k * 2 + (a.up ? 0 : 3)) - (b.k * 2 + (b.up ? 0 : 3)));
      let pickA = null;
      for (const cd of cands) {
        for (const dxf of [0, 0.58, -0.58, 1.12, -1.12]) {
          if (!DXS.includes(dxf)) continue;
          const lx = baseX + dxf * lw;
          const yTopT = cy + cd.dy;
          const r = rectOf(lx, yTopT, xHa);
          if (r.x1 < left + 4 || r.x2 > right - 4) continue;
          if (cd.up && yTopT < topY + 4) continue;
          if (!cd.up && yTopT + lh > topY + terrainH - 8) continue;
          if (cd.up && !PLACER.clearOfTerrain(r, 2)) continue;
          if (!PLACER.clashes(r)) { pickA = { lx, yTop: yTopT, up: cd.up, dxf, rect: r }; break; }
          if (!pickA) pickA = { lx, yTop: yTopT, up: cd.up, dxf, rect: r };
        }
        if (pickA && !PLACER.clashes(pickA.rect)) break;
      }
      if (!pickA) {
        const yTopT = Math.max(cy - 34 - lh, topY + 4);
        pickA = { lx: baseX, yTop: yTopT, up: true, dxf: 0, rect: rectOf(baseX, yTopT, xHa) };
      }
      pick = pickA;
    }
    const labX = pick.lx, labTop = pick.yTop;
    PLACER.addBox(pick.rect.x1, pick.rect.y1, pick.rect.x2, pick.rect.y2, "name", 2);
    const attachX = effHa === "middle" ? labX - Math.sign(pick.dxf || 0) * lw * 0.42 : effHa === "start" ? labX + lw * 0.15 : labX - lw * 0.15;
    const ly1 = pick.up ? cy - 6 : cy + 25;
    const ly2 = pick.up ? labTop + lh + 2 : labTop - 1;
    gPoints.appendChild(el("line", { x1: F2(cx), x2: F2(attachX), y1: F2(ly1), y2: F2(ly2),
      stroke: "#888", "stroke-width": 0.8, "stroke-dasharray": "2.6,2.6" }));
    const hintN = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "name" && String(svg.__dragCtx.dragHint.no) === String(p.no);
    gPoints.appendChild(el("text", { x: F2(labX), y: F2(labTop + lh - 2), "font-size": fsName,
      fill: hintN ? "#c0392b" : th.ink, "font-weight": hintN ? "bold" : "normal",
      "text-anchor": effHa, "data-drag": "name", "data-no": p.no,
      "pointer-events": "all", style: "cursor:move", ...haloAttr }, name));
  });

  /* --- 水平距离轴 --- */
  if (c.show.axis) {
    const axisY = topY + terrainH;
    gAxes.appendChild(el("line", { x1: left, x2: right, y1: axisY, y2: axisY, stroke: th.frame, "stroke-width": 1.35 }));
    const AXIS_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 500];
    const fmtAxis = (t, st) => st < 0.5 ? String(Math.round(t * 1000))
      : (Math.abs(t - Math.round(t)) < 1e-9 ? String(Math.round(t)) : t.toFixed(1));
    let kmStep = +c.axisStep || (totalKm > 20 ? 5 : (totalKm > 6 ? 1 : (totalKm > 1 ? 0.5 : 0.1)));
    if (!(+c.axisStep > 0)) {
      const maxTicks = st => Math.floor(axesW / (fmtAxis(Math.floor(spanKm / st + 1e-9) * st, st).length * 8.4 + 8));
      while (kmStep < AXIS_STEPS[AXIS_STEPS.length - 1] && Math.floor(spanKm / kmStep + 1e-9) > maxTicks(kmStep)) {
        kmStep = AXIS_STEPS[AXIS_STEPS.indexOf(kmStep) + 1];
      }
    }
    const nTicks = Math.floor(spanKm / kmStep + 1e-9);
    for (let i = 0; i <= nTicks; i++) {
      const t = i * kmStep, x = xpx(t - ext);
      gAxes.appendChild(el("line", { x1: x, x2: x, y1: axisY, y2: axisY + 5, stroke: th.frame, "stroke-width": 1 }));
      gAxes.appendChild(el("text", { x, y: axisY + 19, "font-size": 14.2, fill: th.axisInk, "text-anchor": "middle", "data-scope": "axis" }, fmtAxis(t, kmStep)));
    }
    gAxes.appendChild(el("text", { x: left - 9, y: axisY + 18, "font-size": 12.8, fill: th.axisInk, "text-anchor": "end", "data-scope": "axis" }, kmStep < 0.5 ? "水平距离(m)" : "水平距离(km)"));
  }

  /* --- 土种色带 + 出版表格（闭口全框 / 期刊三线 / 经典简洁） + 发生层微纹饰 --- */
  const drawProfileCol = (host, seq, x0, x1, ry, rh) => {
    if (!seq || x1 <= x0 + 1) return;
    const colW = Math.max(9, Math.min(x1 - x0 - 8, 44));
    const colX = (x0 + x1) / 2 - colW / 2;
    const colH = rh - 14;
    let yy = ry + 7;
    const topY2 = yy;
    seq.forEach(([ln, lc, lw2]) => {
      const hh = lw2 * colH;
      host.appendChild(el("rect", { x: F2(colX), y: F2(yy), width: F2(colW), height: F2(hh), fill: lc, stroke: "#ffffff", "stroke-width": 0.65, "pointer-events": "none" }));
      const hpid = horizonPatternId(defs, ln, lc);
      host.appendChild(el("rect", { x: F2(colX), y: F2(yy), width: F2(colW), height: F2(hh), fill: `url(#${hpid})`, stroke: "none", "pointer-events": "none" }));
      if (hh > 11 && colW >= 18) {
        host.appendChild(el("text", { x: F2(colX + colW / 2), y: F2(yy + hh / 2 + 3.4), "font-size": 8.5,
          fill: contrast(lc), "text-anchor": "middle", "font-weight": "bold", "pointer-events": "none" }, ln));
      }
      yy += hh;
    });
    host.appendChild(el("rect", { x: F2(colX), y: F2(topY2), width: F2(colW), height: F2(colH), rx: 1, fill: "none", stroke: "#5c5349", "stroke-width": 0.75, "pointer-events": "none" }));
    host.appendChild(el("line", { x1: F2(colX - 3), x2: F2(colX + colW + 3), y1: F2(topY2), y2: F2(topY2), stroke: th.frame, "stroke-width": 1.5, "pointer-events": "none" }));
  };
  if (segs.length) {
    const xpx0 = xpx;
    const dispB = B;
    const stripTop = tableTop;
    const showCode = c.rows.find(r => r.key === "code")?.on;
    const codeBand = bandOf(c.rows.find(r => r.key === "code") || {});
    const fitFontCode = (text, cellPx) => Math.max(6, Math.min(15.3, (cellPx - 6) / (text.length * 0.62 * FSTbl)));
    if (tableStyle === "boxed" && hdrW > 0) {
      gTable.appendChild(el("rect", { x: tblLeftX, y: stripTop, width: left - tblLeftX, height: tableBot - stripTop, fill: th.tblHeadBg, stroke: "none" }));
    }
    segs.forEach((s, i) => {
      let x0 = xpx0(dispB[i]), x1 = xpx0(dispB[i + 1]);
      if (i === 0) x0 = left;
      if (i === segs.length - 1) x1 = right;
      if (x1 <= x0 + 0.5) return;
      const sel = c.cellSel === i;
      if (!codeBand) {
        gTable.appendChild(el("rect", { x: x0, y: stripTop, width: x1 - x0, height: stripH, fill: s.color, stroke: "#fff", "stroke-width": 1.2, "class": "cell-hit", "data-drag": "cell", "data-i": i, "pointer-events": "all", style: "cursor:pointer" }));
        if (showCode && s.code) {
          gTable.appendChild(el("text", { x: (x0 + x1) / 2, y: stripTop + stripH / 2 + 5.5,
            "font-size": fitFontCode(String(s.code), x1 - x0).toFixed(1), "font-weight": "bold",
            fill: contrast(s.color), "text-anchor": "middle", "pointer-events": "none" }, String(s.code)));
        }
        if (sel) gTable.appendChild(el("rect", { x: x0 + 1.2, y: stripTop + 1.2, width: Math.max(1, x1 - x0 - 2.4), height: Math.max(1, stripH - 2.4), fill: "none", stroke: "#c0392b", "stroke-width": 2.4, "data-ui": "1", "pointer-events": "none" }));
      }
      let ryAcc = stripTop + stripH;
      rowsOn.forEach((row) => {
        const rh = rowHOf(row);
        const ry = ryAcc;
        ryAcc += rh;
        if (bandOf(row)) return;
        if (row.key === "profile") {
          drawProfileCol(gTable, profileSequence(s.tl, s.yl, s.tz), x0, x1, ry, rh);
        } else {
          let lines, fs2;
          if (COLOR_LV_KEYS.includes(row.key)) {
            ({ lines, fs: fs2 } = tzFit(s[row.key] || "—", x1 - x0));
          } else {
            let txt;
            if (row.key === "lith") txt = tblVal(s.no, "lith") || s.lith || parentOf(s.tz, s.tl, s.ts, s.yl) || "—";
            else if (row.key === "geo") txt = tblVal(s.no, "geo") || s.geo || "—";
            else txt = s[row.key] || "—";
            fs2 = Math.max(6, Math.min(row.key === "lith" ? 13.5 : 15.3, (x1 - x0 - 8) / (Math.max(String(txt).length, 1) * FSTbl)));
            lines = [String(txt)];
          }
          const lh2 = fs2 * 1.18;
          const yFirst = ry + rh / 2 - (lines.length - 1) * lh2 / 2 + fs2 * 0.36;
          const e = el("text", { x: (x0 + x1) / 2, y: yFirst, "font-size": fs2.toFixed(1), fill: th.ink, "text-anchor": "middle", "pointer-events": "none" });
          lines.forEach((line, li2) => e.appendChild(el("tspan", { x: (x0 + x1) / 2, dy: li2 === 0 ? 0 : lh2 }, line)));
          gTable.appendChild(e);
        }
        if (sel) gTable.appendChild(el("rect", { x: x0 + 1.2, y: ry + 1.2, width: Math.max(1, x1 - x0 - 2.4), height: Math.max(1, rh - 2.4), fill: "none", stroke: "#c0392b", "stroke-width": 1.8, "data-ui": "1", "pointer-events": "none" }));
        gTable.appendChild(el("rect", { x: x0, y: ry, width: x1 - x0, height: rh, fill: "transparent", "class": "cell-hit", "data-drag": "cell", "data-i": i, "data-ui": "1", "pointer-events": "all", style: "cursor:pointer" }));
      });
    });
    if (codeBand) {
      const codeBounds = [];
      // Pass 1：先绘全部色带格与文本，避免窄格覆盖相邻分隔线热区
      codeBand.forEach((sg, k) => {
        let x0 = xpx(Math.max(0, Math.min(sg.a ?? 0, totalKm)));
        let x1 = xpx(Math.max(0, Math.min(sg.b ?? totalKm, totalKm)));
        if (k === 0) x0 = left;
        if (k === codeBand.length - 1) x1 = right;
        if (x1 <= x0 + 0.5) return;
        const selB = c.bandSel && c.bandSel.key === "code" && c.bandSel.k === k;
        gTable.appendChild(el("rect", { x: x0, y: stripTop, width: x1 - x0, height: stripH, fill: sg.color || "#ccc", stroke: "#fff", "stroke-width": 1.2, "class": "cell-hit", "data-drag": "bcell", "data-bk": "code", "data-k": k, "pointer-events": "all", style: "cursor:pointer" }));
        if (showCode && sg.text && sg.text !== "—") {
          gTable.appendChild(el("text", { x: (x0 + x1) / 2, y: stripTop + stripH / 2 + 5.5,
            "font-size": fitFontCode(String(sg.text), x1 - x0).toFixed(1), "font-weight": "bold",
            fill: contrast(sg.color || "#ccc"), "text-anchor": "middle", "pointer-events": "none" }, String(sg.text)));
        }
        if (selB) gTable.appendChild(el("rect", { x: x0 + 1.2, y: stripTop + 1.2, width: Math.max(1, x1 - x0 - 2.4), height: Math.max(1, stripH - 2.4), fill: "none", stroke: "#c0392b", "stroke-width": 2.4, "data-ui": "1", "pointer-events": "none" }));
        if (k >= 1) {
          const prevW = k > 0 ? Math.max(2, x0 - (k === 1 ? left : xpx(Math.max(0, Math.min(codeBand[k - 1].a ?? 0, totalKm))))) : 20;
          const nextW = Math.max(2, x1 - x0);
          codeBounds.push({ k, x0, hitW: Math.max(6, Math.min(16, Math.min(prevW, nextW) * 0.5)) });
        }
      });
      // Pass 2：统一置顶绘制色带分隔线及自适应热区（宽格 16px 易抓、窄格不吞掉格心点击）
      codeBounds.forEach(({ k, x0, hitW }) => {
        const hintBB = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "bbound" && svg.__dragCtx.dragHint.key === "code" && svg.__dragCtx.dragHint.i === k;
        gTable.appendChild(el("line", { x1: x0, x2: x0, y1: stripTop, y2: stripTop + stripH, stroke: hintBB ? "#c0392b" : th.bandDiv, "stroke-width": hintBB ? 2.6 : 1.1, "pointer-events": "none" }));
        gTable.appendChild(el("line", { x1: x0, x2: x0, y1: stripTop, y2: stripTop + stripH, stroke: "rgba(192,57,43,0)", "stroke-width": hitW.toFixed(1), "class": "band-hit", "data-ui": "1", "pointer-events": "all", "data-drag": "bbound", "data-bk": "code", "data-k": k, style: "cursor:ew-resize" }));
      });
    }
    const rowTop = stripTop + stripH;
    const rowBot = rowTop + rowsOn.reduce((a, r) => a + rowHOf(r), 0);
    const solidSpans = (() => {
      if (!bandSpans.length) return rowBot > rowTop + 0.5 ? [[rowTop, rowBot]] : [];
      const cuts = bandSpans.map(bs => [bs.yv.y, bs.yv.y + bs.yv.h]).sort((p, q) => p[0] - q[0]);
      const spans = []; let cur = rowTop;
      for (const [y0, y1] of cuts) { if (y0 > cur + 0.5) spans.push([cur, y0]); cur = Math.max(cur, y1); }
      if (rowBot > cur + 0.5) spans.push([cur, rowBot]);
      return spans;
    })();
    const boundHitSpans = (!codeBand ? [[stripTop, stripTop + stripH]] : []).concat(solidSpans);
    dispB.slice(1, -1).forEach((b, k) => {
      const j = k + 1, x = xpx0(b);
      const prevW = Math.max(2, x - (j === 1 ? left : xpx0(dispB[j - 1])));
      const nextW = Math.max(2, (j === dispB.length - 2 ? right : xpx0(dispB[j + 1])) - x);
      const hitW = Math.max(6, Math.min(16, Math.min(prevW, nextW) * 0.5));
      const hintB = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "bound" && svg.__dragCtx.dragHint.j === j;
      solidSpans.forEach(([y0, y1]) => gTable.appendChild(el("line", { x1: x, x2: x, y1: y0, y2: y1, stroke: hintB ? "#c0392b" : th.tblRule, "stroke-width": hintB ? 2.4 : (tableStyle === "journal" ? 0.65 : 0.9), "pointer-events": "none" })));
      // 仅在非跨格合并（!band）区域绘制 bound-hit，彻底杜绝隐形竖条遮挡色带与 band 行的选择/拖拽
      boundHitSpans.forEach(([y0, y1]) => gTable.appendChild(el("line", { x1: x, x2: x, y1: y0, y2: y1, stroke: "rgba(192,57,43,0)", "stroke-width": hitW.toFixed(1), "class": "bound-hit band-hit", "data-ui": "1", "pointer-events": "all", "data-drag": "bound", "data-j": j, style: "cursor:ew-resize" })));
    });
    bandSpans.forEach(({ row, yv }) => {
      const segsB = bandOf(row);
      const rh = yv.h, ry = yv.y;
      const rowBounds = [];
      // Pass 1：先绘该行所有分段内容、选中态框与透明单元格点击热区
      segsB.forEach((sg, k) => {
        let x0 = xpx(Math.max(0, Math.min(sg.a ?? 0, totalKm)));
        let x1 = xpx(Math.max(0, Math.min(sg.b ?? totalKm, totalKm)));
        if (k === 0) x0 = left;
        if (k === segsB.length - 1) x1 = right;
        if (x1 <= x0 + 0.5) return;
        const selB = c.bandSel && c.bandSel.key === row.key && c.bandSel.k === k;
        if (row.key === "profile") {
          drawProfileCol(gTable, profileSequence(sg.tl, sg.yl, sg.tz), x0, x1, ry, rh);
        } else {
          const v = sg.text == null || sg.text === "" ? "—" : String(sg.text);
          const fit = tzFit(v, x1 - x0);
          const fs2 = Math.min(fit.fs, 15.3);
          const lh2 = fs2 * 1.18;
          const yFirst = ry + rh / 2 - (fit.lines.length - 1) * lh2 / 2 + fs2 * 0.36;
          const e = el("text", { x: (x0 + x1) / 2, y: yFirst, "font-size": fs2.toFixed(1), fill: th.ink, "text-anchor": "middle", "pointer-events": "none" });
          fit.lines.forEach((line, li2) => e.appendChild(el("tspan", { x: (x0 + x1) / 2, dy: li2 === 0 ? 0 : lh2 }, line)));
          gTable.appendChild(e);
        }
        if (selB) gTable.appendChild(el("rect", { x: x0 + 1.5, y: ry + 1.5, width: Math.max(1, x1 - x0 - 3), height: Math.max(1, rh - 3), fill: "none", stroke: "#c0392b", "stroke-width": 2.2, "data-ui": "1", "pointer-events": "none" }));
        gTable.appendChild(el("rect", { x: x0, y: ry, width: x1 - x0, height: rh, fill: "transparent", "class": "cell-hit", "data-drag": "bcell", "data-bk": row.key, "data-k": k, "data-ui": "1", "pointer-events": "all", style: "cursor:pointer" }));
        if (k >= 1) {
          const prevW = Math.max(2, x0 - (k === 1 ? left : xpx(Math.max(0, Math.min(segsB[k - 1].a ?? 0, totalKm)))));
          const nextW = Math.max(2, x1 - x0);
          rowBounds.push({ k, x0, hitW: Math.max(6, Math.min(16, Math.min(prevW, nextW) * 0.5)) });
        }
      });
      // Pass 2：置顶绘制所有分段分隔线与自适应交互热区
      rowBounds.forEach(({ k, x0, hitW }) => {
        const hintBB = svg.__dragCtx && svg.__dragCtx.dragHint && svg.__dragCtx.dragHint.type === "bbound" && svg.__dragCtx.dragHint.key === row.key && svg.__dragCtx.dragHint.i === k;
        gTable.appendChild(el("line", { x1: x0, x2: x0, y1: ry, y2: ry + rh, stroke: hintBB ? "#c0392b" : th.bandDiv, "stroke-width": hintBB ? 2.6 : (tableStyle === "journal" ? 0.75 : 1.05), "pointer-events": "none" }));
        gTable.appendChild(el("line", { x1: x0, x2: x0, y1: ry, y2: ry + rh, stroke: "rgba(192,57,43,0)", "stroke-width": hitW.toFixed(1), "class": "band-hit", "data-ui": "1", "pointer-events": "all", "data-drag": "bbound", "data-bk": row.key, "data-k": k, style: "cursor:ew-resize" }));
      });
    });
    const ruleX0 = tblLeftX;
    gTable.appendChild(el("line", { x1: ruleX0, x2: right, y1: stripTop, y2: stripTop, stroke: th.frame, "stroke-width": tableStyle === "journal" ? 1.35 : 1.25 }));
    gTable.appendChild(el("line", { x1: ruleX0, x2: right, y1: stripTop + stripH, y2: stripTop + stripH, stroke: th.frame, "stroke-width": tableStyle === "journal" ? 0.9 : 1.05 }));
    let ryAcc2 = stripTop + stripH;
    const lblX = tableStyle === "boxed" ? (tblLeftX + left) / 2 : left - 10;
    const lblAnc = tableStyle === "boxed" ? "middle" : "end";
    rowsOn.forEach((row, rIdx) => {
      const rh = rowHOf(row);
      const ry = ryAcc2;
      ryAcc2 += rh;
      if (rIdx > 0) {
        gTable.appendChild(el("line", { x1: ruleX0, x2: right, y1: ry, y2: ry, stroke: th.tblRule, "stroke-width": tableStyle === "journal" ? 0.55 : 0.75 }));
      }
      gTable.appendChild(el("text", { x: lblX, y: ry + rh / 2 + 4.5, "font-size": 13.2, "font-weight": tableStyle === "boxed" ? 600 : 500, fill: th.axisInk, "text-anchor": lblAnc }, row.label));
    });
    gTable.appendChild(el("line", { x1: ruleX0, x2: right, y1: tableBot, y2: tableBot, stroke: th.frame, "stroke-width": tableStyle === "journal" ? 1.35 : 1.25 }));
    const codeRowDef = c.rows.find(r => r.key === "code");
    if (codeRowDef?.on) {
      gTable.appendChild(el("text", { x: lblX, y: stripTop + stripH / 2 + 4.5, "font-size": 13.2, "font-weight": tableStyle === "boxed" ? 600 : 500, fill: th.axisInk, "text-anchor": lblAnc }, codeRowDef.label || "土种编号"));
    }
    if (tableStyle === "boxed") {
      gTable.appendChild(el("line", { x1: tblLeftX, x2: tblLeftX, y1: tableTop, y2: tableBot, stroke: th.frame, "stroke-width": 1.25 }));
      gTable.appendChild(el("line", { x1: left, x2: left, y1: tableTop, y2: tableBot, stroke: th.frame, "stroke-width": 1.05 }));
      gTable.appendChild(el("line", { x1: right, x2: right, y1: tableTop, y2: tableBot, stroke: th.frame, "stroke-width": 1.25 }));
    } else if (tableStyle === "classic") {
      gTable.appendChild(el("line", { x1: left, x2: left, y1: tableTop, y2: tableBot, stroke: th.frame, "stroke-width": 1.25 }));
      gTable.appendChild(el("line", { x1: right, x2: right, y1: tableTop, y2: tableBot, stroke: th.frame, "stroke-width": 1.25 }));
    }
  }

  /* --- 地形区四边框线 + 主标题 / 端点方位 / 真实土壤带 / 图形比例尺 / 拖拽气泡 --- */
  gAxes.appendChild(el("line", { x1: left, x2: right, y1: topY, y2: topY, stroke: th.frame, "stroke-width": 1.3 }));
  gAxes.appendChild(el("line", { x1: left, x2: left, y1: topY, y2: topY + terrainH, stroke: th.frame, "stroke-width": 1.3 }));
  gAxes.appendChild(el("line", { x1: right, x2: right, y1: topY, y2: topY + terrainH, stroke: th.frame, "stroke-width": 1.3 }));
  if (titleStr) {
    gAxes.appendChild(el("text", { x: (left + right) / 2, y: 34, "font-size": 20, "font-weight": 700, fill: th.ink, "text-anchor": "middle", "letter-spacing": 1.2 }, titleStr));
  }
  if (c.show.endTags) {
    const dirs8 = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
    const az = ((+res.azimuth || 0) % 360 + 360) % 360;
    const endW = dirs8[Math.round(az / 45) % 8], startW = dirs8[Math.round(((az + 180) % 360) / 45) % 8];
    const lTag = `${(LAY.endLeft || "").trim() || "A"}（${startW}）`, rTag = `${(LAY.endRight || "").trim() || "A'"}（${endW}）`;
    gAxes.appendChild(el("text", { x: left, y: topY - 8, "font-size": 13.5, "font-weight": 700, fill: th.ink, "text-anchor": "start" }, lTag));
    gAxes.appendChild(el("text", { x: right, y: topY - 8, "font-size": 13.5, "font-weight": 700, fill: th.ink, "text-anchor": "end" }, rTag));
  }
  if (hasSoilStrip) {
    const gStrip = el("g", Object.assign({ class: "soil-strip-ref" }, c.show.soilStripExport ? {} : { "data-ui": "1" }));
    const sy = tableTop - 13, sh = 9.5;
    gStrip.appendChild(el("text", { x: left - 9, y: sy + 8.2, "font-size": 11, fill: "#666", "text-anchor": "end" }, "真实土壤带"));
    res.soil_strip.forEach(sg => {
      const sx0 = Math.max(left, xpx(sg.a_km)), sx1 = Math.min(right, xpx(sg.b_km));
      if (sx1 <= sx0 + 0.3) return;
      const rEl = el("rect", { x: sx0, y: sy, width: sx1 - sx0, height: sh, fill: sg.color || "#e2e8f0", stroke: "none" });
      const lvK = c.colorLevel || "tz";
      const nmS = sg[lvK] || sg.tz || sg.tl || "无数据";
      rEl.appendChild(el("title", {}, `${nmS}${sg.code ? " [" + sg.code + "]" : ""}（${(+sg.a_km).toFixed(2)}–${(+sg.b_km).toFixed(2)} km）`));
      gStrip.appendChild(rEl);
    });
    gStrip.appendChild(el("rect", { x: left, y: sy, width: axesW, height: sh, fill: "none", stroke: "#888", "stroke-width": 0.6 }));
    gAxes.appendChild(gStrip);
  }
  if (hasScaleRow && gScale) {
    renderScaleBar(gScale, tblLeftX, right, tableBot + 15, spanKm, axesW, ve, showScaleBar, showScaleText, th);
  }
  if (svg.__dragCtx && svg.__dragCtx.bubble && svg.__dragCtx.bubble.text) {
    const txt = svg.__dragCtx.bubble.text;
    const bw = estTextW(txt, 13) + 22;
    const bx = (figW - bw) / 2, by = 8;
    gAxes.appendChild(el("rect", { x: bx, y: by, width: bw, height: 24, rx: 4, fill: "rgba(30,30,30,0.88)", "data-ui": "1", "pointer-events": "none" }));
    gAxes.appendChild(el("text", { x: figW / 2, y: by + 16.5, "font-size": 13, fill: "#fff", "text-anchor": "middle", "data-ui": "1", "pointer-events": "none" }, txt));
  }
  svg.__dragCtx = { chs, B, autoB: Bauto, deltaJ, epsB, left, spanKm, axesW, ext, res, c, ppk: axesW / spanKm,
    pxPerM: terrainH / Math.max(yTop - dispBase, 1e-6) * ve, xpx, ypx, terrY, elevAtKm, topY, terrainH,
    dragHint: svg.__dragCtx ? svg.__dragCtx.dragHint : null,
    bubble: svg.__dragCtx ? svg.__dragCtx.bubble : null, deco: DEC };
  if (c.cellSel != null && c.cellSel >= 0 && c.cellSel < nPts) syncCellBarVals(c.cellSel, B, totalKm);
  /* --- 按避让优先级依次填充各装饰层（DOM 叠放顺序已由预建语义 <g> 锁定）：水体/山峰/断层登记后，最后排布植被 --- */
  if (DEC.peaks && gPeaks) renderPeaks(svg, DEC, DEC_G, gPeaks);
  if (DEC.rivers && gWater) renderRivers(svg, DEC, DEC_G, gWater);
  if (DEC.reservoirs && gWater) renderReservoirs(svg, DEC, DEC_G, gWater);
  if (DEC.faults && gFaults) renderFaults(svg, DEC, DEC_G, gFaults);
  if (DEC.veg && gVeg) renderVeg(svg, DEC, DEC_G, gVeg);
  if (DEC.legend && gLegend) renderLegend(svg, DEC, DEC_G, legY, gLegend);

  // 部位判定（字号/字体族范围共用）：显式 data-scope 优先，其次表格、左右轴刻度，其余为图面标注
  const scopeOf = (t) => {
    const ds = t.getAttribute && t.getAttribute("data-scope");
    if (ds) return ds;
    const x = +(t.getAttribute("x") || 0), y = +(t.getAttribute("y") || 0);
    let tx = 0;
    const tr = t.getAttribute("transform");
    if (tr) { const m = tr.match(/translate\(\s*([-\d.]+)/); if (m) tx = +m[1]; }
    const px = x || tx;
    if (y >= tableTop - 2) return "tbl";
    if (px < left - 4 || px > right + 4) return "axis";
    return "lab";
  };
  if (FS !== 1) {
    const fsScope = LAY.fontScaleScope || "all";
    svg.querySelectorAll("[font-size]").forEach(t => {
      if (t.closest && t.closest("defs")) return;
      if (fsScope !== "all" && scopeOf(t) !== fsScope) return;
      const v = parseFloat(t.getAttribute("font-size"));
      if (isFinite(v)) {
        t.setAttribute("font-size", (v * FS).toFixed(2));
        if (t.tagName === "text") {
          t.querySelectorAll("tspan[dy]").forEach(ts => {
            const dy = parseFloat(ts.getAttribute("dy"));
            if (isFinite(dy) && dy !== 0) ts.setAttribute("dy", (dy * FS).toFixed(2));
          });
        }
      }
    });
  }
  const FF = LAY.fontFamily || "";
  if (FF) {
    const scope = LAY.fontScope || "all";
    svg.querySelectorAll("text").forEach(t => {
      if (t.closest && t.closest("defs")) return;
      if (scope === "all" || scopeOf(t) === scope) t.setAttribute("font-family", FF);
    });
  }
  bindDragEngine(svg);
  if (FIG_SCULPT.on && FIG_SCULPT.hoverKm != null) updateSculptGuide(svg, FIG_SCULPT.hoverKm);
  figZoomApply();
}

/* ---------------- 海拔曲线非破坏性柔和微调（钟形核局部推拉） ---------------- */
function applyElevEdits(rawStations, edits, yBase) {
  if (!Array.isArray(rawStations) || !rawStations.length || !Array.isArray(edits) || !edits.length) return rawStations;
  const floorE = (isFinite(+yBase) ? +yBase : 0) + 1;
  return rawStations.map(([km, e0]) => {
    let delta = 0;
    for (let i = 0; i < edits.length; i++) {
      const ed = edits[i];
      if (!ed || !(ed.r > 0) || !ed.dm) continue;
      const d = Math.abs(km - ed.km);
      if (d < ed.r) delta += ed.dm * 0.5 * (1 + Math.cos(Math.PI * d / ed.r));
    }
    return [km, Math.max(floorE, e0 + delta)];
  });
}
const FIG_SCULPT = { on: false, radPct: 8, radKm: null, hoverKm: null };
function sculptRadKm(res) {
  if (FIG_SCULPT.radKm != null && isFinite(FIG_SCULPT.radKm) && FIG_SCULPT.radKm > 0) {
    return Math.max(0.01, FIG_SCULPT.radKm);
  }
  const tot = (res && res.total_km) || 10;
  return Math.max(tot * ((FIG_SCULPT.radPct || 8) / 100), 0.01);
}
function syncSculptBar(skipKmInp = false) {
  const tot = (S.result && S.result.total_km) || 10;
  const rKm = sculptRadKm(S.result);
  const rawPct = tot > 0 ? (rKm / tot) * 100 : 8;
  const sliderPct = Math.max(0.5, Math.min(100, Math.round(rawPct * 2) / 2));
  if ($("sculptRadPct")) $("sculptRadPct").value = String(sliderPct);
  if ($("sculptRadKm") && !skipKmInp) $("sculptRadKm").value = String(+(rKm.toFixed(rKm < 1 ? 2 : 2)));
  if ($("sculptRadTxt")) $("sculptRadTxt").textContent = rawPct >= 100 ? "全程" : `${rawPct < 10 ? rawPct.toFixed(1).replace(/\.0$/, "") : Math.round(rawPct)}%`;
  if ($("sculptReset")) $("sculptReset").disabled = !(Array.isArray(S.cfg.elevEdits) && S.cfg.elevEdits.length);
}
function updateSculptGuide(svg, km) {
  let g = svg.querySelector("#sculptGuide");
  if (!FIG_SCULPT.on || km == null || !svg.__dragCtx || !S.result) {
    if (g) g.remove();
    return;
  }
  const ctx = svg.__dragCtx, rKm = sculptRadKm(S.result);
  const a = Math.max(0, km - rKm), b = Math.min(S.result.total_km, km + rKm);
  if (!g) {
    g = el("g", { id: "sculptGuide", "data-ui": "1", "pointer-events": "none" });
    svg.appendChild(g);
  }
  g.innerHTML = "";
  const pts = [];
  const stepN = 28;
  for (let i = 0; i <= stepN; i++) {
    const k = a + (b - a) * i / stepN;
    pts.push(`${ctx.xpx(k).toFixed(1)} ${ctx.terrY(k).toFixed(1)}`);
  }
  if (pts.length >= 2) {
    g.appendChild(el("path", { d: `M ${pts.join(" L ")}`, fill: "none", stroke: "rgba(217,119,6,0.45)", "stroke-width": 10, "stroke-linecap": "round", "stroke-linejoin": "round" }));
    g.appendChild(el("path", { d: `M ${pts.join(" L ")}`, fill: "none", stroke: "#d97706", "stroke-width": 2.2, "stroke-dasharray": "4 3" }));
  }
  const cx = ctx.xpx(km), cy = ctx.terrY(km);
  g.appendChild(el("line", { x1: cx, x2: cx, y1: ctx.topY, y2: ctx.topY + ctx.terrainH, stroke: "rgba(217,119,6,0.35)", "stroke-width": 1, "stroke-dasharray": "3 3" }));
  g.appendChild(el("circle", { cx, cy, r: 5.5, fill: "#fff", stroke: "#d97706", "stroke-width": 2.2 }));
}
function setFigSculptMode(on) {
  FIG_SCULPT.on = !!on;
  if (FIG_SCULPT.on) {
    if (FIG_ADD.on) setFigAddMode(false);
    if (DECO.pick) { DECO.pick = false; if ($("figModal").classList.contains("open")) buildSidebar(); }
    S.cfg.cellSel = null; S.cfg.bandSel = null;
    const bar = $("cellBar");
    if (bar) {
      bar.style.display = "flex";
      delete bar.dataset.i; delete bar.dataset.band; delete bar.dataset.bandK; delete bar.dataset.ptNo;
      $("cellBarTitle").textContent = "微调地形（按住曲线上下拖动）";
      if ($("cellBarCell")) $("cellBarCell").style.display = "none";
      if ($("cellBarBand")) $("cellBarBand").style.display = "none";
      if ($("cellBarPt")) $("cellBarPt").style.display = "none";
      if ($("cellBarSculpt")) $("cellBarSculpt").style.display = "inline-flex";
      syncSculptBar();
    }
  } else {
    FIG_SCULPT.hoverKm = null;
    const svg = $("figure");
    if (svg) updateSculptGuide(svg, null);
    if ($("cellBarSculpt") && $("cellBarSculpt").style.display !== "none") hideCellBar();
  }
  const b = $("btnFigSculpt");
  if (b) { b.classList.toggle("primary", FIG_SCULPT.on); b.classList.toggle("soft", !FIG_SCULPT.on); }
  const svg = $("figure");
  if (svg) svg.style.cursor = FIG_SCULPT.on ? "ns-resize" : (FIG_ADD.on || DECO.pick ? "crosshair" : "");
}
function startTerrainSculpt(svg, e) {
  const ctx0 = svg.__dragCtx;
  if (!ctx0 || !S.result) return;
  const svgXy = ev => {
    const rect = svg.getBoundingClientRect();
    const vb = (svg.getAttribute("viewBox") || "0 0 1 1").split(" ").map(Number);
    const sc = Math.min(rect.width / (vb[2] || 1), rect.height / (vb[3] || 1)) || 1;
    const ox = (rect.width - vb[2] * sc) / 2, oy = (rect.height - vb[3] * sc) / 2;
    return { x: (ev.clientX - rect.left - ox) / sc, y: (ev.clientY - rect.top - oy) / sc };
  };
  const p0 = svgXy(e);
  const k0 = Math.max(0, Math.min(S.result.total_km, (p0.x - ctx0.left) * ctx0.spanKm / ctx0.axesW - ctx0.ext));
  const y0 = p0.y;
  const pxPerM = ctx0.pxPerM || 1;
  const rKm = sculptRadKm(S.result);
  const snap = snapshotState();
  if (!Array.isArray(S.cfg.elevEdits)) S.cfg.elevEdits = [];
  const ed = { km: +k0.toFixed(4), dm: 0, r: +rKm.toFixed(4) };
  S.cfg.elevEdits.push(ed);
  FIG_SCULPT.hoverKm = k0;
  try { svg.setPointerCapture(e.pointerId); } catch (_) {}
  let rafId = 0;
  const sched = () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (S.result) renderFigure(S.result);
    });
  };
  const move = ev => {
    const py = svgXy(ev).y;
    const dm = +((y0 - py) / pxPerM).toFixed(1);
    if (Math.abs(dm - ed.dm) < 0.2) return;
    ed.dm = dm;
    if (svg.__dragCtx) {
      svg.__dragCtx.bubble = { text: `微调地形 · 里程 ${k0.toFixed(2)} km · ${dm >= 0 ? "+" : ""}${dm.toFixed(0)} m（影响 ±${rKm.toFixed(2)} km）` };
    }
    sched();
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (svg.__dragCtx) svg.__dragCtx.bubble = null;
    if (Math.abs(ed.dm) < 0.5) {
      S.cfg.elevEdits.pop();
    } else {
      pushUndo(snap);
      syncSculptBar();
      log(`已微调地形：${k0.toFixed(2)} km 处 ${ed.dm >= 0 ? "+" : ""}${ed.dm.toFixed(0)} m（影响宽度 ±${rKm.toFixed(2)} km）`);
    }
    if (S.result) renderFigure(S.result);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/* ---------------- 统一拖拽引擎（分段线/点位/地名/指针） ---------------- */
const FIG_ADD = { on: false };   // 「图上加点」模式
function setFigAddMode(on) {
  FIG_ADD.on = !!on;
  if (FIG_ADD.on && FIG_SCULPT.on) setFigSculptMode(false);
  if (FIG_ADD.on && DECO.pick) { DECO.pick = false; if ($("figModal").classList.contains("open")) buildSidebar(); }
  const b = $("btnFigAddPt");
  if (b) { b.classList.toggle("primary", FIG_ADD.on); b.classList.toggle("soft", !FIG_ADD.on); }
  const svg = $("figure");
  if (svg) svg.style.cursor = FIG_ADD.on ? "crosshair" : (FIG_SCULPT.on ? "ns-resize" : (DECO.pick ? "crosshair" : ""));
}
async function addPointAtFigureKm(km) {
  if (!S.result) return;
  const k = +Math.max(0, Math.min(S.result.total_km, km)).toFixed(3);
  const snap = snapshotState();
  setFigAddMode(false);
  if (S.useCustom) {
    const pr = currentProfile();
    if (!pr || pr.drawLine.length < 2) return log("自绘模式：请先绘制断面线", "err");
    const lineKm = S.result.flip ? lineLenKm(pr.drawLine) - k : k;
    const pt = pointAtKm(pr.drawLine, lineKm);
    const newNo = pr.drawPts.length + 1;
    pr.drawPts.push([pt[0], pt[1], "地点" + newNo]);
    S.map.pts = pr.drawPts.slice();
    updateDrawSources();
    updateProfileStat();
    try { await commitCustomPoints(); } catch (e) { log("点提交失败: " + e, "err"); }
    S.__flashRow = newNo;
    pushUndo(snap);
    await compute(true);
    log(`已在图上 ${k.toFixed(2)} km 处插入「地点${newNo}」`);
    return;
  }
  const no = (S.table.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) || 0) + 1;
  S.table.push({ no, name: "地点" + no, ch: k, elev: 0, code: "", tz: "", ts: "", yl: "", tl: "", geo: "", profile: "", admin: "", lith: "", manual: true });
  S.__flashRow = no;
  pushUndo(snap);
  renderPointsTable();
  await autoFillRowFromChainage(S.table.length - 1, k);
  log(`已在图上 ${k.toFixed(2)} km 处插入「地点${no}」`);
}
function nearFigurePoint(ctx, xy, rad = 14) {
  if (!ctx || !ctx.res || !ctx.xpx || !ctx.terrY) return null;
  const hidden = new Set((S.table || []).filter(r => r.lbl === false).map(r => String(r.no)));
  let best = null, bestD = rad;
  for (const p of (ctx.res.points || [])) {
    if (hidden.has(String(p.no))) continue;
    const d = Math.hypot(xy.x - ctx.xpx(p.ch_km), xy.y - ctx.terrY(p.ch_km));
    if (d <= bestD) { bestD = d; best = p; }
  }
  return best;
}
let __lastClick = null;
function bindDragEngine(svg) {
  if (svg.__dragEngine) return;
  svg.__dragEngine = true;
  svg.addEventListener("pointermove", e => {
    const ctx0 = svg.__dragCtx;
    if (ctx0) {
      const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
      const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1;
      const ox = (rect.width - vb[2] * sc) / 2, oy = (rect.height - vb[3] * sc) / 2;
      const xy = { x: (e.clientX - rect.left - ox) / sc, y: (e.clientY - rect.top - oy) / sc };
      if (xy.x >= ctx0.left && xy.x <= ctx0.left + ctx0.axesW && xy.y >= ctx0.topY && xy.y <= ctx0.topY + ctx0.terrainH) {
        const km = Math.max(0, Math.min(ctx0.res.total_km, (xy.x - ctx0.left) * ctx0.spanKm / ctx0.axesW - ctx0.ext));
        const ev = ctx0.elevAtKm ? ctx0.elevAtKm(km) : 0;
        statusRight(`光标：里程 ${km.toFixed(2)} km · DEM 高程 ${Math.round(ev)} m`, true);
        if (FIG_SCULPT.on && !e.buttons) { FIG_SCULPT.hoverKm = km; updateSculptGuide(svg, km); }
      } else {
        if (FIG_SCULPT.on && !e.buttons) { FIG_SCULPT.hoverKm = null; updateSculptGuide(svg, null); }
        if (S.__statusRightBase) statusRight(S.__statusRightBase, true);
      }
      if (!e.buttons && !DECO.pick && !FIG_ADD.on && !FIG_SCULPT.on && !FIGZ.space) {
        if (e.target.closest("[data-drag]")) svg.style.cursor = "";
        else svg.style.cursor = nearFigurePoint(ctx0, xy, 14) ? "ew-resize" : "";
      }
    }
  });
  svg.addEventListener("pointerleave", () => {
    if (FIG_SCULPT.on) { FIG_SCULPT.hoverKm = null; updateSculptGuide(svg, null); }
    if (S.__statusRightBase) statusRight(S.__statusRightBase, true);
  });
  svg.addEventListener("wheel", e => {
    if (!FIG_SCULPT.on || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const tot = (S.result && S.result.total_km) || 10;
    const cur = sculptRadKm(S.result);
    const next = Math.max(0.02, Math.min(Math.max(tot * 2, 1), cur * (e.deltaY < 0 ? 1.18 : 1 / 1.18)));
    FIG_SCULPT.radKm = +next.toFixed(next < 1 ? 2 : 2);
    syncSculptBar();
    if (FIG_SCULPT.hoverKm != null) updateSculptGuide(svg, FIG_SCULPT.hoverKm);
  }, { passive: false });
  svg.addEventListener("pointerdown", e => {
    if (e.button === 1 || (e.button === 0 && FIGZ.space && FIGZ.z > 0)) { e.preventDefault(); startFigPan(e); return; }   // 放大后平移：中键拖动，或按住空格拖动
    const ctx0 = svg.__dragCtx;
    const t = e.target.closest("[data-drag]");
    if (e.button === 0 && ctx0 && FIG_SCULPT.on) {
      const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
      const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1;
      const ox = (rect.width - vb[2] * sc) / 2, oy = (rect.height - vb[3] * sc) / 2;
      const x = (e.clientX - rect.left - ox) / sc, y = (e.clientY - rect.top - oy) / sc;
      if (x >= ctx0.left && x <= ctx0.left + ctx0.axesW && y >= ctx0.topY - 16 && y <= ctx0.topY + ctx0.terrainH + 16) {
        e.preventDefault();
        startTerrainSculpt(svg, e);
        return;
      }
    }
    if (e.button === 0 && ctx0 && (FIG_ADD.on || (e.altKey && !t && !DECO.pick))) {
      const rect = svg.getBoundingClientRect(), vb = svg.getAttribute("viewBox").split(" ").map(Number);
      const sc = Math.min(rect.width / vb[2], rect.height / vb[3]) || 1;
      const ox = (rect.width - vb[2] * sc) / 2, oy = (rect.height - vb[3] * sc) / 2;
      const x = (e.clientX - rect.left - ox) / sc, y = (e.clientY - rect.top - oy) / sc;
      if (x >= ctx0.left && x <= ctx0.left + ctx0.axesW && y >= ctx0.topY - 12 && y <= ctx0.topY + ctx0.terrainH + 12) {
        e.preventDefault();
        addPointAtFigureKm((x - ctx0.left) * ctx0.spanKm / ctx0.axesW - ctx0.ext);
        return;
      }
    }
    if (DECO.pick && e.button === 0) {
      if ((DECO.pick === true || DECO.pick === "river") && (!t || /^river/.test(t.dataset.drag))) { startRiverPick(svg, e); return; }
      if (DECO.pick === "reservoir" && (!t || /^reservoir/.test(t.dataset.drag))) { startReservoirPick(svg, e); return; }
      if (DECO.pick === "peak") { pickPeakAt(svg, e); return; }
      if (DECO.pick === "fault") { pickFaultAt(svg, e); return; }
      if (DECO.pick === "veg" && (!t || /^veg/.test(t.dataset.drag))) { startVegPick(svg, e); return; }
    }
    const svgXy = ev => {
      const rect = svg.getBoundingClientRect();
      const vb = (svg.getAttribute("viewBox") || "0 0 1 1").split(" ").map(Number);
      const sc = Math.min(rect.width / (vb[2] || 1), rect.height / (vb[3] || 1)) || 1;
      const ox = (rect.width - vb[2] * sc) / 2, oy = (rect.height - vb[3] * sc) / 2;
      return { x: (ev.clientX - rect.left - ox) / sc, y: (ev.clientY - rect.top - oy) / sc };
    };
    const kmAt = ev => { const ctx = svg.__dragCtx || ctx0; const p = svgXy(ev); return (p.x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext; };
    const xyAt = ev => svgXy(ev);
    let synPt = null;
    if (!t && e.button === 0 && ctx0) synPt = nearFigurePoint(ctx0, xyAt(e), 14);
    if (!t && !synPt) {   // 点击图面空白：清除格子/段选中态与编辑条（点击外部取消，Excel 惯例）
      if (e.button !== 0) return;
      if (S.cfg.cellSel != null || S.cfg.bandSel) {
        S.cfg.cellSel = null; S.cfg.bandSel = null;
        hideCellBar();
        if (S.result && document.getElementById("figModal").classList.contains("open")) renderFigure(S.result);
      }
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    const type = synPt ? "point" : t.dataset.drag;
    if (!ctx0) return;
    try { svg.setPointerCapture(e.pointerId); } catch (_) {}
    const st = synPt
      ? { type: "point", key: synPt.no, bk: null, bkI: -1, snap: snapshotState(), moved: false }
      : { type, key: t.dataset.j ?? t.dataset.no ?? t.dataset.i, bk: t.dataset.bk || null, bkI: t.dataset.k != null ? +t.dataset.k : -1, snap: snapshotState(), moved: false };
    st.km0 = kmAt(e); st.xy0 = xyAt(e); st.cx0 = e.clientX; st.cy0 = e.clientY;
    // 记录边界 / 地名按下时的精确初始值，彻底消除抓偏 16px 热区导致的瞬间跳位
    if (st.type === "bound") {
      const j0 = +st.key;
      if (ctx0.B && j0 >= 1 && j0 < ctx0.B.length - 1) st.b0 = ctx0.B[j0];
    } else if (st.type === "bbound" && st.bk) {
      const segs0 = (ctx0.c.rowBands || {})[st.bk];
      if (Array.isArray(segs0) && st.bkI >= 1 && st.bkI < segs0.length) {
        st.b0 = segs0[st.bkI].a;
        // 联动对齐开关：抓取同里程位置（容差内）的其他行分隔线一并同步移动
        if (S.cfg.bandLinkSync && ctx0.c.rowBands) {
          const tol = Math.max((ctx0.res ? ctx0.res.total_km : 10) * 0.008, 0.04);
          st.linkedBounds = [];
          Object.keys(ctx0.c.rowBands).forEach(rk => {
            if (rk === st.bk) return;
            const arr = ctx0.c.rowBands[rk];
            if (!Array.isArray(arr) || arr.length < 2) return;
            let bestI = -1, bestD = tol;
            for (let k2 = 1; k2 < arr.length; k2++) {
              const d = Math.abs((arr[k2].a ?? 0) - st.b0);
              if (d <= bestD) { bestD = d; bestI = k2; }
            }
            if (bestI >= 1) st.linkedBounds.push({ key: rk, idx: bestI });
          });
        }
      }
    } else if (st.type === "name") {
      const p0 = ctx0.res.points.find(q => String(q.no) === String(st.key));
      if (p0) {
        const curOff = (ctx0.c.labelOffsets || {})[p0.no];
        if (curOff) st.lo0 = { dx: curOff.dx, dy: curOff.dy };
        else {
          const xpxP = ctx0.left + (p0.ch_km + ctx0.ext) / ctx0.spanKm * ctx0.axesW;
          const ypxP = ctx0.terrY ? ctx0.terrY(p0.ch_km) : st.xy0.y;
          st.lo0 = { dx: +(+(t.getAttribute("x") || xpxP) - xpxP).toFixed(1), dy: +(+(t.getAttribute("y") || ypxP) - 16 - ypxP).toFixed(1) };
        }
      }
    }
    let rafId = 0;
    const scheduleRender = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (svg.__dragCtx) renderFigure(svg.__dragCtx.res);
      });
    };
    const move = ev => {
      // 3px 拖拽死区：过滤点击/双击时的手部微颤，保证选中与双击合并/拆分极其灵敏准确
      if (!st.moved && Math.hypot(ev.clientX - st.cx0, ev.clientY - st.cy0) < 3) return;
      if (applyDrag(svg, st, kmAt(ev), xyAt(ev), true)) {
        st.moved = true;
        scheduleRender();
      }
    };
    const up = (ev) => {
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerup", up);
      svg.removeEventListener("pointercancel", up);
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (svg.__dragCtx) { svg.__dragCtx.bubble = null; }
      if (!st.moved) {
        const now = Date.now();
        const isDbl = __lastClick && __lastClick.type === st.type && String(__lastClick.key) === String(st.key)
          && String(__lastClick.bk || "") === String(st.bk || "") && String(__lastClick.bkI) === String(st.bkI)
          && now - __lastClick.t < 450;
        __lastClick = { type: st.type, key: st.key, bk: st.bk, bkI: st.bkI, t: now };
        if (isDbl) {
          const changed = onDragDblClick(svg, st, ev ? xyAt(ev) : null);
          __lastClick = null;
          if (changed) {
            pushUndo(st.snap);
            if ((st.type === "bbound" || st.type === "bcell" || st.type === "faultDip") && $("figModal").classList.contains("open")) buildSidebar();
          }
          if (svg.__dragCtx) renderFigure(svg.__dragCtx.res);
        } else if (st.type === "cell") {
          selectCell(+st.key);
        } else if (st.type === "bcell" && st.bk) {
          selectBandCell(st.bk, st.bkI);
        } else if (st.type === "point" || st.type === "name") {
          selectFigurePoint(st.key);
        } else if (svg.__dragCtx) {
          renderFigure(svg.__dragCtx.res);
        }
        return;
      }
      afterDragEnd(svg, st, ev);
      pushUndo(st.snap);
      if (svg.__dragCtx) svg.__dragCtx.dragHint = null;   // 拖动结束清高亮，避免红线残留
      renderFigure(svg.__dragCtx.res);
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);
  });
}
function applyDrag(svg, st, km, xy, deferRender = false) {
  const ctx = svg.__dragCtx;
  if (!ctx) return false;
  const c = ctx.c;
  if (st.type === "bound") {
    const j = +st.key;
    if (j <= 0 || j >= ctx.B.length - 1) return false;
    if (!Array.isArray(c.boundsOverride)) c.boundsOverride = ctx.B.slice();
    const lo = Math.max(ctx.chs[j - 1] + ctx.deltaJ(j), ctx.B[j - 1] + ctx.epsB);
    const hi = Math.min(ctx.chs[j] - ctx.deltaJ(j), ctx.B[j + 1] - ctx.epsB);
    const targetKm = (st.b0 != null ? st.b0 : st.km0) + (km - st.km0);
    const v = Math.min(Math.max(targetKm, lo), hi);
    if (Math.abs(v - c.boundsOverride[j]) < 1e-6) return false;
    c.boundsOverride[j] = v;
    ctx.dragHint = { type: "bound", j };
    ctx.bubble = { text: `边界 ${v.toFixed(2)} km ｜ 左格 ${(v - ctx.B[j - 1]).toFixed(2)}km·${((v - ctx.B[j - 1]) * ctx.ppk).toFixed(0)}px ｜ 右格 ${(ctx.B[j + 1] - v).toFixed(2)}km·${((ctx.B[j + 1] - v) * ctx.ppk).toFixed(0)}px` };
  } else if (st.type === "point") {
    const i = ctx.res.points.findIndex(q => String(q.no) === String(st.key));
    if (i < 0) return false;
    const p = ctx.res.points[i];
    const chs2 = ctx.chs;
    const gap = Math.max(ctx.spanKm * 0.002, 0.01);
    const lo = i > 0 ? chs2[i - 1] + gap : 0, hi = i < chs2.length - 1 ? chs2[i + 1] - gap : ctx.res.total_km;
    const v = Math.min(Math.max(km, lo), hi);
    if (Math.abs(v - p.ch_km) < 1e-6) return false;
    p.ch_km = v;
    const liveElev = ctx.elevAtKm ? ctx.elevAtKm(v) : p.elev;
    p.elev = +liveElev.toFixed(1);
    const row = S.table.find(r => String(r.no) === String(p.no));
    if (row) { row.ch = +v.toFixed(3); row.elev = +liveElev.toFixed(1); row.manual = true; row.chManual = true; }
    ctx.dragHint = { type: "point", no: p.no, km: v, elev: liveElev };
    ctx.bubble = { text: `${p.name || "点" + p.no} ｜ 里程 ${v.toFixed(2)} km · 高程 ${Math.round(liveElev)} m（按住 Shift 仅移位）` };
  } else if (st.type === "name") {
    const p = ctx.res.points.find(q => String(q.no) === String(st.key));
    if (!p) return false;
    if (!c.labelOffsets) c.labelOffsets = {};
    const baseOff = st.lo0 || c.labelOffsets[p.no] || { dx: 0, dy: 0 };
    const off = { dx: +(baseOff.dx + xy.x - st.xy0.x).toFixed(1), dy: +(baseOff.dy + xy.y - st.xy0.y).toFixed(1) };
    if (c.labelOffsets[p.no] && Math.abs(c.labelOffsets[p.no].dx - off.dx) < 0.5 && Math.abs(c.labelOffsets[p.no].dy - off.dy) < 0.5) return false;
    c.labelOffsets[p.no] = off;
    ctx.dragHint = { type: "name", no: p.no };
  } else if (st.type === "pointer") {
    const half = Math.max(30, Math.min(ctx.axesW * 0.04, 46));
    const x = Math.min(Math.max(xy.x, ctx.left + half + 10), ctx.left + ctx.axesW - half - 10);
    const y = Math.min(Math.max(xy.y, ctx.topY + 26), ctx.topY + ctx.terrainH - 20);
    if (c.pointerPos && Math.abs(c.pointerPos.x - x) < 0.5 && Math.abs(c.pointerPos.y - y) < 0.5) return false;
    c.pointerPos = { x: +x.toFixed(1), y: +y.toFixed(1) };
    ctx.dragHint = { type: "pointer" };
  } else if (st.type === "bbound") {
    // 行级分段边界拖拽：保持抓手偏移，钳制在相邻两段之间；开启「联动对齐」时带动同位置其他行分隔线
    const segsB = (c.rowBands || {})[st.bk];
    if (!Array.isArray(segsB)) return false;
    const i = st.bkI;
    if (i < 1 || i >= segsB.length) return false;
    const minW = Math.max(ctx.spanKm * 0.004, 0.02);
    const lo = segsB[i - 1].a + minW, hi = segsB[i].b - minW;
    const targetKm = (st.b0 != null ? st.b0 : st.km0) + (km - st.km0);
    const v = Math.min(Math.max(targetKm, lo), hi);
    if (Math.abs(v - segsB[i].a) < 1e-6) return false;
    segsB[i - 1].b = v; segsB[i].a = v;
    segsB[i - 1].edited = true; segsB[i].edited = true;
    if (Array.isArray(st.linkedBounds) && st.linkedBounds.length) {
      st.linkedBounds.forEach(({ key: rk, idx: ki }) => {
        const arr = (c.rowBands || {})[rk];
        if (!Array.isArray(arr) || ki < 1 || ki >= arr.length) return;
        const lv = Math.min(Math.max(v, arr[ki - 1].a + minW), arr[ki].b - minW);
        arr[ki - 1].b = lv; arr[ki].a = lv;
        arr[ki - 1].edited = true; arr[ki].edited = true;
      });
    }
    if (c.bandSel && c.bandSel.key === st.bk) syncBandBarVals(st.bk, c.bandSel.k);
    const rowLabel = (c.rows.find(r => r.key === st.bk) || {}).label || st.bk;
    ctx.dragHint = { type: "bbound", key: st.bk, i };
    const linkTip = (Array.isArray(st.linkedBounds) && st.linkedBounds.length) ? ` · 已联动 ${st.linkedBounds.length} 行` : "";
    ctx.bubble = { text: `${rowLabel} 边界 ${v.toFixed(2)} km ｜ 左段 ${(v - segsB[i - 1].a).toFixed(2)}km·${((v - segsB[i - 1].a) * ctx.ppk).toFixed(0)}px ｜ 右段 ${(segsB[i].b - v).toFixed(2)}km·${((segsB[i].b - v) * ctx.ppk).toFixed(0)}px${linkTip}` };
  } else if (st.type === "riverEnd") {
    const rv = (c.deco && c.deco.rivers || [])[+st.key];
    if (!rv) return false;
    const k = st.bk === "1" ? "km1" : "km0", minLen = Math.max(ctx.res.total_km * 0.0005, 0.01);
    const v = Math.min(Math.max(km, 0), ctx.res.total_km);
    const nv = k === "km1" ? Math.max(v, rv.km0 + minLen) : Math.min(v, rv.km1 - minLen);
    if (Math.abs(nv - rv[k]) < 1e-6) return false;
    rv[k] = +nv.toFixed(3);
    ctx.dragHint = { type: "riverEnd", i: +st.key };
    ctx.bubble = { text: `${rv.name || "河流"} ｜ ${k === "km1" ? "终点" : "起点"} ${nv.toFixed(2)} km` };
  } else if (st.type === "riverLbl") {
    const rv = (c.deco && c.deco.rivers || [])[+st.key];
    if (!rv) return false;
    if (!st.lo0) st.lo0 = rv.lo ? { dx: rv.lo.dx, dy: rv.lo.dy } : { dx: 0, dy: 0 };   // 按下时的偏移：河名跟着鼠标走，不跳位
    const mx = xy.x - st.xy0.x, my = xy.y - st.xy0.y;
    const dx = st.lo0.dx + (Math.abs(mx) < 7 ? 0 : mx);              // 某个方向位移不到 7 px 就当作没动：拖河名时手稍微一抖也能保持水平 / 竖直
    const dy = st.lo0.dy + (Math.abs(my) < 7 ? 0 : my);
    const lo = { dx: +dx.toFixed(1), dy: +dy.toFixed(1) };
    if (rv.lo && Math.abs(rv.lo.dx - lo.dx) < 0.5 && Math.abs(rv.lo.dy - lo.dy) < 0.5) return false;
    rv.lo = lo;
    ctx.dragHint = { type: "riverLbl", i: +st.key };
  } else if (st.type === "riverMove") {
    const rv = (c.deco && c.deco.rivers || [])[+st.key];
    if (!rv) return false;
    if (!st.rv0) st.rv0 = { a: rv.km0, len: rv.km1 - rv.km0 };                         // 按下时的位置：整条河沿断面平移，长度不变
    const a = Math.max(0, Math.min(st.rv0.a + (km - st.km0), ctx.res.total_km - st.rv0.len));
    if (Math.abs(a - rv.km0) < 1e-6) return false;
    rv.km0 = +a.toFixed(3); rv.km1 = +(a + st.rv0.len).toFixed(3);
    ctx.dragHint = { type: "riverEnd", i: +st.key };
    ctx.bubble = { text: `${rv.name || "河流"} ｜ ${rv.km0.toFixed(2)}–${rv.km1.toFixed(2)} km（整条平移）` };
  } else if (st.type === "bnd") {
    const i = +st.key, b = ctx.deco && ctx.deco.geo ? ctx.deco.geo.bounds[i - 1] : null;
    if (!b) return false;
    const deg = Math.max(-40, Math.min(40, +(Math.atan2(xy.x - b.tx, Math.max(xy.y - b.ty, 1)) * 180 / Math.PI).toFixed(1)));   // 界线以顶点为轴转到指针处：手指落在线上
    if (!c.deco.bnd) c.deco.bnd = {};
    if (c.deco.bnd[i] === deg) return false;
    c.deco.bnd[i] = deg;
    ctx.dragHint = { type: "bnd", i };
    ctx.bubble = { text: `岩层界线 ${i} ｜ ${Math.abs(deg).toFixed(0)}°（${deg > 0.5 ? "下端向右" : deg < -0.5 ? "下端向左" : "竖直"}）· 双击恢复自动` };
  } else if (st.type === "peakMove") {
    const pk = (c.deco && c.deco.peaks || [])[+st.key];
    if (!pk) return false;
    const v = Math.min(Math.max(km, 0), ctx.res.total_km);
    if (Math.abs(v - pk.km) < 1e-4) return false;
    pk.km = +v.toFixed(2);
    pk.elev = Math.round(ctx.elevAtKm ? ctx.elevAtKm(v) : pk.elev);
    ctx.bubble = { text: `${pk.name || "山峰"} ｜ ${pk.km.toFixed(2)} km · ${pk.elev} m` };
  } else if (st.type === "peakLbl") {
    const pk = (c.deco && c.deco.peaks || [])[+st.key];
    if (!pk) return false;
    if (!st.lo0) st.lo0 = pk.lo ? { dx: pk.lo.dx, dy: pk.lo.dy } : { dx: 0, dy: 0 };
    pk.lo = { dx: +(st.lo0.dx + xy.x - st.xy0.x).toFixed(1), dy: +(st.lo0.dy + xy.y - st.xy0.y).toFixed(1) };
  } else if (st.type === "reservoirEnd") {
    const rv = (c.deco && c.deco.reservoirs || [])[+st.key];
    if (!rv) return false;
    const k = st.bk === "1" ? "km1" : "km0", minLen = Math.max(ctx.res.total_km * 0.002, 0.02);
    const v = Math.min(Math.max(km, 0), ctx.res.total_km);
    const nv = k === "km1" ? Math.max(v, rv.km0 + minLen) : Math.min(v, rv.km1 - minLen);
    if (Math.abs(nv - rv[k]) < 1e-6) return false;
    rv[k] = +nv.toFixed(3);
    ctx.bubble = { text: `${rv.name || "水库"} ｜ ${k === "km1" ? "终点" : "起点"} ${nv.toFixed(2)} km` };
  } else if (st.type === "reservoirMove") {
    const rv = (c.deco && c.deco.reservoirs || [])[+st.key];
    if (!rv) return false;
    if (!st.rv0) st.rv0 = { a: rv.km0, len: rv.km1 - rv.km0 };
    const a = Math.max(0, Math.min(st.rv0.a + (km - st.km0), ctx.res.total_km - st.rv0.len));
    if (Math.abs(a - rv.km0) < 1e-6) return false;
    rv.km0 = +a.toFixed(3); rv.km1 = +(a + st.rv0.len).toFixed(3);
    ctx.bubble = { text: `${rv.name || "水库"} ｜ ${rv.km0.toFixed(2)}–${rv.km1.toFixed(2)} km` };
  } else if (st.type === "reservoirLbl") {
    const rv = (c.deco && c.deco.reservoirs || [])[+st.key];
    if (!rv) return false;
    if (!st.lo0) st.lo0 = rv.lo ? { dx: rv.lo.dx, dy: rv.lo.dy } : { dx: 0, dy: 0 };
    rv.lo = { dx: +(st.lo0.dx + xy.x - st.xy0.x).toFixed(1), dy: +(st.lo0.dy + xy.y - st.xy0.y).toFixed(1) };
  } else if (st.type === "faultMove") {
    const ft = (c.deco && c.deco.faults || [])[+st.key];
    if (!ft) return false;
    const v = Math.min(Math.max(km, 0), ctx.res.total_km);
    if (Math.abs(v - ft.km) < 1e-4) return false;
    ft.km = +v.toFixed(2);
    ctx.bubble = { text: `断层 ${ft.name || ""} ｜ ${ft.km.toFixed(2)} km` };
  } else if (st.type === "faultDip") {
    const ft = (c.deco && c.deco.faults || [])[+st.key], fg = ctx.deco && ctx.deco.geo && ctx.deco.geo.faults ? ctx.deco.geo.faults[+st.key] : null;
    if (!ft || !fg) return false;
    const deg = Math.max(-55, Math.min(55, +(Math.atan2(xy.x - fg.tx, Math.max(xy.y - fg.ty, 1)) * 180 / Math.PI).toFixed(1)));
    if (ft.dip === deg) return false;
    ft.dip = deg;
    ctx.bubble = { text: `断层 ${ft.name || ""} ｜ 倾角 ${deg.toFixed(0)}°（双击恢复默认）` };
  } else if (st.type === "vegEnd") {
    const vg = (c.deco && c.deco.veg || [])[+st.key];
    if (!vg) return false;
    const k = st.bk === "1" ? "b_km" : "a_km", minLen = Math.max(ctx.res.total_km * 0.005, 0.05);
    const v = Math.min(Math.max(km, 0), ctx.res.total_km);
    const nv = k === "b_km" ? Math.max(v, vg.a_km + minLen) : Math.min(v, vg.b_km - minLen);
    if (Math.abs(nv - vg[k]) < 1e-4) return false;
    vg[k] = +nv.toFixed(2);
    ctx.bubble = { text: `${VEG_TYPES[vg.kind] || "植被"} ｜ ${vg.a_km.toFixed(2)}–${vg.b_km.toFixed(2)} km` };
  } else return false;
  if (!deferRender) renderFigure(ctx.res);
  return true;
}
function afterDragEnd(svg, st, ev) {
  if (st.type === "point") {
    const idx = S.table.findIndex(r => String(r.no) === String(st.key));
    if (idx >= 0) {
      if (ev && ev.shiftKey) {
        if (S.useCustom) {
          const pr = currentProfile(), row = S.table[idx];
          const pIdx = Number(row.no) - 1;
          if (pr && pr.drawLine && pr.drawLine.length >= 2 && pIdx >= 0 && pIdx < pr.drawPts.length) {
            const lineKm = S.result && S.result.flip ? lineLenKm(pr.drawLine) - row.ch : row.ch;
            const [lng, lat] = pointAtKm(pr.drawLine, lineKm);
            pr.drawPts[pIdx] = [lng, lat, pr.drawPts[pIdx][2]];
            S.map.pts = pr.drawPts.slice();
            updateDrawSources();
            commitCustomPoints().then(() => computeDebounced());
          } else {
            computeDebounced();
          }
        } else {
          computeDebounced();
        }
        renderPointsTable();
        log(`点「${S.table[idx].name || S.table[idx].no}」已移至 ${S.table[idx].ch.toFixed(2)} km（按住 Shift 保留原土种属性）`);
      } else {
        autoFillRowFromChainage(idx, S.table[idx].ch);
      }
    } else {
      computeDebounced();
    }
  } else if (/^(peak|reservoir|fault|veg)/.test(st.type) && $("figModal").classList.contains("open")) {
    buildSidebar();
  }
}
function onDragDblClick(svg, st, xy) {
  const ctx = svg.__dragCtx;
  if (!ctx) return false;
  const c = ctx.c;
  if (st.type === "bound" && Array.isArray(c.boundsOverride)) {
    c.boundsOverride[+st.key] = ctx.autoB[+st.key];
    log(`分段边界 ${+st.key} 已恢复自动`);
    return true;
  } else if (st.type === "name" && c.labelOffsets) {
    delete c.labelOffsets[st.key];
    log("地名标注已恢复自动放置");
    return true;
  } else if (st.type === "pointer") {
    c.pointerPos = null;
    log("方向指针已回右上角");
    return true;
  } else if (st.type === "cell") {
    c.cellSel = null; hideCellBar();
    return false;
  } else if (st.type === "bbound") {
    // 双击行内分段边界：合并相邻两段（保留左段文字与全部关联锚点 nos/ts/edited，防重算丢联）
    const segsB = (c.rowBands || {})[st.bk];
    if (!Array.isArray(segsB) || st.bkI < 1 || st.bkI >= segsB.length) return false;
    const L = segsB[st.bkI - 1], R = segsB[st.bkI];
    const nos = [].concat(L.nos || (L.no != null ? [L.no] : []), R.nos || (R.no != null ? [R.no] : []));
    segsB.splice(st.bkI - 1, 2, {
      a: L.a, b: R.b, text: L.text || R.text || "", color: L.color || R.color,
      no: L.no ?? R.no, nos, tl: L.tl || R.tl, yl: L.yl || R.yl, ts: L.ts || R.ts, tz: L.tz || R.tz,
      edited: true,
    });
    if (c.bandSel && c.bandSel.key === st.bk) c.bandSel = null;
    hideCellBar();
    const rowLabel = (c.rows.find(r => r.key === st.bk) || {}).label || st.bk;
    log(`${rowLabel}行：双击合并分段（现 ${segsB.length} 段）`);
    return true;
  } else if (st.type === "bcell" && xy) {
    // 双击行内分段：在点击处拆分为两段
    const segsB = (c.rowBands || {})[st.bk];
    if (!Array.isArray(segsB) || st.bkI < 0 || st.bkI >= segsB.length) return false;
    const sg = segsB[st.bkI];
    const minW = Math.max(ctx.spanKm * 0.004, 0.02);
    const km = (xy.x - ctx.left) * ctx.spanKm / ctx.axesW - ctx.ext;
    const v = Math.min(Math.max(km, sg.a + minW), sg.b - minW);
    if (v <= sg.a + minW * 0.5 || v >= sg.b - minW * 0.5) { log("该段太窄，无法再拆分"); return false; }
    segsB.splice(st.bkI, 1, { ...sg, b: v, edited: true }, { ...sg, a: v, edited: true });   // 拆分两段继承原段元数据并锁定防重算覆盖
    const rowLabel = (c.rows.find(r => r.key === st.bk) || {}).label || st.bk;
    log(`${rowLabel}行：双击拆分分段（现 ${segsB.length} 段）`);
    return true;
  } else if (st.type === "bnd" && c.deco.bnd) {
    delete c.deco.bnd[+st.key];
    log(`岩层界线 ${st.key} 已恢复自动`);
    return true;
  } else if (st.type === "riverLbl") {
    const rv = (c.deco.rivers || [])[+st.key];
    if (rv) delete rv.lo;
    log("河名标注已恢复自动摆放");
    return true;
  } else if (st.type === "peakLbl") {
    const pk = (c.deco.peaks || [])[+st.key];
    if (pk) delete pk.lo;
    log("山峰标注已恢复自动位置");
    return true;
  } else if (st.type === "reservoirLbl") {
    const rv = (c.deco.reservoirs || [])[+st.key];
    if (rv) delete rv.lo;
    log("水库标注已恢复自动位置");
    return true;
  } else if (st.type === "faultDip") {
    const ft = (c.deco.faults || [])[+st.key];
    if (ft) ft.dip = 22;
    log("断层倾角已恢复默认 22°");
    return true;
  }
  return false;
}
function selectCell(i) {
  S.cfg.cellSel = i;
  showCellBar(i);
  if (S.result) renderFigure(S.result);
}
function fillBandSuggest(key) {
  const dl = $("bandSuggest");
  if (!dl) return;
  const srcTbl = (S.cfg.codeScheme === "county" && S.builtinCounty) ? S.builtinCounty : S.builtin;
  const vals = new Set();
  if (key === "code") {
    const lv = S.cfg.colorLevel || "tz";
    levelCodeRows(srcTbl.codes || [], lv).forEach(r => { if (r.code) vals.add(String(r.code)); });
  } else if (COLOR_LV_KEYS.includes(key)) {
    (srcTbl.codes || []).forEach(r => { if (r[key]) vals.add(String(r[key])); });
  } else if (key === "lith") {
    Object.values(SOIL_PARENT).forEach(v => vals.add(v));
    SOIL_PARENT_RULES.forEach(([, v]) => vals.add(v));
  } else if (key === "geo") {
    ["中山", "低中山", "低山", "高丘陵", "低丘陵", "山间盆地", "河谷阶地", "冲积平原", "岩溶洼地", "峰丛谷地"].forEach(v => vals.add(v));
  }
  dl.innerHTML = [...vals].slice(0, 260).map(v => `<option value="${esc(v)}"/>`).join("");
}
function syncBandBarVals(key, k) {
  const segsB = (S.cfg.rowBands || {})[key];
  if (!Array.isArray(segsB) || k < 0 || k >= segsB.length) return;
  const sg = segsB[k];
  const sInp = $("bandStartKm"), eInp = $("bandEndKm"), cInp = $("bandColor"), delBtn = $("bandDelete"), mrgBtn = $("bandMerge");
  if (sInp) { sInp.value = (+(sg.a ?? 0)).toFixed(2); sInp.disabled = (k === 0); }
  if (eInp) { eInp.value = (+(sg.b ?? 0)).toFixed(2); eInp.disabled = (k === segsB.length - 1); }
  if (cInp && key === "code") cInp.value = /^#[0-9a-fA-F]{6}$/.test(sg.color || "") ? sg.color : "#cbd5e1";
  if (delBtn) delBtn.disabled = segsB.length <= 1;
  if (mrgBtn) mrgBtn.disabled = k >= segsB.length - 1;
}
function selectBandCell(key, k) {
  S.cfg.cellSel = null;
  S.cfg.bandSel = { key, k };
  const segsB = (S.cfg.rowBands || {})[key];
  if (!Array.isArray(segsB) || k < 0 || k >= segsB.length) { hideCellBar(); return; }
  const bar = $("cellBar");
  if (!bar) return;
  bar.style.display = "flex";
  bar.dataset.band = key; bar.dataset.bandK = k;
  delete bar.dataset.i; delete bar.dataset.ptNo;
  const rowLabel = (S.cfg.rows.find(r => r.key === key) || {}).label || key;
  $("cellBarTitle").textContent = `${rowLabel} · 第 ${k + 1}/${segsB.length} 段`;
  const cellG = $("cellBarCell"), bandG = $("cellBarBand"), ptG = $("cellBarPt"), scG = $("cellBarSculpt");
  if (cellG) cellG.style.display = "none";
  if (bandG) bandG.style.display = "inline-flex";
  if (ptG) ptG.style.display = "none";
  if (scG) scG.style.display = "none";
  if (FIG_SCULPT.on) setFigSculptMode(false);
  const lbl = $("bandTextLbl");
  if (lbl) lbl.textContent = key === "code" ? "编号" : "名称";
  const inp = $("bandText");
  if (inp) { inp.value = segsB[k].text == null || segsB[k].text === "—" ? "" : String(segsB[k].text); inp.__uSnap = null; inp.__uPushed = false; }
  if ($("bandColor")) { $("bandColor").__uSnap = null; $("bandColor").__uPushed = false; }
  const cw = $("bandColorWrap");
  if (cw) cw.style.display = key === "code" ? "inline-flex" : "none";
  const ls = $("bandLinkSync");
  if (ls) ls.checked = !!S.cfg.bandLinkSync;
  fillBandSuggest(key);
  syncBandBarVals(key, k);
  if (S.result) renderFigure(S.result);
}
function selectFigurePoint(no) {
  if (!S.result) return;
  const p = S.result.points.find(q => String(q.no) === String(no));
  const row = S.table.find(r => String(r.no) === String(no));
  if (!p && !row) return;
  S.cfg.cellSel = null; S.cfg.bandSel = null;
  const bar = $("cellBar");
  if (!bar) return;
  bar.style.display = "flex";
  bar.dataset.ptNo = String(no);
  delete bar.dataset.i; delete bar.dataset.band; delete bar.dataset.bandK;
  $("cellBarTitle").textContent = `点 #${no}`;
  const cellG = $("cellBarCell"), bandG = $("cellBarBand"), ptG = $("cellBarPt"), scG = $("cellBarSculpt");
  if (cellG) cellG.style.display = "none";
  if (bandG) bandG.style.display = "none";
  if (ptG) ptG.style.display = "inline-flex";
  if (scG) scG.style.display = "none";
  if (FIG_SCULPT.on) setFigSculptMode(false);
  if ($("ptBarName")) $("ptBarName").value = (row ? row.name : p.name) || "";
  if ($("ptBarElev")) $("ptBarElev").value = row ? (+row.elev).toFixed(1) : (+p.elev).toFixed(1);
  if ($("ptBarCh")) $("ptBarCh").value = row ? (+row.ch).toFixed(2) : (+p.ch_km).toFixed(2);
  renderFigure(S.result);
}
function syncCellBarVals(i, B, totalKm) {
  const sInp = $("cellStartKm"), eInp = $("cellEndKm"), wSp = $("cellWidthKm");
  if (!sInp || !eInp || !B || i < 0 || i + 1 >= B.length) return;
  const a = B[i], b = B[i + 1], w = b - a;
  sInp.value = (+a).toFixed(2);
  eInp.value = (+b).toFixed(2);
  sInp.disabled = (i === 0);
  eInp.disabled = (i === B.length - 2);
  if (wSp) {
    const pct = totalKm > 0 ? (w / totalKm * 100).toFixed(1) : "0.0";
    wSp.textContent = `宽 ${w.toFixed(2)} km (${pct}%)`;
  }
}
function showCellBar(i) {
  const bar = $("cellBar");
  if (!bar) return;
  bar.style.display = "flex";
  S.cfg.bandSel = null;
  bar.dataset.i = i;
  delete bar.dataset.band; delete bar.dataset.bandK;
  $("cellBarTitle").textContent = `第 ${i + 1} 格`;
  const cellG = $("cellBarCell"), bandG = $("cellBarBand"), ptG = $("cellBarPt"), scG = $("cellBarSculpt");
  if (cellG) cellG.style.display = "inline-flex";
  if (bandG) bandG.style.display = "none";
  if (ptG) ptG.style.display = "none";
  if (scG) scG.style.display = "none";
  if (FIG_SCULPT.on) setFigSculptMode(false);
  const ctx = $("figure") && $("figure").__dragCtx;
  if (ctx && ctx.B) syncCellBarVals(i, ctx.B, ctx.res ? ctx.res.total_km : 0);
}
function setBoundDirect(j, targetKm) {
  const svg = $("figure"), ctx = svg && svg.__dragCtx;
  if (!ctx || !S.result || j <= 0 || j >= ctx.B.length - 1) return;
  const c = ctx.c;
  if (!Array.isArray(c.boundsOverride)) c.boundsOverride = ctx.B.slice();
  const lo = Math.max(ctx.chs[j - 1] + ctx.deltaJ(j), ctx.B[j - 1] + ctx.epsB);
  const hi = Math.min(ctx.chs[j] - ctx.deltaJ(j), ctx.B[j + 1] - ctx.epsB);
  const v = Math.min(Math.max(+targetKm || 0, lo), hi);
  if (Math.abs(v - (c.boundsOverride[j] ?? ctx.B[j])) < 1e-6) {
    if (S.cfg.cellSel != null) syncCellBarVals(S.cfg.cellSel, ctx.B, S.result.total_km);
    return;
  }
  const snap = snapshotState();
  c.boundsOverride[j] = v;
  renderFigure(S.result);
  pushUndo(snap);
}
function hideCellBar() {
  const bar = $("cellBar");
  if (bar) bar.style.display = "none";
}
function moveBound(j, dKm) {
  const svg = $("figure");
  const ctx = svg.__dragCtx;
  if (!ctx || !S.result || j <= 0 || j >= ctx.B.length - 1) return;
  const c = ctx.c;
  if (!Array.isArray(c.boundsOverride)) c.boundsOverride = ctx.B.slice();
  const lo = Math.max(ctx.chs[j - 1] + ctx.deltaJ(j), ctx.B[j - 1] + ctx.epsB);
  const hi = Math.min(ctx.chs[j] - ctx.deltaJ(j), ctx.B[j + 1] - ctx.epsB);
  const cur = c.boundsOverride[j] ?? ctx.B[j];
  const v = Math.min(Math.max(cur + dKm, lo), hi);
  if (v === cur) return;
  const snap = snapshotState();
  c.boundsOverride[j] = v;
  renderFigure(S.result);
  pushUndo(snap);
}

/* ---------------- 第 2 步：断面工作台 ---------------- */
function openFigModal() {
  const m = $("figModal");
  if (!m) return;
  reviewExit();   // 进入工作台即退出地图核对（返回地图时保持干净）
  m.classList.add("open");
  setWorkspace("studio");
  const t = $("figTitle");
  if (t && S.result) {
    const src = S.useCustom ? `断面「${currentProfile().name}」`
      : `断面 · ${((S.imports.find(x => x.id === S.genLineId) || {}).name || "导入线点").replace(/（线）$/, "")}`;
    t.textContent = `${src} · ${S.result.total_km.toFixed(2)} km · ${S.result.points.length} 点 · VE ×${S.result.ve}`;
  }
  renderFigure(S.result);
}
function closeFigModal() {
  const m = $("figModal");
  if (!m || !m.classList.contains("open")) return;
  if (FIG_SCULPT.on) setFigSculptMode(false);
  if (FIG_ADD.on) setFigAddMode(false);
  m.classList.remove("open");
  if (REVIEW.on) reviewExit(); else setWorkspace("map");
  if (ML && ML.map) setTimeout(() => ML.map.resize(), 0);
}
/* 顶栏「导出 ▾」：断面图与数据只有一个出口，按“图 / 数据”分组 */
function exportMenuItems() {
  const hasRes = !!S.result;
  const readyProfs = (S.profiles || []).filter(p => p.drawLine && p.drawLine.length >= 2 && p.drawPts && p.drawPts.length >= 1);
  return [
    { title: "断面图" },
    { icon: "image", label: "PNG 图片…", sub: "1× ~ 4×", disabled: !hasRes, onClick: exportPng },
    { icon: "section", label: "SVG 矢量图…", disabled: !hasRes, onClick: exportSvg },
    { icon: "layers", label: "批量导出全部断面…", sub: `${readyProfs.length} 条可用`, disabled: !(readyProfs.length && S.soil.meta && S.dem.meta), onClick: batchExportProfiles },
    { title: "数据" },
    { icon: "table", label: "分段统计 CSV…", sub: "每段土种与高程", disabled: !hasRes, onClick: exportCsv },
    { icon: "table", label: "土种编码表 CSV…", onClick: exportCodesCsv },
    { icon: "route", label: "断面线 / 断面点…", sub: "GeoJSON / Shapefile", onClick: () => exportProfileLinePts(currentProfile()) },
  ];
}
$("btnBackToMap").onclick = () => goStep("map");
$("btnReview").onclick = () => goStep("review");
$("btnExportMenu").onclick = e => { e.stopPropagation(); openMenu($("btnExportMenu"), exportMenuItems()); };
if ($("btnFigAddPt")) $("btnFigAddPt").onclick = () => {
  if (!S.result) return log("请先生成断面图", "err");
  setFigAddMode(!FIG_ADD.on);
  if (FIG_ADD.on) log("图上加点已开启：单击地形线即可插入新点（Esc 取消）");
};
if ($("btnFigSculpt")) $("btnFigSculpt").onclick = () => {
  if (!S.result) return log("请先生成断面图", "err");
  setFigSculptMode(!FIG_SCULPT.on);
  if (FIG_SCULPT.on) log("微调地形已开启：按住海拔曲线上下拖动柔和塑形（滚轮可调影响宽度 · Esc 退出）");
};

/* ---------------- 断面核对：回到地图查看并修改断面点 ---------------- */
/* 断面结果点自带 WGS84 坐标（S.result.points[i].xy），表格行与地图点按「点编号」对应。
   进入后：断面点带编号标注（DOM 标记不拦截鼠标，下层断面点仍可点选/拖拽；密集时缩为圆点，
   放大后再显示编号）、当前断面线高亮、浮动条可切换点 / 开关土壤图与 DEM（露出影像地名）/
   返回断面图；单击断面点弹出信息卡——可改地名/土种/地貌等（走 applyRowEdit，图与表即时同步），
   并显示该位置实际的土壤图斑，可一键采用。记住上次核对到的点，再次回到地图时接着核对 */
const REVIEW = { on: false, no: null, last: null, markers: {}, popup: null, card: null, inp: {}, seq: 0, locXY: null, syncXY: null, tzSig: "", okT: null };
/* 信息卡字段：[键, 标题, 是否数值, 是否整行] */
const SP_COLS = [
  ["name", "地名", 0], ["ch", "里程 km", 1],
  ["tz", "土种", 0, 1],
  ["ts", "土属", 0], ["yl", "亚类", 0],
  ["tl", "土类", 0], ["geo", "地貌类型", 0],
  ["lith", "母岩母质", 0], ["admin", "行政区", 0],
  ["elev", "海拔 m", 1],
];
const SEC_LAYERS = ["sec-line-c", "sec-line", "sec-pts"];   // 核对叠加层（applyLayerOrder 置顶）
const pointByNo = no => (S.result && S.result.points || []).find(p => String(p.no) === String(no) && Array.isArray(p.xy) && p.xy.length === 2 && isFinite(p.xy[0]) && isFinite(p.xy[1]));
const rowByNo = no => S.table.find(r => String(r.no) === String(no));
const reviewOrder = () => S.table.map(r => String(r.no)).filter(no => pointByNo(no));

function reviewEnsureLayers() {
  const map = ML.map;
  if (map.getSource("sec-pts")) return;
  // 透明命中层：供地图点选断面点（编号标注用 DOM 标记绘制，无需字形服务）
  map.addSource("sec-pts", { type: "geojson", data: emptyFC() });
  // 当前断面线高亮（深色描边 + 黄色主线）：导入模式下各条线同色，分不清哪条是当前断面线
  map.addSource("sec-line", { type: "geojson", data: emptyFC() });
  map.addLayer({ id: "sec-line-c", type: "line", source: "sec-line", layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#2A2520", "line-width": 7, "line-opacity": 0.75 } });
  map.addLayer({ id: "sec-line", type: "line", source: "sec-line", layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#ffd400", "line-width": 4 } });
  map.addLayer({ id: "sec-pts", type: "circle", source: "sec-pts", layout: { visibility: "none" },
    paint: { "circle-radius": 12, "circle-opacity": 0 } });
  map.on("click", "sec-pts", e => {
    const f = e.features && e.features[0];
    if (!f || S.map.mode !== "view") return;
    reviewSelect(f.properties.no, false);
  });
  map.on("click", e => {   // 浏览模式下点到断面点以外：取消选中
    if (!REVIEW.on || S.map.mode !== "view") return;
    if (map.queryRenderedFeatures(e.point, { layers: ["sec-pts"] }).length) return;
    reviewSelect(null, false);
  });
  map.on("zoomend", () => { if (REVIEW.on) reviewUpdateMarkers(); });   // 缩放后按疏密切换编号/紧凑显示
  applyLayerOrder();
}
function reviewUpdateMarkers() {
  const map = ML.map, feats = [], seen = new Set(), pts = reviewOrder().map(pointByNo);
  for (const p of pts) {
    const key = String(p.no);
    seen.add(key);
    feats.push({ type: "Feature", properties: { no: key }, geometry: { type: "Point", coordinates: p.xy } });
    let mk = REVIEW.markers[key];
    if (!mk) {
      const el = document.createElement("div");
      el.className = "sec-pt-w";                 // 不拦截鼠标：下层断面点仍可点选/拖拽
      el.innerHTML = `<div class="sec-pt">${esc(key)}</div>`;
      mk = REVIEW.markers[key] = new maplibregl.Marker({ element: el }).setLngLat(p.xy).addTo(map);
    }
    mk.setLngLat(p.xy);
    mk.getElement().firstElementChild.classList.toggle("sel", key === REVIEW.no);
  }
  // 密集时（相邻断面点屏幕间距 < 22px）缩为圆点、隐去编号；选中点仍带编号，放大后再全部显示
  let gap = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = map.project(pts[i - 1].xy), b = map.project(pts[i].xy);
    gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y));
  }
  for (const k of Object.keys(REVIEW.markers)) {
    if (!seen.has(k)) { REVIEW.markers[k].remove(); delete REVIEW.markers[k]; }
    else REVIEW.markers[k].getElement().classList.toggle("compact", gap < 22);
  }
  map.getSource("sec-pts").setData({ type: "FeatureCollection", features: feats });
  // 当前断面线：自绘模式取断面线；导入模式取所选线套的第 lineIndex 条
  let line = S.useCustom ? currentProfile().drawLine : null;
  if (!S.useCustom) {   // 以当前线序号为准（侧栏换线后即时生效，无需重新点「生成断面」）
    const li = S.imports.find(x => x.id === S.genLineId);
    line = (li && li.lines && li.lines[S.cfg.lineIndex || 0]) || null;
  }
  map.getSource("sec-line").setData(line && line.length >= 2 ? lineFC([line]) : emptyFC());
}
function reviewFit() {
  const ps = reviewOrder().map(pointByNo);
  if (!ps.length) return;
  const xs = ps.map(p => p.xy[0]), ys = ps.map(p => p.xy[1]);
  ML.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]],
    { padding: { top: 80, bottom: 50, left: 60, right: 60 }, maxZoom: 15, duration: 800 });
}
/* 断面有无变化后刷新步骤条（第 2、3 步可否进入）与地图工具条 */
function reviewSyncToolbar() {
  setWorkspace($("app").dataset.ws || "map");
}
function renderReviewBar() {
  const bar = $("reviewBar");
  if (!bar || !REVIEW.on) return;
  const order = reviewOrder(), n = order.length;
  const idx = order.indexOf(REVIEW.no);
  const src = S.useCustom ? `断面「${currentProfile().name}」`
    : ((S.imports.find(x => x.id === S.genLineId) || {}).name || "导入线点").replace(/（线）$/, "");
  const nav = n > 1 ? "" : "disabled";
  // 土壤图 / DEM 开关：与图层面板同一状态；关掉后露出影像底图，便于对照村名、道路修改地名
  const tg = (id, label) => {
    const it = S.layerList.find(x => x.id === id);
    return it ? `<button type="button" class="rv-tg${it.visible ? " on" : ""}" data-tg="${id}" title="显示 / 隐藏${label}（与图层面板同步；关掉可查看影像地名）">${label}</button>` : "";
  };
  bar.innerHTML = `<button type="button" class="btn sm" id="rvBack" title="回到断面工作台（选中点所在行高亮）">${ic("section", "sm")}断面图</button><i class="rv-sep"></i>`
    + `<span class="rv-src" title="${esc(src)}">${esc(src)}</span>`
    + `<button type="button" class="btn icon sm ghost" id="rvPrev" title="上一个点（图面左侧为起点）" ${nav}>${ic("chevl", "sm")}</button>`
    + `<span class="rv-pos">${REVIEW.no == null ? `共 ${n} 点` : `第 ${idx + 1} / ${n} 点`}</span>`
    + `<button type="button" class="btn icon sm ghost" id="rvNext" title="下一个点" ${nav}>${ic("chevr", "sm")}</button><i class="rv-sep"></i>`
    + `<span class="rv-lbl">底图</span>` + tg("ly-soil", "土壤图") + tg("ly-dem", "DEM") + tg("ly-base", "影像") + `<i class="rv-sep"></i>`
    + `<button type="button" class="btn sm ghost" id="rvFit" title="缩放到整个断面">全断面</button>`;
  const step = d => {
    const cur = idx < 0 ? (d > 0 ? -1 : 0) : idx;   // 未选中时：下一个从首点起，上一个从末点起
    reviewSelect(order[(cur + d + n) % n], true);
  };
  bar.querySelector("#rvPrev").onclick = () => step(-1);
  bar.querySelector("#rvNext").onclick = () => step(1);
  bar.querySelector("#rvFit").onclick = reviewFit;
  bar.querySelector("#rvBack").onclick = reviewBackToFigure;
  bar.querySelectorAll("button[data-tg]").forEach(b => b.onclick = () => {
    const it = S.layerList.find(x => x.id === b.dataset.tg);
    if (it) setLayerVisible(it.id, !it.visible);
  });
}
/* 信息卡「土种」输入的候选列表（当前编码方案的土种名），方案切换后重建 */
function reviewTzList() {
  const useCounty = S.cfg.codeScheme === "county" && S.builtinCounty;
  const codes = (useCounty ? S.builtinCounty.codes : S.builtin.codes) || [];
  const sig = (useCounty ? "county:" : "province:") + codes.length;
  if (REVIEW.tzSig === sig) return;
  REVIEW.tzSig = sig;
  let dl = $("spTzList");
  if (!dl) { dl = document.createElement("datalist"); dl.id = "spTzList"; document.body.appendChild(dl); }
  dl.innerHTML = codes.map(r => `<option value="${esc(r.tz)}"></option>`).join("");
}
function reviewCloseCard() {
  REVIEW.popup = null; REVIEW.card = null; REVIEW.inp = {}; REVIEW.seq++;   // seq++：作废未返回的图斑查询
  clearTimeout(REVIEW.okT);
  const host = $("reviewCard");
  if (host) { host.style.display = "none"; host.innerHTML = ""; }
}
/* 信息卡里的一次编辑已落地：给出「已同步」反馈（工作台在后台，用户看不到图面变化） */
function reviewEdited() {
  const el = REVIEW.card && REVIEW.card.querySelector(".sp-ok");
  if (!el) return;
  el.classList.add("show");
  clearTimeout(REVIEW.okT);
  REVIEW.okT = setTimeout(() => { el.classList.remove("show"); }, 1800);
}
function reviewCard(p) {
  reviewCloseCard();
  const host = $("reviewCard");
  if (!host) return;
  const no = String(p.no), row = rowByNo(no) || {};
  reviewTzList();
  const el = document.createElement("div");
  el.className = "sp-card";
  const nm = row.name || p.name || "";
  const ch = row.ch != null ? +row.ch : +p.ch_km;
  const elev = row.elev != null ? +row.elev : +p.elev;
  el.innerHTML = `<div class="sp-hd"><div class="sp-hd-t"><div class="sp-head">断面点 ${esc(no)}${nm ? " · " + esc(nm) : ""}</div><span class="sp-sub">里程 ${ch.toFixed(2)} km · 高程 ${elev.toFixed(1)} m</span></div>`
    + `<button type="button" class="btn icon sm ghost" id="spClose" title="关闭信息卡">${ic("x", "sm")}</button></div>`
    + `<div class="sp-loc"><span class="sp-dim">正在查询该位置图斑…</span></div>`
    + `<div class="sp-grid">` + SP_COLS.map(([k, t, num, wide]) =>
      `<label class="sp-f${wide ? " wide" : ""}"><span>${t}</span><input type="${num ? "number" : "text"}"${num ? ' step="0.01"' : ""} data-k="${k}"${k === "tz" ? ' list="spTzList" autocomplete="off"' : ""}/></label>`).join("") + `</div>`
    + `<div class="sp-foot"><span class="sp-foot-l"><span class="sp-ok">${ic("check", "sm")}已同步到断面图和表格</span><span class="sp-coord">${p.xy[0].toFixed(5)}, ${p.xy[1].toFixed(5)}</span></span>`
    + `<span class="sp-foot-r"><button type="button" class="btn sm ghost" id="spLocate" title="地图居中定位到此点">${ic("locate", "sm")}定位</button>`
    + `<button type="button" class="btn sm soft" id="spRow" title="回到断面工作台并高亮该行">在表格中查看</button></span></div>`;
  REVIEW.inp = {};
  el.querySelectorAll("input[data-k]").forEach(inp => {
    const k = inp.dataset.k;
    const v0 = row[k] != null ? row[k] : (k === "ch" ? p.ch_km : k === "elev" ? p.elev : p[k]);
    inp.value = v0 == null ? "" : v0;
    inp.__applied = inp.value;
    REVIEW.inp[k] = inp;
    inp.onfocus = () => { inp.__snap = snapshotState(); };
    inp.oninput = () => {
      const r = rowByNo(no);
      if (!r) return;
      let v = inp.value;
      if (k === "ch" || k === "elev") v = +v || 0;
      queueRowEdit(r, k, v, inp, reviewEdited);   // 与表格单元格同一条落地链路：图与表即时同步、可撤销
    };
  });
  el.querySelector("#spClose").onclick = () => reviewSelect(null, false);
  el.querySelector("#spLocate").onclick = () => {
    const cur = pointByNo(no);
    if (cur) ML.map.flyTo({ center: cur.xy, zoom: Math.max(ML.map.getZoom(), 15), speed: 1.3 });
  };
  el.querySelector("#spRow").onclick = reviewBackToFigure;
  host.innerHTML = "";
  host.appendChild(el);
  host.style.display = "block";
  REVIEW.card = el;
  REVIEW.syncXY = p.xy.slice();
}
/* 该位置实际的土壤图斑（精确命中，无就近兜底）与 DEM 高程：供对照/采用 */
async function reviewQueryLoc(p) {
  const my = ++REVIEW.seq, box = REVIEW.card && REVIEW.card.querySelector(".sp-loc");
  REVIEW.locXY = p.xy.slice();
  if (!box) return;
  box.innerHTML = `<span class="sp-dim">正在查询该位置图斑…</span>`;
  try {
    const q = await invoke("soil_query", { x: p.xy[0], y: p.xy[1], epsg: 4326 });
    if (my !== REVIEW.seq || !box.isConnected) return;   // 已切到别的点/卡片已关
    const path = [q.tl, q.yl, q.ts].filter(Boolean).join(" / ");
    box.innerHTML = (q.found && q.tz
        ? `<span class="sp-soil"><b>${esc(q.tz)}</b>${path ? `<i>${esc(path)}</i>` : ""}</span>`
        : `<span class="sp-dim">未落在图斑内（缝隙）· 断面取就近图斑</span>`)
      + (q.elev != null ? `<span class="sp-dim">DEM ${(+q.elev).toFixed(1)} m</span>` : "")
      + (q.found && q.tz ? `<button type="button" class="btn tiny" id="spAdopt" title="把该位置的土种/土属/亚类/土类与海拔填入此点">${ic("reset", "sm")}采用</button>` : "");
    const ad = box.querySelector("#spAdopt");
    if (ad) ad.onclick = () => reviewAdopt(q);
  } catch (e) {
    if (my === REVIEW.seq && box.isConnected) box.innerHTML = `<span class="sp-dim">图斑查询失败</span>`;
  }
}
function reviewAdopt(q) {
  const row = REVIEW.no != null ? rowByNo(REVIEW.no) : null;
  if (!row) return;
  const snap = snapshotState();
  if (q.tz || q.ts || q.yl || q.tl) {
    row.tl = q.tl || row.tl; row.yl = q.yl || row.yl; row.ts = q.ts || row.ts; row.tz = q.tz || row.tz;
    row.code = ""; row.codeManual = false;
  }
  if (q.admin) row.admin = q.admin;
  if (q.lith) row.lith = q.lith;
  if (q.geo) row.geo = q.geo;
  if (q.elev != null) row.elev = +(+q.elev).toFixed(1);
  row.manual = true;
  pushUndo(snap);
  const i = S.table.indexOf(row);
  if (q.tz) applyRowEdit(i, "tz", q.tz);          // 编号/配色/分段随之同步
  if (q.elev != null) applyRowEdit(i, "elev", row.elev);
  reviewEdited();
  log(`点${row.no}：已采用该位置图斑${q.tz ? "（" + q.tz + "）" : ""}${q.elev != null ? " · DEM " + row.elev + " m" : ""}`);
}
/* 点位是否在当前视野内（留 12% 边距） */
function reviewInView(xy) {
  const b = ML.map.getBounds(), dx = (b.getEast() - b.getWest()) * 0.12, dy = (b.getNorth() - b.getSouth()) * 0.12;
  return xy[0] > b.getWest() + dx && xy[0] < b.getEast() - dx && xy[1] > b.getSouth() + dy && xy[1] < b.getNorth() - dy;
}
/* 重算/沿线移动后同步：标记位置、信息卡只读信息与未被占用的字段；点跑出视野时地图跟随 */
function reviewSyncCard() {
  if (REVIEW.no == null) return;
  const p = pointByNo(REVIEW.no);
  if (!p) { reviewSelect(null, false); return; }            // 该点已被删除
  if (!REVIEW.card) return;
  const row = rowByNo(p.no) || {};
  const val = k => row[k] != null ? row[k] : (k === "ch" ? p.ch_km : k === "elev" ? p.elev : p[k]);
  for (const [k, inp] of Object.entries(REVIEW.inp)) {
    const s = val(k) == null ? "" : String(val(k));
    if (inp.value === s) continue;
    // 正在输入的不打断；但输入值已落地、随后被系统改写（如沿线重算后的里程）则跟随显示
    if (document.activeElement === inp && inp.value !== String(inp.__applied)) continue;
    inp.value = s;
    inp.__applied = s;
  }
  const nm = row.name || p.name || "";
  REVIEW.card.querySelector(".sp-head").textContent = `断面点 ${p.no}${nm ? " · " + nm : ""}`;
  REVIEW.card.querySelector(".sp-sub").textContent = `里程 ${(+val("ch")).toFixed(2)} km · 高程 ${(+val("elev")).toFixed(1)} m`;
  REVIEW.card.querySelector(".sp-coord").textContent = `${p.xy[0].toFixed(5)}, ${p.xy[1].toFixed(5)}`;
  if (!REVIEW.locXY || REVIEW.locXY[0] !== p.xy[0] || REVIEW.locXY[1] !== p.xy[1]) reviewQueryLoc(p);
  const moved = REVIEW.syncXY && (REVIEW.syncXY[0] !== p.xy[0] || REVIEW.syncXY[1] !== p.xy[1]);
  if (moved && !reviewInView(p.xy)) ML.map.easeTo({ center: p.xy, duration: 600 });   // 改里程后点沿线跳走：跟随，保证点与信息卡可见
  REVIEW.syncXY = p.xy.slice();
}
function reviewSelect(no, fly, status) {
  const p = no != null ? pointByNo(no) : null;
  REVIEW.no = p ? String(p.no) : null;
  if (REVIEW.no != null) REVIEW.last = REVIEW.no;           // 记住核对进度：再次回到地图时接着此点
  for (const [k, mk] of Object.entries(REVIEW.markers)) mk.getElement().firstElementChild.classList.toggle("sel", k === REVIEW.no);
  if (!p) {
    reviewCloseCard();
  } else {
    if (fly) ML.map.flyTo({ center: p.xy, zoom: Math.max(ML.map.getZoom(), 15), speed: 1.3 });
    reviewCard(p);
    reviewQueryLoc(p);
    $("mapStatus").textContent = status || `断面核对：点 ${p.no}——信息卡中可直接修改（图与表即时同步）${S.useCustom ? " · 拖拽该点可移动位置" : ""}`;
  }
  renderReviewBar();
}
/* 进入断面核对：关工作台回地图；给了点编号则飞到该点，否则缩放到整个断面 */
function reviewEnter(no) {
  if (!ML || !ML.map) return;
  if (!reviewOrder().length) return log("请先生成断面，再回到地图核对断面点", "err");
  $("figModal").classList.remove("open");
  if (S.map.mode !== "view") { const v = document.querySelector('input[name=mapmode][value=view]'); if (v) v.click(); }
  REVIEW.on = true;
  setWorkspace("review");
  reviewEnsureLayers();
  SEC_LAYERS.forEach(id => ML.map.setLayoutProperty(id, "visibility", "visible"));
  $("reviewBar").style.display = "flex";
  $("mapStatus").classList.add("under");        // 状态提示让位到浮动条下方
  reviewSyncToolbar();
  reviewUpdateMarkers();
  const has = no != null && pointByNo(no);
  setTimeout(() => {              // 工作台弹窗关闭后再定位
    ML.map.resize();
    if (has) reviewSelect(String(no), true);
    else {
      reviewSelect(null, false); reviewFit();
      $("mapStatus").textContent = "断面核对：单击带编号的断面点查看/修改信息 · 关掉土壤图/DEM 可查看影像地名";
    }
  }, 30);
  log(`已回到地图核对断面点（${reviewOrder().length} 点）`);
}
function reviewExit() {
  if (!REVIEW.on) return;
  REVIEW.on = false; REVIEW.no = null;
  reviewCloseCard();
  for (const k of Object.keys(REVIEW.markers)) { REVIEW.markers[k].remove(); delete REVIEW.markers[k]; }
  if (ML && ML.map) SEC_LAYERS.forEach(id => { if (ML.map.getLayer(id)) ML.map.setLayoutProperty(id, "visibility", "none"); });
  const bar = $("reviewBar");
  if (bar) bar.style.display = "none";
  const hs = $("mapStatus");
  if (hs) hs.classList.remove("under");
  // 侧栏重新出现会改变地图宽度：下一帧再量尺寸
  if ($("app").dataset.ws === "review") { setWorkspace("map"); if (ML && ML.map) setTimeout(() => ML.map.resize(), 0); }
  reviewSyncToolbar();
}
function reviewBackToFigure() {
  const row = REVIEW.no != null ? rowByNo(REVIEW.no) : null;
  openFigModal();                 // 内含 reviewExit
  const tb = document.querySelector('.tab[data-tab="points"]');
  if (tb && !tb.classList.contains("active")) tb.click();
  if (row) { S.__flashRow = row.no; renderPointsTable(); }    // 表格定位高亮该行
}
function reviewRefresh() {
  reviewSyncToolbar();
  if (!REVIEW.on) return;
  reviewUpdateMarkers();
  reviewSyncCard();
}

/* ---------------- 地图工作台（MapLibre + 标准 XYZ 瓦片） ---------------- */
let ML = null;
const emptyFC = () => ({ type: "FeatureCollection", features: [] });
const lineFC = lines => ({ type: "FeatureCollection", features: (lines || []).filter(l => l.length >= 2).map(l => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.map(p => [p[0], p[1]]) } })) });
const ptFC = pts => ({ type: "FeatureCollection", features: (pts || []).map((p, i) => ({ type: "Feature", properties: { name: p[2] || "", idx: i }, geometry: { type: "Point", coordinates: [p[0], p[1]] } })) });

function initMapLibre() {
  if (ML) return ML;
  if (typeof maplibregl === "undefined") { $("mapStatus").textContent = "MapLibre 未加载（vendor 缺失）"; return null; }
  // 天地图栅格（矢量底图 + 中文标注）——参考 cultivated-land-evaluation 项目
  const TDT_TOKEN = "48070a069392d01ec314e6ef03338b99";
  const tdtTiles = (pathSuffix, layerName) => {
    const tiles = [];
    for (let i = 0; i <= 7; i++) {
      tiles.push(`https://t${i}.tianditu.gov.cn/${pathSuffix}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
        `&LAYER=${layerName}&STYLE=default&TILEMATRIXSET=w&TILEMATRIX={z}&TILECOL={x}&TILEROW={y}&FORMAT=tiles&tk=${TDT_TOKEN}`);
    }
    return { type: "raster", tiles, tileSize: 256 };
  };
  const map = new maplibregl.Map({
    container: "mapLibre",
    style: {
      version: 8,
      sources: {
        "tdt-img": tdtTiles("img_w", "img"),
        "tdt-cia": tdtTiles("cia_w", "cia"),
      },
      layers: [
        { id: "bg", type: "background", paint: { "background-color": "#dfe3e8" } },
        { id: "tdt-img-l", type: "raster", source: "tdt-img" },
        { id: "tdt-cia-l", type: "raster", source: "tdt-cia" },
      ],
    },
    attributionControl: false, doubleClickZoom: false, hash: false,
    center: [106.7, 26.6], zoom: 7.5,   // 默认聚焦贵州省（数据载入后 fitBounds）
  });
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), "top-left");
  map.on("load", () => {
    ensureDrawPreviewLayers(map);
    bindMapEvents();
    if (S.map.ov) applyMapData();
  });
  ML = { map, soilGeo: null, demUrl: null };
  return ML;
}

/* ---------------- 土壤图显示数据（大数据） ---------------- */
/* 图斑与顶点都不多的小图：整层一次取全精度（与原先一致）；
   大图按缩放级别分级抽稀——低缩放级别整层取粗几何（容差按图层范围定，整图可见时约半个像素，顶点只剩原数据的百分之几），
   放大后只取视口范围内的图斑并现算细几何。
   二进制传输（文件头 + JSON 头部 + f64 坐标），不再把整层拼成 GeoJSON 文本经 IPC 传给界面解析
   （十万级图斑时文本上 GB，界面卡死）；点击查属性仍由后端按全精度几何精确查询 */
const SOIL_WHOLE_MAX_N = 30000, SOIL_WHOLE_MAX_PTS = 3e6;
const SOILV = { tol: -1, box: null, req: 0, lod0: 40 };   // lod0：本层低缩放级别显示容差（米，装载后由后端带回）
function soilTolM(zoom, lat) {              // 显示容差（米）≈ 半个像素
  const res = 156543.03392 * Math.cos((lat || 26) * Math.PI / 180) / Math.pow(2, zoom);
  return Math.min(SOILV.lod0, Math.max(0.5, res * 0.5));
}
async function soilViewFetch(bbox, tolM) {
  const buf = await invoke("soil_view", { bbox, tolM });
  const u8 = new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const hlen = dv.getUint32(8, true);
  const head = JSON.parse(new TextDecoder().decode(u8.subarray(12, 12 + hlen)));
  const off = 12 + hlen + (8 - (12 + hlen) % 8) % 8;
  const xy = new Float64Array(u8.buffer, u8.byteOffset + off, (u8.byteLength - off) / 8);
  const dict = head.dict, features = new Array(head.n);
  let p = 0;
  for (let i = 0; i < head.n; i++) {
    const g = head.g[i], nP = g[0], polys = new Array(nP);   // g = [多边形数, 各多边形环数…, 各环点数…]
    let r = 1 + nP;
    for (let k = 0; k < nP; k++) {
      const rings = new Array(g[1 + k]);
      for (let j = 0; j < rings.length; j++) {
        const n = g[r++], ring = new Array(n);
        for (let t = 0; t < n; t++) { const q = 2 * (p + t); ring[t] = [xy[q], xy[q + 1]]; }
        p += n; rings[j] = ring;
      }
      polys[k] = rings;
    }
    const a = head.f[i];
    features[i] = { type: "Feature", properties: { no: i, tl: dict[a[0]], yl: dict[a[1]], ts: dict[a[2]], tz: dict[a[3]], admin: dict[a[4]], lith: dict[a[5]], color: dict[a[6]] },
      geometry: nP === 1 ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys } };
  }
  return { fc: { type: "FeatureCollection", features }, count: head.count, bounds: head.bounds, tol: head.tol, lod0: head.lod0 };
}
/* 取当前需要的显示数据；force = 数据换了（整层重取。此时视野还是旧的：大图先整层取粗几何，装完再由 soilViewLive 按新视野补细）。
   返回 null = 现有数据已满足当前视口 */
async function soilViewUpdate(force) {
  const map = ML && ML.map, meta = S.soil.meta;
  if (!map || !meta) return null;
  const small = meta.count <= SOIL_WHOLE_MAX_N && (meta.pts || 0) <= SOIL_WHOLE_MAX_PTS;
  if (force) {
    const r = await soilViewFetch(null, small ? 0 : null);
    SOILV.lod0 = r.lod0; SOILV.tol = r.tol; SOILV.box = null;
    return r;
  }
  if (small) return null;                                                             // 小图已整层取全
  const b = map.getBounds(), tol = soilTolM(map.getZoom(), map.getCenter().lat);
  if (!SOILV.box && tol >= SOILV.tol * 0.75) return null;                             // 整层粗几何对这个缩放级别已够细
  if (SOILV.box && tol >= SOILV.tol && b.getWest() >= SOILV.box[0] && b.getEast() <= SOILV.box[2]
      && b.getSouth() >= SOILV.box[1] && b.getNorth() <= SOILV.box[3]) return null;   // 视口仍在已取范围内
  let bbox = null;
  if (tol < SOILV.lod0 * 0.75) {              // 粗几何不够细时只取视口（外扩 60%：平移一小段不必重取）；够细则回到整层粗几何
    const dx = (b.getEast() - b.getWest()) * 0.6, dy = (b.getNorth() - b.getSouth()) * 0.6;
    bbox = [b.getWest() - dx, Math.max(-85, b.getSouth() - dy), b.getEast() + dx, Math.min(85, b.getNorth() + dy)];
  }
  const r = await soilViewFetch(bbox, tol);
  SOILV.tol = r.tol; SOILV.box = bbox;
  return r;
}
/* 平移 / 缩放后：视口超出已取范围或需要更细的几何时重取（旧数据先留着，不闪）。
   稍等一下再取：连续滚动缩放会连着触发多次，而旧数据还留着，不必每次都算 */
function soilViewLive(now) {
  clearTimeout(SOILV.timer);
  if (now) soilViewFetchLive();
  else SOILV.timer = setTimeout(soilViewFetchLive, 180);
}
async function soilViewFetchLive() {
  const map = ML && ML.map;
  if (!map || S.map.loading || !ML.soilGeo) return;
  const my = ++SOILV.req;
  try {
    const r = await soilViewUpdate(false);
    if (!r || my !== SOILV.req) return;
    ML.soilGeo = r.fc;   // 与地图上的数据保持一致（重建图层时按它重新挂载，否则会退回整层粗几何）
    const src = map.getSource("soil");
    if (src) src.setData(r.fc);
  } catch (e) { log("土壤图显示数据更新失败: " + e, "err"); }
}
async function refreshMap() {
  if (!S.dem.meta) { $("mapStatus").textContent = "请先在「数据」卡片装载 DEM 高程文件"; return; }
  if (S.map.loading) return;
  const ml = initMapLibre();
  if (!ml) return;
  S.map.loading = true;
  let ok = false;   // 装载成功后才按视野补取细几何
  $("mapStatus").textContent = `地图数据准备中${S.soil.meta && S.soil.meta.count > SOIL_WHOLE_MAX_N ? `（土壤图 ${S.soil.meta.count} 图斑，首次需数秒）` : ""}…`;
  try {
    // DEM 单图（高程色带+山体阴影一次合成，GPU 缩放）
    const di = await invoke("get_dem_image");
    const pngBuf = await invoke("get_dem_png");
    if (ml.demUrl) URL.revokeObjectURL(ml.demUrl);
    ml.demUrl = URL.createObjectURL(new Blob([pngBuf instanceof ArrayBuffer ? new Uint8Array(pngBuf) : new Uint8Array(pngBuf)], { type: "image/png" }));
    // 土壤图显示数据（可选：未装载土壤图时仅展示 DEM 山体阴影，仍可画线自由出图）
    const sv = S.soil.meta ? await soilViewUpdate(true) : null;
    ml.soilGeo = sv ? sv.fc : null;
    // 已装载线/点 + 已存自绘（4326，供显示与回退）
    const ovv = await getCustomData();
    const bRef = (sv && sv.bounds) || di.bounds;
    S.map.ov = {
      bounds: bRef,
      demBounds: di.bounds,
      demCorners: Array.isArray(di.corners) && di.corners.length === 4 ? di.corners : null,
      e_range: di.e_range,
      lines: (ovv && ovv.lines) || [],
      points: (ovv && ovv.points) || [],
    };
    S.map.customLine = (ovv && ovv.custom_line) || null;
    S.map.customPts = (ovv && ovv.custom_points) || null;
    if (!S.map.ptsLoaded && S.map.customPts && S.map.customPts.length) {
      const pr = currentProfile();
      if (!pr.drawPts.length && !pr.drawLine.length) {
        S.map.pts = S.map.customPts.map(p => [p[0], p[1], p[2] || ""]);
        syncMapToProfile();
      }
      S.map.ptsLoaded = true;
    }
    const dataKey = (sv ? sv.bounds.join(",") : "nosoil") + "|" + di.e_range.join(",") + "|" + di.bounds.join(",");
    if (ml.__dataKey && ml.__dataKey !== dataKey) {
      S.map.__fitted = false;
      for (const id of ["dem-l", "soil-fill", "soil-line"]) { if (ml.map.getLayer(id)) ml.map.removeLayer(id); }
      for (const src of ["dem", "soil"]) { if (ml.map.getSource(src)) ml.map.removeSource(src); }
    }
    ml.__dataKey = dataKey;
    $("mapEmpty").style.display = "none";
    applyMapData();
    updateElevLegend(di.e_range.map(v => Math.round(v)));
    $("mapStatus").textContent = sv
      ? `地图就绪：土壤 ${sv.count} 图斑（矢量${sv.tol ? " · 按缩放级别抽稀显示" : ""}）· DEM ${di.w}×${di.h}`
      : `地图就绪：纯 DEM ${di.w}×${di.h}（未载土壤图，可直接画断面线自由出图）`;
    // DEM/土壤图装载完成 → 图层列表顶部出现对应图层项（未装载不显示）
    ensureBaseLayerItems();
    buildSidebar();
    ok = true;
  } catch (e) {
    $("mapStatus").textContent = "地图加载失败: " + e;
    log("地图数据失败: " + e, "err");
  } finally {
    S.map.loading = false;
    if (ok) soilViewLive(true);   // 视野已适配到新数据：大图在当前缩放级别需要更细的几何时按视口补取
    log(`地图刷新完成（来源模式：${S.cfg.sourceMode === "import" ? "导入线/点" : "自绘·" + currentProfile().name}）`);
  }
}

/* 已装载线/点 + 已存自绘（4326，由 map_overview 轻量带回） */
async function getCustomData() {
  try {
    return await invoke("map_overview", { gridW: 8 });
  } catch (e) { return null; }
}

function applyMapData() {
  const ml = ML;
  if (!ml || !S.map.ov) return;
  const map = ml.map;
  const st = map.getStyle && map.getStyle();
  if (!st) return;   // 样式未就绪（load 事件里会重调）
  const b = S.map.ov.bounds;
  // ---- 一次性建层（首次） ----
  if (!map.getSource("dem")) {
    if (ml.demUrl) {
      // DEM 四角真实经纬度（高斯投影矩形相对经纬网格略有旋转，用外接框四角会有百米级错位）
      const c = S.map.ov.demCorners || [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]];
      map.addSource("dem", { type: "image", url: ml.demUrl, coordinates: c });
      map.addLayer({ id: "dem-l", type: "raster", source: "dem", paint: { "raster-opacity": 0.92 } });
    }
    if (ml.soilGeo) {
      map.addSource("soil", { type: "geojson", data: ml.soilGeo });
      // 土类着色：后端生成时已按内置色表写入 color 属性（权威、无时序依赖）
      map.addLayer({
        id: "soil-fill", type: "fill", source: "soil",
        paint: { "fill-color": ["coalesce", ["get", "color"], "#c8b89a"], "fill-opacity": 0.62 },
      });
      map.addLayer({
        id: "soil-line", type: "line", source: "soil",
        paint: { "line-color": "#4a4438", "line-width": 0.6, "line-opacity": 0.5 },
      });
    }
    // 测距层（工具层，不入图层列表）；换数据重建时仅移除 dem/soil 层，测距层仍在——已存在则不重复添加
    // （否则 addSource 抛 "Source meas-line already exists"，新土壤图载入中断、视野不跳转）
    if (!map.getSource("meas-line")) {
      map.addSource("meas-line", { type: "geojson", data: emptyFC() });
      map.addLayer({ id: "meas-line", type: "line", source: "meas-line", paint: { "line-color": "#e67e22", "line-width": 2.2, "line-dasharray": [2, 1.6] } });
      map.addSource("meas-prev", { type: "geojson", data: emptyFC() });
      map.addLayer({ id: "meas-prev", type: "line", source: "meas-prev", paint: { "line-color": "#e67e22", "line-width": 1.4, "line-dasharray": [1.5, 2], "line-opacity": 0.7 } });
      map.addSource("meas-pts", { type: "geojson", data: emptyFC() });
      map.addLayer({ id: "meas-pts", type: "circle", source: "meas-pts", paint: { "circle-radius": 4, "circle-color": "#fff", "circle-stroke-color": "#e67e22", "circle-stroke-width": 2 } });
    }
    // 动态图层（自绘断面/导入套）：源 id 与层 id 同名（pl-{pid}/pp-{pid}/il-{id}/ip-{id}）
    initLayerList();
    for (const it of S.layerList) {
      if (it.kind === "prof" || it.kind === "imp") ensureDynamicSource(it);
    }
    bindSoilClick(map);
  } else {
    // 数据更新（换数据）：同步更新 soil 与 dem 源；若此前纯 DEM 模式，现补载了土壤图则补建 soil 层
    if (ml.soilGeo) {
      if (map.getSource("soil")) map.getSource("soil").setData(ml.soilGeo);
      else {
        map.addSource("soil", { type: "geojson", data: ml.soilGeo });
        map.addLayer({ id: "soil-fill", type: "fill", source: "soil", paint: { "fill-color": ["coalesce", ["get", "color"], "#c8b89a"], "fill-opacity": 0.62 } });
        map.addLayer({ id: "soil-line", type: "line", source: "soil", paint: { "line-color": "#4a4438", "line-width": 0.6, "line-opacity": 0.5 } });
        bindSoilClick(map);
      }
    }
    const demSrc = map.getSource("dem");
    if (ml.demUrl && demSrc && demSrc.updateImage) {
      const c2 = S.map.ov.demCorners || [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]];
      try { demSrc.updateImage({ url: ml.demUrl, coordinates: c2 }); } catch (_) {}
    }
  }
  if (!S.map.__fitted) {
    const d = S.map.ov.demBounds || b;   // 首次视野取土壤图与 DEM 的并集，两者都不被裁掉
    map.fitBounds([[Math.min(b[0], d[0]), Math.min(b[1], d[1])], [Math.max(b[2], d[2]), Math.max(b[3], d[3])]], { padding: 24, duration: 0 });
    S.map.__fitted = true;
  }
  updateDrawSources();
  bindProfilePtEvents();
  ensureDrawPreviewLayers(map);
  applyLayerOrder();   // 列表顶 = 地图顶层（QGIS 惯例）
  for (const it of (S.layerList || [])) {
    if (it.visible === false && typeof setLayerVisible === "function") setLayerVisible(it, false);
  }
}
/* 地图实时绘制反馈层：画线首点与顶点标记（draw-verts/draw-vert0）、橡皮筋虚线（draw-prev）、布点吸附预览点（draw-snap） */
function ensureDrawPreviewLayers(map) {
  if (!map || !map.getStyle || !map.getStyle()) return;
  if (!map.getSource("draw-prev")) {
    map.addSource("draw-prev", { type: "geojson", data: emptyFC() });
    map.addLayer({ id: "draw-prev", type: "line", source: "draw-prev", paint: { "line-color": "#d97706", "line-width": 2, "line-dasharray": [3, 2], "line-opacity": 0.9 } });
  }
  if (!map.getSource("draw-verts")) {
    map.addSource("draw-verts", { type: "geojson", data: emptyFC() });
    map.addLayer({ id: "draw-verts", type: "circle", source: "draw-verts", paint: { "circle-radius": 5, "circle-color": "#ffffff", "circle-stroke-color": "#d97706", "circle-stroke-width": 2.2 } });
  }
  if (!map.getSource("draw-vert0")) {
    map.addSource("draw-vert0", { type: "geojson", data: emptyFC() });
    map.addLayer({ id: "draw-vert0", type: "circle", source: "draw-vert0", paint: { "circle-radius": 9.5, "circle-color": "rgba(217,119,6,0.18)", "circle-stroke-color": "#d97706", "circle-stroke-width": 1.6 } });
  }
  if (!map.getSource("draw-snap")) {
    map.addSource("draw-snap", { type: "geojson", data: emptyFC() });
    map.addLayer({ id: "draw-snap", type: "circle", source: "draw-snap", paint: { "circle-radius": 6.5, "circle-color": "#ea580c", "circle-opacity": 0.88, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
  }
}
function kmAlongLine(line, pt) {
  if (!line || line.length < 2 || !pt) return 0;
  let bestD = Infinity, bestCh = 0, acc = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1], dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / len2));
    const px = ax + t * dx, py = ay + t * dy;
    const d = (pt[0] - px) ** 2 + (pt[1] - py) ** 2;
    const segM = havM(line[i], line[i + 1]);
    if (d < bestD) { bestD = d; bestCh = acc + segM * t; }
    acc += segM;
  }
  return bestCh / 1000;
}
function updateDrawPreview(hoverLngLat) {
  const map = ML && ML.map;
  if (!map || !map.getSource) return;
  ensureDrawPreviewLayers(map);
  const set = (id, d) => { const s = map.getSource(id); if (s) s.setData(d); };
  if (S.map.mode === "line") {
    const pts = S.map.draw || [];
    set("draw-verts", ptFC(pts));
    set("draw-vert0", pts.length ? ptFC([pts[0]]) : emptyFC());
    set("draw-prev", (S.map.drawing && pts.length && hoverLngLat) ? lineFC([[pts[pts.length - 1], hoverLngLat]]) : emptyFC());
    set("draw-snap", emptyFC());
  } else if (S.map.mode === "point") {
    set("draw-verts", emptyFC()); set("draw-vert0", emptyFC()); set("draw-prev", emptyFC());
    const line = currentProfile().drawLine;
    const sn = (hoverLngLat && line && line.length >= 2) ? snapToLine(hoverLngLat[0], hoverLngLat[1], line) : null;
    set("draw-snap", sn ? ptFC([sn]) : emptyFC());
    if (sn) {
      const km = kmAlongLine(line, sn);
      $("mapStatus").textContent = `布点预览：距起点 ${km.toFixed(2)} km · 单击落点（已吸附沿线）`;
    }
  } else {
    set("draw-verts", emptyFC()); set("draw-vert0", emptyFC()); set("draw-prev", emptyFC()); set("draw-snap", emptyFC());
  }
}
/* 由里程在断面线上定位坐标（线性链里程累加），异步提取高程/土类填充表格行 */
async function autoFillRowFromChainage(rowIdx, km) {
  // 当前断面线：自绘模式取断面线；导入模式取所选线套的第 lineIndex 条
  const imp = S.useCustom ? null : S.imports.find(x => x.id === S.genLineId);
  const line = S.useCustom ? currentProfile().drawLine : ((imp && imp.lines && imp.lines[S.cfg.lineIndex || 0]) || null);
  if (!line || line.length < 2) return;
  const segs = [];
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const d = havM(line[i], line[i + 1]);   // 球面距离：与后端投影里程一致（度差×111320 会忽略纬度收缩）
    segs.push({ a: line[i], b: line[i + 1], len: d });
    total += d;
  }
  // 表格里程即图面水平距离（左端为 0）：断面翻转时图面左端是线的终点，须换算回沿线的里程
  const [lng, lat] = pointAtKm(line, S.result && S.result.flip ? lineLenKm(line) - km : km);
  const rowRef = S.table[rowIdx];
  if (!rowRef) return;
  // 坐标同步：把该行对应的断面点移动到线上里程处（自绘模式里程由坐标投影决定，
  // 只改表格 ch 不动坐标会导致点始终停在原位——新增点默认 0km 处的根因）
  if (S.useCustom) {
    const pr = currentProfile();
    if (pr && rowRef) {
      const noIdx = Number(rowRef.no) - 1;
      let idx = (Number.isInteger(noIdx) && noIdx >= 0 && noIdx < pr.drawPts.length) ? noIdx : -1;
      if (idx < 0) {
        const num = String(rowRef.no).replace(/^(地点|点)/, "");
        idx = pr.drawPts.findIndex(p => {
          const pn = String(p[2] || "").replace(/^(地点|点)/, "");
          return pn === num || (rowRef.name && p[2] === rowRef.name);
        });
      }
      if (idx >= 0) {
        pr.drawPts[idx] = [lng, lat, pr.drawPts[idx][2]];
        S.map.pts = pr.drawPts.slice();
        updateDrawSources();
        commitCustomPoints().then(() => computeDebounced());
      }
    }
  }
  try {
    const q = await invoke("soil_query", { x: lng, y: lat, epsg: 4326 });
    if (!S.table.includes(rowRef)) return;
    if (q.elev != null) rowRef.elev = +q.elev.toFixed(1);
    if (q.tl || q.yl || q.ts || q.tz) {
      if (q.tl) rowRef.tl = q.tl;
      if (q.yl) rowRef.yl = q.yl;
      if (q.ts) rowRef.ts = q.ts;
      if (q.tz) rowRef.tz = q.tz;
      rowRef.code = ""; rowRef.codeManual = false;
    }
    if (q.admin) rowRef.admin = q.admin;
    if (q.lith) rowRef.lith = q.lith;
    if (q.geo) rowRef.geo = q.geo;
    rowRef.name = rowRef.name || ("里程" + km + "km点");
    renderPointsTable();
    reviewRefresh();   // 位置变了：信息卡里的图斑/里程随之刷新
    if (!S.useCustom) computeDebounced();
    else if (S.result) renderFigure(S.result);
  } catch (e) { /* 查询失败静默 */ }
}

/* ---------------- 地图测距（📏 模式） ---------------- */
S.measure = { pts: [], done: false };
const lineLenKm = (pts) => { let d = 0; for (let i = 1; i < pts.length; i++) d += havM(pts[i - 1], pts[i]); return d / 1000; };
/* 线上指定里程（km）处的坐标（球面累计+段内插值）；越界钳制到端点 */
function pointAtKm(line, km) {
  if (!line || line.length < 2) return line && line[0] ? line[0].slice() : [0, 0];
  let target = Math.max(0, Math.min(km * 1000, lineLenKm(line) * 1000)), cur = 0;
  for (let i = 1; i < line.length; i++) {
    const d = havM(line[i - 1], line[i]);
    if (cur + d >= target) {
      const t = (target - cur) / Math.max(d, 1e-9);
      return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
    }
    cur += d;
  }
  return line[line.length - 1].slice();
}
/* 沿折线累计里程裁取 [chA, chB] 米区间子线（端点线性插值）——删端点后缩短断面线用 */
function trimLineToCh(line, chA, chB) {
  const out = [];
  let acc = 0;
  const at = (p, q, d0, d1, ch) => {
    const t = Math.min(1, Math.max(0, (ch - d0) / Math.max(d1 - d0, 1e-9)));
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  };
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i];
    const d = havM(p, q), a0 = acc, a1 = acc + d;
    if (a1 >= chA && a0 <= chB) {
      const lo = Math.max(a0, chA), hi = Math.min(a1, chB);
      if (lo > a0) out.push(at(p, q, a0, a1, lo)); else if (!out.length || out[out.length - 1] !== p) out.push(p);
      if (hi < a1) out.push(at(p, q, a0, a1, hi)); else out.push(q);
    }
    acc = a1;
  }
  return out.length >= 2 ? out : line.slice();
}
/* 两点间地表距离（米）：按 CGCS2000 椭球的子午圈/卯酉圈曲率半径分别换算纬向、经向差，
 * 与后端高斯投影里程一致。此前用球面公式（R≈6371 km），25°N 的南北向距离偏大约 0.38%——
 * 表里填里程 12 km，重算后会变成 11.955 km */
const havM = (a, b) => {
  const rad = Math.PI / 180, A = 6378137, E2 = 0.0066943800229;   // CGCS2000 长半轴 / 第一偏心率平方
  const pm = (a[1] + b[1]) / 2 * rad, w = 1 - E2 * Math.sin(pm) ** 2;
  const dy = A * (1 - E2) / (w * Math.sqrt(w)) * (b[1] - a[1]) * rad;          // 子午圈曲率半径 × Δφ
  const dx = A / Math.sqrt(w) * Math.cos(pm) * (b[0] - a[0]) * rad;            // 卯酉圈曲率半径 × cosφ × Δλ
  return Math.hypot(dx, dy);
};
const measureTotal = () => S.measure.pts.slice(1).reduce((a, p, i) => a + havM(S.measure.pts[i], p), 0);
function updateMeasureLayers(hoverPt) {
  const ml = ML;
  if (!ml || !ml.map.getSource) return;
  const map = ml.map;
  const set = (id, d) => { const s = map.getSource(id); if (s) s.setData(d); };
  set("meas-line", lineFC([S.measure.pts.map(p => [p[0], p[1]])]));
  set("meas-pts", ptFC(S.measure.pts));
  const last = S.measure.pts[S.measure.pts.length - 1];
  set("meas-prev", (!S.measure.done && last && hoverPt) ? lineFC([[[last[0], last[1]], hoverPt]]) : lineFC([]));
}
function updateMeasureBar() {
  const bar = $("measureBar");
  if (!bar) return;
  const n = S.measure.pts.length;
  if (!n) { bar.style.display = "none"; return; }
  const total = measureTotal();
  const txt = total >= 1000 ? (total / 1000).toFixed(2) + " km" : total.toFixed(0) + " m";
  bar.style.display = "";
  bar.innerHTML = `<b>${ic("ruler", "sm")} ${txt}</b><span class="mb-sub">${n} 点${S.measure.done ? " · 已完成" : " · 双击结束"}</span>` +
    (S.measure.done ? "" : `<button type="button" class="btn tiny" id="mbDone">完成</button>`) +
    `<button type="button" class="btn icon tiny ghost danger" id="mbClear" title="清除测距">${ic("x", "sm")}</button>`;
  const d = $("mbDone"); if (d) d.onclick = () => { S.measure.done = true; updateMeasureLayers(); updateMeasureBar(); };
  const c = $("mbClear"); if (c) c.onclick = () => {
    S.measure.pts = []; S.measure.done = false;
    updateMeasureLayers(); updateMeasureBar();
    $("mapStatus").textContent = "测距已清除";
  };
}
/* 点到折线最近点（球面近似：小范围平面） */
function snapToLine(lng, lat, line) {
  if (!line || line.length < 2) return null;
  let best = null, bestD = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    let t = ((lng - ax) * dx + (lat - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx, py = ay + t * dy;
    const d = (lng - px) ** 2 + (lat - py) ** 2;
    if (d < bestD) { bestD = d; best = [px, py]; }
  }
  return best;
}
/* 沿线等距布点（按距离间隔；点数=按步长取整） */
function placePointsAlongLine(intervalKm) {
  const line = currentProfile().drawLine;
  if (line.length < 2) return log("请先绘制断面线", "err");
  const segs = [];
  let total = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const d = havM(line[i], line[i + 1]);   // 球面距离：与后端投影里程一致（度差×111320 会忽略纬度收缩）
    segs.push({ a: line[i], b: line[i + 1], len: d });
    total += d;
  }
  // 等分含首尾：间隔按线长均分微调，首点=0、末点=线终点（避免尾段不满一格造成端部断档）
  const stepReq = Math.max(0.05, intervalKm) * 1000;
  const n = Math.max(1, Math.round(total / stepReq));
  const step = total / n;
  const pts = [];
  let acc = 0, si = 0, cur = 0;
  for (let k = 0; k <= n; k++) {
    const target = Math.min(k * step, total);
    while (si < segs.length - 1 && cur + segs[si].len < target) { cur += segs[si].len; si++; }
    const seg = segs[si];
    const remain = target - cur;
    const t = Math.max(0, Math.min(1, remain / (seg.len || 1)));
    pts.push([seg.a[0] + (seg.b[0] - seg.a[0]) * t, seg.a[1] + (seg.b[1] - seg.a[1]) * t]);
    acc += step;
  }
  currentProfile().drawPts = pts.map((p, i) => [p[0], p[1], "地点" + (i + 1)]);
  syncProfileToMap();
  updateDrawSources();
  updateProfileStat();
  refreshCustomSync();   // 已生成断面后自动重算，表格与图同步新增点
  log(`已沿断面线等距生成 ${pts.length} 个点（间隔 ${intervalKm} km）`);
  return pts;
}
/* 按沿线真实土壤图斑变化智能布点：扫描 soil_strip，过滤细碎噪音段后在各代表性土种带中点布点 */
async function smartPlacePoints(recomputeNow = true) {
  const pr = currentProfile(), line = pr ? pr.drawLine : [];
  if (!line || line.length < 2) return log("请先绘制断面线", "err");
  if (!S.soil.meta || !S.dem.meta) return log("请先装载土壤图与 DEM", "err");
  let strip = null, flipped = false, totalKm = lineLenKm(line);
  try {
    await invoke("set_custom_line", { pts: line, epsg: 4326 });
    await invoke("set_custom_points", { pts: [line[0], line[line.length - 1]], names: ["起", "止"], epsg: 4326 });
    const tmp = await invoke("compute_section", { req: Object.assign(buildReq(), { use_custom: true, points_override: [] }) });
    strip = tmp.soil_strip || [];
    flipped = !!tmp.flip;
    totalKm = tmp.total_km || totalKm;
  } catch (e) { return log("智能布点扫描失败: " + e, "err"); }
  if (!strip.length) return log("沿线未命中土壤图斑，无法智能布点", "err");
  // 过滤过窄碎斑（< max(3% 线长, 0.15 km)），合并相邻相同土种；若仍超过 16 段则逐次吸收最窄段
  const minW = Math.max(totalKm * 0.03, 0.15);
  let runs = strip.filter(r => (r.tz || r.tl) && (r.b_km - r.a_km) >= minW * 0.6).map(r => ({ a: r.a_km, b: r.b_km, tz: r.tz || r.tl }));
  if (!runs.length) runs = strip.map(r => ({ a: r.a_km, b: r.b_km, tz: r.tz || r.tl }));
  const mergeAdj = arr => {
    const out = [];
    arr.forEach(r => { if (out.length && out[out.length - 1].tz === r.tz) out[out.length - 1].b = r.b; else out.push({ ...r }); });
    return out;
  };
  runs = mergeAdj(runs);
  while (runs.length > 16) {
    let mi = 0, mw = Infinity;
    runs.forEach((r, i) => { const w = r.b - r.a; if (w < mw) { mw = w; mi = i; } });
    if (mi > 0) runs[mi - 1].b = runs[mi].b; else if (runs.length > 1) runs[1].a = runs[0].a;
    runs.splice(mi, 1);
    runs = mergeAdj(runs);
  }
  const snap = snapshotState();
  const lenLine = lineLenKm(line);
  const pts = runs.map((r, i) => {
    const mid = (r.a + r.b) / 2;
    const lineKm = flipped ? Math.max(0, Math.min(lenLine, lenLine - mid)) : Math.max(0, Math.min(lenLine, mid));
    const xy = pointAtKm(line, lineKm);
    return [xy[0], xy[1], "地点" + (i + 1)];
  });
  pr.drawPts = pts;
  S.cfg.sourceMode = "draw";
  S.useCustom = true;
  S.cfg.boundsOverride = null;
  S.table = [];
  syncProfileToMap();
  updateDrawSources();
  updateProfileStat();
  pushUndo(snap);
  try { await commitCustomPoints(); } catch (e) { log("点提交失败: " + e, "err"); }
  if (recomputeNow || S.result) await compute(true);
  log(`已按沿线真实土种变化智能布设 ${pts.length} 个断面点（从 ${strip.length} 个原始图斑段提炼）`);
  return pts;
}

/* 自绘点集全量提交后端：重算/表格同步以最新点为基准（删点不复活、加点即时生效） */
async function commitCustomPoints() {
  const pr = currentProfile();
  return invoke("set_custom_points", {
    pts: pr.drawPts.map(p => [p[0], p[1]]),
    names: pr.drawPts.map(p => p[2] || ""),
    epsg: 4326,
  });
}
/* 断面点拖拽结束：提交后端重算；断面核对中随即选中该点——新位置落在哪个图斑、高程多少立刻可见 */
function dragCommitPt(idx) {
  refreshCustomSync();   // 已生成断面后：移动点提交并重算，表格里程/图同步
  const no = String(idx + 1);           // 自绘点编号 = 序号 + 1
  const pt = S.map.pts[idx];
  const rp = pointByNo(no);
  if (rp && pt) rp.xy = [pt[0], pt[1]];   // 重算返回前先按新位置选中，图斑查询即落在新位置
  const done = `点 ${no} 已移动（吸附沿线）——断面图与表格已同步更新`;
  if (REVIEW.on) reviewSelect(no, false, `断面核对：${done} · 信息卡中可直接修改`);
  else $("mapStatus").textContent = done;
}

/* 地图侧 增/删/移 点 后调用：提交后端并重算，断面图与表格自动跟随 */
function refreshCustomSync() {
  if (!S.result || !S.useCustom) return;
  commitCustomPoints().then(() => computeDebounced()).catch(e => log("点同步失败: " + e, "err"));
}

function updateDrawSources() {
  const ml = ML;
  if (!ml || !ml.map.getSource) return;
  const map = ml.map;
  const setD = (id, d) => { const src = map.getSource(id); if (src) src.setData(d); };
  // 每个自绘断面独立源（pl-{id} 线 / pp-{id} 点），多套并存互不覆盖
  for (const pr of S.profiles) {
    setD("pl-" + pr.id, lineFC([pr.drawLine]));
    setD("pp-" + pr.id, ptFC(pr.drawPts.map(p => [p[0], p[1], p[2] || ""])));
  }
  // 每个导入套独立源
  for (const im of S.imports) {
    if (im.kind === "line") setD("il-" + im.id, lineFC(im.lines || []));
    else setD("ip-" + im.id, ptFC(im.points || []));
  }
}
/* 断面点编辑交互（选择/拖拽/删除）：绑定所有 pp-* 层，仅当前断面可编辑 */
function bindProfilePtEvents() {
  const ml = ML;
  if (!ml || !ml.map) return;
  const map = ml.map;
  const canvas = map.getCanvas();
  map.__ppBound = map.__ppBound || new Set();
  for (const pr of S.profiles) {
    const lid = "pp-" + pr.id;
    if (map.__ppBound.has(lid) || !map.getLayer(lid)) continue;
    map.__ppBound.add(lid);
    map.on("click", lid, e => {
      if (S.map.mode !== "view" || pr.id !== S.activeProfile) return;
      const f = e.features && e.features[0];
      window.__selPt = (f && typeof f.properties.idx === "number") ? f.properties.idx : -1;
      $("mapStatus").textContent = window.__selPt >= 0 ? `已选中点${window.__selPt + 1}：Del 删除 · 拖拽移动` : "";
    });
    map.on("mousedown", lid, e => {
      if (S.map.mode !== "view" || pr.id !== S.activeProfile) return;
      const f = e.features && e.features[0];
      window.__selPt = (f && typeof f.properties.idx === "number") ? f.properties.idx : -1;
      window.__dragPt = { lng: e.lngLat.lng, lat: e.lngLat.lat, moved: false };
      map.dragPan.disable();   // 拖点期间暂停地图平移：否则地图随鼠标一起平移，松手时点仍在原地
    });
    // 浏览模式悬停断面点显示「可抓取」光标
    map.on("mouseenter", lid, () => { if (S.map.mode === "view" && pr.id === S.activeProfile) canvas.style.cursor = "grab"; });
    map.on("mouseleave", lid, () => { if (!window.__dragPt && S.map.mode === "view") canvas.style.cursor = ""; });
  }
}
function updateElevLegend(er) {
  const el2 = $("elevLegend");
  if (!el2) return;
  const RAMP = ["#265c3a", "#5c8c3e", "#a8ba5a", "#d6c476", "#b08a5a", "#ded6c6"];
  el2.style.display = "block";
  // 色段竖排 高→低（米白→深绿）：高值标注置顶、低值标注置底，与色带方向对应
  el2.innerHTML = `<div class="el-title">高程</div><div class="el-max">${er[1]} m</div>`
    + RAMP.slice().reverse().map(c => `<div class="el-seg" style="background:${c}"></div>`).join("")
    + `<div class="el-min">${er[0]} m</div>`;
}
/* 点击图斑：属性直读（随要素）+ DEM 高程补充查询 */
function bindSoilClick(map) {
  if (!map.getLayer("soil-fill") || map.__soilClickBound) return;
  map.__soilClickBound = true;
  map.on("click", "soil-fill", e => {
    // 识别为显式模式：仅在「🔍 识别」下点击弹出属性，浏览/画线/布点不干扰
    if (S.map.mode !== "identify") return;
    const p = (e.features && e.features[0] && e.features[0].properties) || {};
    const { lng, lat } = e.lngLat;
    const row = (k, v) => v ? `<div class="mi-row"><span>${k}</span><b>${esc(String(v))}</b></div>` : "";
    const html = `<div class="mi-head">图斑属性</div>`
      + row("土类", p.tl) + row("亚类", p.yl) + row("土属", p.ts) + row("土种", p.tz)
      + row("行政区", p.admin)
      + `<div class="mi-coord">${lng.toFixed(5)}, ${lat.toFixed(5)}</div>`;
    const pop = new maplibregl.Popup({ maxWidth: "240px", closeButton: true }).setLngLat(e.lngLat).setHTML(html).addTo(map);
    invoke("soil_query", { x: lng, y: lat, epsg: 4326 }).then(r => {
      if (r.elev != null) {
        const el = pop.getElement() && pop.getElement().querySelector(".mi-coord");
        if (el) el.insertAdjacentHTML("beforebegin", row("高程", r.elev.toFixed(1) + " m"));
      }
    }).catch(() => {});
  });
  // 悬停手型也仅在识别模式
  map.on("mouseenter", "soil-fill", () => { if (S.map.mode === "identify") map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", "soil-fill", () => { if (S.map.mode === "identify") map.getCanvas().style.cursor = ""; });
}

function bindMapEvents() {
  const ml = ML;
  if (!ml || ml.__bound) return;
  ml.__bound = true;
  const map = ml.map;
  map.on("moveend", () => soilViewLive());   // 平移 / 缩放后按视口补取土壤图显示数据（大数据）
  const canvas = map.getCanvas();
  map.on("click", e => {
    if (!ml.__clickLogged) { ml.__clickLogged = true; log(`地图点击（模式：${S.map.mode}）`); }
    const impTip = S.cfg.sourceMode === "import" ? " ｜ 当前用导入的线、点生成；要用这条线请在「生成断面图」对话框里选它" : "";
    if (S.map.mode === "line") {
      S.map.draw.push([e.lngLat.lng, e.lngLat.lat]);
      S.map.drawing = true;
      S.map.drawHist.push(S.map.draw.slice(0, -1));
      syncMapToProfile();
      ensureProfileLayerItem(currentProfile());   // 首次绘制时创建断面图层项（顶部）
      $("mapStatus").textContent = `「${currentProfile().name}」断面线：${S.map.draw.length} 个顶点（双击结束 · Ctrl+Z 撤销）${impTip}`;
      updateDrawSources();
      updateDrawPreview([e.lngLat.lng, e.lngLat.lat]);
    } else if (S.map.mode === "point") {
      // 布点吸附：点必须落在断面线上（取线最近点）
      const line = currentProfile().drawLine;
      const snapPt = snapToLine(e.lngLat.lng, e.lngLat.lat, line);
      if (!snapPt) {
        $("mapStatus").textContent = `请先画好断面线，再沿线布点`;
        return;
      }
      S.map.pts.push([snapPt[0], snapPt[1], "地点" + (S.map.pts.length + 1)]);
      S.map.ptsHist.push(S.map.pts.slice(0, -1));
      syncMapToProfile();
      ensureProfileLayerItem(currentProfile());
      updateProfileStat();
      $("mapStatus").textContent = `「${currentProfile().name}」已布 ${S.map.pts.length} 个点（已吸附沿线 · Ctrl+Z 撤销）${impTip}`;
      updateDrawSources();
      refreshCustomSync();   // 已生成断面后：提交新点并重算，表格新增行 + 图新增点
    } else if (S.map.mode === "measure") {
      if (S.measure.done) { S.measure.pts = []; S.measure.done = false; }   // 重新开始新一段测距
      S.measure.pts.push([e.lngLat.lng, e.lngLat.lat]);
      updateMeasureLayers();
      updateMeasureBar();
    }
  });
  map.on("dblclick", () => {
    if (S.map.mode === "measure") {
      const p = S.measure.pts;
      const last2 = p[p.length - 1], prev = p[p.length - 2];
      if (p.length >= 2 && last2 && prev && last2[0] === prev[0] && last2[1] === prev[1]) p.pop();  // 双击重复点
      S.measure.done = true;
      updateMeasureLayers();
      updateMeasureBar();
      return;
    }
    if (S.map.mode === "line" && S.map.drawing) {
      const d = S.map.draw;
      if (d.length >= 2 && Math.hypot(d[d.length - 1][0] - d[d.length - 2][0], d[d.length - 1][1] - d[d.length - 2][1]) < 1e-7) d.pop();
      S.map.drawing = false;
      const n = S.map.draw.length;
      const len = lineLenKm(S.map.draw) * 1000;   // 与断面里程同一口径（椭球距离）
      $("mapStatus").textContent = n < 2 ? "顶点不足 2 个，请继续绘制" : `「${currentProfile().name}」断面线完成：${n} 顶点 · ${(len / 1000).toFixed(2)} km，可布点或点「完成」保存`;
      syncMapToProfile();
      updateDrawSources();
      updateDrawPreview(null);
      updateProfileStat();
    }
  });
  // 布点管理：view 模式点击断面点选中 → Del 删除；拖拽移动（吸附沿线）。
  // 选中/按下由 bindProfilePtEvents 写入 window.__selPt / window.__dragPt（按 pp-{pid} 层）
  window.__selPt = -1;
  document.addEventListener("keydown", e => {
    // 仅在地图浏览模式且无弹窗、非输入焦点时响应 Delete 删点
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (S.__ws !== "map" || S.map.mode !== "view" || document.querySelector(".ov")) return;
    if (e.key === "Delete" && window.__selPt >= 0 && S.map.pts[window.__selPt]) {
      const delIdx = window.__selPt;
      const snap = snapshotState();
      S.map.pts.splice(delIdx, 1);
      window.__selPt = -1;
      // 同步移除并重排自绘表格行，避免后续点 manual 属性错位
      if (S.useCustom && Array.isArray(S.table) && S.table.length) {
        const delNo = delIdx + 1;
        S.table = S.table.filter(r => Number(r.no) !== delNo);
        S.table.forEach(r => { const n = Number(r.no); if (Number.isInteger(n) && n > delNo) r.no = n - 1; });
      }
      pushUndo(snap);
      syncMapToProfile();
      updateDrawSources();
      refreshCustomSync();   // 已生成断面后：提交删减点集并重算，表格与图同步删除
      $("mapStatus").textContent = "已删除所选点";
    }
  });
  map.on("mousemove", e => {
    // 按住点拖出地图后松开时收不到 mouseup：按「已无按键按下」收尾（提交已预览的位置）并恢复地图平移
    if (window.__dragPt && e.originalEvent && !e.originalEvent.buttons) {
      const idx = window.__selPt, moved = window.__dragPt.moved;
      window.__dragPt = null; map.dragPan.enable();
      if (moved && idx >= 0 && S.map.pts[idx]) dragCommitPt(idx);
      return;
    }
    if (window.__dragPt && Math.hypot(e.lngLat.lng - window.__dragPt.lng, e.lngLat.lat - window.__dragPt.lat) > 0.0002) window.__dragPt.moved = true;
    if (window.__dragPt && window.__dragPt.moved && window.__selPt >= 0 && S.map.pts[window.__selPt]) {
      // 实时预览：点沿线跟随鼠标（吸附到断面线），松手才提交重算
      const sn = snapToLine(e.lngLat.lng, e.lngLat.lat, currentProfile().drawLine);
      if (sn) {
        S.map.pts[window.__selPt] = [sn[0], sn[1], S.map.pts[window.__selPt][2]];
        syncMapToProfile();
        updateDrawSources();
        map.getCanvas().style.cursor = "grabbing";
        const mk = REVIEW.markers[String(window.__selPt + 1)];   // 自绘点编号 = 序号 + 1：编号标记同步跟随
        if (REVIEW.on && mk) mk.setLngLat(sn);
      }
    }
    if (S.map.mode === "line" && S.map.drawing && S.map.draw.length) {
      const cur = [e.lngLat.lng, e.lngLat.lat];
      updateDrawPreview(cur);
      const baseKm = lineLenKm(S.map.draw), segKm = havM(S.map.draw[S.map.draw.length - 1], cur) / 1000;
      $("mapStatus").textContent = `「${currentProfile().name}」已绘 ${baseKm.toFixed(2)} km · 当前段 +${segKm.toFixed(2)} km（总 ${(baseKm + segKm).toFixed(2)} km · 双击结束）`;
    } else if (S.map.mode === "point" && !window.__dragPt) {
      updateDrawPreview([e.lngLat.lng, e.lngLat.lat]);
    }
    if (S.map.mode === "measure" && S.measure.pts.length && !S.measure.done) {
      updateMeasureLayers([e.lngLat.lng, e.lngLat.lat]);   // 预览段实时跟随
      updateMeasureBar();
    }
  });
  map.on("mouseup", () => {
    const idx = window.__selPt, moved = window.__dragPt && window.__dragPt.moved;
    const wasDrag = !!window.__dragPt;
    window.__dragPt = null;
    if (!wasDrag) return;
    map.dragPan.enable();
    canvas.style.cursor = "grab";
    if (moved && idx >= 0 && S.map.pts[idx]) dragCommitPt(idx);
  });
  document.querySelectorAll('input[name=mapmode]').forEach(r => r.onchange = () => {
    applyMapMode();
    if (S.map.mode !== "line") S.map.drawing = false;
    $("mapStatus").textContent = S.map.mode === "line"
      ? "单击加顶点，双击结束"
      : (S.map.mode === "point" ? "单击布点（建议沿线）"
        : (S.map.mode === "identify" ? "识别模式：单击图斑查看土类/土种/高程属性"
          : (S.map.mode === "measure" ? "测距模式：依次单击落点，双击结束（球面距离）"
            : "浏览模式：滚轮缩放 · 拖动平移")));
    if (S.map.mode !== "measure") updateMeasureLayers();   // 切走时清预览线（保留结果）
  });
  $("btnMapFit").onclick = () => {
    if (S.map.ov) map.fitBounds([[S.map.ov.bounds[0], S.map.ov.bounds[1]], [S.map.ov.bounds[2], S.map.ov.bounds[3]]], { padding: 24 });
  };
  // 清空当前断面的绘制：不可撤销 → 确认框说清后果（入口在工具条「更多」里）
  const clearDrawing = async () => {
    const pr = currentProfile();
    if (!pr.drawLine.length && !pr.drawPts.length) return log(`断面「${pr.name}」没有可清空的绘制`);
    if (!await uiConfirm({ title: `清空断面「${pr.name}」的绘制？`, body: `<p>断面线（${pr.drawLine.length} 顶点）和 ${pr.drawPts.length} 个断面点会一起清空，无法撤销；需要保留请先导出。</p>`, ok: "清空", danger: true })) return;
    // 先清当前断面（否则 sync 会回写）
    pr.drawLine = []; pr.drawPts = [];
    S.map.draw = []; S.map.pts = []; S.map.drawing = false; S.map.ptsLoaded = false; S.map.drawHist = []; S.map.ptsHist = [];
    S.map.customLine = null; S.map.customPts = null;
    S.useCustom = false;
    const ub = $("useCustomBadge"); if (ub) ub.style.display = "none";
    try { await invoke("clear_custom"); } catch (e) {}
    log(`已清空断面「${pr.name}」的绘制`);
    updateDrawSources();
    buildSidebar();
  };
  // 工具条「更多」：不常用的危险操作收在这里（带确认）
  $("btnToolbarMore").onclick = e => {
    e.stopPropagation();
    const pr = currentProfile();
    openMenu($("btnToolbarMore"), [{ icon: "trash", label: "清空本断面绘制…", sub: `${pr.drawLine.length} 顶点 · ${pr.drawPts.length} 点`, disabled: !(pr.drawLine.length || pr.drawPts.length), danger: true, onClick: clearDrawing }]);
  };
  // 画线 / 布点时按 Enter = 「完成」
  document.addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.isComposing) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return;
    if ($("app").dataset.ws !== "map" || (S.map.mode !== "line" && S.map.mode !== "point")) return;
    e.preventDefault(); finishDrawing();
  });
  // 生成入口：先让用户选择本次生成的数据源（自绘断面 / 导入线/点），更直观
  window.__generateSection = () => showSrcPicker();
}

/* 第 1 步的主按钮：「生成断面图」对话框——两张选项卡（地图上画的断面线 / 导入的线、点文件），
   没布点的断面可在这里按间距自动布点 */
function showSrcPicker() {
  if (!S.dem.meta) return log("请先在「数据」卡片装载 DEM 高程文件", "err");
  const old = $("srcPick");
  if (old) old.remove();
  const lineImps = S.imports.filter(i => i.kind === "line");
  const ptsImps = S.imports.filter(i => i.kind === "pts");
  const profs = S.profiles.filter(pr => pr.drawLine.length >= 2);
  const pick = profs.find(pr => pr.id === S.activeProfile) || profs[0];
  const canDraw = !!pick, canImp = !!lineImps.length;
  if (!canDraw && !lineImps.length) return log("还没有可用的断面线：请在地图上画断面线，或在「导入的线、点文件」卡片导入断面线", "err");
  let mode = S.cfg.sourceMode === "import" && canImp ? "import" : (canDraw ? "draw" : "import");
  const optSel = (v, t, cur) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(t)}</option>`;
  const ov = document.createElement("div");
  ov.className = "ov"; ov.id = "srcPick";
  const defNoPt = !S.soil.meta;
  ov.innerHTML = `<div class="dlg" role="dialog" aria-label="生成断面图">
    <div class="dh"><div class="t">生成断面图</div><div class="s">选择断面线。默认依点自动采集土壤信息；也可不布点仅提取海拔图后自由改名、改色、拖动色带与表格框。</div></div>
    <div class="db">
      <div class="ocard${mode === "draw" ? " on" : ""}${canDraw ? "" : " dis"}" data-mode="draw">${ic("pencil", "lg")}
        <div style="flex:1;min-width:0"><div class="ot">地图上画的断面线</div>
          <div class="os">${canDraw ? "提取沿线高程；已布点时自动采集土种，0 点时可自由编辑" : "还没有画好的断面线（至少 2 个顶点）"}</div>
          ${canDraw ? `<div class="selrow"><label>断面</label><select id="srcProfSel">${profs.map(pr => optSel(pr.id, `${pr.name}（点 ${pr.drawPts.length} 个）`, pick.id)).join("")}</select></div>
          <div class="selrow" id="srcAutoRow" style="display:none;flex-wrap:wrap;gap:6px">
            <label class="mini opt"><input type="radio" name="srcZeroMode" value="free"${defNoPt ? " checked" : ""}/>不布点（纯线海拔图+自由编辑）</label>
            <label class="mini opt"><input type="radio" name="srcZeroMode" value="auto"${defNoPt ? "" : " checked"}/>按间距自动布点</label>
            <input type="number" id="srcInterval" value="${+(S.cfg.ptInterval || 1)}" min="0.1" step="0.1" style="width:54px"/><span class="mini">km</span>
          </div>` : ""}</div>
        <span class="rd"></span></div>
      <div class="ocard${mode === "import" ? " on" : ""}${canImp ? "" : " dis"}" data-mode="import">${ic("import", "lg")}
        <div style="flex:1;min-width:0"><div class="ot">导入的线、点文件</div>
          <div class="os">用已导入的断面线（断面点可选：不选点则仅用断面线出海拔图并自由编辑）</div>
          <div class="selrow"><label>线</label><select id="srcLineSel">${lineImps.map(i => optSel(i.id, i.name, S.genLineId)).join("") || '<option value="">（没有导入断面线）</option>'}</select></div>
          <div class="selrow"><label>点</label><select id="srcPtsSel"><option value="">（不选点 · 纯线自由编辑）</option>${ptsImps.map(i => optSel(i.id, i.name, S.genPtsId)).join("")}</select>${ptsImps.length ? "" : `<button type="button" class="btn sm soft" id="srcGoImport">${ic("import", "sm")}去导入点</button>`}</div></div>
        <span class="rd"></span></div>
    </div>
    <div class="df"><span class="hint">生成后可自由改色带颜色、改名、增删表格行与拖动边界</span><span class="r"><button type="button" class="btn" id="srcPickCancel">取消</button><button type="button" class="btn primary lg" id="srcPickImpGo">生成断面图${ic("chevr", "sm")}</button></span></div></div>`;
  document.body.appendChild(ov);
  const q = s => ov.querySelector(s);
  const syncAutoRow = () => {
    const pr = S.profiles.find(x => x.id === +(q("#srcProfSel") || { value: 0 }).value);
    if (q("#srcAutoRow")) q("#srcAutoRow").style.display = pr && !pr.drawPts.length ? "flex" : "none";
  };
  ov.querySelectorAll(".ocard").forEach(o => o.onclick = () => {
    if (o.classList.contains("dis")) return;
    mode = o.dataset.mode;
    ov.querySelectorAll(".ocard").forEach(x => x.classList.toggle("on", x === o));
    if (mode === "draw") syncAutoRow();
    syncGo();
  });
  const syncGo = () => { q("#srcPickImpGo").disabled = mode === "draw" ? !canDraw : !canImp; };
  if (q("#srcProfSel")) q("#srcProfSel").onchange = syncAutoRow;
  syncAutoRow();
  syncGo();
  const gi = q("#srcGoImport");
  if (gi) gi.onclick = e => { e.stopPropagation(); ov.remove(); $("btnImportMenu").click(); };
  q("#srcPickImpGo").onclick = () => {
    if (mode === "draw") {
      const pid = +(q("#srcProfSel") || { value: pick.id }).value;
      const pr = S.profiles.find(x => x.id === pid) || pick;
      const zMode = (ov.querySelector('input[name="srcZeroMode"]:checked') || { value: "free" }).value;
      if (!pr.drawPts.length && zMode === "auto") {
        const iv = +(q("#srcInterval").value || 1);
        S.cfg.ptInterval = iv;
        if (S.activeProfile !== pid) { syncMapToProfile(); S.activeProfile = pid; syncProfileToMap(); }
        placePointsAlongLine(iv);
      }
      ov.remove(); generateWithMode("draw", pid);
    } else {
      const lid = q("#srcLineSel").value, pid2 = q("#srcPtsSel").value;
      if (!lid) return log("请先导入断面线文件", "err");
      S.genLineId = lid; S.genPtsId = pid2 || "";
      ov.remove(); generateWithMode("import");
    }
  };
  q("#srcPickCancel").onclick = () => ov.remove();
  ov.addEventListener("mousedown", e => { if (e.target === ov) ov.remove(); });
}

/* 按所选数据源生成断面（自绘：提交指定断面的线与点，支持 0 点纯线自由模式；导入：激活所选线套及可选点套后计算） */
async function generateWithMode(mode, profileId) {
  const c = S.cfg;
  c.sourceMode = mode;
  S.useCustom = mode === "draw";
  const ub = $("useCustomBadge");
  if (ub) ub.style.display = S.useCustom ? "" : "none";
  if (mode === "draw") {
    if (!S.dem.meta) return log("请先装载 DEM 高程文件", "err");
    syncMapToProfile();
    const pr = S.profiles.find(x => x.id === profileId) || currentProfile();
    if (pr.id !== S.activeProfile) { S.activeProfile = pr.id; syncProfileToMap(); }
    const line = pr.drawLine;
    if (line.length < 2) return log(`断面「${pr.name}」尚无自绘断面线（≥2 顶点）：请在地图工作台画线后重试`, "err");
    const pts = pr.drawPts || [];
    try {
      const r1 = await invoke("set_custom_line", { pts: line.map(p => [p[0], p[1]]), epsg: 4326 });
      await invoke("set_custom_points", {
        pts: pts.map(p => [p[0], p[1]]),
        names: pts.map(p => p[2] || ""),
        epsg: 4326,
      });
      const ub2 = $("useCustomBadge");
      if (ub2) { ub2.textContent = pts.length ? `使用断面「${pr.name}」自绘线点` : `使用断面「${pr.name}」纯线自由编辑`; ub2.style.display = ""; }
      log(`断面「${pr.name}」用作断面：线 ${r1.vertices} 顶点 ${r1.length_km} km，点 ${pts.length} 个${pts.length ? "" : "（自由编辑模式）"}`);
      compute(true);
    } catch (e) { log("生成失败: " + e, "err"); }
  } else {
    const li = S.imports.find(x => x.id === S.genLineId);
    const pi = S.genPtsId ? S.imports.find(x => x.id === S.genPtsId) : null;
    if (!li) return log("尚未选择导入断面线套：请在「导入的线、点文件」组装载", "err");
    try {
      const ml1 = await invoke("use_line", { path: li.path, layer: li.layer });
      if (S.__activeLineImp && S.__activeLineImp !== li.id) c.lineIndex = (li.config && li.config.lineIndex) || 0;
      S.__activeLineImp = li.id;
      li.config = { lineIndex: c.lineIndex };
      S.line.path = li.path; S.line.layer = li.layer; S.line.meta = ml1;
      if (pi) {
        const mp1 = await invoke("use_points", { path: pi.path, layer: pi.layer });
        if (S.__activePtsImp && S.__activePtsImp !== pi.id) {
          c.ptNoField = (pi.config && pi.config.noField) || "";
          c.ptNameField = (pi.config && pi.config.nameField) || "";
          c.filterMode = (pi.config && pi.config.filterMode) || "field";
          c.filterField = (pi.config && pi.config.filterField) || "";
          c.filterValue = (pi.config && pi.config.filterValue) || "";
          c.filterDist = (pi.config && pi.config.filterDist) || 600;
        }
        S.__activePtsImp = pi.id;
        pi.config = { noField: c.ptNoField, nameField: c.ptNameField, filterMode: c.filterMode, filterField: c.filterField, filterValue: c.filterValue, filterDist: c.filterDist };
        S.points.path = pi.path; S.points.layer = pi.layer; S.points.meta = mp1;
        const ub2 = $("useCustomBadge");
        if (ub2) { ub2.textContent = `使用导入套：${li.name} + ${pi.name}`; ub2.style.display = ""; }
        log(`导入套已激活：线 ${ml1.lines.length} 条 · 点 ${mp1.count} 个`);
      } else {
        S.__activePtsImp = "";
        S.points.meta = null;
        const ub2 = $("useCustomBadge");
        if (ub2) { ub2.textContent = `使用导入线：${li.name}（纯线自由编辑）`; ub2.style.display = ""; }
        log(`导入线已激活：${ml1.lines.length} 条（未选点 · 纯线自由编辑模式）`);
      }
      buildSidebar();
      compute(true);
    } catch (e) { log("导入套激活失败: " + e, "err"); }
  }
}

/* ---------------- 导出 ---------------- */
/* 导出格式 / 分辨率选择对话框（与全局 .dlg 视觉规范一致） */
function pickExportFmt() {
  return new Promise(resolve => {
    const old = $("expFmt");
    if (old) old.remove();
    const ov = document.createElement("div");
    ov.className = "ov"; ov.id = "expFmt";
    ov.innerHTML = `<div class="dlg sm" role="dialog" aria-label="导出格式">
      <div class="dh"><div class="t">选择导出格式</div><div class="s">导出断面线与断面点（WGS84 坐标，可再次导入）</div></div>
      <div class="db"><div class="pick-grid">
        <button type="button" data-f="shp" class="pick-btn pri"><b>Shapefile</b><span>.shp · UTF-8</span></button>
        <button type="button" data-f="geojson" class="pick-btn"><b>GeoJSON</b><span>.geojson · 通用轻量</span></button>
      </div></div>
      <div class="df"><span class="r"><button type="button" id="expFmtCancel" class="btn">取消</button></span></div>
    </div>`;
    document.body.appendChild(ov);
    const done = v => { ov.remove(); resolve(v); };
    ov.querySelectorAll("button[data-f]").forEach(b => b.onclick = () => done(b.dataset.f));
    ov.querySelector("#expFmtCancel").onclick = () => done(null);
    ov.addEventListener("mousedown", e => { if (e.target === ov) done(null); });
    ov.addEventListener("keydown", e => { if (e.key === "Escape") done(null); });
    ov.querySelector("button[data-f]").focus();
  });
}
function pickExportScale(w, h) {
  return new Promise(resolve => {
    const old = $("expScale");
    if (old) old.remove();
    const ov = document.createElement("div");
    ov.className = "ov"; ov.id = "expScale";
    const opts = [
      { k: 1, dpi: 150, tag: "屏幕预览" },
      { k: 2, dpi: 300, tag: "报告标准" },
      { k: 3, dpi: 300, tag: "出版高清" },
      { k: 4, dpi: 600, tag: "期刊印刷" },
    ];
    ov.innerHTML = `<div class="dlg sm" role="dialog" aria-label="导出分辨率">
      <div class="dh"><div class="t">选择导出分辨率与印刷 DPI</div><div class="s">当前图幅 ${w} × ${h} px（自动写入 PNG 物理 DPI 元数据，拖入 Word/InDesign 按准确尺寸落版）</div></div>
      <div class="db"><div class="pick-grid">${opts.map(o => {
        const cmW = (w * o.k / o.dpi * 2.54).toFixed(1), cmH = (h * o.k / o.dpi * 2.54).toFixed(1);
        return `<button type="button" data-k="${o.k}" data-dpi="${o.dpi}" class="pick-btn${o.k === 3 ? " pri" : ""}"><b>${o.k}× · ${o.dpi} DPI</b><span>${o.tag}<br/>${w * o.k}×${h * o.k} px<br/>≈ ${cmW}×${cmH} cm</span></button>`;
      }).join("")}
      </div></div>
      <div class="df"><span class="hint">推荐 3× (300 DPI) 用于报告/论文插图，4× (600 DPI) 用于高精期刊线稿</span><span class="r"><button type="button" id="expCancel" class="btn">取消</button></span></div>
    </div>`;
    document.body.appendChild(ov);
    const done = v => { ov.remove(); resolve(v); };
    ov.querySelectorAll("button[data-k]").forEach(b => b.onclick = () => done({ scale: +b.dataset.k, dpi: +b.dataset.dpi }));
    ov.querySelector("#expCancel").onclick = () => done(null);
    ov.addEventListener("mousedown", e => { if (e.target === ov) done(null); });
    ov.addEventListener("keydown", e => { if (e.key === "Escape") done(null); });
    ov.querySelector("button[data-k='3']").focus();
  });
}
/* ---------------- 导出前图面体检（覆盖全要素标注碰撞） ---------------- */
function checkFigurePreflight() {
  const issues = [], svg = $("figure");
  if (!svg || !S.result) return issues;
  const ctx = svg.__dragCtx;
  // 1. 全图面标注碰撞检测（地名 + 山峰 + 河流 + 水库）
  const lblEls = [...svg.querySelectorAll('text[data-drag="name"], text[data-drag="peakLbl"], text[data-drag="riverLbl"], text[data-drag="reservoirLbl"]')];
  const boxes = [];
  lblEls.forEach(t => {
    try {
      const b = t.getBBox();
      const grp = `${t.dataset.drag}:${t.dataset.no ?? t.dataset.i ?? ""}`;
      if (b.width > 0 && b.height > 0) boxes.push({ grp, txt: t.textContent, x1: b.x, y1: b.y, x2: b.x + b.width, y2: b.y + b.height });
    } catch (_) {}
  });
  let clashN = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.grp === b.grp) continue;   // 同一要素的上下两行（如河名+水位、山名+海拔）不计为重叠
      if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 3 && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 3) clashN++;
    }
  }
  if (clashN > 0) issues.push({ level: "warn", msg: `检测到 ${clashN} 处图面标注重叠（可拖动地名/山峰/河流标注或调高顶部留白）` });
  // 2. 表格极小压缩字号检测
  if (ctx) {
    const tblTop = ctx.topY + ctx.terrainH + 30;
    let tinyN = 0;
    svg.querySelectorAll("text[font-size]").forEach(t => {
      const y = +(t.getAttribute("y") || 0), fs = parseFloat(t.getAttribute("font-size"));
      if (y > tblTop && isFinite(fs) && fs < 7.0) tinyN++;
    });
    if (tinyN > 0) issues.push({ level: "warn", msg: `表格中有 ${tinyN} 处文字因格宽偏窄被压缩至 7pt 以下（建议调宽格界或增大图幅宽）` });
  }
  // 3. 未命名默认点检测
  const unnamed = (S.table || []).filter(r => !String(r.name || "").trim() || /^(地点|点|新点)\d+$/.test(String(r.name || "").trim())).length;
  if (unnamed > 0) issues.push({ level: "info", msg: `仍有 ${unnamed} 个断面点使用默认名称（如“地点1”），正式成图前建议替换为实地地名` });
  // 4. 跨 3 个及以上土类的过粗分段检测
  const strip = S.result.soil_strip;
  if (ctx && Array.isArray(strip) && strip.length && ctx.B) {
    let coarse = 0;
    for (let i = 0; i < ctx.B.length - 1; i++) {
      const a = ctx.B[i], b = ctx.B[i + 1];
      const tls = new Set(strip.filter(r => r.tl && r.b_km > a + 0.05 && r.a_km < b - 0.05).map(r => r.tl));
      if (tls.size >= 3) coarse++;
    }
    if (coarse > 0) issues.push({ level: "info", msg: `有 ${coarse} 个分段跨越 ≥3 个真实土类，可开启「真实土壤带」核查或按 Alt+单击补点` });
  }
  return issues;
}
async function confirmPreflight(title) {
  const issues = checkFigurePreflight();
  if (!issues.length) return true;
  const body = `<div class="pf-list">${issues.map(it => `<div class="pf-item${it.level === "info" ? " info" : ""}"><span>${it.level === "info" ? "ℹ" : "⚠"}</span><span>${esc(it.msg)}</span></div>`).join("")}</div>`;
  return (await uiDialog({
    title: `${title}前图面体检`,
    sub: `发现 ${issues.length} 项可优化提示（不强制拦截）`,
    body, ok: "仍要导出", cancel: "返回修改", sm: false,
    onSubmit: () => true,
  })) === true;
}
/* IEEE 802.3 CRC32 + PNG pHYs 物理分辨率块注入（使 300/600 DPI PNG 拖入 Word/InDesign 按准确物理厘米落版） */
const CRC32_TAB = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();
function crc32Bytes(arr, start = 0, end = arr.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC32_TAB[(c ^ arr[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function injectPngDpi(u8, dpi = 300) {
  if (!(u8 && u8.length > 33 && u8[0] === 137 && u8[1] === 80 && u8[2] === 78 && u8[3] === 71)) return u8;
  const ppm = Math.max(1, Math.round((+dpi || 300) / 0.0254));
  const phys = new Uint8Array(21);
  const pv = new DataView(phys.buffer);
  pv.setUint32(0, 9, false);
  phys[4] = 0x70; phys[5] = 0x48; phys[6] = 0x59; phys[7] = 0x73;   // "pHYs"
  pv.setUint32(8, ppm, false);
  pv.setUint32(12, ppm, false);
  phys[16] = 1;                                                     // 单位：米
  pv.setUint32(17, crc32Bytes(phys, 4, 17), false);
  const parts = [u8.subarray(0, 8)];
  let off = 8, inserted = false;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  while (off + 12 <= u8.length) {
    const len = dv.getUint32(off, false);
    const total = 12 + len;
    if (off + total > u8.length) { parts.push(u8.subarray(off)); break; }
    const type = String.fromCharCode(u8[off + 4], u8[off + 5], u8[off + 6], u8[off + 7]);
    if (type !== "pHYs") parts.push(u8.subarray(off, off + total));
    if (type === "IHDR" && !inserted) { parts.push(phys); inserted = true; }
    off += total;
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}
/* SVG 出版级导出：剔除交互元素、声明默认字体栈、将 paint-order 白描边光晕转为双层兼容文字（适配 AI / CorelDRAW / Word） */
function figureSvgXml(svg) {
  const src = svg.cloneNode(true);
  src.querySelectorAll("[data-ui]").forEach(n => n.remove());
  src.removeAttribute("style");
  src.setAttribute("xmlns", SVGNS);
  const lay = (S.cfg && S.cfg.layout) || {};
  const defFF = '"Microsoft YaHei", "PingFang SC", "SimSun", sans-serif';
  const ff = (lay.fontFamily && (lay.fontScope || "all") === "all") ? lay.fontFamily : defFF;
  src.setAttribute("font-family", ff);
  src.querySelectorAll('text[paint-order="stroke"]').forEach(t => {
    const bg = t.cloneNode(true);
    bg.removeAttribute("paint-order");
    bg.removeAttribute("data-drag"); bg.removeAttribute("data-no"); bg.removeAttribute("data-i");
    bg.removeAttribute("pointer-events"); bg.removeAttribute("style");
    bg.setAttribute("fill", "none");
    bg.setAttribute("stroke", t.getAttribute("stroke") || "#ffffff");
    bg.setAttribute("aria-hidden", "true");
    t.parentNode.insertBefore(bg, t);
    t.removeAttribute("paint-order");
    t.removeAttribute("stroke");
    t.removeAttribute("stroke-width");
    t.removeAttribute("stroke-linejoin");
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(src);
}
function figureToPngBytes(svg, scale, dpi = 300) {
  return new Promise((resolve, reject) => {
    const src = svg.cloneNode(true);
    src.querySelectorAll("[data-ui]").forEach(n => n.remove());
    src.removeAttribute("style");
    src.setAttribute("xmlns", SVGNS);
    if (!src.getAttribute("font-family")) {
      const lay = (S.cfg && S.cfg.layout) || {};
      src.setAttribute("font-family", (lay.fontFamily && (lay.fontScope || "all") === "all") ? lay.fontFamily : '"Microsoft YaHei", "PingFang SC", "SimSun", sans-serif');
    }
    const xml = new XMLSerializer().serializeToString(src);
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    const img = new Image();
    img.onload = () => {
      const w = +svg.getAttribute("width"), h = +svg.getAttribute("height");
      const cv = document.createElement("canvas");
      cv.width = w * scale; cv.height = h * scale;
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      cv.toBlob(async blob => {
        if (!blob) return reject(new Error("PNG 编码失败"));
        const buf = await blob.arrayBuffer();
        const u8 = injectPngDpi(new Uint8Array(buf), dpi);
        resolve({ bytes: Array.from(u8), w: cv.width, h: cv.height, dpi });
      }, "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("SVG 渲染失败")); };
    img.src = url;
  });
}
function buildCsvText(res, table) {
  const lvMeta = COLOR_LV_META[S.cfg.colorLevel || "tz"] || COLOR_LV_META.tz;
  const head = ["点编号", "地名", "段起点km", "段终点km", lvMeta.codeLabel, "土类", "亚类", "土属", "土种", "行政区", "母岩母质", "颜色", "段内高程min", "段内高程mean", "段内高程max"];
  const byNo = new Map((table || []).map(r => [String(r.no), r]));
  const rows = (res.segments || []).map(s => {
    const t = byNo.get(String(s.no)) || {};
    return [s.no, t.name || "", (+s.x0_km).toFixed(3), (+s.x1_km).toFixed(3), t.code || s.code || "", t.tl || s.tl || "", t.yl || s.yl || "", t.ts || s.ts || "", t.tz || s.tz || "",
      t.admin || "", t.lith || "", s.color, s.emin.toFixed(1), s.emean.toFixed(1), s.emax.toFixed(1)].map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",");
  });
  return "\ufeff" + head.join(",") + "\n" + rows.join("\n");
}
async function exportPng() {
  if (!S.result) return log("请先生成断面", "err");
  if (!(await confirmPreflight("导出 PNG"))) return;
  const svg = $("figure");
  const w0 = +svg.getAttribute("width"), h0 = +svg.getAttribute("height");
  const picked = await pickExportScale(w0, h0);
  if (!picked) return;
  const scale = typeof picked === "object" ? picked.scale : +picked;
  const dpi = typeof picked === "object" ? picked.dpi : 300;
  try {
    const src = svg.cloneNode(true);                 // 导出不含图面上的交互手柄
    src.querySelectorAll("[data-ui]").forEach(n => n.remove());
    const { bytes, w, h } = await figureToPngBytes(src, scale, dpi);
    const p = await invoke("dlg_save", { title: "导出 PNG", defaultName: "土壤断面图.png", filterName: "PNG 图像", filterExt: "*.png" });
    if (!p) return;
    await invoke("write_bytes_file", { path: p, data: bytes });
    log(`PNG 已导出: ${p}（${w}×${h} px · ${dpi} DPI）`);
  } catch (e) { log(String(e), "err"); }
};
/* SVG 矢量导出：与 PNG 同源（去掉图面上的交互手柄），可再在矢量软件里编辑 */
async function exportSvg() {
  if (!S.result) return log("请先生成断面图", "err");
  if (!(await confirmPreflight("导出 SVG"))) return;
  const xml = figureSvgXml($("figure"));
  const p = await invoke("dlg_save", { title: "导出 SVG", defaultName: "土壤断面图.svg", filterName: "SVG 矢量图", filterExt: "*.svg" });
  if (!p) return;
  await invoke("write_text_file", { path: p, content: xml });
  log("SVG 已导出: " + p);
}
async function exportCsv() {
  if (!S.result) return log("请先生成断面", "err");
  const csv = buildCsvText(S.result, S.table);
  const p = await invoke("dlg_save", { title: "导出分段 CSV", defaultName: "断面土种分段表.csv", filterName: "CSV", filterExt: "*.csv" });
  if (!p) return;
  await invoke("write_text_file", { path: p, content: csv });
  log("CSV 已导出: " + p);
};
/* 多断面批量导出：遍历所有已画线且已布点的自绘断面，统一按当前样式批量输出 */
async function batchExportProfiles() {
  const ready = (S.profiles || []).filter(p => p.drawLine && p.drawLine.length >= 2 && p.drawPts && p.drawPts.length >= 1);
  if (!ready.length) return log("没有可批量导出的已布点自绘断面", "err");
  if (!S.soil.meta || !S.dem.meta) return log("请先装载土壤图与 DEM", "err");
  const fmt = await uiDialog({
    title: "批量导出全部断面",
    sub: `共 ${ready.length} 条已布点断面，将按当前版式与要素设置依次输出`,
    body: `<div class="row"><label>导出格式</label><select id="batchFmt" class="fill"><option value="png3">PNG 图片（3× 高清）</option><option value="svg">SVG 矢量图</option><option value="csv">分段统计 CSV</option></select></div>`,
    ok: "选择导出文件夹…", cancel: "取消",
    onSubmit: ov => ov.querySelector("#batchFmt").value,
  });
  if (!fmt) return;
  const dir = await invoke("dlg_open", { title: "选择批量导出文件夹", filterName: "", filterExt: "", pickDir: true });
  if (!dir) return;
  const prevPid = S.activeProfile, prevCustom = S.useCustom, prevTable = S.table, prevRes = S.result;
  const prevBounds = S.cfg.boundsOverride, prevBands = S.cfg.rowBands, prevOffs = S.cfg.labelOffsets;
  const prevCellSel = S.cfg.cellSel, prevBandSel = S.cfg.bandSel, prevElevEdits = S.cfg.elevEdits;
  const prevDecoSpatial = S.cfg.deco ? {
    rivers: S.cfg.deco.rivers, peaks: S.cfg.deco.peaks, reservoirs: S.cfg.deco.reservoirs,
    faults: S.cfg.deco.faults, veg: S.cfg.deco.veg, bnd: S.cfg.deco.bnd, dips: S.cfg.deco.dips,
  } : null;
  const usedNames = new Set();
  let okN = 0;
  try {
    for (let i = 0; i < ready.length; i++) {
      const pr = ready[i];
      let safe = (pr.name || `断面${i + 1}`).replace(/[\\/:*?"<>|]/g, "_");
      if (usedNames.has(safe)) safe = `${safe}_${i + 1}`;
      usedNames.add(safe);
      await invoke("set_custom_line", { pts: pr.drawLine, epsg: 4326 });
      await invoke("set_custom_points", { pts: pr.drawPts.map(p => [p[0], p[1]]), names: pr.drawPts.map(p => p[2] || ""), epsg: 4326 });
      const res = await invoke("compute_section", { req: Object.assign(buildReq(), { use_custom: true, points_override: [] }) });
      S.result = res;
      S.table = res.points.map(p => ({ no: p.no, name: p.name, ch: +p.ch_km.toFixed(3), elev: +p.elev.toFixed(1), code: p.code, tz: p.tz, ts: p.ts, yl: p.yl, tl: p.tl, geo: "", profile: "", admin: p.admin || "", lith: p.lith || "", manual: false }));
      S.cfg.boundsOverride = null;
      S.cfg.rowBands = null;
      S.cfg.labelOffsets = null;
      S.cfg.cellSel = null;
      S.cfg.bandSel = null;
      S.cfg.elevEdits = [];
      if (S.cfg.deco) {
        S.cfg.deco.rivers = []; S.cfg.deco.peaks = []; S.cfg.deco.reservoirs = [];
        S.cfg.deco.faults = []; S.cfg.deco.veg = []; S.cfg.deco.bnd = {}; S.cfg.deco.dips = {};
      }
      if (fmt === "csv") {
        await invoke("write_text_file", { path: `${dir}\\${safe}.csv`, content: buildCsvText(res, S.table) });
      } else {
        // 先渲染一遍建立 __dragCtx.B，再按当前行的 band 开关自动初始化合并段并最终渲染
        renderFigure(res);
        const bands = {};
        (S.cfg.rows || []).forEach(rw => { if (rw.band) { const sg = initBandSegs(rw); if (sg) bands[rw.key] = sg; } });
        if (Object.keys(bands).length) { S.cfg.rowBands = bands; renderFigure(res); }
        if (fmt === "svg") {
          await invoke("write_text_file", { path: `${dir}\\${safe}.svg`, content: figureSvgXml($("figure")) });
        } else {
          const { bytes } = await figureToPngBytes($("figure"), 3);
          await invoke("write_bytes_file", { path: `${dir}\\${safe}.png`, data: bytes });
        }
      }
      okN++;
    }
    uiToast(`批量导出完成：共 ${okN} 条断面`);
    log(`批量导出完成：${okN}/${ready.length} 条断面 → ${dir}`);
  } catch (e) {
    log("批量导出中断: " + e, "err");
  } finally {
    S.activeProfile = prevPid; S.useCustom = prevCustom; S.table = prevTable; S.result = prevRes;
    S.cfg.boundsOverride = prevBounds; S.cfg.rowBands = prevBands; S.cfg.labelOffsets = prevOffs;
    S.cfg.cellSel = prevCellSel; S.cfg.bandSel = prevBandSel; S.cfg.elevEdits = prevElevEdits;
    if (S.cfg.deco && prevDecoSpatial) Object.assign(S.cfg.deco, prevDecoSpatial);
    syncProfileToMap();
    const origPr = currentProfile();
    if (origPr && origPr.drawLine && origPr.drawLine.length >= 2) {
      try {
        await invoke("set_custom_line", { pts: origPr.drawLine.map(q => [q[0], q[1]]), epsg: 4326 });
        await commitCustomPoints();
      } catch (_) {}
    }
    if (prevRes) renderFigure(prevRes);
    renderPointsTable();
  }
}

/* ---------------- 项目保存/打开 ---------------- */
/* 项目状态序列化（保存用；导入套坐标打开时按 path/layer 重新提取） */
function buildProjectState() {
  return {
    gdalDir: S.gdal.dir, cfg: S.cfg, table: S.table,
    profiles: S.profiles, activeProfile: S.activeProfile, nextProfileId: S.nextProfileId,
    paths: { line: S.line.path, lineLayer: S.line.layer, points: S.points.path, pointsLayer: S.points.layer, soil: S.soil.path, soilLayer: S.soil.layer, dem: S.dem.path },
    imports: S.imports.map(i => ({ id: i.id, kind: i.kind, name: i.name, path: i.path, layer: i.layer, config: i.config, style: i.style })),
    genLineId: S.genLineId, genPtsId: S.genPtsId, nextImpId: S.nextImpId,
    layers: S.layerList.filter(x => !x.fixed).map(x => ({ id: x.id, kind: x.kind, sub: x.sub, name: x.name, visible: x.visible, profileId: x.profileId, impId: x.impId, style: x.style })),
  };
}
/* 项目状态恢复（打开用；导入套坐标重新提取，底图按需重载；兼容旧版项目防残留串味） */
async function applyProject(proj) {
  const pc = proj.cfg || {};
  reviewExit();
  UNDO.u = []; UNDO.r = []; updateUndoBtns();
  S.map.drawHist = []; S.map.ptsHist = []; window.__selPt = -1;
  S.result = null;
  S.cfg.cellSel = null; S.cfg.bandSel = null; hideCellBar();
  // 清理旧会话残留的地图动态层，防止同底图换项目时残留上一项目的线/点图层
  if (ML && ML.map && ML.map.getStyle && ML.map.getStyle()) {
    (S.layerList || []).forEach(it => {
      if (it.kind === "prof") {
        ["pl-" + it.profileId, "pp-" + it.profileId].forEach(id => {
          if (ML.map.getLayer(id)) ML.map.removeLayer(id);
          if (ML.map.getSource(id)) ML.map.removeSource(id);
        });
      } else if (it.kind === "imp") {
        ["il-" + it.impId, "ip-" + it.impId].forEach(id => {
          if (ML.map.getLayer(id)) ML.map.removeLayer(id);
          if (ML.map.getSource(id)) ML.map.removeSource(id);
        });
      }
    });
  }
  S.__srcKey = undefined;   // 重置数据源指纹，防止首次重算误清空项目内保存的 S.table
  Object.assign(S.cfg, pc);
  S.cfg.colorLevel = COLOR_LV_META[pc.colorLevel] ? pc.colorLevel : "tz";
  S.cfg.codeScheme = pc.codeScheme === "county" ? "county" : "province";
  S.cfg.sourceMode = pc.sourceMode === "import" ? "import" : "draw";
  S.cfg.rowBands = pc.rowBands || null;
  S.cfg.boundsOverride = pc.boundsOverride || null;
  S.cfg.elevEdits = Array.isArray(pc.elevEdits) ? pc.elevEdits : [];
  S.cfg.labelOffsets = pc.labelOffsets || null;
  S.cfg.pointerPos = pc.pointerPos || null;
  S.cfg.show = Object.assign(defaultShowCfg(), pc.show || {});
  S.cfg.deco = Object.assign(decoDefaults(), pc.deco || {});
  S.cfg.layout = Object.assign(defaultLayoutCfg(), pc.layout || {});
  const lvCur = S.cfg.colorLevel;
  const codeRow = (S.cfg.rows || []).find(r => r.key === "code");
  if (codeRow) codeRow.label = COLOR_LV_META[lvCur].codeLabel;
  // 旧版项目表格编号兼容：未手工改码的行清空旧编号（避免旧 1329 表号或 GB/T 字母码被 points_override 锁死）
  S.table = (proj.table || []).map(r => {
    const rr = { ...r };
    if (!rr.codeManual) rr.code = "";
    else if (lvCur !== "tz" && rr.code && !/^\d+$/.test(String(rr.code).trim())) { rr.code = ""; rr.codeManual = false; }
    return rr;
  });
  if (S.cfg.rowBands && Array.isArray(S.cfg.rowBands.code) && lvCur !== "tz"
      && S.cfg.rowBands.code.some(sg => sg.text && !/^\d+$/.test(String(sg.text).trim()))) {
    delete S.cfg.rowBands.code;
  }
  if (Array.isArray(proj.profiles) && proj.profiles.length) {
    S.profiles = proj.profiles;
    S.activeProfile = proj.activeProfile || S.profiles[0].id;
    S.nextProfileId = proj.nextProfileId || (Math.max(...S.profiles.map(p => p.id)) + 1);
    syncProfileToMap();
  }
  // 图层配置（固定层重建；动态层按保存配置恢复）
  initLayerList();
  S.layerList = (proj.layers || []).map(x => ({ ...x, fixed: false })).concat(S.layerList.filter(x => x.fixed));   // 动态层在顶、影像底图在底
  S.imports = [];
  S.genLineId = proj.genLineId || ""; S.genPtsId = proj.genPtsId || "";
  S.nextImpId = proj.nextImpId || 1;
  S.gdal.dir = proj.gdalDir || "";
  const P = proj.paths || {};
  if (S.gdal.dir && !S.gdal.ok) { await initGdal(S.gdal.dir); await loadBuiltin(); }
  // 导入套：按 path/layer 重新提取坐标并装载到后端（保持多套并存）
  const impReload = async (im) => {
    try {
      if (im.kind === "line") {
        im.meta = await invoke("use_line", { path: im.path, layer: im.layer });
        S.line.meta = im.meta;
        const lg = await invoke("layer_geojson", { kind: "line" });
        im.lines = lg.lines || [];
        S.line.path = im.path; S.line.layer = im.layer;
      } else {
        im.meta = await invoke("use_points", { path: im.path, layer: im.layer });
        S.points.meta = im.meta;
        const lg = await invoke("layer_geojson", { kind: "points" });
        im.points = lg.points || [];
        S.points.path = im.path; S.points.layer = im.layer;
      }
      S.imports.push(im);
      return true;
    } catch (e) { log(`导入套恢复失败：${im.name}（${e}）`, "err"); return false; }
  };
  for (const im of (proj.imports || [])) { await impReload(im); }
  // 兼容极老版本项目（仅存 paths.line / paths.points 无 imports 列表）
  if (!S.imports.length) {
    if (P.line && P.lineLayer) {
      try { S.line.path = P.line; S.line.layer = P.lineLayer; S.line.meta = await invoke("use_line", { path: P.line, layer: P.lineLayer }); } catch (e) { log("恢复断面线失败: " + e, "err"); }
    }
    if (P.points && P.pointsLayer) {
      try { S.points.path = P.points; S.points.layer = P.pointsLayer; S.points.meta = await invoke("use_points", { path: P.points, layer: P.pointsLayer }); } catch (e) { log("恢复断面点失败: " + e, "err"); }
    }
  } else {
    // 多套导入时按 genLineId / genPtsId 重新激活后端实际用于生成的套（避免停留在数组末套）
    const gl = S.imports.find(x => x.id === S.genLineId && x.kind === "line");
    if (gl && (S.line.path !== gl.path || S.line.layer !== gl.layer)) {
      S.line.path = gl.path; S.line.layer = gl.layer;
      S.line.meta = await invoke("use_line", { path: gl.path, layer: gl.layer });
    }
    const gp = S.imports.find(x => x.id === S.genPtsId && x.kind === "pts");
    if (gp && (S.points.path !== gp.path || S.points.layer !== gp.layer)) {
      S.points.path = gp.path; S.points.layer = gp.layer;
      S.points.meta = await invoke("use_points", { path: gp.path, layer: gp.layer });
    }
  }
  const reloadSoil = async (path, layer) => {
    if (!path || !layer) return;
    S.soil.path = path;
    S.soil.layers = await invoke("vector_layers", { path });
    S.soil.layer = layer;
    S.soil.meta = null;
    await useLayerNow("soil");
  };
  await reloadSoil(P.soil, P.soilLayer);
  if (P.dem) { S.dem.path = P.dem; S.dem.meta = await invoke("use_dem", { path: P.dem }); }
  // 自绘模式：向后端提交当前断面的自绘线与自绘点，防止跨项目打开时后端沿用旧项目几何导致识别串位
  const prCur = currentProfile();
  if (prCur && prCur.drawLine && prCur.drawLine.length >= 2) {
    try {
      await invoke("set_custom_line", { pts: prCur.drawLine.map(q => [q[0], q[1]]), epsg: 4326 });
      await commitCustomPoints();
    } catch (e) { log("恢复自绘断面几何失败: " + e, "err"); }
  }
  if (ML && ML.map && ML.map.getSource && ML.map.getSource("dem")) {
    for (const it of S.layerList) {
      if (it.kind === "prof" || it.kind === "imp") ensureDynamicSource(it);
    }
    updateDrawSources();
    applyLayerOrder();
  }
  buildSidebar(); renderPointsTable(); renderCodesTable();
  if (S.soil.meta && S.dem.meta) await refreshMap();
  markDirty(false);
}
/* ---------------- 未保存提醒与自动草稿恢复 ---------------- */
const DRAFT_KEY = "ssm_draft_v1";
S.__dirty = false;
const saveDraftSoon = debounce(() => {
  try {
    const st = buildProjectState();
    const hasWork = (st.profiles || []).some(p => (p.drawLine || []).length >= 2) || (st.table || []).length > 0 || !!(st.paths && (st.paths.soil || st.paths.dem));
    if (hasWork) localStorage.setItem(DRAFT_KEY, JSON.stringify({ savedAt: Date.now(), state: st }));
  } catch (_) {}
}, 1500);
function markDirty(dirty = true) {
  S.__dirty = !!dirty;
  const b = $("btnProjectSave");
  if (b) b.classList.toggle("dirty", S.__dirty);
  document.title = (S.__dirty ? "* " : "") + "土壤断面制图工具";
  if (S.__dirty) saveDraftSoon();
}
window.addEventListener("beforeunload", e => {
  if (!S.__dirty) return;
  e.preventDefault();
  e.returnValue = "";
});
/* ---------------- 样式模板保存 / 套用（不影响数据与点位） ---------------- */
function buildStyleTemplate() {
  const c = S.cfg, d = c.deco || decoDefaults();
  return {
    __type: "soil-section-style-v1",
    layout: JSON.parse(JSON.stringify(c.layout || {})),
    show: JSON.parse(JSON.stringify(c.show || {})),
    rows: JSON.parse(JSON.stringify(c.rows || [])),
    zones: JSON.parse(JSON.stringify(c.zones || [])),
    axisStep: c.axisStep || 0,
    curveRound: c.curveRound || 0,
    orientation: c.orientation || "high_left",
    codeScheme: c.codeScheme || "province",
    colorLevel: c.colorLevel || "tz",
    decoStyle: {
      lithRange: d.lithRange, lithTint: d.lithTint, lithLines: d.lithLines, lithBases: d.lithBases,
      legend: d.legend, lithScale: d.lithScale, dip: d.dip, dipMode: d.dipMode,
      bndMode: d.bndMode, bndBend: d.bndBend, topT: d.topT, under1: d.under1, underT: d.underT, under2: d.under2,
      riverName: d.riverName, riverLevel: d.riverLevel, peakElev: d.peakElev, reservoirLevel: d.reservoirLevel,
    },
  };
}
async function applyStyleTemplateObj(tpl) {
  if (!tpl || tpl.__type !== "soil-section-style-v1") throw new Error("不是有效的样式模板文件");
  const snap = snapshotState(), c = S.cfg;
  const prevLv = c.colorLevel || "tz", prevSch = c.codeScheme || "province";
  if (tpl.layout) c.layout = Object.assign({}, c.layout, tpl.layout);
  if (tpl.show) c.show = Object.assign({}, c.show, tpl.show);
  if (Array.isArray(tpl.rows) && tpl.rows.length) c.rows = tpl.rows;
  if (Array.isArray(tpl.zones)) c.zones = tpl.zones;
  if (tpl.axisStep != null) c.axisStep = tpl.axisStep;
  if (tpl.curveRound != null) c.curveRound = tpl.curveRound;
  if (tpl.orientation) c.orientation = tpl.orientation;
  if (tpl.codeScheme) c.codeScheme = tpl.codeScheme;
  if (tpl.colorLevel && COLOR_LV_META[tpl.colorLevel]) {
    c.colorLevel = tpl.colorLevel;
    const cr = (c.rows || []).find(r => r.key === "code");
    if (cr) cr.label = COLOR_LV_META[tpl.colorLevel].codeLabel;
  }
  if (tpl.decoStyle) c.deco = Object.assign(c.deco || decoDefaults(), tpl.decoStyle);
  const changedCode = (c.colorLevel || "tz") !== prevLv || (c.codeScheme || "province") !== prevSch;
  if (changedCode) {
    (S.table || []).forEach(r => { if (r) { r.code = ""; r.codeManual = false; } });
    c.rowBands = null;
  }
  pushUndo(snap);
  if (S.result && changedCode) {
    await compute(false);
    await loadBuiltin();
    if (S.useCustom && c.codeScheme === "county") await compute(false);
  } else if (S.result) {
    renderFigure(S.result);
    computeDebounced();
  }
  buildSidebar();
  renderPointsTable();
  renderCodesTable();
}
async function saveStyleTemplate() {
  const p = await invoke("dlg_save", { title: "保存样式模板", defaultName: "断面样式模板.style.json", filterName: "样式模板 JSON", filterExt: "*.json" });
  if (!p) return;
  await invoke("write_text_file", { path: p, content: JSON.stringify(buildStyleTemplate(), null, 2) });
  log("样式模板已保存: " + p);
  uiToast("样式模板已保存");
}
async function applyStyleTemplate() {
  const p = await invoke("dlg_open", { title: "套用样式模板", filterName: "样式模板 JSON", filterExt: "*.json", pickDir: false });
  if (!p) return;
  try {
    const tpl = JSON.parse(await invoke("read_text_file", { path: p }));
    await applyStyleTemplateObj(tpl);
    log("已套用样式模板: " + p);
    uiToast("样式模板已套用");
  } catch (e) { log("套用样式模板失败: " + e, "err"); }
}
/* 保存项目：已有路径直接写回；没有（或另存为）则选路径 */
async function saveProject(saveAs = false) {
  if (saveAs || !S.projPath) {
    const p = await invoke("dlg_save", { title: "保存项目", defaultName: S.projPath ? S.projPath.split(/[\\/]/).pop() : "断面项目.json", filterName: "JSON", filterExt: "*.json" });
    if (!p) return;
    S.projPath = p;
  }
  await invoke("write_text_file", { path: S.projPath, content: JSON.stringify(buildProjectState(), null, 2) });
  markDirty(false);
  try { localStorage.removeItem(DRAFT_KEY); } catch (_) {}
  log("项目已保存: " + S.projPath);
  uiToast("项目已保存");
}
async function openProject() {
  const p = await invoke("dlg_open", { title: "打开项目", filterName: "JSON", filterExt: "*.json", pickDir: false });
  if (!p) return;
  try {
    const proj = JSON.parse(await invoke("read_text_file", { path: p }));
    await applyProject(proj);
    S.projPath = p;
    markDirty(false);
    log("项目已打开: " + p);
    await compute(true);
    if (S.cfg.codeScheme === "county") await loadBuiltin();
  } catch (e) { log("打开项目失败: " + e, "err"); }
}
$("btnProjectSave").onclick = () => saveProject(false);
$("btnFileMenu").onclick = e => { e.stopPropagation(); openMenu($("btnFileMenu"), [
  { title: "项目文件" },
  { icon: "folder", label: "打开项目…", sub: ".json", onClick: openProject },
  { icon: "save", label: "另存为…", onClick: () => saveProject(true) },
  { sep: true },
  { title: "样式模板" },
  { icon: "layout", label: "保存样式模板…", sub: "仅版式与要素", onClick: saveStyleTemplate },
  { icon: "import", label: "套用样式模板…", sub: "不影响数据", onClick: applyStyleTemplate }]); };
document.querySelectorAll(".step").forEach(b => b.onclick = () => goStep(b.dataset.step));
/* 工作台页签（参数 / 要素 / 装饰 / 版式）：一屏只看一组 */
function applyRailTab(tab) {
  S.__railTab = tab;
  document.querySelectorAll("#rail .rt").forEach(x => x.classList.toggle("on", x.dataset.tab === tab));
  document.querySelectorAll("#modalSidebar .rail-panel").forEach(p => p.classList.toggle("on", p.dataset.tab === tab));
}
document.querySelectorAll("#rail .rt").forEach(b => b.onclick = () => applyRailTab(b.dataset.tab));
applyRailTab(S.__railTab || "params");

/* ---------------- 其余按钮 ---------------- */
// 生成断面：始终先让用户选择数据源（自绘断面 / 导入套），保证指向性
$("btnCompute").onclick = () => window.__generateSection();
$("btnUndo").onclick = () => {
  const ws = ($("app") || {}).dataset ? $("app").dataset.ws : "map";
  const canMapDrawUndo = ws === "map" && ((S.map.mode === "line" && S.map.drawHist.length) || (S.map.mode === "point" && S.map.ptsHist.length));
  if (canMapDrawUndo) window.__undoMapDraw && window.__undoMapDraw();
  else doUndo();
};
$("btnRedo").onclick = doRedo;
/* 土种编码/色带表：导入用户 JSON / 导出模板 / 恢复内置 */
$("btnCodesImport").onclick = async () => {
  const pth = await invoke("dlg_open", { title: "导入土种编码/色带 JSON", filterName: "JSON", filterExt: "*.json", pickDir: false });
  if (!pth) return;
  try {
    const r = await invoke("import_builtin", { path: pth });
    await loadBuiltin();
    log(`编码/色带已导入：土种 ${r.codes} 条 · 颜色 ${r.colors} 条（生成与着色即时生效）`);
  } catch (e) { log("导入失败: " + e, "err"); }
};
$("btnCodesTpl").onclick = async () => {
  const pth = await invoke("dlg_save", { title: "导出模板（含当前全部表）", defaultName: "土种编码色带模板.json", filterName: "JSON", filterExt: "*.json" });
  if (!pth) return;
  const tpl = { codes: S.builtin.codes, colors: S.builtin.colors };
  await invoke("write_text_file", { path: pth, content: JSON.stringify(tpl, null, 2) });
  log("模板已导出（修改后可导入覆盖）: " + pth);
};
async function resetBuiltinCodes() {
  try { await invoke("reset_builtin"); await loadBuiltin(); log("已恢复内置编码/色带表"); } catch (e) { log("恢复失败: " + e, "err"); }
}
/* 导出当前编码方案表为 CSV（全省统一 / 区县重编随当前方案；色值 Hex 与 RGB 元组置末列，Excel 可直接打开） */
async function exportCodesCsv() {
  const lv = S.cfg.colorLevel || "tz", meta = COLOR_LV_META[lv] || COLOR_LV_META.tz;
  const useCounty = S.cfg.codeScheme === "county";
  if (useCounty && (!S.builtinCounty || !S.builtinCounty.codes.length)) return log("区县方案尚未生成：请先装载土壤图并切换为区县重编", "err");
  const srcTbl = useCounty ? S.builtinCounty : S.builtin;
  const all = levelCodeRows(srcTbl.codes || [], lv);
  const q = ($("codeSearch")?.value || "").trim();
  const rows = all.filter(r => !q || [r.code, r.tz, r.ts, r.yl, r.tl].some(v => String(v || "").includes(q)));
  const rgbOf = (hex) => {
    const h = String(hex || "").replace("#", "");
    if (h.length !== 6) return "";
    return `(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)})`;
  };
  const esc2 = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  const csv = [`\uFEFF${meta.codeLabel},土类,亚类,土属,土种,色值Hex,RGB`]
    .concat(rows.map(r => {
      const hx = levelColorOf(srcTbl, lv, r.tz, r.ts, r.yl, r.tl);
      return [r.code, r.tl, r.yl, r.ts, r.tz, hx, rgbOf(hx)].map(esc2).join(",");
    }))
    .join("\r\n");
  const schemeName = `${useCounty ? "区县重编" : "全省统一"}-${meta.name}级`;
  const safeQ = q.replace(/[\\/:*?"<>|]/g, "_");
  const suffix = safeQ ? "-" + safeQ : "";
  const pth = await invoke("dlg_save", { title: `导出编码表（${schemeName}）`, defaultName: `土壤编码表-${schemeName}${suffix}.csv`, filterName: "CSV", filterExt: "*.csv" });
  if (!pth) return;
  await invoke("write_text_file", { path: pth, content: csv });
  log(`编码表已导出（${schemeName}，${rows.length} 条${q ? "，含搜索筛选" : ""}）: ` + pth);
};
$("btnAddPoint").onclick = async () => {
  if (S.useCustom) {
    // 自绘模式：同步往当前断面点集加一个点（断面线起点），提交后端并重算，
    // 否则重算以旧点集为准，表格新增行会"复活消失"
    const line = currentProfile().drawLine;
    if (line.length < 2) return log("自绘模式：请先绘制断面线，再新增点", "err");
    const pr = currentProfile();
    // 新点默认放线中点：不与首点（里程 0）重合——放起点会出现两行 0 里程且无法分辨，
    // 编辑错行会把原首点移走而新点留在原位（表现为"只添加了一个点，原来的还在"）
    const mid = pointAtKm(line, lineLenKm(line) / 2);
    const newNo = pr.drawPts.length + 1;
    pr.drawPts.push([mid[0], mid[1], "地点" + newNo]);
    S.map.pts = pr.drawPts.slice();
    updateDrawSources();
    try { await commitCustomPoints(); } catch (e) { log("点提交失败: " + e, "err"); }
    S.__flashRow = newNo;   // 表格渲染时定位高亮新行
    computeDebounced();
    log(`已在「${pr.name}」线中点（约 ${(lineLenKm(line) / 2).toFixed(1)} km）新增地点${newNo}：请修改「里程 km」将其移到目标位置`);
    return;
  }
  const no = (S.table.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) || 0) + 1;
  S.table.push({ no, name: "地点" + no, ch: 0, elev: 0, code: "", tz: "", ts: "", yl: "", tl: "", geo: "", profile: "", admin: "", lith: "", manual: true });
  renderPointsTable();
  log(`已新增地点 ${no}：请填写「里程 km」列，将自动沿线定位并提取土种/高程`);
};
async function resetPointsFromSource() {
  if (!S.result) return;
  const snap = snapshotState();
  S.table = [];
  pushUndo(snap);
  await compute(false);
  renderPointsTable();
  log("断面点表格已恢复为数据源取值");
}
function resetAutoBounds() {
  const snap = snapshotState();
  S.cfg.boundsOverride = null;
  if (S.result) renderFigure(S.result);
  pushUndo(snap);
  log("分段格宽已恢复自动分配（maximin）");
}
/* 页签栏右侧的「更多」：恢复类操作统一收在这里，统一叫“恢复…” */
$("btnPointsMore").onclick = e => { e.stopPropagation(); openMenu($("btnPointsMore"), [
  { icon: "reset", label: "恢复数据源取值", sub: "放弃表格里的手工修改", disabled: !S.result, onClick: resetPointsFromSource },
  { icon: "fit", label: "恢复自动格宽", sub: "撤销拖动过分段边界", disabled: !S.result, onClick: resetAutoBounds }]); };
const __tap = $("btnTableAutoPts");
if (__tap) __tap.onclick = e => {
  e.stopPropagation();
  if (!S.useCustom || currentProfile().drawLine.length < 2) return log("仅自绘断面支持自动布点", "err");
  const pop = openPopover(__tap, `<div class="row" style="margin:0 0 6px;gap:6px"><span class="mini">间距</span><input type="number" id="tblPtInterval" value="${+(S.cfg.ptInterval || 1)}" min="0.1" step="0.1" style="width:64px" title="间隔 km"/><span class="mini">km</span><button type="button" class="btn sm primary" id="btnTblAutoGo">${ic("pin", "sm")}等距布点</button></div>
    <div class="row" style="margin:0;padding-top:6px;border-top:1px solid var(--border)"><button type="button" class="btn sm soft" id="btnTblSmartGo" style="width:100%" title="按沿线真实土壤图斑自动识别土种变化并布点">${ic("section", "sm")}按土种变化智能布点</button></div>`);
  if (!pop) return;
  const inp = $("tblPtInterval");
  inp.oninput = () => { S.cfg.ptInterval = +inp.value || 1; };
  $("btnTblAutoGo").onclick = async () => {
    const iv = +(inp.value || 1);
    S.cfg.ptInterval = iv;
    closeMenu();
    placePointsAlongLine(iv);
    try { await commitCustomPoints(); } catch (err) { log("点提交失败: " + err, "err"); }
    compute(true);
  };
  $("btnTblSmartGo").onclick = () => { closeMenu(); smartPlacePoints(true); };
  inp.focus();
};
$("btnCodesMore").onclick = e => { e.stopPropagation(); openMenu($("btnCodesMore"), [
  { icon: "reset", label: "恢复内置编码", sub: "放弃导入的编码 / 色带", onClick: resetBuiltinCodes },
  { icon: "table", label: "导出编码表 CSV…", sub: "含色值 Hex 与 RGB", onClick: exportCodesCsv }]); };
document.querySelectorAll("#cellBar button[data-mb]").forEach(b => b.onclick = () => {
  const i = +$("cellBar").dataset.i;
  const step = Math.max(0.05, +$("cellStep").value || 0.5);
  const d = +b.dataset.mb * step;
  moveBound(b.dataset.side === "L" ? i : i + 1, d);
});
if ($("cellStartKm")) $("cellStartKm").onchange = e => { const i = +$("cellBar").dataset.i; if (i > 0) setBoundDirect(i, +e.target.value); };
if ($("cellEndKm")) $("cellEndKm").onchange = e => { const i = +$("cellBar").dataset.i; setBoundDirect(i + 1, +e.target.value); };
$("cellBarClose").onclick = () => { S.cfg.cellSel = null; S.cfg.bandSel = null; if (FIG_SCULPT.on) setFigSculptMode(false); else hideCellBar(); if (S.result) renderFigure(S.result); };
if ($("sculptRadPct")) $("sculptRadPct").oninput = e => {
  FIG_SCULPT.radPct = Math.max(0.5, Math.min(100, +e.target.value || 8));
  FIG_SCULPT.radKm = null;
  syncSculptBar();
  const svg = $("figure");
  if (svg && FIG_SCULPT.hoverKm != null) updateSculptGuide(svg, FIG_SCULPT.hoverKm);
};
if ($("sculptRadKm")) {
  const sk = $("sculptRadKm");
  sk.oninput = () => {
    const v = +sk.value;
    if (!isFinite(v) || v < 0.01) return;
    FIG_SCULPT.radKm = v;
    syncSculptBar(true);
    const svg = $("figure");
    if (svg && FIG_SCULPT.hoverKm != null) updateSculptGuide(svg, FIG_SCULPT.hoverKm);
  };
  sk.onchange = () => {
    const v = Math.max(0.01, +sk.value || 0.5);
    FIG_SCULPT.radKm = v;
    syncSculptBar(false);
    const svg = $("figure");
    if (svg && FIG_SCULPT.hoverKm != null) updateSculptGuide(svg, FIG_SCULPT.hoverKm);
  };
}
if ($("sculptUndo")) $("sculptUndo").onclick = () => { doUndo(); syncSculptBar(); };
if ($("sculptReset")) $("sculptReset").onclick = () => {
  if (!Array.isArray(S.cfg.elevEdits) || !S.cfg.elevEdits.length) return;
  const snap = snapshotState();
  S.cfg.elevEdits = [];
  pushUndo(snap);
  syncSculptBar();
  if (S.result) renderFigure(S.result);
  log("已清除全部地形微调，恢复原始 DEM 海拔曲线");
};
/* 行分段编辑条：自由改名 / 自由取色 / 精确起止里程 / 联动对齐 / 拆分 / 合并 / 删段 / 恢复采集 */
const __bt = $("bandText");
if (__bt) {
  let __btT = null;
  armUndo(__bt);
  __bt.oninput = () => {
    const bar = $("cellBar");
    const bKey = bar.dataset.band;
    const segsB = (S.cfg.rowBands || {})[bKey];
    const k = +bar.dataset.bandK;
    if (!Array.isArray(segsB) || !(k >= 0) || k >= segsB.length) return;
    commitArmedUndo(__bt, () => {
      segsB[k].text = __bt.value;
      segsB[k].edited = true;   // 标记人工修改，防止重算 refreshBandTexts 覆盖
      // 编号色带行：仅在用户未手工指定自定义色时，按标准编号或当前层级名称自动匹配对应色
      if (bKey === "code" && !segsB[k].colorManual) {
        const val = String(__bt.value).trim();
        if (val) {
          const lv = S.cfg.colorLevel || "tz";
          const useCounty = S.cfg.codeScheme === "county" && S.builtinCounty;
          const srcTbl = useCounty ? S.builtinCounty : S.builtin;
          const rowsLv = levelCodeRows(srcTbl.codes || [], lv);
          const rec = rowsLv.find(r => String(r.code) === val || String(r[lv] || "") === val);
          if (rec) {
            const col = levelColorOf(srcTbl, lv, rec.tz, rec.ts, rec.yl, rec.tl);
            if (col) {
              segsB[k].color = col;
              if ($("bandColor")) $("bandColor").value = col;
            }
          }
        }
      }
    });
    clearTimeout(__btT);
    __btT = setTimeout(() => renderFigure(S.result), 160);
  };
}
const __bc = $("bandColor");
if (__bc) {
  armUndo(__bc);
  __bc.oninput = () => {
    const bar = $("cellBar");
    const bKey = bar.dataset.band;
    const segsB = (S.cfg.rowBands || {})[bKey];
    const k = +bar.dataset.bandK;
    if (!Array.isArray(segsB) || !(k >= 0) || k >= segsB.length) return;
    commitArmedUndo(__bc, () => {
      segsB[k].color = __bc.value;
      segsB[k].colorManual = true;
      segsB[k].edited = true;
      if (S.result) renderFigure(S.result);
    });
  };
}
function setBandBoundDirect(bKey, bIdx, targetKm) {
  const segsB = (S.cfg.rowBands || {})[bKey];
  const svg = $("figure"), ctx = svg && svg.__dragCtx;
  if (!Array.isArray(segsB) || !ctx || bIdx < 1 || bIdx >= segsB.length) return;
  const minW = Math.max(ctx.spanKm * 0.004, 0.02);
  const lo = segsB[bIdx - 1].a + minW, hi = segsB[bIdx].b - minW;
  const v = Math.min(Math.max(+targetKm || 0, lo), hi);
  const oldV = segsB[bIdx].a;
  if (Math.abs(v - oldV) < 1e-6) { syncBandBarVals(bKey, +$("cellBar").dataset.bandK); return; }
  const snap = snapshotState();
  segsB[bIdx - 1].b = v; segsB[bIdx].a = v;
  segsB[bIdx - 1].edited = true; segsB[bIdx].edited = true;
  if (S.cfg.bandLinkSync && S.cfg.rowBands) {
    const tol = Math.max((S.result ? S.result.total_km : 10) * 0.008, 0.04);
    Object.keys(S.cfg.rowBands).forEach(rk => {
      if (rk === bKey) return;
      const arr = S.cfg.rowBands[rk];
      if (!Array.isArray(arr) || arr.length < 2) return;
      let bestI = -1, bestD = tol;
      for (let j = 1; j < arr.length; j++) {
        const d = Math.abs((arr[j].a ?? 0) - oldV);
        if (d <= bestD) { bestD = d; bestI = j; }
      }
      if (bestI >= 1) {
        const lv = Math.min(Math.max(v, arr[bestI - 1].a + minW), arr[bestI].b - minW);
        arr[bestI - 1].b = lv; arr[bestI].a = lv;
        arr[bestI - 1].edited = true; arr[bestI].edited = true;
      }
    });
  }
  pushUndo(snap);
  renderFigure(S.result);
  syncBandBarVals(bKey, +$("cellBar").dataset.bandK);
}
if ($("bandStartKm")) $("bandStartKm").onchange = e => {
  const bar = $("cellBar"); const k = +bar.dataset.bandK;
  if (bar.dataset.band && k >= 1) setBandBoundDirect(bar.dataset.band, k, +e.target.value);
};
if ($("bandEndKm")) $("bandEndKm").onchange = e => {
  const bar = $("cellBar"); const k = +bar.dataset.bandK;
  if (bar.dataset.band && k >= 0) setBandBoundDirect(bar.dataset.band, k + 1, +e.target.value);
};
if ($("bandLinkSync")) $("bandLinkSync").onchange = e => {
  S.cfg.bandLinkSync = !!e.target.checked;
  log(S.cfg.bandLinkSync ? "已开启「联动对齐」：拖动或调整边界时同位置的其他行分隔线将同步移动" : "已关闭「联动对齐」：各行分隔线独立自由拖动");
};
const __bs = $("bandSplit");
if (__bs) __bs.onclick = () => {
  const bar = $("cellBar");
  const bKey = bar.dataset.band;
  const segsB = (S.cfg.rowBands || {})[bKey];
  const k = +bar.dataset.bandK;
  const svg = $("figure"), ctx = svg.__dragCtx;
  if (!Array.isArray(segsB) || !(k >= 0) || k >= segsB.length || !ctx) return;
  const sg = segsB[k];
  const minW = Math.max(ctx.spanKm * 0.004, 0.02);
  if (sg.b - sg.a < minW * 2) { log("该段太窄，无法再拆分"); return; }
  const snap = snapshotState();
  const v = (sg.a + sg.b) / 2;
  segsB.splice(k, 1,
    { ...sg, a: sg.a, b: v, edited: true, nos: Array.isArray(sg.nos) ? sg.nos.slice() : undefined },
    { ...sg, a: v, b: sg.b, edited: true, nos: Array.isArray(sg.nos) ? sg.nos.slice() : undefined },
  );
  selectBandCell(bKey, k);
  pushUndo(snap);
};
const __bm = $("bandMerge");
if (__bm) __bm.onclick = () => {
  const bar = $("cellBar");
  const bKey = bar.dataset.band;
  const segsB = (S.cfg.rowBands || {})[bKey];
  const k = +bar.dataset.bandK;
  if (!Array.isArray(segsB) || !(k >= 0) || k >= segsB.length - 1) { log("已是最后一段，无右段可合并"); return; }
  const snap = snapshotState();
  const L = segsB[k], R = segsB[k + 1];
  const nosM = [].concat(L.nos || (L.no != null ? [L.no] : []), R.nos || (R.no != null ? [R.no] : []));
  segsB.splice(k, 2, { ...L, a: L.a, b: R.b, text: L.text || R.text || "", color: L.color || R.color, edited: true, nos: nosM.length ? nosM : undefined });
  selectBandCell(bKey, k);
  pushUndo(snap);
};
const __bd = $("bandDelete");
if (__bd) __bd.onclick = () => {
  const bar = $("cellBar");
  const bKey = bar.dataset.band;
  const segsB = (S.cfg.rowBands || {})[bKey];
  const k = +bar.dataset.bandK;
  if (!Array.isArray(segsB) || segsB.length <= 1 || k < 0 || k >= segsB.length) return;
  const snap = snapshotState();
  const sg = segsB[k];
  if (k > 0) {
    segsB[k - 1].b = sg.b;
    segsB[k - 1].edited = true;
    segsB.splice(k, 1);
    selectBandCell(bKey, k - 1);
  } else {
    segsB[1].a = sg.a;
    segsB[1].edited = true;
    segsB.splice(0, 1);
    selectBandCell(bKey, 0);
  }
  pushUndo(snap);
  log(`已删除第 ${k + 1} 段并由邻段自动补齐`);
};
const __br = $("bandResetRow");
if (__br) __br.onclick = () => {
  const bar = $("cellBar");
  const bKey = bar.dataset.band;
  const rw = (S.cfg.rows || []).find(r => r.key === bKey);
  if (!rw || !S.result) return;
  const snap = snapshotState();
  const fresh = initBandSegs(rw);
  if (fresh) {
    if (!S.cfg.rowBands) S.cfg.rowBands = {};
    S.cfg.rowBands[bKey] = fresh;
  }
  S.cfg.bandSel = null; hideCellBar();
  pushUndo(snap);
  renderFigure(S.result);
  log(`「${rw.label}」行已恢复为默认采集结果`);
};
/* 图上单击断面点快捷编辑条：改名 / 改高程 / 改里程 / 隐藏此点 / 删点 */
const __ptFind = () => {
  const no = $("cellBar")?.dataset?.ptNo;
  if (!no) return null;
  const idx = S.table.findIndex(r => String(r.no) === String(no));
  return idx >= 0 ? { no, idx, row: S.table[idx] } : null;
};
if ($("ptBarName")) {
  const inp = $("ptBarName");
  inp.onfocus = () => { inp.__snap = snapshotState(); };
  inp.onchange = () => {
    const f = __ptFind(); if (!f) return;
    const snap = inp.__snap || snapshotState(); inp.__snap = null;
    f.row.name = inp.value; f.row.manual = true;
    pushUndo(snap);
    applyRowEdit(f.idx, "name", inp.value);
    renderPointsTable();
  };
}
if ($("ptBarElev")) {
  const inp = $("ptBarElev");
  inp.onfocus = () => { inp.__snap = snapshotState(); };
  inp.onchange = () => {
    const f = __ptFind(); if (!f) return;
    const v = +inp.value; if (!isFinite(v)) return;
    const snap = inp.__snap || snapshotState(); inp.__snap = null;
    f.row.elev = +v.toFixed(1); f.row.manual = true; f.row.elevManual = true;
    pushUndo(snap);
    applyRowEdit(f.idx, "elev", f.row.elev);
    renderPointsTable();
  };
}
if ($("ptBarCh")) {
  const inp = $("ptBarCh");
  inp.onfocus = () => { inp.__snap = snapshotState(); };
  inp.onchange = () => {
    const f = __ptFind(); if (!f) return;
    const v = +inp.value; if (!isFinite(v) || v < 0) return;
    const snap = inp.__snap || snapshotState(); inp.__snap = null;
    f.row.ch = +v.toFixed(3); f.row.manual = true; f.row.chManual = true;
    pushUndo(snap);
    applyRowEdit(f.idx, "ch", f.row.ch);
    renderPointsTable();
  };
}
if ($("ptBarHide")) $("ptBarHide").onclick = () => {
  const f = __ptFind(); if (!f) return;
  const snap = snapshotState();
  f.row.lbl = false;
  pushUndo(snap);
  hideCellBar();
  renderPointsTable();
  if (S.result) renderFigure(S.result);
  log(`已隐藏点「${f.row.name || f.row.no}」的图上标记与标注（可在底部表格「标」列重新勾选恢复）`);
};
if ($("ptBarDel")) $("ptBarDel").onclick = () => {
  const f = __ptFind(); if (!f) return;
  hideCellBar();
  deletePoint(f.idx);
};
const cs2 = $("codeSearch");
if (cs2) cs2.oninput = renderCodesTable;
/* 页签切换：面板与页签栏右侧的工具一起换 */
function syncTabTools() {
  const cur = (document.querySelector(".tab.active") || {}).dataset;
  document.querySelectorAll(".pane-only").forEach(s => s.classList.toggle("on", !!cur && s.dataset.pane === cur.tab));
}
document.querySelectorAll(".tab").forEach(t => t.onclick = () => {
  document.querySelectorAll(".tab").forEach(x => x.classList.remove("active"));
  t.classList.add("active");
  document.querySelectorAll(".tabpanes > .pane").forEach(p => p.classList.remove("active"));
  $("pane-" + t.dataset.tab).classList.add("active");
  const ft = $("fmTabs");
  if (ft && ft.classList.contains("collapsed")) { ft.classList.remove("collapsed"); figZoomApply(); }
  syncTabTools();
});
syncTabTools();
/* 工作台底部表格区：拖拽分隔条自由调高（110~420 px） + 一键收起/展开 */
(() => {
  const sp = $("fmSplitter"), ft = $("fmTabs"), tg = $("btnTabsToggle");
  if (tg && ft) tg.onclick = () => {
    ft.classList.toggle("collapsed");
    setTimeout(figZoomApply, 0);
  };
  if (sp && ft) sp.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    e.preventDefault();
    ft.classList.remove("collapsed");
    const y0 = e.clientY, h0 = ft.getBoundingClientRect().height;
    sp.classList.add("dragging");
    const move = ev => {
      const nh = Math.max(110, Math.min(420, Math.round(h0 - (ev.clientY - y0))));
      ft.style.height = nh + "px";
      figZoomApply();
    };
    const up = () => {
      sp.classList.remove("dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
})();

/* ---------------- 内置表加载与启动 ---------------- */
async function loadBuiltin() {
  try {
    const bt = await invoke("builtin_tables");
    S.builtin.codes = bt.codes || [];
    S.builtin.colors = bt.colors || [];
    S.builtin.tlNames = bt.tl_names || [];
    S.builtin.colorByName = {}; S.builtin.colorByLevel = {};
    (S.builtin.colors || []).forEach(cc => {
      const hx = cc.hex || cc.color, nm = cc.name || cc.tl;
      S.builtin.colorByName[nm] = hx;
      if (cc.level) S.builtin.colorByLevel[cc.level + "|" + nm] = hx;
    });
    S.builtinCounty = null;
    if (bt.county) {
      const m = {}, ml = {};
      (bt.county.colors || []).forEach(cc => {
        const hx = cc.hex || cc.color, nm = cc.name || cc.tl;
        m[nm] = hx;
        if (cc.level) ml[cc.level + "|" + nm] = hx;
      });
      S.builtinCounty = { codes: bt.county.codes || [], colorByName: m, colorByLevel: ml };
    }
    renderCodesTable();
    buildSidebar();
  } catch (e) { /* 未初始化时忽略 */ }
}
/* 表格分类层级切换：土种 ↔ 土属 ↔ 亚类 ↔ 土类（同步色带行标题、顺序编号、层级色、对应名称行、底部表格与编码表） */
async function applyColorLevel(v) {
  const lv = COLOR_LV_META[v] ? v : "tz";
  const snap = snapshotState();
  S.cfg.colorLevel = lv;
  S.cfg.cellSel = null; S.cfg.bandSel = null; hideCellBar();
  syncRowsForColorLevel(S.cfg.rows, lv);
  (S.table || []).forEach(r => { if (r) { r.code = ""; r.codeManual = false; } });   // 清空旧层级编号，由后端按新层级重算
  if (S.result && $("figure") && $("figure").__dragCtx) {
    await compute(true);
    S.cfg.rows.forEach(rw => {
      if (rw.band && (rw.key === "code" || COLOR_LV_KEYS.includes(rw.key))) {
        const cur = S.cfg.rowBands && S.cfg.rowBands[rw.key];
        const locked = rw.key !== "code" && Array.isArray(cur) && cur.some(sg => sg.edited || sg.colorManual);
        if (!locked) {
          const sg = initBandSegs(rw);
          if (sg) { if (!S.cfg.rowBands) S.cfg.rowBands = {}; S.cfg.rowBands[rw.key] = sg; }
        }
      }
    });
    renderFigure(S.result);
  }
  renderPointsTable();
  renderCodesTable();
  buildSidebar();
  pushUndo(snap);
  log(`表格分类层级已切换为「${COLOR_LV_META[lv].name}」（${COLOR_LV_META[lv].codeLabel} + ${COLOR_LV_META[lv].name}级色带）`);
}
/* 编码方案切换：全省统一 ↔ 区县重编（重算编号/颜色 → 拉方案表 → band 快照按新值序列重建） */
async function applyCodeScheme(v) {
  const snap = snapshotState();
  S.cfg.codeScheme = v;
  S.cfg.cellSel = null; S.cfg.bandSel = null; hideCellBar();
  (S.table || []).forEach(r => { if (r) { r.code = ""; r.codeManual = false; } });
  if (S.result && $("figure") && $("figure").__dragCtx) {
    await compute(false);
    await loadBuiltin();
    if (S.useCustom) await compute(false);   // 首次切区县拉回 S.builtinCounty 后同步自绘 manual 行色号
    S.cfg.rows.forEach(rw => {
      if (rw.band) {
        const sg = initBandSegs(rw);
        if (sg) { if (!S.cfg.rowBands) S.cfg.rowBands = {}; S.cfg.rowBands[rw.key] = sg; }
      }
    });
    renderFigure(S.result);
  } else {
    await loadBuiltin();
  }
  renderPointsTable();
  renderCodesTable();
  pushUndo(snap);
  log(S.cfg.codeScheme === "county" ? "已切换区县重编：土种按面积重编与配色，土属/亚类/土类保留统一顺序编号并按面积梯度配色" : "已切换全省统一编码");
}
(async () => {
  buildSidebar();
  renderPointsTable();
  try {
    const dir = await invoke("gdal_default_dir");
    if (dir) {
      S.gdal.dir = dir;
      await initGdal(dir);
      await loadBuiltin();
    }
  } catch (e) { /* 便携目录缺失时由「图层」组手动初始化 */ }
  setWorkspace("map");
  setTimeout(() => { initMapLibre(); }, 60);   // 主界面常驻地图
  if (S.soil.meta && S.dem.meta) refreshMap();
  // 启动检查自动草稿：有未保存草稿时提供非侵入式恢复入口
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && d.state && Date.now() - (d.savedAt || 0) < 7 * 86400 * 1000) {
        const tm = new Date(d.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        uiToast(`检测到上次未保存草稿（${tm}）`, "恢复草稿", async () => {
          await applyProject(d.state);
          log("已从自动草稿恢复上次会话");
          if (S.soil.meta && S.dem.meta) compute(true);
        }, 8000);
      }
    }
  } catch (_) {}
})();
