# 项目记忆 —— 土壤断面制图工具

## 构建与打包流程（Manba 指定，后续按此执行）

### 1. 代码结构
- 前端：`dist/`（app.js 纯 JS + index.html + style.css），**修改后必须重新 cargo build 才会嵌入 exe**（frontendDist 编译期打包）
- 后端：`src-tauri/src/`（commands.rs / pipeline.rs / gdal_ffi.rs / builtin.rs）
- 内置资源：`src-tauri/resources/*.json` 经 `include_str!` 编译进 exe（改 resources 也需重编）
- GDAL：动态加载 `app_gdal_env/Lib/site-packages/rasterio.libs`（开发），便携版用 exe 同级 `gdal/` 目录（gdal*.dll + gdal_data/ + proj_data/）

### 2. 构建（完整命令）
```bash
taskkill //IM soil-section-studio.exe //F 2>/dev/null   # exe 被占用会构建失败(os error 5)
cd soil-section-studio/src-tauri && cargo build --release
```
- 前端改动同样走上面命令（无前端构建步骤）
- 编译要求零警告（死代码/未用导入一律清理）

### 3. 全量测试（构建后必跑）
- 后端：`cargo run --release --bin fulltest` → 必须 41/41 PASS（含地图经纬度范围、坐标系缺失、断面点坐标、DEM 四角、翻转断面对齐、采样间距 > 250 m 外延、平滑容差回归、空间索引查询 = 逐个图斑扫描、索引对极端 / 非数值坐标查询安全、含无几何要素的图层、地理坐标系图层的显示容差换算、土壤图显示数据按视口/缩放级别取、粗几何容差按图层范围定且碎斑在全精度里保留）
- UI 全量：启动真实程序（带 CDP），用分步验证脚本覆盖各模块
```bash
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" ./target/release/soil-section-studio.exe &
# CDP 脚本：原生 WebSocket + Runtime.evaluate；拖动验证必须用 Input.dispatchMouseEvent 真实鼠标序列
#（禁止用合成 DragEvent——Tauri 拦截原生 drag 会话，合成事件会给出虚假通过）
```
- 测试数据：4326 坐标测试线/点必须造在 DEM 范围内（约 105.3E, 25.1N），否则高程采样为 0

界面回归的固定做法（脚本放工作区 `_dev_tmp/`，不进仓库：几套回归脚本留着复用，一次性补丁和探针用后删除）：
- **测试窗口必须隐藏、同一时间只开一个实例**：用 `_dev_tmp/launch_hidden.ps1`（Start-Process -WindowStyle Hidden + 轮询 ShowWindow 隐藏）带 CDP 端口启动，`winstate.ps1` 核对可见窗口数为 0；启动新实例前先 taskkill 旧实例。隐藏窗口照样能 CDP 截图、发真实鼠标键盘事件。
- **Boss 的原始数据只读**：大数据测试一律用拷贝到 `_dev_tmp/bigdata/` 的副本，不走 I: 盘原件。
- 现有套件与基线：断面装饰 91 项（装饰全流程、装饰关闭时出图与 v0.0.7 逐字节一致、符号库 62 种定义完整与自动匹配、褶皱预设、失效花纹、带文字花纹的导出、预览缩放与平移、河流整体拖动 / 河名轴向死区 / 手柄可点区域、表层色带厚度自动与手动）、大数据 21 项（6.9 万图斑的市级图层 5 秒左右出图、字段名非 TL/YL/TS/TZ 的图层首次装载即映射、放大按视口重取、重新装载内存不翻倍、合成 20 万图斑断面计算与原县级图层一致、30 万图斑的市级图层）、小数据 10 项（县级原图、3 千图班子集整层全精度、地理坐标系图层 EPSG:4214、带 Z 值的双部件多面体）。改到地图取数 / 断面渲染后这三套都要在新编译的 exe 上重跑。测试数据由 `make_subset.py` / `make_synthetic.py` 从测试数据的县级图层副本生成，大数据副本从 I 盘复制（用完删掉）。
- CDP 坑：`window.__TAURI_INTERNALS__.invoke` 不可改写（拦截不了导出，点导出会弹原生保存框——测试里改为复刻导出流程）；读 `e.target` 的事件处理器要 `dispatchEvent(new Event("change"))`；引擎的双击判定窗口 450 ms；`cut -c` 会截坏中文输出。

