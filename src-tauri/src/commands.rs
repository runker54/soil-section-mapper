//! Tauri 命令层：数据源装载、断面计算、文件对话框/读写、内置表。
use crate::gdal_ffi::{self, get, Envelope, GDT_FLOAT64, WKB_POINT};
use crate::pipeline::*;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::State;

pub struct AppState {
    pub builtin2: Option<crate::builtin::Builtin>,
    /// 区县编码/配色方案缓存（按当前土壤图土种面积生成；换图失效）
    pub county: Option<crate::builtin::Builtin>,
    pub line_src: Option<VectorSrc>,
    pub point_src: Option<VectorSrc>,
    pub soil_src: Option<VectorSrc>,
    pub dem: Option<DemSrc>,
    pub custom_line: Option<(Vec<Vec<(f64, f64)>>, i32)>,
    pub custom_points: Option<(Vec<(f64, f64, String)>, i32)>,
    pub dem_image: Option<DemImage>,
}

pub type SharedState = Mutex<AppState>;

fn lock_st<'a>(s: &'a SharedState) -> std::sync::MutexGuard<'a, AppState> {
    s.lock().unwrap_or_else(|e| e.into_inner())
}

fn zone_color_key(b: &crate::builtin::Builtin, z: &Value) -> String {
    let k = z.get("color_key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !k.is_empty() && b.color_by_name.contains_key(&k) { return k; }
    let nm = z.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if b.color_by_name.contains_key(&nm) { return nm; }
    if let Some(stripped) = nm.strip_suffix('带') {
        let stripped = stripped.to_string();
        if b.color_by_name.contains_key(&stripped) { return stripped; }
    }
    k
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string()
}
fn f_opt(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(|x| x.as_f64())
}
fn i_opt(v: &Value, k: &str) -> Option<i64> {
    v.get(k).and_then(|x| x.as_i64())
}

/// 平面几何类型码（兼容旧式 0x8000000X 与 ISO 1000/2000/3000 编码）：
/// 1=Point, 2=LineString, 3=Polygon, 4=MultiPoint, 5=MultiLineString
fn flat_geom_type(g: &crate::gdal_ffi::Gdal, geom: crate::gdal_ffi::HGeom) -> u32 {
    if geom.is_null() { return 0; }
    let gt = unsafe { (g.f.ogr_g_get_geometry_type)(geom) } as u32;
    (gt & 0x0FFF_FFFF) % 1000
}

/// 仅提取点几何坐标（过滤线/面幽灵要素，兼容 MultiPoint）
fn point_xy_of(g: &crate::gdal_ffi::Gdal, geom: crate::gdal_ffi::HGeom) -> Option<(f64, f64)> {
    let ft = flat_geom_type(g, geom);
    unsafe {
        if ft == 1 {
            if (g.f.ogr_g_get_point_count)(geom) > 0 {
                return Some(((g.f.ogr_g_get_x)(geom, 0), (g.f.ogr_g_get_y)(geom, 0)));
            }
        } else if ft == 4 {
            let n = (g.f.ogr_g_get_geometry_count)(geom);
            for i in 0..n {
                let sub = (g.f.ogr_g_get_geometry_ref)(geom, i);
                if !sub.is_null() && (g.f.ogr_g_get_point_count)(sub) > 0 {
                    return Some(((g.f.ogr_g_get_x)(sub, 0), (g.f.ogr_g_get_y)(sub, 0)));
                }
            }
        }
    }
    None
}

/// 仅判定线几何（LineString / MultiLineString）
fn is_line_geom(g: &crate::gdal_ffi::Gdal, geom: crate::gdal_ffi::HGeom) -> bool {
    let ft = flat_geom_type(g, geom);
    ft == 2 || ft == 5
}

/// 解析点编号：兼容纯数字（"1"）以及旧版导出的带前缀编号（"点1" / "地点1" / "P1"）
fn parse_point_no(raw: &str) -> Option<i64> {
    let s0 = raw.trim();
    if s0.is_empty() { return None; }
    if let Ok(n) = s0.parse::<i64>() { return Some(n); }
    for pfx in ["地点", "点", "P", "p", "#"] {
        if let Some(rest) = s0.strip_prefix(pfx) {
            if let Ok(n) = rest.trim().parse::<i64>() { return Some(n); }
        }
    }
    None
}

/// 地图点要素显示名优选：优先取地名/名称类字段，避免倒序取到编号或面积字段
fn pick_point_label(fields: &[String], attrs: &std::collections::HashMap<String, String>) -> String {
    for k in ["地名", "地点名称", "名称", "点名", "NAME", "name", "Name", "名字"] {
        if let Some(v) = attrs.get(k) {
            let t = v.trim();
            if !t.is_empty() { return t.to_string(); }
        }
    }
    fields.iter()
        .find_map(|fd| attrs.get(fd).map(|v| v.trim()).filter(|v| !v.is_empty()).map(|v| v.to_string()))
        .unwrap_or_default()
}

#[tauri::command]
pub fn gdal_init(dir: String) -> Result<Value, String> {
    let g = gdal_ffi::init(&dir)?;
    Ok(json!({"version": g.version()}))
}

/// 当前生效的内置表（用户导入覆盖优先）
pub fn blt(st: &AppState) -> &crate::builtin::Builtin {
    st.builtin2.as_ref().unwrap_or_else(|| crate::builtin::get())
}

/// 区县编码/配色方案：聚合当前土壤图各土种图斑面积 → 按全省编码表顺序重排（保留红壤类靠前等
/// 分类排序规律）→ 从 1 连续重编号；配色取土类推荐色调的色标梯度，同土类内面积大→淡、
/// 面积小→浓（稀有小图斑最醒目，土壤图制图惯例）；土种数超出色标级数时相邻级间插值。
fn build_county(soil: &VectorSrc, base: &crate::builtin::Builtin) -> crate::builtin::Builtin {
    use std::collections::HashMap;
    // tz -> (tl, yl, ts, area)
    let mut agg: HashMap<String, (String, String, String, f64)> = HashMap::new();
    for f in soil.feats.iter() {
        let tz = f.attrs.get("TZ").cloned().unwrap_or_default();
        if tz.is_empty() { continue; }
        let tl = f.attrs.get("TL").cloned().unwrap_or_default();
        let yl = f.attrs.get("YL").cloned().unwrap_or_default();
        let ts = f.attrs.get("TS").cloned().unwrap_or_default();
        let area: f64 = f.attrs.get("MJ_M2").and_then(|v| v.trim().parse().ok()).unwrap_or(0.0);
        let e = agg.entry(tz).or_insert((tl.clone(), yl.clone(), ts.clone(), 0.0));
        e.3 += area;
        if e.0.is_empty() { e.0 = tl; }
        if e.1.is_empty() { e.1 = yl; }
        if e.2.is_empty() { e.2 = ts; }
    }
    if agg.is_empty() {
        return crate::builtin::build(json!([]), json!([]));
    }
    // 全省顺序索引（codes 数组序 = 土类首现序 + 组内序）
    let order: HashMap<String, usize> = base.codes.as_array().map(|a| {
        a.iter().enumerate().filter_map(|(i, r)| {
            r.get("tz").and_then(|v| v.as_str()).map(|tz| (tz.to_string(), i))
        }).collect()
    }).unwrap_or_default();
    // (tz, tl, yl, ts, area)
    let mut list: Vec<(String, String, String, String, f64)> = agg
        .into_iter()
        .map(|(tz, (tl, yl, ts, area))| (tz, tl, yl, ts, area))
        .collect();
    list.sort_by(|a, b| {
        let oa = order.get(&a.0).copied().unwrap_or(usize::MAX);
        let ob = order.get(&b.0).copied().unwrap_or(usize::MAX);
        oa.cmp(&ob).then_with(|| a.0.cmp(&b.0))
    });
    // 颜色：按土类分组（保持重排顺序），组内面积降序取梯度档（0=最淡…n-1=最浓）；同步为土属/亚类按面积生成梯度色
    let mut groups: Vec<(String, Vec<usize>)> = Vec::new();
    for (i, item) in list.iter().enumerate() {
        if let Some(g) = groups.iter_mut().find(|(t, _)| *t == item.1) { g.1.push(i); }
        else { groups.push((item.1.clone(), vec![i])); }
    }
    let mut ts_agg: HashMap<(String, String), f64> = HashMap::new();
    let mut yl_agg: HashMap<(String, String), f64> = HashMap::new();
    let base_by_tz: HashMap<String, (String, String)> = base.codes.as_array().map(|a| {
        a.iter().filter_map(|r| {
            let tz = r.get("tz").and_then(|v| v.as_str()).unwrap_or("").trim();
            if tz.is_empty() { return None; }
            let yl = r.get("yl").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let ts = r.get("ts").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            Some((tz.to_string(), (yl, ts)))
        }).collect()
    }).unwrap_or_default();
    for f in soil.feats.iter() {
        let tl = f.attrs.get("TL").cloned().unwrap_or_default();
        let tz = f.attrs.get("TZ").cloned().unwrap_or_default();
        let mut yl = f.attrs.get("YL").cloned().unwrap_or_default();
        let mut ts = f.attrs.get("TS").cloned().unwrap_or_default();
        if (yl.is_empty() || ts.is_empty()) && !tz.is_empty() {
            if let Some((byl, bts)) = base_by_tz.get(&tz) {
                if yl.is_empty() { yl = byl.clone(); }
                if ts.is_empty() { ts = bts.clone(); }
            }
        }
        let area: f64 = f.attrs.get("MJ_M2").and_then(|v| v.trim().parse().ok()).unwrap_or(0.0);
        if !ts.is_empty() { *ts_agg.entry((tl.clone(), ts)).or_insert(0.0) += area; }
        if !yl.is_empty() { *yl_agg.entry((tl.clone(), yl)).or_insert(0.0) += area; }
    }
    let mut colors: Vec<Value> = Vec::new();
    for (tl, idxs) in &groups {
        let mut sorted = idxs.clone();
        sorted.sort_by(|&a, &b| list[b].4.partial_cmp(&list[a].4).unwrap_or(std::cmp::Ordering::Equal));
        let n = sorted.len();
        for (rank, &i) in sorted.iter().enumerate() {
            let col = crate::builtin::ramp_color(tl, rank, n)
                .unwrap_or_else(|| base.color_of_level("tz", &list[i].0, "", "", tl));
            colors.push(json!({"level": "土种", "name": list[i].0, "hex": col}));
        }
        // 土属级按面积梯度着色
        let mut tsl: Vec<(String, f64)> = ts_agg.iter().filter(|((t, _), _)| t == tl).map(|((_, s), &a)| (s.clone(), a)).collect();
        tsl.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then_with(|| a.0.cmp(&b.0)));
        let nts = tsl.len();
        for (rank, (nm, _)) in tsl.iter().enumerate() {
            let col = crate::builtin::ramp_color(tl, rank, nts)
                .unwrap_or_else(|| base.color_of_level("ts", "", nm, "", tl));
            colors.push(json!({"level": "土属", "name": nm, "hex": col}));
        }
        // 亚类级按面积梯度着色
        let mut yll: Vec<(String, f64)> = yl_agg.iter().filter(|((t, _), _)| t == tl).map(|((_, s), &a)| (s.clone(), a)).collect();
        yll.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then_with(|| a.0.cmp(&b.0)));
        let nyl = yll.len();
        for (rank, (nm, _)) in yll.iter().enumerate() {
            let col = crate::builtin::ramp_color(tl, rank, nyl)
                .unwrap_or_else(|| base.color_of_level("yl", "", "", nm, tl));
            colors.push(json!({"level": "亚类", "name": nm, "hex": col}));
        }
        let tl_col = crate::builtin::ramp_color(tl, 2, 5)
            .unwrap_or_else(|| base.color_of_level("tl", "", "", "", tl));
        colors.push(json!({"level": "土类", "name": tl, "hex": tl_col}));
    }
    let mut codes = Vec::new();
    for (i, item) in list.iter().enumerate() {
        let rec = base.codes.as_array().and_then(|a| a.iter().find(|r| r.get("tz").and_then(|v| v.as_str()) == Some(item.0.as_str())));
        let gv_str = |k: &str, fb: &str| {
            let s = rec.and_then(|r| r.get(k)).and_then(|v| v.as_str()).unwrap_or("").trim();
            if s.is_empty() { fb.to_string() } else { s.to_string() }
        };
        let yl = gv_str("yl", &item.2);
        let ts = gv_str("ts", &item.3);
        let tl_code = base.code_by_tl.get(&item.1).cloned().unwrap_or_default();
        let yl_code = base.code_by_yl.get(&yl).cloned().unwrap_or_default();
        let ts_code = base.code_by_ts.get(&ts).cloned().unwrap_or_default();
        codes.push(json!({
            "code": (i + 1).to_string(),
            "tz": item.0, "tl": item.1,
            "yl": yl, "ts": ts,
            "tl_code": tl_code, "yl_code": yl_code, "ts_code": ts_code,
        }));
    }
    crate::builtin::build(json!(codes), json!(colors))
}

