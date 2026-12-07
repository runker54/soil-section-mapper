//! 数据源装载与断面计算管线（自 make_sections.py 移植）。
use crate::gdal_ffi::*;
use serde_json::{json, Value};
use std::collections::HashMap;

pub struct Feat {
    pub attrs: HashMap<String, String>,
    pub geom: HGeom,
    pub env: crate::gdal_ffi::Envelope,   // 装载时预计算的外包络（查询免重算）
}
unsafe impl Send for Feat {}
unsafe impl Sync for Feat {}

impl Drop for Feat {
    fn drop(&mut self) {
        // 装载时克隆的几何归要素所有，随要素释放：大数据下整层几何占内存的大头，换图层后不能留着
        if !self.geom.is_null() {
            if let Ok(g) = get() { unsafe { (g.f.ogr_g_destroy)(self.geom); } }
        }
    }
}

pub struct VectorSrc {
    pub path: String,
    pub layer: String,
    pub epsg: Option<i32>,
    pub wkt: String,   // 图层坐标系 WKT 定义（无 EPSG 码时地图显示按它变换）
    pub fields: Vec<String>,
    pub feats: Vec<Feat>,
    pub idx: GridIndex,            // 空间索引（装载时建）
    pub disp: Option<SoilDisp>,    // 地图显示缓存（仅土壤图有）
    pub geographic: bool,           // 地理坐标系（角度）：显示容差要按米换算
}

pub struct DemSrc {
    pub path: String,
    pub ds: HDataset,
    pub band: HBand,
    pub epsg: Option<i32>,
    pub wkt: String,
    pub xsize: i32,
    pub ysize: i32,
    pub gt: [f64; 6],
    pub nodata: Option<f64>,
    pub emin: f64,
    pub emax: f64,
}
unsafe impl Send for DemSrc {}
unsafe impl Sync for DemSrc {}

impl Drop for DemSrc {
    fn drop(&mut self) {
        unsafe { get().map(|g| (g.f.gdal_close)(self.ds)).ok() };
    }
}

pub fn open_layers(path: &str) -> Result<Vec<Value>, String> {
    let g = get()?;
    unsafe {
        let mut p = path.as_bytes().to_vec();
        p.push(0);
        let ds = (g.f.gdal_open_ex)(p.as_ptr(), OF_VECTOR | OF_READONLY, std::ptr::null(), std::ptr::null(), std::ptr::null());
        if ds.is_null() {
            return Err(format!("打开矢量失败: {} ({})", path, g.last_error()));
        }
        let mut out = Vec::new();
        let n = (g.f.gdal_get_layer_count)(ds);
        for i in 0..n {
            let lyr = (g.f.gdal_get_layer)(ds, i);
            if lyr.is_null() { continue; }
            let defn = (g.f.ogr_l_get_defn)(lyr);
            let nf = (g.f.ogr_fd_get_field_count)(defn);
            let mut fields = Vec::new();
            for j in 0..nf {
                let fd = (g.f.ogr_fd_get_field_defn)(defn, j);
                if fd.is_null() { continue; }
                fields.push(cstr_to_string((g.f.ogr_fld_get_name)(fd)));
            }
            let count = (g.f.ogr_l_get_feature_count)(lyr, 1);
            out.push(json!({"name": cstr_to_string((g.f.ogr_l_get_name)(lyr)), "fields": fields, "count": count}));
        }
        (g.f.gdal_close)(ds);
        Ok(out)
    }
}

pub fn use_layer(path: &str, layer: &str) -> Result<VectorSrc, String> {
    let g = get()?;
    unsafe {
        let mut p = path.as_bytes().to_vec();
        p.push(0);
        let ds = (g.f.gdal_open_ex)(p.as_ptr(), OF_VECTOR | OF_READONLY, std::ptr::null(), std::ptr::null(), std::ptr::null());
        if ds.is_null() {
            return Err(format!("打开矢量失败: {} ({})", path, g.last_error()));
        }
        let mut lp = layer.as_bytes().to_vec();
        lp.push(0);
        let lyr = (g.f.gdal_get_layer_by_name)(ds, lp.as_ptr());
        if lyr.is_null() {
            (g.f.gdal_close)(ds);
            return Err(format!("未找到图层: {}", layer));
        }
        let defn = (g.f.ogr_l_get_defn)(lyr);
        let nf = (g.f.ogr_fd_get_field_count)(defn);
        let mut fields = Vec::new();
        for j in 0..nf {
            let fd = (g.f.ogr_fd_get_field_defn)(defn, j);
            if fd.is_null() { continue; }
            fields.push(cstr_to_string((g.f.ogr_fld_get_name)(fd)));
        }
        // CRS EPSG
        let mut epsg = None;
        let mut wkt = String::new();
        let srs = (g.f.ogr_l_get_spatial_ref)(lyr);
        if !srs.is_null() {
            let code = (g.f.osr_authority_code)(srs, std::ptr::null());
            if !code.is_null() {
                if let Ok(v) = cstr_to_string(code).parse::<i32>() { epsg = Some(v); }
            }
            if epsg.is_none() {
                (g.f.osr_auto_identify_epsg)(srs);
                let code = (g.f.osr_authority_code)(srs, std::ptr::null());
                if !code.is_null() {
                    if let Ok(v) = cstr_to_string(code).parse::<i32>() { epsg = Some(v); }
                }
            }
            if epsg.is_none() {
                // 复合坐标系（投影 + 高程）根节点无权威码——取其中投影分量的权威码
                let code = (g.f.osr_authority_code)(srs, b"PROJCS\0".as_ptr());
                if !code.is_null() {
                    if let Ok(v) = cstr_to_string(code).parse::<i32>() { epsg = Some(v); }
                }
            }
            let mut pw = std::ptr::null_mut();
            if (g.f.osr_export_wkt)(srs, &mut pw) == 0 && !pw.is_null() {
                wkt = cstr_to_string(pw);
                (g.f.vsifree)(pw as *mut std::ffi::c_void);
            }
        }
        let geographic = !srs.is_null() && (g.f.osr_is_geographic)(srs) != 0;   // 按坐标系本身判断，不只看是不是 4326/4490
        // 要素（几何克隆后立即关闭数据集）
        let mut feats = Vec::new();
        (g.f.ogr_l_reset_reading)(lyr);
        loop {
            let f = (g.f.ogr_l_get_next_feature)(lyr);
            if f.is_null() { break; }
            let mut attrs = HashMap::new();
            for (j, fname) in fields.iter().enumerate() {
                let s = (g.f.ogr_f_get_field_as_string)(f, j as i32);
                attrs.insert(fname.clone(), cstr_to_string(s));
            }
            let geom_ref = (g.f.ogr_f_get_geometry_ref)(f);
            let geom = if geom_ref.is_null() { std::ptr::null_mut() } else { (g.f.ogr_g_clone)(geom_ref) };
            let mut env = Envelope { min_x: 0.0, max_x: 0.0, min_y: 0.0, max_y: 0.0 };
            if !geom.is_null() { (g.f.ogr_g_get_envelope)(geom, &mut env); }
            feats.push(Feat { attrs, geom, env });
            (g.f.ogr_f_destroy)(f);
        }
        let count = feats.len();
        let idx = GridIndex::build(&feats);
        (g.f.gdal_close)(ds);
        if count == 0 {
            return Err(format!("图层 {} 无有效要素", layer));
        }
        Ok(VectorSrc { path: path.into(), layer: layer.into(), epsg, wkt, fields, feats, idx, disp: None, geographic })
    }
}