### 4. 便携版打包
```python
# 结构：土壤断面制图工具/{土壤断面制图工具.exe, gdal/{*.dll, gdal_data/, proj_data/}, 使用说明.txt}
# exe 拷自 target/release/soil-section-studio.exe（重命名）
# gdal 内容拷自 app_gdal_env/Lib/site-packages/rasterio.libs(全部dll) + rasterio/{gdal_data,proj_data}
# zip 用 python zipfile（UTF-8 flag），排除 temp/ 运行缓存；打包后用 Expand-Archive 验证中文文件名
```
- 产物：`土壤断面制图工具-便携版.zip`（约 26MB）
- 程序零 Python 运行时依赖（历史 py 为原型脚本，功能已移植 Rust；如需源码保护另做 JS 混淆，Manba 会另行通知）

### 5. 关键约定
- 窗口 title / productName：`土壤断面制图工具 SoilSection Mapper`
- 图层列表顶 = 地图顶层（QGIS 惯例）；新图层插入列表顶部
- 拖动排序：纯指针实现（mousedown/mousemove/mouseup），禁用 HTML5 draggable（Tauri dragDropEnabled=false）
- 识别为显式模式（mapmode=identify 才弹图斑属性）
- DEM/土壤图装载后才出现在图层列表；空剖面不占图层项
- 大数据土壤图：地图上的土壤层数据来自 `soil_view`（二进制：文件头 + JSON 头 + f64 坐标），**不要整层转 GeoJSON 文本**；后端一切按图斑取几何都走 `GridIndex`（不要线性扫全部图斑）；前端按视口 / 缩放级别取数（`soilViewUpdate` / `soilViewLive`），`ML.soilGeo` 必须与地图源保持同步。新增需要土壤图几何的功能要按十万级图斑考虑。
- 断面装饰（`S.cfg.deco`，随项目保存）：花纹用 SVG `<pattern>`，图上手柄等界面元素带 `data-ui`，导出 PNG/SVG 时整体剔除；装饰全关时必须保证纯净输出（无任何装饰图元、不生成空的装饰 `<g>` 分组、不增加图例高度或额外边距）。
- 预览缩放（`FIGZ`，不入项目文件）与拖动引擎共用同一套图坐标换算（取宽高比例里较小的那个）；按鼠标位移操作的拖动以按下时的位置 `st.km0 / st.xy0` 为参照。表层色带厚度：`terrBandAuto` + `terrBandH`（手动 0 = 不画），判定统一走 `bandAutoOf`。
- 地质符号库：`LITH` 表（app.js）定义花纹单元，`LITH_GROUPS` 决定分组与下拉顺序，两者要同步；单元必须能无缝平铺（跨边界的元素两边各画一份）。名称 → 花纹的自动匹配在 `lithKeyOf`（先岩石名、再成因类型，长词优先）；手工指定的花纹键要先确认还在 `LITH` 里再用。
- GDAL 几何类型码有两种编码：带 Z 的几何从 `OGR_G_GetGeometryType` 读出来是旧式 `0x8000000X`（按 i32 是负数），图层定义里是 1000 起的 ISO 式；判平面类型两种都要兼容，不能只取模或只清标志位。
- 土壤图字段的自动匹配（`autoMatchFields`）在首次装载前用的是打开文件时取到的图层字段表（`S.soil.layers`）；改这段要保证字段名不是 TL/YL/TS/TZ 的图层第一次装载属性就对得上。

