// [개발명세서 - 완료검증 및 이벤트 유효성 검사 정책] 서버사이드 리플레이 및 무결성 검증기
// 전략: DB와 WASM 전체가 UnifiedBoard 2차원 [y, x] 구조를 사용하므로, 궤적 검증도 문자열 키("y,x") 방식의 2D 매핑으로 검증함.

import type { Level } from '@prisma/client';

interface Packet {
  quotient: number;
  startCell: [number, number]; // [y, x] 2차원 좌표
  moves: Array<{ delta: number; direction: number }>;
}

export function validateReplay(levelDb: Level, packetsJson: string): { valid: boolean; reason?: string } {
  let packets: Packet[];
  try {
    packets = JSON.parse(packetsJson);
  } catch (e) {
    return { valid: false, reason: "패킷 JSON 파싱 실패" };
  }

  const width = levelDb.width;
  const height = levelDb.height;

  const obstacles: [number, number][] = JSON.parse(levelDb.obstacles);
  const bridges: [number, number][] = JSON.parse(levelDb.bridges);
  const warps: Array<{ id: number; cell_a: [number, number]; cell_b: [number, number] }> = JSON.parse(levelDb.warps);
  const endpoints: Array<{ color_id: number; start: [number, number]; end: [number, number] }> = JSON.parse(levelDb.endpoints);

  const obstacleKeys = new Set(obstacles.map(o => `${o[0]},${o[1]}`));
  const bridgeKeys = new Set(bridges.map(b => `${b[0]},${b[1]}`));

  // 각 색상별 궤적 좌표 리스트
  const paths: Record<number, Array<[number, number]>> = {};
  endpoints.forEach(ep => {
    paths[ep.color_id] = [];
  });

  const coordEqual = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1];

  // 패킷으로부터 경로 재구축
  for (const packet of packets) {
    const startCell = packet.startCell;
    
    // 이 시작점과 연관된 끝점 찾기
    const ep = endpoints.find(e => coordEqual(e.start, startCell) || coordEqual(e.end, startCell));
    if (!ep) {
      return { valid: false, reason: `유효하지 않은 시작 좌표: [${startCell[0]}, ${startCell[1]}]` };
    }
    
    const colorId = ep.color_id;
    let path: Array<[number, number]> = [startCell];
    let current = startCell;

    for (const move of packet.moves) {
      const nextCell = getNextCell(current, move.direction, width, height);
      if (nextCell === null || obstacleKeys.has(`${nextCell[0]},${nextCell[1]}`)) {
        return { valid: false, reason: `경로 이탈 또는 장애물 충돌: [${current[0]}, ${current[1]}] -> 방향 ${move.direction}` };
      }

      // 자체 중첩(되돌아가기) 감지 및 가지치기
      const existingIdx = path.findIndex(c => coordEqual(c, nextCell));
      if (existingIdx !== -1) {
        path = path.slice(0, existingIdx + 1);
      } else {
        path.push(nextCell);
        
        // 워프 순간이동 감지
        const warp = warps.find(w => coordEqual(w.cell_a, nextCell) || coordEqual(w.cell_b, nextCell));
        if (warp) {
          const dest = coordEqual(warp.cell_a, nextCell) ? warp.cell_b : warp.cell_a;
          path.push(dest);
          current = dest;
          continue;
        }
      }
      current = nextCell;
    }

    paths[colorId] = path;
  }

  // 1. 모든 색상의 시작/끝 엔드포인트 연결성 검증
  for (const ep of endpoints) {
    const path = paths[ep.color_id];
    if (!path || path.length < 2) {
      return { valid: false, reason: `색상 ${ep.color_id} 연결이 완료되지 않음` };
    }
    const hasConnected = (
      (coordEqual(path[0], ep.start) && coordEqual(path[path.length - 1], ep.end)) ||
      (coordEqual(path[0], ep.end) && coordEqual(path[path.length - 1], ep.start))
    );
    if (!hasConnected) {
      return { valid: false, reason: `색상 ${ep.color_id} 엔드포인트 연결 무결성 실패` };
    }
  }

  // 2. 셀 점유 상태 검증 (미점유 빈칸 방지, 다리 제외 겹침 불가)
  const cellCounts: Record<string, number> = {};
  for (const path of Object.values(paths)) {
    path.forEach(cell => {
      const key = `${cell[0]},${cell[1]}`;
      cellCounts[key] = (cellCounts[key] || 0) + 1;
    });
  }

  // 모든 타일 검증 루프
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const key = `${r},${c}`;
      if (obstacleKeys.has(key)) {
        if ((cellCounts[key] || 0) > 0) {
          return { valid: false, reason: `장애물 셀([${r}, ${c}]) 침범 검출` };
        }
      } else {
        if ((cellCounts[key] || 0) === 0) {
          return { valid: false, reason: `미점유 빈칸 발생: 셀([${r}, ${c}])` };
        }
        if (bridgeKeys.has(key)) {
          if (cellCounts[key] > 2) {
            return { valid: false, reason: `교차로 셀([${r}, ${c}]) 허용치 초과` };
          }
        } else {
          if (cellCounts[key] > 1) {
            return { valid: false, reason: `셀 겹침 검출: 셀([${r}, ${c}])` };
          }
        }
      }
    }
  }

  return { valid: true };
}

function getNextCell(pos: [number, number], dir: number, width: number, height: number): [number, number] | null {
  const [r, c] = pos;
  let targetR = r;
  let targetC = c;
  
  if (dir === 0) targetR--;
  else if (dir === 1) targetR++;
  else if (dir === 2) targetC--;
  else if (dir === 3) targetC++;

  if (targetR >= 0 && targetR < height && targetC >= 0 && targetC < width) {
    return [targetR, targetC];
  }
  return null;
}