pub fn open_dem(path: &str) -> Result<DemSrc, String> {
    let g = get()?;
    unsafe {
        let mut p = path.as_bytes().to_vec();
        p.push(0);
        let ds = (g.f.gdal_open_ex)(p.as_ptr(), OF_READONLY, std::ptr::null(), std::ptr::null(), std::ptr::null());
        if ds.is_null() {
            return Err(format!("打开 DEM 失败: {} ({})", path, g.last_error()));
        }
        if (g.f.gdal_get_raster_count)(ds) < 1 {
            (g.f.gdal_close)(ds);
            return Err("DEM 无波段".into());
        }
        let band = (g.f.gdal_get_raster_band)(ds, 1);
        if band.is_null() {
            (g.f.gdal_close)(ds);
            return Err("读取 DEM 第 1 波段失败".into());
        }
        let mut gt = [0f64; 6];
        (g.f.gdal_get_geo_transform)(ds, gt.as_mut_ptr());
        let mut has = 0i32;
        let nd = (g.f.gdal_get_nodata)(band, &mut has);
        let nodata = if has != 0 { Some(nd) } else { None };
        let wkt = cstr_to_string((g.f.gdal_get_projection_ref)(ds));
        let mut epsg = if wkt.is_empty() { None } else { epsg_from_wkt(&wkt) };
        if epsg.is_none() && !wkt.is_empty() {
            // WKT 识别兜底：先整表再 PROJCS 分量（兼容复合坐标系：投影 + 高程基准）
            let srs = (g.f.osr_new_srs)(std::ptr::null());
            if !srs.is_null() {
                let mut wp = wkt.as_bytes().to_vec();
                wp.push(0);
                if (g.f.osr_set_from_user_input)(srs, wp.as_ptr()) == 0 {
                    (g.f.osr_auto_identify_epsg)(srs);
                    for key in [std::ptr::null(), b"PROJCS\0".as_ptr(), b"GEOGCS\0".as_ptr()] {
                        let code = (g.f.osr_authority_code)(srs, key);
                        if !code.is_null() {
                            if let Ok(v) = cstr_to_string(code).parse::<i32>() { epsg = Some(v); break; }
                        }
                    }
                }
                (g.f.osr_destroy_srs)(srs);
            }
        }
        let mut emin = 0f64; let mut emax = 0f64; let mut mean = 0f64; let mut sd = 0f64;
        let _ = (g.f.gdal_get_statistics)(band, 0, 1, &mut emin, &mut emax, &mut mean, &mut sd);
        Ok(DemSrc {
            path: path.into(), ds, band, epsg, wkt,
            xsize: (g.f.gdal_get_raster_xsize)(ds), ysize: (g.f.gdal_get_raster_ysize)(ds),
            gt, nodata, emin, emax,
        })
    }
}

// ---------------- 计算管线 ----------------

pub struct Pt {
    pub no: i64,
    pub name: String,
    pub x: f64,
    pub y: f64,
}

/// 多段线顶点集（线图层 CRS）
pub fn line_parts(geom: HGeom) -> Vec<Vec<(f64, f64)>> {
    let g = get().unwrap();
    unsafe {
        let mut parts = Vec::new();
        let n = (g.f.ogr_g_get_geometry_count)(geom);
        if n == 0 {
            let cnt = (g.f.ogr_g_get_point_count)(geom);
            if cnt >= 2 {
                let mut v = Vec::with_capacity(cnt as usize);
                for i in 0..cnt {
                    v.push(((g.f.ogr_g_get_x)(geom, i), (g.f.ogr_g_get_y)(geom, i)));
                }
                parts.push(v);
            }
        } else {
            for i in 0..n {
                let sub = (g.f.ogr_g_get_geometry_ref)(geom, i);
                if sub.is_null() { continue; }
                let cnt = (g.f.ogr_g_get_point_count)(sub);
                if cnt >= 2 {
                    let mut v = Vec::with_capacity(cnt as usize);
                    for j in 0..cnt {
                        v.push(((g.f.ogr_g_get_x)(sub, j), (g.f.ogr_g_get_y)(sub, j)));
                    }
                    parts.push(v);
                }
            }
        }
        parts
    }
}

pub fn densify_full(parts: &[Vec<(f64, f64)>], step: f64) -> Vec<(f64, f64, f64)> {
    let mut out = Vec::new();
    let mut cum = 0f64;
    for vs in parts {
        for w in vs.windows(2) {
            let (x1, y1) = w[0];
            let (x2, y2) = w[1];
            let seglen = (x2 - x1).hypot(y2 - y1);
            if seglen < 1e-9 { continue; }   // 跳过重复顶点零长段，防止末端方向向量退化
            let n = ((seglen / step).round() as i64).max(1);
            for k in 0..n {
                let t = k as f64 / n as f64;
                out.push((cum + t * seglen, x1 + t * (x2 - x1), y1 + t * (y2 - y1)));
            }
            cum += seglen;
        }
    }
    // 补线终点（内循环 k in 0..n 不含 t=1；补终点而非重复上一点——重复点会使末端外延方向向量为零，外延点原地踏步成水平线）
    if let Some(&(ex, ey)) = parts.iter().flatten().last() {
        out.push((cum, ex, ey));
    }
    out
}