### 6. 重大改动完整交付与远端同步规范（Boss 指定，后续大改动必须完整执行）
每次有较大的功能升级、渲染/界面改版或版本迭代完成以后，必须自动串行完成以下整套交付闭环，确保本地产物、文档插图与 GitHub 远端完全一致：
1. **版本号升级与零警告编译**：更新 `src-tauri/tauri.conf.json` 版本号；`taskkill` 清旧进程后执行 `cargo build --release`（0 警告）。
2. **全量自动化验证**：运行后端 `cargo run --release --bin fulltest`（全部 PASS）+ 隐藏窗口 CDP 界面回归与本次改动专项测试脚本（全部 PASS，核对可见窗口数为 0）。
3. **更新文档与实机插图（零地区名脱敏）**：通过隐藏窗口脚本重新截取受影响的 `screenshots/` 高清实机插图并人工视觉复核；同步更新 `README.md` 与 `README.en.md` 的功能说明、版本变化与插图引用；**公开仓库的 README、插图、提交说明和 Release 说明严禁出现具体县/市/省等地区名称**。
4. **便携版打包与独立解压验机**：运行 `D:/worker_code/.venvgis/Scripts/python.exe _dev_tmp/make_pkg.py <新版本号>`，自动同步更新 `土壤断面制图工具/土壤断面制图工具.exe`、在标准 `releases/` 目录生成 `SoilSection-Mapper-vX.Y.Z-portable.zip` 与 `土壤断面制图工具-便携版.zip`，并**自动清理 `releases/` 中的旧版本 zip 及历史 `_pkg_v*` 残留目录**；随后独立解压到临时目录跑 `_dev_tmp/test_pkg.py` 隐藏窗口验机 PASS 并清理临时解压目录。
5. **本地提交 + 远端净化同步推送**：
   - 先在本地 `main` 提交全部变更并确保工作树干净；
   - 由于公开 `origin/main` 维护的是无地区名泄露的净化提交链，使用 `git -c user.name="runker54" -c user.email="runker54@gmail.com" commit-tree HEAD^{tree} -p origin/main -m "<无地区名发布提交说明>"` 生成快进公开提交并推送到 `origin/main`（保留本地 `main` 完整开发历史不丢失）；
   - 在该公开提交上打附注标签 `vX.Y.Z` 并推送 `refs/tags/vX.Y.Z`。
6. **发布 GitHub Release 并核验**：用 `gh release create vX.Y.Z` 上传 `releases/SoilSection-Mapper-vX.Y.Z-portable.zip` 并附中文详细 Release Notes（零地区名）；最后用 `gh release view` 与 `git ls-remote origin` 核验 `origin/main`、`vX.Y.Z^{}` 与 Release 附件 SHA-256 全部一致。
7. **发布后清理**：清理 `_dev_tmp/` 下本次新增的一次性探针/截图缓存，核对本地工作区无过期发布包或临时垃圾。

### 7. 标准化本地工作区目录结构（Boss 指定，长期维护）
工作区根目录 `E:\zcode_worker\土壤类型断面图\` 按以下规范保持整洁，禁止在根目录堆放临时目录、一次性脚本或历代发布包：
```
土壤类型断面图/
├── soil-section-studio/     # 核心源码 Git 仓库（dist / src-tauri / screenshots / docs / test-fixtures）
├── 土壤断面制图工具/         # 当前最新版便携软件目录（可直接运行；禁止留存 temp/ 运行缓存）
├── releases/                # 当前最新版便携版压缩包（仅保留最新一版 zip，发新版时自动删除旧包）
├── app_gdal_env/            # 开发构建与 fulltest 依赖的 GDAL 3.10 运行时
├── _dev_tmp/                # 仅保留可复用自动化工具（cdp.py / launch_hidden.ps1 / winstate.ps1 / make_pkg.py / shot_readme.py / test_*.py / make_subset.py / make_synthetic.py）
├── _archive/                # 历史原型脚本与地质图例参考资料归档（只读参考，不参与构建）
└── (本地测试数据原件)         # 土壤图/线点 .gdb、dem.tif、编码/色带 .xlsx（fulltest 与 cdp 固定路径依赖，保持根目录不动）
```
- 临时性测试产物（如 `_t_export/`、`.playwright-mcp/`、`_dev_tmp/shots/`、`_dev_tmp/mockups/`、一次性 `patch_*.py` / `probe*.py`）用完即删；
- 历史发布包只保留在 GitHub Releases 远端，本地 `releases/` 始终仅留当前最新版本。
