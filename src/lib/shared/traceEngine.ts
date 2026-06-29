// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 클라이언트와 서버 공용의 순수 게임 룰 엔진 모듈을 구현하여, 클라이언트의 픽셀 판단 우회와 서버의 스냅샷 검증 맹신 공격을 원천 방지하고 100% 동기화된 무결성 시뮬레이션을 제공합니다.

export interface MapElement {
  type: 'obstacle' | 'bridge' | 'warp' | 'endpoint';
  cells: number[];
}

export interface EngineLevel {
  width: number;
  height: number;
  elements: MapElement[];
}

export interface EngineState {
  paths: Record<number, number[]>;
}

export interface SimulationPacket {
  quotient: number;
  startCell: number;
  colorId: number;
  dragSessionId: number;
  moves: Array<{ delta: number; direction: number }>;
}

// 1. 방향 벡터에 따른 다음 셀 이동 및 장애물 판정
export function getNextCell(cell: number, dir: number, width: number, height: number): number {
  const r = Math.floor(cell / width);
  const c = cell % width;
  let targetR = r;
  let targetC = c;
  
  if (dir === 0) targetR--;
  else if (dir === 1) targetR++;
  else if (dir === 2) targetC--;
  else if (dir === 3) targetC++;

  if (targetR >= 0 && targetR < height && targetC >= 0 && targetC < width) {
    return targetR * width + targetC;
  }
  return -1;
}

export function isNormalAdjacent(cellA: number, cellB: number, width: number): boolean {
  const rA = Math.floor(cellA / width), cA = cellA % width;
  const rB = Math.floor(cellB / width), cB = cellB % width;
  return (Math.abs(rA - rB) + Math.abs(cA - cB)) === 1;
}

// 2. 새로운 궤적이 기존 궤적을 덮어쓸 때의 배열 기반 절단 로직 (서버/클라 모두 동일 룰 적용)
export function processIntersection(
  paths: Record<number, number[]>,
  activeColorId: number,
  draftPath: number[],
  level: EngineLevel,
  clientCoords?: {
    clientX: number;
    clientY: number;
    cellCenterFn: (idx: number) => { x: number; y: number } | null;
    gridRect: { left: number; top: number; width: number; height: number } | null;
  },
  cutRule: string = 'touch'
): Record<number, number[]> {
  const nextPaths = JSON.parse(JSON.stringify(paths));
  const endpoints = level.elements.filter(e => e.type === 'endpoint').map((e, idx) => ({
    colorId: idx + 1,
    start: e.cells[0],
    end: e.cells[1]
  }));

  if (cutRule !== 'none') {
    for (const cell of draftPath) {
      for (const [colorIdStr, path] of Object.entries(nextPaths)) {
        const cId = parseInt(colorIdStr);
        if (cId !== activeColorId) {
          const touchIdx = (path as number[]).indexOf(cell);
          if (touchIdx !== -1) {
            const otherEp = endpoints.find(e => e.colorId === cId);
            const isEndpoint = otherEp && (otherEp.start === cell || otherEp.end === cell);
            if (isEndpoint) continue;

            // 마우스 좌표 침범 여부를 판단하지 않고, 닿는 즉시 덮어쓰기 및 절단을 수행
            nextPaths[cId] = (path as number[]).slice(0, touchIdx);
          }
        }
      }
    }
  }
  
  nextPaths[activeColorId] = draftPath;
  return nextPaths;
}

// 3. 궤적 무효화 시 상태 원복 처리
export function rollbackPath(paths: Record<number, number[]>, colorId: number): Record<number, number[]> {
  const nextPaths = JSON.parse(JSON.stringify(paths));
  nextPaths[colorId] = [];
  return nextPaths;
}

