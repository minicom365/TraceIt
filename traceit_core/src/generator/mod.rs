// [아키텍처 단계: v2 src/generator/mod.rs 러스트 생성 엔진 구현]
// Warnsdorff 기반 해밀턴 고속 경로 탐색, 가중 앵커 랜덤워크 분할, Trim-and-Merge 피드백 조율기, 
// NCDI 물리 지형 난이도 역산 스코어러 및 유일해 SAT 교차 검증 루프를 러스트 난수 시드 제어 하에 완전 포팅함.

use std::collections::{HashMap, HashSet};
use rand::{Rng, SeedableRng};
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use crate::core::board::{Board, UnifiedEndpoint};
use crate::solver::FlowFreeSATSolver;
use crate::verifier::verify_board_integrity;

// 해밀턴 경로 고속 백트랙 탐색기
pub fn find_hamiltonian_path_opt(r: usize, c: usize, rng: &mut StdRng, max_restarts: usize) -> Option<Vec<(usize, usize)>> {
    let total_cells = r * c;

    let get_neighbors = |cell: (usize, usize), r_bound: usize, c_bound: usize| -> Vec<(usize, usize)> {
        let (row, col) = cell;
        let mut nbrs = Vec::new();
        if row > 0 { nbrs.push((row - 1, col)); }
        if row < r_bound - 1 { nbrs.push((row + 1, col)); }
        if col > 0 { nbrs.push((row, col - 1)); }
        if col < c_bound - 1 { nbrs.push((row, col + 1)); }
        nbrs
    };

    for _restart in 0..max_restarts {
        let mut path = Vec::new();
        let mut visited = HashSet::new();
        let mut backtracks = 0;
        let max_backtracks = 500;

        // 홀수 크기 격자일 경우, 바분할 다수 색상(i+j % 2 == 0)에서만 시작할 수 있음 (해밀턴 존재 필수 요건)
        let start = if total_cells % 2 != 0 {
            let mut candidates = Vec::new();
            for i in 0..r {
                for j in 0..c {
                    if (i + j) % 2 == 0 {
                        candidates.push((i, j));
                    }
                }
            }
            *candidates.choose(rng).unwrap()
        } else {
            (rng.gen_range(0..r), rng.gen_range(0..c))
        };

        path.push(start);
        visited.insert(start);

        // DFS 내부 헬퍼 (재귀 클로저 우회를 위해 구조화 또는 명시적 상태 전달)
        fn dfs(
            curr: (usize, usize),
            r: usize,
            c: usize,
            total_cells: usize,
            max_backtracks: usize,
            backtracks: &mut usize,
            path: &mut Vec<(usize, usize)>,
            visited: &mut HashSet<(usize, usize)>,
            rng: &mut StdRng,
            get_neighbors: &dyn Fn((usize, usize), usize, usize) -> Vec<(usize, usize)>,
        ) -> bool {
            if path.len() == total_cells {
                return true;
            }
            if *backtracks > max_backtracks {
                return false;
            }

            let mut neighbors: Vec<(usize, usize)> = get_neighbors(curr, r, c).into_iter()
                .filter(|n| !visited.contains(n))
                .collect();
            
            neighbors.shuffle(rng);
            
            // Warnsdorff's 규칙: 다음 이웃의 차수(degree)가 작은 순서대로 정렬
            neighbors.sort_by_key(|&n| {
                get_neighbors(n, r, c).into_iter().filter(|x| !visited.contains(x)).count()
            });

            for n in neighbors {
                visited.insert(n);
                path.push(n);
                if dfs(n, r, c, total_cells, max_backtracks, backtracks, path, visited, rng, get_neighbors) {
                    return true;
                }
                path.pop();
                visited.remove(&n);
                *backtracks += 1;
                if *backtracks > max_backtracks {
                    return false;
                }
            }
            false
        }

        if dfs(start, r, c, total_cells, max_backtracks, &mut backtracks, &mut path, &mut visited, rng, &get_neighbors) {
            return Some(path);
        }
    }
    None
}

// 자기접촉(Self-touching) 방지 위상 제약 조건 검증
pub fn is_valid_simple_path(path: &[(usize, usize)]) -> bool {
    if path.len() < 2 {
        return true;
    }
    // 양 끝점 간 맨해튼 거리 제약 (인접 끝점 차단)
    let dist = (path[0].0 as i32 - path[path.len() - 1].0 as i32).abs()
        + (path[0].1 as i32 - path[path.len() - 1].1 as i32).abs();
    if dist <= 1 {
        return false;
    }

    let path_set: HashSet<(usize, usize)> = path.iter().cloned().collect();
    for (i, &(r, c)) in path.iter().enumerate() {
        let mut nbrs = 0;
        for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let nr = r as i32 + dr;
            let nc = c as i32 + dc;
            if nr >= 0 && nc >= 0 {
                if path_set.contains(&(nr as usize, nc as usize)) {
                    nbrs += 1;
                }
            }
        }
        if i == 0 || i == path.len() - 1 {
            if nbrs > 1 {
                return false;
            }
        } else if nbrs > 2 {
            return false;
        }
    }
    true
}