/// 折线集上里程 ch（米，线 CRS；累计口径同 densify_full）处的坐标，越界钳到端点——
/// 表格新增的断面点只有里程没有坐标，地图定位时按线上的点补出
pub fn point_at_chainage(parts: &[Vec<(f64, f64)>], ch: f64) -> (f64, f64) {
    let mut cum = 0f64;
    let mut last = (0f64, 0f64);
    for vs in parts {
        for w in vs.windows(2) {
            let seg = ((w[1].0 - w[0].0).powi(2) + (w[1].1 - w[0].1).powi(2)).sqrt();
            if ch <= cum + seg {
                let t = if seg > 0.0 { ((ch - cum) / seg).clamp(0.0, 1.0) } else { 0.0 };
                return (w[0].0 + t * (w[1].0 - w[0].0), w[0].1 + t * (w[1].1 - w[0].1));
            }
            cum += seg;
            last = *w.last().unwrap();
        }
    }
    last
}

pub fn project_chainage(parts: &[Vec<(f64, f64)>], px: f64, py: f64) -> (f64, f64) {
    let mut best_d = f64::MAX;
    let mut best_ch = 0f64;
    let mut cum = 0f64;
    for vs in parts {
        for w in vs.windows(2) {
            let (x1, y1) = w[0];
            let (x2, y2) = w[1];
            let dx = x2 - x1;
            let dy = y2 - y1;
            let s2 = dx * dx + dy * dy;
            let t = if s2 == 0.0 { 0.0 } else {
                (((px - x1) * dx + (py - y1) * dy) / s2).clamp(0.0, 1.0)
            };
            let qx = x1 + t * dx;
            let qy = y1 + t * dy;
            let d = (px - qx).hypot(py - qy);
            if d < best_d {
                best_d = d;
                best_ch = cum + t * s2.sqrt();
            }
            cum += s2.sqrt();
        }
    }
    (best_d, best_ch)
}

pub fn moving_avg(v: &[f64], win: usize) -> Vec<f64> {
    if win < 2 {
        return v.to_vec();
    }
    let half = win / 2;
    let mut out = Vec::with_capacity(v.len());
    for i in 0..v.len() {
        let lo = i.saturating_sub(half);
        let hi = (i + half + 1).min(v.len());
        out.push(v[lo..hi].iter().sum::<f64>() / (hi - lo) as f64);
    }
    out
}

pub fn nice_ve(ve: f64) -> f64 {
    for v in [1.0, 2.0, 3.0, 5.0, 8.0, 10.0, 15.0, 20.0, 30.0] {
        if ve <= v {
            return v;
        }
    }
    30.0
}

pub const WIND8: [&str; 8] = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];

pub fn wind8(az: f64) -> &'static str {
    let idx = (((az + 22.5) % 360.0) / 45.0).floor() as usize % 8;
    WIND8[idx]
}

/// 通用坐标变换：优先 EPSG，缺 EPSG 时使用 WKT；两侧同 EPSG 或任一侧缺失定义则原样返回
pub fn transform_xy_crs(
    g: &Gdal,
    from: Option<i32>, from_wkt: &str,
    to: Option<i32>, to_wkt: &str,
    pts: &mut [(f64, f64)],
) -> Result<(), String> {
    if pts.is_empty() { return Ok(()); }
    if from.is_some() && from == to { return Ok(()); }
    if from.is_none() && from_wkt.trim().is_empty() { return Ok(()); }
    if to.is_none() && to_wkt.trim().is_empty() { return Ok(()); }
    if from.is_none() && to.is_none() && from_wkt.trim() == to_wkt.trim() { return Ok(()); }
    unsafe {
        let build_srs = |ep: Option<i32>, wkt: &str| -> Result<*mut std::ffi::c_void, String> {
            let srs = (g.f.osr_new_srs)(std::ptr::null());
            if let Some(e) = ep {
                if (g.f.osr_import_from_epsg)(srs, e) != 0 {
                    (g.f.osr_destroy_srs)(srs);
                    return Err(format!("无效 EPSG: {}", e));
                }
            } else {
                let mut wp = wkt.as_bytes().to_vec();
                wp.push(0);
                if (g.f.osr_set_from_user_input)(srs, wp.as_ptr()) != 0 {
                    (g.f.osr_destroy_srs)(srs);
                    return Err("坐标系 WKT 无法解析".into());
                }
            }
            (g.f.osr_set_axis_mapping)(srs, OAMS_TRADITIONAL_GIS_ORDER);
            Ok(srs)
        };
        let src = build_srs(from, from_wkt)?;
        let dst = match build_srs(to, to_wkt) {
            Ok(d) => d,
            Err(e) => { (g.f.osr_destroy_srs)(src); return Err(e); }
        };
        let ct = (g.f.oct_new_ct)(src, dst);
        let res = if ct.is_null() {
            Err("创建坐标变换失败".into())
        } else {
            let n = pts.len();
            let mut xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
            let mut ys: Vec<f64> = pts.iter().map(|p| p.1).collect();
            let mut zs: Vec<f64> = vec![0.0; n];
            let ok = (g.f.oct_transform)(ct, n as i32, xs.as_mut_ptr(), ys.as_mut_ptr(), zs.as_mut_ptr());
            (g.f.oct_destroy_ct)(ct);
            if ok != 0 {
                for (i, p) in pts.iter_mut().enumerate() { *p = (xs[i], ys[i]); }
                Ok(())
            } else {
                Err("坐标变换执行失败".into())
            }
        };
        (g.f.osr_destroy_srs)(src);
        (g.f.osr_destroy_srs)(dst);
        res
    }
}

pub fn transform_xy(g: &Gdal, from: Option<i32>, to: Option<i32>, pts: &mut [(f64, f64)]) -> Result<(), String> {
    transform_xy_crs(g, from, "", to, "", pts)
}

