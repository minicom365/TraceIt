// [아키텍처 단계: v2 src/utils/mod.rs 헬퍼 모듈]
// 유니코드 궤적 가시화 렌더러 및 난이도 산정용 BGR 색상 테이블, k 범위 산정 헬퍼 모음.
// 추가적인 크레이트 의존성을 배제하기 위해 효율적인 패턴 매칭 매핑 헬퍼를 도입함.

pub mod color;
pub mod center;

use std::collections::HashMap;
use crate::core::board::Board;

pub fn get_palette_color(val: &str) -> Result<(u8, u8, u8), String> {
    if val.starts_with('C') {
        if let Ok(idx) = val[1..].parse::<usize>() {
            // 모든 C{idx}에 대해 oklch 지각 지형 색상생성기를 디폴트로 호출
            let col = crate::utils::color::get_procedural_color(
                idx,
                None,
                None,
                "oklch",
                "pastel",
                "wrap",
            );
            // col.values는 [L, C, H] 이고, oklch_to_rgb는 (r, g, b)를 반환
            let (r, g, b) = crate::utils::color::oklch_to_rgb(col.values[0], col.values[1], col.values[2]);
            return Ok((b, g, r)); // BGR 순서로 매핑 반환
        }
        return Err(format!("색상 인덱스 정수 파싱 실패: {}", val));
    }
    Err(format!("유효하지 않은 색상 코드 형식 (C로 시작해야 함): {}", val))
}

// 궤적 유니코드 매핑 헬퍼
fn get_path_char(
    curr_color: &str,
    r: usize,
    c: usize,
    grid: &[Vec<String>],
    endpoints: &HashMap<String, Vec<(usize, usize)>>,
) -> String {
    let rows = grid.len();
    let cols = grid[0].len();

    let has_left = c > 0 && grid[r][c - 1] == curr_color;
    let has_right = c < cols - 1 && grid[r][c + 1] == curr_color;
    let has_up = r > 0 && grid[r - 1][c] == curr_color;
    let has_down = r < rows - 1 && grid[r + 1][c] == curr_color;

    let mut is_endpoint = false;
    if let Some(pts) = endpoints.get(curr_color) {
        for &(ep_r, ep_c) in pts {
            if ep_r == r && ep_c == c {
                is_endpoint = true;
                break;
            }
        }
    }

    if is_endpoint {
        if curr_color.len() == 2 {
            if has_left {
                return format!("──{}", curr_color);
            } else if has_right {
                return format!("{}──", curr_color);
            } else {
                return format!(" {} ", curr_color);
            }
        } else if curr_color.len() == 3 {
            if has_left {
                return format!("─{}", curr_color);
            } else if has_right {
                return format!("{}─", curr_color);
            } else {
                return format!(" {}", curr_color);
            }
        }
        return format!(" {} ", curr_color);
    }

    if has_left && has_right && has_up && has_down {
        return "┼───".to_string();
    }
    if has_left && has_right && has_up {
        return "┴───".to_string();
    }
    if has_left && has_right && has_down {
        return "┬───".to_string();
    }
    if has_up && has_down && has_left {
        return "┤   ".to_string();
    }
    if has_up && has_down && has_right {
        return "├───".to_string();
    }
    if has_left && has_right {
        return "────".to_string();
    }
    if has_up && has_down {
        return " │  ".to_string();
    }
    if has_down && has_right {
        return " ┌──".to_string();
    }
    if has_down && has_left {
        return "─┐  ".to_string();
    }
    if has_up && has_right {
        return " └──".to_string();
    }
    if has_up && has_left {
        return "─┘  ".to_string();
    }

    "    ".to_string()
}

pub fn render_board_to_console(
    board: &Board,
    custom_color_map: Option<HashMap<String, (u8, u8, u8)>>,
) -> Result<String, String> {
    let mut lines = Vec::new();
    lines.push("[Integrated Puzzle & Solution Path]".to_string());

    for r in 0..board.height {
        let mut row_chars = Vec::new();
        for c in 0..board.width {
            let cell_val = &board.grid[r][c];
            if cell_val == "BG" {
                row_chars.push("    ".to_string());
            } else {
                let ep_map = board.endpoints_map();
                row_chars.push(get_path_char(cell_val, r, c, &board.grid, &ep_map));
            }
        }
        lines.push(row_chars.join(""));
    }

    lines.push("".to_string());
    lines.push("[Color Map]".to_string());

    // 격자에 존재하는 색상 추출 및 정렬
    let mut unique_colors: Vec<String> = Vec::new();
    for r in 0..board.height {
        for c in 0..board.width {
            let cell = &board.grid[r][c];
            if cell != "BG" && !unique_colors.contains(cell) {
                unique_colors.push(cell.clone());
            }
        }
    }
    unique_colors.sort_by_key(|c| {
        c[1..].parse::<usize>().unwrap_or(0)
    });

    for val in unique_colors {
        let rgb_str = if let Some(ref custom_map) = custom_color_map {
            if let Some(rgb) = custom_map.get(&val) {
                format!("RGB({}, {}, {})", rgb.0, rgb.1, rgb.2)
            } else {
                let bgr = get_palette_color(&val)?;
                format!("RGB({}, {}, {})", bgr.2, bgr.1, bgr.0)
            }
        } else {
            let bgr = get_palette_color(&val)?;
            format!("RGB({}, {}, {})", bgr.2, bgr.1, bgr.0)
        };
        lines.push(format!("  {:<3}: {}", val, rgb_str));
    }

    Ok(lines.join("\n"))
}