/// 用户导入土种编码/色带 JSON：{ "codes": [{code,tz,ts,yl,tl}], "colors": [{name,hex,level}] }
/// 缺省项（codes/colors 为空数组或缺失）保留内置对应部分合并
#[tauri::command]
pub async fn import_builtin(state: State<'_, SharedState>, path: String) -> Result<Value, String> {
    let txt = std::fs::read_to_string(&path).map_err(|e| format!("读取失败: {}", e))?;
    let v: Value = serde_json::from_str(&txt).map_err(|e| format!("JSON 解析失败: {}", e))?;
    let mut st = lock_st(&state);
    let base = crate::builtin::get();
    let user_codes = v.get("codes").and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let user_colors = v.get("colors").and_then(|x| x.as_array()).cloned().unwrap_or_default();
    let (codes, colors) = if user_codes.is_empty() && user_colors.is_empty() {
        return Err("JSON 中无有效 codes/colors 数组".into());
    } else if user_codes.is_empty() {
        (base.codes.clone(), Value::Array(user_colors))
    } else if user_colors.is_empty() {
        (Value::Array(user_codes), base.colors.clone())
    } else {
        (Value::Array(user_codes), Value::Array(user_colors))
    };
    st.builtin2 = Some(crate::builtin::build(codes, colors));
    st.county = None;   // 换编码/色带表后区县缓存失效
    let b = st.builtin2.as_ref().unwrap();
    Ok(json!({ "codes": b.codes.as_array().map(|a| a.len()).unwrap_or(0),
               "colors": b.colors.as_array().map(|a| a.len()).unwrap_or(0) }))
}

/// 恢复内置表
#[tauri::command]
pub async fn reset_builtin(state: State<'_, SharedState>) -> Result<(), String> {
    let mut st = lock_st(&state);
    st.builtin2 = None;
    st.county = None;
    Ok(())
}

#[tauri::command]
pub fn gdal_default_dir() -> String {
    // 便携优先：exe 同级 gdal 目录（内含 gdal*.dll、gdal_data、proj_data）
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let portable = dir.join("gdal");
            let has_gdal = std::fs::read_dir(&portable)
                .map(|rd| rd.filter_map(|e| e.ok())
                    .any(|e| e.file_name().to_string_lossy().to_lowercase().starts_with("gdal")
                         && e.path().extension().map(|x| x.eq_ignore_ascii_case("dll")).unwrap_or(false)))
                .unwrap_or(false);
            if has_gdal {
                return portable.to_string_lossy().into_owned();
            }
        }
    }
    // 开发期默认：项目内独立 venv 的 rasterio.libs
    let p = std::path::Path::new(r"E:\zcode_worker\土壤类型断面图\app_gdal_env\Lib\site-packages\rasterio.libs");
    if p.is_dir() {
        p.to_string_lossy().into_owned()
    } else {
        String::new()
    }
}

#[tauri::command]
pub async fn vector_layers(path: String) -> Result<Vec<Value>, String> {
    open_layers(&path)
}

#[tauri::command]
pub async fn use_line(state: State<'_, SharedState>, path: String, layer: String) -> Result<Value, String> {
    let mut st = lock_st(&state);
    use_line_impl(&mut st, &path, &layer)
}

pub fn use_line_impl(st: &mut AppState, path: &str, layer: &str) -> Result<Value, String> {
    let src = use_layer(path, layer)?;
    let g = get()?;
    let mut lines = Vec::new();
    for (i, f) in src.feats.iter().enumerate() {
        if !is_line_geom(g, f.geom) { continue; }
        let mut len_m = if f.geom.is_null() { 0.0 } else {
            unsafe {
                let direct = (g.f.ogr_g_length)(f.geom);
                if direct > 0.0 { direct } else {
                    let parts = line_parts(f.geom);
                    parts.iter().map(|vs| {
                        vs.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum::<f64>()
                    }).sum::<f64>()
                }
            }
        };
        // 地理坐标系（含 4326/4490/4610/4214 及 WKT-only 地理系）长度单位是度：转 CGCS2000 三度带米制后重算
        if src.geographic && !f.geom.is_null() {
            let mut parts = line_parts(f.geom);
            let all_lon: Vec<f64> = parts.iter().flatten().map(|p| p.0).collect();
            if !all_lon.is_empty() {
                let mean_lon = all_lon.iter().sum::<f64>() / all_lon.len() as f64;
                let target = 4534 + ((mean_lon - 75.0) / 3.0).round().clamp(0.0, 20.0) as i32;
                let mut total = 0.0;
                for part in parts.iter_mut() {
                    if transform_xy_crs(g, src.epsg, &src.wkt, Some(target), "", part).is_ok() {
                        total += part.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum::<f64>();
                    }
                }
                if total > 0.0 { len_m = total; }
            }
        }
        let len_km = len_m / 1000.0;
        let label = ["备注", "名称", "Name", "name"]
            .iter()
            .find_map(|k| f.attrs.get(*k).filter(|v| !v.is_empty()).cloned())
            .or_else(|| src.fields.iter()
                .find_map(|fd| f.attrs.get(fd).filter(|v| !v.is_empty()).cloned()))
            .unwrap_or_default();
        lines.push(json!({"index": i, "len_km": (len_km * 100.0).round() / 100.0, "label": label}));
    }
    let out = json!({"fields": src.fields, "epsg": src.epsg, "count": src.feats.len(), "lines": lines});
    st.line_src = Some(src);
    Ok(out)
}

#[tauri::command]
pub async fn use_points(state: State<'_, SharedState>, path: String, layer: String) -> Result<Value, String> {
    let mut st = lock_st(&state);
    use_points_impl(&mut st, &path, &layer)
}

pub fn use_points_impl(st: &mut AppState, path: &str, layer: &str) -> Result<Value, String> {
    let src = use_layer(path, layer)?;
    let out = json!({"fields": src.fields, "epsg": src.epsg, "count": src.feats.len()});
    st.point_src = Some(src);
    Ok(out)
}

#[tauri::command]
pub async fn use_soil(state: State<'_, SharedState>, path: String, layer: String,
                tl: String, yl: String, ts: String, tz: String,
                admin: String, lithology: String, geo: Option<String>) -> Result<Value, String> {
    let mut st = lock_st(&state);
    use_soil_impl(&mut st, &path, &layer, &tl, &yl, &ts, &tz, &admin, &lithology, geo.as_deref().unwrap_or(""))
}

/// 土壤图装载后保留的字段：其余字段每个图斑各存一份，十万级图斑时占用可观
const KEEP_SOIL: [&str; 8] = ["TL", "YL", "TS", "TZ", "ADMIN", "LITH", "GEO", "MJ_M2"];

pub fn use_soil_impl(st: &mut AppState, path: &str, layer: &str,
                     tl: &str, yl: &str, ts: &str, tz: &str,
                     admin: &str, lithology: &str, geo: &str) -> Result<Value, String> {
    let mut src = use_layer(path, layer)?;
    // 将用户映射的字段名规范化为 TL/YL/TS/TZ/ADMIN/LITH/GEO（只读原表构建新 HashMap，支持同列多映射与交叉映射）
    let mappings: [(&str, &str); 7] = [
        (tl, "TL"), (yl, "YL"), (ts, "TS"), (tz, "TZ"),
        (admin, "ADMIN"), (lithology, "LITH"), (geo, "GEO"),
    ];
    let has_field = |name: &str| !name.is_empty() && src.fields.iter().any(|f| f == name);
    for f in src.feats.iter_mut() {
        let mut next: std::collections::HashMap<String, String> = std::collections::HashMap::with_capacity(8);
        for &k in &KEEP_SOIL {
            if let Some(v) = f.attrs.get(k) {
                next.insert(k.to_string(), v.clone());
            }
        }
        for &(from, to) in &mappings {
            if has_field(from) {
                if let Some(v) = f.attrs.get(from) {
                    next.insert(to.to_string(), v.clone());
                }
            }
        }
        f.attrs = next;
    }
    src.disp = Some(crate::pipeline::build_soil_disp(get()?, &src)?);   // 地图显示缓存：粗级别几何 + 经纬度索引
    let out = json!({"fields": src.fields, "epsg": src.epsg, "count": src.feats.len(),
                     "pts": src.disp.as_ref().map(|d| d.npts).unwrap_or(0)});
    st.soil_src = Some(src);
    st.county = None;   // 换土壤图后区县编码缓存失效
    Ok(out)
}

#[tauri::command]
pub async fn use_dem(state: State<'_, SharedState>, path: String) -> Result<Value, String> {
    let mut st = lock_st(&state);
    use_dem_impl(&mut st, &path)
}

/// 点选查询：土壤图斑字段 + DEM 高程（地图工作台信息卡）
#[tauri::command]
pub async fn soil_query(state: State<'_, SharedState>, x: f64, y: f64, epsg: Option<i32>) -> Result<Value, String> {
    let st = lock_st(&state);
    soil_query_impl(&st, x, y, epsg)
}

