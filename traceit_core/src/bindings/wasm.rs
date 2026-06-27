// [아키텍처 단계: v2 src/bindings/wasm.rs 풀 스택 바인딩 구현]
// SvelteKit 및 브라우저 JS/TS 런타임에서 호출 가능하도록 wasm_bindgen 특성 하위에 
// 생성, 분석, 검증, 렌더 및 툴/유틸(k 범위 도출) 전체 기능과 더불어,
// 수식 기반 무한 색상 생성기(get_procedural_color_wasm) 및 순수 Rust 비전 센터추출기(analyze_symmetry_wasm)를 노출함.

use crate::core::board::Board;
use crate::generator::{generate_flow_free_puzzle, calculate_difficulty_metrics, get_rational_k_bounds};
use crate::solver::FlowFreeSATSolver;
use crate::verifier::verify_board_integrity;
use crate::utils::render_board_to_console;
use crate::utils::color::get_procedural_color;
use crate::utils::center::analyze_symmetry;
use wasm_bindgen::prelude::*;
use std::collections::HashMap;

#[wasm_bindgen]
pub fn wasm_generate_puzzle(size: usize, min_k: usize, max_k: usize, seed_str: Option<String>) -> Result<String, JsValue> {
    let seed = seed_str.and_then(|s| s.parse::<u64>().ok());
    match generate_flow_free_puzzle(size, min_k, max_k, seed) {
        Ok(board) => {
            serde_json::to_string(&board)
                .map_err(|e| JsValue::from_str(&e.to_string()))
        }
        Err(e) => Err(JsValue::from_str(&e)),
    }
}

#[wasm_bindgen]
pub fn wasm_solve_puzzle(json_board: String) -> Result<String, JsValue> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    let ep_map = board.endpoints_map();
    let solver = FlowFreeSATSolver::new(board.height, board.width, ep_map);
    let (grid_opt, _) = solver.solve().map_err(|e| JsValue::from_str(&e))?;
    
    if let Some(solved_grid) = grid_opt {
        let solved_board = Board {
            seed: board.seed.clone(),
            width: board.width,
            height: board.height,
            obstacles: board.obstacles.clone(),
            bridges: board.bridges.clone(),
            warps: board.warps.clone(),
            endpoints: board.endpoints.clone(),
            grid: solved_grid,
            ncdi: board.ncdi,
            difficulty: board.difficulty.clone(),
            min_moves: board.min_moves,
            min_k: board.min_k,
            max_k: board.max_k,
        };
        serde_json::to_string(&solved_board)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    } else {
        Err(JsValue::from_str("UNSAT: 주어진 보드의 해를 찾을 수 없습니다."))
    }
}

#[wasm_bindgen]
pub fn wasm_analyze_puzzle(json_board: String) -> Result<String, JsValue> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    let ep_map = board.endpoints_map();
    let (raw_cdi, ncdi_corrected, ncdi_clipped) = calculate_difficulty_metrics(
        board.height,
        board.width,
        &ep_map,
        &board.grid,
    );

    let mut result = HashMap::new();
    result.insert("raw_cdi".to_string(), raw_cdi);
    result.insert("ncdi_corrected".to_string(), ncdi_corrected);
    result.insert("ncdi_clipped".to_string(), ncdi_clipped as f64);

    serde_json::to_string(&result)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_verify_puzzle(json_board: String) -> Result<bool, JsValue> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    match verify_board_integrity(&board) {
        Ok(_) => Ok(true),
        Err(e) => Err(JsValue::from_str(&e)),
    }
}

#[wasm_bindgen]
pub fn wasm_render_puzzle(json_board: String) -> Result<String, JsValue> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    let rendered = render_board_to_console(&board, None)
        .map_err(|e| JsValue::from_str(&e))?;
    Ok(rendered)
}

#[wasm_bindgen]
pub fn wasm_get_k_bounds(r: usize, c: usize) -> Result<Vec<usize>, JsValue> {
    let (k_min, k_max) = get_rational_k_bounds(r, c);
    Ok(vec![k_min, k_max])
}

#[wasm_bindgen]
pub fn wasm_get_procedural_color(
    index: usize,
    start_color: Option<Vec<f64>>,
    distance: Option<Vec<f64>>,
    color_space: String,
    template: String,
    shift_mode: String,
) -> Result<String, JsValue> {
    let col = get_procedural_color(
        index,
        start_color,
        distance,
        &color_space,
        &template,
        &shift_mode,
    );
    serde_json::to_string(&col)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn wasm_analyze_symmetry(json_img_grid: String) -> Result<String, JsValue> {
    let img: Vec<Vec<u8>> = serde_json::from_str(&json_img_grid)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    match analyze_symmetry(&img) {
        Some(res) => serde_json::to_string(&res)
            .map_err(|e| JsValue::from_str(&e.to_string())),
        None => Err(JsValue::from_str("대칭 컴포넌트 분석 실패: 유효한 이진 격자를 검출하지 못했습니다.")),
    }
}

#[wasm_bindgen]
pub fn wasm_extract_landmark(json_img_grid: String) -> Result<String, JsValue> {
    let img: Vec<Vec<u8>> = serde_json::from_str(&json_img_grid)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;

    let res = crate::analyzer::extract_landmark_info(&img);
    serde_json::to_string(&res)
        .map_err(|e| JsValue::from_str(&e.to_string()))
}