// 4. 경로 보간 로직 (interpolatePath)
export function interpolatePath(
  from: number,
  to: number,
  level: EngineLevel,
  activeColorId: number,
  paths: Record<number, number[]>,
  draftPath: number[],
  clientCoords?: {
    currentClientX: number;
    currentClientY: number;
    cellCenterFn: (idx: number) => { x: number; y: number } | null;
    gridRect: { left: number; top: number; width: number; height: number } | null;
  },
  cutRule: string = 'touch'
): number[] {
  const endpoints = level.elements.filter(e => e.type === 'endpoint').map((e, idx) => ({
    colorId: idx + 1,
    start: e.cells[0],
    end: e.cells[1]
  }));

  // 활성 색상의 경로가 이미 완주 지점에 도달했고, 되돌아가는 드래그가 아니면 BFS 탐색 방지
  const activeEp = endpoints.find(e => e.colorId === activeColorId);
  const isActiveCompleted = activeEp && draftPath.length >= 2 && (
    (draftPath[0] === activeEp.start && draftPath[draftPath.length - 1] === activeEp.end) ||
    (draftPath[0] === activeEp.end && draftPath[draftPath.length - 1] === activeEp.start)
  );
  const isBacktrack = draftPath.includes(to);
  if (isActiveCompleted && !isBacktrack) {
    return [];
  }
  const obstacles = level.elements.find(e => e.type === 'obstacle')?.cells || [];
  const bridges = level.elements.find(e => e.type === 'bridge')?.cells || [];
  const warps = level.elements.filter(e => e.type === 'warp').map(e => ({
    cellA: e.cells[0],
    cellB: e.cells[1]
  }));

  const obstacleSet = new Set<number>(obstacles);
  const otherOccupied = new Set<number>();
  const completedPaths = new Set<number>();

  for (const [cIdStr, existingPath] of Object.entries(paths)) {
    const cId = parseInt(cIdStr);
    if (cId !== activeColorId) {
      existingPath.forEach(c => otherOccupied.add(c));
      
      const ep = endpoints.find(e => e.colorId === cId);
      if (ep && existingPath.length >= 2) {
        const isCompleted = (
          (existingPath[0] === ep.start && existingPath[existingPath.length - 1] === ep.end) ||
          (existingPath[0] === ep.end && existingPath[existingPath.length - 1] === ep.start)
        );
        if (isCompleted) {
          existingPath.forEach(c => completedPaths.add(c));
        }
      }
    }
  }

  const activeOccupied = new Set<number>(draftPath);
  const queue: number[] = [from];
  const visited = new Set<number>([from]);
  const parentMap = new Map<number, number>();

  let found = false;

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === to) {
      found = true;
      break;
    }

    const r = Math.floor(curr / level.width);
    const c = curr % level.width;
    const neighbors: number[] = [];

    if (r > 0) neighbors.push((r - 1) * level.width + c);
    if (r < level.height - 1) neighbors.push((r + 1) * level.width + c);
    if (c > 0) neighbors.push(r * level.width + (c - 1));
    if (c < level.width - 1) neighbors.push(r * level.width + (c + 1));

    const warp = warps.find(w => w.cellA === curr || w.cellB === curr);
    if (warp) {
      const dest = warp.cellA === curr ? warp.cellB : warp.cellA;
      neighbors.push(dest);
    }

    for (const n of neighbors) {
      if (visited.has(n)) continue;
      if (obstacleSet.has(n)) continue;
      if (completedPaths.has(n) && n !== to) continue;

      const otherEp = endpoints.find(e => e.colorId !== activeColorId && (e.start === n || e.end === n));
      if (otherEp) continue;

      if (cutRule === 'none' && otherOccupied.has(n)) continue;

      if (bridges.includes(curr)) {
        const parent = parentMap.get(curr);
        if (parent !== undefined) {
          const entryDir = getDirection(parent, curr, level.width);
          const currentDir = getDirection(curr, n, level.width);
          if (entryDir !== currentDir) continue;
        }
      }

      // 다른 색상이 지나는 경로(otherOccupied)여도 보간을 항상 통과하도록 허용하여,
      // 궤적이 맞닿는 즉시 덮어쓰기가 깔끔하고 일관되게 진행되도록 만듭니다.

      visited.add(n);
      parentMap.set(n, curr);
      queue.push(n);
    }
  }

  if (!found) {
    return [];
  }

  const path: number[] = [];
  let step = to;
  while (step !== from) {
    path.push(step);
    const parent = parentMap.get(step);
    if (parent === undefined) break;
    step = parent;
  }
  return path.reverse();
}

