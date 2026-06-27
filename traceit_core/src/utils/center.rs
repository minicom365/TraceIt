// [아키텍처 단계: v2 src/utils/center.rs Pure Rust 이미지 비전 센터추출기 포팅]
// OpenCV 종속성(C++ SDK 링킹)을 완전히 제거하여 웹 브라우저/WASM 타겟에서도 
// 100% 독립 실행 가능한 고성능 2D 이진 격자 대칭성 및 연결성 비전 분석 엔진 구현.

use serde::{Serialize, Deserialize};
use std::collections::{HashMap, VecDeque};

#[derive(Serialize, Deserialize, Clone)]
pub struct SymmetryAnalysisResult {
    pub bbox: (usize, usize, usize, usize), // x_min, y_min, bw, bh
    pub center: (usize, usize),            // exactCX, exactCY
    pub optimal_r: usize,
    pub optimal_axis: String,
    pub scores: HashMap<String, f64>,
    pub flow_angles: Vec<i32>,
    pub shape_type: String,
    pub is_connected: bool,
}

// 8방향 연결 요소(Connected Components) 꼬리표 붙이기 알고리즘 구현
fn get_largest_center_component(
    img: &[Vec<u8>],
) -> Option<(Vec<Vec<u8>>, (usize, usize, usize, usize), (f64, f64))> {
    let h = img.len();
    let w = img[0].len();
    let mut labels = vec![vec![0; w]; h];
    let mut label_count = 0;
    
    let mut stats = HashMap::new(); // label -> (area, sum_x, sum_y, x_min, y_min, x_max, y_max)

    for r in 0..h {
        for c in 0..w {
            if img[r][c] > 0 && labels[r][c] == 0 {
                label_count += 1;
                let curr_label = label_count;
                
                let mut queue = VecDeque::new();
                queue.push_back((r, c));
                labels[r][c] = curr_label;
                
                let mut area = 0;
                let mut sum_x = 0;
                let mut sum_y = 0;
                let mut x_min = c;
                let mut y_min = r;
                let mut x_max = c;
                let mut y_max = r;

                while let Some((curr_r, curr_c)) = queue.pop_front() {
                    area += 1;
                    sum_x += curr_c;
                    sum_y += curr_r;
                    x_min = x_min.min(curr_c);
                    y_min = y_min.min(curr_r);
                    x_max = x_max.max(curr_c);
                    y_max = y_max.max(curr_r);

                    for &(dr, dc) in &[
                        (-1, -1), (-1, 0), (-1, 1),
                        (0, -1),           (0, 1),
                        (1, -1),  (1, 0),  (1, 1)
                    ] {
                        let nr = curr_r as i32 + dr;
                        let nc = curr_c as i32 + dc;
                        if nr >= 0 && nr < h as i32 && nc >= 0 && nc < w as i32 {
                            let nr = nr as usize;
                            let nc = nc as usize;
                            if img[nr][nc] > 0 && labels[nr][nc] == 0 {
                                labels[nr][nc] = curr_label;
                                queue.push_back((nr, nc));
                            }
                        }
                    }
                }
                
                stats.insert(curr_label, (area, sum_x, sum_y, x_min, y_min, x_max, y_max));
            }
        }
    }

    if label_count == 0 {
        return None;
    }

    // 중앙(w/2, h/2)에 가장 가까우면서 면적 30 이상인 컴포넌트 선별
    let center_x = w as f64 / 2.0;
    let center_y = h as f64 / 2.0;
    let mut best_label = 0;
    let mut min_dist = f64::MAX;

    for (lbl, &(area, sum_x, sum_y, _, _, _, _)) in &stats {
        if area < 30 {
            continue;
        }
        let cx = sum_x as f64 / area as f64;
        let cy = sum_y as f64 / area as f64;
        let dist = ((cx - center_x).powi(2) + (cy - center_y).powi(2)).sqrt();
        if dist < min_dist {
            min_dist = dist;
            best_label = *lbl;
        }
    }

    if best_label == 0 {
        // 면적 30 이상인 것이 없으면 전체 중 최장 컴포넌트 리턴
        let mut max_area = 0;
        for (lbl, &(area, _, _, _, _, _, _)) in &stats {
            if area > max_area {
                max_area = area;
                best_label = *lbl;
            }
        }
    }

    if best_label == 0 {
        return None;
    }

    let (area, sum_x, sum_y, x_min, y_min, x_max, y_max) = stats[&best_label];
    let centroid = (sum_x as f64 / area as f64, sum_y as f64 / area as f64);
    
    let mut mask = vec![vec![0; w]; h];
    for r in 0..h {
        for c in 0..w {
            if labels[r][c] == best_label {
                mask[r][c] = 255;
            }
        }
    }
    
    let bbox = (x_min, y_min, x_max - x_min + 1, y_max - y_min + 1);
    Some((mask, bbox, centroid))
}

