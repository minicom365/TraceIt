// [개발명세서 - 서버 1, 2, 3] Rust CLI 엔진 기반 비동기 동적 패스스루 생성기.
// 전략: child_process.exec 비동기 프로미스 처리를 도입하여 백엔드 이벤트 루프 블로킹을 방지합니다.
// K(색상수) 바운더리가 비어 있거나 0일 경우, Rust 코어 단의 격자물리학 기반 K 범위 자동 연산(get_rational_k_bounds)을 활성화합니다.

import { exec } from 'child_process';
import path from 'path';
import { calculateDifficultyFromNcdi } from './adapter';

export interface GeneratedLevel {
  seed: string;
  width: number;
  height: number;
  obstacles: [number, number][];
  bridges: [number, number][];
  warps: Array<{ id: number; cell_a: [number, number]; cell_b: [number, number]; color: string }>;
  endpoints: Array<{ color_id: number; color: string; start: [number, number]; end: [number, number] }>;
  grid: string[][];
  ncdi: number;
  difficulty: string;
  min_moves: number;
  min_k: number;
  max_k: number;
}

/**
 * 시드와 크기, 하이퍼파라미터(minK, maxK) 조건으로 퍼즐을 비동기 생성
 */
export async function generateLevel(
  seedStr: string,
  width: number = 5,
  height: number = 5,
  minK: number = 0,
  maxK: number = 0
): Promise<GeneratedLevel> {
  // 문자열 시드를 u64에 해당하는 정수 해시로 매핑
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash << 5) - hash + seedStr.charCodeAt(i);
    hash |= 0;
  }
  const seedVal = Math.abs(hash);

  // OS에 따른 바이너리 확장자 분기 및 상대 경로(process.cwd() 기준) 확보
  const isWindows = process.platform === 'win32';
  const cliName = isWindows ? 'traceit_cli.exe' : 'traceit_cli';
  const cliPath = path.join(process.cwd(), 'traceit_core/target/debug', cliName);
  
  // 명령어 구성 및 동적 패스스루 호출 (10초 타임아웃 강제 지정)
  const cmd = `"${cliPath}" generate ${width} ${minK} ${maxK} ${seedVal}`;
  
  return new Promise((resolve, reject) => {
    exec(cmd, { timeout: 10000, windowsHide: true }, (err: any, stdout: string, stderr: string) => {
      if (err) {
        return reject(new Error(`Rust CLI 실행 실패: ${err.message}\n출력: ${stderr}`));
      }
      try {
        const board = JSON.parse(stdout);
        resolve({
          ...board,
          seed: seedStr,
          difficulty: calculateDifficultyFromNcdi(board.ncdi)
        });
      } catch (e: any) {
        reject(new Error(`JSON 파싱 실패: ${e.message}\n출력 데이터: ${stdout}`));
      }
    });
  });
}