pub fn soil_query_impl(st: &AppState, x: f64, y: f64, epsg: Option<i32>) -> Result<Value, String> {
    let g = get()?;
    let src_epsg = epsg.or(Some(4326));
    // 输入坐标独立变换至土壤图 CRS 与 DEM CRS（支持仅加载 DEM 的自由编辑模式）
    let (tl, yl, ts, tz, admin, lith, geo) = if let Some(soil) = st.soil_src.as_ref() {
        let mut p = [(x, y)];
        let _ = transform_xy_crs(g, src_epsg, "", soil.epsg, &soil.wkt, &mut p);
        soil_at_exact_full(soil, p[0].0, p[0].1)
            .unwrap_or((String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new()))
    } else {
        (String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new())
    };
    let mut elev = None;
    if let Some(dem) = st.dem.as_ref() {
        let mut p = [(x, y)];
        if transform_xy_crs(g, src_epsg, "", dem.epsg, &dem.wkt, &mut p).is_ok() {
            elev = dem_sample(dem, p[0].0, p[0].1);
        }
    }
    Ok(json!({
        "found": !tl.is_empty() || !tz.is_empty(),
        "tl": tl, "yl": yl, "ts": ts, "tz": tz,
        "admin": admin, "lith": lith, "geo": geo,
        "elev": elev,
    }))
}

pub fn use_dem_impl(st: &mut AppState, path: &str) -> Result<Value, String> {
    let dem = open_dem(path)?;
    st.dem_image = None;   // 换 DEM：全图渲染缓存失效
    let out = json!({
        "epsg": dem.epsg, "xsize": dem.xsize, "ysize": dem.ysize,
        "gt": dem.gt, "nodata": dem.nodata, "emin": dem.emin, "emax": dem.emax
    });
    st.dem = Some(dem);
    Ok(out)
}

/// 主计算命令：完整移植 make_sections.py 管线
#[tauri::command]
pub async fn compute_section(state: State<'_, SharedState>, req: Value) -> Result<Value, String> {
    let mut st = lock_st(&state);
    compute_impl(&mut st, req)
}

