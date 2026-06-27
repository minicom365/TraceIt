// [개발명세서 - 서버 4] SvelteKit DB Level <-> traceit_core Rust WASM 무변환 파스스루 어댑터.
// 전략: DB와 Rust Core 간의 데이터 구조가 UnifiedBoard 스펙으로 일원화되었으므로,
// 복잡한 1D/2D 변환 없이 순수 JSON 직렬화/역직렬화만 수행합니다.

export interface UnifiedWarp {
  id: number;
  cell_a: [number, number]; // [y, x] 2차원 좌표
  cell_b: [number, number]; // [y, x] 2차원 좌표
  color: string;
}

export interface UnifiedEndpoint {
  color_id: number;
  color: string;
  start: [number, number]; // [y, x] 2차원 시작 좌표
  end: [number, number];   // [y, x] 2차원 끝 좌표
}

export interface UnifiedBoard {
  seed: string;
  width: number;
  height: number;
  obstacles: [number, number][]; // [y, x] 장애물 리스트
  bridges: [number, number][];   // [y, x] 다리 리스트
  warps: UnifiedWarp[];
  endpoints: UnifiedEndpoint[];
  grid: string[][];
  ncdi: number;
  difficulty: string; // "easy", "medium", "hard"
  min_moves: number;
}

/**
 * DB의 DB Level 데이터를 UnifiedBoard 객체로 역직렬화
 */
export function parseDbLevel(dbRecord: {
  seed: string;
  width: number;
  height: number;
  obstacles: string;
  bridges: string;
  warps: string;
  endpoints: string;
  grid?: string;
  ncdi: number;
  difficulty: string;
  minMoves: number;
}): UnifiedBoard {
  return {
    seed: dbRecord.seed,
    width: dbRecord.width,
    height: dbRecord.height,
    obstacles: JSON.parse(dbRecord.obstacles),
    bridges: JSON.parse(dbRecord.bridges),
    warps: JSON.parse(dbRecord.warps),
    endpoints: JSON.parse(dbRecord.endpoints),
    grid: dbRecord.grid ? JSON.parse(dbRecord.grid) : [],
    ncdi: dbRecord.ncdi,
    difficulty: dbRecord.difficulty,
    min_moves: dbRecord.minMoves,
  };
}

/**
 * UnifiedBoard 객체를 DB 레코드용 JSON 문자열 포맷으로 변환
 */
export function serializeBoardForDb(board: UnifiedBoard): {
  seed: string;
  width: number;
  height: number;
  obstacles: string;
  bridges: string;
  warps: string;
  endpoints: string;
  grid: string;
  ncdi: number;
  difficulty: string;
  minMoves: number;
} {
  return {
    seed: board.seed,
    width: board.width,
    height: board.height,
    obstacles: JSON.stringify(board.obstacles),
    bridges: JSON.stringify(board.bridges),
    warps: JSON.stringify(board.warps),
    endpoints: JSON.stringify(board.endpoints),
    grid: JSON.stringify(board.grid),
    ncdi: board.ncdi,
    difficulty: board.difficulty,
    minMoves: board.min_moves,
  };
}

