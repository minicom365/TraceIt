// [아키텍처 단계: v2 src/solver/mod.rs Pure Rust SAT 구현]
// varisat 크레이트의 Var 및 Lit 바인딩을 활용해 Edge-less Cell-based CNF 제약식을 조립하고, 
// 고립 subloop 감지 및 Lazy Clause 주입을 통한 Unique Solution 검증 루프를 완벽히 구현함.

use std::collections::{HashMap, HashSet, VecDeque};
use std::time::Instant;
use std::ops::Not;
use varisat::{Solver, Lit, ExtendFormula};

pub struct FlowFreeSATSolver {
    r: usize,
    c: usize,
    colors: Vec<String>,
    endpoints: HashMap<String, Vec<(usize, usize)>>,
}

impl FlowFreeSATSolver {
    pub fn new(r: usize, c: usize, endpoints: HashMap<String, Vec<(usize, usize)>>) -> Self {
        let mut colors: Vec<String> = endpoints.keys().cloned().collect();
        colors.sort();
        FlowFreeSATSolver {
            r,
            c,
            colors,
            endpoints,
        }
    }

    // 1-based i, j, k에 대한 변수 인덱싱 맵핑 (1 <= i <= r, 1 <= j <= c, 1 <= k <= k_num)
    fn _var_idx(&self, i: usize, j: usize, k: usize) -> usize {
        (i - 1) * self.c * self.colors.len() + (j - 1) * self.colors.len() + k
    }

    pub fn solve(&self) -> Result<(Option<Vec<Vec<String>>>, f64), String> {
        let start_time = Instant::now();
        let mut banned_loops: Vec<Vec<(usize, usize, String)>> = Vec::new();
        let max_iters = 1000;
        
        let mut first_solution: Option<Vec<Vec<String>>> = None;
        for _iteration in 0..max_iters {
            let grid_opt = self._solve_sat(&banned_loops)?;
            if grid_opt.is_none() {
                return Ok((None, start_time.elapsed().as_secs_f64()));
            }
            
            let grid_val = grid_opt.unwrap();
            let loops_found = self._detect_isolated_subloops(&grid_val);
            if loops_found.is_empty() {
                first_solution = Some(grid_val);
                break;
            }
            
            for subloop in loops_found {
                banned_loops.push(subloop);
            }
        }

        if first_solution.is_none() {
            return Ok((None, start_time.elapsed().as_secs_f64()));
        }

        let first_sol_val = first_solution.unwrap();

        // [유일해성 검증] 첫 번째 해를 강제 차단하여 대안 해가 존재하지 않는지 검증
        let mut block_clause = Vec::new();
        for r_idx in 0..self.r {
            for c_idx in 0..self.c {
                let clr = &first_sol_val[r_idx][c_idx];
                if clr != "BG" {
                    block_clause.push((r_idx, c_idx, clr.clone()));
                }
            }
        }

        let mut second_banned_loops = banned_loops.clone();
        second_banned_loops.push(block_clause);
        let mut second_solution: Option<Vec<Vec<String>>> = None;

        for _iteration in 0..max_iters {
            let grid_opt2 = self._solve_sat(&second_banned_loops)?;
            if grid_opt2.is_none() {
                break;
            }
            
            let grid_val = grid_opt2.unwrap();
            let loops_found = self._detect_isolated_subloops(&grid_val);
            if loops_found.is_empty() {
                second_solution = Some(grid_val);
                break;
            }
            
            for subloop in loops_found {
                second_banned_loops.push(subloop);
            }
        }

        if second_solution.is_some() {
            // 다중 해가 존재하므로 유일해 기각
            return Ok((None, start_time.elapsed().as_secs_f64()));
        }

        Ok((Some(first_sol_val), start_time.elapsed().as_secs_f64()))
    }

