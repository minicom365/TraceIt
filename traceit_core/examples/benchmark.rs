// [아키텍처 단계: v2 examples/benchmark.rs 벤치마크 측정 도구]
// 6x6, 10x10, 12x12 등 격자 크기별 퍼즐의 고속 생성 성능 및 SAT 검증 시간을 측정하는 벤치마크 툴.

use std::time::Instant;
use traceit_core::generator::generate_flow_free_puzzle;

fn run_benchmark_case(size: usize, num_colors: usize, iterations: usize) {
    println!("\n[*] {}x{} 격자판, 색상 {}개 | {}회 생성 테스트 시작", size, size, num_colors, iterations);
    let start_total = Instant::now();
    let mut success_count = 0;
    
    for i in 0..iterations {
        let seed = 1000 + i as u64; // 고정 시드 시퀀스
        let start_single = Instant::now();
        match generate_flow_free_puzzle(size, num_colors, num_colors, Some(seed)) {
            Ok(board) => {
                success_count += 1;
                if iterations <= 5 {
                    println!("  - [Iter {}] 생성 성공 (NCDI: {}, 소요시간: {:?})", i + 1, board.ncdi, start_single.elapsed());
                }
            }
            Err(e) => {
                println!("  - [Iter {}] 생성 실패: {}", i + 1, e);
            }
        }
    }

    let elapsed = start_total.elapsed();
    let avg = elapsed / iterations as u32;
    println!("[+] 완료: 총 소요시간: {:?}, 평균 생성시간: {:?} (성공률: {}/{})", elapsed, avg, success_count, iterations);
}

fn main() {
    println!("=========================================");
    println!("  Flow Free Rust Engine (v2) 벤치마크    ");
    println!("=========================================");

    // 6x6 퍼즐 50회 생성 테스트
    run_benchmark_case(6, 5, 50);

    // 10x10 퍼즐 10회 생성 테스트
    run_benchmark_case(10, 7, 10);

    // 12x12 퍼즐 5회 생성 테스트
    run_benchmark_case(12, 8, 5);

    println!("\n=========================================");
}
