// [아키텍처 단계: v2 src/verifier/mod.rs 위상 정합성 검증 구현]
// Flow Free 위상 정합성 6대 원칙(빈칸 금지, 4-connectivity, 분기 금지, 고립 금지, 단선 금지, 단일 BFS 연결성)을 
// 러스트의 HashSet 및 BFS 구조로 초고속 전수 검증하는 모듈.

use std::collections::{HashMap, HashSet, VecDeque};
use crate::core::board::Board;

pub fn verify_board_integrity(board: &Board) -> Result<(), String> {
    let r = board.height;
    let c = board.width;
    let grid = &board.grid;

    // 1. 빈 칸 금지
    for gr in 0..r {
        for gc in 0..c {
            if grid[gr][gc] == "BG" {
                return Err(format!("빈칸 검출 ({},{})", gr, gc));
            }
        }
    }

    // 색상별 셀 위치 그룹화
    let mut color_map: HashMap<String, Vec<(usize, usize)>> = HashMap::new();
    for gr in 0..r {
        for gc in 0..c {
            let val = &grid[gr][gc];
            color_map.entry(val.clone()).or_insert_with(Vec::new).push((gr, gc));
        }
    }

    for (clr, cells) in &color_map {
        let mut endpoints = 0;
        let cell_set: HashSet<(usize, usize)> = cells.iter().cloned().collect();
        
        for &(gr, gc) in cells {
            let mut nbr = 0;
            for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                let nr = (gr as i32) + dr;
                let nc = (gc as i32) + dc;
                if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                    if cell_set.contains(&(nr as usize, nc as usize)) {
                        nbr += 1;
                    }
                }
            }

            // 3. 분기 금지
            if nbr > 2 {
                return Err(format!("{} 분기 검출 ({},{})", clr, gr, gc));
            }
            // 4. 고립점 금지
            if nbr == 0 && cells.len() > 1 {
                return Err(format!("{} 고립점 검출 ({},{})", clr, gr, gc));
            }
            if nbr == 1 {
                endpoints += 1;
            }
        }

        // 5. 끝점 조건 검증
        if endpoints != 2 {
            return Err(format!("{} 끝점 수 오류: {}개 검출 (루프 또는 분할 단선)", clr, endpoints));
        }

        // 6. BFS 연결성 검증
        let start = cells[0];
        let mut visited = HashSet::new();
        visited.insert(start);
        
        let mut queue = VecDeque::new();
        queue.push_back(start);

        while let Some(curr) = queue.pop_front() {
            let (curr_r, curr_c) = curr;
            for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                let nr = (curr_r as i32) + dr;
                let nc = (curr_c as i32) + dc;
                if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                    let nb = (nr as usize, nc as usize);
                    if cell_set.contains(&nb) && !visited.contains(&nb) {
                        visited.insert(nb);
                        queue.push_back(nb);
                    }
                }
            }
        }

        if visited.len() != cells.len() {
            return Err(format!("{} 비연결성 단선 검출", clr));
        }
    }

    Ok(())
}