// 해밀턴 경로 무작위 분할 시도
pub fn generate_hamiltonian_partition(r: usize, c: usize, target_k: usize, rng: &mut StdRng) -> Option<Vec<Vec<(usize, usize)>>> {
    let path = find_hamiltonian_path_opt(r, c, rng, 100)?;
    let n = path.len();

    // 분할점을 임의로 선택
    for _ in 0..500 {
        let mut cuts = Vec::new();
        let mut curr = 0;
        let mut valid = true;
        for remaining_paths in (1..target_k).rev() {
            let min_idx = curr + 2;
            let max_idx = n - 2 * remaining_paths;
            if min_idx > max_idx {
                valid = false;
                break;
            }
            let cut = rng.gen_range(min_idx..=max_idx);
            cuts.push(cut);
            curr = cut;
        }

        if !valid {
            continue;
        }

        let mut sub_paths = Vec::new();
        let mut prev = 0;
        let mut all_cuts = cuts.clone();
        all_cuts.push(n);

        for cut in all_cuts {
            let sp = path[prev..cut].to_vec();
            if sp.is_empty() {
                valid = false;
                break;
            }
            let dist = (sp[0].0 as i32 - sp[sp.len() - 1].0 as i32).abs()
                + (sp[0].1 as i32 - sp[sp.len() - 1].1 as i32).abs();
            if dist <= 1 {
                valid = false;
                break;
            }
            if !is_valid_simple_path(&sp) {
                valid = false;
                break;
            }
            sub_paths.push(sp);
            prev = cut;
        }

        if valid {
            return Some(sub_paths);
        }
    }
    None
}

// 끝점 병합 시도 헬퍼
fn _try_endpoint_merge(p: &[(usize, usize)], q: &[(usize, usize)]) -> Option<Vec<(usize, usize)>> {
    let p_start = p[0];
    let p_end = p[p.len() - 1];
    let q_start = q[0];
    let q_end = q[q.len() - 1];

    let combos = [
        (p_end, q_start, false, false), // p + q
        (p_start, q_end, true, true),   // q + p
        (p_end, q_end, false, true),    // p + reverse(q)
        (p_start, q_start, true, false), // reverse(p) + q
    ];

    for &(ep_p, ep_q, rev_p, rev_q) in &combos {
        let dist = (ep_p.0 as i32 - ep_q.0 as i32).abs() + (ep_p.1 as i32 - ep_q.1 as i32).abs();
        if dist == 1 {
            let mut merged = if rev_p {
                let mut tmp = p.to_vec();
                tmp.reverse();
                tmp
            } else {
                p.to_vec()
            };

            let mut part_q = q.to_vec();
            if rev_q {
                part_q.reverse();
            }
            merged.extend(part_q);

            if is_valid_simple_path(&merged) {
                return Some(merged);
            }
        }
    }
    None
}

// 특정 셀의 경로 끝점 흡수 가능성 타진
fn _can_absorb_cell(cell: (usize, usize), path: &[(usize, usize)], ep_idx: usize) -> bool {
    let ep = path[ep_idx];
    let dist = (ep.0 as i32 - cell.0 as i32).abs() + (ep.1 as i32 - cell.1 as i32).abs();
    if dist != 1 {
        return false;
    }
    let mut new_path = path.to_vec();
    if ep_idx == 0 {
        new_path.insert(0, cell);
    } else {
        new_path.push(cell);
    }
    is_valid_simple_path(&new_path)
}

// 고아 셀 흡수 루프
fn _try_absorb_orphans(
    orphans: &[(usize, usize)],
    mut merged: Vec<(usize, usize)>,
    paths: &mut [Vec<(usize, usize)>],
    other_indices: &[usize],
) -> (Vec<(usize, usize)>, bool) {
    let mut remaining = orphans.to_vec();
    let limit = remaining.len() * 3;
    
    for _ in 0..limit {
        if remaining.is_empty() {
            break;
        }
        let mut progress = false;
        for oi in 0..remaining.len() {
            let orphan = remaining[oi];
            
            // 1. 머지된 메인 경로에 흡수 가능한지 확인
            for &ep_idx in &[0, merged.len() - 1] {
                let ep = merged[ep_idx];
                let dist = (ep.0 as i32 - orphan.0 as i32).abs() + (ep.1 as i32 - orphan.1 as i32).abs();
                if dist == 1 {
                    let mut test = merged.clone();
                    if ep_idx == 0 {
                        test.insert(0, orphan);
                    } else {
                        test.push(orphan);
                    }
                    if is_valid_simple_path(&test) {
                        merged = test;
                        remaining.remove(oi);
                        progress = true;
                        break;
                    }
                }
            }

            if progress {
                break;
            }

            // 2. 다른 주변 경로 끝점에 흡수 가능한지 확인
            for &k in other_indices {
                for &ep_idx in &[0, paths[k].len() - 1] {
                    if _can_absorb_cell(orphan, &paths[k], ep_idx) {
                        if ep_idx == 0 {
                            paths[k].insert(0, orphan);
                        } else {
                            paths[k].push(orphan);
                        }
                        remaining.remove(oi);
                        progress = true;
                        break;
                    }
                }
                if progress {
                    break;
                }
            }
            if progress {
                break;
            }
        }
        if !progress {
            break;
        }
    }
    (merged, remaining.is_empty())
}