pub fn compute_impl(st: &mut AppState, req: Value) -> Result<Value, String> {
    let dem = st.dem.as_ref().ok_or("未加载 DEM")?;
    let g = get()?;

    // ---- 参数 ----
    let step = f_opt(&req, "sample_interval_m").unwrap_or(50.0).max(1.0);
    let orientation = s(&req, "orientation"); // high_left / high_right / as_line
    let ve_mode = f_opt(&req, "ve");
    // 平滑容差（米）：参与平均的两侧范围，与采样间距无关；未传 = 自动（2 个采样间距，即原「窗口 5 个点」）
    let tol_m = f_opt(&req, "smooth_tol_m");
    let line_index = i_opt(&req, "line_index").unwrap_or(0) as usize;
    let use_custom = req.get("use_custom").and_then(|v| v.as_bool()).unwrap_or(false);

    // ---- 线来源：自定义绘制线 或 图层线 ----
    let (mut parts, mut line_epsg, mut line_wkt, line_geo): (Vec<Vec<(f64, f64)>>, Option<i32>, String, bool) = if use_custom {
        let c = st.custom_line.as_ref().ok_or("尚未在地图工作台绘制断面线")?;
        let parts = c.0.clone();
        if parts.is_empty() || parts.iter().any(|p| p.len() < 2) {
            return Err("绘制的断面线点数不足".into());
        }
        (parts, Some(c.1), String::new(), false)
    } else {
        let line_src = st.line_src.as_ref().ok_or("未加载断面线")?;
        let line_feat = line_src.feats.get(line_index).ok_or("断面线索引无效")?;
        if line_feat.geom.is_null() || !is_line_geom(g, line_feat.geom) {
            return Err("所选要素不是有效断面线几何".into());
        }
        (line_parts(line_feat.geom), line_src.epsg, line_src.wkt.clone(), line_src.geographic)
    };
    // 导入线若为地理坐标系（含 4326/4490/4610/4214 及 WKT 地理系）→ 合并所有部件质心统一转 CGCS2000 三度带米制
    if !use_custom && line_geo {
        let all_lon: Vec<f64> = parts.iter().flatten().map(|p| p.0).collect();
        if !all_lon.is_empty() {
            let mean_lon = all_lon.iter().sum::<f64>() / all_lon.len() as f64;
            let z = ((mean_lon - 75.0) / 3.0).round().clamp(0.0, 20.0) as i32;
            let target = 4534 + z;
            for p in parts.iter_mut() {
                transform_xy_crs(g, line_epsg, &line_wkt, Some(target), "", p)?;
            }
            line_epsg = Some(target);
            line_wkt.clear();
        }
    }
    if parts.is_empty() {
        return Err("断面线无有效折线".into());
    }
    let stations = densify_full(&parts, step);
    let total = stations.last().map(|(c, _, _)| *c).unwrap_or(0.0);
    if total <= 0.0 {
        return Err("断面线长度为 0".into());
    }
    // 两端自适应外延（沿首末段方向线性外插）：每端 3% 线长，
    // 钳制 [2 个采样间隔, 1500m]——端点标注不贴框，长短线观感一致；
    // 方位角/总长仍取原始线
    let n_orig = stations.len();
    let ext_req = f_opt(&req, "extend_m").unwrap_or(0.0);
    // 用 max(下限).min(上限) 而非 clamp：采样间距 > 250 m 时「2 个采样间隔」会超过自适应上限 500 m，
    // clamp(min > max) 直接 panic——后端命令 panic 后请求永远没有回音，界面一直等不到结果（上限优先）
    let n_ext = if ext_req > 0.0 {
        ((ext_req.max(2.0 * step).min(60000.0)) / step).round() as usize
    } else {
        (((total * 0.01).max(2.0 * step).min(500.0)) / step).round() as usize   // 自适应：每端 1%、上限 500m
    };
    let n_ext = n_ext.clamp(2, (n_orig / 3).max(2));
    let mut stations_x: Vec<(f64, f64, f64)> = Vec::with_capacity(n_orig + 2 * n_ext);
    if n_orig >= 2 {
        let dir = |ax: f64, ay: f64, bx: f64, by: f64| {
            let d = ((bx - ax).powi(2) + (by - ay).powi(2)).sqrt().max(1e-9);
            ((bx - ax) / d, (by - ay) / d)
        };
        let (c0, x0, y0) = stations[0];
        let (_, x1, y1) = stations[1];
        let (ux, uy) = dir(x0, y0, x1, y1);
        for k in (1..=n_ext).rev() {
            let s = step * k as f64;
            stations_x.push((c0 - s, x0 - ux * s, y0 - uy * s));
        }
        stations_x.extend(stations.iter().copied());
        let (cn, xn, yn) = stations[n_orig - 1];
        let (_, xm, ym) = stations[n_orig - 2];
        let (vx, vy) = dir(xm, ym, xn, yn);
        for k in 1..=n_ext {
            let s = step * k as f64;
            stations_x.push((cn + s, xn + vx * s, yn + vy * s));
        }
    } else {
        stations_x.extend(stations.iter().copied());
    }
    let mut stations = stations_x;
    let mut dem_pts: Vec<(f64, f64)> = stations.iter().map(|(_, x, y)| (*x, *y)).collect();
    transform_xy_crs(g, line_epsg, &line_wkt, dem.epsg, &dem.wkt, &mut dem_pts)?;

    // 延伸收缩：延伸点须落在 DEM 有效范围内（出界点采不到高程，用上一值会产生水平假平线）。
    // 从原始线端向外逐点检测，遇到首个无效点即截断（连续有效前缀），两端对称取 min（前端 xpx 左右对称）。
    let n_all = stations.len();
    let mut k_eff = n_ext;
    if n_ext > 0 && n_orig >= 2 && n_all >= n_orig + 2 * n_ext {
        let mut kl = 0usize;
        while kl < n_ext && dem_sample(dem, dem_pts[n_ext - 1 - kl].0, dem_pts[n_ext - 1 - kl].1).is_some() { kl += 1; }
        let mut kr = 0usize;
        while kr < n_ext && dem_sample(dem, dem_pts[n_ext + n_orig + kr].0, dem_pts[n_ext + n_orig + kr].1).is_some() { kr += 1; }
        k_eff = kl.min(kr);
    }
    if k_eff < n_ext {
        let start = n_ext - k_eff;
        let end = n_all - (n_ext - k_eff);
        stations = stations[start..end].to_vec();
        dem_pts = dem_pts[start..end].to_vec();
    }
    let n_ext = k_eff;

    let raw_elev: Vec<Option<f64>> = dem_pts.iter().map(|p| dem_sample(dem, p.0, p.1)).collect();
    let first_valid = raw_elev.iter().flatten().copied().next().unwrap_or(0.0);
    let mut elev: Vec<f64> = Vec::with_capacity(stations.len());
    for v in raw_elev {
        match v {
            Some(e) => elev.push(e),
            None => elev.push(*elev.last().unwrap_or(&first_valid)),
        }
    }
    let smooth_half = match tol_m { Some(t) => (t.max(0.0) / step).round() as usize, None => 2 };   // 半宽（采样点数）
    let elev_s = if smooth_half >= 1 { moving_avg(&elev, 2 * smooth_half + 1) } else { elev.clone() };   // 容差 0 = 不平滑
    let ch_arr: Vec<f64> = stations.iter().map(|(c, _, _)| *c).collect();

    // ---- 定向（对比原始线两端高程，不受外延长度影响）----
    let i_orig_start = n_ext.min(elev.len().saturating_sub(1));
    let i_orig_end = elev.len().saturating_sub(1 + n_ext);
    let e_start = elev.get(i_orig_start).copied().unwrap_or(0.0);
    let e_last = elev.get(i_orig_end).copied().unwrap_or(0.0);
    let flip = match orientation.as_str() {
        "high_right" => e_start > e_last,
        "as_line" => false,
        _ => e_start < e_last, // high_left 默认
    };
    let (ch_arr, elev, elev_s, dem_pts, st_xy): (Vec<f64>, Vec<f64>, Vec<f64>, Vec<(f64, f64)>, Vec<(f64, f64)>) = if flip {
        (
            ch_arr.iter().rev().map(|c| total - c).collect(),
            elev.iter().rev().copied().collect(),
            elev_s.iter().rev().copied().collect(),
            dem_pts.iter().rev().copied().collect(),
            stations.iter().rev().map(|(_, x, y)| (*x, *y)).collect(),
        )
    } else {
        (ch_arr, elev, elev_s, dem_pts, stations.iter().map(|(_, x, y)| (*x, *y)).collect())
    };

    // 方位角（取米制线坐标首尾，避免地理坐标 DEM 经度未乘 cos(lat) 导致 ~10° 偏差）
    let az = {
        let n = st_xy.len();
        let i0 = n_ext.min(n.saturating_sub(1));
        let i1 = n.saturating_sub(1 + n_ext);
        if i1 > i0 {
            let (x0, y0) = st_xy[i0];
            let (x1, y1) = st_xy[i1];
            (x1 - x0).atan2(y1 - y0).to_degrees().rem_euclid(360.0)
        } else { 0.0 }
    };

    // ---- 断面点 ----
    let name_field = s(&req, "point_name_field");
    let no_field = s(&req, "point_no_field");
    let filter = req.get("point_filter").cloned().unwrap_or(json!({"mode": "all", "max_dist_m": 600.0}));
    let fmode = s(&filter, "mode");
    let ffield = s(&filter, "field");
    let fvalue = s(&filter, "value");
    let max_dist = f_opt(&filter, "max_dist_m").unwrap_or(600.0);

    // 编码方案：province=全省统一（默认）/ county=区县重编（按当前土壤图土种面积，缓存至换图；无土壤图时退回全省表）
    let scheme_tbl: &crate::builtin::Builtin = if s(&req, "code_scheme") == "county" && st.soil_src.is_some() {
        if st.county.is_none() {
            let built = {
                let soil = st.soil_src.as_ref().unwrap();
                build_county(soil, blt(&st))
            };
            st.county = Some(built);
        }
        st.county.as_ref().unwrap()
    } else {
        blt(&st)
    };
    let color_level_s = s(&req, "color_level");
    let color_level = match color_level_s.as_str() { "ts" | "yl" | "tl" => color_level_s.as_str(), _ => "tz" };
    let soil_src = st.soil_src.as_ref();
    let no_points = req.get("no_points").and_then(|v| v.as_bool()).unwrap_or(false);
    struct RawPt { x: f64, y: f64, name: String, no: Option<i64>, keep: bool, admin: String, lith: String }
    let custom_pts_epsg = st.custom_points.as_ref().map(|c| c.1);
    let raw_points: Vec<RawPt> = if no_points {
        Vec::new()
    } else if use_custom {
        st.custom_points.as_ref().map(|(v, _)| v.iter().enumerate().map(|(i, (x, y, nm))|
            RawPt { x: *x, y: *y, name: if nm.is_empty() { format!("地点{}", i + 1) } else { nm.clone() }, no: None, keep: true, admin: String::new(), lith: String::new() }
        ).collect()).unwrap_or_default()
    } else if let Some(point_src) = st.point_src.as_ref() {
        point_src.feats.iter().enumerate().filter_map(|(i, pf)| {
            let (px, py) = point_xy_of(g, pf.geom)?;   // 过滤混在同文件里的线/面几何，防止幽灵点
            let keep = if fmode == "field" {
                pf.attrs.get(&ffield).cloned().unwrap_or_default() == fvalue
            } else { true };
            Some(RawPt {
                x: px,
                y: py,
                name: if name_field.is_empty() { String::new() } else {
                    pf.attrs.get(&name_field).cloned().unwrap_or_default()
                },
                no: pf.attrs.get(&no_field).and_then(|v| parse_point_no(v)).or(Some(i as i64 + 1)),
                keep,
                admin: pf.attrs.get("ADMIN").cloned().unwrap_or_default(),
                lith: pf.attrs.get("LITH").cloned().unwrap_or_default(),
            })
        }).collect()
    } else {
        Vec::new()
    };

    struct MPt {
        no: i64, name: String, ch: f64, elev: Option<f64>,
        tl: String, yl: String, ts: String, tz: String,
        code: String, color: String, admin: String, lith: String, geo: String,
        xy: Option<(f64, f64)>,   // WGS84 经纬度（地图「断面核对」定位断面点用）
    }
    let mut members: Vec<MPt> = Vec::new();
    let mut used_nos: std::collections::HashSet<i64> = std::collections::HashSet::new();
    let mut next_auto_no: i64 = 1;
    for (i, rp) in raw_points.iter().enumerate() {
        if !rp.keep { continue; }
        let mut arr = [(rp.x, rp.y)];
        // 点 CRS -> 线 CRS（自绘点先布点后画线可能跨 3° 带，不同 EPSG 时自动对齐）
        if use_custom {
            if custom_pts_epsg != line_epsg {
                transform_xy(g, custom_pts_epsg, line_epsg, &mut arr)?;
            }
        } else {
            let psrc = st.point_src.as_ref().unwrap();
            transform_xy_crs(g, psrc.epsg, &psrc.wkt, line_epsg, &line_wkt, &mut arr)?;
        }
        let (px, py) = arr[0];
        let (d, ch0) = project_chainage(&parts, px, py);
        // 里程钳制：加密线总长因采样取整略短于几何真长，避免端点被挤出图外
        let ch = ch0.clamp(0.0, total);
        if fmode != "field" && d > max_dist { continue; }
        // 点已转至线 CRS，土壤/DEM 查询均以线 CRS（含 WKT）为基准
        let pt_epsg = line_epsg;
        let (tl, yl, ts, tz, pgeo) = if let Some(soil_src) = soil_src {
            let mut sp = [(px, py)];
            transform_xy_crs(g, pt_epsg, &line_wkt, soil_src.epsg, &soil_src.wkt, &mut sp)?;
            soil_at(soil_src, sp[0].0, sp[0].1)
                .unwrap_or((String::new(), String::new(), String::new(), String::new(), String::new()))
        } else {
            (String::new(), String::new(), String::new(), String::new(), String::new())
        };
        // 点 CRS -> DEM CRS 取高程
        let mut dp = [(px, py)];
        transform_xy_crs(g, pt_epsg, &line_wkt, dem.epsg, &dem.wkt, &mut dp)?;
        let elev = dem_sample(dem, dp[0].0, dp[0].1);
        let xy = wgs84_of_crs(g, pt_epsg, &line_wkt, (px, py));

        // 保证断面点编号严格唯一：重复编号自动顺延，杜绝覆盖与表格串行
        let mut no = rp.no.unwrap_or(i as i64 + 1);
        if !used_nos.insert(no) {
            while used_nos.contains(&next_auto_no) { next_auto_no += 1; }
            no = next_auto_no;
            used_nos.insert(no);
        }
        if no >= next_auto_no { next_auto_no = no + 1; }
        let name = rp.name.clone();
        let bl = scheme_tbl;
        let code = bl.code_of_level(color_level, &tz, &ts, &yl, &tl).unwrap_or_default();
        let color = bl.color_of_level(color_level, &tz, &ts, &yl, &tl);
        let admin = rp.admin.clone();
        let lith = rp.lith.clone();
        members.push(MPt {
            no, name, ch, elev, tl, yl, ts, tz, code, color, admin, lith, geo: pgeo, xy,
        });
    }

    // ---- 应用表格覆盖（删行=删点、新增行=加点）----
    // 表格里程即图面水平距离（左端为 0）：断面翻转时须换算回沿原线的里程
    let to_orig = |ch: f64| if flip { total - ch } else { ch };
    if let Some(rows) = req.get("points_override").and_then(|v| v.as_array()).filter(|r| !r.is_empty()) {
        let mut kept: Vec<MPt> = Vec::new();
        let mut seen: Vec<i64> = Vec::new();
        for m in members.into_iter() {
            let r = rows.iter().find(|r| i_opt(r, "no") == Some(m.no));
            let r = match r {
                Some(r) => r,
                None => continue, // 行被删除
            };
            seen.push(m.no);
            let mut mm = m;
            let name = s(r, "name");
            if !name.is_empty() { mm.name = name; }
            if let Some(e) = f_opt(r, "elev") { mm.elev = Some(e); }
            // 仅当用户手工改过里程（ch_manual!=false）时覆盖几何投影里程，避免导入模式切换定向(flip)时把未改里程的点镜像翻转
            let apply_ch = r.get("ch_manual").and_then(|v| v.as_bool()).unwrap_or(true);
            let ch0 = mm.ch;
            if apply_ch {
                if let Some(c) = f_opt(r, "ch_km") { mm.ch = to_orig(c * 1000.0).clamp(0.0, total); }
                if (mm.ch - ch0).abs() > 0.5 {
                    mm.xy = wgs84_of_crs(g, line_epsg, &line_wkt, point_at_chainage(&parts, mm.ch));
                }
            }
            let code_manual = r.get("code_manual").and_then(|v| v.as_bool()).unwrap_or(true);
            let code = s(r, "code");
            if code_manual && !code.is_empty() { mm.code = code; }
            let (tz, ts, yl, tl) = (s(r, "tz"), s(r, "ts"), s(r, "yl"), s(r, "tl"));
            if !tz.is_empty() || !ts.is_empty() || !yl.is_empty() || !tl.is_empty() {
                if !tz.is_empty() { mm.tz = tz; }
                if !ts.is_empty() { mm.ts = ts; }
                if !yl.is_empty() { mm.yl = yl; }
                if !tl.is_empty() { mm.tl = tl; }
                mm.color = scheme_tbl.color_of_level(color_level, &mm.tz, &mm.ts, &mm.yl, &mm.tl);
                if !code_manual || s(r, "code").is_empty() {
                    if let Some(c) = scheme_tbl.code_of_level(color_level, &mm.tz, &mm.ts, &mm.yl, &mm.tl) { mm.code = c; }
                }
            }
            let admin = s(r, "admin"); if !admin.is_empty() { mm.admin = admin; }
            let lith = s(r, "lith"); if !lith.is_empty() { mm.lith = lith; }
            let geov = s(r, "geo"); if !geov.is_empty() { mm.geo = geov; }
            let color = s(r, "color");
            if color.starts_with('#') { mm.color = color; }
            kept.push(mm);
        }
        // 新增行
        for r in rows {
            let no = match i_opt(r, "no") { Some(v) => v, None => continue };
            if seen.contains(&no) { continue; }
            seen.push(no);   // 防止重复新增同编号行
            let (tl_v, yl_v, ts_v, tz) = (s(r, "tl"), s(r, "yl"), s(r, "ts"), s(r, "tz"));
            let ch_new = to_orig(f_opt(r, "ch_km").unwrap_or(0.0) * 1000.0).clamp(0.0, total);
            let code_manual = r.get("code_manual").and_then(|v| v.as_bool()).unwrap_or(true);
            let code_v = if code_manual && !s(r, "code").is_empty() {
                s(r, "code")
            } else {
                scheme_tbl.code_of_level(color_level, &tz, &ts_v, &yl_v, &tl_v).unwrap_or_default()
            };
            let color_v = {
                let c = s(r, "color");
                if c.starts_with('#') { c } else { scheme_tbl.color_of_level(color_level, &tz, &ts_v, &yl_v, &tl_v) }
            };
            kept.push(MPt {
                no,
                name: s(r, "name"),
                ch: ch_new,
                elev: f_opt(r, "elev"),
                code: code_v,
                color: color_v,
                tl: tl_v, yl: yl_v, ts: ts_v, tz,
                admin: s(r, "admin"), lith: s(r, "lith"), geo: s(r, "geo"),
                // 新增行只有里程没有坐标：按线上里程补出位置，供地图定位
                xy: wgs84_of_crs(g, line_epsg, &line_wkt, point_at_chainage(&parts, ch_new)),
            });
        }
        members = kept;
    }

    members.sort_by(|a, b| a.ch.partial_cmp(&b.ch).unwrap_or(std::cmp::Ordering::Equal));

    // ---- 分段（相邻点中点）与统计 ----
    let mut bounds: Vec<f64> = vec![0.0];
    for w in members.windows(2) {
        bounds.push((w[0].ch + w[1].ch) / 2.0);
    }
    bounds.push(total);

    // 定向翻转：地形序列已左右对调（图面左端 = 原线终点），断面点与分段一并反序镜像（保留同里程点与分段的严格对应）
    if flip {
        for m in members.iter_mut() {
            m.ch = (total - m.ch).clamp(0.0, total);
        }
        members.reverse();
        bounds.reverse();
        for b in bounds.iter_mut() {
            *b = total - *b;
        }
    }

    let interp = |ch: f64| -> f64 {
        // 线性插值高程
        if ch_arr.is_empty() { return 0.0; }
        let mut lo = 0usize; let mut hi = ch_arr.len() - 1;
        if ch <= ch_arr[0] { return elev[0]; }
        if ch >= ch_arr[hi] { return elev[hi]; }
        while hi - lo > 1 {
            let mid = (lo + hi) / 2;
            if ch_arr[mid] <= ch { lo = mid } else { hi = mid }
        }
        let t = (ch - ch_arr[lo]) / (ch_arr[hi] - ch_arr[lo]).max(1e-9);
        elev[lo] + t * (elev[hi] - elev[lo])
    };

    let mut pts_json = Vec::new();
    let mut segs_json = Vec::new();
    for (k, m) in members.iter().enumerate() {
        let e_p = m.elev.unwrap_or_else(|| interp(m.ch));
        let (x0, x1) = (bounds[k], bounds[k + 1]);
        let mut emin = f64::MAX; let mut emax = f64::MIN; let mut esum = 0.0; let mut en = 0.0;
        for (i, c) in ch_arr.iter().enumerate() {
            if *c >= x0 && *c <= x1 {
                emin = emin.min(elev[i]); emax = emax.max(elev[i]);
                esum += elev[i]; en += 1.0;
            }
        }
        if en == 0.0 { emin = e_p; emax = e_p; esum = e_p; en = 1.0; }
        pts_json.push(json!({
            "no": m.no, "name": m.name, "ch_km": m.ch / 1000.0, "elev": e_p,
            "code": m.code, "tz": m.tz, "ts": m.ts, "yl": m.yl, "tl": m.tl,
            "color": m.color, "admin": m.admin, "lith": m.lith, "geo": m.geo,
            "xy": m.xy.map(|v| json!([v.0, v.1])),
        }));
        let mean_e = esum / en;
        let geo = if m.geo.is_empty() {
            infer_geomorph(&m.tl, &m.ts, &m.tz, &m.lith, e_p, emin, emax, mean_e)
        } else {
            m.geo.clone()
        };
        segs_json.push(json!({
            "x0_km": x0 / 1000.0, "x1_km": x1 / 1000.0,
            "no": m.no, "code": m.code, "tz": m.tz, "ts": m.ts, "yl": m.yl, "tl": m.tl,
            "color": m.color, "admin": m.admin, "lith": m.lith, "geo": geo,
            "emin": emin, "emean": mean_e, "emax": emax,
        }));
    }
    // 0 断面点（纯断面线自由编辑模式）：生成 1 个全程默认可编辑分段，用户可自由拆分、改色、改名
    if members.is_empty() {
        let mut emin = f64::MAX; let mut emax = f64::MIN; let mut esum = 0.0; let mut en = 0.0;
        for (i, c) in ch_arr.iter().enumerate() {
            if *c >= 0.0 && *c <= total {
                emin = emin.min(elev[i]); emax = emax.max(elev[i]);
                esum += elev[i]; en += 1.0;
            }
        }
        if en == 0.0 { emin = 0.0; emax = 0.0; esum = 0.0; en = 1.0; }
        segs_json.push(json!({
            "x0_km": 0.0, "x1_km": total / 1000.0,
            "no": 0, "code": "", "tz": "", "ts": "", "yl": "", "tl": "",
            "color": "#cbd5e1", "admin": "", "lith": "", "geo": "",
            "emin": emin, "emean": esum / en, "emax": emax,
        }));
    }

    // ---- 沿线真实土壤带采样（最多 ~240 点，供参考条与按土种变化智能布点使用；无土壤图时跳过）----
    let mut soil_strip_json: Vec<Value> = Vec::new();
    if let Some(soil_src) = soil_src {
        let n_all = ch_arr.len();
        let i_lo = n_ext.min(n_all);
        let i_hi = n_all.saturating_sub(n_ext).max(i_lo);
        let span_n = i_hi.saturating_sub(i_lo);
        if span_n >= 2 {
            let target_n = span_n.min(240);
            let mut idxs: Vec<usize> = Vec::with_capacity(target_n);
            for k in 0..target_n {
                let idx = i_lo + (k * (span_n - 1)) / (target_n - 1);
                if idxs.last().copied() != Some(idx) { idxs.push(idx); }
            }
            let mut spts: Vec<(f64, f64)> = idxs.iter().map(|&i| dem_pts[i]).collect();
            let skms: Vec<f64> = idxs.iter().map(|&i| (ch_arr[i] / 1000.0).clamp(0.0, total / 1000.0)).collect();
            if transform_xy_crs(g, dem.epsg, &dem.wkt, soil_src.epsg, &soil_src.wkt, &mut spts).is_ok() {
                struct Run { a: f64, b: f64, tl: String, yl: String, ts: String, tz: String, code: String, color: String }
                let mut runs: Vec<Run> = Vec::new();
                let total_km = total / 1000.0;
                for k in 0..spts.len() {
                    let a = if k == 0 { 0.0 } else { (skms[k - 1] + skms[k]) * 0.5 };
                    let b = if k + 1 == spts.len() { total_km } else { (skms[k] + skms[k + 1]) * 0.5 };
                    let (tl, yl, ts, tz, _) = soil_at(soil_src, spts[k].0, spts[k].1)
                        .unwrap_or_default();
                    let same_lv = |last: &Run| match color_level {
                        "tl" => last.tl == tl,
                        "yl" => last.yl == yl && last.tl == tl,
                        "ts" => last.ts == ts && last.tl == tl,
                        _ => last.tz == tz && last.tl == tl,
                    };
                    if let Some(last) = runs.last_mut() {
                        if same_lv(last) {
                            last.b = b;
                            continue;
                        }
                    }
                    let code = scheme_tbl.code_of_level(color_level, &tz, &ts, &yl, &tl).unwrap_or_default();
                    let color = if tz.is_empty() && tl.is_empty() {
                        "#e2e8f0".to_string()
                    } else {
                        scheme_tbl.color_of_level(color_level, &tz, &ts, &yl, &tl)
                    };
                    runs.push(Run { a, b, tl, yl, ts, tz, code, color });
                }
                for r in runs {
                    soil_strip_json.push(json!({
                        "a_km": (r.a * 1000.0).round() / 1000.0,
                        "b_km": (r.b * 1000.0).round() / 1000.0,
                        "tl": r.tl, "yl": r.yl, "ts": r.ts, "tz": r.tz,
                        "code": r.code, "color": r.color,
                    }));
                }
            }
        }
    }

    // ---- 垂直夸张 / 地带界线 ----
    let e_min = elev_s.iter().cloned().fold(f64::INFINITY, f64::min);
    let e_max = elev_s.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let e_span = (e_max - e_min).max(1.0);
    let ve = ve_mode.filter(|v| *v >= 1.0).unwrap_or_else(|| nice_ve(0.35 * total / e_span));

    let bl_z = blt(st);
    let mut zones_json = Vec::new();
    if let Some(zs) = req.get("zones").and_then(|v| v.as_array()) {
        for z in zs {
            let z0 = match f_opt(z, "elev") { Some(v) => v, None => continue };
            zones_json.push(json!({
                "elev": z0, "name": s(z, "name"),
                "color": bl_z.color_of_ov(&zone_color_key(bl_z, z), "", "", ""),
            }));
        }
    }

    Ok(json!({
        "total_km": total / 1000.0,
        "ext_km": (n_ext as f64 * step) / 1000.0,
        "sample_count": ch_arr.len(),
        "stations": ch_arr.iter().zip(elev_s.iter())
            .map(|(c, e)| json!([ (c.round()) / 1000.0, (*e * 10.0).round() / 10.0 ]))
            .collect::<Vec<_>>(),
        "elev_min": e_min, "elev_max": e_max,
        "y_base": ((e_min - 60.0) / 100.0).floor() * 100.0,
        "ve": ve, "flip": flip,
        "azimuth": az, "wind": wind8(az), "color_level": color_level,
        "points": pts_json, "segments": segs_json, "zones": zones_json,
        "soil_strip": soil_strip_json,
    }))
}

