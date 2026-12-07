//! 全功能自测：模拟前端完整调用链，输出 PASS/FAIL 清单并导出前端测试夹具。
use serde_json::json;
use soil_section_studio::commands::{
    compute_impl, map_overview_impl, use_dem_impl, use_line_impl, use_points_impl,
    use_soil_impl, AppState,
};
use soil_section_studio::gdal_ffi;
use soil_section_studio::pipeline::{build_soil_disp, line_parts, soil_at, soil_at_exact, use_layer, VectorSrc};

fn check(name: &str, cond: bool, extra: &str) -> bool {
    println!("{} {:<38} {}", if cond { "✔" } else { "✘" }, name, extra);
    cond
}

fn main() {
    let base = r"E:\zcode_worker\土壤类型断面图";
    let gdal_dir = base.to_string() + r"\app_gdal_env\Lib\site-packages\rasterio.libs";
    let mut pass = 0; let mut total = 0;
    macro_rules! ck { ($n:expr, $c:expr, $e:expr) => { total += 1; if check($n, $c, $e) { pass += 1; } } }

    // 1 GDAL 初始化
    let g = match gdal_ffi::init(&gdal_dir) { Ok(g) => g, Err(e) => { println!("GDAL init FAIL: {}", e); return; } };
    ck!("gdal_init", g.version().starts_with("GDAL"), &g.version());

    let mut st = AppState { builtin2: None, county: None, line_src: None, point_src: None, soil_src: None, dem: None, custom_line: None, custom_points: None, dem_image: None };

    // 2 图层枚举
    let layers = tauri::async_runtime::block_on(soil_section_studio::commands::vector_layers(base.to_string() + r"\安龙县断面点加密.gdb")).unwrap();
    ck!("vector_layers(gdb)", layers.len() == 2, &format!("{} 层", layers.len()));

    // 3 数据装载（含字段映射）
    let r_line = use_line_impl(&mut st, &(base.to_string() + r"\安龙县断面点加密.gdb"), "alx线合并").unwrap();
    ck!("use_line_impl", r_line["lines"].as_array().unwrap().len() == 7, &format!("{} 条线", r_line["lines"].as_array().unwrap().len()));
    let r_pts = use_points_impl(&mut st, &(base.to_string() + r"\安龙县断面点加密.gdb"), "alx点合并").unwrap();
    ck!("use_points_impl", r_pts["count"] == 53, "");
    let r_soil = use_soil_impl(&mut st, &(base.to_string() + r"\alx.gdb"), "三普土壤类型图",
                               "TL", "YL", "TS", "TZ", "", "", "").unwrap();
    ck!("use_soil_impl", r_soil["count"] == 20246, "");
    let r_dem = use_dem_impl(&mut st, &(base.to_string() + r"\dem.tif")).unwrap();
    ck!("use_dem_impl", r_dem["xsize"] == 2267 && r_dem["epsg"] == 4544, &format!("EPSG:{}", r_dem["epsg"]));

    // 4 内置表（含覆盖合并逻辑：默认即内置）
    let bt = { let b = soil_section_studio::commands::blt(&st);
        json!({"codes": b.codes.clone(), "colors": b.colors.clone()}) };
    ck!("builtin_tables", bt["codes"].as_array().unwrap().len() == 855
        && bt["colors"].as_array().unwrap().len() == 1026, "");

    // 5 文件模式计算（含界线名称自动配色：color_key 留空，仅名称“黄壤带”）
    let req = json!({
        "sample_interval_m": 50.0, "smoothing": 5,
        "orientation": "high_left", "ve": null, "line_index": 0,
        "point_name_field": "地点名称", "point_no_field": "编号",
        "point_filter": {"mode": "field", "field": "线", "value": "1", "max_dist_m": 600.0},
        "zones": [
            {"elev": 600.0, "name": "红壤带", "color_key": ""},
            {"elev": 800.0, "name": "黄壤带", "color_key": ""},
            {"elev": 1600.0, "name": "黄棕壤带", "color_key": ""}
        ],
        "points_override": []
    });
    let res = compute_impl(&mut st, req).unwrap();
    ck!("compute(文件模式)", res["total_km"].as_f64().unwrap() > 50.0
        && res["points"].as_array().unwrap().len() == 10,
        &format!("{:.2}km {}点 VE{}", res["total_km"], res["points"].as_array().unwrap().len(), res["ve"]));
    // 断面点 WGS84 坐标（地图「断面核对」按点编号定位用）：数据点取实际位置，须在安龙范围内
    {
        let in_anlong = |p: &serde_json::Value| match p["xy"].as_array() {
            Some(v) if v.len() == 2 => {
                let (x, y) = (v[0].as_f64().unwrap(), v[1].as_f64().unwrap());
                x > 104.9 && x < 105.7 && y > 24.9 && y < 25.4
            }
            _ => false,
        };
        let all = res["points"].as_array().unwrap();
        let bad = all.iter().filter(|p| !in_anlong(p)).count();
        ck!("断面点经纬度(地图定位)", bad == 0, &format!("{} 点中 {} 点缺失/越界", all.len(), bad));
    }
    let zones = res["zones"].as_array().unwrap();
    let z800 = zones.iter().find(|z| z["elev"] == 800.0).unwrap();
    ck!("界线名称自动配色", z800["color"].as_str().unwrap_or("").starts_with("#") && z800["color"] != "#cccccc",
        &format!("黄壤带 -> {}", z800["color"]));
    // 沿线真实土壤带采样（soil_strip）
    {
        let strip = res["soil_strip"].as_array().unwrap();
        let tot = res["total_km"].as_f64().unwrap();
        let ok = strip.len() >= 5
            && strip.first().unwrap()["a_km"].as_f64().unwrap().abs() < 1e-3
            && (strip.last().unwrap()["b_km"].as_f64().unwrap() - tot).abs() < 0.05
            && strip.windows(2).all(|w| (w[0]["b_km"].as_f64().unwrap() - w[1]["a_km"].as_f64().unwrap()).abs() < 0.01)
            && strip.iter().any(|r| !r["tz"].as_str().unwrap_or("").is_empty());
        ck!("沿线真实土壤带(soil_strip)", ok, &format!("{} 段，覆盖 0~{:.2} km", strip.len(), tot));
    }
    // 色带层级切换：土属(ts, 1~124 按《土属编号.xlsx》) / 亚类(yl, 1~33) / 土类(tl, 1~14) 顺序数字编号与层级色
    {
        let b0 = soil_section_studio::commands::blt(&st);
        let ts_ref_ok = b0.code_of_level("ts", "", "硅质红壤", "", "").as_deref() == Some("1")
            && b0.code_of_level("ts", "", "暗泥质酸性石质土", "", "").as_deref() == Some("64")
            && b0.code_of_level("ts", "", "泥质酸性粗骨土", "", "").as_deref() == Some("66")
            && b0.code_of_level("ts", "", "漂白粉泥田", "", "").as_deref() == Some("124")
            && b0.code_of_level("tl", "", "", "", "粗骨土").as_deref() == Some("8")
            && b0.code_of_level("tl", "", "", "", "石质土").as_deref() == Some("9")
            && b0.code_of_level("yl", "", "", "漂洗水稻土", "").as_deref() == Some("33");
        ck!("内置顺序编号(土属1~124/亚类1~33/土类1~14)", ts_ref_ok,
            &format!("暗泥质酸性石质土={} 泥质酸性粗骨土={} 漂白粉泥田={}",
                b0.code_of_level("ts", "", "暗泥质酸性石质土", "", "").unwrap_or_default(),
                b0.code_of_level("ts", "", "泥质酸性粗骨土", "", "").unwrap_or_default(),
                b0.code_of_level("ts", "", "漂白粉泥田", "", "").unwrap_or_default()));

        let mut r_lv = json!({
            "sample_interval_m": 50.0, "smoothing": 5, "orientation": "high_left", "ve": null, "line_index": 0,
            "point_name_field": "地点名称", "point_no_field": "编号",
            "point_filter": {"mode": "field", "field": "线", "value": "1", "max_dist_m": 600.0},
            "zones": [], "points_override": [], "color_level": "ts"
        });
        let res_ts = compute_impl(&mut st, r_lv.clone()).unwrap();
        r_lv["color_level"] = json!("yl");
        let res_yl = compute_impl(&mut st, r_lv.clone()).unwrap();
        r_lv["color_level"] = json!("tl");
        let res_tl = compute_impl(&mut st, r_lv.clone()).unwrap();
        let in_range = |res_x: &serde_json::Value, hi: u32| res_x["points"].as_array().unwrap().iter().all(|p| {
            let c = p["code"].as_str().unwrap_or("");
            c.parse::<u32>().map(|n| n >= 1 && n <= hi).unwrap_or(false)
                && p["color"].as_str().unwrap_or("").starts_with('#')
        });
        let strip_mono = res_tl["soil_strip"].as_array().unwrap().len() <= res_yl["soil_strip"].as_array().unwrap().len()
            && res_yl["soil_strip"].as_array().unwrap().len() <= res_ts["soil_strip"].as_array().unwrap().len();
        // 区县重编下土属/亚类/土类保留全省顺序编号，仅按区县图斑面积调整梯度配色
        r_lv["code_scheme"] = json!("county");
        r_lv["color_level"] = json!("ts");
        let res_ts_cty = compute_impl(&mut st, r_lv.clone()).unwrap();
        let county_keep_prov = res_ts["points"].as_array().unwrap().iter()
            .zip(res_ts_cty["points"].as_array().unwrap().iter())
            .all(|(a, b)| a["code"] == b["code"]);
        ck!("色带层级(土属/亚类/土类顺序编号+区县保号)",
            in_range(&res_ts, 124) && in_range(&res_yl, 33) && in_range(&res_tl, 14) && strip_mono && county_keep_prov,
            &format!("ts={} yl={} tl={} 土壤带 {}→{}→{} 段",
                res_ts["points"][0]["code"].as_str().unwrap_or(""),
                res_yl["points"][0]["code"].as_str().unwrap_or(""),
                res_tl["points"][0]["code"].as_str().unwrap_or(""),
                res_ts["soil_strip"].as_array().unwrap().len(),
                res_yl["soil_strip"].as_array().unwrap().len(),
                res_tl["soil_strip"].as_array().unwrap().len()));
    }

    // 6 表格覆盖：改地名/海拔、删点、加点
    let pts = res["points"].as_array().unwrap().clone();
    let mut ov = pts.iter().map(|p| json!({
        "no": p["no"], "name": p["name"], "elev": p["elev"], "ch_km": p["ch_km"],
        "code": p["code"], "tz": p["tz"], "ts": p["ts"], "yl": p["yl"], "tl": p["tl"],
        "admin": "", "lith": "", "color": ""
    })).collect::<Vec<_>>();
    ov.retain(|p| p["no"] != 5);                       // 删 5 号点（巷洞街）
    let p1 = ov.iter_mut().find(|p| p["no"] == 1).unwrap();
    p1["name"] = json!("者干改名"); p1["elev"] = json!(480.0);
    ov.push(json!({"no": 99, "name": "新增测试点", "elev": 1200.0, "ch_km": 10.0,
                   "code": "1043", "tz": "均黏壤灰潮土", "ts": "灰潮土", "yl": "灰潮土", "tl": "潮土",
                   "admin": "", "lith": "", "color": ""}));
    let req2 = json!({
        "sample_interval_m": 50.0, "smoothing": 5, "orientation": "high_left",
        "ve": null, "line_index": 0,
        "point_name_field": "地点名称", "point_no_field": "编号",
        "point_filter": {"mode": "field", "field": "线", "value": "1", "max_dist_m": 600.0},
        "zones": [], "points_override": ov
    });
    let res2 = compute_impl(&mut st, req2).unwrap();
    let names: Vec<&str> = res2["points"].as_array().unwrap().iter()
        .map(|p| p["name"].as_str().unwrap_or("")).collect();
    ck!("表格覆盖(改名/删点/加点)", names.contains(&"者干改名") && !names.contains(&"巷洞街")
        && names.contains(&"新增测试点") && names.len() == 10,
        &names.iter().filter(|n| **n == "新增测试点" || **n == "者干改名").count().to_string());
    // 表格新增点（只有里程、无坐标）按线上里程补出经纬度
    {
        let p99 = res2["points"].as_array().unwrap().iter().find(|p| p["no"] == 99).unwrap();
        let ok = match p99["xy"].as_array() {
            Some(v) if v.len() == 2 => { let (x, y) = (v[0].as_f64().unwrap(), v[1].as_f64().unwrap()); x > 104.9 && x < 105.7 && y > 24.9 && y < 25.4 }
            _ => false,
        };
        ck!("新增点按里程补经纬度", ok, &format!("{:?}", p99["xy"]));
    }

    // 7 地图总览
    let mo = map_overview_impl(&st, Some(320)).unwrap();
    let soil_cov = mo["soil"].as_array().unwrap().iter().filter(|v| v.as_u64().unwrap_or(0) > 0).count();
    ck!("map_overview", mo["w"] == 320 && soil_cov > 1000
        && mo["tl_meta"].as_array().unwrap().len() >= 9,
        &format!("{}x{} 土类覆盖{}格", mo["w"], mo["h"], soil_cov));

    // 7.5 点选图斑查询（底图中心点）
    {
        let b = mo["bounds"].as_array().unwrap();
        let (x0, x1) = (b[0].as_f64().unwrap(), b[1].as_f64().unwrap());
        let (y0, y1) = (b[2].as_f64().unwrap(), b[3].as_f64().unwrap());
        let q = soil_section_studio::commands::soil_query_impl(&st, (x0 + x1) / 2.0, (y0 + y1) / 2.0, Some(4544)).unwrap();
        ck!("soil_query(中心点)", q["found"].as_bool().unwrap_or(false),
            &format!("{}{}", q["tl"].as_str().unwrap_or(""), if q["elev"].is_null() { " 无DEM" } else { " 含高程" }));
    }

    // 7.7 地图数据：土壤图显示数据（二进制，按显示容差抽稀）+ DEM 单图
    // 经纬度范围回归：此前 PROJ 找不到 proj.db 时变换静默失败，投影米制坐标被当经纬度交给地图
    // （Invalid LngLat latitude value: must be between -90 and 90）
    let in_gz = |b: &serde_json::Value| {
        let v = b.as_array().unwrap();
        let f = |i: usize| v[i].as_f64().unwrap();
        f(0) > 103.0 && f(2) < 110.0 && f(1) > 24.0 && f(3) < 30.0
    };
    // 解析 soil_view 的二进制响应：文件头(12) + JSON 头部 + 8 字节对齐 + 坐标 f64 →（头部，坐标个数）
    let view = |st: &AppState, bbox: Option<Vec<f64>>, tol: Option<f64>| -> (serde_json::Value, usize) {
        let bytes = soil_section_studio::commands::soil_view_impl(st, bbox, tol).unwrap();
        assert_eq!(&bytes[0..4], &0x53534931u32.to_le_bytes(), "响应魔数不对");
        let hlen = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
        let head: serde_json::Value = serde_json::from_slice(&bytes[12..12 + hlen]).unwrap();
        let off = (12 + hlen + 7) / 8 * 8;
        (head, (bytes.len() - off) / 8)
    };
    // 头部几何计数折算的坐标个数（与坐标区长度核对，保证两端编解码一致）
    let count_xy = |head: &serde_json::Value| -> usize {
        head["g"].as_array().unwrap().iter().map(|gv| {
            let v = gv.as_array().unwrap();
            let np = v[0].as_u64().unwrap() as usize;
            v[1 + np..].iter().map(|c| 2 * c.as_u64().unwrap() as usize).sum::<usize>()
        }).sum()
    };
    let (soil_count, coarse_n);
    {
        let (full, nxy_full) = view(&st, None, Some(0.0));
        soil_count = full["n"].as_u64().unwrap();
        let non_null = st.soil_src.as_ref().unwrap().feats.iter().filter(|f| !f.geom.is_null()).count() as u64;
        let colors = full["dict"].as_array().unwrap().iter().filter(|s| s.as_str().unwrap_or("").starts_with('#')).count();
        ck!("soil_view(整层·全精度)", soil_count > 1000 && soil_count <= non_null && nxy_full == count_xy(&full) && full["tol"].as_f64() == Some(0.0),
            &format!("{} 图斑（含几何的图斑 {}）· {} 个坐标值 · {} 种着色 · tol {:?}", soil_count, non_null, nxy_full, colors, full["tol"]));
        ck!("soil_bounds(经纬度)", in_gz(&full["bounds"]), &format!("{:?}", full["bounds"]));
        let (coarse, nxy_c0) = view(&st, None, None);   // 不指定容差：整层低级别粗几何
        coarse_n = coarse["n"].as_u64().unwrap();
        let lod0 = coarse["lod0"].as_f64().unwrap();
        ck!("soil_view(整层·低级别粗几何)", coarse_n > 1000 && coarse_n <= soil_count && nxy_c0 == count_xy(&coarse)
            && (nxy_c0 as f64) < nxy_full as f64 * 0.25 && (0.5..=40.0).contains(&lod0) && coarse["tol"].as_f64() == Some(lod0),
            &format!("{} 图斑，坐标值 {} → {}（保留 {:.1}%），容差按图层范围定 {:.1} m", coarse_n, nxy_full, nxy_c0, 100.0 * nxy_c0 as f64 / nxy_full as f64, lod0));
        let ext = full["bounds"].as_array().unwrap();
        let (x0, y0, x1, y1) = (ext[0].as_f64().unwrap(), ext[1].as_f64().unwrap(), ext[2].as_f64().unwrap(), ext[3].as_f64().unwrap());
        let (part, nxy_p) = view(&st, Some(vec![x0 + (x1 - x0) * 0.4, y0 + (y1 - y0) * 0.4, x0 + (x1 - x0) * 0.6, y0 + (y1 - y0) * 0.6]), Some(8.0));
        let np_ = part["n"].as_u64().unwrap();
        ck!("soil_view(视口·细几何)", np_ > 0 && np_ < soil_count && nxy_p == count_xy(&part) && part["tol"].as_f64() == Some(8.0),
            &format!("视口内 {} 图斑（整层 {}），tol {:?}", np_, soil_count, part["tol"]));
        let di = soil_section_studio::commands::get_dem_image_impl(&st).unwrap();
        ck!("dem_image", di["w"].as_u64().unwrap_or(0) >= 512, &format!("{}x{} 极值 {:?}", di["w"], di["h"], di["e_range"]));
        ck!("dem_bounds(经纬度)", in_gz(&di["bounds"]), &format!("{:?}", di["bounds"]));
        // DEM 四角真实经纬度（地图按 DEM 自身范围挂载；此前铺在土壤图外接框上，范围不一致即错位）
        let in_gz_pt = |p: &serde_json::Value| {
            let v = p.as_array().unwrap();
            v.len() == 2 && v[0].as_f64().unwrap() > 103.0 && v[0].as_f64().unwrap() < 110.0
                && v[1].as_f64().unwrap() > 24.0 && v[1].as_f64().unwrap() < 30.0
        };
        ck!("dem_corners(四角经纬度)", di["corners"].as_array().map(|c| c.len() == 4 && c.iter().all(|p| in_gz_pt(p))).unwrap_or(false),
            &format!("{:?}", di["corners"]));
    }

    // 7.8 坐标系回归：有 WKT 定义但无 EPSG 码 → 按 WKT 转经纬度仍可显示；两者皆无且为投影坐标 → 明确报错
    {
        let (soil_epsg, soil_wkt) = { let s = st.soil_src.as_ref().unwrap(); (s.epsg, s.wkt.clone()) };
        let (dem_epsg, dem_wkt) = { let d = st.dem.as_ref().unwrap(); (d.epsg, d.wkt.clone()) };
        st.soil_src.as_mut().unwrap().epsg = None;   // 名称不规范/复合坐标系的图层：仅去掉 EPSG 码
        { let src = st.soil_src.as_mut().unwrap(); src.disp = Some(build_soil_disp(g, src).unwrap()); }   // 显示缓存随坐标系重建
        let (rw, _) = view(&st, None, None);
        ck!("仅有WKT定义的土壤图(按WKT转经纬度)", rw["n"].as_u64().unwrap_or(0) == coarse_n && in_gz(&rw["bounds"]),
            &format!("{} 图斑 bounds {:?}", rw["n"], rw["bounds"]));
        st.soil_src.as_mut().unwrap().wkt = String::new();
        let e1 = build_soil_disp(g, st.soil_src.as_ref().unwrap()).err().unwrap();
        ck!("无坐标系的土壤图(明确报错)", e1.contains("缺少坐标系定义"), &e1);
        { let d = st.dem.as_mut().unwrap(); d.epsg = None; d.wkt = String::new(); }
        let e2 = soil_section_studio::commands::get_dem_image_impl(&st).unwrap_err();
        ck!("无坐标系的DEM(明确报错)", e2.contains("DEM缺少坐标系定义"), &e2);
        { let s = st.soil_src.as_mut().unwrap(); s.epsg = soil_epsg; s.wkt = soil_wkt;   // 还原（后续用例依赖）
          s.disp = Some(build_soil_disp(g, s).unwrap()); }
        { let d = st.dem.as_mut().unwrap(); d.epsg = dem_epsg; d.wkt = dem_wkt; }
    }

    // 7.85 空间索引回归：索引查询与「逐个图斑扫描」（原实现）结果完全一致——命中图斑 + 500m 邻近兜底
    // 线性扫描参照：原 soil_at / soil_at_exact 的逻辑
    let linear = |soil: &VectorSrc, gx: f64, gy: f64, exact: bool| -> Option<(String, String, String, String, String)> {
        unsafe {
            let pt = (g.f.ogr_g_create_geometry)(gdal_ffi::WKB_POINT);
            (g.f.ogr_g_add_point_2d)(pt, gx, gy);
            let mut best: Option<(f64, usize)> = None;
            let mut hit: Option<usize> = None;
            for (i, f) in soil.feats.iter().enumerate() {
                if f.geom.is_null() { continue; }
                let e = &f.env;
                let in_box = gx >= e.min_x && gx <= e.max_x && gy >= e.min_y && gy <= e.max_y;
                if in_box && (g.f.ogr_g_contains)(f.geom, pt) != 0 { hit = Some(i); break; }
                if !exact && gx > e.min_x - 500.0 && gx < e.max_x + 500.0 && gy > e.min_y - 500.0 && gy < e.max_y + 500.0 {
                    let d = (g.f.ogr_g_distance)(f.geom, pt);
                    if d <= 500.0 && best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, i)); }
                }
            }
            (g.f.ogr_g_destroy)(pt);
            let i = hit.or_else(|| best.filter(|(d, _)| *d <= 500.0).map(|(_, i)| i))?;
            let get = |k: &str| soil.feats[i].attrs.get(k).cloned().unwrap_or_default();
            Some((get("TL"), get("YL"), get("TS"), get("TZ"), get("GEO")))
        }
    };
    // 确定性伪随机点铺满整层范围（含图斑外的点）；另加图斑内点（包络中心）保证命中数
    let sample_pts = |soil: &VectorSrc, n: usize| {
        let ext = soil.feats.iter().filter(|f| !f.geom.is_null()).fold(
            (f64::MAX, f64::MAX, f64::MIN, f64::MIN), |a, f| (a.0.min(f.env.min_x), a.1.min(f.env.min_y), a.2.max(f.env.max_x), a.3.max(f.env.max_y)));
        let mut seed = 12345u64;
        let mut rnd = || { seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 11) as f64 / (1u64 << 53) as f64, (seed >> 33) as f64 / (1u64 << 31) as f64) };
        let mut pts: Vec<(f64, f64)> = Vec::new();
        for _ in 0..n { let (a, b) = rnd(); pts.push((ext.0 + a * (ext.2 - ext.0), ext.1 + b * (ext.3 - ext.1))); }
        for f in soil.feats.iter().step_by(7) { if !f.geom.is_null() { pts.push(((f.env.min_x + f.env.max_x) / 2.0, (f.env.min_y + f.env.max_y) / 2.0)); } }
        pts
    };
    // 返回（不一致数，命中数）
    let compare = |soil: &VectorSrc, pts: &[(f64, f64)]| -> (usize, usize) {
        let (mut mism, mut hits) = (0, 0);
        for &(gx, gy) in pts {
            if soil_at(soil, gx, gy).is_some() { hits += 1; }
            if soil_at(soil, gx, gy) != linear(soil, gx, gy, false) { mism += 1; }
            if soil_at_exact(soil, gx, gy) != linear(soil, gx, gy, true).map(|(a, b, c, d, _)| (a, b, c, d)) { mism += 1; }
        }
        (mism, hits)
    };
    {
        let soil = st.soil_src.as_ref().unwrap();
        let pts = sample_pts(soil, 3000);
        let t0 = std::time::Instant::now();
        let (mism, hits) = compare(soil, &pts);
        ck!("空间索引查询 = 逐个图斑扫描（结果完全一致）", mism == 0 && hits > 1000,
            &format!("{} 个点、命中 {}、不一致 {}；索引 + 线性参照共 {:?}", pts.len(), hits, mism, t0.elapsed()));
        // 7.86 极端 / 非数值坐标的查询不崩溃、不卡死（格子序号差值按饱和运算）
        let idx = &soil.idx;
        let (mut min_len, mut max_len) = (usize::MAX, 0usize);
        for &(x0, y0, x1, y1) in &[(f64::NAN, 0.0, 0.0, 0.0), (-1e308, -1e308, 1e308, 1e308), (f64::INFINITY, 0.0, f64::NEG_INFINITY, 0.0)] {
            let n = idx.query_rect(x0, y0, x1, y1).len();
            min_len = min_len.min(n); max_len = max_len.max(n);
        }
        ck!("空间索引：极端 / 非数值坐标查询安全", max_len <= soil.feats.len(),
            &format!("三次查询返回 {}～{} 个候选（要素共 {}）", min_len, max_len, soil.feats.len()));
    }
    // 7.87 含无几何要素的图层：查询范围过大时索引回退为列全部，无几何要素不得进入精确判定
    {
        let mut soil2 = use_layer(&(base.to_string() + r"\alx.gdb"), "三普土壤类型图").unwrap();
        let n_all = soil2.feats.len();
        let mut n_null = 0usize;
        for (i, f) in soil2.feats.iter_mut().enumerate() {
            if i % 37 == 0 { unsafe { (g.f.ogr_g_destroy)(f.geom); } f.geom = std::ptr::null_mut(); n_null += 1; }
        }
        let pts = sample_pts(&soil2, 1500);
        let (mism, hits) = compare(&soil2, &pts);
        ck!("含无几何要素的图层：查询结果 = 逐个图斑扫描（无几何要素被跳过）", n_null > 100 && mism == 0 && hits > 500 && !soil2.geographic,
            &format!("{} 要素（其中 {} 个无几何）、{} 个点、命中 {}、不一致 {}；地理坐标系 = {}", n_all, n_null, pts.len(), hits, mism, soil2.geographic));
    }
    // 7.88 地理坐标系图层：坐标是角度，显示容差必须按「米 / 111320」换成角度再抽稀（否则容差 0.5 度会把整层图斑抽没）。
    // 夹具是投影图层，这里直接按地理坐标系的规则建缓存来验证这条换算路径：范围被乘以 111320 后容差封顶 40 m，
    // 换回坐标单位只有 0.0004 m，任何图斑都不会被抽掉
    {
        let mut soil3 = use_layer(&(base.to_string() + r"\alx.gdb"), "三普土壤类型图").unwrap();
        soil3.geographic = true;
        let d = build_soil_disp(g, &soil3).unwrap();
        let non_null = soil3.feats.iter().filter(|f| !f.geom.is_null()).count();
        let kept = d.feats.iter().filter(|f| !f.polys.is_empty()).count();
        ck!("地理坐标系图层：显示容差按米换算成角度（图斑不丢）", d.lod0 == 40.0 && kept == d.feats.len(),
            &format!("容差 {} m；缓存 {} 个图斑、低级别保留几何 {} 个（有几何的图斑 {}）", d.lod0, d.feats.len(), kept, non_null));
    }

    // 8 自定义线/点（取安龙县级线的首尾与中点重采样做绘制模拟）
    let pts_line = use_layer(&(base.to_string() + r"\安龙县断面点加密.gdb"), "alx线合并").unwrap();
    let _ = pts_line;
    // 自定义线：直接复用第一条线的前后各一顶点 + 用 3 个粗略点模拟手绘
    let custom_line_pts: Vec<(f64, f64)> = {
        // 从 map bounds 反推几个 DEM 坐标点（简单横穿线）
        let b = mo["bounds"].as_array().unwrap();
        let (x0, x1) = (b[0].as_f64().unwrap(), b[1].as_f64().unwrap());
        let (y0, y1) = (b[2].as_f64().unwrap(), b[3].as_f64().unwrap());
        vec![(x0 + (x1 - x0) * 0.3, (y0 + y1) / 2.0),
             (x0 + (x1 - x0) * 0.5, (y0 + y1) / 2.0 + 3000.0),
             (x0 + (x1 - x0) * 0.7, (y0 + y1) / 2.0)]
    };
    st.custom_line = Some((vec![custom_line_pts.clone()], 4544));
    st.custom_points = Some((vec![
        (custom_line_pts[0].0, custom_line_pts[0].1, "西端".to_string()),
        (custom_line_pts[2].0, custom_line_pts[2].1, "东端".to_string()),
    ], 4544));
    let req3 = json!({
        "use_custom": true,
        "sample_interval_m": 50.0, "smoothing": 5, "orientation": "high_left", "ve": null,
        "zones": [], "points_override": []
    });
    // 8.55 跨源 override 污染（复现：文件点 + 旧自绘 override → 大部分点被丢弃）
    {
        let ro = compute_impl(&mut st, json!({ "use_custom": false, "sample_interval_m": 50.0, "smoothing": 5,
            "orientation": "high_left", "ve": null, "zones": [],
            "points_override": [
                json!({ "no": 1, "name": "旧自绘A1", "ch_km": 0.0, "elev": 100.0 }),
                json!({ "no": 2, "name": "旧自绘A2", "ch_km": 1.0, "elev": 200.0 }),
            ] })).unwrap();
        let n_pol = ro["points"].as_array().unwrap().len();
        ck!("跨源override污染(复现)", n_pol < 10, &format!("文件本 10 点仅剩 {} 点——前端源切换已清空 override 规避", n_pol));
    }

    // 8.6 剖面切换序列：A线+A2点 → B线+B3点 → B线+空点（表格同步依赖）
    {
        let mut pa: Vec<(f64, f64)> = vec![(105.10, 25.10), (105.20, 25.10)];
        let ep = soil_section_studio::commands::geo_to_metric(g, &mut pa, 4326).unwrap();
        st.custom_line = Some((vec![pa.clone()], ep));
        st.custom_points = Some((vec![(pa[0].0, pa[0].1, "A1".into()), (pa[1].0, pa[1].1, "A2".into())], ep));
        let ra = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "smoothing": 3,
            "orientation": "high_left", "ve": null, "zones": [], "points_override": [] })).unwrap();
        let na = ra["points"].as_array().unwrap();
        ck!("剖面A(2点)", na.len() == 2 && na[0]["name"] == "A1", &format!("{}点 首点{}", na.len(), na[0]["name"]));

        let mut pb: Vec<(f64, f64)> = vec![(105.30, 25.20), (105.40, 25.22), (105.50, 25.20)];
        let _ = soil_section_studio::commands::geo_to_metric(g, &mut pb, 4326).unwrap();
        st.custom_line = Some((vec![pb.clone()], ep));
        st.custom_points = Some((vec![(pb[0].0, pb[0].1, "B1".into()), (pb[1].0, pb[1].1, "B2".into()), (pb[2].0, pb[2].1, "B3".into())], ep));
        let rb = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "smoothing": 3,
            "orientation": "high_left", "ve": null, "zones": [], "points_override": [] })).unwrap();
        let nb = rb["points"].as_array().unwrap();
        ck!("剖面B(3点)", nb.len() == 3 && nb[0]["name"] == "B1", &format!("{}点 首点{} 总长{:.1}km", nb.len(), nb[0]["name"], rb["total_km"].as_f64().unwrap_or(0.0)));

        st.custom_points = None;   // B 剖面清空点（仅线）→ v0.0.17 纯线自由编辑模式：0 点 + 1 段全程默认可编辑分段
        let rc = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "smoothing": 3,
            "orientation": "high_left", "ve": null, "zones": [], "points_override": [] }));
        let free_b_ok = rc.as_ref().map(|v| v["points"].as_array().map(|a| a.is_empty()).unwrap_or(false)
            && v["segments"].as_array().map(|a| a.len() == 1).unwrap_or(false)).unwrap_or(false);
        ck!("剖面B清空点(纯线自由模式)", free_b_ok, "无点剖面返回 0 点 + 1 段全程可编辑分段");
        // 恢复 B 的点（供后续旧用例）
        st.custom_points = Some((vec![(pb[0].0, pb[0].1, "B1".into()), (pb[1].0, pb[1].1, "B2".into()), (pb[2].0, pb[2].1, "B3".into())], ep));
    }

    let res3 = compute_impl(&mut st, req3).unwrap();
    let cp = res3["points"].as_array().unwrap();
    ck!("compute(自定义线点)", cp.len() == 3
        && cp.iter().all(|p| !p["tz"].as_str().unwrap_or("").is_empty()),
        &format!("{}点 首点土种={}", cp.len(), cp[0]["tz"].as_str().unwrap_or("")));

    // 9 导出夹具（供前端 Playwright mock 使用）
    let fx_dir = base.to_string() + r"\soil-section-studio\test-fixtures";
    std::fs::create_dir_all(&fx_dir).unwrap();
    std::fs::write(fx_dir.clone() + r"\compute_file.json", serde_json::to_vec(&res).unwrap()).unwrap();
    std::fs::write(fx_dir.clone() + r"\map_overview.json", serde_json::to_vec(&mo).unwrap()).unwrap();
    let meta = json!({
        "line_meta": r_line, "points_meta": r_pts, "soil_meta": r_soil, "dem_meta": r_dem,
        "layers": layers, "builtin": bt
    });
    // 8.5 自绘线 4326 → 三度带自动转换（geo_to_metric 回归）
    {
        let mut lln: Vec<(f64, f64)> = vec![(105.10, 25.10), (105.20, 25.12), (105.30, 25.10)];
        let ep = soil_section_studio::commands::geo_to_metric(g, &mut lln, 4326).unwrap();
        let len_m: f64 = lln.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).sum();
        let mut pl = vec![(105.10, 25.10), (105.30, 25.10)];
        let _ = soil_section_studio::commands::geo_to_metric(g, &mut pl, 4326).unwrap();
        st.custom_line = Some((vec![lln], ep));
        st.custom_points = Some((vec![(pl[0].0, pl[0].1, "西端".into()), (pl[1].0, pl[1].1, "东端".into())], ep));
        let res4 = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "smoothing": 5,
            "orientation": "high_left", "ve": null, "zones": [], "points_override": [] })).unwrap();
        let km = res4["total_km"].as_f64().unwrap_or(0.0);
        ck!("自绘线(4326→三度带)", len_m > 15000.0 && km > 15.0,
            &format!("米制 {:.1}km → 断面 {:.1}km", len_m / 1000.0, km));
    }

    // 8.7 翻转断面回归（线从低处画向高处：图面左端 = 原线终点）。断面点与分段须随地形一并镜像——
    // 此前仅地形序列翻转，点位/土种色带左右镜像、贴错地形（实测高程偏差近 300 m）
    {
        let ls = use_layer(&(base.to_string() + r"\安龙县断面点加密.gdb"), "alx线合并").unwrap();
        let mut parts = line_parts(ls.feats[0].geom);   // 县级线：起点高处 → 终点低处
        assert_eq!(parts.len(), 1, "县级线应为单段折线");
        let line = &mut parts[0];
        line.reverse();                                  // 顶点倒序：起点改为低处 → 触发翻转
        let seg: Vec<f64> = line.windows(2).map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1)).collect();
        let len: f64 = seg.iter().sum();
        let at = |frac: f64| -> (f64, f64) {
            let mut target = len * frac;
            for (i, s) in seg.iter().enumerate() {
                if target <= *s {
                    let t = target / s;
                    return (line[i].0 + t * (line[i + 1].0 - line[i].0), line[i].1 + t * (line[i + 1].1 - line[i].1));
                }
                target -= s;
            }
            *line.last().unwrap()
        };
        let mut pts3 = Vec::new();
        for (i, f) in [0.05, 0.5, 0.95].iter().enumerate() {
            let (x, y) = at(*f);
            pts3.push((x, y, format!("点{}", i + 1)));
        }
        st.custom_line = Some((parts, ls.epsg.unwrap()));
        st.custom_points = Some((pts3, ls.epsg.unwrap()));
        let rf = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "smoothing": 3,
            "orientation": "high_left", "ve": null, "zones": [], "points_override": [] })).unwrap();
        let sta = rf["stations"].as_array().unwrap();
        let terr = |km: f64| -> f64 {   // 图上里程 km 处的地形高程（线性插值）
            let (mut lo, mut hi) = (0usize, sta.len() - 1);
            while hi - lo > 1 {
                let mid = (lo + hi) / 2;
                if sta[mid][0].as_f64().unwrap() <= km { lo = mid; } else { hi = mid; }
            }
            let (x0, y0) = (sta[lo][0].as_f64().unwrap(), sta[lo][1].as_f64().unwrap());
            let (x1, y1) = (sta[hi][0].as_f64().unwrap(), sta[hi][1].as_f64().unwrap());
            y0 + (y1 - y0) * ((km - x0) / (x1 - x0).max(1e-9))
        };
        let ps = rf["points"].as_array().unwrap();
        let worst = ps.iter().map(|p| (terr(p["ch_km"].as_f64().unwrap()) - p["elev"].as_f64().unwrap()).abs()).fold(0.0, f64::max);
        let segs = rf["segments"].as_array().unwrap();
        let contiguous = segs.windows(2).all(|w| (w[0]["x1_km"].as_f64().unwrap() - w[1]["x0_km"].as_f64().unwrap()).abs() < 1e-9);
        ck!("翻转断面(点与地形对齐)", rf["flip"] == true && ps.len() == 3 && worst < 40.0
            && ps[0]["ch_km"].as_f64().unwrap() < ps[2]["ch_km"].as_f64().unwrap()
            && contiguous && segs[0]["x0_km"].as_f64().unwrap().abs() < 1e-9
            && rf["soil_strip"].as_array().map(|s| s.len() >= 3 && s[0]["a_km"].as_f64().unwrap().abs() < 1e-3).unwrap_or(false),
            &format!("flip={}，{} 点，最大高程偏差 {:.0} m，土壤带 {} 段", rf["flip"], ps.len(), worst, rf["soil_strip"].as_array().map(|s| s.len()).unwrap_or(0)));
    }

    // 8.8 采样间距 > 250 m（长断面为控制点数而调大间距）：此前自适应外延 clamp(2×间距, 500) 因下限 > 上限 panic，
    // 后端命令 panic 后前端请求永远没有回音（界面一直等待，无任何报错）
    {
        let mut ok = true;
        let mut fewest = usize::MAX;
        for st_m in [251.0, 300.0, 500.0, 1000.0] {
            match compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": st_m, "extend_m": 0.0, "orientation": "high_left",
                "ve": null, "zones": [], "points_override": [] })) {
                Ok(r) => {
                    let n = r["stations"].as_array().map(|a| a.len()).unwrap_or(0);
                    fewest = fewest.min(n);
                    ok &= r["total_km"].as_f64().unwrap() > 10.0 && n > 20;
                }
                Err(e) => { ok = false; println!("      间距 {} m 报错: {}", st_m, e); }
            }
        }
        ck!("采样间距>250m可计算", ok, &format!("间距 251~1000 m，最少采样点 {}", fewest));
        let r = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 500.0, "extend_m": 100.0, "orientation": "high_left",
            "ve": null, "zones": [], "points_override": [] })).unwrap();
        ck!("大间距+手动外延可计算", r["stations"].as_array().map(|a| a.len()).unwrap_or(0) > 20, "间距 500 m + 外延 100 m");
    }

    // 8.9 平滑容差（米）：与采样间距无关；0 = 不平滑；容差超出线长 → 全线平均（此前窗口超过点数时反而不平滑）；
    //     未传 = 自动（2×采样间距，即原「平滑窗口 5 个点」）
    {
        fn sta(r: &serde_json::Value) -> &Vec<serde_json::Value> { r["stations"].as_array().unwrap() }
        let rough = |r: &serde_json::Value| {
            let a = sta(r);
            (1..a.len()).map(|i| (a[i][1].as_f64().unwrap() - a[i - 1][1].as_f64().unwrap()).abs()).sum::<f64>() / (a.len() - 1) as f64
        };
        let at = |r: &serde_json::Value, km: f64| -> f64 {   // 图上里程 km 处的高程（线性插值）
            let a = sta(r);
            let (mut lo, mut hi) = (0usize, a.len() - 1);
            if km <= a[0][0].as_f64().unwrap() { return a[0][1].as_f64().unwrap(); }
            if km >= a[hi][0].as_f64().unwrap() { return a[hi][1].as_f64().unwrap(); }
            while hi - lo > 1 {
                let mid = (lo + hi) / 2;
                if a[mid][0].as_f64().unwrap() <= km { lo = mid; } else { hi = mid; }
            }
            let (x0, y0) = (a[lo][0].as_f64().unwrap(), a[lo][1].as_f64().unwrap());
            let (x1, y1) = (a[hi][0].as_f64().unwrap(), a[hi][1].as_f64().unwrap());
            y0 + (y1 - y0) * ((km - x0) / (x1 - x0).max(1e-9))
        };
        let req = |step: f64, tol: f64| json!({ "use_custom": true, "sample_interval_m": step, "smooth_tol_m": tol, "orientation": "high_left",
            "ve": null, "zones": [], "points_override": [] });
        let (raw, s50, s200) = (compute_impl(&mut st, req(50.0, 0.0)).unwrap(), compute_impl(&mut st, req(50.0, 2000.0)).unwrap(),
            compute_impl(&mut st, req(200.0, 2000.0)).unwrap());
        ck!("平滑容差 0 = 不平滑", rough(&raw) > rough(&s50) * 1.5,
            &format!("平均相邻高差 {:.2} m → {:.2} m", rough(&raw), rough(&s50)));
        let mut worst = 0f64;
        for k in 0..=10 { worst = worst.max((at(&s50, 2.0 + k as f64 * 4.4) - at(&s200, 2.0 + k as f64 * 4.4)).abs()); }
        ck!("平滑容差与采样间距无关", worst < 10.0,
            &format!("同一容差 2000 m、间距 50 / 200 m：同一位置高程最大相差 {:.1} m", worst));
        let flat = compute_impl(&mut st, req(50.0, 1e7)).unwrap();
        let span = flat["elev_max"].as_f64().unwrap() - flat["elev_min"].as_f64().unwrap();
        ck!("容差超出线长 → 全线平均", span < 1.0, &format!("高程范围 {:.2} m", span));
        let auto = compute_impl(&mut st, json!({ "use_custom": true, "sample_interval_m": 50.0, "orientation": "high_left", "ve": null, "zones": [], "points_override": [] })).unwrap();
        let two = compute_impl(&mut st, req(50.0, 100.0)).unwrap();
        let d = sta(&auto).iter().zip(sta(&two)).map(|(a, b)| (a[1].as_f64().unwrap() - b[1].as_f64().unwrap()).abs()).fold(0.0, f64::max);
        ck!("未传容差 = 自动（2×采样间距，即原默认）", d < 1e-9, &format!("最大差 {:e} m", d));
    }

    // 8.10 v0.0.16 回归：单层级严格查表不跨级撞号 + 导入模式切定向不镜像 + 混存 GeoJSON 与旧版 "点1" 编号安全导入
    {
        let b0 = soil_section_studio::commands::blt(&st);
        let no_cross = b0.code_of_level("ts", "", "不存在的本地土属", "典型红壤", "红壤").is_none()
            && b0.code_of_level("yl", "", "", "不存在的本地亚类", "黄壤").is_none();
        ck!("单层级严格查表(不跨级撞号)", no_cross, "未知本地土属/亚类返回 None 而非上级序号");

        // 混存 LineString + Point（含旧版 "点1" 编号与重复号）的 GeoJSON 导入
        let tmp_gj = std::env::temp_dir().join("ssm_v016_mixed_test.geojson");
        let gj_txt = json!({
            "type": "FeatureCollection",
            "features": [
                {"type":"Feature","properties":{"kind":"line"},"geometry":{"type":"LineString","coordinates":[[105.45,25.00],[105.46,25.10],[105.47,25.25]]}},
                {"type":"Feature","properties":{"no":"点1","name":"旧点甲"},"geometry":{"type":"Point","coordinates":[105.452,25.02]}},
                {"type":"Feature","properties":{"no":"点2","name":"旧点乙"},"geometry":{"type":"Point","coordinates":[105.460,25.11]}},
                {"type":"Feature","properties":{"no":"点2","name":"重号丙"},"geometry":{"type":"Point","coordinates":[105.468,25.22]}}
            ]
        }).to_string();
        std::fs::write(&tmp_gj, gj_txt).unwrap();
        let gj_path = tmp_gj.to_string_lossy().to_string();
        let lyr = tauri::async_runtime::block_on(soil_section_studio::commands::vector_layers(gj_path.clone())).unwrap()[0]["name"].as_str().unwrap().to_string();
        let rl = use_line_impl(&mut st, &gj_path, &lyr).unwrap();
        let _rp = use_points_impl(&mut st, &gj_path, &lyr).unwrap();
        let r_imp = compute_impl(&mut st, json!({
            "use_custom": false, "sample_interval_m": 100.0, "orientation": "as_line", "ve": null,
            "line_index": 0, "point_name_field": "name", "point_no_field": "no",
            "point_filter": {"mode": "all", "field": "", "value": "", "max_dist_m": 2000.0},
            "zones": [], "points_override": []
        })).unwrap();
        let imp_pts = r_imp["points"].as_array().unwrap();
        let nos: Vec<i64> = imp_pts.iter().map(|p| p["no"].as_i64().unwrap()).collect();
        let nms: Vec<&str> = imp_pts.iter().map(|p| p["name"].as_str().unwrap_or("")).collect();
        let uniq = nos.len() == 3 && { let mut s = nos.clone(); s.sort(); s.dedup(); s.len() == 3 };
        let line_filtered = rl["lines"].as_array().unwrap().len() == 1;
        ck!("旧版混存GeoJSON过滤幽灵点+解析点1去重", line_filtered && uniq && nms == vec!["旧点甲", "旧点乙", "重号丙"],
            &format!("线={}条 点nos={:?} nms={:?}", rl["lines"].as_array().unwrap().len(), nos, nms));

        // 导入模式切定向（ch_manual=false）不反向镜像点位
        let ov_unmoved: Vec<serde_json::Value> = imp_pts.iter().map(|p| json!({
            "no": p["no"], "name": p["name"], "elev": p["elev"], "ch_km": p["ch_km"],
            "code": "OLD_CODE", "tz": p["tz"], "ts": p["ts"], "yl": p["yl"], "tl": p["tl"],
            "admin": "", "lith": "", "geo": "", "color": "",
            "ch_manual": false, "code_manual": false
        })).collect();
        let r_flip = compute_impl(&mut st, json!({
            "use_custom": false, "sample_interval_m": 100.0, "orientation": "high_right", "ve": null,
            "line_index": 0, "point_name_field": "name", "point_no_field": "no",
            "point_filter": {"mode": "all", "field": "", "value": "", "max_dist_m": 2000.0},
            "zones": [], "points_override": ov_unmoved, "color_level": "ts"
        })).unwrap();
        let fp = r_flip["points"].as_array().unwrap();
        // 验证：未手工改码的旧 code("OLD_CODE") 已被新土属顺序号替换，且每个点坐标仍与原物理坐标一致
        let p_a0 = imp_pts.iter().find(|p| p["name"] == "旧点甲").unwrap();
        let p_a1 = fp.iter().find(|p| p["name"] == "旧点甲").unwrap();
        let xy_same = (p_a0["xy"][0].as_f64().unwrap() - p_a1["xy"][0].as_f64().unwrap()).abs() < 1e-4
            && (p_a0["xy"][1].as_f64().unwrap() - p_a1["xy"][1].as_f64().unwrap()).abs() < 1e-4;
        let code_refreshed = fp.iter().all(|p| p["code"].as_str().unwrap_or("") != "OLD_CODE");
        ck!("导入模式切定向不镜像+未手改旧码不锁死", xy_same && code_refreshed,
            &format!("旧点甲xy一致={} 刷新ts码={}", xy_same, p_a1["code"]));
        let _ = std::fs::remove_file(&tmp_gj);
    }

    // 8.11 v0.0.17 回归：epsg_from_wkt WKT1/WKT2 解析 + dem_sample NaN 安全 + 异坐标系 custom_points 自动转换 + export_shp 闭环
    {
        use soil_section_studio::gdal_ffi::epsg_from_wkt;
        let wkt1 = r#"GEOGCS["CGCS2000",DATUM["China_2000",SPHEROID["CGCS2000",6378137,298.257222101]],AUTHORITY["EPSG","4490"]]"#;
        let wkt2 = r#"PROJCRS["CGCS2000 / 3-degree Gauss-Kruger CM 105E",ID["EPSG",4544]]"#;
        ck!("epsg_from_wkt(WKT1/WKT2)", epsg_from_wkt(wkt1) == Some(4490) && epsg_from_wkt(wkt2) == Some(4544),
            &format!("WKT1={:?} WKT2={:?}", epsg_from_wkt(wkt1), epsg_from_wkt(wkt2)));

        let nan_ok = st.dem.as_ref().map(|d| soil_section_studio::pipeline::dem_sample(d, f64::NAN, f64::NAN).is_none()
            && soil_section_studio::pipeline::dem_sample(d, -1e9, -1e9).is_none()).unwrap_or(false);
        ck!("dem_sample(NaN/越界返回None)", nan_ok, "NaN 不再静默强转为 (0,0) 像元");

        // 异坐标系自绘点（4326）配投影自绘线（st.custom_line 保持原投影 EPSG）
        let g = soil_section_studio::gdal_ffi::get().unwrap();
        let line_epsg = st.custom_line.as_ref().map(|c| c.1).unwrap_or(4544);
        let line_pts_0 = st.custom_line.as_ref().unwrap().0[0].clone();
        let mut raw_3 = vec![line_pts_0[0], line_pts_0[line_pts_0.len() / 2], *line_pts_0.last().unwrap()];
        soil_section_studio::pipeline::transform_xy(g, Some(line_epsg), Some(4326), &mut raw_3).unwrap();
        let pts_4326: Vec<(f64, f64, String)> = raw_3.iter().enumerate()
            .map(|(i, &(lon, lat))| (lon, lat, format!("异系点{}", i + 1)))
            .collect();
        st.custom_points = Some((pts_4326, 4326));
        let r_crs = compute_impl(&mut st, json!({
            "use_custom": true, "sample_interval_m": 100.0, "orientation": "high_left",
            "ve": null, "zones": [], "points_override": []
        })).unwrap();
        let cpts = r_crs["points"].as_array().unwrap();
        let crs_ok = cpts.len() == 3 && cpts[0]["ch_km"].as_f64().unwrap() < 1.0
            && (cpts[2]["ch_km"].as_f64().unwrap() - r_crs["total_km"].as_f64().unwrap()).abs() < 1.0;
        ck!("异坐标系自绘点自动转换至线CRS", crs_ok,
            &format!("line_epsg={} pts_epsg=4326 首末里程={:.2}/{:.2}km", line_epsg,
                cpts[0]["ch_km"].as_f64().unwrap(), cpts[2]["ch_km"].as_f64().unwrap()));

        // export_shp 导出线+点并重读校验（同时验证 OGR_Fld_Destroy 不崩溃/不泄漏）
        let tmp_dir = std::env::temp_dir().join("ssm_v017_shp_test");
        let _ = std::fs::remove_dir_all(&tmp_dir);
        let _ = std::fs::create_dir_all(&tmp_dir);
        let shp_path = tmp_dir.join("test_pts.shp");
        let shp_str = shp_path.to_string_lossy().to_string();
        let exp_res = tauri::async_runtime::block_on(soil_section_studio::commands::export_shp(
            shp_str.clone(), "测试断面".to_string(),
            vec![(105.45, 25.05), (105.46, 25.15)],
            vec![(105.45, 25.05, "导出甲".to_string()), (105.46, 25.15, "导出乙".to_string())],
        ));
        let pts_shp = exp_res.as_ref().ok()
            .and_then(|v| v["files"].as_array())
            .and_then(|arr| arr.iter().filter_map(|x| x.as_str()).find(|s| s.contains("断面点")))
            .map(|s| s.to_string());
        let reload_n = if let Some(ref ps) = pts_shp {
            tauri::async_runtime::block_on(soil_section_studio::commands::vector_layers(ps.clone()))
                .ok().and_then(|v| v[0]["count"].as_i64()).unwrap_or(0)
        } else { 0 };
        ck!("export_shp 导出与重读闭环", exp_res.is_ok() && reload_n == 2,
            &format!("res={:?} file={:?} reload_count={}", exp_res.is_ok(), pts_shp, reload_n));
        let _ = std::fs::remove_dir_all(&tmp_dir);

        // 仅 DEM + 断面线（无土壤图、0 断面点）纯线海拔图自由编辑模式
        let saved_soil = st.soil_src.take();
        let saved_pts = st.custom_points.take();
        let r_free = compute_impl(&mut st, json!({
            "use_custom": true, "sample_interval_m": 100.0, "orientation": "high_left",
            "ve": null, "zones": [], "points_override": []
        }));
        st.soil_src = saved_soil;
        st.custom_points = saved_pts;
        let (free_ok, free_msg) = match r_free {
            Ok(v) => {
                let n_pt = v["points"].as_array().map(|a| a.len()).unwrap_or(99);
                let segs = v["segments"].as_array().cloned().unwrap_or_default();
                let n_st = v["stations"].as_array().map(|a| a.len()).unwrap_or(0);
                let ok = n_pt == 0 && segs.len() == 1 && n_st > 20
                    && segs[0]["x0_km"].as_f64().unwrap_or(-1.0).abs() < 1e-6
                    && (segs[0]["x1_km"].as_f64().unwrap_or(0.0) - v["total_km"].as_f64().unwrap_or(-1.0)).abs() < 1e-3;
                (ok, format!("pts={} segs={} stations={} total={:.2}km", n_pt, segs.len(), n_st, v["total_km"].as_f64().unwrap_or(0.0)))
            }
            Err(e) => (false, e),
        };
        ck!("仅DEM+断面线(无土壤图/0布点)自由模式出图", free_ok, &free_msg);
    }

    std::fs::write(fx_dir + r"\metas.json", serde_json::to_vec(&meta).unwrap()).unwrap();

    println!("\n===== 全功能自测: {}/{} PASS =====", pass, total);
    if pass != total { std::process::exit(1); }
}