// 끝점 자르고 병합(Trim and Merge) 우회 결합기
fn _trim_and_merge(
    paths: &mut [Vec<(usize, usize)>],
    i: usize,
    j: usize,
    _r: usize,
    _c: usize,
    max_trim: usize,
) -> Option<Vec<(usize, usize)>> {
    let p = paths[i].clone();
    let q = paths[j].clone();
    let other_indices: Vec<usize> = (0..paths.len()).filter(|&k| k != i && k != j).collect();

    // 1단계: 단순 끝점 병합 확인
    if let Some(merged) = _try_endpoint_merge(&p, &q) {
        return Some(merged);
    }

    // 2단계: 소스 경로를 trim하면서 타겟과 병합하고 고아 셀 배치 시도
    let mut temp_paths = paths.to_vec();
    for (source, target) in &[(&p, &q), (&q, &p)] {
        let max_t = std::cmp::min(max_trim, source.len().saturating_sub(3));
        for trim_count in 1..=max_t {
            for trim_side in &["tail", "head"] {
                let (trimmed, orphans) = if *trim_side == "tail" {
                    let cut = source.len() - trim_count;
                    (source[..cut].to_vec(), source[cut..].to_vec())
                } else {
                    (source[trim_count..].to_vec(), source[..trim_count].to_vec())
                };

                if trimmed.len() < 2 {
                    continue;
                }

                if let Some(merged) = _try_endpoint_merge(&trimmed, target) {
                    // 고아 셀 흡수 타진
                    let (final_merged, ok) = _try_absorb_orphans(&orphans, merged, &mut temp_paths, &other_indices);
                    if ok {
                        // 흡수 변경점 원본 슬라이스에 쓰기 반영
                        for &k in &other_indices {
                            paths[k] = temp_paths[k].clone();
                        }
                        return Some(final_merged);
                    }
                }
            }
        }
    }
    None
}