/// 按源坐标系 WKT 定义 → EPSG 目标变换（图层有坐标系定义但无 EPSG 码时使用）
pub fn transform_wkt(g: &Gdal, wkt: &str, to: i32, pts: &mut [(f64, f64)]) -> Result<(), String> {
    unsafe {
        let src = (g.f.osr_new_srs)(std::ptr::null());
        let mut wp = wkt.as_bytes().to_vec();
        wp.push(0);
        if (g.f.osr_set_from_user_input)(src, wp.as_ptr()) != 0 {
            (g.f.osr_destroy_srs)(src);
            return Err("坐标系定义无法解析".into());
        }
        (g.f.osr_set_axis_mapping)(src, OAMS_TRADITIONAL_GIS_ORDER);
        let dst = (g.f.osr_new_srs)(std::ptr::null());
        if (g.f.osr_import_from_epsg)(dst, to) != 0 {
            (g.f.osr_destroy_srs)(src);
            (g.f.osr_destroy_srs)(dst);
            return Err(format!("无效 EPSG: {}", to));
        }
        (g.f.osr_set_axis_mapping)(dst, OAMS_TRADITIONAL_GIS_ORDER);
        let ct = (g.f.oct_new_ct)(src, dst);
        let res = if ct.is_null() {
            Err("创建坐标变换失败".to_string())
        } else {
            let n = pts.len();
            let mut xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
            let mut ys: Vec<f64> = pts.iter().map(|p| p.1).collect();
            let mut zs: Vec<f64> = vec![0.0; n];
            let ok = (g.f.oct_transform)(ct, n as i32, xs.as_mut_ptr(), ys.as_mut_ptr(), zs.as_mut_ptr());
            (g.f.oct_destroy_ct)(ct);
            if ok != 0 {
                for (i, p) in pts.iter_mut().enumerate() {
                    *p = (xs[i], ys[i]);
                }
            }
            if ok != 0 { Ok(()) } else { Err("坐标变换执行失败".to_string()) }
        };
        (g.f.osr_destroy_srs)(src);
        (g.f.osr_destroy_srs)(dst);
        res
    }
}

/// 地图显示专用：源图层坐标 → WGS84 经纬度。有 EPSG 走 EPSG 变换；无 EPSG 但图层带坐标系定义（WKT）
/// 按 WKT 变换；均无时仅当坐标本身已在经纬度范围内才原样使用，否则报错——
/// 不再静默保留投影米制坐标（会被地图当经纬度：Invalid LngLat latitude value）
pub fn to_wgs84(g: &Gdal, epsg: Option<i32>, wkt: &str, pts: &mut [(f64, f64)]) -> Result<(), String> {
    match epsg {
        Some(e) => transform_xy(g, Some(e), Some(4326), pts),
        None if !wkt.trim().is_empty() => transform_wkt(g, wkt, 4326, pts),
        None if pts.iter().all(|p| p.0.abs() <= 180.0 && p.1.abs() <= 90.0) => Ok(()),
        None => Err("缺少坐标系定义，且坐标为投影米制".into()),
    }
}

pub fn dem_sample(dem: &DemSrc, x: f64, y: f64) -> Option<f64> {
    let g = get().ok()?;
    if !x.is_finite() || !y.is_finite() { return None; }
    let det = dem.gt[1] * dem.gt[5] - dem.gt[2] * dem.gt[4];
    if !det.is_finite() || det.abs() < 1e-18 { return None; }
    let dx = x - dem.gt[0];
    let dy = y - dem.gt[3];
    let fcol = (dem.gt[5] * dx - dem.gt[2] * dy) / det;
    let frow = (-dem.gt[4] * dx + dem.gt[1] * dy) / det;
    if !fcol.is_finite() || !frow.is_finite() { return None; }
    let col = fcol.floor() as i32;
    let row = frow.floor() as i32;
    if col < 0 || col >= dem.xsize || row < 0 || row >= dem.ysize {
        return None;
    }
    unsafe {
        let mut val: f64 = 0.0;
        let rc = (g.f.gdal_raster_io)(dem.band, 0, col, row, 1, 1,
                                    &mut val as *mut f64 as *mut std::ffi::c_void,
                                    1, 1, GDT_FLOAT64, 0, 0);
        if rc != 0 || !val.is_finite() {
            return None;
        }
        if let Some(nd) = dem.nodata {
            if nd.is_finite() {
                let tol = (nd.abs() * 1e-6).max(1e-9);
                if (val - nd).abs() <= tol {
                    return None;
                }
            }
        }
        Some(val)
    }
}

/// 点命中的图斑序号：空间索引取候选 → 包络 → OGR Contains；候选按序号升序，首个命中即最靠前的图斑
/// （与逐个扫描的结果一致）
pub fn soil_hit_idx(g: &Gdal, soil: &VectorSrc, pt: HGeom, gx: f64, gy: f64) -> Option<usize> {
    unsafe {
        for fi in soil.idx.query_rect(gx, gy, gx, gy) {
            let f = &soil.feats[fi as usize];
            if f.geom.is_null() { continue; }     // 范围过大时索引回退为列全部，会带进无几何的要素
            if gx < f.env.min_x || gx > f.env.max_x || gy < f.env.min_y || gy > f.env.max_y { continue; }
            if (g.f.ogr_g_contains)(f.geom, pt) != 0 { return Some(fi as usize); }
        }
        None
    }
}

