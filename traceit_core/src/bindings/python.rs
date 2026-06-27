// [아키텍처 단계: v2 src/bindings/python.rs 풀 스택 바인딩 구현]
// 생성, 분석, 검증, 렌더 및 툴/유틸에 해당하는 모든 Rust 엔티티를 PyO3 모듈 함수로 노출함.
// 추가적으로 무한 색상 생성기(procedural_color) 및 순수 Rust 비전 센터추출기(analyze_symmetry)를 바인딩하여 
// OpenCV 의존성 없이 로컬 파이썬 런타임에서 작동하도록 완성함.

use pyo3::prelude::*;
use pyo3::wrap_pyfunction;
use std::collections::HashMap;
use crate::core::board::Board;
use crate::generator::{generate_flow_free_puzzle, calculate_difficulty_metrics, get_rational_k_bounds};
use crate::solver::FlowFreeSATSolver;
use crate::verifier::verify_board_integrity;
use crate::utils::render_board_to_console;
use crate::utils::color::get_procedural_color;
use crate::utils::center::analyze_symmetry;

#[pyfunction]
#[pyo3(name = "generate_puzzle")]
fn py_generate_puzzle(size: usize, min_k: usize, max_k: usize, seed: Option<u64>) -> PyResult<String> {
    match generate_flow_free_puzzle(size, min_k, max_k, seed) {
        Ok(board) => {
            serde_json::to_string(&board)
                .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))
        }
        Err(e) => Err(pyo3::exceptions::PyValueError::new_err(e)),
    }
}

#[pyfunction]
#[pyo3(name = "solve_puzzle")]
fn py_solve_puzzle(json_board: String) -> PyResult<String> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))?;

    let ep_map = board.endpoints_map();
    let solver = FlowFreeSATSolver::new(board.height, board.width, ep_map);
    let (grid_opt, _) = solver.solve().map_err(|e| pyo3::exceptions::PyValueError::new_err(e))?;
    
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
            .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))
    } else {
        Err(pyo3::exceptions::PyValueError::new_err("UNSAT: 주어진 보드의 해를 찾을 수 없습니다."))
    }
}

#[pyfunction]
#[pyo3(name = "analyze_puzzle")]
fn py_analyze_puzzle(json_board: String) -> PyResult<String> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))?;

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
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))
}

#[pyfunction]
#[pyo3(name = "verify_puzzle")]
fn py_verify_puzzle(json_board: String) -> PyResult<(bool, String)> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))?;

    match verify_board_integrity(&board) {
        Ok(_) => Ok((true, "".to_string())),
        Err(e) => Ok((false, e)),
    }
}

#[pyfunction]
#[pyo3(name = "render_puzzle")]
fn py_render_puzzle(json_board: String, custom_colors: Option<HashMap<String, (u8, u8, u8)>>) -> PyResult<String> {
    let board: Board = serde_json::from_str(&json_board)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))?;

    let rendered = render_board_to_console(&board, custom_colors)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e))?;
    Ok(rendered)
}

#[pyfunction]
#[pyo3(name = "get_k_bounds")]
fn py_get_k_bounds(r: usize, c: usize) -> PyResult<(usize, usize)> {
    let (k_min, k_max) = get_rational_k_bounds(r, c);
    Ok((k_min, k_max))
}

#[pyfunction]
#[pyo3(name = "get_procedural_color")]
fn py_get_procedural_color(
    index: usize,
    color_space: String,
    template: String,
    shift_mode: String,
    start_color: Option<Vec<f64>>,
    distance: Option<Vec<f64>>,
) -> PyResult<String> {
    let col = get_procedural_color(
        index,
        start_color,
        distance,
        &color_space,
        &template,
        &shift_mode,
    );
    serde_json::to_string(&col)
        .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string()))
}

#[pyfunction]
#[pyo3(name = "analyze_symmetry")]
fn py_analyze_symmetry(img: Vec<Vec<u8>>) -> PyResult<String> {
    match analyze_symmetry(&img) {
        Some(res) => serde_json::to_string(&res)
            .map_err(|e| pyo3::exceptions::PyValueError::new_err(e.to_string())),
        None => Err(pyo3::exceptions::PyValueError::new_err("대칭 컴포넌트 분석 실패: 유효한 이진 격자를 검출하지 못했습니다.")),
    }
}

#[pyfunction]
#[pyo3(name = "extract_landmark")]
fn py_extract_landmark(img: Vec<Vec<u8>>) -> PyResult<Option<((usize, usize), String, bool)>> {
    let res = crate::analyzer::extract_landmark_info(&img);
    Ok(res)
}

pub fn register_python_module(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(py_generate_puzzle, m)?)?;
    m.add_function(wrap_pyfunction!(py_solve_puzzle, m)?)?;
    m.add_function(wrap_pyfunction!(py_analyze_puzzle, m)?)?;
    m.add_function(wrap_pyfunction!(py_verify_puzzle, m)?)?;
    m.add_function(wrap_pyfunction!(py_render_puzzle, m)?)?;
    m.add_function(wrap_pyfunction!(py_get_k_bounds, m)?)?;
    m.add_function(wrap_pyfunction!(py_get_procedural_color, m)?)?;
    m.add_function(wrap_pyfunction!(py_analyze_symmetry, m)?)?;
    m.add_function(wrap_pyfunction!(py_extract_landmark, m)?)?;
    Ok(())
}