// 인접 종단점 차단 및 리젝트 병합 조율기
pub fn clean_adjacent_endpoints(
    mut paths: Vec<Vec<(usize, usize)>>,
    r: usize,
    c: usize,
) -> Vec<Vec<(usize, usize)>> {
    let mut changed = true;
    while changed {
        changed = false;
        let mut i = 0;
        while i < paths.len() {
            if paths[i].len() <= 2 {
                let mut merged = false;
                let eps = [paths[i][0], paths[i][paths[i].len() - 1]];
                for &ep in &eps {
                    for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let nr = ep.0 as i32 + dr;
                        let nc = ep.1 as i32 + dc;
                        if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                            let nbr = (nr as usize, nc as usize);
                            
                            // 인접한 타 경로 셀 찾기
                            for j in 0..paths.len() {
                                if i != j && paths[j].contains(&nbr) {
                                    let k = paths[j].iter().position(|&x| x == nbr).unwrap();
                                    // 타 경로의 종단점일 시 병합 시도
                                    if k == 0 || k == paths[j].len() - 1 {
                                        let new_p = if k == 0 {
                                            if ep == paths[i][paths[i].len() - 1] {
                                                let mut tmp = paths[i].clone();
                                                tmp.extend(paths[j].clone());
                                                tmp
                                            } else {
                                                let mut tmp = paths[i].clone();
                                                tmp.reverse();
                                                tmp.extend(paths[j].clone());
                                                tmp
                                            }
                                        } else {
                                            if ep == paths[i][0] {
                                                let mut tmp = paths[j].clone();
                                                tmp.extend(paths[i].clone());
                                                tmp
                                            } else {
                                                let mut tmp = paths[j].clone();
                                                let mut p_rev = paths[i].clone();
                                                p_rev.reverse();
                                                tmp.extend(p_rev);
                                                tmp
                                            }
                                        };

                                        if is_valid_simple_path(&new_p) {
                                            paths[j] = new_p;
                                            paths.remove(i);
                                            merged = true;
                                            changed = true;
                                            break;
                                        }
                                    } else {
                                        // 타 경로의 중간점일 시 분할 및 결합 병합 시도
                                        let q1 = paths[j][..=k].to_vec();
                                        let q2 = paths[j][k+1..].to_vec();

                                        if q2.len() >= 3 {
                                            let new_q1 = if ep == paths[i][0] {
                                                let mut tmp = q1.clone();
                                                tmp.extend(paths[i].clone());
                                                tmp
                                            } else {
                                                let mut tmp = q1.clone();
                                                let mut p_rev = paths[i].clone();
                                                p_rev.reverse();
                                                tmp.extend(p_rev);
                                                tmp
                                            };

                                            if is_valid_simple_path(&new_q1) && is_valid_simple_path(&q2) {
                                                paths[j] = new_q1;
                                                paths.push(q2);
                                                paths.remove(i);
                                                merged = true;
                                                changed = true;
                                                break;
                                            }
                                        }

                                        if !merged {
                                            let q1_alt = paths[j][..k].to_vec();
                                            let q2_alt = paths[j][k..].to_vec();

                                            if q1_alt.len() >= 3 {
                                                let new_q2_alt = if ep == paths[i][paths[i].len() - 1] {
                                                    let mut tmp = paths[i].clone();
                                                    tmp.extend(q2_alt.clone());
                                                    tmp
                                                } else {
                                                    let mut tmp = paths[i].clone();
                                                    tmp.reverse();
                                                    tmp.extend(q2_alt.clone());
                                                    tmp
                                                };

                                                if is_valid_simple_path(&q1_alt) && is_valid_simple_path(&new_q2_alt) {
                                                    paths[j] = q1_alt;
                                                    paths.push(new_q2_alt);
                                                    paths.remove(i);
                                                    merged = true;
                                                    changed = true;
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                                if merged { break; }
                            }
                        }
                        if merged { break; }
                    }
                    if merged { break; }
                }
                if merged { break; }
            }
            if !changed {
                i += 1;
            }
        }
    }
    paths
}

// 격자물리학 패킹 기반 합리적 k 범위 도출 (비선형 면적 가속 보정 적용)
pub fn get_rational_k_bounds(r: usize, c: usize) -> (usize, usize) {
    let n = std::cmp::max(r, c) as f64;
    let k_min = (n.powf(1.22) / 1.5).ceil() as usize;
    let k_max = (n.powf(1.22) / 1.1).floor() as usize;
    (std::cmp::max(4, k_min), std::cmp::max(5, k_max))
}

// 앵커 랜덤워크 시 외벽 및 타겟 밀착 가중치 계산 선택기
fn _choose_neighbor_weighted(
    neighbors: &[(usize, usize)],
    unvisited: &HashSet<(usize, usize)>,
    r: usize,
    c: usize,
    rng: &mut StdRng,
) -> (usize, usize) {
    let mut weights = Vec::new();
    for &(nr, nc) in neighbors {
        let mut w = 1.0;
        // 외곽선 선호 (Wall hugging)
        if nr == 0 || nr == r - 1 || nc == 0 || nc == c - 1 {
            w += 2.0;
        }
        // 채워진 구역 인근 차단벽 선호 (Path hugging)
        for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
            let nnr = nr as i32 + dr;
            let nnc = nc as i32 + dc;
            if nnr < 0 || nnr >= (r as i32) || nnc < 0 || nnc >= (c as i32) {
                w += 1.5;
            } else if !unvisited.contains(&(nnr as usize, nnc as usize)) {
                w += 1.5;
            }
        }
        weights.push(w);
    }

    let total: f64 = weights.iter().sum();
    let mut r_val = rng.gen_range(0.0..total);
    for (i, &w) in weights.iter().enumerate() {
        r_val -= w;
        if r_val <= 0.0 {
            return neighbors[i];
        }
    }
    neighbors[neighbors.len() - 1]
}

// 가중 앵커 랜덤워크 기반 격자 임의 분할
pub fn generate_random_partition(r: usize, c: usize, target_k: usize, rng: &mut StdRng) -> Vec<Vec<(usize, usize)>> {
    loop {
        let mut paths = Vec::new();
        let mut unvisited: HashSet<(usize, usize)> = (0..r).flat_map(|ri| (0..c).map(move |ci| (ri, ci))).collect();
        let num_anchors = std::cmp::max(1, (target_k as f64 * 0.65) as usize);
        let target_len = std::cmp::max(3, (r * c) / (target_k * 85 / 100));

        let mut anchors_generated = 0;
        
        // 1단계: 외곽 앵커 발산
        for _ in 0..50 {
            if anchors_generated >= num_anchors || unvisited.is_empty() {
                break;
            }
            let mut sorted_unvisited: Vec<(usize, usize)> = unvisited.iter().cloned().collect();
            sorted_unvisited.sort();
            let start = *sorted_unvisited.choose(rng).unwrap();
            let mut path = vec![start];
            let mut path_set = HashSet::new();
            path_set.insert(start);
            let mut curr = start;

            loop {
                let mut neighbors = Vec::new();
                for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                    let nr = curr.0 as i32 + dr;
                    let nc = curr.1 as i32 + dc;
                    if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                        let n_cell = (nr as usize, nc as usize);
                        if unvisited.contains(&n_cell) && !path_set.contains(&n_cell) {
                            let adj_count = [(-1, 0), (1, 0), (0, -1), (0, 1)].iter()
                                .map(|&(ddr, ddc)| (n_cell.0 as i32 + ddr, n_cell.1 as i32 + ddc))
                                .filter(|&(nnr, nnc)| nnr >= 0 && nnr < (r as i32) && nnc >= 0 && nnc < (c as i32))
                                .filter(|&(nnr, nnc)| path_set.contains(&(nnr as usize, nnc as usize)))
                                .count();
                            if adj_count == 1 {
                                neighbors.push(n_cell);
                            }
                        }
                    }
                }

                if neighbors.is_empty() {
                    break;
                }

                let next_cell = _choose_neighbor_weighted(&neighbors, &unvisited, r, c, rng);
                path.push(next_cell);
                path_set.insert(next_cell);
                curr = next_cell;
            }

            if path.len() >= target_len {
                for &pt in &path {
                    unvisited.remove(&pt);
                }
                paths.push(path);
                anchors_generated += 1;
            }
        }

        // 2단계: 남은 공터 채우기 (양방향 전진/후진 확장)
        while !unvisited.is_empty() {
            let candidates: Vec<(usize, usize)> = unvisited.iter().cloned()
                .filter(|&cell| {
                    [(-1, 0), (1, 0), (0, -1), (0, 1)].iter().any(|&(dr, dc)| {
                        let nr = cell.0 as i32 + dr;
                        let nc = cell.1 as i32 + dc;
                        nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) && unvisited.contains(&(nr as usize, nc as usize))
                    })
                })
                .collect();

            let start = if !candidates.is_empty() {
                *candidates.choose(rng).unwrap()
            } else {
                let mut sorted_unvisited: Vec<(usize, usize)> = unvisited.iter().cloned().collect();
                sorted_unvisited.sort();
                *sorted_unvisited.choose(rng).unwrap()
            };

            let mut path = vec![start];
            let mut path_set = HashSet::new();
            path_set.insert(start);
            unvisited.remove(&start);

            // 전진 확장
            let mut curr = start;
            loop {
                let mut neighbors = Vec::new();
                for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                    let nr = curr.0 as i32 + dr;
                    let nc = curr.1 as i32 + dc;
                    if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                        let n_cell = (nr as usize, nc as usize);
                        if unvisited.contains(&n_cell) {
                            let adj_count = [(-1, 0), (1, 0), (0, -1), (0, 1)].iter()
                                .map(|&(ddr, ddc)| (n_cell.0 as i32 + ddr, n_cell.1 as i32 + ddc))
                                .filter(|&(nnr, nnc)| nnr >= 0 && nnr < (r as i32) && nnc >= 0 && nnc < (c as i32))
                                .filter(|&(nnr, nnc)| path_set.contains(&(nnr as usize, nnc as usize)))
                                .count();
                            if adj_count == 1 {
                                neighbors.push(n_cell);
                            }
                        }
                    }
                }

                if neighbors.is_empty() {
                    break;
                }

                let next_cell = _choose_neighbor_weighted(&neighbors, &unvisited, r, c, rng);
                path.push(next_cell);
                path_set.insert(next_cell);
                unvisited.remove(&next_cell);
                curr = next_cell;
            }

            // 후진 확장
            curr = start;
            loop {
                let mut neighbors = Vec::new();
                for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                    let nr = curr.0 as i32 + dr;
                    let nc = curr.1 as i32 + dc;
                    if nr >= 0 && nr < (r as i32) && nc >= 0 && nc < (c as i32) {
                        let n_cell = (nr as usize, nc as usize);
                        if unvisited.contains(&n_cell) {
                            let adj_count = [(-1, 0), (1, 0), (0, -1), (0, 1)].iter()
                                .map(|&(ddr, ddc)| (n_cell.0 as i32 + ddr, n_cell.1 as i32 + ddc))
                                .filter(|&(nnr, nnc)| nnr >= 0 && nnr < (r as i32) && nnc >= 0 && nnc < (c as i32))
                                .filter(|&(nnr, nnc)| path_set.contains(&(nnr as usize, nnc as usize)))
                                .count();
                            if adj_count == 1 {
                                neighbors.push(n_cell);
                            }
                        }
                    }
                }

                if neighbors.is_empty() {
                    break;
                }

                let next_cell = _choose_neighbor_weighted(&neighbors, &unvisited, r, c, rng);
                path.insert(0, next_cell);
                path_set.insert(next_cell);
                unvisited.remove(&next_cell);
                curr = next_cell;
            }

            paths.push(path);
        }

        if !paths.is_empty() {
            return paths;
        }
    }
}

