<!--
[개발명세서 - 프론트 1,2,3,4 및 완료검증] Svelte 5 기반 TraceIt 웹 클라이언트: Svelte 5 $state 룬을 사용한 양방향 Draft/Commit 렌더링, better-sqlite3 연동 API 및 패킷 검증 리플레이 플레이어 연동.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';

  // Svelte 5 States
  let currentSeed = $state(Math.random().toString(36).substring(2, 10));
  let seedInput = $state(currentSeed);
  let level = $state<any>(null);
  let activeColorId = $state<number | null>(null);
  
  let committedPaths = $state<Record<number, number[]>>({});
  let draftPaths = $state<Record<number, number[]>>({});
  let draftPath = $state<number[]>([]);
  let undoHistory = $state<Record<number, number[]>[]>([]);
  
  let moveCount = $state(0);
  let gameTimer = $state(0);
  let isReplaying = $state(false);
  let timerInterval: any = null;
  let gameStartTime = $state(0);
  let lastMoveTime = $state(0);
  let packetLog = $state<any[]>([]);
  let debugLogs = $state<Array<{ text: string; type: string }>>([]);
  let showClearModal = $state(false);
  let validationError = $state<string | null>(null);
  let boardSize = $state(5);

  // HTML Bindings
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let gridEl = $state<HTMLDivElement | null>(null);



  onMount(() => {
    loadLevelBySeed(currentSeed);
    window.addEventListener('resize', resizeCanvas);
    setupPointerEvents();
    
    return () => {
      if (timerInterval) clearInterval(timerInterval);
      window.removeEventListener('resize', resizeCanvas);
    };
  });

  function addLog(text: string, type = 'system') {
    debugLogs = [...debugLogs, { text, type }];
    // Auto-scroll logs
    setTimeout(() => {
      const container = document.getElementById('debug-log-viewer');
      if (container) container.scrollTop = container.scrollHeight;
    }, 20);
  }

  async function loadLevelBySeed(seed: string) {
    if (timerInterval) clearInterval(timerInterval);
    validationError = null;
    showClearModal = false;
    currentSeed = seed;
    seedInput = seed;

    try {
      const res = await fetch(`/api/level?seed=${encodeURIComponent(seed)}&width=${boardSize}&height=${boardSize}`);
      if (!res.ok) {
        addLog('레벨 정보 조회 실패', 'system');
        return;
      }
      const data = await res.json();
      level = data;
      boardSize = data.width;

      // Initialize paths
      committedPaths = {};
      draftPaths = {};
      level.endpoints.forEach((ep: any) => {
        committedPaths[ep.colorId] = [];
        draftPaths[ep.colorId] = [];
      });
      activeColorId = null;
      draftPath = [];
      undoHistory = [];
      moveCount = 0;
      gameTimer = 0;
      packetLog = [];
      debugLogs = [];

      gameStartTime = Date.now();
      timerInterval = setInterval(() => {
        if (!isReplaying) {
          gameTimer = Math.floor((Date.now() - gameStartTime) / 1000);
        }
      }, 1000);

      addLog(`[스테이지 로드] Seed: ${level.seed} (${level.width}x${level.height})`, 'system');
      
      await tick();
      resizeCanvas();
    } catch (e: any) {
      addLog(`서버 로드 오류: ${e.message}`, 'system');
    }
  }

  function resizeCanvas() {
    if (!gridEl || !canvasEl) return;
    const rect = gridEl.getBoundingClientRect();
    canvasEl.width = rect.width;
    canvasEl.height = rect.height;
    drawPaths();
  }

  function setupPointerEvents() {
    let isDrawing = false;

    const getCellIndex = (x: number, y: number) => {
      if (!gridEl || !level) return -1;
      const rect = gridEl.getBoundingClientRect();
      
      // Clamp coordinates to grid bounding box to support dragging outside the grid
      const clampedX = Math.max(rect.left, Math.min(x, rect.right - 0.1));
      const clampedY = Math.max(rect.top, Math.min(y, rect.bottom - 0.1));
      
      const cellW = rect.width / level.width;
      const cellH = rect.height / level.height;
      
      const col = Math.floor((clampedX - rect.left) / cellW);
      const row = Math.floor((clampedY - rect.top) / cellH);
      
      if (col >= 0 && col < level.width && row >= 0 && row < level.height) {
        return row * level.width + col;
      }
      return -1;
    };

    const interpolatePath = (from: number, to: number, width: number): number[] => {
      const path: number[] = [];
      let currR = Math.floor(from / width);
      let currC = from % width;
      const targetR = Math.floor(to / width);
      const targetC = to % width;

      let limit = 40; // Safety threshold
      while ((currR !== targetR || currC !== targetC) && limit > 0) {
        limit--;
        if (currC < targetC) currC++;
        else if (currC > targetC) currC--;
        else if (currR < targetR) currR++;
        else if (currR > targetR) currR--;
        
        path.push(currR * width + currC);
      }
      return path;
    };

    const startDraw = (clientX: number, clientY: number) => {
      if (isReplaying || !level) return;
      const idx = getCellIndex(clientX, clientY);
      if (idx === -1 || level.obstacles.includes(idx)) return;

      let targetColorId = null;
      let startFromIdx = -1;

      // Check endpoints
      const ep = level.endpoints.find((e: any) => e.start === idx || e.end === idx);
      if (ep) {
        targetColorId = ep.colorId;
        startFromIdx = idx;
      } else {
        // Check existing path
        for (const [colorId, path] of Object.entries(committedPaths)) {
          if (path.includes(idx)) {
            targetColorId = parseInt(colorId);
            startFromIdx = idx;
            break;
          }
        }
      }

      if (targetColorId) {
        isDrawing = true;
        activeColorId = targetColorId;
        
        pushToUndoStack();

        draftPaths = JSON.parse(JSON.stringify(committedPaths));
        const existingPath = committedPaths[targetColorId];
        const elemIdx = existingPath.indexOf(startFromIdx);
        if (elemIdx !== -1) {
          const isAtStartEndpoint = elemIdx === 0;
          const isAtEndEndpoint = elemIdx === existingPath.length - 1;
          
          if (isAtStartEndpoint) {
            // Treat as modification: reverse the path so it starts from the other end, keeping the path intact
            draftPath = [...existingPath].reverse();
          } else if (isAtEndEndpoint) {
            // Treat as modification: keep the path intact as is (starts from existingPath[0])
            draftPath = [...existingPath];
          } else {
            // Split path: check if completed
            const ep = level.endpoints.find((e: any) => e.colorId === targetColorId);
            const isStartEpAttached = existingPath[0] === ep.start || existingPath[0] === ep.end;
            const isEndEpAttached = existingPath[existingPath.length - 1] === ep.start || existingPath[existingPath.length - 1] === ep.end;
            const isCompleted = isStartEpAttached && isEndEpAttached;

            if (isCompleted) {
              // Completed: longer subpath survives
              const pathA = existingPath.slice(0, elemIdx + 1);
              const pathB = existingPath.slice(elemIdx);
              if (pathB.length > pathA.length) {
                draftPath = [...pathB].reverse();
              } else {
                draftPath = pathA;
              }
            } else {
              // Incomplete: always keep the side attached to the endpoint to prevent isolated fragments
              if (isStartEpAttached) {
                draftPath = existingPath.slice(0, elemIdx + 1);
              } else {
                const pathB = existingPath.slice(elemIdx);
                draftPath = [...pathB].reverse();
              }
            }
          }
        } else {
          draftPath = [startFromIdx];
        }
        draftPaths[activeColorId] = draftPath;

        // Start Packet Log
        const now = Date.now();
        lastMoveTime = now;
        const startQuotient = Math.floor((now - gameStartTime) / 100);
        packetLog = [...packetLog, {
          quotient: startQuotient,
          startCell: startFromIdx,
          moves: []
        }];

        addLog(`드래그 개시: 색상 ${activeColorId}, 시작점 ${startFromIdx}`, 'system');
        drawPaths();
      }
    };

    const moveDraw = (clientX: number, clientY: number) => {
      if (!isDrawing || activeColorId === null || !level) return;
      const idx = getCellIndex(clientX, clientY);
      if (idx === -1) return;

      const lastCell = draftPath[draftPath.length - 1];
      if (lastCell === idx) return;

      const intermediateCells = interpolatePath(lastCell, idx, level.width);
      if (intermediateCells.length === 0) return;

      let currentLastCell = lastCell;
      for (const next of intermediateCells) {
        if (level.obstacles.includes(next)) break;

        const ep = level.endpoints.find((e: any) => e.colorId === activeColorId);
        const idxInPath = draftPath.indexOf(next);

        // 1. Check if the path is already completed
        const isCompleted = ep && draftPath.length >= 2 && (
          (draftPath[0] === ep.start && draftPath[draftPath.length - 1] === ep.end) ||
          (draftPath[0] === ep.end && draftPath[draftPath.length - 1] === ep.start)
        );
        if (isCompleted && idxInPath === -1) {
          // Ignore extension past the end handle of a completed flow
          break;
        }

        // 2. Check other color's endpoints
        const otherEp = level.endpoints.find((e: any) => e.colorId !== activeColorId && (e.start === next || e.end === next));
        if (otherEp) break;

        // 3. Bridge validation
        if (level.bridges.includes(currentLastCell) && draftPath.length >= 2) {
          const entryCell = draftPath[draftPath.length - 2];
          const entryDir = getDirection(entryCell, currentLastCell);
          const currentDir = getDirection(currentLastCell, next);
          if (entryDir !== currentDir) break;
        }

        if (idxInPath !== -1) {
          // Backtracking
          draftPath = draftPath.slice(0, idxInPath + 1);
          draftPaths[activeColorId] = draftPath;
          addLog(`자가 교차: 인덱스 ${next}로 잘라내기`, 'system');
        } else {
          const dir = getDirection(currentLastCell, next);
          const now = Date.now();
          let delta = now - lastMoveTime;

          if (delta > 255) {
            const newQuotient = Math.floor((now - gameStartTime) / 100);
            packetLog = [...packetLog, {
              quotient: newQuotient,
              startCell: currentLastCell,
              moves: []
            }];
            delta = 0;
          }

          const latestPacket = packetLog[packetLog.length - 1];
          if (latestPacket) {
            latestPacket.moves.push({ delta: Math.min(delta, 255), direction: dir });
          }
          lastMoveTime = now;

          // Collision overwrite
          for (const [colorIdStr, path] of Object.entries(draftPaths)) {
            const cId = parseInt(colorIdStr);
            if (cId !== activeColorId && path.includes(next)) {
              const touchIdx = path.indexOf(next);
              draftPaths[cId] = path.slice(0, touchIdx);
              addLog(`색상 ${cId} 선 덮어쓰기 잘림`, 'system');
            }
          }

          draftPath = [...draftPath, next];
          draftPaths[activeColorId] = draftPath;

          // Warp portals
          const warp = level.warps.find((w: any) => w.cellA === next || w.cellB === next);
          if (warp) {
            const dest = warp.cellA === next ? warp.cellB : warp.cellA;
            draftPath = [...draftPath, dest];
            draftPaths[activeColorId] = draftPath;
            addLog(`워프 관문 순간이동: ${next} -> ${dest}`, 'system');
          }
        }
        currentLastCell = draftPath[draftPath.length - 1];
      }
      drawPaths();
    };

    const endDraw = () => {
      if (!isDrawing || !level) return;
      isDrawing = false;

      if (activeColorId !== null) {
        const ep = level.endpoints.find((e: any) => e.colorId === activeColorId);
        
        // We allow committing incomplete paths as long as it has elements
        if (draftPath.length >= 1) {
          committedPaths = JSON.parse(JSON.stringify(draftPaths));
          moveCount++;
          
          const hasConnected = (
            (draftPath[0] === ep.start && draftPath[draftPath.length - 1] === ep.end) ||
            (draftPath[0] === ep.end && draftPath[draftPath.length - 1] === ep.start)
          );

          if (hasConnected) {
            const latestPacket = packetLog[packetLog.length - 1];
            addLog(`[패킷] Header [${latestPacket?.quotient}, ${latestPacket?.startCell}], Moves: ${latestPacket?.moves.length}개`, 'packet');
            addLog(`색상 ${activeColorId} 연결 완료!`, 'success');
          } else {
            addLog(`색상 ${activeColorId} 미완성 경로 저장`, 'system');
          }
        } else {
          draftPaths = JSON.parse(JSON.stringify(committedPaths));
          packetLog = packetLog.slice(0, -1);
          addLog('드래그 무효화 롤백', 'system');
        }

        activeColorId = null;
        draftPath = [];
        drawPaths();
        checkWinCondition();
      }
    };

    // Attach listeners
    window.addEventListener('mousedown', (e) => {
      if (gridEl && gridEl.contains(e.target as Node)) {
        startDraw(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mousemove', (e) => moveDraw(e.clientX, e.clientY));
    window.addEventListener('mouseup', endDraw);

    window.addEventListener('touchstart', (e) => {
      if (gridEl && gridEl.contains(e.target as Node) && e.touches.length > 0) {
        startDraw(e.touches[0].clientX, e.touches[0].clientY);
      }
    });
    window.addEventListener('touchmove', (e) => {
      if (e.touches.length > 0) moveDraw(e.touches[0].clientX, e.touches[0].clientY);
    });
    window.addEventListener('touchend', endDraw);
  }

  function isAdjacent(cellA: number, cellB: number) {
    if (!level) return false;
    const rA = Math.floor(cellA / level.width), cA = cellA % level.width;
    const rB = Math.floor(cellB / level.width), cB = cellB % level.width;
    const norm = (Math.abs(rA - rB) + Math.abs(cA - cB)) === 1;
    if (norm) return true;

    const warp = level.warps.find((w: any) => (w.cellA === cellA && w.cellB === cellB) || (w.cellA === cellB && w.cellB === cellA));
    return !!warp;
  }

  function getDirection(from: number, to: number) {
    if (!level) return 0;
    const rF = Math.floor(from / level.width), cF = from % level.width;
    const rT = Math.floor(to / level.width), cT = to % level.width;
    if (rT === rF - 1) return 0; // Up
    if (rT === rF + 1) return 1; // Down
    if (cT === cF - 1) return 2; // Left
    if (cT === cF + 1) return 3; // Right
    return 0; // fallback
  }

  function pushToUndoStack() {
    undoHistory = [...undoHistory, JSON.parse(JSON.stringify(committedPaths))];
    if (undoHistory.length > 50) undoHistory.shift();
  }

  function undoAction() {
    if (undoHistory.length > 0 && !isReplaying) {
      committedPaths = undoHistory.pop()!;
      draftPaths = JSON.parse(JSON.stringify(committedPaths));
      moveCount++;
      packetLog = packetLog.slice(0, -1);
      drawPaths();
      addLog('[Undo] 궤적 1회 실행 취소', 'system');
    }
  }

  function resetLevel() {
    if (isReplaying) return;
    loadLevelBySeed(currentSeed);
    addLog('[초기화] 현재 스테이지 리셋', 'system');
  }

  function drawPaths() {
    if (!canvasEl || !level) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    const cellW = canvasEl.width / level.width;
    const cellH = canvasEl.height / level.height;
    
    const pathsToRender = activeColorId !== null ? draftPaths : committedPaths;

    for (const [colorIdStr, path] of Object.entries(pathsToRender)) {
      if (!path || path.length < 2) continue;
      const ep = level.endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
      if (!ep) continue;

      ctx.strokeStyle = ep.color;
      ctx.lineWidth = cellW * 0.35;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = ep.color;
      ctx.shadowBlur = 12;

      ctx.beginPath();
      for (let i = 0; i < path.length; i++) {
        const idx = path[i];
        const r = Math.floor(idx / level.width) + 0.5;
        const c = (idx % level.width) + 0.5;
        const px = c * cellW;
        const py = r * cellH;

        const isWarp = i > 0 && !isNormalAdjacent(path[i-1], idx);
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
    ctx.shadowBlur = 0;
  }

  function isNormalAdjacent(cellA: number, cellB: number) {
    if (!level) return false;
    const rA = Math.floor(cellA / level.width), cA = cellA % level.width;
    const rB = Math.floor(cellB / level.width), cB = cellB % level.width;
    return (Math.abs(rA - rB) + Math.abs(cA - cB)) === 1;
  }

  function getFinishedFlows() {
    if (!level) return 0;
    let finished = 0;
    level.endpoints.forEach((ep: any) => {
      const path = committedPaths[ep.colorId];
      if (path && path.length >= 2 && 
          ((path[0] === ep.start && path[path.length - 1] === ep.end) || 
           (path[0] === ep.end && path[path.length - 1] === ep.start))) {
        finished++;
      }
    });
    return finished;
  }

  function getPercentCoverage() {
    if (!level) return '0%';
    const usableCells = level.width * level.height - level.obstacles.length;
    const filledSet = new Set<number>();
    for (const path of Object.values(committedPaths)) {
      path.forEach(c => filledSet.add(c));
    }
    return `${Math.floor((filledSet.size / usableCells) * 100)}%`;
  }

  function checkWinCondition() {
    if (!level) return;
    
    // Check connection
    let allConnected = true;
    for (const ep of level.endpoints) {
      const path = committedPaths[ep.colorId];
      const connected = path && path.length >= 2 && (
        (path[0] === ep.start && path[path.length - 1] === ep.end) ||
        (path[0] === ep.end && path[path.length - 1] === ep.start)
      );
      if (!connected) {
        allConnected = false;
        break;
      }
    }
    if (!allConnected) return;

    // Check cells filled
    const usableCells = [];
    for (let i = 0; i < level.width * level.height; i++) {
      if (!level.obstacles.includes(i)) usableCells.push(i);
    }
    const filledSet = new Set<number>();
    for (const path of Object.values(committedPaths)) {
      path.forEach(c => filledSet.add(c));
    }
    const allFilled = usableCells.every(c => filledSet.has(c));
    if (!allFilled) return;

    // Check overlaps
    const cellCounts: Record<number, number> = {};
    usableCells.forEach(c => cellCounts[c] = 0);
    for (const path of Object.values(committedPaths)) {
      path.forEach(c => {
        if (cellCounts[c] !== undefined) cellCounts[c]++;
      });
    }

    let overlapViolation = false;
    for (const [cell, count] of Object.entries(cellCounts)) {
      const cellIdx = parseInt(cell);
      if (level.bridges.includes(cellIdx)) {
        if (count > 2) overlapViolation = true;
      } else {
        if (count > 1) overlapViolation = true;
      }
    }
    if (overlapViolation) return;

    // Trigger Server Validation
    submitReplay();
  }

  async function submitReplay() {
    addLog('서버 완료 검증 요청 중...', 'system');
    validationError = null;

    try {
      const res = await fetch('/api/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          levelId: level.id,
          success: true,
          moveCount,
          timeTaken: gameTimer,
          packets: packetLog
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        addLog('[서버 검증 완료] 무결성 패킷 검증 성공!', 'success');
        showClearModal = true;
        if (timerInterval) clearInterval(timerInterval);
      } else {
        validationError = data.error || '검증 실패';
        addLog(`[서버 검증 거부] ${validationError}`, 'system');
      }
    } catch (e: any) {
      addLog(`서버 검증 전송 오류: ${e.message}`, 'system');
    }
  }

  async function playReplay() {
    if (packetLog.length === 0 || !level) {
      addLog('[오류] 재생할 패킷 로그가 없습니다.', 'system');
      return;
    }

    isReplaying = true;
    addLog('[리플레이] 궤적 재생을 수행합니다...', 'system');

    const originalPaths = JSON.parse(JSON.stringify(committedPaths));
    level.endpoints.forEach((ep: any) => {
      committedPaths[ep.colorId] = [];
    });
    drawPaths();

    let packetIdx = 0;
    let moveIdx = 0;
    let currentPosition = -1;
    let activeColor: number | null = null;

    function step() {
      if (packetIdx >= packetLog.length) {
        committedPaths = originalPaths;
        drawPaths();
        isReplaying = false;
        addLog('[리플레이 완료] 원본 복구됨', 'system');
        return;
      }

      const packet = packetLog[packetIdx];
      if (moveIdx === 0) {
        const ep = level.endpoints.find((e: any) => e.start === packet.startCell || e.end === packet.startCell);
        if (ep) {
          activeColor = ep.colorId;
          committedPaths[activeColor] = [packet.startCell];
          currentPosition = packet.startCell;
        } else {
          packetIdx++;
          setTimeout(step, 100);
          return;
        }
      }

      if (packet.moves.length === 0 || moveIdx >= packet.moves.length) {
        packetIdx++;
        moveIdx = 0;
        setTimeout(step, 300);
        return;
      }

      const move = packet.moves[moveIdx];
      const nextCell = getNextCell(currentPosition, move.direction);

      if (nextCell !== -1 && !level.obstacles.includes(nextCell)) {
        if (activeColor !== null) {
          committedPaths[activeColor].push(nextCell);
          currentPosition = nextCell;
          drawPaths();

          const warp = level.warps.find((w: any) => w.cellA === nextCell || w.cellB === nextCell);
          if (warp) {
            const dest = warp.cellA === nextCell ? warp.cellB : warp.cellA;
            committedPaths[activeColor].push(dest);
            currentPosition = dest;
            drawPaths();
          }
        }
        moveIdx++;
        setTimeout(step, Math.max(move.delta, 20));
      } else {
        packetIdx++;
        moveIdx = 0;
        setTimeout(step, 100);
      }
    }
    step();
  }

  function formatTime(secs: number) {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function handleCustomSeedSubmit(e: Event) {
    e.preventDefault();
    if (seedInput.trim()) {
      loadLevelBySeed(seedInput.trim());
    }
  }

  function generateRandomSeed() {
    const rand = Math.floor(Math.random() * 99999999);
    loadLevelBySeed(`Seed_${rand}`);
  }
</script>

<svelte:head>
  <title>TraceIt - Svelte 5 Neon Puzzle</title>
</svelte:head>

<main class="game-container">
  <header class="app-header">
    <div class="logo-area">
      <h1>TraceIt</h1>
      <span class="badge">Svelte 5 + Prisma 7</span>
    </div>
    
    <div class="header-actions">
      <button onclick={undoAction} disabled={undoHistory.length === 0 || isReplaying}>
        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/></svg>
        뒤로가기
      </button>
      <button onclick={resetLevel} disabled={isReplaying}>
        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>
        리셋
      </button>
    </div>
  </header>

  <div class="dashboard">
    <!-- Main Board -->
    <section class="card board-card">
      {#if level}
        <div class="stats-row">
          <div class="stat-box">
            <span class="label">난이도</span>
            <span class="value">{level.difficulty}</span>
          </div>
          <div class="stat-box">
            <span class="label">경과 시간</span>
            <span class="value">{formatTime(gameTimer)}</span>
          </div>
          <div class="stat-box">
            <span class="label">이동</span>
            <span class="value">{moveCount}</span>
          </div>
          <div class="stat-box">
            <span class="label">연결</span>
            <span class="value">{getFinishedFlows()} / {level.endpoints.length}</span>
          </div>
          <div class="stat-box">
            <span class="label">점유</span>
            <span class="value">{getPercentCoverage()}</span>
          </div>
        </div>

        <div class="board-wrapper" style="max-width: 480px; width: 100%;">
          <div 
            bind:this={gridEl}
            class="board-grid" 
            style="grid-template-columns: repeat({level.width}, 1fr); grid-template-rows: repeat({level.height}, 1fr);"
          >
            {#each Array(level.width * level.height) as _, i}
              <div 
                class="grid-cell"
                class:obstacle={level.obstacles.includes(i)}
                class:bridge-cell={level.bridges.includes(i)}
              >
                <!-- Render Warp Gates -->
                {#if level.warps.some((w: any) => w.cellA === i || w.cellB === i)}
                  {@const warp = level.warps.find((w: any) => w.cellA === i || w.cellB === i)}
                  <div class="warp-gate" style="color: {warp.color};"></div>
                {/if}

                <!-- Render Endpoints -->
                {#if level.endpoints.some((e: any) => e.start === i || e.end === i)}
                  {@const ep = level.endpoints.find((e: any) => e.start === i || e.end === i)}
                  <div class="endpoint-dot" style="background-color: {ep.color}; color: {ep.color};"></div>
                {/if}
              </div>
            {/each}
          </div>
          <canvas bind:this={canvasEl} class="board-canvas"></canvas>
        </div>
      {:else}
        <div class="loading-state">
          <p>레벨 데이터를 불러오는 중...</p>
        </div>
      {/if}
    </section>

    <!-- Side Control Panel -->
    <aside class="sidebar">
      <!-- Seed Loader -->
      <section class="card panel">
        <h2 class="panel-title">시드 / 맵 크기</h2>
        <form onsubmit={handleCustomSeedSubmit} class="seed-form">
          <input 
            type="text" 
            bind:value={seedInput} 
            placeholder="임의의 시드 텍스트..."
            required
            disabled={isReplaying}
          />
          <select bind:value={boardSize} disabled={isReplaying}>
            <option value={5}>5 x 5</option>
            <option value={6}>6 x 6</option>
            <option value={7}>7 x 7</option>
            <option value={8}>8 x 8</option>
          </select>
          <button type="submit" class="primary" disabled={isReplaying}>불러오기</button>
        </form>
        <button onclick={generateRandomSeed} class="secondary" disabled={isReplaying}>랜덤 생성</button>
      </section>



      <!-- Logs -->
      <section class="card panel flex-grow">
        <div class="panel-header-row">
          <h2 class="panel-title">궤적 로깅 분석기</h2>
          <button onclick={playReplay} class="small" disabled={isReplaying || packetLog.length === 0}>
            재생
          </button>
        </div>
        <div id="debug-log-viewer" class="log-viewer">
          {#if debugLogs.length === 0}
            <div class="log-empty">마우스로 노드를 드래그하여 연결을 시작하십시오.</div>
          {:else}
            {#each debugLogs as log}
              <div class="log-line {log.type}">{log.text}</div>
            {/each}
          {/if}
        </div>
      </section>
    </aside>
  </div>

  <!-- Win Modal Overlay -->
  {#if showClearModal}
    <div class="modal-overlay">
      <div class="modal-content">
        <h2 class="modal-title">STAGE CLEAR!</h2>
        <p class="modal-desc">
          서버의 리플레이 시뮬레이터 검증 결과, 노선 무결성 검증을 완벽하게 통과하였습니다!
        </p>
        <div class="modal-stats">
          <div class="stat-box">
            <span class="label">소요 시간</span>
            <span class="value">{formatTime(gameTimer)}</span>
          </div>
          <div class="stat-box">
            <span class="label">이동 횟수</span>
            <span class="value">{moveCount}</span>
          </div>
        </div>
        <div class="modal-buttons">
          <button class="primary" onclick={() => generateRandomSeed()}>다음 랜덤 스테이지</button>
          <button onclick={() => { showClearModal = false; }}>계속 보기</button>
        </div>
      </div>
    </div>
  {/if}
</main>

<style>
  :root {
    --primary: #6366f1;
    --primary-glow: rgba(99, 102, 241, 0.4);
    --border: rgba(255, 255, 255, 0.08);
    --bg-card: rgba(17, 24, 39, 0.7);
  }

  .game-container {
    max-width: 1100px;
    width: 100%;
    margin: 0 auto;
    padding: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .app-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid var(--border);
    padding-bottom: 1rem;
  }

  .logo-area {
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  .logo-area h1 {
    font-size: 2.2rem;
    font-weight: 800;
    background: linear-gradient(135deg, #a5b4fc 0%, #6366f1 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    letter-spacing: -0.05em;
  }

  .badge {
    background: rgba(99, 102, 241, 0.15);
    border: 1px solid rgba(99, 102, 241, 0.3);
    color: #a5b4fc;
    font-size: 0.75rem;
    padding: 0.25rem 0.6rem;
    border-radius: 999px;
    font-weight: 600;
  }

  .header-actions {
    display: flex;
    gap: 0.75rem;
  }

  button {
    font-family: inherit;
    font-weight: 600;
    font-size: 0.9rem;
    padding: 0.6rem 1.2rem;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: rgba(31, 41, 55, 0.5);
    color: #f3f4f6;
    cursor: pointer;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  button:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
    transform: translateY(-2px);
  }

  button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  button.primary {
    background: var(--primary);
    border-color: transparent;
    box-shadow: 0 0 15px var(--primary-glow);
  }

  button.primary:hover:not(:disabled) {
    background: #4f46e5;
    box-shadow: 0 0 20px rgba(99, 102, 241, 0.6);
  }

  button.secondary {
    background: transparent;
    border-color: rgba(255, 255, 255, 0.15);
  }

  button.secondary:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  button.small {
    padding: 0.35rem 0.8rem;
    font-size: 0.75rem;
    border-radius: 8px;
  }

  .dashboard {
    display: grid;
    grid-template-columns: 1.5fr 1fr;
    gap: 1.5rem;
  }

  @media (max-width: 850px) {
    .dashboard {
      grid-template-columns: 1fr;
    }
  }

  .card {
    background: var(--bg-card);
    backdrop-filter: blur(16px);
    border: 1px solid var(--border);
    border-radius: 24px;
    padding: 1.5rem;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
  }

  .board-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1.5rem;
  }

  .stats-row {
    width: 100%;
    display: flex;
    justify-content: space-around;
    background: rgba(0, 0, 0, 0.2);
    border-radius: 16px;
    padding: 0.75rem;
    border: 1px solid rgba(255, 255, 255, 0.02);
  }

  .stat-box {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .stat-box .label {
    font-size: 0.75rem;
    color: #9ca3af;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 0.25rem;
  }

  .stat-box .value {
    font-size: 1.15rem;
    font-weight: 700;
  }

  .board-wrapper {
    position: relative;
    background: #0b0f19;
    border-radius: 20px;
    padding: 10px;
    box-shadow: inset 0 4px 20px rgba(0, 0, 0, 0.8);
    touch-action: none;
  }

  .board-grid {
    display: grid;
    gap: 5px;
    position: relative;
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
    top: 10px;
    left: 10px;
    pointer-events: none;
    z-index: 3;
  }

  .sidebar {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.25rem;
  }

  .panel-title {
    font-size: 1.05rem;
    font-weight: 700;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    padding-bottom: 0.5rem;
  }

  .seed-form {
    display: flex;
    gap: 0.5rem;
  }

  .seed-form input {
    flex-grow: 1;
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.6rem 0.8rem;
    color: #f3f4f6;
    font-family: inherit;
    font-size: 0.85rem;
    outline: none;
  }

  .seed-form input:focus {
    border-color: var(--primary);
  }

  .seed-form select {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.6rem 0.8rem;
    color: #f3f4f6;
    font-family: inherit;
    font-size: 0.85rem;
    outline: none;
    cursor: pointer;
    min-width: 90px;
  }

  .seed-form select:focus {
    border-color: var(--primary);
  }

  .presets-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.5rem;
  }

  .preset-btn {
    padding: 0.5rem;
    font-size: 0.8rem;
    border-radius: 10px;
    justify-content: center;
  }

  .preset-btn.active {
    background: rgba(99, 102, 241, 0.15);
    border-color: var(--primary);
    color: #a5b4fc;
  }

  .panel-header-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    padding-bottom: 0.5rem;
  }

  .panel-header-row .panel-title {
    border-bottom: none;
    padding-bottom: 0;
  }

  .log-viewer {
    background: rgba(0, 0, 0, 0.4);
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.05);
    font-family: monospace;
    font-size: 0.75rem;
    height: 180px;
    overflow-y: auto;
    padding: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .log-empty {
    color: #6b7280;
    text-align: center;
    margin-top: 3rem;
  }

  .log-line {
    padding-left: 6px;
    border-left: 2px solid rgba(255, 255, 255, 0.15);
  }

  .log-line.system {
    color: #9ca3af;
  }

  .log-line.packet {
    color: #33ccff;
    border-left-color: rgba(51, 204, 255, 0.6);
  }

  .log-line.success {
    color: #33ff66;
    border-left-color: rgba(51, 255, 102, 0.6);
  }

  .loading-state {
    color: #9ca3af;
    padding: 4rem 0;
  }

  /* Modal Styles */
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    background: rgba(0, 0, 0, 0.85);
    z-index: 100;
    display: flex;
    justify-content: center;
    align-items: center;
    backdrop-filter: blur(10px);
  }

  .modal-content {
    background: linear-gradient(145deg, #1e1b4b 0%, #0f0b29 100%);
    border: 2px solid var(--primary);
    border-radius: 28px;
    padding: 2.5rem;
    width: 90%;
    max-width: 450px;
    text-align: center;
    box-shadow: 0 0 50px rgba(99, 102, 241, 0.4);
  }

  .modal-title {
    font-size: 2rem;
    font-weight: 800;
    margin-bottom: 1rem;
    color: #33ff66;
    text-shadow: 0 0 15px rgba(51, 255, 102, 0.5);
  }

  .modal-desc {
    color: #9ca3af;
    margin-bottom: 2rem;
    font-size: 0.95rem;
    line-height: 1.5;
  }

  .modal-stats {
    background: rgba(0, 0, 0, 0.3);
    border-radius: 16px;
    padding: 1rem;
    margin-bottom: 2rem;
    border: 1px solid rgba(255, 255, 255, 0.05);
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 1rem;
  }

  .modal-buttons {
    display: flex;
    justify-content: center;
    gap: 1rem;
  }
</style>