/// 地貌类型预填充：结合地质岩性（石灰岩/白云岩/红层/第四纪红土/冲积物）、
/// 土壤发生分类指示性（潮土/沼泽土/泥炭土/山地草甸土/燥红土/水稻土）与
/// 《中国1:100万地貌图制图规范》海拔 × 相对起伏度二维矩阵综合判定。
fn infer_geomorph(tl: &str, ts: &str, tz: &str, lith: &str, e_p: f64, emin: f64, emax: f64, mean_e: f64) -> String {
    let rel = (emax - emin).max(0.0);
    let pos = if rel > 1.0 { ((e_p - emin) / rel).clamp(0.0, 1.0) } else { 0.5 };
    let is_karst = tl == "石灰岩土"
        || ts.contains("灰泥") || tz.contains("灰泥")
        || lith.contains("石灰岩") || lith.contains("白云岩") || lith.contains("碳酸盐") || lith.contains("灰岩");
    let is_fluvial = tl == "潮土"
        || ts.contains("潮泥砂") || tz.contains("潮泥砂")
        || lith.contains("冲积") || lith.contains("湖积");
    let is_redbed = tl == "紫色土"
        || ts.contains("紫泥") || tz.contains("紫泥")
        || ts.contains("红砂") || tz.contains("红砂")
        || lith.contains("紫色") || lith.contains("红层");
    let is_redclay = ts.contains("红泥") || tz.contains("红泥")
        || ts.contains("黄斑") || tz.contains("黄斑")
        || lith.contains("第四纪红土") || lith.contains("网纹红土");

    match tl {
        "潮土" => {
            return if rel < 30.0 && mean_e < 500.0 { "河谷平原" } else { "河谷阶地" }.to_string();
        }
        "沼泽土" | "泥炭土" => {
            return if mean_e >= 1500.0 { "高原沼泽洼地" } else { "湖沼洼地" }.to_string();
        }
        "山地草甸土" => {
            return if mean_e >= 2500.0 { "高山草甸山地" } else { "亚高山山地" }.to_string();
        }
        "燥红土" => {
            return if rel < 80.0 { "干热河谷阶地" } else { "干热河谷斜坡" }.to_string();
        }
        "水稻土" => {
            if rel < 40.0 {
                return if is_karst { "岩溶坝子" } else if is_fluvial { "河谷平坝" } else { "山间坝子" }.to_string();
            }
            if rel < 120.0 {
                return if is_karst {
                    if pos < 0.45 { "岩溶坝子" } else { "岩溶谷地" }
                } else if is_fluvial {
                    "河谷阶地"
                } else {
                    "山间谷地"
                }.to_string();
            }
            return if pos < 0.35 {
                if is_karst { "岩溶槽谷" } else if is_fluvial { "河谷阶地" } else { "山间谷地" }
            } else if is_karst {
                "岩溶谷坡"
            } else {
                "山地谷坡"
            }.to_string();
        }
        _ => {}
    }

    let pre = if is_karst { "岩溶" } else { "侵蚀" };
    if rel < 30.0 {
        if is_karst {
            return if mean_e < 500.0 { "岩溶平原" } else { "岩溶台地" }.to_string();
        }
        if is_redclay {
            return "红土台地".to_string();
        }
        return if mean_e >= 1000.0 { "侵蚀台地" } else if mean_e >= 500.0 { "阶地台地" } else { "冲积平原" }.to_string();
    }
    if rel < 200.0 {
        if is_karst {
            return if mean_e >= 1600.0 && rel >= 120.0 { "岩溶高原丘陵" }
                else if mean_e < 500.0 { "岩溶低丘" }
                else { "岩溶丘陵" }.to_string();
        }
        if is_redbed {
            return if mean_e < 500.0 { "红层低丘" } else { "红层丘陵" }.to_string();
        }
        if is_redclay && rel < 80.0 {
            return "红土丘陵".to_string();
        }
        return if mean_e >= 1600.0 && rel >= 120.0 { "侵蚀高原丘陵" }
            else if mean_e < 500.0 { "侵蚀低丘" }
            else { "侵蚀丘陵" }.to_string();
    }
    if rel < 500.0 {
        let base = if mean_e >= 1800.0 { "中山" }
            else if mean_e >= 1000.0 { "低中山" }
            else if mean_e < 600.0 && pos < 0.3 { "河谷" }
            else { "低山" };
        return format!("{}{}", pre, base);
    }
    if rel < 1000.0 {
        let base = if mean_e >= 1200.0 { "中山" }
            else if mean_e >= 800.0 { "低中山" }
            else { "深切河谷" };
        return format!("{}{}", pre, base);
    }
    let base = if mean_e >= 2500.0 { "高中山" }
        else if mean_e >= 1000.0 { "中山" }
        else { "深切峡谷" };
    format!("{}{}", pre, base)
}

