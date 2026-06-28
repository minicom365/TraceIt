// [개발명세서 - 서버 4] SvelteKit DB Level <-> traceit_core Rust WASM 무변환 파스스루 어댑터.
// 전략: DB와 Rust Core 간의 데이터 구조를 UnifiedBoard 스펙으로 연동하며,
// DB 컬럼의 바이너리화(Bytes) 정책에 맞춰 1D 바이너리 코덱 및 수식 기반 무한 색상 생성기를 통합합니다.

import { 
  encode2DPoints, 
  decode2DPoints, 
  encodeEndpoints, 
  decodeEndpoints, 
  encodeWarps, 
  decodeWarps 
} from '../shared/codec';
import { getProceduralColor } from '../shared/color';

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
  grid?: string[][];
  ncdi: number;
  difficulty?: string; // "easy", "medium", "hard"
  min_moves: number;
  min_k?: number;
  max_k?: number;
}

/**
 * ncdi에 따라 난이도 등급(difficulty)을 동적으로 계산합니다.
 */
export function calculateDifficultyFromNcdi(ncdi: number): string {
  if (ncdi > 80) return 'Very Hard';
  if (ncdi > 60) return 'Hard';
  if (ncdi > 40) return 'Medium';
  if (ncdi > 20) return 'Easy';
  return 'Very Easy';
}

/**
 * DB의 바이너리 레코드를 UnifiedBoard 객체로 역직렬화 및 색상 복원
 */
export function parseDbLevel(
  dbRecord: {
    seed: string;
    width: number;
    height: number;
    obstacles: Uint8Array;
    bridges: Uint8Array;
    warps: Uint8Array;
    endpoints: Uint8Array;
    ncdi: number;
    minMoves: number;
    minK: number;
    maxK: number;
  },
  theme: string = 'vivid'
): UnifiedBoard {
  const { width, height } = dbRecord;

  // 1D 바이너리 디코딩 수행
  const obstacles = decode2DPoints(dbRecord.obstacles, width);
  const bridges = decode2DPoints(dbRecord.bridges, width);
  const rawWarps = decodeWarps(dbRecord.warps, width);
  const rawEndpoints = decodeEndpoints(dbRecord.endpoints, width);

  // 수식 기반 동적 색상 매핑 복원 (theme 매개변수 적용)
  const endpoints: UnifiedEndpoint[] = rawEndpoints.map((ep, idx) => {
    const colorId = idx + 1;
    const colorInfo = getProceduralColor(idx, 'hsl', theme, 'wrap');
    return {
      color_id: colorId,
      color: colorInfo.hex,
      start: ep.start,
      end: ep.end,
    };
  });

  const warps: UnifiedWarp[] = rawWarps.map((w, idx) => {
    const warpId = idx + 1;
    const colorInfo = getProceduralColor(idx, 'hsl', theme === 'neon' ? 'pastel' : 'neon', 'wrap');
    return {
      id: warpId,
      cell_a: w.cell_a,
      cell_b: w.cell_b,
      color: colorInfo.hex,
    };
  });


  return {
    seed: dbRecord.seed,
    width,
    height,
    obstacles,
    bridges,
    warps,
    endpoints,
    grid: [],
    ncdi: dbRecord.ncdi,
    difficulty: calculateDifficultyFromNcdi(dbRecord.ncdi),
    min_moves: dbRecord.minMoves,
    min_k: dbRecord.minK,
    max_k: dbRecord.maxK,
  };
}

/**
 * UnifiedBoard 객체를 DB 레코드용 바이너리(Buffer) 형태로 직렬화
 */
export function serializeBoardForDb(board: UnifiedBoard): {
  seed: string;
  width: number;
  height: number;
  obstacles: Buffer;
  bridges: Buffer;
  warps: Buffer;
  endpoints: Buffer;
  ncdi: number;
  minMoves: number;
  minK: number;
  maxK: number;
} {
  const { width, height } = board;

  const obstaclesBuf = Buffer.from(encode2DPoints(board.obstacles, width, height));
  const bridgesBuf = Buffer.from(encode2DPoints(board.bridges, width, height));
  const warpsBuf = Buffer.from(encodeWarps(board.warps, width, height));
  const endpointsBuf = Buffer.from(encodeEndpoints(board.endpoints, width, height));

  return {
    seed: board.seed,
    width,
    height,
    obstacles: obstaclesBuf,
    bridges: bridgesBuf,
    warps: warpsBuf,
    endpoints: endpointsBuf,
    ncdi: board.ncdi,
    minMoves: board.min_moves,
    minK: board.min_k || 0,
    maxK: board.max_k || 0,
  };
}
