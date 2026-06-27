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
        let total_vars = self.r * self.c * k_num;
        
        // solver에 필요한 변수 개수 미리 확보
        let mut vars = Vec::new();
        for _ in 0..total_vars {
            vars.push(solver.new_var());
        }

        // 변수 인덱스 맵핑 헬퍼 (0-based)
        let get_lit = |i: usize, j: usize, k: usize, positive: bool| -> Lit {
            let idx = (i - 1) * self.c * k_num + (j - 1) * k_num + (k - 1);
            Lit::from_var(vars[idx], positive)
        };

        // 1. 셀 당 최소 하나의 색상 할당 (At-Least-One)
        for i in 1..=self.r {
            for j in 1..=self.c {
                let mut clause = Vec::new();
                for k in 1..=k_num {
                    clause.push(get_lit(i, j, k, true));
                }
                solver.add_clause(&clause);
            }
        }

        // 2. 셀 당 최대 하나의 색상 할당 (At-Most-One)
        for i in 1..=self.r {
            for j in 1..=self.c {
                for k1 in 1..=k_num {
                    for k2 in (k1 + 1)..=k_num {
                        solver.add_clause(&[
                            get_lit(i, j, k1, false),
                            get_lit(i, j, k2, false),
                        ]);
                    }
                }
            }
        }

        // 3. 고정 끝점(Endpoints) 제약식
        for (k_idx, color_key) in self.colors.iter().enumerate() {
            if let Some(pts) = self.endpoints.get(color_key) {
                for &(pr, pc) in pts {
                    solver.add_clause(&[get_lit(pr + 1, pc + 1, k_idx + 1, true)]);
                }
            }
        }

        // 4. 인접성(Flow Continuity) 제약식
        for i in 1..=self.r {
            for j in 1..=self.c {
                let mut neighbors = Vec::new();
                for &(di, dj) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                    let ni = (i as i32) + di;
                    let nj = (j as i32) + dj;
                    if ni >= 1 && ni <= (self.r as i32) && nj >= 1 && nj <= (self.c as i32) {
                        neighbors.push((ni as usize, nj as usize));
                    }
                }

                for (k_idx, color_key) in self.colors.iter().enumerate() {
                    let curr_var_lit_neg = get_lit(i, j, k_idx + 1, false);
                    let nbr_lits: Vec<Lit> = neighbors.iter()
                        .map(|&(ni, nj)| get_lit(ni, nj, k_idx + 1, true))
                        .collect();
                    
                    let mut is_ep = false;
                    if let Some(pts) = self.endpoints.get(color_key) {
                        for &(pr, pc) in pts {
                            if pr + 1 == i && pc + 1 == j {
                                is_ep = true;
                                break;
                            }
                        }
                    }

                    if is_ep {
                        // 끝점 조건: 이웃 중 정확히 1개만 활성화
                        // 최소 1개
                        let mut clause = vec![curr_var_lit_neg];
                        for &nl in &nbr_lits {
                            clause.push(nl);
                        }
                        solver.add_clause(&clause);

                        // 최대 1개
                        for idx1 in 0..nbr_lits.len() {
                            for idx2 in (idx1 + 1)..nbr_lits.len() {
                                solver.add_clause(&[
                                    curr_var_lit_neg,
                                    nbr_lits[idx1].not(),
                                    nbr_lits[idx2].not(),
                                ]);
                            }
                        }
                    } else {
                        // 일반 셀 조건: 이웃 중 정확히 2개만 활성화
                        let n_len = nbr_lits.len();
                        if n_len < 2 {
                            solver.add_clause(&[curr_var_lit_neg]);
                            continue;
                        }

                        // 최대 2개: 임의의 3개 이웃이 동시 활성화 불가
                        for idx1 in 0..n_len {
                            for idx2 in (idx1 + 1)..n_len {
                                for idx3 in (idx2 + 1)..n_len {
                                    solver.add_clause(&[
                                        curr_var_lit_neg,
                                        nbr_lits[idx1].not(),
                                        nbr_lits[idx2].not(),
                                        nbr_lits[idx3].not(),
                                    ]);
                                }
                            }
                        }

                        // 최소 2개: 임의의 (n-1)개 이하 비활성화 차단
                        if n_len == 4 {
                            for idx1 in 0..4 {
                                for idx2 in (idx1 + 1)..4 {
                                    for idx3 in (idx2 + 1)..4 {
                                        solver.add_clause(&[
                                            curr_var_lit_neg,
                                            nbr_lits[idx1],
                                            nbr_lits[idx2],
                                            nbr_lits[idx3],
                                        ]);
                                    }
                                }
                            }
                        } else if n_len == 3 {
                            for idx1 in 0..3 {
                                for idx2 in (idx1 + 1)..3 {
                                    solver.add_clause(&[
                                        curr_var_lit_neg,
                                        nbr_lits[idx1],
                                        nbr_lits[idx2],
                                    ]);
                                }
                            }
                        } else if n_len == 2 {
                            solver.add_clause(&[curr_var_lit_neg, nbr_lits[0]]);
                            solver.add_clause(&[curr_var_lit_neg, nbr_lits[1]]);
                        }
                    }
                }
            }
        }

        // 5. 동환 차단 Lazy Clause 반영
        for subloop in banned_loops {
            let mut clause = Vec::new();
            for &(r_node, c_node, ref clr_key) in subloop {
                if let Some(k_val) = self.colors.iter().position(|x| x == clr_key) {
                    clause.push(get_lit(r_node + 1, c_node + 1, k_val + 1, false));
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
        let model_set: HashSet<Lit> = model.into_iter().collect();

        let mut grid_out = vec![vec!["BG".to_string(); self.c]; self.r];
        for i in 1..=self.r {
            for j in 1..=self.c {
                for k in 1..=k_num {
                    let lit_positive = get_lit(i, j, k, true);
                    if model_set.contains(&lit_positive) {
                        grid_out[i - 1][j - 1] = self.colors[k - 1].clone();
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
