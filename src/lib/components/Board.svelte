<!--
// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 캔버스 드로잉 및 드래그 보간 인터랙션을 Board.svelte로 이관하여 UI 렌더링 성능 최적화 및 뷰포트 결합도를 대폭 낮춥니다.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { GameSession } from '$lib/state/gameSession.svelte';
  import { 
    interpolatePath as engineInterpolatePath, 
    processIntersection as engineProcessIntersection, 
    rollbackPath as engineRollbackPath, 
    isNormalAdjacent as engineIsNormalAdjacent, 
    getDirection as engineGetDirection
  } from '$lib/shared/traceEngine';

  let { session }: { session: GameSession } = $props();

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let gridEl = $state<HTMLDivElement | null>(null);

  // 드래그 진행 상태 변수들
  let isDrawing = false;
  let currentDragStartPacketIdx = -1;

  function getCellIndex(clientX: number, clientY: number) {
    if (!gridEl || !session.level) return -1;
    const rect = gridEl.getBoundingClientRect();
    
    // 드래그가 캔버스 그리드 경계선을 벗어났을 때도 보간 지원을 위해 클램프 처리
    const clampedX = Math.max(rect.left, Math.min(clientX, rect.right - 0.1));
    const clampedY = Math.max(rect.top, Math.min(clientY, rect.bottom - 0.1));
    
    const cellW = rect.width / session.level.width;
    const cellH = rect.height / session.level.height;
    
    const col = Math.floor((clampedX - rect.left) / cellW);
    const row = Math.floor((clampedY - rect.top) / cellH);
    
    if (col >= 0 && col < session.level.width && row >= 0 && row < session.level.height) {
      return row * session.level.width + col;
    }
    return -1;
  }

  function getCellCenter(cellIndex: number) {
    if (!session.level || !gridEl) return null;
    const r = Math.floor(cellIndex / session.level.width);
    const c = cellIndex % session.level.width;
    
    const gridRect = gridEl.getBoundingClientRect();
    const cellW = gridRect.width / session.level.width;
    const cellH = gridRect.height / session.level.height;
    
    const x = gridRect.left + c * cellW + cellW / 2;
    const y = gridRect.top + r * cellH + cellH / 2;
    return { x, y };
  }

  function interpolatePath(from: number, to: number, width: number): number[] {
    if (!session.level) return [];
    const engineLevel = session.getEngineLevel();
    const gridRect = gridEl ? gridEl.getBoundingClientRect() : null;
    return engineInterpolatePath(from, to, engineLevel, session.activeColorId!, session.committedPaths, session.draftPath, {
      currentClientX: session.currentClientX,
      currentClientY: session.currentClientY,
      cellCenterFn: getCellCenter,
      gridRect: gridRect ? {
        left: gridRect.left,
        top: gridRect.top,
        width: gridRect.width,
        height: gridRect.height
      } : null
    }, session.pathCutRule);
  }

  function startDraw(clientX: number, clientY: number) {
    if (session.isReplaying || session.isGameCompleted || !session.level) return;
    const idx = getCellIndex(clientX, clientY);
    if (idx === -1 || session.obstacles.includes(idx)) return;

    let targetColorId = null;
    let startFromIdx = -1;

    // 끝점(Endpoint) 터치 검사
    const ep = session.endpoints.find((e: any) => e.start === idx || e.end === idx);
    if (ep) {
      targetColorId = ep.colorId;
      startFromIdx = idx;
    } else {
      // 기존 경로 드래그 재개 검사
      for (const [colorId, path] of Object.entries(session.committedPaths)) {
        if (path.includes(idx)) {
          targetColorId = parseInt(colorId);
          startFromIdx = idx;
          break;
        }
      }
    }

    if (targetColorId) {
      if (!session.hasStartedTimer) {
        session.hasStartedTimer = true;
        session.gameStartTime = Date.now();
        if (session.timerInterval) clearInterval(session.timerInterval);
        session.timerInterval = setInterval(() => {
          if (!session.isReplaying && !session.showClearModal) {
            session.gameTimer++;
          }
        }, 1000);
      }
      if (gridEl) {
        const gridRect = gridEl.getBoundingClientRect();
        session.mouseX = clientX - gridRect.left;
        session.mouseY = clientY - gridRect.top;
      }
      isDrawing = true;
      session.activeColorId = targetColorId;
      
      session.pushToUndoStack();

      session.originalCommittedPaths = JSON.parse(JSON.stringify(session.committedPaths));
      session.draftPaths = JSON.parse(JSON.stringify(session.committedPaths));

      const ep = session.endpoints.find((e: any) => e.colorId === targetColorId);
      const existingPath = session.committedPaths[targetColorId];
      const isClickingEndpoint = ep && (ep.start === startFromIdx || ep.end === startFromIdx);

      if (existingPath && existingPath.length > 0 && !isClickingEndpoint) {
        const elemIdx = existingPath.indexOf(startFromIdx);
        if (elemIdx !== -1) {
          const isStartEpAttached = existingPath[0] === ep.start || existingPath[0] === ep.end;
          const isEndEpAttached = existingPath[existingPath.length - 1] === ep.start || existingPath[existingPath.length - 1] === ep.end;
          const isCompleted = isStartEpAttached && isEndEpAttached;

          if (isCompleted) {
            const pathA = existingPath.slice(0, elemIdx + 1);
            const pathB = existingPath.slice(elemIdx);
            if (pathB.length > pathA.length) {
              session.draftPath = [...pathB].reverse();
            } else {
              session.draftPath = pathA;
            }
          } else {
            if (isStartEpAttached) {
              session.draftPath = existingPath.slice(0, elemIdx + 1);
            } else {
              const pathB = existingPath.slice(elemIdx);
              session.draftPath = [...pathB].reverse();
            }
          }
        } else {
          session.draftPath = [startFromIdx];
        }
      } else {
        session.draftPath = [startFromIdx];
      }
      session.draftPaths[session.activeColorId!] = session.draftPath;

      // 패킷 기록 시작
      const now = Date.now();
      session.lastMoveTime = now;
      const startQuotient = Math.floor((now - session.gameStartTime) / 100);
      
      session.currentDragSessionId++;
      currentDragStartPacketIdx = session.packetLog.length;
      session.packetLog = [...session.packetLog, {
        quotient: startQuotient,
        startCell: startFromIdx,
        colorId: targetColorId,
        dragSessionId: session.currentDragSessionId,
        moves: []
      }];

      session.addLog(`드래그 개시: 색상 ${session.activeColorId}, 시작점 ${startFromIdx}`, 'system');
      drawPaths();
    }
  }

  function moveDraw(clientX: number, clientY: number) {
    if (!isDrawing || session.activeColorId === null || !session.level) return;
    const idx = getCellIndex(clientX, clientY);
    const isBacktrack = session.draftPath.includes(idx);

    if (gridEl) {
      const gridRect = gridEl.getBoundingClientRect();
      session.mouseX = clientX - gridRect.left;
      session.mouseY = clientY - gridRect.top;
    }

    if (idx === -1) {
      drawPaths();
      return;
    }

    const lastCell = session.draftPath[session.draftPath.length - 1];
    if (lastCell === idx) {
      drawPaths();
      return;
    }

    // 마우스/터치 진행률에 기반한 셀 삽입 판정
    const lp = getCellCenter(lastCell);
    if (lp && canvasEl && gridEl) {
      const gridRect = gridEl.getBoundingClientRect();
      const cellW = gridRect.width / session.level.width;
      const cellH = gridRect.height / session.level.height;
      const lastX = lp.x - gridRect.left;
      const lastY = lp.y - gridRect.top;
      
      const intermediateCells = interpolatePath(lastCell, idx, session.level.width);
      if (intermediateCells.length === 0) return;

      const firstStepCell = intermediateCells[0];
      const isBacktrack = session.draftPath.includes(firstStepCell);

      if (!isBacktrack) {
        const firstTp = getCellCenter(firstStepCell);
        if (firstTp) {
          const firstTargetX = firstTp.x - gridRect.left;
          const firstTargetY = firstTp.y - gridRect.top;
          
          let firstPct = 0;
          if (Math.abs(firstTargetX - lastX) > 2) {
            firstPct = Math.abs(session.mouseX - lastX) / cellW;
          } else if (Math.abs(firstTargetY - lastY) > 2) {
            firstPct = Math.abs(session.mouseY - lastY) / cellH;
          }

          const isTargetOccupied = Object.entries(session.committedPaths).some(([cIdStr, p]) => {
            return parseInt(cIdStr) !== session.activeColorId && p.includes(firstStepCell);
          });
          
          const ep = session.endpoints.find((e: any) => e.colorId === session.activeColorId);
          const targetEpCell = ep ? (session.draftPath[0] === ep.start ? ep.end : ep.start) : -1;
          const isTargetEp = firstStepCell === targetEpCell;
          const isAdjacentToTargetEp = targetEpCell !== -1 && engineIsNormalAdjacent(firstStepCell, targetEpCell);

          let threshold = isTargetOccupied ? session.collisionInsertionThreshold : session.normalInsertionThreshold;
          if (isTargetEp) {
            threshold = Math.min(threshold, 0.15);
          } else if (isAdjacentToTargetEp) {
            threshold = Math.min(threshold, 0.35);
          }

          if (firstPct < threshold) {
            drawPaths();
            return;
          }
        }
      }
    }

    const intermediateCells = interpolatePath(lastCell, idx, session.level.width);
    if (intermediateCells.length === 0) return;

    let currentLastCell = lastCell;
    for (const next of intermediateCells) {
      if (session.obstacles.includes(next)) break;

      const ep = session.endpoints.find((e: any) => e.colorId === session.activeColorId);
      const idxInPath = session.draftPath.indexOf(next);

      // 이미 완성된 선로 가드
      const isCompleted = ep && session.draftPath.length >= 2 && (
        (session.draftPath[0] === ep.start && session.draftPath[session.draftPath.length - 1] === ep.end) ||
        (session.draftPath[0] === ep.end && session.draftPath[session.draftPath.length - 1] === ep.start)
      );
      if (isCompleted && idxInPath === -1 && !isBacktrack) {
        break;
      }

      // 다른 색상 endpoints 침범 방지
      const otherEp = session.endpoints.find((e: any) => e.colorId !== session.activeColorId && (e.start === next || e.end === next));
      if (otherEp) break;

      // 교량 일직선 교차 무결성 검사
      if (session.bridges.includes(currentLastCell) && session.draftPath.length >= 2) {
        const entryCell = session.draftPath[session.draftPath.length - 2];
        const entryDir = engineGetDirection(entryCell, currentLastCell, session.level.width);
        const currentDir = engineGetDirection(currentLastCell, next, session.level.width);
        if (entryDir !== currentDir) break;
      }

      if (idxInPath !== -1) {
        // 백트래킹(역추적 잘라내기)
        const dir = engineGetDirection(currentLastCell, next, session.level.width);
        const now = Date.now();
        let delta = now - session.lastMoveTime;

        if (delta > 255) {
          const newQuotient = Math.floor((now - session.gameStartTime) / 100);
          session.packetLog = [...session.packetLog, {
            quotient: newQuotient,
            startCell: currentLastCell,
            colorId: session.activeColorId,
            dragSessionId: session.currentDragSessionId,
            moves: []
          }];
          delta = 0;
        }

        const latestPacket = session.packetLog[session.packetLog.length - 1];
        if (latestPacket) {
          latestPacket.moves.push({ delta: Math.min(delta, 255), direction: dir });
        }
        session.lastMoveTime = now;

        session.draftPath = session.draftPath.slice(0, idxInPath + 1);
        session.addLog(`자가 교차: 인덱스 ${next}로 잘라내기`, 'system');
      } else {
        const dir = engineGetDirection(currentLastCell, next, session.level.width);
        const now = Date.now();
        let delta = now - session.lastMoveTime;

        if (delta > 255) {
          const newQuotient = Math.floor((now - session.gameStartTime) / 100);
          session.packetLog = [...session.packetLog, {
            quotient: newQuotient,
            startCell: currentLastCell,
            colorId: session.activeColorId,
            dragSessionId: session.currentDragSessionId,
            moves: []
          }];
          delta = 0;
        }

        const latestPacket = session.packetLog[session.packetLog.length - 1];
        if (latestPacket) {
          latestPacket.moves.push({ delta: Math.min(delta, 255), direction: dir });
        }
        session.lastMoveTime = now;

        session.draftPath = [...session.draftPath, next];

        // 워프 게이트 순간이동 판정
        const warp = session.warps.find((w: any) => w.cellA === next || w.cellB === next);
        if (warp) {
          const dest = warp.cellA === next ? warp.cellB : warp.cellA;
          session.draftPath = [...session.draftPath, dest];
          session.addLog(`워프 관문 순간이동: ${next} -> ${dest}`, 'system');
        }
      }
      currentLastCell = session.draftPath[session.draftPath.length - 1];
    }

    // [실시간 궤적 훼손 복원 및 인터섹션 연산 적용]
    const engineLevel = session.getEngineLevel();
    const gridRect = gridEl ? gridEl.getBoundingClientRect() : null;
    const nextDraftPaths = engineProcessIntersection(
      session.originalCommittedPaths,
      session.activeColorId,
      session.draftPath,
      engineLevel,
      {
        clientX,
        clientY,
        cellCenterFn: getCellCenter,
        gridRect: gridRect ? {
          left: gridRect.left,
          top: gridRect.top,
          width: gridRect.width,
          height: gridRect.height
        } : null
      },
      session.pathCutRule
    );

    for (const [cIdStr, path] of Object.entries(nextDraftPaths)) {
      const cId = parseInt(cIdStr);
      if (cId !== session.activeColorId) {
        const origPath = session.originalCommittedPaths[cId] || [];
        if (origPath.length > path.length) {
          session.addLog(`색상 ${cId} 선 덮어쓰기 잘림 (중앙 영역 트리거)`, 'system');
        }
      }
    }
    session.draftPaths = nextDraftPaths;

    drawPaths();
  }

  function endDraw() {
    if (!isDrawing || !session.level) return;
    isDrawing = false;

    if (session.activeColorId !== null) {
      const ep = session.endpoints.find((e: any) => e.colorId === session.activeColorId);
      
      if (session.draftPath.length >= 2) {
        let isPathIdentical = true;
        for (let cId = 1; cId <= session.endpoints.length; cId++) {
          const orig = session.originalCommittedPaths[cId] || [];
          const next = session.draftPaths[cId] || [];
          if (orig.length !== next.length || !orig.every((val, i) => val === next[i])) {
            isPathIdentical = false;
            break;
          }
        }

        session.committedPaths = JSON.parse(JSON.stringify(session.draftPaths));

        if (isPathIdentical) {
          session.addLog('경로 변화 없음: 시도횟수 유지 (패킷로그 보존)', 'system');
        } else {
          session.dragSessionCount++;
          if (session.activeColorId !== session.lastMovedColorId) {
            session.moveCount++;
            session.lastMovedColorId = session.activeColorId;
          }
        }
        
        const hasConnected = (
          (session.draftPath[0] === ep.start && session.draftPath[session.draftPath.length - 1] === ep.end) ||
          (session.draftPath[0] === ep.end && session.draftPath[session.draftPath.length - 1] === ep.start)
        );

        if (hasConnected) {
          const latestPacket = session.packetLog[session.packetLog.length - 1];
          session.addLog(`[패킷] Header [${latestPacket?.quotient}, ${latestPacket?.startCell}], Moves: ${latestPacket?.moves.length}개`, 'packet');
          session.addLog(`색상 ${session.activeColorId} 연결 완료!`, 'success');
        } else {
          session.addLog(`색상 ${session.activeColorId} 미완성 경로 저장`, 'system');
        }
      } else {
        // draftPath가 1칸이거나 비어 있음 → 드래그 무효 취소.
        // startDraw에서 push된 undo 엔트리도 pop해서 이전 상태를 오염시키지 않도록 함.
        session.undoHistory = session.undoHistory.slice(0, -1);
        session.draftPaths = engineRollbackPath(session.committedPaths, session.activeColorId);
        if (currentDragStartPacketIdx !== -1) {
          session.packetLog = session.packetLog.slice(0, currentDragStartPacketIdx);
        }
        session.addLog('드래그 무효화 롤백 처리 (undo 엔트리 제거, 패킷 로그 제외)', 'system');
      }

      session.activeColorId = null;
      session.draftPath = [];
      drawPaths();
      session.checkWinCondition();
    }
  }

  function drawPaths() {
    if (!canvasEl || !session.level) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    const cellW = canvasEl.width / session.level.width;
    const cellH = canvasEl.height / session.level.height;
    
    const pathsToRender = session.activeColorId !== null ? session.draftPaths : session.committedPaths;

    const sortedEntries = Object.entries(pathsToRender).sort((a, b) => {
      if (session.activeColorId !== null) {
        if (parseInt(a[0]) === session.activeColorId) return 1;
        if (parseInt(b[0]) === session.activeColorId) return -1;
      }
      return 0;
    });

    for (const [colorIdStr, path] of sortedEntries) {
      if (!path || path.length < 1) continue;
      const ep = session.endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
      if (!ep) continue;

      ctx.strokeStyle = ep.color;
      ctx.lineWidth = cellW * session.lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = ep.color;
      ctx.shadowBlur = 12;

      ctx.beginPath();
      for (let i = 0; i < path.length; i++) {
        const idx = path[i];
        
        let px = 0;
        let py = 0;
        const cellEl = gridEl?.children[idx] as HTMLElement;
        if (cellEl) {
          px = cellEl.offsetLeft + cellEl.offsetWidth / 2;
          py = cellEl.offsetTop + cellEl.offsetHeight / 2;
        } else {
          const r = Math.floor(idx / session.level.width) + 0.5;
          const c = (idx % session.level.width) + 0.5;
          px = c * cellW;
          py = r * cellH;
        }

        const isWarp = i > 0 && !engineIsNormalAdjacent(path[i-1], idx);
        if (isWarp) {
          ctx.lineTo(px, py);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(px, py);
        } else {
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }

        // LERP 보간 선 꼬리 그리기
        if (i === path.length - 1 && session.activeColorId === parseInt(colorIdStr) && canvasEl) {
          const ep = session.endpoints.find((e: any) => e.colorId === session.activeColorId);
          const isFlowCompleted = ep && path.length >= 2 && (
            (path[0] === ep.start && path[path.length - 1] === ep.end) ||
            (path[0] === ep.end && path[path.length - 1] === ep.start)
          );
          if (!isFlowCompleted) {
            const dx = session.mouseX - px;
            const dy = session.mouseY - py;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
              const isHorizontal = Math.abs(dx) > Math.abs(dy);
              const r = Math.floor(idx / session.level.width);
              const c = idx % session.level.width;
              let targetIdx = -1;

              if (isHorizontal) {
                const stepC = dx > 0 ? 1 : -1;
                const targetC = c + stepC;
                if (targetC >= 0 && targetC < session.level.width) {
                  targetIdx = r * session.level.width + targetC;
                }
              } else {
                const stepR = dy > 0 ? 1 : -1;
                const targetR = r + stepR;
                if (targetR >= 0 && targetR < session.level.height) {
                  targetIdx = targetR * session.level.width + c;
                }
              }

              if (targetIdx !== -1 && !session.obstacles.includes(targetIdx) && !path.includes(targetIdx)) {
                const otherEp = session.endpoints.find((e: any) => e.colorId !== session.activeColorId && (e.start === targetIdx || e.end === targetIdx));
                if (!otherEp) {
                  const targetEl = gridEl?.children[targetIdx] as HTMLElement;
                  let tx = 0, ty = 0;
                  if (targetEl) {
                    tx = targetEl.offsetLeft + targetEl.offsetWidth / 2;
                    ty = targetEl.offsetTop + targetEl.offsetHeight / 2;
                  } else {
                    const tr = Math.floor(targetIdx / session.level.width) + 0.5;
                    const tc = (targetIdx % session.level.width) + 0.5;
                    tx = tc * cellW;
                    ty = tr * cellH;
                  }

                  let progress = 0;
                  if (isHorizontal) {
                    progress = (tx - px !== 0) ? dx / (tx - px) : 0;
                  } else {
                    progress = (ty - py !== 0) ? dy / (ty - py) : 0;
                  }
                  progress = Math.max(0, Math.min(1, progress));

                  const progX = px + (tx - px) * progress;
                  const progY = py + (ty - py) * progress;
                  ctx.lineTo(progX, progY);
                }
              }
            }
          }
        }
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // 디버그용 서버 시뮬레이션 복원 궤적 (노란색 점선)
    if (session.serverSimulatedPaths && session.showServerOverlay && session.level) {
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = cellW * 0.12;
      ctx.shadowBlur = 0;
      for (const [colorIdStr, path] of Object.entries(session.serverSimulatedPaths)) {
        if (!path || path.length < 1) continue;
        const ep = session.endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
        if (!ep) continue;

        ctx.strokeStyle = '#eab308';
        ctx.beginPath();
        for (let i = 0; i < path.length; i++) {
          const idx = path[i];
          let px = 0;
          let py = 0;
          const cellEl = gridEl?.children[idx] as HTMLElement;
          if (cellEl) {
            px = cellEl.offsetLeft + cellEl.offsetWidth / 2;
            py = cellEl.offsetTop + cellEl.offsetHeight / 2;
          } else {
            const r = Math.floor(idx / session.level.width) + 0.5;
            const c = (idx % session.level.width) + 0.5;
            px = c * cellW;
            py = r * cellH;
          }

          const isWarp = i > 0 && !engineIsNormalAdjacent(path[i-1], idx);
          if (isWarp) {
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(px, py);
          } else {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 디버그용 로컬 시뮬레이션 복원 궤적 (초록색 점선)
    if (session.localSimulatedPaths && session.showLocalOverlay && session.level) {
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = cellW * 0.08;
      ctx.shadowBlur = 0;
      for (const [colorIdStr, path] of Object.entries(session.localSimulatedPaths)) {
        if (!path || path.length < 1) continue;
        const ep = session.endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
        if (!ep) continue;

        ctx.strokeStyle = '#22c55e';
        ctx.beginPath();
        for (let i = 0; i < path.length; i++) {
          const idx = path[i];
          let px = 0;
          let py = 0;
          const cellEl = gridEl?.children[idx] as HTMLElement;
          if (cellEl) {
            px = cellEl.offsetLeft + cellEl.offsetWidth / 2;
            py = cellEl.offsetTop + cellEl.offsetHeight / 2;
          } else {
            const r = Math.floor(idx / session.level.width) + 0.5;
            const c = (idx % session.level.width) + 0.5;
            px = c * cellW;
            py = r * cellH;
          }

          const isWarp = i > 0 && !engineIsNormalAdjacent(path[i-1], idx);
          if (isWarp) {
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(px, py);
          } else {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
  }

  function resizeCanvas() {
    if (!gridEl || !canvasEl) return;
    const rect = gridEl.getBoundingClientRect();
    canvasEl.width = rect.width;
    canvasEl.height = rect.height;
    drawPaths();
  }

  onMount(() => {
    // 세션 클래스 콜백 등록
    session.onDrawRequest = drawPaths;
    session.onResizeRequest = resizeCanvas;

    window.addEventListener('resize', resizeCanvas);

    // 포인터 이벤트 바인딩
    const onMouseDown = (e: MouseEvent) => {
      if (session.isSyncingSettings) return;
      session.currentClientX = e.clientX;
      session.currentClientY = e.clientY;
      if (gridEl && gridEl.contains(e.target as Node)) {
        startDraw(e.clientX, e.clientY);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (session.isSyncingSettings) return;
      session.currentClientX = e.clientX;
      session.currentClientY = e.clientY;
      if (gridEl) {
        const gridRect = gridEl.getBoundingClientRect();
        session.mouseX = e.clientX - gridRect.left;
        session.mouseY = e.clientY - gridRect.top;
      }
      moveDraw(e.clientX, e.clientY);
    };

    const onMouseUp = () => {
      if (session.isSyncingSettings) return;
      endDraw();
    };

    const onTouchStart = (e: TouchEvent) => {
      if (session.isSyncingSettings) return;
      if (e.touches.length > 0) {
        session.currentClientX = e.touches[0].clientX;
        session.currentClientY = e.touches[0].clientY;
        if (gridEl && gridEl.contains(e.target as Node)) {
          const target = e.target as HTMLElement;
          if (target.closest('button, select, input, a')) return;

          const idx = getCellIndex(session.currentClientX, session.currentClientY);
          if (idx !== -1 && !session.obstacles.includes(idx)) {
            if (e.cancelable) e.preventDefault();
            startDraw(e.touches[0].clientX, e.touches[0].clientY);
          }
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (session.isSyncingSettings) return;
      if (isDrawing && e.cancelable) {
        e.preventDefault();
      }
      if (e.touches.length > 0) {
        session.currentClientX = e.touches[0].clientX;
        session.currentClientY = e.touches[0].clientY;
        if (gridEl) {
          const gridRect = gridEl.getBoundingClientRect();
          session.mouseX = e.touches[0].clientX - gridRect.left;
          session.mouseY = e.touches[0].clientY - gridRect.top;
        }
        moveDraw(e.touches[0].clientX, e.touches[0].clientY);
      }
    };

    const onTouchEnd = () => {
      if (session.isSyncingSettings) return;
      endDraw();
    };

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);

    window.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);

    // Svelte 룬 변경 감지 리렌더링
    $effect(() => {
      const _a = session.activeColorId;
      const _c = session.committedPaths;
      const _d = session.draftPaths;
      const _so = session.showServerOverlay;
      const _lo = session.showLocalOverlay;
      const _sp = session.serverSimulatedPaths;
      const _lp = session.localSimulatedPaths;
      const _lw = session.lineWidth;
      
      tick().then(drawPaths);
    });

    tick().then(resizeCanvas);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  });
</script>

<div 
  bind:this={gridEl}
  class="board-grid" 
  style="grid-template-columns: repeat({session.level.width}, 1fr); grid-template-rows: repeat({session.level.height}, 1fr);"
>
  {#each Array(session.level.width * session.level.height) as _, i}
    <div 
      class="grid-cell"
      class:obstacle={session.obstacles.includes(i)}
      class:bridge-cell={session.bridges.includes(i)}
    >
      <!-- Render Warp Gates -->
      {#if session.warps.some((w: any) => w.cellA === i || w.cellB === i)}
        {@const warp = session.warps.find((w: any) => w.cellA === i || w.cellB === i)}
        <div class="warp-gate" style="color: {warp.color};"></div>
      {/if}

      <!-- Render Endpoints -->
      {#if session.endpoints.some((e: any) => e.start === i || e.end === i)}
        {@const ep = session.endpoints.find((e: any) => e.start === i || e.end === i)}
        <div class="endpoint-dot" style="background-color: {ep.color}; color: {ep.color};"></div>
      {/if}
    </div>
  {/each}
  <canvas bind:this={canvasEl} class="board-canvas"></canvas>
</div>

<style>
  .board-grid {
    display: grid;
    gap: 5px;
    position: relative;
    width: 100%;
    height: 100%;
  }

  .grid-cell {
    aspect-ratio: 1;
    background: rgba(255, 255, 255, 0.02);
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.03);
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    cursor: pointer;
    transition: background-color 0.2s;
  }

  .grid-cell:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  .grid-cell.obstacle {
    background: repeating-linear-gradient(
      45deg,
      rgba(0, 0, 0, 0.6),
      rgba(0, 0, 0, 0.6) 10px,
      rgba(255, 255, 255, 0.03) 10px,
      rgba(255, 255, 255, 0.03) 20px
    );
    border-color: rgba(0, 0, 0, 0.9);
    cursor: not-allowed;
  }

  .endpoint-dot {
    width: 45%;
    height: 45%;
    border-radius: 50%;
    position: absolute;
    z-index: 2;
    pointer-events: none;
    animation: pulse-glow-dot 2s infinite ease-in-out;
  }

  @keyframes pulse-glow-dot {
    0% { transform: scale(1); filter: drop-shadow(0 0 4px currentColor); }
    50% { transform: scale(1.1); filter: drop-shadow(0 0 12px currentColor); }
    100% { transform: scale(1); filter: drop-shadow(0 0 4px currentColor); }
  }

  .warp-gate {
    width: 60%;
    height: 60%;
    border-radius: 50%;
    position: absolute;
    z-index: 2;
    pointer-events: none;
    border: 2px dashed currentColor;
    display: flex;
    justify-content: center;
    align-items: center;
    animation: rotate-portal 6s linear infinite;
  }

  .warp-gate::after {
    content: '';
    width: 40%;
    height: 40%;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.35;
    filter: blur(2px);
  }

  @keyframes rotate-portal {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }

  .bridge-cell::before, .bridge-cell::after {
    content: '';
    position: absolute;
    background: rgba(255, 255, 255, 0.08);
    border-radius: 2px;
    pointer-events: none;
  }

  .bridge-cell::before {
    width: 80%;
    height: 12%;
    top: 44%;
    left: 10%;
  }

  .bridge-cell::after {
    width: 12%;
    height: 80%;
    top: 10%;
    left: 44%;
  }

  .board-canvas {
    position: absolute;
    top: 0px;
    left: 0px;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 3;
  }
</style>