/// 线 CRS（含 WKT）坐标 → WGS84 经纬度（地图定位断面点用）；线 CRS 未知或变换失败返回 None
fn wgs84_of_crs(g: &crate::gdal_ffi::Gdal, epsg: Option<i32>, wkt: &str, p: (f64, f64)) -> Option<(f64, f64)> {
    if epsg.is_none() && wkt.trim().is_empty() { return None; }
    let mut a = [p];
    transform_xy_crs(g, epsg, wkt, Some(4326), "", &mut a).ok()?;
    Some(a[0])
}

// 占位辅助

// ---------------- 地图工作台：自定义绘制线/点 ----------------

/// 地理坐标（4326/4490）→ CGCS2000 三度带米制（按质心自动选带 EPSG:4534+z）；
/// 已是投影系则原样返回。保证自绘线点在米制下参与里程/加密计算。
pub fn geo_to_metric(g: &crate::gdal_ffi::Gdal, pts: &mut Vec<(f64, f64)>, epsg: i32) -> Result<i32, String> {
    if epsg != 4326 && epsg != 4490 { return Ok(epsg); }
    let lon: f64 = pts.iter().map(|p| p.0).sum::<f64>() / pts.len() as f64;
    let lat: f64 = pts.iter().map(|p| p.1).sum::<f64>() / pts.len() as f64;
    let z = ((lon - 75.0) / 3.0).round().clamp(0.0, 20.0) as i32;
    let target: i32 = 4534 + z;
    crate::pipeline::transform_xy(g, Some(epsg), Some(target), pts)?;
    let _ = lat;
    Ok(target)
}

#[tauri::command]
pub async fn set_custom_line(state: State<'_, SharedState>, mut pts: Vec<(f64, f64)>, epsg: i32) -> Result<Value, String> {
    if pts.len() < 2 {
        return Err("断面线至少需要 2 个顶点".into());
    }
    let g = get()?;
    let epsg = geo_to_metric(&g, &mut pts, epsg)?;
    let len_m: f64 = pts.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum();
    if len_m < 1.0 {
        return Err("断面线长度为 0".into());
    }
    let n = pts.len();
    lock_st(&state).custom_line = Some((vec![pts], epsg));
    Ok(json!({"vertices": n, "length_km": (len_m / 1000.0 * 100.0).round() / 100.0}))
}

#[tauri::command]
pub async fn set_custom_points(state: State<'_, SharedState>, mut pts: Vec<(f64, f64)>, names: Vec<String>, epsg: i32) -> Result<Value, String> {
    if pts.is_empty() {
        // 空数组 = 清空已存自绘点（剖面无点时防旧数据残留）
        lock_st(&state).custom_points = None;
        return Ok(json!({ "count": 0 }));
    }
    let g = get()?;
    // 若已存在自绘断面线，强制投影到与断面线相同的三度带 EPSG，避免跨 3° 分带边界偏移 ~300 km
    let line_epsg = lock_st(&state).custom_line.as_ref().map(|c| c.1);
    let target_epsg = if let Some(le) = line_epsg {
        if epsg != le {
            transform_xy(&g, Some(epsg), Some(le), &mut pts)?;
        }
        le
    } else {
        geo_to_metric(&g, &mut pts, epsg)?
    };
    let v: Vec<(f64, f64, String)> = pts.into_iter().enumerate()
        .map(|(i, (x, y))| (x, y, names.get(i).cloned().unwrap_or_else(|| format!("地点{}", i + 1))))
        .collect();
    let n = v.len();
    lock_st(&state).custom_points = Some((v, target_epsg));
    Ok(json!({"count": n, "epsg": target_epsg}))
}

#[tauri::command]
pub fn clear_custom(state: State<'_, SharedState>) -> Result<(), String> {
    let mut st = lock_st(&state);
    st.custom_line = None;
    st.custom_points = None;
    Ok(())
}

/// 地图工作台底图：DEM 降采样网格 + 土类栅格 + 已有线/点叠加（均为 DEM 坐标系）
#[tauri::command]
pub async fn map_overview(state: State<'_, SharedState>, grid_w: Option<u32>) -> Result<Value, String> {
    let st = lock_st(&state);
    map_overview_impl(&st, grid_w)
}

pub fn map_overview_impl(st: &AppState, grid_w: Option<u32>) -> Result<Value, String> {
    let bl = blt(st);
    let dem = st.dem.as_ref().ok_or("未加载 DEM")?;
    let soil_opt = st.soil_src.as_ref();
    let g = get()?;
    let w = grid_w.unwrap_or(480).clamp(120, 1024) as i32;
    let h = ((w as f64) * (dem.ysize as f64 * dem.gt[5].abs()) / (dem.xsize as f64 * dem.gt[1])).round().max(1.0) as i32;

    unsafe {
        let mut dem_buf = vec![0f64; (w * h) as usize];
        let rc = (g.f.gdal_raster_io)(dem.band, 0, 0, 0, dem.xsize, dem.ysize,
                                      dem_buf.as_mut_ptr() as *mut std::ffi::c_void,
                                      w, h, GDT_FLOAT64, 0, 0);
        if rc != 0 {
            return Err("DEM 读取失败".into());
        }
        let mut tl_names: Vec<String> = Vec::new();
        let mut soil_grid = vec![0u8; (w * h) as usize];
        if let Some(soil) = soil_opt {
            let cell_w = dem.gt[1] * dem.xsize as f64 / w as f64;
            let cell_h = dem.gt[5].abs() * dem.ysize as f64 / h as f64;
            let x0 = dem.gt[0] + cell_w / 2.0;
            let y0 = dem.gt[3] - cell_h / 2.0;
            let mut centers: Vec<(f64, f64)> = Vec::with_capacity((w * h) as usize);
            for r in 0..h {
                for c in 0..w {
                    centers.push((x0 + c as f64 * cell_w, y0 - r as f64 * cell_h));
                }
            }
            let mut cs = centers.clone();
            transform_xy_crs(g, dem.epsg, &dem.wkt, soil.epsg, &soil.wkt, &mut cs)?;

            // 土类编号（与要素顺序一致）；格心点命中的图斑经空间索引查找（十万级图斑毫秒级）
            let mut tl_code: std::collections::HashMap<String, u8> = std::collections::HashMap::new();
            for f in soil.feats.iter() {
                if f.geom.is_null() { continue; }
                let tl = f.attrs.get("TL").cloned().unwrap_or_default();
                tl_code.entry(tl.clone()).or_insert_with(|| { tl_names.push(tl); tl_names.len() as u8 });
            }
            let pt_geom = (g.f.ogr_g_create_geometry)(WKB_POINT);
            for (i, (cx, cy)) in cs.iter().enumerate() {
                (g.f.ogr_g_add_point_2d)(pt_geom, *cx, *cy);
                if let Some(fi) = crate::pipeline::soil_hit_idx(g, soil, pt_geom, *cx, *cy) {
                    let tl = soil.feats[fi].attrs.get("TL").cloned().unwrap_or_default();
                    if let Some(c) = tl_code.get(&tl) { soil_grid[i] = *c; }
                }
            }
            (g.f.ogr_g_destroy)(pt_geom);
        }

        // 叠加：已加载线/点（转 DEM CRS）
        let mut lines_arr: Vec<Vec<(f64, f64)>> = Vec::new();
        if let Some(ls) = st.line_src.as_ref() {
            for f in ls.feats.iter() {
                if f.geom.is_null() { continue; }
                let mut pts: Vec<(f64, f64)> = Vec::new();
                for part in line_parts(f.geom) {
                    let mut seg = part.clone();
                    transform_xy_crs(g, ls.epsg, &ls.wkt, Some(4326), "", &mut seg).ok();
                    pts.extend(seg);
                }
                lines_arr.push(pts);
            }
        }
        let mut pts_arr: Vec<(f64, f64, String)> = Vec::new();
        if let Some(ps) = st.point_src.as_ref() {
            for f in ps.feats.iter() {
                let Some((px, py)) = point_xy_of(g, f.geom) else { continue };
                let mut arr = [(px, py)];
                transform_xy_crs(g, ps.epsg, &ps.wkt, Some(4326), "", &mut arr).ok();
                let nm = pick_point_label(&ps.fields, &f.attrs);
                pts_arr.push((arr[0].0, arr[0].1, nm));
            }
        }
        let custom_line = st.custom_line.as_ref().map(|(parts, ep)| {
            let mut parts2 = parts.clone();
            for p in parts2.iter_mut() {
                transform_xy(g, Some(*ep), Some(4326), p).ok();
            }
            parts2.concat()
        });
        let custom_points = st.custom_points.as_ref().map(|(v, ep)| {
            let mut pts: Vec<(f64, f64, String)> = v.clone();
            for (x, y, _nm) in pts.iter_mut() {
                let mut arr = [(*x, *y)];
                transform_xy(g, Some(*ep), Some(4326), &mut arr).ok();
                *x = arr[0].0; *y = arr[0].1;
            }
            pts
        });

        let tl_meta: Vec<Value> = tl_names.iter().map(|t|
            json!({"name": t, "color": bl.color_of_ov("", "", "", t)})).collect();

        let dem_json: Vec<Value> = dem_buf.iter().map(|v| {
            if let Some(nd) = dem.nodata {
                if (*v - nd).abs() < 1e-6 { return Value::Null; }
            }
            json!(((*v) * 10.0).round() / 10.0)
        }).collect();

        Ok(json!({
            "w": w, "h": h,
            "bounds": [dem.gt[0], dem.gt[0] + dem.gt[1] * dem.xsize as f64,
                       dem.gt[3] + dem.gt[5] * dem.ysize as f64, dem.gt[3]],
            "epsg": dem.epsg,
            "dem": dem_json,
            "soil": soil_grid,
            "tl_meta": tl_meta,
            "lines": lines_arr, "points": pts_arr,
            "custom_line": custom_line, "custom_points": custom_points,
        }))
    }
}