/// 点位土种查询：空间索引候选 + 包络 + OGR Contains；未命中时 500m 内就近兜底（地理坐标系按度换算防全表扫描）
pub fn soil_at(soil: &VectorSrc, gx: f64, gy: f64) -> Option<(String, String, String, String, String)> {
    let g = get().ok()?;
    if !gx.is_finite() || !gy.is_finite() { return None; }
    const FALLBACK_M: f64 = 500.0;
    let (rx, ry, max_d) = if soil.geographic {
        let dy = FALLBACK_M / 111_320.0;
        let cos_lat = gy.to_radians().cos().abs().max(0.1);
        let dx = dy / cos_lat;
        (dx, dy, dx.max(dy))
    } else {
        (FALLBACK_M, FALLBACK_M, FALLBACK_M)
    };
    unsafe {
        let pt = (g.f.ogr_g_create_geometry)(WKB_POINT);
        if pt.is_null() { return None; }
        (g.f.ogr_g_add_point_2d)(pt, gx, gy);
        let mut hit = soil_hit_idx(g, soil, pt, gx, gy);
        if hit.is_none() {
            // 仅对包络 500m 邻近范围内的图斑算距离（不排除包络内凹多边形/边界命中）
            let mut best: Option<(f64, usize)> = None;
            for fi in soil.idx.query_rect(gx - rx, gy - ry, gx + rx, gy + ry) {
                let f = &soil.feats[fi as usize];
                if f.geom.is_null() { continue; }
                let env = &f.env;
                if gx > env.min_x - rx && gx < env.max_x + rx
                    && gy > env.min_y - ry && gy < env.max_y + ry {
                    let d = (g.f.ogr_g_distance)(f.geom, pt);
                    if d <= max_d && best.map(|(bd, _)| d < bd).unwrap_or(true) {
                        best = Some((d, fi as usize));
                        if d == 0.0 { break; }
                    }
                }
            }
            hit = best.map(|(_, fi)| fi);
        }
        (g.f.ogr_g_destroy)(pt);
        hit.map(|fi| {
            let f = &soil.feats[fi];
            let get = |k: &str| f.attrs.get(k).cloned().unwrap_or_default();
            (get("TL"), get("YL"), get("TS"), get("TZ"), get("GEO"))
        })
    }
}

/// 精确点选（无 500m 邻近兜底），返回 (TL, YL, TS, TZ, ADMIN, LITH, GEO)
pub fn soil_at_exact_full(soil: &VectorSrc, gx: f64, gy: f64) -> Option<(String, String, String, String, String, String, String)> {
    let g = get().ok()?;
    unsafe {
        let pt = (g.f.ogr_g_create_geometry)(WKB_POINT);
        if pt.is_null() { return None; }
        (g.f.ogr_g_add_point_2d)(pt, gx, gy);
        let hit = soil_hit_idx(g, soil, pt, gx, gy);
        (g.f.ogr_g_destroy)(pt);
        hit.map(|fi| {
            let f = &soil.feats[fi];
            let get = |k: &str| f.attrs.get(k).cloned().unwrap_or_default();
            (get("TL"), get("YL"), get("TS"), get("TZ"), get("ADMIN"), get("LITH"), get("GEO"))
        })
    }
}

/// 精确点选（无 500m 邻近兜底）：空间索引 + 包络 + 点包含，地图信息卡用
pub fn soil_at_exact(soil: &VectorSrc, gx: f64, gy: f64) -> Option<(String, String, String, String)> {
    soil_at_exact_full(soil, gx, gy).map(|(tl, yl, ts, tz, _, _, _)| (tl, yl, ts, tz))
}

pub fn attr_by_field(f: &Feat, field: &str) -> String {
    if field.is_empty() { return String::new(); }
    f.attrs.get(field).cloned().unwrap_or_default()
}

/* ==================== 大数据图层：空间索引 / 复用的坐标变换 ==================== */

/// 均匀网格空间索引：每个要素按包络登记到它覆盖的格子；查询只取所在格子（或范围覆盖的格子）里的候选，
/// 再做包络与精确判定。图斑数到十万级时，点查询由「扫全部图斑」变成「看几个候选」。
/// 包络覆盖格数超限的大图斑进 big 名单，每次查询都参与候选。
pub struct GridIndex {
    pub cell: f64,
    pub ox: f64,
    pub oy: f64,
    pub n: usize,
    pub cells: HashMap<(i64, i64), Vec<u32>>,
    pub big: Vec<u32>,
}