    fn _solve_sat(&self, banned_loops: &[Vec<(usize, usize, String)>]) -> Result<Option<Vec<Vec<String>>>, String> {
        let mut solver = Solver::new();
        let k_num = self.colors.len();
        
        let color_vars_count = self.r * self.c * k_num;
        let edge_h_count = self.r * (self.c - 1) * k_num;
        let edge_v_count = (self.r - 1) * self.c * k_num;
        let total_vars = color_vars_count + edge_h_count + edge_v_count;
        
        let mut vars = Vec::new();
        for _ in 0..total_vars {
            vars.push(solver.new_var());
        }

        let get_color_lit = |r: usize, c: usize, k: usize, positive: bool| -> Lit {
            let idx = r * self.c * k_num + c * k_num + k;
            Lit::from_var(vars[idx], positive)
        };

        let get_edge_h_lit = |r: usize, c: usize, k: usize, positive: bool| -> Lit {
            let idx = color_vars_count + r * (self.c - 1) * k_num + c * k_num + k;
            Lit::from_var(vars[idx], positive)
        };

        let get_edge_v_lit = |r: usize, c: usize, k: usize, positive: bool| -> Lit {
            let idx = color_vars_count + edge_h_count + r * self.c * k_num + c * k_num + k;
            Lit::from_var(vars[idx], positive)
        };

        let get_incident_edges = |r: usize, c: usize, k: usize| -> Vec<Lit> {
            let mut edges = Vec::new();
            if c > 0 {
                edges.push(get_edge_h_lit(r, c - 1, k, true));
            }
            if c < self.c - 1 {
                edges.push(get_edge_h_lit(r, c, k, true));
            }
            if r > 0 {
                edges.push(get_edge_v_lit(r - 1, c, k, true));
            }
            if r < self.r - 1 {
                edges.push(get_edge_v_lit(r, c, k, true));
            }
            edges
        };

        // 1. 셀 당 최소 하나의 색상 할당 (At-Least-One)
        for r in 0..self.r {
            for c in 0..self.c {
                let mut clause = Vec::new();
                for k in 0..k_num {
                    clause.push(get_color_lit(r, c, k, true));
                }
                solver.add_clause(&clause);
            }
        }

        // 2. 셀 당 최대 하나의 색상 할당 (At-Most-One)
        for r in 0..self.r {
            for c in 0..self.c {
                for k1 in 0..k_num {
                    for k2 in (k1 + 1)..k_num {
                        solver.add_clause(&[
                            get_color_lit(r, c, k1, false),
                            get_color_lit(r, c, k2, false),
                        ]);
                    }
                }
            }
        }

        // 3. 고정 끝점(Endpoints) 제약식
        for (k, color_key) in self.colors.iter().enumerate() {
            if let Some(pts) = self.endpoints.get(color_key) {
                for &(pr, pc) in pts {
                    solver.add_clause(&[get_color_lit(pr, pc, k, true)]);
                }
            }
        }

        // 4. Edge-Color 일치성 제약식
        for r in 0..self.r {
            for c in 0..(self.c - 1) {
                for k in 0..k_num {
                    let edge_lit_neg = get_edge_h_lit(r, c, k, false);
                    solver.add_clause(&[edge_lit_neg, get_color_lit(r, c, k, true)]);
                    solver.add_clause(&[edge_lit_neg, get_color_lit(r, c + 1, k, true)]);
                }
            }
        }
        for r in 0..(self.r - 1) {
            for c in 0..self.c {
                for k in 0..k_num {
                    let edge_lit_neg = get_edge_v_lit(r, c, k, false);
                    solver.add_clause(&[edge_lit_neg, get_color_lit(r, c, k, true)]);
                    solver.add_clause(&[edge_lit_neg, get_color_lit(r + 1, c, k, true)]);
                }
            }
        }

        // 5. 인접성(Flow Continuity) 제약식
        for r in 0..self.r {
            for c in 0..self.c {
                for k in 0..k_num {
                    let nbr_lits = get_incident_edges(r, c, k);
                    let n_len = nbr_lits.len();
                    
                    let mut is_ep = false;
                    let color_key = &self.colors[k];
                    if let Some(pts) = self.endpoints.get(color_key) {
                        for &(pr, pc) in pts {
                            if pr == r && pc == c {
                                is_ep = true;
                                break;
                            }
                        }
                    }

                    let curr_color_lit_neg = get_color_lit(r, c, k, false);

                    if is_ep {
                        // 끝점 조건: 이웃 에지 중 정확히 1개만 활성화
                        let mut clause = vec![curr_color_lit_neg];
                        for &nl in &nbr_lits {
                            clause.push(nl);
                        }
                        solver.add_clause(&clause);

                        for idx1 in 0..n_len {
                            for idx2 in (idx1 + 1)..n_len {
                                solver.add_clause(&[
                                    curr_color_lit_neg,
                                    nbr_lits[idx1].not(),
                                    nbr_lits[idx2].not(),
                                ]);
                            }
                        }
                    } else {
                        // 일반 셀 조건: 활성화 시 이웃 에지 중 정확히 2개만 활성화
                        if n_len < 2 {
                            solver.add_clause(&[curr_color_lit_neg]);
                            continue;
                        }

                        // 최대 2개
                        for idx1 in 0..n_len {
                            for idx2 in (idx1 + 1)..n_len {
                                for idx3 in (idx2 + 1)..n_len {
                                    solver.add_clause(&[
                                        curr_color_lit_neg,
                                        nbr_lits[idx1].not(),
                                        nbr_lits[idx2].not(),
                                        nbr_lits[idx3].not(),
                                    ]);
                                }
                            }
                        }

                        // 최소 2개
                        if n_len == 4 {
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0], nbr_lits[1], nbr_lits[2]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0], nbr_lits[1], nbr_lits[3]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0], nbr_lits[2], nbr_lits[3]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[1], nbr_lits[2], nbr_lits[3]]);
                        } else if n_len == 3 {
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0], nbr_lits[1]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0], nbr_lits[2]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[1], nbr_lits[2]]);
                        } else if n_len == 2 {
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[0]]);
                            solver.add_clause(&[curr_color_lit_neg, nbr_lits[1]]);
                        }
                    }
                }
            }
        }

        // 6. 동환 차단 Lazy Clause 반영
        for subloop in banned_loops {
            let mut clause = Vec::new();
            for &(r_node, c_node, ref clr_key) in subloop {
                if let Some(k_val) = self.colors.iter().position(|x| x == clr_key) {
                    clause.push(get_color_lit(r_node, c_node, k_val, false));
                }
            }
            solver.add_clause(&clause);
        }

        // 풀이
        let solved = solver.solve().map_err(|e| format!("Varisat solve failure: {:?}", e))?;
        if !solved {
            return Ok(None);
        }

        let model = solver.model().ok_or_else(|| "Varisat model extraction failure: model is None".to_string())?;
        let model_set: std::collections::HashSet<Lit> = model.into_iter().collect();

        let mut grid_out = vec![vec!["BG".to_string(); self.c]; self.r];
        for r in 0..self.r {
            for c in 0..self.c {
                for k in 0..k_num {
                    let lit_positive = get_color_lit(r, c, k, true);
                    if model_set.contains(&lit_positive) {
                        grid_out[r][c] = self.colors[k].clone();
                        break;
                    }
                }
            }
        }

        Ok(Some(grid_out))
    }

    fn _detect_isolated_subloops(&self, grid: &[Vec<String>]) -> Vec<Vec<(usize, usize, String)>> {
        let mut loops = Vec::new();
        
        for color_key in &self.colors {
            let mut cells = Vec::new();
            for r in 0..self.r {
                for c in 0..self.c {
                    if &grid[r][c] == color_key {
                        cells.push((r, c));
                    }
                }
            }

            let cell_set: HashSet<(usize, usize)> = cells.iter().cloned().collect();
            let mut visited = HashSet::new();
            let mut valid_area = HashSet::new();

            if let Some(endpoints) = self.endpoints.get(color_key) {
                for &ep in endpoints {
                    if !cell_set.contains(&ep) {
                        continue;
                    }
                    if visited.contains(&ep) {
                        continue;
                    }

                    // BFS 정상 연결 영역 탐색
                    let mut queue = VecDeque::new();
                    queue.push_back(ep);
                    visited.insert(ep);
                    valid_area.insert(ep);

                    while let Some(curr) = queue.pop_front() {
                        let (curr_r, curr_c) = curr;
                        for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                            let nr = (curr_r as i32) + dr;
                            let nc = (curr_c as i32) + dc;
                            if nr >= 0 && nr < (self.r as i32) && nc >= 0 && nc < (self.c as i32) {
                                let nbr = (nr as usize, nc as usize);
                                if cell_set.contains(&nbr) && !visited.contains(&nbr) {
                                    visited.insert(nbr);
                                    valid_area.insert(nbr);
                                    queue.push_back(nbr);
                                }
                            }
                        }
                    }
                }
            }

            // 고립 영역 추출
            let mut isolated_cells: HashSet<(usize, usize)> = cell_set.difference(&valid_area).cloned().collect();
            while !isolated_cells.is_empty() {
                let &start = isolated_cells.iter().next().unwrap();
                let mut loop_nodes = Vec::new();

                let mut queue = VecDeque::new();
                queue.push_back(start);
                let mut comp_visited = HashSet::new();
                comp_visited.insert(start);

                while let Some(curr) = queue.pop_front() {
                    loop_nodes.push((curr.0, curr.1, color_key.clone()));
                    let (curr_r, curr_c) = curr;
                    for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let nr = (curr_r as i32) + dr;
                        let nc = (curr_c as i32) + dc;
                        if nr >= 0 && nr < (self.r as i32) && nc >= 0 && nc < (self.c as i32) {
                            let nbr = (nr as usize, nc as usize);
                            if isolated_cells.contains(&nbr) && !comp_visited.contains(&nbr) {
                                comp_visited.insert(nbr);
                                queue.push_back(nbr);
                            }
                        }
                    }
                }

                loops.push(loop_nodes.clone());
                for node in loop_nodes {
                    isolated_cells.remove(&(node.0, node.1));
                }
            }
        }

        loops
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_multi_solution_puzzle() {
        let mut endpoints = HashMap::new();
        endpoints.insert("1".to_string(), vec![(0, 2), (1, 4)]); // 2, 9
        endpoints.insert("2".to_string(), vec![(3, 3), (4, 1)]); // 18, 21
        endpoints.insert("3".to_string(), vec![(4, 0), (2, 0)]); // 20, 10
        endpoints.insert("4".to_string(), vec![(1, 0), (0, 1)]); // 5, 1
        endpoints.insert("5".to_string(), vec![(2, 4), (2, 2)]); // 14, 12

        let solver = FlowFreeSATSolver::new(5, 5, endpoints);
        let res = solver.solve().unwrap();
        assert!(res.0.is_none(), "Should detect multiple solutions (not unique)");
    }

    #[test]
    fn test_seed_8us3yk59() {
        let mut endpoints = HashMap::new();
        endpoints.insert("C1".to_string(), vec![(1, 7), (6, 5)]);
        endpoints.insert("C2".to_string(), vec![(7, 3), (6, 2)]);
        endpoints.insert("C3".to_string(), vec![(2, 0), (0, 0)]);
        endpoints.insert("C4".to_string(), vec![(5, 7), (7, 7)]);
        endpoints.insert("C5".to_string(), vec![(2, 1), (1, 0)]);
        endpoints.insert("C6".to_string(), vec![(4, 5), (3, 6)]);
        endpoints.insert("C7".to_string(), vec![(1, 4), (2, 5)]);
        endpoints.insert("C8".to_string(), vec![(1, 6), (6, 1)]);
        endpoints.insert("C9".to_string(), vec![(7, 1), (3, 3)]);

        let solver = FlowFreeSATSolver::new(8, 8, endpoints);
        let res = solver.solve().unwrap();
        
        // Let's print the solution if one is found
        if let Some(ref grid) = res.0 {
            println!("Unique solution found:");
            for r in 0..8 {
                let row_str: Vec<String> = (0..8).map(|c| grid[r][c].clone()).collect();
                println!("{:?}", row_str);
            }
        } else {
            println!("Solver correctly returned None (Multiple solutions or No solution found)");
        }
        
        assert!(res.0.is_none(), "Expected no unique solution, but got one!");
    }
}