#[tauri::command]
pub async fn builtin_tables(state: State<'_, SharedState>) -> Result<Value, String> {
    let st = lock_st(&state);
    let b = blt(&st);
    let county = st.county.as_ref().map(|c| json!({"codes": c.codes, "colors": c.colors}));
    Ok(json!({"codes": b.codes, "colors": b.colors, "tl_names": b.tl_names, "county": county}))
}

#[tauri::command]
pub async fn dlg_open(app: tauri::AppHandle, title: String, filter_name: String, filter_ext: String,
                      pick_dir: Option<bool>) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let strip = |p: tauri_plugin_dialog::FilePath| {
        let s = p.to_string();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{}", rest)
        } else if let Some(rest) = s.strip_prefix(r"\\?\") {
            rest.to_string()
        } else {
            s
        }
    };
    if pick_dir.unwrap_or(false) {
        app.dialog().file().set_title(title).blocking_pick_folder().map(strip)
    } else {
        let exts: Vec<String> = filter_ext.split(';')
            .map(|s| s.trim().trim_start_matches("*.").trim_start_matches('*').trim().to_string())
            .filter(|s| !s.is_empty() && s != ".")
            .collect();
        let ext_refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        app.dialog().file()
            .set_title(title)
            .add_filter(filter_name, ext_refs.as_slice())
            .blocking_pick_file()
            .map(strip)
    }
}

#[tauri::command]
pub async fn dlg_save(app: tauri::AppHandle, title: String, default_name: String, filter_name: String, filter_ext: String) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    let strip = |p: tauri_plugin_dialog::FilePath| {
        let s = p.to_string();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{}", rest)
        } else if let Some(rest) = s.strip_prefix(r"\\?\") {
            rest.to_string()
        } else {
            s
        }
    };
    let exts: Vec<String> = filter_ext.split(';')
        .map(|s| s.trim().trim_start_matches("*.").trim_start_matches('*').trim().to_string())
        .filter(|s| !s.is_empty() && s != ".")
        .collect();
    let ext_refs: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
    app.dialog().file()
        .set_title(title)
        .set_file_name(default_name)
        .add_filter(filter_name, ext_refs.as_slice())
        .blocking_save_file()
        .map(strip)
}

/// 导出自绘断面线/点为 Shapefile（UTF-8 编码 + .cpg，中文属性不乱码）。
/// base_path 为基名（可带 .shp 后缀，自动去除）：写 `<base>-断面线.shp` 与 `<base>-断面点.shp`（WGS84）
#[tauri::command]
pub async fn export_shp(base_path: String, name: String,
                        line: Vec<(f64, f64)>, points: Vec<(f64, f64, String)>) -> Result<Value, String> {
    use crate::gdal_ffi::{self, OFT_STRING, WKB_LINESTRING, WKB_POINT};
    use std::ffi::CString;
    let g = gdal_ffi::get()?;
    if line.len() < 2 && points.is_empty() {
        return Err("无可导出的断面线/点".into());
    }
    let base = if base_path.to_ascii_lowercase().ends_with(".shp") {
        base_path[..base_path.len() - 4].to_string()
    } else {
        base_path.clone()
    };
    if let Some(dir) = std::path::Path::new(&base).parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    unsafe {
        let drv = (g.f.ogr_get_driver_by_name)(b"ESRI Shapefile\0".as_ptr());
        if drv.is_null() { return Err("GDAL 未提供 ESRI Shapefile 驱动".into()); }
        let srs = (g.f.osr_new_srs)(std::ptr::null());
        (g.f.osr_import_from_epsg)(srs, 4326);
        (g.f.osr_set_axis_mapping)(srs, 0);
        let enc = b"ENCODING=UTF-8\0";
        let opts: [*const u8; 2] = [enc.as_ptr(), std::ptr::null()];
        let mut wrote: Vec<String> = Vec::new();
        let write_layer = |pth: &str, lname: &str, wkb: u32, fields: &[&str], feats: &[(Vec<(f64, f64)>, Vec<String>)]| -> Result<(), String> {
            // 覆盖同名 SHP 前先清理旧伴生文件，防止 GDAL 拒绝覆写或残留旧字段
            let stem = pth.trim_end_matches(".shp");
            for ext in ["shp", "shx", "dbf", "prj", "cpg"] {
                let _ = std::fs::remove_file(format!("{}.{}", stem, ext));
            }
            let path_c = CString::new(pth.to_string()).map_err(|_| "路径含非法字符".to_string())?;
            let ds = (g.f.ogr_dr_create_ds)(drv, path_c.as_ptr() as *const u8, std::ptr::null());
            if ds.is_null() { return Err(format!("创建 SHP 失败: {}", g.last_error())); }
            let lname_c = CString::new(lname).unwrap();
            let layer = (g.f.ogr_ds_create_layer)(ds, lname_c.as_ptr() as *const u8, srs, wkb, opts.as_ptr());
            if layer.is_null() { (g.f.ogr_ds_destroy)(ds); return Err(format!("创建图层失败: {}", g.last_error())); }
            let defn = (g.f.ogr_l_get_defn)(layer);
            for fname in fields {
                let fc = CString::new(*fname).unwrap();
                let fd = (g.f.ogr_fld_create)(fc.as_ptr() as *const u8, OFT_STRING);
                (g.f.ogr_fld_set_width)(fd, 254);
                (g.f.ogr_l_create_field)(layer, fd, 1);   // GDAL3 内部拷贝字段定义，调用方须释放 fd
                (g.f.ogr_fld_destroy)(fd);
            }
            for (coords, attrs) in feats {
                let f = (g.f.ogr_f_create)(defn);
                for (i, a) in attrs.iter().enumerate() {
                    let ac = CString::new(a.as_str()).unwrap_or_default();
                    (g.f.ogr_f_set_field_string)(f, i as i32, ac.as_ptr() as *const u8);
                }
                let geom = (g.f.ogr_g_create_geometry)(wkb);
                for (x, y) in coords { (g.f.ogr_g_add_point_2d)(geom, *x, *y); }
                (g.f.ogr_f_set_geometry_directly)(f, geom);
                let rc = (g.f.ogr_l_create_feature)(layer, f);
                (g.f.ogr_f_destroy)(f);
                if rc != 0 { (g.f.ogr_ds_destroy)(ds); return Err(format!("写入要素失败: {}", g.last_error())); }
            }
            (g.f.ogr_ds_destroy)(ds);
            Ok(())
        };
        let mut res: Result<(), String> = Ok(());
        if line.len() >= 2 {
            // ESRI Shapefile 驱动要求数据源路径带 .shp 后缀（否则创建为目录型数据源）
            let pth = format!("{}-断面线.shp", base);
            res = write_layer(&pth, "line", WKB_LINESTRING, &["profile", "kind"], &[(line.clone(), vec![name.clone(), "断面线".to_string()])]);
            if res.is_ok() { wrote.push(pth); }
        }
        if res.is_ok() && !points.is_empty() {
            let pth = format!("{}-断面点.shp", base);
            let feats: Vec<(Vec<(f64, f64)>, Vec<String>)> = points.iter().enumerate()
                .map(|(i, (x, y, nm))| (vec![(*x, *y)], vec![name.clone(), (i + 1).to_string(), nm.clone()]))
                .collect();
            res = write_layer(&pth, "point", WKB_POINT, &["profile", "no", "name"], &feats);
            if res.is_ok() { wrote.push(pth); }
        }
        (g.f.osr_destroy_srs)(srs);
        res?;
        Ok(json!({"files": wrote}))
    }
}

#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_bytes_file(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}





/* ---------------- 地图数据（学习 Land Quality Optimizer：MapLibre GeoJSON 矢量 + DEM 单图） ---------------- */

/// 地图显示数据（大数据土壤图）：按视口范围与显示容差取图斑，二进制响应 =
/// 12 字节文件头（魔数、版本、头部长度）+ JSON 头部 + 8 字节对齐 + 坐标 f64（小端）。
/// 此前把整层拼成一个 GeoJSON 文本经 IPC 传给界面解析：十万级图斑时文本上 GB，界面直接卡死
#[tauri::command]
pub async fn soil_view(state: State<'_, SharedState>, bbox: Option<Vec<f64>>, tol_m: Option<f64>) -> Result<tauri::ipc::Response, String> {
    let st = lock_st(&state);
    Ok(tauri::ipc::Response::new(soil_view_impl(&st, bbox, tol_m)?))
}

pub fn soil_view_impl(st: &AppState, bbox: Option<Vec<f64>>, tol_m: Option<f64>) -> Result<Vec<u8>, String> {
    let soil = st.soil_src.as_ref().ok_or("未加载土壤图")?;
    let bbox = match bbox {
        Some(v) if v.len() == 4 => Some(Envelope {
            min_x: v[0].min(v[2]), max_x: v[0].max(v[2]), min_y: v[1].min(v[3]), max_y: v[1].max(v[3]) }),
        Some(_) => return Err("视口范围参数无效".into()),
        None => None,
    };
    let (head, coords) = crate::pipeline::soil_view_data(blt(st), soil, bbox, tol_m)?;
    let hj = serde_json::to_vec(&head).map_err(|e| e.to_string())?;
    let mut out = Vec::<u8>::with_capacity(16 + hj.len() + coords.len() * 8);
    out.extend_from_slice(&0x53534931u32.to_le_bytes());
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&(hj.len() as u32).to_le_bytes());
    out.extend_from_slice(&hj);
    while out.len() % 8 != 0 { out.push(b' '); }
    for v in &coords { out.extend_from_slice(&v.to_le_bytes()); }
    Ok(out)
}

