<!--
[개발명세서 - 프론트 1,2,3,4 및 완료검증] Svelte 5 기반 TraceIt 웹 클라이언트: Svelte 5 $state 룬을 사용한 양방향 Draft/Commit 렌더링, better-sqlite3 연동 API 및 패킷 검증 리플레이 플레이어 연동.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { 
    interpolatePath as engineInterpolatePath, 
    processIntersection as engineProcessIntersection, 
    rollbackPath as engineRollbackPath, 
    getNextCell as engineGetNextCell, 
    isNormalAdjacent as engineIsNormalAdjacent, 
    getDirection as engineGetDirection,
    simulatePackets,
    type EngineLevel
  } from '$lib/shared/traceEngine';
  import { getProceduralColor } from '$lib/shared/color';
  import Spinner from '$lib/components/Spinner.svelte';
  import { 
    type DifficultyLevel,
    getDifficultyFromLevelNumber,
    getLevelNumberFromDifficulty,
    DIFFICULTY_LIST,
    getDifficultyLabel
  } from '$lib/shared/difficulty';

  // 사용자 환경 설정 변수
  let lineWidth = $state(0.3);
  let colorTheme = $state('vivid');
  let pathCutRule = $state('touch');
  let isSyncingSettings = $state(false);
  let isGeneratingLevel = $state(false);

  // --- 사용자 설정 테이블 (동적 연관 변수) ---
  // 경로 폭과 삽입(진입) 임계값들은 서로 강한 기하학적 연관관계를 가집니다.
  // --- 사용자 설정 테이블 (동적 연관 변수) ---
  // 경로 폭과 삽입(진입) 임계값들은 Svelte 5 $derived 룬을 사용하여 선폭(lineWidth) 변경에 실시간으로 온전히 반응합니다.
  let normalInsertionThreshold = $derived(1.0 - (lineWidth * 0.85));
  // 빈칸이 아닐 경우(충돌 상황)에는 경계선(0.5)을 확실히 넘어 선폭에 비례해 조금 더(lineWidth * 0.2) 진입해야만 BFS 보간이 작동하도록 보정합니다.
  let collisionInsertionThreshold = $derived(0.5 + (lineWidth * 0.2));

  // Svelte 5 States
  let currentSeed = $state(Math.random().toString(36).substring(2, 10));
  let seedInput = $state('');
  let userId = $state('anonymous');
  let level = $state<any>(null);

  // Derived helper states matching elements list
  let endpoints = $derived(
    level?.elements?.filter((e: any) => e.type === 'endpoint').map((e: any, idx: number) => ({
      colorId: idx + 1,
      start: e.cells[0],
      end: e.cells[1],
      color: getProceduralColor(idx, 'oklch', colorTheme).hex
    })) || []
  );
  let obstacles = $derived(level?.elements?.find((e: any) => e.type === 'obstacle')?.cells || []);
  let bridges = $derived(level?.elements?.find((e: any) => e.type === 'bridge')?.cells || []);
  let warps = $derived(
    level?.elements?.filter((e: any) => e.type === 'warp').map((e: any, idx: number) => ({
      cellA: e.cells[0],
      cellB: e.cells[1],
      color: getProceduralColor(idx + 10, 'oklch', colorTheme).hex
    })) || []
  );

  let activeColorId = $state<number | null>(null);
  
  let committedPaths = $state<Record<number, number[]>>({});
  let draftPaths = $state<Record<number, number[]>>({});
  let draftPath = $state<number[]>([]);
  let originalCommittedPaths = $state<Record<number, number[]>>({});
  let undoHistory = $state<Array<{
    paths: Record<number, number[]>;
    moveCount: number;
    lastMovedColorId: number | null;
  }>>([]);
  
  let moveCount = $state(0);
  let dragSessionCount = $state(0);
  let lastMovedColorId = $state<number | null>(null);
  let gameTimer = $state(0);
  let currentDragSessionId = 0;
  let isReplaying = $state(false);
  let replayFrames = $state<any[]>([]);
  let currentFrameIdx = $state(0);
  let currentReplayTimeMs = $state(0);
  let isReplayPaused = $state(false);
  let isReplayFinished = $state(false);
  let replaySpeedMode = $state<'fast' | 'realtime'>('fast');
  let replayTimerId: any = null;
  let replayAnimationId: any = null;
  let lastTickTime = 0;
  let originalPathsBackup: any = null;
  let timerInterval: any = null;
  let gameStartTime = $state(0);
  let lastMoveTime = $state(0);
  let packetLog = $state<any[]>([]);
  let debugLogs = $state<Array<{ text: string; type: string }>>([]);
  let showClearModal = $state(false);
  let isGameCompleted = $state(false);
  let showSettingsModal = $state(false);
  let validationError = $state<string | null>(null);
  let boardSize = $state(5);
  let userStats = $state<any>(null);
  let playHistory = $state<any[]>([]);
  let selectedDifficulty = $state('Medium');
  let minSize = $state(5);
  let maxSize = $state(8);
  let currentClientX = 0;
  let currentClientY = 0;
  let mouseX = $state(0);
  let mouseY = $state(0);
  let currentDragStartPacketIdx = -1;
  let hasStartedTimer = $state(false);

  // 플레이 히스토리 필터 상태
  let historyFilter = $state<'all' | 'solved' | 'unsolved' | 'perfect'>('all');
  let filteredHistory = $derived(
    historyFilter === 'solved' ? playHistory.filter(item => item.success) :
    historyFilter === 'unsolved' ? playHistory.filter(item => !item.success) :
    historyFilter === 'perfect' ? playHistory.filter(item => item.success && item.bestMoves === item.minMoves) :
    playHistory
  );

  let completionMarks = $derived(
    (() => {
      if (replayFrames.length === 0) return [];
      const marks: any[] = [];
      const colorCompletedAt: Record<number, number> = {};
      
      for (let t = 0; t < replayFrames.length; t++) {
        const frame = replayFrames[t];
        endpoints.forEach((ep: any) => {
          const cId = ep.colorId;
          const path = frame.committedPaths[cId] || [];
          const isCompleted = path.length >= 2 && (
            (path[0] === ep.start && path[path.length - 1] === ep.end) ||
            (path[0] === ep.end && path[path.length - 1] === ep.start)
          );
          if (isCompleted && colorCompletedAt[cId] === undefined) {
            colorCompletedAt[cId] = t;
          } else if (!isCompleted && colorCompletedAt[cId] !== undefined) {
            delete colorCompletedAt[cId];
          }
        });
      }
      
      const totalDur = replayFrames[replayFrames.length - 1]?.timestamp || 1;
      
      Object.entries(colorCompletedAt).forEach(([cIdStr, frameIdx]) => {
        const cId = parseInt(cIdStr);
        const ep = endpoints.find((e: any) => e.colorId === cId);
        if (ep) {
          const framePercent = replayFrames.length > 1 ? (frameIdx / (replayFrames.length - 1)) * 100 : 0;
          const timestamp = replayFrames[frameIdx]?.timestamp || 0;
          const timePercent = totalDur > 0 ? (timestamp / totalDur) * 100 : 0;
          marks.push({
            colorId: cId,
            frameIdx,
            timestamp,
            framePercent,
            timePercent,
            color: ep.color,
            colorName: ep.colorName || `색상 ${cId}`
          });
        }
      });
      return marks;
    })()
  );


  async function updateSettings() {
    isSyncingSettings = true;
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineWidth,
          colorTheme,
          pathCutRule,
          lastPlayDifficulty: selectedDifficulty
        })
      });
      if (level && currentSeed) {
        const res = await fetch(`/api/level?seed=${encodeURIComponent(currentSeed)}&width=${boardSize}&height=${boardSize}`);
        if (res.ok) {
          const data = await res.json();
          level.elements = data.elements;
        }
      }
      drawPaths();
    } catch (e) {
      console.error('설정 저장 실패:', e);
    } finally {
      isSyncingSettings = false;
    }
  }

  async function updateSettingsDifficultyOnly(difficulty: string) {
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineWidth,
          colorTheme,
          pathCutRule,
          lastPlayDifficulty: difficulty
        })
      });
    } catch (e) {
      console.error('마지막 플레이 난이도 저장 실패:', e);
    }
  }

  // HTML Bindings
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let gridEl = $state<HTMLDivElement | null>(null);

  function handleDifficultyChange() {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const levelNum = getLevelNumberFromDifficulty(selectedDifficulty as DifficultyLevel);
      url.searchParams.set('difficulty', String(levelNum));
      url.searchParams.delete('seed');
      window.history.pushState({}, '', url.toString());
    }
  }

  onMount(() => {
    let storedUserId = localStorage.getItem('traceit_user_id');
    if (!storedUserId) {
      storedUserId = 'user_' + Math.random().toString(36).substring(2, 10);
      localStorage.setItem('traceit_user_id', storedUserId);
    }
    userId = storedUserId;

    const urlParams = new URLSearchParams(window.location.search);
    const urlSeed = urlParams.get('seed');
    const urlDifficultyParam = urlParams.get('difficulty');
    let urlDifficulty: DifficultyLevel | undefined;
    if (urlDifficultyParam) {
      const parsed = parseInt(urlDifficultyParam);
      if (!isNaN(parsed)) {
        urlDifficulty = getDifficultyFromLevelNumber(parsed);
      } else {
        urlDifficulty = urlDifficultyParam as DifficultyLevel;
      }
    }
    
    if (urlSeed) {
      currentSeed = urlSeed;
      seedInput = urlSeed;
    }
    if (urlDifficulty) {
      selectedDifficulty = urlDifficulty;
    }

    async function loadSettingsAndLevel() {
      try {
        const res = await fetch('/api/settings');
        if (res.ok) {
          const settings = await res.json();
          lineWidth = settings.lineWidth;
          colorTheme = settings.colorTheme;
          pathCutRule = settings.pathCutRule;
          if (!urlDifficulty) {
            selectedDifficulty = settings.lastPlayDifficulty || 'Medium';
          }
        }
      } catch (e) {
        console.error('설정 로드 실패:', e);
      }
      loadStats();
      
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        const levelNum = getLevelNumberFromDifficulty(selectedDifficulty as DifficultyLevel);
        url.searchParams.set('difficulty', String(levelNum));
        window.history.replaceState({}, '', url.toString());
      }

      if (urlSeed) {
        loadLevelBySeed(urlSeed);
      } else {
        loadNewPuzzleByDifficulty();
      }
    }

    loadSettingsAndLevel();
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

  async function loadStats() {
    try {
      const res = await fetch(`/api/stats?userId=${userId}`);
      if (res.ok) {
        const data = await res.json();
        userStats = data.stats;
        playHistory = data.history;
      }
    } catch (e) {
      console.error('통계 로드 실패:', e);
    }
  }

  async function logLevelStarted(levelId: number) {
    try {
      await fetch('/api/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          levelId,
          success: false,
          moveCount: 0,
          timeTaken: 0,
          packets: []
        })
      });
      loadStats();
    } catch (e) {
      console.error('레벨 시작 로그 기록 실패:', e);
    }
  }

  function applyLevelData(data: any) {
    if (timerInterval) clearInterval(timerInterval);
    validationError = null;
    showClearModal = false;
    currentSeed = data.seed;
    seedInput = data.seed;
    isGameCompleted = false;

    // URL 동기화 (난이도를 숫자로 변환하여 쿼리에 세팅)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      let changed = false;
      if (url.searchParams.get('seed') !== data.seed) {
        url.searchParams.set('seed', data.seed);
        changed = true;
      }
      const levelNum = getLevelNumberFromDifficulty(selectedDifficulty as DifficultyLevel);
      if (url.searchParams.get('difficulty') !== String(levelNum)) {
        url.searchParams.set('difficulty', String(levelNum));
        changed = true;
      }
      if (changed) {
        window.history.pushState({}, '', url.toString());
      }
    }

    level = data;
    boardSize = data.width;
    updateSettingsDifficultyOnly(selectedDifficulty);

    // Initialize paths
    committedPaths = {};
    draftPaths = {};
    originalCommittedPaths = {};
    endpoints.forEach((ep: any) => {
      committedPaths[ep.colorId] = [];
      draftPaths[ep.colorId] = [];
    });
    activeColorId = null;
    draftPath = [];
    undoHistory = [];
    moveCount = 0;
    dragSessionCount = 0;
    lastMovedColorId = null;
    gameTimer = 0;
    hasStartedTimer = false;
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    packetLog = [];
    serverSimulatedPaths = null;
    localSimulatedPaths = null;
    failedPacketIdx = null;
    debugViewerValidationError = null;
    debugLogs = [];

    // Log level started to database
    logLevelStarted(data.id);

    addLog(`[스테이지 로드] Seed: ${level.seed} (${level.width}x${level.height})`, 'system');
    
    tick().then(() => {
      resizeCanvas();
    });
  }

  async function loadLevelBySeed(seed: string, width?: number, height?: number) {
    showClearModal = false;
    isGeneratingLevel = true;
    try {
      let url = `/api/level?seed=${encodeURIComponent(seed)}`;
      if (width !== undefined && height !== undefined) {
        url += `&width=${width}&height=${height}`;
      }
      const res = await fetch(url);
      if (!res.ok) {
        addLog('레벨 정보 조회 실패', 'system');
        return;
      }
      const data = await res.json();
      applyLevelData(data);
    } catch (e: any) {
      addLog(`서버 로드 오류: ${e.message}`, 'system');
    } finally {
      isGeneratingLevel = false;
    }
  }

  async function loadNewPuzzleByDifficulty() {
    showClearModal = false;
    isGeneratingLevel = true;
    addLog(`[새 게임 생성 요청] 난이도: ${selectedDifficulty}, 크기: ${minSize}~${maxSize}`, 'system');

    try {
      const res = await fetch(`/api/level?difficulty=${encodeURIComponent(selectedDifficulty)}&minSize=${minSize}&maxSize=${maxSize}`);
      if (!res.ok) {
        addLog('새로운 퍼즐 생성에 실패했습니다.', 'system');
        return;
      }
      const data = await res.json();
      addLog(`[생성 완료] 서버 측 필터링 퍼즐 획득 (난이도: ${getDifficultyLabel(data.difficulty)}, NCDI: ${data.ncdi})`, 'success');
      applyLevelData(data);
    } catch (e: any) {
      addLog(`서버 생성 요청 오류: ${e.message}`, 'system');
    } finally {
      isGeneratingLevel = false;
    }
  }

  function resizeCanvas() {
    if (!gridEl || !canvasEl) return;
    const rect = gridEl.getBoundingClientRect();
    canvasEl.width = rect.width;
    canvasEl.height = rect.height;
    drawPaths();
  }

  const getEngineLevel = (): EngineLevel => {
    if (!level) {
      return {
        width: 0,
        height: 0,
        elements: []
      };
    }
    return {
      width: level.width,
      height: level.height,
      elements: level.elements
    };
  };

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

    const getCellCenter = (cellIndex: number): { x: number; y: number } | null => {
      if (!level || !gridEl) return null;
      const r = Math.floor(cellIndex / level.width);
      const c = cellIndex % level.width;
      
      const gridRect = gridEl.getBoundingClientRect();
      const cellW = gridRect.width / level.width;
      const cellH = gridRect.height / level.height;
      
      const x = gridRect.left + c * cellW + cellW / 2;
      const y = gridRect.top + r * cellH + cellH / 2;
      return { x, y };
    };

    const interpolatePath = (from: number, to: number, width: number): number[] => {
      if (!level) return [];
      const engineLevel = getEngineLevel();
      const gridRect = gridEl ? gridEl.getBoundingClientRect() : null;
      return engineInterpolatePath(from, to, engineLevel, activeColorId!, committedPaths, draftPath, {
        currentClientX,
        currentClientY,
        cellCenterFn: getCellCenter,
        gridRect: gridRect ? {
          left: gridRect.left,
          top: gridRect.top,
          width: gridRect.width,
          height: gridRect.height
        } : null
      }, pathCutRule);
    };

    const startDraw = (clientX: number, clientY: number) => {
      if (isReplaying || isGameCompleted || !level) return;
      const idx = getCellIndex(clientX, clientY);
      if (idx === -1 || obstacles.includes(idx)) return;

      let targetColorId = null;
      let startFromIdx = -1;

      // Check endpoints
      const ep = endpoints.find((e: any) => e.start === idx || e.end === idx);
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
        if (!hasStartedTimer) {
          hasStartedTimer = true;
          gameStartTime = Date.now();
          if (timerInterval) clearInterval(timerInterval);
          timerInterval = setInterval(() => {
            if (!isReplaying && !showClearModal) {
              gameTimer++;
            }
          }, 1000);
        }
        if (gridEl) {
          const gridRect = gridEl.getBoundingClientRect();
          mouseX = clientX - gridRect.left;
          mouseY = clientY - gridRect.top;
        }
        isDrawing = true;
        activeColorId = targetColorId;
        
        pushToUndoStack();

        originalCommittedPaths = JSON.parse(JSON.stringify(committedPaths));
        draftPaths = JSON.parse(JSON.stringify(committedPaths));

        const ep = endpoints.find((e: any) => e.colorId === targetColorId);
        const existingPath = committedPaths[targetColorId];
        const isClickingEndpoint = ep && (ep.start === startFromIdx || ep.end === startFromIdx);

        if (existingPath && existingPath.length > 0 && !isClickingEndpoint) {
          // 기존 경로가 있고, 끝점 닷이 아닌 '중간 경로'에서 드래그를 시작한 경우 -> 수정 모드
          const elemIdx = existingPath.indexOf(startFromIdx);
          if (elemIdx !== -1) {
            const isStartEpAttached = existingPath[0] === ep.start || existingPath[0] === ep.end;
            const isEndEpAttached = existingPath[existingPath.length - 1] === ep.start || existingPath[existingPath.length - 1] === ep.end;
            const isCompleted = isStartEpAttached && isEndEpAttached;

            if (isCompleted) {
              // 완성된 선의 중간을 잡은 경우: s, e 어느 쪽에 치우쳐 있든 더 긴 경로를 남깁니다.
              const pathA = existingPath.slice(0, elemIdx + 1);
              const pathB = existingPath.slice(elemIdx);
              if (pathB.length > pathA.length) {
                draftPath = [...pathB].reverse();
              } else {
                draftPath = pathA;
              }
            } else {
              // 미완성 경로의 중간을 잡은 경우: 닷에 닿아 있는 쪽 절반을 살려 고아 경로를 방지합니다.
              if (isStartEpAttached) {
                draftPath = existingPath.slice(0, elemIdx + 1);
              } else {
                const pathB = existingPath.slice(elemIdx);
                draftPath = [...pathB].reverse();
              }
            }
          } else {
            draftPath = [startFromIdx];
          }
        } else {
          // 기존 경로가 없거나, 끝점 닷에서 드래그를 새로 시작한 경우 -> 처음부터 새로 그리기
          draftPath = [startFromIdx];
        }
        draftPaths[activeColorId!] = draftPath;

        // Start Packet Log
        const now = Date.now();
        lastMoveTime = now;
        const startQuotient = Math.floor((now - gameStartTime) / 100);
        
        // Remove draftHistory init here

        // [사양서 1.2] 순수 moves 기반 검증을 위해 dragSessionId와 기본 정보로만 구성된 경량화 패킷으로 세션을 개시합니다.
        currentDragSessionId++;
        currentDragStartPacketIdx = packetLog.length;
        packetLog = [...packetLog, {
          quotient: startQuotient,
          startCell: startFromIdx,
          colorId: targetColorId,
          dragSessionId: currentDragSessionId,
          moves: []
        }];

        addLog(`드래그 개시: 색상 ${activeColorId}, 시작점 ${startFromIdx}`, 'system');
        drawPaths();
      }
    };

    const moveDraw = (clientX: number, clientY: number) => {
      if (!isDrawing || activeColorId === null || !level) return;
      const idx = getCellIndex(clientX, clientY);
      const isBacktrack = draftPath.includes(idx);

      if (gridEl) {
        const gridRect = gridEl.getBoundingClientRect();
        mouseX = clientX - gridRect.left;
        mouseY = clientY - gridRect.top;
      }

      if (idx === -1) {
        drawPaths();
        return;
      }

      const lastCell = draftPath[draftPath.length - 1];
      if (lastCell === idx) {
        drawPaths();
        return;
      }

      // 일반적인 직선/계단형 전진 시, 마우스 도달진행도가 설정값(임계값) 이상인 경우에만 정식 셀 삽입 허용
      const lp = getCellCenter(lastCell);
      if (lp && canvasEl && gridEl) {
        const gridRect = gridEl.getBoundingClientRect();
        const cellW = gridRect.width / level.width;
        const cellH = gridRect.height / level.height;
        const lastX = lp.x - gridRect.left;
        const lastY = lp.y - gridRect.top;
        
        // 대각선/고속 드래그에 대응하여 첫 번째 진입 시도 셀(firstStepCell) 기준으로 진행도 판정
        const intermediateCells = interpolatePath(lastCell, idx, level.width);
        if (intermediateCells.length === 0) return;

        const firstStepCell = intermediateCells[0];
        const isBacktrack = draftPath.includes(firstStepCell);

        if (!isBacktrack) {
          const firstTp = getCellCenter(firstStepCell);
          if (firstTp) {
            const firstTargetX = firstTp.x - gridRect.left;
            const firstTargetY = firstTp.y - gridRect.top;
            
            let firstPct = 0;
            if (Math.abs(firstTargetX - lastX) > 2) {
              firstPct = Math.abs(mouseX - lastX) / cellW;
            } else if (Math.abs(firstTargetY - lastY) > 2) {
              firstPct = Math.abs(mouseY - lastY) / cellH;
            }

            const isTargetOccupied = Object.entries(committedPaths).some(([cIdStr, p]) => {
              return parseInt(cIdStr) !== activeColorId && p.includes(firstStepCell);
            });
            
            const ep = endpoints.find((e: any) => e.colorId === activeColorId);
            const targetEpCell = ep ? (draftPath[0] === ep.start ? ep.end : ep.start) : -1;
            const isTargetEp = firstStepCell === targetEpCell;
            const isAdjacentToTargetEp = targetEpCell !== -1 && isNormalAdjacent(firstStepCell, targetEpCell);

            let threshold = isTargetOccupied ? collisionInsertionThreshold : normalInsertionThreshold;
            if (isTargetEp) {
              threshold = Math.min(threshold, 0.15);
            } else if (isAdjacentToTargetEp) {
              threshold = Math.min(threshold, 0.35);
            }

            if (firstPct < threshold) {
              drawPaths(); // 꼬리 애니메이션 실시간 렌더링
              return;
            }
          }
        }
      }

      const intermediateCells = interpolatePath(lastCell, idx, level.width);
      if (intermediateCells.length === 0) return;

      let currentLastCell = lastCell;
      for (const next of intermediateCells) {
        if (obstacles.includes(next)) break;

        const ep = endpoints.find((e: any) => e.colorId === activeColorId);
        const idxInPath = draftPath.indexOf(next);

        // 1. Check if the path is already completed
        const isCompleted = ep && draftPath.length >= 2 && (
          (draftPath[0] === ep.start && draftPath[draftPath.length - 1] === ep.end) ||
          (draftPath[0] === ep.end && draftPath[draftPath.length - 1] === ep.start)
        );
        if (isCompleted && idxInPath === -1 && !isBacktrack) {
          break;
        }

        // 2. Check other color's endpoints
        const otherEp = endpoints.find((e: any) => e.colorId !== activeColorId && (e.start === next || e.end === next));
        if (otherEp) break;

        // 3. Bridge validation
        if (bridges.includes(currentLastCell) && draftPath.length >= 2) {
          const entryCell = draftPath[draftPath.length - 2];
          const entryDir = getDirection(entryCell, currentLastCell);
          const currentDir = getDirection(currentLastCell, next);
          if (entryDir !== currentDir) break;
        }

        if (idxInPath !== -1) {
          // Backtracking
          const dir = getDirection(currentLastCell, next);
          const now = Date.now();
          let delta = now - lastMoveTime;

          if (delta > 255) {
            const newQuotient = Math.floor((now - gameStartTime) / 100);
            packetLog = [...packetLog, {
              quotient: newQuotient,
              startCell: currentLastCell,
              colorId: activeColorId,
              dragSessionId: currentDragSessionId,
              moves: []
            }];
            delta = 0;
          }

          const latestPacket = packetLog[packetLog.length - 1];
          if (latestPacket) {
            latestPacket.moves.push({ delta: Math.min(delta, 255), direction: dir });
          }
          lastMoveTime = now;

          draftPath = draftPath.slice(0, idxInPath + 1);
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
              colorId: activeColorId,
              dragSessionId: currentDragSessionId,
              moves: []
            }];
            delta = 0;
          }

          const latestPacket = packetLog[packetLog.length - 1];
          if (latestPacket) {
            latestPacket.moves.push({ delta: Math.min(delta, 255), direction: dir });
          }
          lastMoveTime = now;

          draftPath = [...draftPath, next];

          // Warp portals
          const warp = warps.find((w: any) => w.cellA === next || w.cellB === next);
          if (warp) {
            const dest = warp.cellA === next ? warp.cellB : warp.cellA;
            draftPath = [...draftPath, dest];
            addLog(`워프 관문 순간이동: ${next} -> ${dest}`, 'system');
          }
        }
        currentLastCell = draftPath[draftPath.length - 1];
      }

      // [실시간 궤적 훼손 복원 및 중앙영역 트리거 침범 필터 적용]
      const engineLevel = getEngineLevel();
      const gridRect = gridEl ? gridEl.getBoundingClientRect() : null;
      const nextDraftPaths = engineProcessIntersection(
        originalCommittedPaths,
        activeColorId,
        draftPath,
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
        pathCutRule
      );

      for (const [cIdStr, path] of Object.entries(nextDraftPaths)) {
        const cId = parseInt(cIdStr);
        if (cId !== activeColorId) {
          const origPath = originalCommittedPaths[cId] || [];
          if (origPath.length > path.length) {
            addLog(`색상 ${cId} 선 덮어쓰기 잘림 (중앙 영역 트리거)`, 'system');
          }
        }
      }
      draftPaths = nextDraftPaths;

      drawPaths();
    };

    const endDraw = () => {
      if (!isDrawing || !level) return;
      isDrawing = false;

      if (activeColorId !== null) {
        const ep = endpoints.find((e: any) => e.colorId === activeColorId);
        
        // We allow committing incomplete paths as long as it has elements (at least 2 for a valid line segment)
        if (draftPath.length >= 2) {
          // 드래그 전후 경로의 동일 여부 판정 (전체 컬러 범위 루프 돌며 체크)
          let isPathIdentical = true;
          for (let cId = 1; cId <= endpoints.length; cId++) {
            const orig = originalCommittedPaths[cId] || [];
            const next = draftPaths[cId] || [];
            if (orig.length !== next.length || !orig.every((val, i) => val === next[i])) {
              isPathIdentical = false;
              break;
            }
          }

          committedPaths = JSON.parse(JSON.stringify(draftPaths));

          if (isPathIdentical) {
            addLog('경로 변화 없음: 시도횟수 유지 (패킷로그 보존)', 'system');
          } else {
            dragSessionCount++;
            if (activeColorId !== lastMovedColorId) {
              moveCount++;
              lastMovedColorId = activeColorId;
            }
          }
          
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
          draftPaths = engineRollbackPath(committedPaths, activeColorId);
          if (currentDragStartPacketIdx !== -1) {
            // [사양서 1.3] 취소된 세션의 패킷을 패킷 로그에서 완전히 제외하여 불필요한 네트워크 전송과 유휴 시뮬레이션을 방지합니다.
            packetLog = packetLog.slice(0, currentDragStartPacketIdx);
          }
          addLog('드래그 무효화 롤백 처리 (패킷 로그 제외)', 'system');
        }

        activeColorId = null;
        draftPath = [];
        drawPaths();
        checkWinCondition();
      }
    };

    // Attach listeners
    window.addEventListener('mousedown', (e) => {
      if (isSyncingSettings) return;
      currentClientX = e.clientX;
      currentClientY = e.clientY;
      if (gridEl && gridEl.contains(e.target as Node)) {
        startDraw(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (isSyncingSettings) return;
      currentClientX = e.clientX;
      currentClientY = e.clientY;
      if (gridEl) {
        const gridRect = gridEl.getBoundingClientRect();
        mouseX = e.clientX - gridRect.left;
        mouseY = e.clientY - gridRect.top;
      }
      moveDraw(e.clientX, e.clientY);
      drawPaths();
    });
    window.addEventListener('mouseup', () => {
      if (isSyncingSettings) return;
      endDraw();
    });

    window.addEventListener('touchstart', (e) => {
      if (isSyncingSettings) return;
      if (e.touches.length > 0) {
        currentClientX = e.touches[0].clientX;
        currentClientY = e.touches[0].clientY;
        if (gridEl && gridEl.contains(e.target as Node)) {
          const target = e.target as HTMLElement;
          if (target.closest('button, select, input, a')) return;

          const idx = getCellIndex(currentClientX, currentClientY);
          if (idx !== -1 && !obstacles.includes(idx)) {
            if (e.cancelable) e.preventDefault();
            startDraw(e.touches[0].clientX, e.touches[0].clientY);
          }
        }
      }
    }, { passive: false });
    window.addEventListener('touchmove', (e) => {
      if (isSyncingSettings) return;
      if (isDrawing && e.cancelable) {
        e.preventDefault();
      }
      if (e.touches.length > 0) {
        currentClientX = e.touches[0].clientX;
        currentClientY = e.touches[0].clientY;
        if (gridEl) {
          const gridRect = gridEl.getBoundingClientRect();
          mouseX = e.touches[0].clientX - gridRect.left;
          mouseY = e.touches[0].clientY - gridRect.top;
        }
        moveDraw(e.touches[0].clientX, e.touches[0].clientY);
        drawPaths();
      }
    }, { passive: false });
    window.addEventListener('touchend', () => {
      if (isSyncingSettings) return;
      endDraw();
    });
  }

  function getNextCell(cell: number, dir: number): number {
    if (!level) return -1;
    const r = Math.floor(cell / level.width);
    const c = cell % level.width;
    let targetR = r;
    let targetC = c;
    
    if (dir === 0) targetR--;
    else if (dir === 1) targetR++;
    else if (dir === 2) targetC--;
    else if (dir === 3) targetC++;

    if (targetR >= 0 && targetR < level.height && targetC >= 0 && targetC < level.width) {
      return targetR * level.width + targetC;
    }
    return -1;
  }

  function isAdjacent(cellA: number, cellB: number) {
    if (!level) return false;
    const rA = Math.floor(cellA / level.width), cA = cellA % level.width;
    const rB = Math.floor(cellB / level.width), cB = cellB % level.width;
    const norm = (Math.abs(rA - rB) + Math.abs(cA - cB)) === 1;
    if (norm) return true;

    const warp = warps.find((w: any) => (w.cellA === cellA && w.cellB === cellB) || (w.cellA === cellB && w.cellB === cellA));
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
    undoHistory = [
      ...undoHistory,
      {
        paths: JSON.parse(JSON.stringify(committedPaths)),
        moveCount,
        lastMovedColorId
      }
    ];
    if (undoHistory.length > 50) undoHistory.shift();
  }

  function undoAction() {
    if (isSyncingSettings || isReplaying) return;
    if (undoHistory.length > 0) {
      const prev = undoHistory.pop()!;
      committedPaths = prev.paths;
      draftPaths = JSON.parse(JSON.stringify(committedPaths));
      moveCount = prev.moveCount;
      lastMovedColorId = prev.lastMovedColorId;
      if (packetLog.length > 0) {
        const lastSessionId = packetLog[packetLog.length - 1].dragSessionId;
        packetLog = packetLog.filter(p => p.dragSessionId !== lastSessionId);
      }
      drawPaths();
      addLog('[Undo] 궤적 1회 실행 취소', 'system');
    }
  }

  function resetLevel() {
    if (isSyncingSettings || isReplaying) return;
    committedPaths = {};
    draftPath = [];
    draftPaths = {};
    undoHistory = [];
    moveCount = 0;
    dragSessionCount = 0;
    lastMovedColorId = null;
    packetLog = [];
    serverSimulatedPaths = null;
    localSimulatedPaths = null;
    failedPacketIdx = null;
    debugViewerValidationError = null;
    
    // 완성 이후 리셋은 시간과 타이머 상태를 초기화합니다.
    if (isGameCompleted) {
      gameTimer = 0;
      hasStartedTimer = false;
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
      isGameCompleted = false;
    }
    
    drawPaths();
    addLog('[초기화] 현재 스테이지 그리기 상태 리셋', 'system');
  }

  function drawPaths() {
    if (!canvasEl || !level) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    const cellW = canvasEl.width / level.width;
    const cellH = canvasEl.height / level.height;
    
    const pathsToRender = activeColorId !== null ? draftPaths : committedPaths;

    const sortedEntries = Object.entries(pathsToRender).sort((a, b) => {
      if (activeColorId !== null) {
        if (parseInt(a[0]) === activeColorId) return 1;
        if (parseInt(b[0]) === activeColorId) return -1;
      }
      return 0;
    });

    for (const [colorIdStr, path] of sortedEntries) {
      if (!path || path.length < 1) continue;
      const ep = endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
      if (!ep) continue;

      ctx.strokeStyle = ep.color;
      ctx.lineWidth = cellW * lineWidth;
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
          const r = Math.floor(idx / level.width) + 0.5;
          const c = (idx % level.width) + 0.5;
          px = c * cellW;
          py = r * cellH;
        }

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

        // 활성 드래그 경로의 꼬리를 상하좌우 인접 유효 셀 방향으로만 진행률 연산하여 LERP 연장
        if (i === path.length - 1 && activeColorId === parseInt(colorIdStr) && canvasEl) {
          const ep = endpoints.find((e: any) => e.colorId === activeColorId);
          const isFlowCompleted = ep && path.length >= 2 && (
            (path[0] === ep.start && path[path.length - 1] === ep.end) ||
            (path[0] === ep.end && path[path.length - 1] === ep.start)
          );
          if (!isFlowCompleted) {
            const dx = mouseX - px;
            const dy = mouseY - py;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
              const isHorizontal = Math.abs(dx) > Math.abs(dy);
              const r = Math.floor(idx / level.width);
              const c = idx % level.width;
              let targetIdx = -1;

              if (isHorizontal) {
                const stepC = dx > 0 ? 1 : -1;
                const targetC = c + stepC;
                if (targetC >= 0 && targetC < level.width) {
                  targetIdx = r * level.width + targetC;
                }
              } else {
                const stepR = dy > 0 ? 1 : -1;
                const targetR = r + stepR;
                if (targetR >= 0 && targetR < level.height) {
                  targetIdx = targetR * level.width + c;
                }
              }

              if (targetIdx !== -1 && !obstacles.includes(targetIdx) && !path.includes(targetIdx)) {
                // 다른 색상의 endpoints 영역 검사
                const otherEp = endpoints.find((e: any) => e.colorId !== activeColorId && (e.start === targetIdx || e.end === targetIdx));
                if (!otherEp) {
                  const targetEl = gridEl?.children[targetIdx] as HTMLElement;
                  let tx = 0, ty = 0;
                  if (targetEl) {
                    tx = targetEl.offsetLeft + targetEl.offsetWidth / 2;
                    ty = targetEl.offsetTop + targetEl.offsetHeight / 2;
                  } else {
                    const tr = Math.floor(targetIdx / level.width) + 0.5;
                    const tc = (targetIdx % level.width) + 0.5;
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

    // 디버그용 서버 복원 궤적 오버레이 그리기 (노란색 얇은 점선)
    if (serverSimulatedPaths && showServerOverlay && level) {
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = cellW * 0.12;
      ctx.shadowBlur = 0;
      for (const [colorIdStr, path] of Object.entries(serverSimulatedPaths)) {
        if (!path || path.length < 1) continue;
        const ep = endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
        if (!ep) continue;

        ctx.strokeStyle = '#eab308'; // Yellow 500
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
            const r = Math.floor(idx / level.width) + 0.5;
            const c = (idx % level.width) + 0.5;
            px = c * cellW;
            py = r * cellH;
          }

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
      ctx.setLineDash([]);
    }

    // 디버그용 로컬 시뮬레이션 궤적 오버레이 그리기 (초록색 얇은 점선)
    if (localSimulatedPaths && showLocalOverlay && level) {
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = cellW * 0.08;
      ctx.shadowBlur = 0;
      for (const [colorIdStr, path] of Object.entries(localSimulatedPaths)) {
        if (!path || path.length < 1) continue;
        const ep = endpoints.find((e: any) => e.colorId === parseInt(colorIdStr));
        if (!ep) continue;

        ctx.strokeStyle = '#22c55e'; // Green 500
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
            const r = Math.floor(idx / level.width) + 0.5;
            const c = (idx % level.width) + 0.5;
            px = c * cellW;
            py = r * cellH;
          }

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
      ctx.setLineDash([]);
    }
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
    endpoints.forEach((ep: any) => {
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
    const usableCells = level.width * level.height - obstacles.length;
    const filledSet = new Set<number>();
    for (const path of Object.values(committedPaths)) {
      if (path && path.length >= 2) {
        path.forEach(c => filledSet.add(c));
      }
    }
    return `${Math.floor((filledSet.size / usableCells) * 100)}%`;
  }

  function checkWinCondition() {
    if (!level) return;
    
    // Check connection
    let allConnected = true;
    for (const ep of endpoints) {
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
      if (!obstacles.includes(i)) usableCells.push(i);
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
      if (bridges.includes(cellIdx)) {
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
          userId,
          levelId: level.id,
          success: true,
          moveCount,
          timeTaken: gameTimer,
          packets: packetLog
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        serverSimulatedPaths = data.serverSimulatedPaths || null;
        addLog('[서버 검증 완료] 무결성 패킷 검증 성공!', 'success');
        showClearModal = true;
        isGameCompleted = true;
        if (timerInterval) clearInterval(timerInterval);
        loadStats();
      } else {
        validationError = data.error || '검증 실패';
        serverSimulatedPaths = data.serverSimulatedPaths || null;
        addLog(`[서버 검증 거부] ${validationError}`, 'system');
        
        console.error("==== TRACEIT INTEGRITY MISMATCH DEBUG ====");
        console.error("실패 사유:", validationError);
        console.error("실패한 패킷 인덱스:", data.failedPacketIndex);
        console.error("보낸 패킷 로그 전문:", JSON.stringify(packetLog, null, 2));
        console.error("클라이언트 최종 궤적 (committedPaths):", JSON.stringify(committedPaths, null, 2));
        
        if (data.failedPacketIndex !== undefined) {
          addLog(`[디버그] 실패 패킷 인덱스: ${data.failedPacketIndex}`, 'system');
        }
      }
      drawPaths();
    } catch (e: any) {
      addLog(`서버 검증 전송 오류: ${e.message}`, 'system');
    }
  }

  // [아키텍처 명세 4.3 - 리플레이 타임라인 및 제어] 드래그 패킷의 틱 및 델타 데이터를 역추적하고 인터섹션 연산을 모방하여 완전한 프레임 상태 목록을 사전 연산하며, 프레임 건너뛰기/탐색(Seek)의 무결성을 유지하기 위해 단순 상태 재생 대신 독립적 스냅샷 프레임 재생 기법을 채택했습니다.
  function generateReplayFrames() {
    if (!level) return [];
    
    const tempPaths: Record<number, number[]> = {};
    endpoints.forEach((ep: any) => {
      tempPaths[ep.colorId] = [];
    });
    
    const frames: any[] = [];
    
    frames.push({
      committedPaths: JSON.parse(JSON.stringify(tempPaths)),
      activeColorId: null,
      delay: 0,
      timestamp: 0
    });
    
    let cumulativeTime = 0;
    
    for (let packetIdx = 0; packetIdx < packetLog.length; packetIdx++) {
      const packet = packetLog[packetIdx];
      const prevPacket = packetIdx > 0 ? packetLog[packetIdx - 1] : null;
      
      let packetStartDelay = 180;
      if (replaySpeedMode === 'realtime' && prevPacket) {
        const prevMovesDuration = prevPacket.moves.reduce((sum: number, m: any) => sum + m.delta, 0);
        const realTimeDiff = (packet.quotient - prevPacket.quotient) * 100 - prevMovesDuration;
        packetStartDelay = Math.max(100, Math.min(realTimeDiff, 1000));
      }
      
      const epForColor = endpoints.find((e: any) => e.colorId === packet.colorId);
      if (!epForColor) continue;
      
      const isClickingEndpoint = epForColor && (epForColor.start === packet.startCell || epForColor.end === packet.startCell);
      let existingPath = tempPaths[packet.colorId] || [];
      let startIdxInPath = existingPath.indexOf(packet.startCell);
      
      let path: number[] = [];
      const isSameSession = packetIdx > 0 && packetLog[packetIdx - 1].dragSessionId === packet.dragSessionId;
      
      if (isSameSession) {
        path = [...existingPath];
        if (path.length > 0 && path[path.length - 1] !== packet.startCell) {
          const idx = path.indexOf(packet.startCell);
          if (idx !== -1) {
            path = path.slice(0, idx + 1);
          }
        }
      } else {
        if (existingPath.length > 0 && !isClickingEndpoint && startIdxInPath !== -1) {
          const elemIdx = startIdxInPath;
          const isStartEpAttached = existingPath[0] === epForColor.start || existingPath[0] === epForColor.end;
          const isEndEpAttached = existingPath[existingPath.length - 1] === epForColor.start || existingPath[existingPath.length - 1] === epForColor.end;
          if (isStartEpAttached && isEndEpAttached) {
            const pathA = existingPath.slice(0, elemIdx + 1);
            const pathB = existingPath.slice(elemIdx);
            path = pathB.length > pathA.length ? [...pathB].reverse() : pathA;
          } else {
            path = isStartEpAttached ? existingPath.slice(0, elemIdx + 1) : [...existingPath.slice(elemIdx)].reverse();
          }
        } else {
          path = [packet.startCell];
        }
      }
      
      tempPaths[packet.colorId] = [...path];
      const engineLevel = getEngineLevel();
      const afterIntersectionPaths = engineProcessIntersection(
        JSON.parse(JSON.stringify(tempPaths)),
        packet.colorId,
        path,
        engineLevel,
        undefined,
        pathCutRule
      );
      Object.assign(tempPaths, afterIntersectionPaths);
      
      cumulativeTime += packetStartDelay;
      frames.push({
        committedPaths: JSON.parse(JSON.stringify(tempPaths)),
        activeColorId: packet.colorId,
        delay: packetStartDelay,
        timestamp: cumulativeTime
      });
      
      let current = path[path.length - 1];
      for (let moveIdx = 0; moveIdx < packet.moves.length; moveIdx++) {
        const move = packet.moves[moveIdx];
        const nextCell = getNextCell(current, move.direction);
        if (nextCell === -1 || obstacles.includes(nextCell)) break;
        
        if (bridges.includes(current) && path.length >= 2) {
          const entryDir = getDirection(path[path.length - 2], current);
          if (entryDir !== move.direction) break;
        }
        
        const existingIdx = path.indexOf(nextCell);
        if (existingIdx !== -1) {
          path = path.slice(0, existingIdx + 1);
        } else {
          path.push(nextCell);
          const warp = warps.find((w: any) => w.cellA === nextCell || w.cellB === nextCell);
          if (warp) {
            const dest = warp.cellA === nextCell ? warp.cellB : warp.cellA;
            path.push(dest);
            current = dest;
          } else {
            current = nextCell;
          }
        }
        
        tempPaths[packet.colorId] = [...path];
        const afterMoveIntersectionPaths = engineProcessIntersection(
          JSON.parse(JSON.stringify(tempPaths)),
          packet.colorId,
          path,
          engineLevel,
          undefined,
          pathCutRule
        );
        Object.assign(tempPaths, afterMoveIntersectionPaths);
        
        let moveDelay = 30;
        if (replaySpeedMode === 'realtime') {
          moveDelay = move.delta;
        }
        
        cumulativeTime += moveDelay;
        frames.push({
          committedPaths: JSON.parse(JSON.stringify(tempPaths)),
          activeColorId: packet.colorId,
          delay: moveDelay,
          timestamp: cumulativeTime
        });
        
        current = path[path.length - 1];
      }
    }
    
    return frames;
  }

  // [아키텍처 명세 4.3 - 리얼타임 시계열 타임라인 제어] 리얼타임 모드에서의 시간축 동기화를 보장하기 위해 슬라이더의 범위를 전체 재생 밀리초(totalDuration)로 변경하고, 프레임 단위 보간 대신 requestAnimationFrame 기반의 고정밀 클럭 연산으로 프레임을 인덱싱하도록 설계했습니다.
  let totalDuration = $derived(replayFrames.length > 0 ? replayFrames[replayFrames.length - 1].timestamp : 0);

  function getFrameIdxAtTimestamp(ms: number): number {
    if (replayFrames.length === 0) return 0;
    let idx = 0;
    for (let i = 0; i < replayFrames.length; i++) {
      if (replayFrames[i].timestamp <= ms) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }

  function tickRealtime() {
    if (isReplayPaused || !isReplaying) return;
    const now = performance.now();
    const elapsed = now - lastTickTime;
    lastTickTime = now;
    
    currentReplayTimeMs += elapsed;
    const totalDur = totalDuration;
    
    if (currentReplayTimeMs >= totalDur) {
      currentReplayTimeMs = totalDur;
      isReplayPaused = true;
      isReplayFinished = true;
      currentFrameIdx = replayFrames.length - 1;
      const frame = replayFrames[currentFrameIdx];
      committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      drawPaths();
      addLog('[리플레이 완료] 궤적 재생이 완료되었습니다.', 'success');
      return;
    }
    
    const newIdx = getFrameIdxAtTimestamp(currentReplayTimeMs);
    if (newIdx !== currentFrameIdx) {
      currentFrameIdx = newIdx;
      const frame = replayFrames[currentFrameIdx];
      committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      drawPaths();
    }
    
    replayAnimationId = requestAnimationFrame(tickRealtime);
  }

  function runFastReplayLoop() {
    if (replayTimerId) {
      clearTimeout(replayTimerId);
      replayTimerId = null;
    }
    
    if (currentFrameIdx >= replayFrames.length) {
      isReplayPaused = true;
      isReplayFinished = true;
      addLog('[리플레이 완료] 궤적 재생이 완료되었습니다.', 'success');
      return;
    }
    
    if (isReplayPaused) return;
    
    const frame = replayFrames[currentFrameIdx];
    committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
    drawPaths();
    currentReplayTimeMs = frame.timestamp;
    
    const nextFrame = replayFrames[currentFrameIdx + 1];
    const delay = nextFrame ? nextFrame.delay : 100;
    
    replayTimerId = setTimeout(() => {
      currentFrameIdx++;
      runFastReplayLoop();
    }, delay);
  }

  function playReplay() {
    if (packetLog.length === 0 || !level) {
      addLog('[오류] 재생할 패킷 로그가 없습니다.', 'system');
      return;
    }

    addLog('[리플레이] 궤적 재생을 시작합니다...', 'system');
    
    originalPathsBackup = JSON.parse(JSON.stringify(committedPaths));
    
    isReplaying = true;
    isReplayPaused = false;
    isReplayFinished = false;
    currentFrameIdx = 0;
    currentReplayTimeMs = 0;
    
    replayFrames = generateReplayFrames();
    
    if (replaySpeedMode === 'realtime') {
      lastTickTime = performance.now();
      if (replayAnimationId) cancelAnimationFrame(replayAnimationId);
      replayAnimationId = requestAnimationFrame(tickRealtime);
    } else {
      runFastReplayLoop();
    }
  }

  function toggleReplayPause() {
    isReplayPaused = !isReplayPaused;
    if (!isReplayPaused) {
      if (isReplayFinished) {
        isReplayFinished = false;
        currentFrameIdx = 0;
        currentReplayTimeMs = 0;
      }
      if (replaySpeedMode === 'realtime') {
        lastTickTime = performance.now();
        if (replayAnimationId) cancelAnimationFrame(replayAnimationId);
        replayAnimationId = requestAnimationFrame(tickRealtime);
      } else {
        runFastReplayLoop();
      }
    } else {
      if (replayTimerId) {
        clearTimeout(replayTimerId);
        replayTimerId = null;
      }
      if (replayAnimationId) {
        cancelAnimationFrame(replayAnimationId);
        replayAnimationId = null;
      }
    }
  }

  function toggleReplaySpeedMode() {
    if (replayTimerId) {
      clearTimeout(replayTimerId);
      replayTimerId = null;
    }
    if (replayAnimationId) {
      cancelAnimationFrame(replayAnimationId);
      replayAnimationId = null;
    }
    
    const savedFrameIdx = currentFrameIdx;
    
    replaySpeedMode = replaySpeedMode === 'fast' ? 'realtime' : 'fast';
    addLog(`[리플레이] 속도 모드를 ${replaySpeedMode === 'fast' ? '가속' : '실시간'}으로 전환합니다.`, 'system');
    
    replayFrames = generateReplayFrames();
    
    currentFrameIdx = Math.min(savedFrameIdx, replayFrames.length - 1);
    currentReplayTimeMs = replayFrames[currentFrameIdx] ? replayFrames[currentFrameIdx].timestamp : 0;
    
    if (!isReplayPaused) {
      if (replaySpeedMode === 'realtime') {
        lastTickTime = performance.now();
        replayAnimationId = requestAnimationFrame(tickRealtime);
      } else {
        runFastReplayLoop();
      }
    } else {
      if (replayFrames[currentFrameIdx]) {
        committedPaths = JSON.parse(JSON.stringify(replayFrames[currentFrameIdx].committedPaths));
        drawPaths();
      }
    }
  }

  function seekReplayTime(timeMs: number) {
    if (replayTimerId) {
      clearTimeout(replayTimerId);
      replayTimerId = null;
    }
    if (replayAnimationId) {
      cancelAnimationFrame(replayAnimationId);
      replayAnimationId = null;
    }
    
    isReplayFinished = false;
    currentReplayTimeMs = Math.max(0, Math.min(timeMs, totalDuration));
    currentFrameIdx = getFrameIdxAtTimestamp(currentReplayTimeMs);
    
    const frame = replayFrames[currentFrameIdx];
    if (frame) {
      committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      drawPaths();
    }
    
    if (!isReplayPaused) {
      lastTickTime = performance.now();
      replayAnimationId = requestAnimationFrame(tickRealtime);
    }
  }

  function seekReplayFrame(frameIdx: number) {
    if (replayTimerId) {
      clearTimeout(replayTimerId);
      replayTimerId = null;
    }
    if (replayAnimationId) {
      cancelAnimationFrame(replayAnimationId);
      replayAnimationId = null;
    }
    
    isReplayFinished = false;
    currentFrameIdx = Math.max(0, Math.min(frameIdx, replayFrames.length - 1));
    const frame = replayFrames[currentFrameIdx];
    if (frame) {
      currentReplayTimeMs = frame.timestamp;
      committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      drawPaths();
    }
    
    if (!isReplayPaused) {
      runFastReplayLoop();
    }
  }

  function stopReplay(restore: boolean) {
    if (replayTimerId) {
      clearTimeout(replayTimerId);
      replayTimerId = null;
    }
    if (replayAnimationId) {
      cancelAnimationFrame(replayAnimationId);
      replayAnimationId = null;
    }
    isReplaying = false;
    isReplayPaused = false;
    isReplayFinished = false;
    if (restore && originalPathsBackup) {
      committedPaths = JSON.parse(JSON.stringify(originalPathsBackup));
    }
    originalPathsBackup = null;
    replayFrames = [];
    currentFrameIdx = 0;
    currentReplayTimeMs = 0;
    drawPaths();
  }

  function formatTime(secs: number) {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function handleCustomSeedSubmit(e: Event) {
    e.preventDefault();
    if (isSyncingSettings || isReplaying || isGameCompleted) return;
    if (seedInput.trim()) {
      loadLevelBySeed(seedInput.trim());
    }
  }

  function generateRandomSeed() {
    if (isSyncingSettings || isReplaying || isGameCompleted) return;
    const rand = Math.random().toString(36).substring(2, 10);
    loadLevelBySeed(rand);
  }

  // Diagnostics States & Helpers
  let serverSimulatedPaths = $state<Record<number, number[]> | null>(null);
  let localSimulatedPaths = $state<Record<number, number[]> | null>(null);
  let failedPacketIdx = $state<number | null>(null);
  let debugViewerValidationError = $state<string | null>(null);
  let showServerOverlay = $state(true);
  let showLocalOverlay = $state(true);

  $effect(() => {
    // showServerOverlay나 showLocalOverlay가 변경되면 캔버스를 다시 그리도록 트리거
    const _s = showServerOverlay;
    const _l = showLocalOverlay;
    drawPaths();
  });

  $effect(() => {
    // 사용자 선폭 변경 시 엔진 선폭 실시간 연동 및 재렌더링
    const _w = lineWidth;
    drawPaths();
  });

  function clearDebugViewerStates() {
    serverSimulatedPaths = null;
    localSimulatedPaths = null;
    failedPacketIdx = null;
    debugViewerValidationError = null;
    validationError = null;
    drawPaths();
  }

  function runLocalSimulation() {
    if (!level) return;
    debugViewerValidationError = null;
    failedPacketIdx = null;
    
    const engineLevel = getEngineLevel();
    const paths: Record<number, number[]> = {};
    endpoints.forEach((ep: any) => {
      paths[ep.colorId] = [];
    });

    const simulationResult = simulatePackets(engineLevel, packetLog, paths);
    if (!simulationResult.success) {
      debugViewerValidationError = simulationResult.error;
      failedPacketIdx = simulationResult.failedPacketIndex;
      localSimulatedPaths = simulationResult.paths;
      addLog(`[로컬 디버그 시뮬레이션] 패킷 ${failedPacketIdx} 오류: ${debugViewerValidationError}`, 'system');
      drawPaths();
      return;
    }
    
    localSimulatedPaths = simulationResult.paths;
    addLog(`[로컬 디버그 시뮬레이션] 총 ${packetLog.length}개 패킷 모방 성공!`, 'success');
    drawPaths();
  }

  function copyDebugState() {
    const debugState = {
      seed: level?.seed,
      width: level?.width,
      height: level?.height,
      endpoints: endpoints,
      packetLog,
      committedPaths,
      serverSimulatedPaths,
      validationError
    };
    navigator.clipboard.writeText(JSON.stringify(debugState, null, 2))
      .then(() => addLog('디버그 상태가 클립보드에 복사되었습니다.', 'success'))
      .catch(err => addLog(`복사 실패: ${err}`, 'error'));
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
  </header>

  <div class="dashboard">
    <!-- Main Board -->
    <section class="card board-card">
      {#if level && !isGeneratingLevel}
        <div class="stats-row">
          <div class="stat-box">
            <span class="label">난이도</span>
            <span class="value">{getDifficultyLabel(level.difficulty)}</span>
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
            <span class="value">{getFinishedFlows()} / {endpoints.length}</span>
          </div>
          <div class="stat-box">
            <span class="label">점유</span>
            <span class="value">{getPercentCoverage()}</span>
          </div>
        </div>

        <div class="board-wrapper" style="max-width: 480px; width: 100%; position: relative;">
          <div 
            bind:this={gridEl}
            class="board-grid" 
            style="grid-template-columns: repeat({level.width}, 1fr); grid-template-rows: repeat({level.height}, 1fr);"
          >
            {#each Array(level.width * level.height) as _, i}
              <div 
                class="grid-cell"
                class:obstacle={obstacles.includes(i)}
                class:bridge-cell={bridges.includes(i)}
              >
                <!-- Render Warp Gates -->
                {#if warps.some((w: any) => w.cellA === i || w.cellB === i)}
                  {@const warp = warps.find((w: any) => w.cellA === i || w.cellB === i)}
                  <div class="warp-gate" style="color: {warp.color};"></div>
                {/if}

                <!-- Render Endpoints -->
                {#if endpoints.some((e: any) => e.start === i || e.end === i)}
                  {@const ep = endpoints.find((e: any) => e.start === i || e.end === i)}
                  <div class="endpoint-dot" style="background-color: {ep.color}; color: {ep.color};"></div>
                {/if}
              </div>
            {/each}
            <canvas bind:this={canvasEl} class="board-canvas"></canvas>
          </div>

          {#if isReplayFinished}
            <!-- Replay Completed Overlay -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="replay-finished-overlay" onclick={() => stopReplay(true)}>
              <div class="overlay-content">
                <span class="overlay-icon">🎬</span>
                <h3>리플레이 재생 완료</h3>
                <p>화면을 클릭하면 원래 게임으로 돌아갑니다.</p>
              </div>
            </div>
          {/if}
        </div>

        {#if isReplaying}
          <!-- Replay Panel -->
          <div class="replay-panel card">
            <div class="replay-controls-row">
              <button onclick={toggleReplayPause} class="secondary" title={isReplayPaused ? '재생' : '일시정지'}>
                {#if isReplayPaused}
                  <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                {:else}
                  <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                  </svg>
                {/if}
                <br />
                {isReplayPaused ? '재생' : '일시정지'}
              </button>
              <button onclick={toggleReplaySpeedMode} class="secondary" class:speed-active={replaySpeedMode === 'fast'} title="속도 모드 토글">
                {#if replaySpeedMode === 'fast'}
                  <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" fill="currentColor" />
                  </svg>
                {:else}
                  <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="9" />
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 7v5l3 3" />
                  </svg>
                {/if}
                <br />
                {replaySpeedMode === 'fast' ? '가속' : '리얼타임'}
              </button>
              <button onclick={() => stopReplay(true)} class="secondary" title="리플레이 종료">
                <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
                <br />
                종료
              </button>
            </div>
            
            <div class="timeline-container">
              <div class="timeline-info">
                <span class="timeline-mode-badge">{replaySpeedMode === 'fast' ? '가속 모드 (30ms)' : '실시간 모드'}</span>
                {#if replaySpeedMode === 'realtime'}
                  <span class="timeline-progress">{(currentReplayTimeMs / 1000).toFixed(1)}초 / {(totalDuration / 1000).toFixed(1)}초</span>
                {:else}
                  <span class="timeline-progress">{currentFrameIdx + 1} / {replayFrames.length} 프레임</span>
                {/if}
              </div>
              <div class="timeline-slider-wrapper">
                {#if replaySpeedMode === 'realtime'}
                  <!-- Real-time chronological timeline -->
                  {#each completionMarks as mark}
                    <div 
                      class="completion-mark-indicator" 
                      style="left: {mark.timePercent}%; background-color: {mark.color};"
                      title="{mark.colorName} 연결 완료 시점 ({ (mark.timestamp / 1000).toFixed(1) }초)"
                    ></div>
                  {/each}
                  <input 
                    type="range" 
                    min="0" 
                    max={totalDuration} 
                    value={currentReplayTimeMs} 
                    oninput={(e) => seekReplayTime(parseInt(e.currentTarget.value))}
                    class="timeline-slider"
                    disabled={totalDuration <= 0}
                  />
                {:else}
                  <!-- Fast frame-based timeline -->
                  {#each completionMarks as mark}
                    <div 
                      class="completion-mark-indicator" 
                      style="left: {mark.framePercent}%; background-color: {mark.color};"
                      title="{mark.colorName} 연결 완료 시점 ({mark.frameIdx + 1}프레임)"
                    ></div>
                  {/each}
                  <input 
                    type="range" 
                    min="0" 
                    max={replayFrames.length - 1} 
                    value={currentFrameIdx} 
                    oninput={(e) => seekReplayFrame(parseInt(e.currentTarget.value))}
                    class="timeline-slider"
                    disabled={replayFrames.length <= 1}
                  />
                {/if}
              </div>
            </div>
          </div>
        {:else}
          <div class="board-controls-row">
            <button onclick={() => showSettingsModal = true} class="secondary" title="사용자 설정">
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/>
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
              </svg>
              <br />
              설정
            </button>
            <button onclick={undoAction} disabled={undoHistory.length === 0 || isGameCompleted}>
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/>
              </svg>
              <br />
              뒤로가기
            </button>
            <button onclick={resetLevel}>
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"/>
              </svg>
              <br />
              리셋
            </button>
            <button onclick={playReplay} class="primary" disabled={packetLog.length === 0}>
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <br />
              리플레이
            </button>
          </div>
        {/if}
      {:else}
        <div class="loading-state" style="display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5rem; padding: 4rem 2rem;">
          <Spinner size={100} showGrid={true} />
          <p style="color: var(--text-muted); font-size: 0.95rem; font-weight: 300;">새로운 퍼즐 맵을 생성하고 있습니다...</p>
        </div>
      {/if}
    </section>

    <!-- Side Control Panel -->
    <aside class="sidebar">
      <!-- 난이도 및 격자 범위 설정 -->
      <section class="card panel">
        <h2 class="panel-title">게임 설정</h2>
        <div class="setting-form" style="display: flex; flex-direction: column; gap: 0.8rem; text-align: left;">
          <div class="setting-item">
            <label style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">목표 난이도</label>
            <select bind:value={selectedDifficulty} onchange={handleDifficultyChange} disabled={isGameCompleted || isReplaying || isSyncingSettings || isGeneratingLevel} style="width: 100%;">
              {#each DIFFICULTY_LIST as d}
                <option value={d.key}>{d.labelKo} / {d.labelEn} ({d.rangeDescription})</option>
              {/each}
            </select>
          </div>
          <div style="display: flex; gap: 0.5rem;">
            <div class="setting-item" style="flex: 1;">
              <label style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">최소 크기</label>
              <select bind:value={minSize} disabled={isGameCompleted || isReplaying || isSyncingSettings} style="width: 100%;">
               {#each Array(11).keys() as i}
                <option value={i + 5}>{i + 5} x {i + 5}</option>
                {/each}
              </select>
            </div>
            <div class="setting-item" style="flex: 1;">
              <label style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">최대 크기</label>
              <select bind:value={maxSize} disabled={isGameCompleted || isReplaying || isSyncingSettings} style="width: 100%;">
               {#each Array(11).keys() as i}
                <option value={i + 5}>{i + 5} x {i + 5}</option>
                {/each}
              </select>
            </div>
          </div>
          <button onclick={loadNewPuzzleByDifficulty} class="primary" disabled={isGameCompleted || isReplaying || isSyncingSettings || isGeneratingLevel} style="margin-top: 0.4rem; padding: 0.7rem;">
            {#if isGeneratingLevel}생성 중...{:else}새 게임 생성{/if}
          </button>
        </div>
      </section>

      <!-- 사용자 플레이 통계 -->
      <section class="card panel">
        <h2 class="panel-title">플레이 통계</h2>
        {#if userStats}
          <div class="stats-grid" style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem; text-align: left; margin-bottom: 0.5rem;">
            <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
              <div style="font-size: 0.75rem; color: var(--text-muted);">총 해결 수</div>
              <div style="font-size: 1.1rem; font-weight: bold; color: var(--success);">{userStats.clearedCount}</div>
            </div>
            <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
              <div style="font-size: 0.75rem; color: var(--text-muted);">총 미해결 수</div>
              <div style="font-size: 1.1rem; font-weight: bold; color: var(--danger);">{userStats.unsolvedCount}</div>
            </div>
            <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05); grid-column: span 2;">
              <div style="font-size: 0.75rem; color: var(--text-muted);">평균 오버런 (최소 이동 대비)</div>
              <div style="font-size: 1.1rem; font-weight: bold; color: var(--primary);">{userStats.avgOverrunPct}%</div>
            </div>
            <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05); grid-column: span 2;">
              <div style="font-size: 0.75rem; color: var(--text-muted);">색상 길이당 풀이시간</div>
              <div style="font-size: 1.1rem; font-weight: bold; color: var(--accent);">{userStats.avgSecsPerCell}초/칸</div>
            </div>
          </div>
        {:else}
          <p style="font-size: 0.85rem; color: var(--text-muted);">통계를 불러오는 중...</p>
        {/if}
      </section>

      <!-- 플레이 기록 리스트 -->
      <section class="card panel" style="max-height: 400px; display: flex; flex-direction: column;">
        <h2 class="panel-title">플레이 히스토리</h2>
        
        <!-- 분류 버튼 그룹 -->
        <div class="filter-buttons" style="display: flex; gap: 0.3rem; margin-bottom: 0.5rem;">
          <button class="small" class:active={historyFilter === 'all'} onclick={() => historyFilter = 'all'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
            전체
          </button>
          <button class="small" class:active={historyFilter === 'solved'} onclick={() => historyFilter = 'solved'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
            해결
          </button>
          <button class="small" class:active={historyFilter === 'unsolved'} onclick={() => historyFilter = 'unsolved'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
            미해결
          </button>
          <button class="small" class:active={historyFilter === 'perfect'} onclick={() => historyFilter = 'perfect'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
            퍼펙트
          </button>
        </div>

        <div style="overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 0.5rem; padding-right: 0.2rem; max-height: 240px;">
          {#if filteredHistory.length > 0}
            {#each filteredHistory as item}
              <div class="history-item" style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); padding: 0.5rem; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; text-align: left;">
                <div>
                  <div style="font-size: 0.85rem; font-weight: bold; color: {item.success ? 'var(--success)' : 'var(--text-muted)'}; display: flex; align-items: center; gap: 0.3rem;">
                    <span>{item.width}x{item.height}</span>
                    <span style="font-size: 0.7rem; padding: 1px 4px; border-radius: 3px; background: rgba(255,255,255,0.1); color: var(--text-muted);">{getDifficultyLabel(item.difficulty)}</span>
                    {#if item.success}
                      {#if item.bestMoves === item.minMoves}
                        <span style="font-size: 0.65rem; color: #fbbf24; font-weight: bold;">(Perfect)</span>
                      {:else}
                        <span style="font-size: 0.65rem; color: var(--success); font-weight: normal;">(Solved)</span>
                      {/if}
                    {:else}
                      <span style="font-size: 0.65rem; color: var(--danger); font-weight: normal;">(Attempting)</span>
                    {/if}
                  </div>
                  <div style="font-size: 0.75rem; color: var(--text-muted); margin-top: 0.15rem;">
                    {#if item.success}
                      기록: {item.bestTime}초 / {item.bestMoves}이동 (최소: {item.minMoves})
                    {:else}
                      미해결 상태
                    {/if}
                  </div>
                </div>
                <button onclick={() => loadLevelBySeed(item.seed, item.width, item.height)} class="small secondary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;" disabled={isGameCompleted || isReplaying}>
                  다시 풀기
                </button>
              </div>
            {/each}
          {:else}
            <p style="font-size: 0.85rem; color: var(--text-muted); text-align: center; margin: auto 0;">조건에 맞는 기록이 없습니다.</p>
          {/if}
        </div>
      </section>
    </aside>
  </div>

  <!-- Integrity Debug Viewer (디버그뷰어) -->
  <section class="card debug-viewer-card">
    <div class="debug-viewer-header">
      <div class="title-area">
        <div class="live-status-dot"></div>
        <h2>노선 무결성 정밀 디버그뷰어 (Integrity Diagnostics)</h2>
      </div>
      <div class="actions-area">
        <label class="overlay-toggle-label">
          <input type="checkbox" bind:checked={showServerOverlay} />
          서버 점선 표시 (노랑)
        </label>
        <label class="overlay-toggle-label">
          <input type="checkbox" bind:checked={showLocalOverlay} />
          로컬 점선 표시 (초록)
        </label>
        <button onclick={runLocalSimulation} class="small primary">
          로컬 엔진 시뮬레이션 실행
        </button>
        <button onclick={clearDebugViewerStates} class="small secondary">
          디버그 상태 리셋
        </button>
        <button onclick={copyDebugState} class="small secondary">
          JSON 상태 복사
        </button>
      </div>
    </div>

    <div class="debug-viewer-body">
      <!-- 1. 패킷 및 시뮬레이션 요약 메타데이터 -->
      <div class="debug-metadata-grid">
        <div class="metadata-box">
          <span class="lbl">현재 기록된 패킷 수</span>
          <span class="val">{packetLog.length}개</span>
        </div>
        <div class="metadata-box">
          <span class="lbl">최근 검증 에러</span>
          <span class="val {validationError || debugViewerValidationError ? 'error-text' : 'success-text'}">
            {validationError || debugViewerValidationError || '에러 없음 (CLEAN)'}
          </span>
        </div>
        <div class="metadata-box">
          <span class="lbl">실패 패킷 인덱스</span>
          <span class="val {failedPacketIdx !== null ? 'error-text' : ''}">
            {failedPacketIdx !== null ? `${failedPacketIdx}번째 패킷` : 'N/A'}
          </span>
        </div>
      </div>

      <!-- 2. 상태 비교 매핑 (클라이언트 vs 서버 vs 로컬) -->
      <div class="debug-state-compare">
        <div class="compare-column">
          <h3>클라이언트 현 상태 (committedPaths)</h3>
          <div class="path-state-list">
            {#each endpoints as ep}
              {@const path = committedPaths[ep.colorId] || []}
              <div class="path-item">
                <span class="color-indicator" style="background-color: {ep.color};"></span>
                <span class="path-color-name">색상 {ep.colorId}:</span>
                <span class="path-coords">
                  {#if path.length > 0}
                    {path.join(' ➔ ')}
                  {:else}
                    (경로 없음)
                  {/if}
                </span>
              </div>
            {/each}
          </div>
        </div>

        <div class="compare-column">
          <h3>서버 복원 상태 (serverSimulatedPaths)</h3>
          <div class="path-state-list">
            {#if serverSimulatedPaths}
              {#each endpoints as ep}
                {@const path = serverSimulatedPaths[ep.colorId] || []}
                <div class="path-item">
                  <span class="color-indicator" style="background-color: {ep.color};"></span>
                  <span class="path-color-name">색상 {ep.colorId}:</span>
                  <span class="path-coords">
                    {#if path.length > 0}
                      {path.join(' ➔ ')}
                    {:else}
                      (경로 없음)
                    {/if}
                  </span>
                </div>
              {/each}
            {:else}
              <div class="no-data-msg">서버에 아직 완료 요청을 보내지 않았거나 에러 상태가 전달되지 않았습니다. (노란색 점선 미렌더링)</div>
            {/if}
          </div>
        </div>

        <div class="compare-column">
          <h3>로컬 시뮬레이션 복원 상태 (localSimulatedPaths)</h3>
          <div class="path-state-list">
            {#if localSimulatedPaths}
              {#each endpoints as ep}
                {@const path = localSimulatedPaths[ep.colorId] || []}
                <div class="path-item">
                  <span class="color-indicator" style="background-color: {ep.color};"></span>
                  <span class="path-color-name">색상 {ep.colorId}:</span>
                  <span class="path-coords">
                    {#if path.length > 0}
                      {path.join(' ➔ ')}
                    {:else}
                      (경로 없음)
                    {/if}
                  </span>
                </div>
              {/each}
            {:else}
              <div class="no-data-msg">로컬 엔진 시뮬레이션을 실행하여 확인하십시오. (초록색 점선 미렌더링)</div>
            {/if}
          </div>
        </div>
      </div>

      <!-- 3. 패킷 상세 디버거 및 로깅 분석기 그리드 -->
      <div class="debug-details-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; margin-top: 1.5rem;">
        <div class="packet-inspector" style="margin-top: 0;">
          <h3>패킷 히스토리 인스펙터 (Packet Log Inspector)</h3>
          <div class="packet-list-container">
            {#if packetLog.length === 0}
              <div class="no-packets">드래그를 마쳐서 생성된 패킷 로그가 아직 없습니다.</div>
            {:else}
              <table class="packet-table">
                <thead>
                  <tr>
                    <th>인덱스</th>
                    <th>세션 ID</th>
                    <th>색상 ID</th>
                    <th>시작 셀</th>
                    <th>움직임 개수</th>
                    <th>이동 방향 나열</th>
                  </tr>
                </thead>
                <tbody>
                  {#each packetLog as pkt, idx}
                    <tr class:highlight-error={idx === failedPacketIdx}>
                      <td>{idx}</td>
                      <td>{pkt.dragSessionId}</td>
                      <td>색상 {pkt.colorId}</td>
                      <td>{pkt.startCell}</td>
                      <td>{pkt.moves?.length || 0}개</td>
                      <td>
                        <span class="move-arrows">
                          {pkt.moves?.map((m: any) => ['↑', '↓', '←', '→'][m.direction] || '').join(' ')}
                        </span>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}
          </div>
        </div>

        <div class="log-analyzer-section">
          <h3>궤적 로깅 분석기 (Action Event Logs)</h3>
          <div id="debug-log-viewer" class="log-viewer" style="height: 250px; margin-top: 0.5rem; overflow-y: auto;">
            {#if debugLogs.length === 0}
              <div class="log-empty">마우스로 노드를 드래그하여 연결을 시작하십시오.</div>
            {:else}
              {#each debugLogs as log}
                <div class="log-line {log.type}">{log.text}</div>
              {/each}
            {/if}
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- Win Modal Overlay -->
  {#if showClearModal}
    <div class="modal-overlay">
      <div class="modal-content">
        <h2 class="modal-title">STAGE CLEAR!</h2>
        <p class="modal-desc">
          서버의 리플레이 시뮬레이터 검증 결과, 노선 무결성 검증을 완벽하게 통과하였습니다!
        </p>

        {#if level}
          {#if dragSessionCount === level.minMoves}
            <div class="badge-all-perfect" style="background: linear-gradient(135deg, #ec4899, #8b5cf6); color: white; padding: 0.5rem 1rem; border-radius: 8px; font-weight: bold; font-size: 1.1rem; text-shadow: 0 0 10px rgba(236, 72, 153, 0.6); margin: 0.8rem auto; display: inline-block; animation: pulse 1.5s infinite;">
              👑 ALL PERFECT! (드래그 수정 없음)
            </div>
          {:else if moveCount === level.minMoves}
            <div class="badge-perfect" style="background: linear-gradient(135deg, #10b981, #3b82f6); color: white; padding: 0.5rem 1rem; border-radius: 8px; font-weight: bold; font-size: 1.1rem; text-shadow: 0 0 10px rgba(16, 185, 129, 0.6); margin: 0.8rem auto; display: inline-block;">
              ⭐ PERFECT CLEAR! (최소 이동 성공)
            </div>
          {/if}
        {/if}

        <div class="modal-stats" style="margin-top: 0.5rem;">
          <div class="stat-box">
            <span class="label">소요 시간</span>
            <span class="value">{formatTime(gameTimer)}</span>
          </div>
          <div class="stat-box">
            <span class="label">이동 횟수</span>
            <span class="value">{moveCount}</span>
          </div>
          <div class="stat-box">
            <span class="label">드래그 횟수</span>
            <span class="value">{dragSessionCount}</span>
          </div>
        </div>
        <div class="modal-buttons">
          <button class="primary" onclick={loadNewPuzzleByDifficulty}>다음 스테이지</button>
          <button onclick={() => { showClearModal = false; }}>계속 보기</button>
        </div>
      </div>
    </div>
  {/if}

  <!-- User Settings Modal Overlay -->
  {#if showSettingsModal}
    <div class="modal-overlay" onclick={() => showSettingsModal = false} role="none">
      <div class="modal-content settings-modal-content" onclick={e => e.stopPropagation()} role="none">
        <h2 class="modal-title" style="color: var(--primary); text-shadow: 0 0 15px rgba(99, 102, 241, 0.4);">사용자 설정</h2>
        <div class="settings-form">
          <div class="setting-item" style="text-align: left;">
            <label for="setting-theme" style="margin-bottom: 0.3rem; display: block;">색상 테마</label>
            <select id="setting-theme" bind:value={colorTheme} onchange={updateSettings} disabled={isReplaying || isSyncingSettings} style="width: 100%;">
              <option value="vivid">비비드 (Vivid)</option>
              <option value="neon">네온 (Neon)</option>
              <option value="pastel">파스텔 (Pastel)</option>
            </select>
          </div>
          <div class="setting-item" style="text-align: left; margin-top: 0.8rem;">
            <label for="setting-line-width" style="margin-bottom: 0.3rem; display: block;">선 두께 비율: {lineWidth}</label>
            <input 
              id="setting-line-width" 
              type="range" 
              min="0.1" 
              max="0.9" 
              step="0.05" 
              bind:value={lineWidth} 
              onchange={updateSettings} 
              disabled={isReplaying || isSyncingSettings}
              style="width: 100%; cursor: pointer;"
            />
          </div>
          <div class="setting-item" style="text-align: left; margin-top: 0.8rem;">
            <label for="setting-cut-rule" style="margin-bottom: 0.3rem; display: block;">경로 자르기 규칙</label>
            <select id="setting-cut-rule" bind:value={pathCutRule} onchange={updateSettings} disabled={isReplaying || isSyncingSettings} style="width: 100%;">
              <option value="touch">터치 즉시 잘라내기 (Touch)</option>
              <option value="none">잘라내지 않음 (None)</option>
            </select>
          </div>
        </div>
        <div class="modal-buttons" style="margin-top: 2rem;">
          <button class="primary" onclick={() => showSettingsModal = false} disabled={isSyncingSettings} style="width: 100%;">닫기</button>
        </div>
      </div>
    </div>
  {/if}

  {#if isSyncingSettings}
    <div class="sync-spinner-overlay" role="none">
      <Spinner size={120} showGrid={true} />
      <p style="margin-top: 1.5rem; font-size: 1.05rem; font-weight: 300; color: rgba(255,255,255,0.9);">설정 동기화 중...</p>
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

  .sync-spinner-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    background: rgba(0, 0, 0, 0.65);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    z-index: 10000;
    color: white;
    font-size: 1.2rem;
    font-weight: 500;
    backdrop-filter: blur(4px);
  }

  .spinner {
    border: 4px solid rgba(255, 255, 255, 0.1);
    width: 50px;
    height: 50px;
    border-radius: 50%;
    border-left-color: var(--primary);
    animation: spin 1s linear infinite;
    margin-bottom: 1rem;
  }

  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }

  :global(*), :global(*::before), :global(*::after) {
    box-sizing: border-box;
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

  @media (max-width: 500px) {
    .game-container {
      padding: 0.75rem;
      gap: 1rem;
    }
    .card {
      padding: 1rem;
      border-radius: 16px;
    }
    .stats-row {
      display: grid !important;
      grid-template-columns: repeat(5, 1fr) !important;
      padding: 0.5rem 0.2rem !important;
      gap: 2px !important;
    }
    .stat-box .label {
      font-size: 0.6rem !important;
    }
    .stat-box .value {
      font-size: 0.85rem !important;
    }
    .board-controls-row {
      gap: 0.4rem !important;
      flex-wrap: wrap !important;
    }
    .board-controls-row button,
    .replay-controls-row button {
      flex-direction: column !important;
      padding: 0.5rem 0.2rem !important;
      font-size: 0.7rem !important;
      gap: 0.15rem !important;
      min-width: 0 !important;
    }
    .logo-area h1 {
      font-size: 1.8rem !important;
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
    min-width: 0;
    width: 100%;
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
    border-radius: 5px;
    padding: 5px;
    touch-action: auto;
    width: 100%;
    box-sizing: border-box;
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
    top: 0px;
    left: 0px;
    width: 100%;
    height: 100%;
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

  .settings-form {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding-top: 0.2rem;
  }

  .setting-item {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .setting-item label {
    font-size: 0.8rem;
    color: #9ca3af;
    font-weight: 500;
  }

  .setting-item select {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.6rem 0.8rem;
    color: #f3f4f6;
    font-family: inherit;
    font-size: 0.85rem;
    outline: none;
    cursor: pointer;
  }

  .setting-item select:focus {
    border-color: var(--primary);
  }

  .setting-item input[type="range"] {
    width: 100%;
    accent-color: var(--primary);
    cursor: pointer;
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
    gap: 1rem;
    justify-content: center;
    width: 100%;
  }

  .modal-buttons button {
    flex: 1;
    justify-content: center;
  }

  .board-controls-row {
    display: flex;
    gap: 0.75rem;
    width: 100%;
    max-width: 480px;
    justify-content: center;
    margin-top: 0.5rem;
  }

  .board-controls-row button {
    flex: 1;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.25rem;
    padding: 0.6rem 0.4rem;
    font-size: 0.8rem;
    line-height: 1.2;
  }

  .replay-panel {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: 100%;
    max-width: 480px;
    margin-top: 0.5rem;
    padding: 0.8rem !important;
    background: rgba(31, 41, 55, 0.45) !important;
    border: 1px solid var(--border) !important;
    border-radius: 16px;
    box-shadow: 0 8px 32px 0 rgba(0, 0, 0, 0.37);
    backdrop-filter: blur(8px);
  }

  .replay-controls-row {
    display: flex;
    gap: 0.5rem;
    width: 100%;
  }

  .replay-controls-row button {
    flex: 1;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 0.2rem;
    padding: 0.5rem 0.3rem;
    font-size: 0.75rem;
    line-height: 1.2;
  }

  .replay-controls-row button.speed-active {
    background: rgba(245, 158, 11, 0.15) !important;
    border-color: #f59e0b !important;
    color: #fde047 !important;
    box-shadow: 0 0 10px rgba(245, 158, 11, 0.4);
  }

  .timeline-container {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: 100%;
    padding: 0.2rem 0.4rem;
  }

  .timeline-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 0.75rem;
    color: #9ca3af;
  }

  .timeline-mode-badge {
    background: rgba(255, 255, 255, 0.08);
    padding: 0.15rem 0.4rem;
    border-radius: 6px;
    font-size: 0.7rem;
    color: #e5e7eb;
    font-weight: 500;
  }

  .timeline-progress {
    font-family: monospace;
  }

  .timeline-slider-wrapper {
    position: relative;
    width: 100%;
    height: 24px;
    display: flex;
    align-items: center;
  }

  .timeline-slider {
    width: 100%;
    height: 6px;
    background: rgba(255, 255, 255, 0.15);
    border-radius: 3px;
    outline: none;
    margin: 0;
    -webkit-appearance: none;
    appearance: none;
    accent-color: var(--primary);
    cursor: pointer;
    position: relative;
    z-index: 2;
  }

  .timeline-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 0 8px rgba(255, 255, 255, 0.8), 0 2px 4px rgba(0, 0, 0, 0.5);
    cursor: pointer;
    transition: transform 0.1s;
  }

  .timeline-slider::-webkit-slider-thumb:hover {
    transform: scale(1.2);
  }

  .completion-mark-indicator {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid #111827;
    z-index: 3;
    pointer-events: none;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
  }

  .replay-finished-overlay {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(17, 24, 39, 0.75);
    backdrop-filter: blur(6px);
    border-radius: 16px;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 100;
    cursor: pointer;
    animation: fadeIn 0.3s ease-out;
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  .overlay-content {
    text-align: center;
    color: #f3f4f6;
    padding: 1.5rem;
    border-radius: 12px;
    background: rgba(31, 41, 55, 0.9);
    border: 1px solid var(--border);
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5);
    max-width: 80%;
    transform: translateY(0);
    animation: slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1);
  }

  @keyframes slideUp {
    from { transform: translateY(15px); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }

  .overlay-icon {
    font-size: 2.5rem;
    display: block;
    margin-bottom: 0.5rem;
    animation: pulse 2s infinite;
  }

  @keyframes pulse {
    0% { transform: scale(1); }
    50% { transform: scale(1.1); }
    100% { transform: scale(1); }
  }

  .overlay-content h3 {
    margin: 0 0 0.5rem 0;
    font-size: 1.2rem;
    font-weight: 700;
    color: #ffffff;
  }

  .overlay-content p {
    margin: 0;
    font-size: 0.85rem;
    color: #9ca3af;
  }

  @media (max-width: 900px) {
    .debug-details-grid {
      grid-template-columns: 1fr !important;
    }
    .debug-viewer-header {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.75rem !important;
    }
    .debug-viewer-header .actions-area {
      width: 100%;
    }
    .debug-metadata-grid {
      grid-template-columns: 1fr !important;
      gap: 0.5rem !important;
    }
  }

  /* Integrity Debug Viewer Styles */
  .debug-viewer-card {
    margin-top: 1.5rem;
    border: 1px solid rgba(234, 179, 8, 0.25);
    background: rgba(13, 17, 23, 0.95);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5), inset 0 0 15px rgba(234, 179, 8, 0.05);
    max-width: 100%;
    box-sizing: border-box;
  }

  .debug-viewer-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    padding-bottom: 0.75rem;
    margin-bottom: 1rem;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .debug-viewer-header .title-area {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .live-status-dot {
    width: 8px;
    height: 8px;
    background-color: #33ff66;
    border-radius: 50%;
    box-shadow: 0 0 8px #33ff66;
    animation: blink-dot 2s infinite ease-in-out;
  }

  @keyframes blink-dot {
    0%, 100% { opacity: 0.4; }
    50% { opacity: 1; }
  }

  .debug-viewer-header h2 {
    font-size: 1.15rem;
    font-weight: 700;
    color: #e3e4e6;
  }

  .debug-viewer-header .actions-area {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
  }

  .debug-metadata-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1rem;
    margin-bottom: 1.25rem;
  }

  .metadata-box {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.05);
    border-radius: 12px;
    padding: 0.75rem;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .metadata-box .lbl {
    font-size: 0.7rem;
    color: #9ca3af;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 0.2rem;
  }

  .metadata-box .val {
    font-size: 0.95rem;
    font-weight: 700;
  }

  .success-text {
    color: #22c55e !important;
  }

  .error-text {
    color: #ef4444 !important;
  }

  .debug-state-compare {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 1rem;
    margin-bottom: 1.25rem;
  }

  @media (max-width: 900px) {
    .debug-metadata-grid, .debug-state-compare {
      grid-template-columns: 1fr;
    }
  }

  .compare-column {
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid rgba(255, 255, 255, 0.04);
    border-radius: 16px;
    padding: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 180px;
  }

  .compare-column h3 {
    font-size: 0.85rem;
    font-weight: 700;
    color: #e5e7eb;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    padding-bottom: 0.4rem;
  }

  .path-state-list {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    font-family: monospace;
    font-size: 0.75rem;
    max-height: 150px;
    overflow-y: auto;
  }

  .path-item {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    background: rgba(255, 255, 255, 0.02);
    padding: 0.3rem 0.5rem;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.02);
  }

  .color-indicator {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
    margin-top: 4px;
  }

  .path-color-name {
    color: #9ca3af;
    font-weight: 600;
  }

  .path-coords {
    color: #f3f4f6;
    word-break: break-all;
    flex-grow: 1;
  }

  .move-arrows {
    word-break: break-all;
    white-space: normal;
  }

  .no-data-msg {
    color: #6b7280;
    font-size: 0.75rem;
    margin: auto;
    text-align: center;
    line-height: 1.4;
  }

  .packet-inspector {
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid rgba(255, 255, 255, 0.04);
    border-radius: 16px;
    padding: 1rem;
  }

  .packet-inspector h3 {
    font-size: 0.85rem;
    font-weight: 700;
    color: #e5e7eb;
    margin-bottom: 0.6rem;
  }

  .packet-list-container {
    max-height: 200px;
    overflow-y: auto;
    border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.05);
  }

  .packet-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.75rem;
    font-family: monospace;
    text-align: left;
  }

  .packet-table th, .packet-table td {
    padding: 0.5rem 0.75rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  }

  .packet-table th {
    background: rgba(0, 0, 0, 0.4);
    color: #9ca3af;
    font-weight: 600;
  }

  .packet-table tr:hover {
    background: rgba(255, 255, 255, 0.02);
  }

  .packet-table tr.highlight-error {
    background: rgba(239, 68, 68, 0.15) !important;
    border-left: 3px solid #ef4444;
  }

  .no-packets {
    color: #6b7280;
    font-size: 0.75rem;
    text-align: center;
    padding: 2rem 0;
  }

  .path-badge {
    background: rgba(99, 102, 241, 0.15);
    border: 1px solid rgba(99, 102, 241, 0.3);
    color: #c7d2fe;
    padding: 0.1rem 0.3rem;
    border-radius: 4px;
  }

  .empty-badge {
    color: #6b7280;
  }

  .overlay-toggle-label {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.75rem;
    color: #9ca3af;
    cursor: pointer;
    user-select: none;
    margin-right: 0.5rem;
  }

  .overlay-toggle-label input {
    cursor: pointer;
    width: auto;
    height: auto;
    margin: 0;
  }
  .sync-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(4px);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    z-index: 10000;
    color: white;
    font-weight: bold;
  }

  .sync-overlay .spinner {
    width: 40px;
    height: 40px;
    border: 4px solid rgba(255, 255, 255, 0.3);
    border-top-color: #6366f1;
    border-radius: 50%;
    animation: spin 1s linear infinite;
    margin-bottom: 1rem;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  button.small.active {
    background: var(--primary) !important;
    color: white !important;
    border-color: var(--primary) !important;
    box-shadow: 0 0 10px rgba(99, 102, 241, 0.4);
  }
</style>