// 3단계 피드백 경로 조율기
pub fn adjust_path_count(
    mut paths: Vec<Vec<(usize, usize)>>,
    r: usize,
    c: usize,
    k_min: usize,
    k_max: usize,
    rng: &mut StdRng,
) -> Vec<Vec<(usize, usize)>> {
    // Phase 1: 기본 끝점 병합
    while paths.len() > k_max {
        let mut merged_any = false;
        let mut paths_by_len: Vec<usize> = (0..paths.len()).collect();
        paths_by_len.sort_by_key(|&idx| paths[idx].len());

        for &i in &paths_by_len {
            for j in 0..paths.len() {
                if i == j { continue; }
                if let Some(merged) = _try_endpoint_merge(&paths[i], &paths[j]) {
                    paths[j] = merged;
                    paths.remove(i);
                    merged_any = true;
                    break;
                }
            }
            if merged_any { break; }
        }
        if !merged_any { break; }
    }

    // Phase 2: Trim-and-Merge 폴백
    while paths.len() > k_max {
        let mut merged_any = false;
        let mut paths_by_len: Vec<usize> = (0..paths.len()).collect();
        paths_by_len.sort_by_key(|&idx| paths[idx].len());

        for &i in &paths_by_len {
            if merged_any { break; }
            for j in 0..paths.len() {
                if i == j { continue; }
                if let Some(merged) = _trim_and_merge(&mut paths, i, j, r, c, 5) {
                    paths[j] = merged;
                    paths.remove(i);
                    merged_any = true;
                    break;
                }
            }
        }
        if !merged_any { break; }
    }

    // Phase 3: 긴 경로 분할
    while paths.len() < k_min {
        paths.sort_by_key(|p| p.len());
        paths.reverse();
        
        let mut split_any = false;
        for i in 0..paths.len() {
            let p = &paths[i];
            if p.len() >= 6 {
                let mut split_indices: Vec<usize> = (3..(p.len() - 2)).collect();
                split_indices.shuffle(rng);
                for split_idx in split_indices {
                    let p1 = p[..split_idx].to_vec();
                    let p2 = p[split_idx..].to_vec();
                    let dist1 = (p1[0].0 as i32 - p1[p1.len() - 1].0 as i32).abs()
                        + (p1[0].1 as i32 - p1[p1.len() - 1].1 as i32).abs();
                    let dist2 = (p2[0].0 as i32 - p2[p2.len() - 1].0 as i32).abs()
                        + (p2[0].1 as i32 - p2[p2.len() - 1].1 as i32).abs();
                    if dist1 > 1 && dist2 > 1 {
                        paths[i] = p1;
                        paths.push(p2);
                        split_any = true;
                        break;
                    }
                }
            }
            if split_any { break; }
        }
        if !split_any { break; }
    }

    paths
}