/// 线/点图层坐标提取（转 4326 注入地图）；返回 LineString/MultiLineString 与 Point 集合
#[tauri::command]
pub async fn layer_geojson(state: State<'_, SharedState>, kind: String) -> Result<Value, String> {
    let st = lock_st(&state);
    let g = get()?;
    let src = if kind == "line" { st.line_src.as_ref() } else { st.point_src.as_ref() };
    let src = src.ok_or("未装载图层")?;
    let mut lines: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut pts: Vec<(f64, f64, String)> = Vec::new();
    unsafe {
        for f in src.feats.iter() {
            if f.geom.is_null() { continue; }
            let gc = (g.f.ogr_g_get_geometry_count)(f.geom);
            let pc = (g.f.ogr_g_get_point_count)(f.geom);
            if kind == "line" {
                if !is_line_geom(g, f.geom) { continue; }
                // 线要素：取每部分折线
                let collect = |geom: crate::gdal_ffi::HGeom, out: &mut Vec<(f64, f64)>| {
                    let n = (g.f.ogr_g_get_point_count)(geom);
                    for i in 0..n {
                        out.push(((g.f.ogr_g_get_x)(geom, i as i32), (g.f.ogr_g_get_y)(geom, i as i32)));
                    }
                };
                if gc == 0 && pc > 0 {
                    let mut seg = Vec::new();
                    collect(f.geom, &mut seg);
                    if seg.len() >= 2 { lines.push(seg); }
                } else {
                    for i in 0..gc {
                        let sub = (g.f.ogr_g_get_geometry_ref)(f.geom, i as i32);
                        if sub.is_null() { continue; }
                        let mut seg = Vec::new();
                        collect(sub, &mut seg);
                        if seg.len() >= 2 { lines.push(seg); }
                    }
                }
            } else {
                if let Some((x, y)) = point_xy_of(g, f.geom) {
                    let nm = pick_point_label(&src.fields, &f.attrs);
                    pts.push((x, y, nm));
                }
            }
        }
    }
    if kind == "line" {
        for seg in lines.iter_mut() {
            let _ = transform_xy_crs(g, src.epsg, &src.wkt, Some(4326), "", seg);
        }
    } else {
        let mut p2: Vec<(f64, f64)> = pts.iter().map(|p| (p.0, p.1)).collect();
        let _ = transform_xy_crs(g, src.epsg, &src.wkt, Some(4326), "", &mut p2);
        for (i, p) in pts.iter_mut().enumerate() { p.0 = p2[i].0; p.1 = p2[i].1; }
    }
    Ok(json!({ "lines": lines, "points": pts }))
}

/// 地图显示前的经纬度范围校验：坐标转不到 WGS84（或转出后越界）时明确报错，
/// 不再把投影米制坐标交给地图（Invalid LngLat latitude value）
fn map_bounds(g: &crate::gdal_ffi::Gdal, what: &str, epsg: Option<i32>, wkt: &str, b: &mut [(f64, f64)]) -> Result<[f64; 4], String> {
    let fail = |why: String| format!("{}{}——无法转换为经纬度显示，请在 GIS 中检查并定义该图层的坐标系后重试", what, why);
    crate::pipeline::to_wgs84(g, epsg, wkt, b).map_err(|e| fail(e))?;
    if b.iter().any(|p| !p.0.is_finite() || !p.1.is_finite() || p.0.abs() > 180.0 || p.1.abs() > 90.0) {
        let tag = epsg.map(|e| format!("（EPSG:{}）", e)).unwrap_or_default();
        return Err(fail(format!("坐标系{}与实际坐标不符", tag)));
    }
    Ok([b[0].0.min(b[1].0), b[0].1.min(b[1].1), b[0].0.max(b[1].0), b[0].1.max(b[1].1)])
}

pub struct DemImage {
    pub png: Arc<Vec<u8>>,
    pub bounds: [f64; 4],     // 4326
    pub corners: Option<[(f64, f64); 4]>,   // 4326 四角：左上、右上、右下、左下（地图挂载用）
    pub e_range: (f64, f64),
    pub w: u32, pub h: u32,
}
unsafe impl Send for DemImage {}
unsafe impl Sync for DemImage {}

/// DEM 全图单次渲染（高程色带 + 山体阴影 → PNG；MapLibre image source，GPU 缩放）
#[tauri::command]
pub async fn get_dem_image(state: State<'_, SharedState>) -> Result<Value, String> {
    let mut st = lock_st(&state);
    get_dem_image_impl_mut(&mut st)
}

/// DEM 单图元信息（范围 + 四角）→ 前端按 DEM 自身范围挂载
fn dem_meta(di: &DemImage, cached: bool) -> Value {
    json!({
        "bounds": di.bounds,
        "corners": di.corners.map(|c| json!([[c[0].0, c[0].1], [c[1].0, c[1].1], [c[2].0, c[2].1], [c[3].0, c[3].1]])),
        "e_range": [di.e_range.0, di.e_range.1], "w": di.w, "h": di.h, "cached": cached,
    })
}

pub fn get_dem_image_impl(st: &AppState) -> Result<Value, String> {
    if let Some(di) = st.dem_image.as_ref() {
        return Ok(dem_meta(di, true));
    }
    let di = build_dem_image(st)?;
    Ok(dem_meta(&di, false))
}

fn get_dem_image_impl_mut(st: &mut AppState) -> Result<Value, String> {
    if let Some(di) = st.dem_image.as_ref() {
        return Ok(dem_meta(di, true));
    }
    let di = build_dem_image(st)?;
    let meta = dem_meta(&di, false);
    st.dem_image = Some(di);
    Ok(meta)
}

#[tauri::command]
pub async fn get_dem_png(state: State<'_, SharedState>) -> Result<tauri::ipc::Response, String> {
    let mut st = lock_st(&state);
    if st.dem_image.is_none() {
        let di = build_dem_image(&st)?;
        st.dem_image = Some(di);
    }
    let png = st.dem_image.as_ref().unwrap().png.clone();
    Ok(tauri::ipc::Response::new(png.as_slice().to_vec()))
}

fn build_dem_image(st: &AppState) -> Result<DemImage, String> {
    let g = get()?;
    let dem = st.dem.as_ref().ok_or("未加载 DEM")?;
    if dem.xsize <= 0 || dem.ysize <= 0 {
        return Err("DEM 尺寸无效".into());
    }
    // 同步限制长边 ≤ 2048，防狭长栅格 OOM
    let scale = (2048.0 / (dem.xsize.max(dem.ysize) as f64)).min(1.0);
    let w = ((dem.xsize as f64 * scale).round() as u32).clamp(64, 2048);
    let h = ((dem.ysize as f64 * scale).round() as u32).clamp(64, 2048);
    let is_nd = |v: f64| -> bool {
        !v.is_finite() || dem.nodata.map(|nd| nd.is_finite() && (v - nd).abs() <= (nd.abs() * 1e-6).max(1e-6)).unwrap_or(false)
    };
    unsafe {
        let mut buf = vec![0f64; (w * h) as usize];
        let rc = (g.f.gdal_raster_io)(dem.band, 0, 0, 0, dem.xsize, dem.ysize,
            buf.as_mut_ptr() as *mut std::ffi::c_void, w as i32, h as i32, GDT_FLOAT64, 0, 0);
        if rc != 0 { return Err("DEM 读取失败".into()); }
        let (mut lo, mut hi) = (f64::MAX, f64::MIN);
        for &v in buf.iter() {
            if is_nd(v) { continue; }
            lo = lo.min(v); hi = hi.max(v);
        }
        if lo > hi { lo = 0.0; hi = 1.0; }
        let e_span = (hi - lo).max(1e-6);
        const RAMP: [[f64; 3]; 6] = [[38., 92., 58.], [92., 140., 62.], [168., 186., 90.], [214., 196., 118.], [176., 138., 90.], [222., 214., 198.]];
        let mut rgba = vec![255u8; (w * h * 4) as usize];
        // 地理坐标 DEM（像素单位为度）将像元宽高换算为米，避免山体阴影坡度夸大 10 万倍失真
        let raw_cw = (dem.gt[1].abs() * dem.xsize as f64) / w as f64;
        let raw_ch = (dem.gt[5].abs() * dem.ysize as f64) / h as f64;
        let is_geo_dem = matches!(dem.epsg, Some(4326 | 4490 | 4214 | 4610))
            || (raw_cw < 0.1 && raw_ch < 0.1 && dem.gt[0].abs() <= 180.0 && dem.gt[3].abs() <= 90.0);
        let mid_lat = (dem.gt[3] + dem.gt[5] * dem.ysize as f64 * 0.5).clamp(-85.0, 85.0);
        let cw = (if is_geo_dem { raw_cw * 111_320.0 * mid_lat.to_radians().cos().abs().max(0.1) } else { raw_cw }).max(1e-6);
        let ch = (if is_geo_dem { raw_ch * 111_320.0 } else { raw_ch }).max(1e-6);
        let zs = |r: usize, c: usize, fb: f64| {
            let v = buf.get(r * w as usize + c).copied().unwrap_or(f64::NAN);
            if is_nd(v) { fb } else { v }
        };
        for r in 0..h as usize {
            for c in 0..w as usize {
                let i = (r * w as usize + c) * 4;
                let e = buf[r * w as usize + c];
                if is_nd(e) {
                    rgba[i] = 250; rgba[i + 1] = 250; rgba[i + 2] = 248;
                    continue;
                }
                let dzdx = (zs(r, (c + 1).min(w as usize - 1), e) - zs(r, c.saturating_sub(1), e)) / (2.0 * cw);
                let dzdy = (zs((r + 1).min(h as usize - 1), c, e) - zs(r.saturating_sub(1), c, e)) / (2.0 * ch);
                let slope = std::f64::consts::FRAC_PI_2 - dzdx.hypot(dzdy).atan();
                let aspect = dzdx.atan2(-dzdy);
                let mut hs0 = 0.7071 * slope.sin() + 0.7071 * slope.cos() * (5.4978 - aspect).cos();
                if hs0.is_nan() { hs0 = 0.62; }
                hs0 = hs0.clamp(0.35, 1.08);
                let t = ((e - lo) / e_span).clamp(0.0, 0.9999) * (RAMP.len() - 1) as f64;
                let k = t.floor() as usize;
                let f2 = t - k as f64;
                let (a2, b2) = (RAMP[k], RAMP[(k + 1).min(RAMP.len() - 1)]);
                let mixc = |x: f64, y: f64| x + (y - x) * f2;
                rgba[i] = (mixc(a2[0], b2[0]) * hs0) as u8;
                rgba[i + 1] = (mixc(a2[1], b2[1]) * hs0) as u8;
                rgba[i + 2] = (mixc(a2[2], b2[2]) * hs0) as u8;
            }
        }
        let png = rgba_to_png_w(&rgba, w as u32, h as u32);
        let mut b = [(dem.gt[0], dem.gt[3] + dem.gt[5] * dem.ysize as f64),
                     (dem.gt[0] + dem.gt[1] * dem.xsize as f64, dem.gt[3])];
        let bounds = map_bounds(g, "DEM", dem.epsg, &dem.wkt, &mut b)?;
        // 四角真实经纬度（左上/右上/右下/左下）：高斯投影矩形相对经纬网格略有旋转，
        // 地图若按外接框四角挂载会出现百米级错位
        let (x1, y0) = (dem.gt[0] + dem.gt[1] * dem.xsize as f64, dem.gt[3] + dem.gt[5] * dem.ysize as f64);
        let mut c = [(dem.gt[0], dem.gt[3]), (x1, dem.gt[3]), (x1, y0), (dem.gt[0], y0)];
        let corners = crate::pipeline::to_wgs84(g, dem.epsg, &dem.wkt, &mut c).ok().map(|_| c);
        Ok(DemImage {
            png: Arc::new(png),
            bounds,
            corners,
            e_range: (lo, hi), w, h,
        })
    }
}

fn rgba_to_png_w(rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut png = Vec::with_capacity(rgba.len() / 3);
    {
        let mut enc = png::Encoder::new(&mut png, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut wr = enc.write_header().expect("png header");
        wr.write_image_data(rgba).expect("png rows");
    }
    png
}