// 3x3 모폴로지 Erosion (침식)
fn morph_erode(img: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let h = img.len();
    let w = img[0].len();
    let mut out = vec![vec![0; w]; h];
    for r in 1..(h - 1) {
        for c in 1..(w - 1) {
            let mut all_match = true;
            for dr in -1..=1 {
                for dc in -1..=1 {
                    if img[(r as i32 + dr) as usize][(c as i32 + dc) as usize] == 0 {
                        all_match = false;
                        break;
                    }
                }
                if !all_match { break; }
            }
            if all_match {
                out[r][c] = 255;
            }
        }
    }
    out
}

// 3x3 모폴로지 Dilation (팽창)
fn morph_dilate(img: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let h = img.len();
    let w = img[0].len();
    let mut out = vec![vec![0; w]; h];
    for r in 0..h {
        for c in 0..w {
            if img[r][c] > 0 {
                for dr in -1..=1 {
                    for dc in -1..=1 {
                        let nr = r as i32 + dr;
                        let nc = c as i32 + dc;
                        if nr >= 0 && nr < h as i32 && nc >= 0 && nc < w as i32 {
                            out[nr as usize][nc as usize] = 255;
                        }
                    }
                }
            }
        }
    }
    out
}

// BFS 기반 픽셀 연속성 검증
fn verify_flow_connectivity_pixel(
    mask: &[Vec<u8>],
    start_pt: (usize, usize),
    end_pt: (usize, usize),
) -> bool {
    let h = mask.len();
    let w = mask[0].len();

    let get_closest_valid_pixel = |pt: (usize, usize)| -> Option<(usize, usize)> {
        let mut min_d = f64::MAX;
        let mut closest = None;
        for r in 0..h {
            for c in 0..w {
                if mask[r][c] > 0 {
                    let d = ((c as f64 - pt.0 as f64).powi(2) + (r as f64 - pt.1 as f64).powi(2)).sqrt();
                    if d < min_d {
                        min_d = d;
                        closest = Some((c, r));
                    }
                }
            }
        }
        closest
    };

    let s_pixel = match get_closest_valid_pixel(start_pt) {
        Some(p) => p,
        None => return false,
    };
    let e_pixel = match get_closest_valid_pixel(end_pt) {
        Some(p) => p,
        None => return false,
    };

    let mut queue = VecDeque::new();
    let mut visited = vec![vec![false; w]; h];
    
    queue.push_back(s_pixel);
    visited[s_pixel.1][s_pixel.0] = true;

    while let Some((cx, cy)) = queue.pop_front() {
        if cx == e_pixel.0 && cy == e_pixel.1 {
            return true;
        }
        for &(dx, dy) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let nx = cx as i32 + dx;
            let ny = cy as i32 + dy;
            if nx >= 0 && nx < w as i32 && ny >= 0 && ny < h as i32 {
                let nx = nx as usize;
                let ny = ny as usize;
                if mask[ny][nx] > 0 && !visited[ny][nx] {
                    visited[ny][nx] = true;
                    queue.push_back((nx, ny));
                }
            }
        }
    }
    
    false
}