export function getDirection(from: number, to: number, width: number): number {
  const rF = Math.floor(from / width), cF = from % width;
  const rT = Math.floor(to / width), cT = to % width;
  if (rT === rF - 1) return 0; // Up
  if (rT === rF + 1) return 1; // Down
  if (cT === cF - 1) return 2; // Left
  if (cT === cF + 1) return 3; // Right
  return 0; // fallback
}

export type SimulationResult = 
  | { success: true; paths: Record<number, number[]>; traversedEdges: Set<string> }
  | { success: false; error: string; failedPacketIndex: number; paths: Record<number, number[]> };

// 5. [사양서 1.2, 1.3] 패킷을 순차적으로 처리하되, 같은 dragSessionId 내에서는 path 를 연속 유지하고 세션 경계에서만 processIntersection 을 실행함.
// 이전 방식(세션 내 moves 전체 병합)은 delta>255 시 생성되는 중간 패킷의 startCell 정보를 소실시켜 클라이언트와 경로가 달라지는 원인이었음.
export function simulatePackets(
  level: EngineLevel,
  packets: SimulationPacket[],
  initialPaths?: Record<number, number[]>,
  cutRule: string = 'touch'
): SimulationResult {
  const endpoints = level.elements.filter(e => e.type === 'endpoint').map((e, idx) => ({
    colorId: idx + 1,
    start: e.cells[0],
    end: e.cells[1]
  }));
  const obstacles = level.elements.find(e => e.type === 'obstacle')?.cells || [];
  const bridges = level.elements.find(e => e.type === 'bridge')?.cells || [];
  const warps = level.elements.filter(e => e.type === 'warp').map(e => ({
    cellA: e.cells[0],
    cellB: e.cells[1]
  }));

  const paths: Record<number, number[]> = initialPaths ? JSON.parse(JSON.stringify(initialPaths)) : {};
  endpoints.forEach(ep => {
    if (!paths[ep.colorId]) {
      paths[ep.colorId] = [];
    }
  });

  const obstacleSet = new Set(obstacles);
  let committedPaths = JSON.parse(JSON.stringify(paths));
  const traversedEdges = new Set<string>();

  // 세션 경계 감지를 위해 현재 세션 상태를 추적
  let currentSessionId: number | null = null;
  let sessionPath: number[] = [];
  let sessionColorId: number = 0;

  // 세션을 커밋하는 내부 함수
  function commitSession() {
    if (currentSessionId === null || sessionPath.length === 0) return;
    const nextPaths = processIntersection(committedPaths, sessionColorId, sessionPath, level, undefined, cutRule);
    for (const [cIdStr, p] of Object.entries(nextPaths)) {
      paths[parseInt(cIdStr)] = p;
    }
    committedPaths = JSON.parse(JSON.stringify(paths));
  }

  for (let pktIdx = 0; pktIdx < packets.length; pktIdx++) {
    const packet = packets[pktIdx];
    const { colorId, startCell, moves, dragSessionId } = packet;

    // 세션 경계: 새로운 dragSessionId가 시작되면 이전 세션을 커밋
    if (dragSessionId !== currentSessionId) {
      commitSession();
      currentSessionId = dragSessionId;
      sessionColorId = colorId;

      const epForColor = endpoints.find(e => e.colorId === colorId);
      if (!epForColor) {
        return {
          success: false,
          error: `유효하지 않은 색상 ID: ${colorId}`,
          failedPacketIndex: pktIdx,
          paths
        };
      }

      const existingPath = committedPaths[colorId] || [];
      const isClickingEndpoint = epForColor.start === startCell || epForColor.end === startCell;
      const startIdxInPath = existingPath.indexOf(startCell);

      if (!isClickingEndpoint && startIdxInPath === -1) {
        return {
          success: false,
          error: `유효하지 않은 시작 좌표 (끝점 및 기존 경로 상에 부재): ${startCell}`,
          failedPacketIndex: pktIdx,
          paths
        };
      }

      // 세션 시작 시 초기 path 결정 (startDraw 로직과 동일)
      // 클라이언트는 endpoint 클릭 시 항상 draftPath=[startCell]로 리셋함
      if (existingPath.length > 0 && !isClickingEndpoint && startIdxInPath !== -1) {
        const elemIdx = startIdxInPath;
        const isStartEpAttached = existingPath[0] === epForColor.start || existingPath[0] === epForColor.end;
        const isEndEpAttached = existingPath[existingPath.length - 1] === epForColor.start || existingPath[existingPath.length - 1] === epForColor.end;
        const isCompleted = isStartEpAttached && isEndEpAttached;

        if (isCompleted) {
          const pathA = existingPath.slice(0, elemIdx + 1);
          const pathB = existingPath.slice(elemIdx);
          if (pathB.length > pathA.length) {
            sessionPath = [...pathB].reverse();
          } else {
            sessionPath = pathA;
          }
        } else {
          if (isStartEpAttached) {
            sessionPath = existingPath.slice(0, elemIdx + 1);
          } else {
            const pathB = existingPath.slice(elemIdx);
            sessionPath = [...pathB].reverse();
          }
        }
      } else {
        sessionPath = [startCell];
      }
    }
    // 같은 세션 내 후속 패킷: startCell 이 현재 path 의 헤드와 다르면 path 를 startCell 위치까지 되감기
    // (클라이언트가 delta>255 로 새 패킷을 생성할 때 startCell 을 현재 위치로 갱신하므로)
    else {
      if (sessionPath.length > 0 && sessionPath[sessionPath.length - 1] !== startCell) {
        const idx = sessionPath.indexOf(startCell);
        if (idx !== -1) {
          sessionPath = sessionPath.slice(0, idx + 1);
        }
        // startCell 이 path 에 없으면 현재 path 를 유지하고 moves 를 이어서 적용
      }
    }

    // moves 적용
    let current = sessionPath[sessionPath.length - 1];
    for (const move of moves) {
      const nextCell = getNextCell(current, move.direction, level.width, level.height);
      if (nextCell === -1 || obstacleSet.has(nextCell)) {
        break;
      }

      if (cutRule === 'none') {
        const isOtherOccupied = Object.entries(committedPaths).some(([cIdStr, p]) => {
          return parseInt(cIdStr) !== sessionColorId && (p as number[]).includes(nextCell);
        });
        if (isOtherOccupied) {
          break;
        }
      }

      // Bridge validation: must cross in a straight line
      if (bridges.includes(current) && sessionPath.length >= 2) {
        const entryCell = sessionPath[sessionPath.length - 2];
        const entryDir = getDirection(entryCell, current, level.width);
        if (entryDir !== move.direction) {
          break;
        }
      }

      const existingIdx = sessionPath.indexOf(nextCell);
      if (existingIdx !== -1) {
        sessionPath = sessionPath.slice(0, existingIdx + 1);
      } else {
        sessionPath.push(nextCell);

        traversedEdges.add(`${current}-${nextCell}`);
        traversedEdges.add(`${nextCell}-${current}`);

        const warp = warps.find(w => w.cellA === nextCell || w.cellB === nextCell);
        if (warp) {
          const dest = warp.cellA === nextCell ? warp.cellB : warp.cellA;
          sessionPath.push(dest);
          traversedEdges.add(`${nextCell}-${dest}`);
          traversedEdges.add(`${dest}-${nextCell}`);
          current = dest;
          continue;
        }
      }
      current = nextCell;
    }
  }

  // 마지막 세션 커밋
  commitSession();

  return { success: true, paths, traversedEdges };
}
