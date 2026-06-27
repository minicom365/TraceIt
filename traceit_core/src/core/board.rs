// [아키텍처 단계: v2 src/core/board.rs 통합 Board 모델 구현]
// DB와 Rust 간 무변환 직렬화를 달성하기 위해 2차원 좌표계와 특수 셀 필드를 통합 공식 내장함.

use serde::{Serialize, Deserialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedWarp {
    pub id: usize,
    pub cell_a: (usize, usize), // (y, x) 2차원 좌표
    pub cell_b: (usize, usize), // (y, x) 2차원 좌표
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedEndpoint {
    pub color_id: usize,
    pub color: String,
    pub start: (usize, usize),  // (y, x) 2차원 좌표
    pub end: (usize, usize),    // (y, x) 2차원 좌표
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Board {
    pub seed: String,
    pub width: usize,
    pub height: usize,
    pub obstacles: Vec<(usize, usize)>, // (y, x) 장애물 리스트
    pub bridges: Vec<(usize, usize)>,   // (y, x) 다리 리스트
    pub warps: Vec<UnifiedWarp>,
    pub endpoints: Vec<UnifiedEndpoint>,
    pub grid: Vec<Vec<String>>,
    pub ncdi: i32,
    pub difficulty: String,
    pub min_moves: usize,
    pub min_k: usize, // 생성 시 최소 색상수
    pub max_k: usize, // 생성 시 최대 색상수
}

impl Board {
    pub fn new(width: usize, height: usize) -> Self {
        Board {
            seed: String::new(),
            width,
            height,
            obstacles: Vec::new(),
            bridges: Vec::new(),
            warps: Vec::new(),
            endpoints: Vec::new(),
            grid: vec![vec!["BG".to_string(); width]; height],
            ncdi: 0,
            difficulty: "easy".to_string(),
            min_moves: 0,
            min_k: 0,
            max_k: 0,
        }
    }

    pub fn endpoints_map(&self) -> std::collections::HashMap<String, Vec<(usize, usize)>> {
        let mut map = std::collections::HashMap::new();
        for ep in &self.endpoints {
            map.insert(ep.color.clone(), vec![ep.start, ep.end]);
        }
        map
    }
}
