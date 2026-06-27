// [개발명세서 - CLI 1] Node.js 백엔드 패스스루 통신용 Rust CLI 바이너리
// 전략: wasm-pack 환경 부재 시에도 안정적이고 고속으로 생성/풀이 엔진을 활용할 수 있도록,
// 명령행 인자와 표준 입출력(JSON)을 통해 무변환 데이터 연동을 수행합니다.

use std::env;
use std::process;
use traceit_core::generator::generate_flow_free_puzzle;

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("사용법: traceit_cli <command> [arguments...]");
        eprintln!("명령어:");
        eprintln!("  generate <size> <min_k> <max_k> [seed] : 퍼즐 생성 후 JSON 출력");
        process::exit(1);
    }

    let command = &args[1];
    match command.as_str() {
        "generate" => {
            if args.len() < 5 {
                eprintln!("오류: generate 명령에는 size, min_k, max_k 인자가 필수적입니다.");
                process::exit(1);
            }
            let size: usize = args[2].parse().unwrap_or_else(|_| {
                eprintln!("오류: 올바른 size 정수를 입력하십시오.");
                process::exit(1);
            });
            let min_k: usize = args[3].parse().unwrap_or_else(|_| {
                eprintln!("오류: 올바른 min_k 정수를 입력하십시오.");
                process::exit(1);
            });
            let max_k: usize = args[4].parse().unwrap_or_else(|_| {
                eprintln!("오류: 올바른 max_k 정수를 입력하십시오.");
                process::exit(1);
            });
            let seed: Option<u64> = if args.len() >= 6 {
                args[5].parse().ok()
            } else {
                None
            };

            match generate_flow_free_puzzle(size, min_k, max_k, seed) {
                Ok(board) => {
                    match serde_json::to_string(&board) {
                        Ok(json) => {
                            println!("{}", json);
                        }
                        Err(e) => {
                            eprintln!("오류: JSON 직렬화 실패 - {}", e);
                            process::exit(1);
                        }
                    }
                }
                Err(e) => {
                    eprintln!("오류: 퍼즐 생성 실패 - {}", e);
                    process::exit(1);
                }
            }
        }
        _ => {
            eprintln!("오류: 알 수 없는 명령어 '{}'", command);
            process::exit(1);
        }
    }
}