// NCDI / CDI 난이도 지표 물리 기적 산정기
pub fn calculate_difficulty_metrics(
    r_len: usize,
    c_len: usize,
    endpoints: &HashMap<String, Vec<(usize, usize)>>,
    solution: &[Vec<String>],
) -> (f64, f64, i32) {
    let total_area = (r_len * c_len) as f64;
    let num_colors = endpoints.len();
    if num_colors == 0 {
        return (0.0, 0.0, 0);
    }

    // 1. 내부 끝점 비율 (F_interior)
    let mut interior_eps = 0;
    let total_eps = (num_colors * 2) as f64;
    for &ref pts in endpoints.values() {
        for &pt in pts {
            if pt.0 > 0 && pt.0 < r_len - 1 && pt.1 > 0 && pt.1 < c_len - 1 {
                interior_eps += 1;
            }
        }
    }
    let f_interior = if total_eps > 0.0 { (interior_eps as f64) / total_eps } else { 0.0 };

    // 2. 경로별 Bounding Box 및 인터로킹 계산
    let mut bboxes = Vec::new();
    let mut paths = Vec::new();
    let mut color_keys: Vec<String> = endpoints.keys().cloned().collect();
    color_keys.sort();

    for color_str in &color_keys {
        let pts = endpoints.get(color_str).unwrap();
        let start = pts[0];
        let end = pts[1];

        // 궤적 재조립 (reconstruct)
        let mut curr = start;
        let mut path = vec![curr];
        let mut visited = HashSet::new();
        visited.insert(curr);

        while curr != end {
            let mut next_cell = None;
            for &(dr, dc) in &[(-1, 0), (1, 0), (0, -1), (0, 1)] {
                let nr = curr.0 as i32 + dr;
                let nc = curr.1 as i32 + dc;
                if nr >= 0 && nr < (r_len as i32) && nc >= 0 && nc < (c_len as i32) {
                    let nb = (nr as usize, nc as usize);
                    if &solution[nb.0][nb.1] == color_str && !visited.contains(&nb) {
                        next_cell = Some(nb);
                        break;
                    }
                }
            }
            if next_cell.is_none() {
                break;
            }
            let n_c = next_cell.unwrap();
            curr = n_c;
            path.push(curr);
            visited.insert(curr);
        }

        paths.push(path.clone());
        let rows_p: Vec<usize> = path.iter().map(|p| p.0).collect();
        let cols_p: Vec<usize> = path.iter().map(|p| p.1).collect();
        let min_r = *rows_p.iter().min().unwrap();
        let max_r = *rows_p.iter().max().unwrap();
        let min_c = *cols_p.iter().min().unwrap();
        let max_c = *cols_p.iter().max().unwrap();
        bboxes.push((min_r, max_r, min_c, max_c));
    }

    let mut overlap_score = 0.0;
    for i in 0..num_colors {
        for j in (i + 1)..num_colors {
            let (r1_min, r1_max, c1_min, c1_max) = bboxes[i];
            let (r2_min, r2_max, c2_min, c2_max) = bboxes[j];

            let inter_r = std::cmp::max(0, std::cmp::min(r1_max, r2_max) as i32 - std::cmp::max(r1_min, r2_min) as i32 + 1) as f64;
            let inter_c = std::cmp::max(0, std::cmp::min(c1_max, c2_max) as i32 - std::cmp::max(c1_min, c2_min) as i32 + 1) as f64;
            let inter_area = inter_r * inter_c;

            if inter_area > 0.0 {
                let area1 = ((r1_max - r1_min + 1) * (c1_max - c1_min + 1)) as f64;
                let area2 = ((r2_max - r2_min + 1) * (c2_max - c2_min + 1)) as f64;
                let union_area = area1 + area2 - inter_area;
                overlap_score += inter_area / union_area;
            }
        }
    }

    let possible_pairs = (num_colors * (num_colors - 1)) as f64 / 2.0;
    let f_interlock = if possible_pairs > 0.0 { overlap_score / possible_pairs } else { 0.0 };

    // 3. 내부 꺾임 수, 벽타기 회피율, 함정 지수 (Trap Penalty)
    let mut total_turns_interior = 0;
    let mut non_wall_cells = 0;
    let mut total_cells = 0;
    let mut max_trap_score = 0.0;

    for (_idx, path) in paths.iter().enumerate() {
        total_cells += path.len();
        for &pt in path {
            if pt.0 > 0 && pt.0 < r_len - 1 && pt.1 > 0 && pt.1 < c_len - 1 {
                non_wall_cells += 1;
            }
        }

        if path.len() >= 3 {
            for i in 1..(path.len() - 1) {
                let pt1 = path[i - 1];
                let pt2 = path[i];
                let pt3 = path[i + 1];
                let dir1 = (pt2.0 as i32 - pt1.0 as i32, pt2.1 as i32 - pt1.1 as i32);
                let dir3 = (pt3.0 as i32 - pt2.0 as i32, pt3.1 as i32 - pt2.1 as i32);
                if dir1 != dir3 {
                    if pt2.0 > 0 && pt2.0 < r_len - 1 && pt2.1 > 0 && pt2.1 < c_len - 1 {
                        total_turns_interior += 1;
                    }
                }
            }
        }

        let start = path[0];
        let end = path[path.len() - 1];
        let manhattan = ((start.0 as i32 - end.0 as i32).abs() + (start.1 as i32 - end.1 as i32).abs()) as f64;
        if manhattan > 0.0 && path.len() >= 8 {
            let detour = (path.len() as f64) / manhattan;
            if manhattan <= 5.0 && detour >= 2.0 {
                let p_trap = detour * (6.0 - manhattan);
                if p_trap > max_trap_score {
                    max_trap_score = p_trap;
                }
            }
        }
    }

    let f_non_wall = if total_cells > 0 { (non_wall_cells as f64) / (total_cells as f64) } else { 0.0 };

    let cog_factor = (f_interior * 40.0) + (f_interlock * 30.0) + (f_non_wall * 30.0);
    let raw_cdi = (1.0 * total_area) + (1.5 * num_colors as f64) + (2.0 * total_turns_interior as f64) + (1.2 * cog_factor);

    let (k_min, k_max) = get_rational_k_bounds(r_len, c_len);
    let cdi_min = (1.0 * total_area) + (1.5 * k_min as f64) + (1.2 * 10.0);
    let max_turns_est = (((r_len.saturating_sub(2)) * (c_len.saturating_sub(2))) / 2) as f64;
    let cdi_max = (1.0 * total_area) + (1.5 * k_max as f64) + (2.0 * max_turns_est) + (1.2 * 90.0);

    let ncdi = ((raw_cdi - cdi_min) / (cdi_max - cdi_min).max(1.0)) * 100.0;

    let alpha = (num_colors as f64) / total_area.sqrt();
    let w_color_bell = if alpha <= 1.0 {
        0.6 + 0.4 * alpha
    } else {
        let sigma = 0.8;
        (-((alpha - 1.0).powi(2)) / (2.0 * sigma * sigma)).exp()
    };

    let mut ncdi_corrected = ncdi * w_color_bell;
    let trap_penalty = (max_trap_score * 1.5).clamp(0.0, 15.0);
    ncdi_corrected += trap_penalty;
    let ncdi_clipped = ncdi_corrected.clamp(1.0, 100.0).round() as i32;

    (raw_cdi, ncdi_corrected, ncdi_clipped)
}