pub fn analyze_symmetry(img: &[Vec<u8>]) -> Option<SymmetryAnalysisResult> {
    let h = img.len();
    let w = img[0].len();

    // 1. 컴포넌트 검출 및 필터링
    let (pure_mask, _, _) = get_largest_center_component(img)?;

    // 3x3 MORPH_OPEN / MORPH_CLOSE 연산 수행
    let opened = morph_dilate(&morph_erode(&pure_mask));
    let refined_mask = morph_erode(&morph_dilate(&opened));

    // 바운딩 박스 재스캔
    let mut x_min = w;
    let mut y_min = h;
    let mut x_max = 0;
    let mut y_max = 0;
    let mut has_points = false;

    for r in 0..h {
        for c in 0..w {
            if refined_mask[r][c] > 0 {
                x_min = x_min.min(c);
                y_min = y_min.min(r);
                x_max = x_max.max(c);
                y_max = y_max.max(r);
                has_points = true;
            }
        }
    }

    if !has_points {
        return None;
    }

    let bw = x_max - x_min + 1;
    let bh = y_max - y_min + 1;

    // 2. 경계 스트림 분석
    let mut top_pixels = Vec::new();
    let mut bottom_pixels = Vec::new();
    let mut left_pixels = Vec::new();
    let mut right_pixels = Vec::new();

    for c in 0..w {
        if refined_mask[0][c] > 0 { top_pixels.push(c); }
        if refined_mask[h - 1][c] > 0 { bottom_pixels.push(c); }
    }
    for r in 0..h {
        if refined_mask[r][0] > 0 { left_pixels.push(r); }
        if refined_mask[r][w - 1] > 0 { right_pixels.push(r); }
    }

    let mut align_centers = HashMap::new();
    let mut stroke_widths = Vec::new();

    if !top_pixels.is_empty() {
        align_centers.insert("top".to_string(), (top_pixels[0] + top_pixels[top_pixels.len() - 1]) as f64 / 2.0);
        stroke_widths.push(top_pixels[top_pixels.len() - 1] - top_pixels[0] + 1);
    }
    if !bottom_pixels.is_empty() {
        align_centers.insert("bottom".to_string(), (bottom_pixels[0] + bottom_pixels[bottom_pixels.len() - 1]) as f64 / 2.0);
        stroke_widths.push(bottom_pixels[bottom_pixels.len() - 1] - bottom_pixels[0] + 1);
    }
    if !left_pixels.is_empty() {
        align_centers.insert("left".to_string(), (left_pixels[0] + left_pixels[left_pixels.len() - 1]) as f64 / 2.0);
        stroke_widths.push(left_pixels[left_pixels.len() - 1] - left_pixels[0] + 1);
    }
    if !right_pixels.is_empty() {
        align_centers.insert("right".to_string(), (right_pixels[0] + right_pixels[right_pixels.len() - 1]) as f64 / 2.0);
        stroke_widths.push(right_pixels[right_pixels.len() - 1] - right_pixels[0] + 1);
    }

    let active_edges: Vec<String> = align_centers.keys().cloned().collect();
    
    // 3. 형상 판별
    let shape_type = if active_edges.len() == 1 {
        "endpoint".to_string()
    } else if active_edges.len() >= 2 {
        if (align_centers.contains_key("top") && align_centers.contains_key("bottom"))
            || (align_centers.contains_key("left") && align_centers.contains_key("right")) {
            "straight".to_string()
        } else {
            "corner".to_string()
        }
    } else {
        "straight".to_string()
    };

    let w_est = if !stroke_widths.is_empty() {
        let sum: usize = stroke_widths.iter().sum();
        sum / stroke_widths.len()
    } else {
        32
    };

    let mut exact_cx = w / 2;
    let mut exact_cy = h / 2;
    let mut max_r = 0;
    let mut start_pt = (0, 0);
    let mut end_pt = (0, 0);

    if shape_type == "straight" {
        if align_centers.contains_key("top") && align_centers.contains_key("bottom") {
            exact_cx = ((align_centers["top"] + align_centers["bottom"]) / 2.0).round() as usize;
            exact_cy = (y_min as f64 + bh as f64 / 2.0).round() as usize;
            start_pt = (exact_cx, 0);
            end_pt = (exact_cx, h - 1);
        } else if align_centers.contains_key("left") && align_centers.contains_key("right") {
            exact_cy = ((align_centers["left"] + align_centers["right"]) / 2.0).round() as usize;
            exact_cx = (x_min as f64 + bw as f64 / 2.0).round() as usize;
            start_pt = (0, exact_cy);
            end_pt = (w - 1, exact_cy);
        }
        let term1 = exact_cx.saturating_sub(x_min);
        let term2 = x_max.saturating_sub(exact_cx);
        let term3 = exact_cy.saturating_sub(y_min);
        let term4 = y_max.saturating_sub(exact_cy);
        max_r = term1.min(term2).min(term3).min(term4);
    } else if shape_type == "corner" {
        let vert_edge = if align_centers.contains_key("top") { "top" } else { "bottom" };
        let horiz_edge = if align_centers.contains_key("left") { "left" } else { "right" };
        let vert_axis = align_centers.get(vert_edge).cloned().unwrap_or(w as f64 / 2.0);
        let horiz_axis = align_centers.get(horiz_edge).cloned().unwrap_or(h as f64 / 2.0);

        exact_cx = vert_axis.round() as usize;
        exact_cy = horiz_axis.round() as usize;

        start_pt = (exact_cx, if vert_edge == "top" { 0 } else { h - 1 });
        end_pt = (if horiz_edge == "left" { 0 } else { w - 1 }, exact_cy);

        let len_v = if vert_edge == "bottom" { y_max.saturating_sub(exact_cy) } else { exact_cy.saturating_sub(y_min) };
        let len_h = if horiz_edge == "right" { x_max.saturating_sub(exact_cx) } else { exact_cx.saturating_sub(x_min) };
        
        let terms = vec![len_v, len_h, exact_cx, w.saturating_sub(exact_cx), exact_cy, h.saturating_sub(exact_cy)];
        max_r = *terms.iter().min().unwrap_or(&0);
    } else if shape_type == "endpoint" {
        let active_edge = if !active_edges.is_empty() { &active_edges[0] } else { "left" };
        if active_edge == "left" || active_edge == "right" {
            exact_cy = ((y_min + y_max) as f64 / 2.0).round() as usize;
            let r_est = (y_max as f64 - y_min as f64) / 2.0;
            exact_cx = if active_edge == "left" {
                (x_max as f64 - r_est).round() as usize
            } else {
                (x_min as f64 + r_est).round() as usize
            };
            start_pt = (if active_edge == "left" { 0 } else { w - 1 }, exact_cy);
        } else {
            exact_cx = ((x_min + x_max) as f64 / 2.0).round() as usize;
            let r_est = (x_max as f64 - x_min as f64) / 2.0;
            exact_cy = if active_edge == "top" {
                (y_max as f64 - r_est).round() as usize
            } else {
                (y_min as f64 + r_est).round() as usize
            };
            start_pt = (exact_cx, if active_edge == "top" { 0 } else { h - 1 });
        }
        end_pt = (exact_cx, exact_cy);
        let terms = vec![exact_cx.saturating_sub(x_min), x_max.saturating_sub(exact_cx), exact_cy.saturating_sub(y_min), y_max.saturating_sub(exact_cy)];
        max_r = *terms.iter().min().unwrap_or(&0);
    }

    let is_connected = verify_flow_connectivity_pixel(&refined_mask, start_pt, end_pt);

    let mut optimal_r = 4.max(w_est / 2);
    let mut optimal_scores = HashMap::new();
    optimal_scores.insert("H".to_string(), 100.0);
    optimal_scores.insert("V".to_string(), 100.0);
    optimal_scores.insert("D1".to_string(), 100.0);
    optimal_scores.insert("D2".to_string(), 100.0);

    let mut optimal_axis = if shape_type == "straight" { "H".to_string() } else { "D1".to_string() };

    if is_connected {
        if shape_type == "endpoint" {
            let active_edge = if !active_edges.is_empty() { &active_edges[0] } else { "left" };
            let mut r_est = if active_edge == "left" || active_edge == "right" {
                (y_max as f64 - y_min as f64) / 2.0
            } else {
                (x_max as f64 - x_min as f64) / 2.0
            };
            r_est = f64::max(4.0, r_est);
            optimal_r = r_est.round() as usize;

            let y_start = exact_cy.saturating_sub(optimal_r);
            let y_end = (exact_cy + optimal_r).min(h);
            let x_start = exact_cx.saturating_sub(optimal_r);
            let x_end = (exact_cx + optimal_r).min(w);

            let mut size = optimal_r * 2;
            if size == 0 { size = 1; }
            let mut crop = vec![vec![0u8; size]; size];
            for r in y_start..y_end {
                for c in x_start..x_end {
                    let out_r = r - y_start;
                    let out_c = c - x_start;
                    if out_r < size && out_c < size {
                        crop[out_r][out_c] = refined_mask[r][c];
                    }
                }
            }

            // 가로 및 세로 대칭도 에러율 계산
            let mut diff_h = 0;
            let mut diff_v = 0;
            let mut total_pixels = 0;
            for r in 0..size {
                for c in 0..size {
                    let p = crop[r][c] > 0;
                    let flip_h = crop[size - 1 - r][c] > 0;
                    let flip_v = crop[r][size - 1 - c] > 0;
                    if p != flip_h { diff_h += 1; }
                    if p != flip_v { diff_v += 1; }
                    total_pixels += 1;
                }
            }

            let factor = total_pixels as f64;
            optimal_scores.insert("H".to_string(), (diff_h as f64 / factor) * 100.0);
            optimal_scores.insert("V".to_string(), (diff_v as f64 / factor) * 100.0);
            optimal_axis = if active_edge == "left" || active_edge == "right" { "H".to_string() } else { "V".to_string() };

        } else {
            let threshold = 12.0;
            let start_r = w_est / 2;
            for r in start_r..=max_r {
                let size = r * 2;
                if exact_cy < r || exact_cy + r > h || exact_cx < r || exact_cx + r > w {
                    break;
                }
                
                let mut crop = vec![vec![0u8; size]; size];
                for cy_idx in 0..size {
                    for cx_idx in 0..size {
                        crop[cy_idx][cx_idx] = refined_mask[exact_cy - r + cy_idx][exact_cx - r + cx_idx];
                    }
                }

                // 대칭 비교
                let mut diff_h = 0;
                let mut diff_v = 0;
                let mut diff_d = 0;
                let mut diff_ad = 0;
                for cy_idx in 0..size {
                    for cx_idx in 0..size {
                        let p = crop[cy_idx][cx_idx] > 0;
                        let flip_h = crop[size - 1 - cy_idx][cx_idx] > 0;
                        let flip_v = crop[cy_idx][size - 1 - cx_idx] > 0;
                        let flip_d = crop[cx_idx][cy_idx] > 0;
                        let flip_ad = crop[size - 1 - cx_idx][size - 1 - cy_idx] > 0;

                        if p != flip_h { diff_h += 1; }
                        if p != flip_v { diff_v += 1; }
                        if p != flip_d { diff_d += 1; }
                        if p != flip_ad { diff_ad += 1; }
                    }
                }

                let total = (size * size) as f64;
                let mut scores = HashMap::new();
                if shape_type == "straight" {
                    scores.insert("H".to_string(), (diff_h as f64 / total) * 100.0);
                    scores.insert("V".to_string(), (diff_v as f64 / total) * 100.0);
                    scores.insert("D1".to_string(), 100.0);
                    scores.insert("D2".to_string(), 100.0);
                } else {
                    scores.insert("H".to_string(), 100.0);
                    scores.insert("V".to_string(), 100.0);
                    scores.insert("D1".to_string(), (diff_d as f64 / total) * 100.0);
                    scores.insert("D2".to_string(), (diff_ad as f64 / total) * 100.0);
                }

                let mut min_val = 100.0;
                let mut best_axis_key = "D1".to_string();
                for (k, &val) in &scores {
                    if val < min_val {
                        min_val = val;
                        best_axis_key = k.clone();
                    }
                }

                if min_val < threshold {
                    optimal_r = r;
                    optimal_scores = scores;
                    optimal_axis = best_axis_key;
                } else {
                    break;
                }
            }
        }
    } else {
        optimal_axis = "FAIL".to_string();
    }

    let edge_angle_map: HashMap<String, i32> = [
        ("right".to_string(), 0),
        ("bottom".to_string(), 90),
        ("left".to_string(), 180),
        ("top".to_string(), 270)
    ].iter().cloned().collect();

    let flow_angles: Vec<i32> = active_edges
        .iter()
        .map(|e| edge_angle_map[e])
        .collect();

    Some(SymmetryAnalysisResult {
        bbox: (x_min, y_min, bw, bh),
        center: (exact_cx, exact_cy),
        optimal_r,
        optimal_axis,
        scores: optimal_scores,
        flow_angles,
        shape_type,
        is_connected,
    })
}