impl GridIndex {
    pub fn build(feats: &[Feat]) -> GridIndex {
        GridIndex::build_env(feats.iter().enumerate().filter(|(_, f)| !f.geom.is_null()).map(|(i, f)| (i, f.env)), feats.len())
    }
    /// items：（要素下标，包络），下标是它在 feats 里的原始序号；n：feats 总数（查询范围过大时回退为列全部）
    pub fn build_env(items: impl Iterator<Item = (usize, Envelope)> + Clone, n: usize) -> GridIndex {
        let mut sides: Vec<f64> = items.clone().map(|(_, e)| (e.max_x - e.min_x).max(e.max_y - e.min_y)).collect();
        sides.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for (_, e) in items.clone() { x0 = x0.min(e.min_x); y0 = y0.min(e.min_y); x1 = x1.max(e.max_x); y1 = y1.max(e.max_y); }
        if x0 > x1 { (x0, y0, x1, y1) = (0.0, 0.0, 1.0, 1.0); }
        let med = sides.get(sides.len() / 2).copied().unwrap_or(0.0);
        // 格子取包络长边中位数的 4 倍：多数图斑只落 1~4 个格子；同时不小于整层范围的 1/1024，避免大范围查询时格子过多
        let mut idx = GridIndex {
            cell: (med * 4.0).max((x1 - x0).max(y1 - y0) / 1024.0).max(1e-9),
            ox: x0, oy: y0, n, cells: HashMap::new(), big: Vec::new(),
        };
        for (fi, e) in items {
            let (c0, r0) = idx.cell_of(e.min_x, e.min_y);
            let (c1, r1) = idx.cell_of(e.max_x, e.max_y);
            if c1.saturating_sub(c0).saturating_add(1).saturating_mul(r1.saturating_sub(r0).saturating_add(1)) > 4096 { idx.big.push(fi as u32); continue; }
            for c in c0..=c1 {
                for r in r0..=r1 { idx.cells.entry((c, r)).or_default().push(fi as u32); }
            }
        }
        idx
    }
    pub fn cell_of(&self, x: f64, y: f64) -> (i64, i64) {
        (((x - self.ox) / self.cell).floor() as i64, ((y - self.oy) / self.cell).floor() as i64)
    }
    /// 包络可能覆盖 [x0,x1]×[y0,y1] 的要素序号（升序去重）；范围覆盖的格子数超过图斑数的 1/4 时回退为列全部
    pub fn query_rect(&self, x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<u32> {
        let (c0, r0) = self.cell_of(x0.min(x1), y0.min(y1));
        let (c1, r1) = self.cell_of(x0.max(x1), y0.max(y1));
        let mut out: Vec<u32> = Vec::new();
        if c1.saturating_sub(c0).saturating_add(1).saturating_mul(r1.saturating_sub(r0).saturating_add(1)) as usize > self.n / 4 + 64 {
            out.extend(0..self.n as u32);
        } else {
            for c in c0..=c1 {
                for r in r0..=r1 {
                    if let Some(v) = self.cells.get(&(c, r)) { out.extend_from_slice(v); }
                }
            }
            out.extend_from_slice(&self.big);
            out.sort_unstable();
            out.dedup();
        }
        out
    }
}

/// 复用的坐标变换对象：创建一次、反复使用。transform_xy 每次调用都重建 SRS 与变换对象（PROJ 初始化），
/// 逐个环调用几十万次时耗时以分钟计——大数据下整层转经纬度必须只建一次
pub struct Ct { pub h: HCT }
unsafe impl Send for Ct {}
unsafe impl Sync for Ct {}
impl Drop for Ct {
    fn drop(&mut self) {
        if !self.h.is_null() {
            if let Ok(g) = get() { unsafe { (g.f.oct_destroy_ct)(self.h); } }
        }
    }
}
impl Ct {
    /// 源 = EPSG（优先）或 WKT 定义；任一侧未知视为同坐标系（不变换），与 transform_xy / to_wgs84 一致
    pub fn new(g: &Gdal, epsg: Option<i32>, wkt: &str, to: Option<i32>) -> Result<Ct, String> {
        let dst_e = match to { Some(e) => e, None => return Ok(Ct { h: std::ptr::null_mut() }) };
        if epsg == Some(dst_e) { return Ok(Ct { h: std::ptr::null_mut() }); }
        unsafe {
            let src = (g.f.osr_new_srs)(std::ptr::null());
            let ok_src = match epsg {
                Some(e) => (g.f.osr_import_from_epsg)(src, e) == 0,
                None if !wkt.trim().is_empty() => {
                    let mut wp = wkt.as_bytes().to_vec();
                    wp.push(0);
                    (g.f.osr_set_from_user_input)(src, wp.as_ptr()) == 0
                }
                None => false,
            };
            if !ok_src {
                (g.f.osr_destroy_srs)(src);
                if epsg.is_some() || !wkt.trim().is_empty() {
                    return Err("源坐标系定义无法解析".into());
                }
                return Ok(Ct { h: std::ptr::null_mut() });
            }
            (g.f.osr_set_axis_mapping)(src, OAMS_TRADITIONAL_GIS_ORDER);
            let dst = (g.f.osr_new_srs)(std::ptr::null());
            if (g.f.osr_import_from_epsg)(dst, dst_e) != 0 {
                (g.f.osr_destroy_srs)(src);
                (g.f.osr_destroy_srs)(dst);
                return Err(format!("无效 EPSG: {}", dst_e));
            }
            (g.f.osr_set_axis_mapping)(dst, OAMS_TRADITIONAL_GIS_ORDER);
            let ct = (g.f.oct_new_ct)(src, dst);
            (g.f.osr_destroy_srs)(src);
            (g.f.osr_destroy_srs)(dst);
            if ct.is_null() { Err("创建坐标变换失败".into()) } else { Ok(Ct { h: ct }) }
        }
    }
    pub fn is_identity(&self) -> bool { self.h.is_null() }
    /// 原地变换；返回是否成功
    pub fn transform(&self, g: &Gdal, pts: &mut [(f64, f64)]) -> bool {
        if self.h.is_null() || pts.is_empty() { return true; }
        let n = pts.len();
        let mut xs: Vec<f64> = pts.iter().map(|p| p.0).collect();
        let mut ys: Vec<f64> = pts.iter().map(|p| p.1).collect();
        let mut zs = vec![0.0; n];
        let ok = unsafe { (g.f.oct_transform)(self.h, n as i32, xs.as_mut_ptr(), ys.as_mut_ptr(), zs.as_mut_ptr()) } != 0;
        if ok { for (i, p) in pts.iter_mut().enumerate() { *p = (xs[i], ys[i]); } }
        ok
    }
}


/* ==================== 大数据土壤图：地图显示几何缓存（按缩放级别分级抽稀） ==================== */

/// 低缩放级别显示容差的上限（米）：市州级图层 40 m 在 11 级及以下不足半个像素，图斑顶点数只剩原数据的 3% 左右
pub const LOD0_M: f64 = 40.0;
/// 显示需要的属性（字典intern，每个图斑只存 6 个下标）
const DISP_KEYS: [&str; 6] = ["TL", "YL", "TS", "TZ", "ADMIN", "LITH"];

pub struct DispFeat {
    pub src: u32,                      // 对应 VectorSrc.feats 下标（细级别现算时取全精度几何）
    pub a: [u32; 6],                   // DISP_KEYS 各属性的字典下标
    pub polys: Vec<Vec<Vec<f64>>>,     // 粗级别几何（经纬度）：多边形 → 环 → x0,y0,x1,y1…；为空 = 抽稀后为空的碎斑（细级别现算）
    pub env: Envelope,                 // 经纬度包络
}
pub struct SoilDisp {
    pub dict: Vec<String>,
    pub feats: Vec<DispFeat>,
    pub grid: GridIndex,               // 粗级别几何的经纬度包络索引
    pub m_per_unit: f64,               // 源坐标单位 → 米（地理坐标系按 111320 m/度）
    pub fwd: Ct,                       // 源 → 4326
    pub ext: Envelope,                 // 整层经纬度范围
    pub npts: usize,                   // 全精度顶点总数（前端据此决定小图是否整层一次取全）
    pub lod0: f64,                     // 本层低缩放级别显示容差（米）：整层长边 / 2048，即整图可见时约半个像素，上限 LOD0_M
}

/// 几何的顶点总数（递归）
unsafe fn geom_points(g: &Gdal, geom: HGeom) -> usize {
    let gc = (g.f.ogr_g_get_geometry_count)(geom);
    if gc == 0 { return (g.f.ogr_g_get_point_count)(geom).max(0) as usize; }
    (0..gc).map(|i| geom_points(g, (g.f.ogr_g_get_geometry_ref)(geom, i))).sum()
}

/// 递归收集环：Polygon 的子几何都是它的环；多边形（Polygon）新开一组，环挂到当前多边形
unsafe fn walk_disp(g: &Gdal, geom: HGeom, ct: &Ct, out: &mut Vec<Vec<Vec<f64>>>, env: &mut Envelope) {
    let gc = (g.f.ogr_g_get_geometry_count)(geom);
    if gc == 0 {
        let n = (g.f.ogr_g_get_point_count)(geom);
        if n < 4 { return; }
        let mut pairs: Vec<(f64, f64)> = Vec::with_capacity(n as usize);
        for i in 0..n { pairs.push(((g.f.ogr_g_get_x)(geom, i), (g.f.ogr_g_get_y)(geom, i))); }
        if !ct.transform(g, &mut pairs) { return; }
        let mut ring: Vec<f64> = Vec::with_capacity(pairs.len() * 2);
        for p in &pairs {
            ring.push(p.0); ring.push(p.1);
            env.min_x = env.min_x.min(p.0); env.max_x = env.max_x.max(p.0);
            env.min_y = env.min_y.min(p.1); env.max_y = env.max_y.max(p.1);
        }
        if out.is_empty() { out.push(Vec::new()); }
        out.last_mut().unwrap().push(ring);
        return;
    }
    // 多边形新开一组（环挂到它名下）。类型码有两种编码：带 Z 的几何返回旧式 0x8000000X（清掉最高位即平面类型），
    // 图层定义里用的是 1000 起的 ISO 式（取模即平面类型）；判错会把相邻多边形并成一个（后面的环被当成洞）
    let gt = (g.f.ogr_g_get_geometry_type)(geom) as u32;
    if (if gt & 0x8000_0000 != 0 { gt & 0x7FFF_FFFF } else { gt % 1000 }) == 3 { out.push(Vec::new()); }
    for i in 0..gc {
        let sub = (g.f.ogr_g_get_geometry_ref)(geom, i);
        if !sub.is_null() { walk_disp(g, sub, ct, out, env); }
    }
}

/// 几何 → 显示用多边形（按容差抽稀 → 转经纬度 → 平铺）与经纬度包络；抽稀后不足一个环时返回空
unsafe fn disp_geom(g: &Gdal, geom: HGeom, tol: f64, ct: &Ct) -> (Vec<Vec<Vec<f64>>>, Envelope) {
    let mut env = Envelope { min_x: f64::MAX, max_x: f64::MIN, min_y: f64::MAX, max_y: f64::MIN };
    let simp = if tol > 0.0 { (g.f.ogr_g_simplify)(geom, tol) } else { (g.f.ogr_g_clone)(geom) };
    if simp.is_null() { return (Vec::new(), Envelope { min_x: 0.0, max_x: 0.0, min_y: 0.0, max_y: 0.0 }); }
    let mut out: Vec<Vec<Vec<f64>>> = Vec::new();
    walk_disp(g, simp, ct, &mut out, &mut env);
    (g.f.ogr_g_destroy)(simp);
    out.retain(|p| !p.is_empty());
    if out.is_empty() { return (out, Envelope { min_x: 0.0, max_x: 0.0, min_y: 0.0, max_y: 0.0 }); }
    (out, env)
}

/// 装载土壤图后一次备好地图显示缓存：粗级别几何（按本层低缩放级别容差抽稀 + 转经纬度）、属性字典、经纬度网格索引。
/// 无坐标系定义时仅当坐标本身在经纬度范围内才可用，否则明确报错（地图不能把投影米制当经纬度）
pub fn build_soil_disp(g: &Gdal, soil: &VectorSrc) -> Result<SoilDisp, String> {
    let geographic = soil.geographic || (soil.epsg.is_none() && soil.wkt.trim().is_empty());   // 未定义坐标系时按经纬度范围判断后沿用此换算
    let fwd = Ct::new(g, soil.epsg, &soil.wkt, Some(4326))?;
    if fwd.is_identity() && soil.feats.iter().any(|f| !f.geom.is_null()
        && (f.env.max_x > 180.0 || f.env.min_x < -180.0 || f.env.max_y > 90.0 || f.env.min_y < -90.0)) {
        return Err("缺少坐标系定义，且坐标为投影米制".into());
    }
    let m_per_unit = if geographic { 111_320.0 } else { 1.0 };
    // 低缩放级别显示容差按图层范围定：整层长边 / 2048（整图可见时约半个像素），市州级以上以 LOD0_M 封顶
    let se = soil.feats.iter().filter(|f| !f.geom.is_null()).fold(
        Envelope { min_x: f64::MAX, max_x: f64::MIN, min_y: f64::MAX, max_y: f64::MIN },
        |e, f| Envelope { min_x: e.min_x.min(f.env.min_x), max_x: e.max_x.max(f.env.max_x), min_y: e.min_y.min(f.env.min_y), max_y: e.max_y.max(f.env.max_y) });
    let lon_k = if geographic { ((se.min_y + se.max_y) / 2.0).to_radians().cos() } else { 1.0 };   // 经度方向随纬度缩短
    let side_m = ((se.max_x - se.min_x) * lon_k).max(se.max_y - se.min_y) * m_per_unit;
    let lod0 = if side_m.is_finite() { (side_m / 2048.0).clamp(0.5, LOD0_M) } else { LOD0_M };
    let tol0 = lod0 / m_per_unit;
    let mut dict: Vec<String> = Vec::new();
    let mut dmap: HashMap<String, u32> = HashMap::new();
    let mut feats: Vec<DispFeat> = Vec::with_capacity(soil.feats.len());
    let mut npts = 0usize;
    unsafe {
        for (fi, f) in soil.feats.iter().enumerate() {
            if f.geom.is_null() { continue; }
            npts += geom_points(g, f.geom);
            let (polys, env) = disp_geom(g, f.geom, tol0, &fwd);
            // 抽稀后不足一个环的是宽数不足一个容差的碎斑：粗级别不显示，但要登记（按全精度包络），
            // 放大到细级别时按全精度几何现算才不会丢
            let (polys, env) = if polys.is_empty() {
                let (full, env) = disp_geom(g, f.geom, 0.0, &fwd);
                if full.is_empty() { continue; }      // 全精度也不成环：无法显示
                (Vec::new(), env)
            } else { (polys, env) };
            let mut a = [0u32; 6];
            for (k, key) in DISP_KEYS.iter().enumerate() {
                let v = f.attrs.get(*key).cloned().unwrap_or_default();
                a[k] = match dmap.get(&v) {
                    Some(i) => *i,
                    None => { dict.push(v.clone()); dmap.insert(v, (dict.len() - 1) as u32); (dict.len() - 1) as u32 }
                };
            }
            feats.push(DispFeat { src: fi as u32, a, polys, env });
        }
    }
    let mut ext = Envelope { min_x: f64::MAX, max_x: f64::MIN, min_y: f64::MAX, max_y: f64::MIN };
    for d in &feats {
        ext.min_x = ext.min_x.min(d.env.min_x); ext.max_x = ext.max_x.max(d.env.max_x);
        ext.min_y = ext.min_y.min(d.env.min_y); ext.max_y = ext.max_y.max(d.env.max_y);
    }
    if ext.min_x > ext.max_x { ext = Envelope { min_x: 0.0, max_x: 0.0, min_y: 0.0, max_y: 0.0 }; }
    let grid = GridIndex::build_env(feats.iter().enumerate().map(|(i, d)| (i, d.env)), feats.len());
    Ok(SoilDisp { dict, feats, grid, m_per_unit, fwd, ext, npts, lod0 })
}

/// 地图显示数据：取与 bbox（经纬度；None = 整层）相交的图斑，显示容差 tol_m（米；None = 本层低级别容差，取整层粗几何）。
/// 容差不小于粗级别容差的 3/4 → 直接取缓存；更细 → 只对范围内的图斑从全精度几何现算。
/// 返回（头部 JSON，坐标平铺 f64：x0,y0,x1,y1…，按小端原样写入响应体，不经文本）。头部：n 本批图斑数、count 整层图斑数、
/// bounds 整层范围、tol 实际容差、lod0 本层低级别容差、dict 属性字典、f[i] 各图斑 7 个字典下标（TL/YL/TS/TZ/ADMIN/LITH/颜色）、
/// g[i] 几何计数 [多边形数, 各多边形环数…, 各环点数…]
pub fn soil_view_data(bl: &crate::builtin::Builtin, soil: &VectorSrc, bbox: Option<Envelope>, tol_m: Option<f64>) -> Result<(Value, Vec<f64>), String> {
    let g = get()?;
    let disp = soil.disp.as_ref().ok_or("土壤图显示数据未就绪")?;
    let lod0 = disp.lod0;
    let tol_m = tol_m.unwrap_or(lod0).max(0.0);
    let coarse = tol_m >= lod0 * 0.75;
    // 粗级别包络比真实包络最多小一个抽稀容差：查询范围外扩一个容差，再逐个按真实包络筛
    let pad = lod0 / 111_320.0;
    let hit = |e: &Envelope, b: &Envelope| e.min_x <= b.max_x && e.max_x >= b.min_x && e.min_y <= b.max_y && e.max_y >= b.min_y;
    let cand: Vec<u32> = match bbox {
        Some(b) => disp.grid.query_rect(b.min_x - pad, b.min_y - pad, b.max_x + pad, b.max_y + pad),
        None => (0..disp.feats.len() as u32).collect(),
    };
    let mut dict = disp.dict.clone();
    let mut color_idx: HashMap<u32, u32> = HashMap::new();      // 土类字典下标 → 颜色字典下标
    let mut fh: Vec<Value> = Vec::with_capacity(cand.len());
    let mut gh: Vec<Value> = Vec::with_capacity(cand.len());
    let mut coords: Vec<f64> = Vec::new();
    unsafe {
        for fi in &cand {
            let d = &disp.feats[*fi as usize];
            let fine;
            let polys: &Vec<Vec<Vec<f64>>> = if coarse {
                if d.polys.is_empty() { continue; }     // 粗级别抽稀后为空的碎斑：放大到细级别才显示
                if let Some(b) = &bbox { if !hit(&d.env, b) { continue; } }
                &d.polys
            } else {
                if let Some(b) = &bbox {
                    let pad_b = Envelope { min_x: b.min_x - pad, min_y: b.min_y - pad, max_x: b.max_x + pad, max_y: b.max_y + pad };
                    if !hit(&d.env, &pad_b) { continue; }
                }
                let (p2, e2) = disp_geom(g, soil.feats[d.src as usize].geom, tol_m / disp.m_per_unit, &disp.fwd);
                if p2.is_empty() { continue; }
                if let Some(b) = &bbox { if !hit(&e2, b) { continue; } }
                fine = p2;
                &fine
            };
            let ci = match color_idx.get(&d.a[0]) {
                Some(c) => *c,
                None => {
                    let col = bl.color_of_level("tl", "", "", "", &dict[d.a[0] as usize]);
                    let c = match dict.iter().position(|s| *s == col) {
                        Some(i) => i as u32,
                        None => { dict.push(col); (dict.len() - 1) as u32 }
                    };
                    color_idx.insert(d.a[0], c);
                    c
                }
            };
            fh.push(json!([d.a[0], d.a[1], d.a[2], d.a[3], d.a[4], d.a[5], ci]));
            let mut gv = Vec::with_capacity(1 + polys.len() * 2);
            gv.push(json!(polys.len()));
            for p in polys.iter() { gv.push(json!(p.len())); }
            for p in polys.iter() { for r in p.iter() { gv.push(json!(r.len() / 2)); } }
            gh.push(Value::Array(gv));
            for p in polys.iter() { for r in p.iter() { coords.extend_from_slice(r); } }
        }
    }
    let ext = disp.ext;
    Ok((json!({ "n": fh.len(), "count": disp.feats.len(), "bounds": [ext.min_x, ext.min_y, ext.max_x, ext.max_y],
                 "tol": if coarse { lod0 } else { tol_m }, "lod0": lod0, "dict": dict, "f": fh, "g": gh }), coords))
}
