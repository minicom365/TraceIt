// [개발명세서 - 완료검증 및 이벤트 유효성 검사 정책] 클라이언트 스냅샷(pathsState) 공유 및 롤백 혼용 방식을 배제하고 오직 moves 패킷 궤적 복원 시뮬레이션 및 pathCutRule 동기화로만 무결성을 검증함.
// 전략: DB와 WASM 전체가 UnifiedBoard 2차원 [y, x] 구조를 사용하므로, 궤적 검증도 문자열 키("y,x") 방식의 2D 매핑으로 검증함.
// DB 컬럼 바이너리화(Bytes) 대응을 위해 1D 디코더 유틸리티를 활용하여 데이터를 복원 후 검증을 수행합니다.

import type { Level } from '@prisma/client';
import { simulatePackets, type EngineLevel, type SimulationPacket } from '../shared/traceEngine';
import { decode2DPoints, decodeEndpoints, decodeWarps } from '../shared/codec';

export function validateReplay(levelDb: Level, packetsJson: string, cutRule: string = 'touch'): { 
  valid: boolean; 
  reason?: string; 
  failedPacketIndex?: number;
  serverSimulatedPaths?: Record<number, number[]>;
} {
  let packets: SimulationPacket[];
  try {
    packets = JSON.parse(packetsJson);
  } catch (e) {
    return { valid: false, reason: "패킷 JSON 파싱 실패" };
  }

  const width = levelDb.width;
  const height = levelDb.height;

  // 바이너리(Bytes/Buffer) 데이터 디코딩
  const obstacles = decode2DPoints(new Uint8Array(levelDb.obstacles), width).map(([y, x]) => y * width + x);
  const bridges = decode2DPoints(new Uint8Array(levelDb.bridges), width).map(([y, x]) => y * width + x);
  const rawWarps = decodeWarps(new Uint8Array(levelDb.warps), width);
  const rawEndpoints = decodeEndpoints(new Uint8Array(levelDb.endpoints), width);

  const obstacleSet = new Set(obstacles);
  const bridgeSet = new Set(bridges);

  const toIdx = (coord: [number, number]) => coord[0] * width + coord[1];

  const elements: any[] = [];
  if (obstacles.length > 0) {
    elements.push({ type: 'obstacle', cells: obstacles });
  }
  if (bridges.length > 0) {
    elements.push({ type: 'bridge', cells: bridges });
  }
  for (const w of rawWarps) {
    elements.push({ type: 'warp', cells: [toIdx(w.cell_a), toIdx(w.cell_b)] });
  }
  for (const ep of rawEndpoints) {
    elements.push({ type: 'endpoint', cells: [toIdx(ep.start), toIdx(ep.end)] });
  }

  const engineLevel: EngineLevel = {
    width,
    height,
    elements
  };

  const decodedEndpoints = engineLevel.elements.filter(e => e.type === 'endpoint').map((e, idx) => ({
    color_id: idx + 1,
    start: e.cells[0],
    end: e.cells[1]
  }));

  const paths: Record<number, number[]> = {};
  decodedEndpoints.forEach(ep => {
    paths[ep.color_id] = [];
  });

  const simulationResult = simulatePackets(engineLevel, packets, paths, cutRule);
  if (!simulationResult.success) {
    return {
      valid: false,
      reason: simulationResult.error,
      failedPacketIndex: simulationResult.failedPacketIndex,
      serverSimulatedPaths: paths
    };
  }
  Object.assign(paths, simulationResult.paths);

  for (const ep of decodedEndpoints) {
    const path = paths[ep.color_id];
    if (!path || path.length < 2) {
      return { 
        valid: false, 
        reason: `색상 ${ep.color_id} 연결이 완료되지 않음`,
        serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
      };
    }
    const startIdx = ep.start;
    const endIdx = ep.end;
    const hasConnected = (
      (path[0] === startIdx && path[path.length - 1] === endIdx) ||
      (path[0] === endIdx && path[path.length - 1] === startIdx)
    );
    if (!hasConnected) {
      return { 
        valid: false, 
        reason: `색상 ${ep.color_id} 엔드포인트 연결 무결성 실패`,
        serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
      };
    }
  }

  const cellCounts: Record<number, number> = {};
  for (const path of Object.values(paths)) {
    path.forEach(cell => {
      cellCounts[cell] = (cellCounts[cell] || 0) + 1;
    });
  }

  const totalCells = width * height;
  for (let cell = 0; cell < totalCells; cell++) {
    if (obstacleSet.has(cell)) {
      if ((cellCounts[cell] || 0) > 0) {
        return { 
          valid: false, 
          reason: `장애물 셀(${cell}) 침범 검출`,
          serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
        };
      }
    } else {
      if ((cellCounts[cell] || 0) === 0) {
        return { 
          valid: false, 
          reason: `미점유 빈칸 발생: 셀(${cell})`,
          serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
        };
      }
      if (bridgeSet.has(cell)) {
        if (cellCounts[cell] > 2) {
          return { 
            valid: false, 
            reason: `교차로 셀(${cell}) 허용치 초과`,
            serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
          };
        }
      } else {
        if (cellCounts[cell] > 1) {
          return { 
            valid: false, 
            reason: `셀 겹침 검출: 셀(${cell})`,
            serverSimulatedPaths: JSON.parse(JSON.stringify(paths))
          };
        }
      }
    }
  }

  return { valid: true, serverSimulatedPaths: JSON.parse(JSON.stringify(paths)) };
}