//  v2 러스트 생성 엔진 최종 퍼즐 생성 루프
pub fn generate_flow_free_puzzle(size: usize, min_k: usize, max_k: usize, seed: Option<u64>) -> Result<Board, String> {
    if size < 3 {
        return Err("격자의 크기(size)는 최소 3x3 이상이어야 합니다.".to_string());
    }

    let (mut actual_min_k, mut actual_max_k) = (min_k, max_k);
    if actual_min_k == 0 || actual_max_k == 0 {
        let (r_min, r_max) = get_rational_k_bounds(size, size);
        actual_min_k = r_min;
        actual_max_k = r_max;
    }

    if actual_min_k < 1 || actual_max_k < actual_min_k {
        return Err("최소 색상 수는 1 이상이어야 하며 max_k >= min_k 이어야 합니다.".to_string());
    }

    // 난수 생성기 시드 적용
    let mut rng = match seed {
        Some(s) => StdRng::seed_from_u64(s),
        None => StdRng::from_entropy(),
    };

    let num_colors = if actual_min_k == actual_max_k {
        actual_min_k
    } else {
        rng.gen_range(actual_min_k..=actual_max_k)
    };

    let max_physical_colors = (size * size) / 3;
    if num_colors > max_physical_colors {
        return Err(format!(
            "{}x{} 격자에서 인접 끝점 차단 규칙을 만족하면서 생성할 수 있는 최대 색상 수는 {}개입니다. (요청: {}개)",
            size, size, max_physical_colors, num_colors
        ));
    }

    let max_global_attempts = 300;
    for _attempt in 0..max_global_attempts {
        // 1단계: 70% 확률로 해밀턴 파티션 시도, 30% 확률로 앵커 랜덤워크 시도
        let mut sub_paths = if rng.gen_bool(0.70) {
            generate_hamiltonian_partition(size, size, num_colors, &mut rng)
        } else {
            None
        };

        if sub_paths.is_none() {
            sub_paths = Some(generate_random_partition(size, size, num_colors, &mut rng));
        }

        let mut paths = sub_paths.unwrap();
        if paths.is_empty() {
            continue;
        }

        // 2단계: 정합성 정리 및 개수 조율
        paths = clean_adjacent_endpoints(paths, size, size);
        paths = adjust_path_count(paths, size, size, num_colors, num_colors, &mut rng);

        if paths.len() != num_colors {
            continue;
        }

        // 유효성 체크
        if paths.iter().any(|p| p.len() < 2) {
            continue;
        }

        // 인접 끝점 차단
        let mut has_adjacent_endpoints = false;
        for p in &paths {
            let dist = (p[0].0 as i32 - p[p.len() - 1].0 as i32).abs()
                + (p[0].1 as i32 - p[p.len() - 1].1 as i32).abs();
            if dist <= 1 {
                has_adjacent_endpoints = true;
                break;
            }
        }
        if has_adjacent_endpoints {
            continue;
        }

        // 격자 복원 및 endpoints 조립
        let mut grid = vec![vec!["BG".to_string(); size]; size];
        let mut endpoints = HashMap::new();
        let mut board_endpoints = Vec::new();
        for (idx, p) in paths.iter().enumerate() {
            let clr = format!("C{}", idx + 1);
            endpoints.insert(clr.clone(), vec![p[0], p[p.len() - 1]]);
            for &pt in p {
                grid[pt.0][pt.1] = clr.clone();
            }

            // 수식 기반 동적 네온 컬러 생성기 호출
            let clr_info = crate::utils::color::get_procedural_color(
                idx,
                None,
                None,
                "hsl",
                "neon",
                "wrap",
            );

            board_endpoints.push(UnifiedEndpoint {
                color_id: idx + 1,
                color: clr_info.hex,
                start: p[0],
                end: p[p.len() - 1],
            });
        }

        // 1차 간이 위상 정합성 검증
        let mut temp_board = Board::new(size, size);
        temp_board.grid = grid.clone();
        temp_board.endpoints = board_endpoints.clone();
        if verify_board_integrity(&temp_board).is_err() {
            continue;
        }

        // SAT 솔버를 이용한 유일해 최종 검증
        let solver = FlowFreeSATSolver::new(size, size, endpoints.clone());
        let (solved_grid_opt, _) = solver.solve().map_err(|e| format!("SAT Solver internal failure during generation: {}", e))?;
        if solved_grid_opt.is_none() {
            continue;
        }

        let solved_grid = solved_grid_opt.unwrap();
        // 원본과 SAT해 동치성 체크
        let mut is_identical = true;
        for r_idx in 0..size {
            for c_idx in 0..size {
                if grid[r_idx][c_idx] != solved_grid[r_idx][c_idx] {
                    is_identical = false;
                    break;
                }
            }
            if !is_identical { break; }
        }

        if !is_identical {
            continue;
        }

        // 난이도 측정
        let (_, _, int_diff) = calculate_difficulty_metrics(size, size, &endpoints, &solved_grid);

        let diff_cat = if int_diff > 55 {
            "hard".to_string()
        } else if int_diff > 35 {
            "medium".to_string()
        } else {
            "easy".to_string()
        };

        return Ok(Board {
            seed: seed.map(|s| s.to_string()).unwrap_or_default(),
            width: size,
            height: size,
            obstacles: Vec::new(),
            bridges: Vec::new(),
            warps: Vec::new(),
            endpoints: board_endpoints,
            grid: solved_grid,
            ncdi: int_diff,
            difficulty: diff_cat,
            min_moves: num_colors,
            min_k: actual_min_k,
            max_k: actual_max_k,
        });
    }

    Err(format!(
        "허용된 최대 시도 횟수({}회) 내에 완벽하고 유일한 해를 만족하는 퍼즐을 생성하지 못했습니다.",
        max_global_attempts
    ))
}
