// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 클라이언트와 서버 공용의 순수 게임 룰 엔진 및 상태 관리를 구현하여, +page.svelte의 비대화를 방지하고 실시간 확장(대전, 협업)에 대처합니다.
import { tick } from 'svelte';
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
import { 
  type DifficultyLevel,
  getDifficultyFromLevelNumber,
  getLevelNumberFromDifficulty,
  DIFFICULTY_LIST,
  getDifficultyLabel
} from '$lib/shared/difficulty';
import { getProceduralColor } from '$lib/shared/color';

export class GameSession {
  // 사용자 설정 상태
  lineWidth = $state(0.3);
  colorTheme = $state('vivid');
  pathCutRule = $state('touch');
  isSyncingSettings = $state(false);
  isGeneratingLevel = $state(false);

  normalInsertionThreshold = $derived(1.0 - (this.lineWidth * 0.85));
  collisionInsertionThreshold = $derived(0.5 + (this.lineWidth * 0.2));

  // 퍼즐 및 유저 정보
  currentSeed = $state(Math.random().toString(36).substring(2, 10));
  seedInput = $state('');
  userId = $state('anonymous');
  level = $state<any>(null);
  boardSize = $state(5);
  selectedDifficulty = $state('Medium');
  minSize = $state(5);
  maxSize = $state(8);

  // 파생 맵 리소스
  endpoints = $derived(
    this.level?.elements?.filter((e: any) => e.type === 'endpoint').map((e: any, idx: number) => ({
      colorId: idx + 1,
      start: e.cells[0],
      end: e.cells[1],
      color: getProceduralColor(idx, 'oklch', this.colorTheme).hex,
      colorName: `색상 ${idx + 1}`
    })) || []
  );
  obstacles = $derived(this.level?.elements?.find((e: any) => e.type === 'obstacle')?.cells || []);
  bridges = $derived(this.level?.elements?.find((e: any) => e.type === 'bridge')?.cells || []);
  warps = $derived(
    this.level?.elements?.filter((e: any) => e.type === 'warp').map((e: any, idx: number) => ({
      cellA: e.cells[0],
      cellB: e.cells[1],
      color: getProceduralColor(idx + 10, 'oklch', this.colorTheme).hex
    })) || []
  );

  // 플레이 중 드로잉 상태
  activeColorId = $state<number | null>(null);
  committedPaths = $state<Record<number, number[]>>({});
  draftPaths = $state<Record<number, number[]>>({});
  draftPath = $state<number[]>([]);
  originalCommittedPaths = $state<Record<number, number[]>>({});
  
  undoHistory = $state<Array<{
    paths: Record<number, number[]>;
    moveCount: number;
    lastMovedColorId: number | null;
  }>>([]);

  moveCount = $state(0);
  dragSessionCount = $state(0);
  lastMovedColorId = $state<number | null>(null);
  gameTimer = $state(0);
  currentDragSessionId = 0;
  isGameCompleted = $state(false);

  // 리플레이 타임라인 제어 상태
  isReplaying = $state(false);
  replayFrames = $state<any[]>([]);
  currentFrameIdx = $state(0);
  currentReplayTimeMs = $state(0);
  isReplayPaused = $state(false);
  isReplayFinished = $state(false);
  replaySpeedMode = $state<'fast' | 'realtime'>('fast');
  replayTimerId: any = null;
  replayAnimationId: any = null;
  lastTickTime = 0;
  originalPathsBackup: any = null;

  // 타이머 및 패킷 로그
  timerInterval: any = null;
  gameStartTime = $state(0);
  lastMoveTime = $state(0);
  packetLog = $state<any[]>([]);
  debugLogs = $state<Array<{ text: string; type: string }>>([]);
  
  // 모달 및 유저 기록
  showClearModal = $state(false);
  showSettingsModal = $state(false);
  validationError = $state<string | null>(null);
  userStats = $state<any>(null);
  playHistory = $state<any[]>([]);
  hasStartedTimer = $state(false);

  // 뷰 연동 이벤트용 포인터 위치
  mouseX = $state(0);
  mouseY = $state(0);
  currentClientX = 0;
  currentClientY = 0;
  currentDragStartPacketIdx = -1;
  isDrawing = $state(false);

  // 디버그 뷰어 관련
  showServerOverlay = $state(true);
  showLocalOverlay = $state(true);
  serverSimulatedPaths = $state<Record<number, number[]> | null>(null);
  localSimulatedPaths = $state<Record<number, number[]> | null>(null);
  failedPacketIdx = $state<number | null>(null);
  debugViewerValidationError = $state<string | null>(null);

  // 플레이 히스토리 필터 상태
  historyFilter = $state<'all' | 'solved' | 'unsolved' | 'perfect'>('all');
  filteredHistory = $derived(
    this.historyFilter === 'solved' ? this.playHistory.filter(item => item.success) :
    this.historyFilter === 'unsolved' ? this.playHistory.filter(item => !item.success) :
    this.historyFilter === 'perfect' ? this.playHistory.filter(item => item.success && item.bestMoves === item.minMoves) :
    this.playHistory
  );

  // 완료 마크 틱 생성
  completionMarks = $derived(
    (() => {
      if (this.replayFrames.length === 0) return [];
      const marks: any[] = [];
      const colorCompletedAt: Record<number, number> = {};
      
      for (let t = 0; t < this.replayFrames.length; t++) {
        const frame = this.replayFrames[t];
        this.endpoints.forEach((ep: any) => {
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
      
      const totalDur = this.replayFrames[this.replayFrames.length - 1]?.timestamp || 1;
      
      Object.entries(colorCompletedAt).forEach(([cIdStr, frameIdx]) => {
        const cId = parseInt(cIdStr);
        const ep = this.endpoints.find((e: any) => e.colorId === cId);
        if (ep) {
          const framePercent = this.replayFrames.length > 1 ? (frameIdx / (this.replayFrames.length - 1)) * 100 : 0;
          const timestamp = this.replayFrames[frameIdx]?.timestamp || 0;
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

  totalDuration = $derived(this.replayFrames.length > 0 ? this.replayFrames[this.replayFrames.length - 1].timestamp : 0);

  // 외부 트리거 이벤트 콜백
  onDrawRequest: (() => void) | null = null;
  onResizeRequest: (() => void) | null = null;

  constructor() {}

  // 뷰포트 드로잉 트리거 헬퍼
  requestDraw() {
    if (this.onDrawRequest) this.onDrawRequest();
  }

  requestResize() {
    if (this.onResizeRequest) this.onResizeRequest();
  }

  addLog(text: string, type = 'system') {
    this.debugLogs = [...this.debugLogs, { text, type }];
    setTimeout(() => {
      const container = document.getElementById('debug-log-viewer');
      if (container) container.scrollTop = container.scrollHeight;
    }, 20);
  }

  async updateSettings() {
    this.isSyncingSettings = true;
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineWidth: this.lineWidth,
          colorTheme: this.colorTheme,
          pathCutRule: this.pathCutRule,
          lastPlayDifficulty: this.selectedDifficulty
        })
      });
      if (this.level && this.currentSeed) {
        const res = await fetch(`/api/level?seed=${encodeURIComponent(this.currentSeed)}&width=${this.boardSize}&height=${this.boardSize}`);
        if (res.ok) {
          const data = await res.json();
          this.level.elements = data.elements;
        }
      }
      this.requestDraw();
    } catch (e) {
      console.error('설정 저장 실패:', e);
    } finally {
      this.isSyncingSettings = false;
    }
  }

  async updateSettingsDifficultyOnly(difficulty: string) {
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineWidth: this.lineWidth,
          colorTheme: this.colorTheme,
          pathCutRule: this.pathCutRule,
          lastPlayDifficulty: difficulty
        })
      });
    } catch (e) {
      console.error('마지막 플레이 난이도 저장 실패:', e);
    }
  }

  async loadStats() {
    try {
      const res = await fetch(`/api/stats?userId=${this.userId}`);
      if (res.ok) {
        const data = await res.json();
        this.userStats = data.stats;
        this.playHistory = data.history;
      }
    } catch (e) {
      console.error('통계 로드 실패:', e);
    }
  }

  async logLevelStarted(levelId: number) {
    try {
      await fetch('/api/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: this.userId,
          levelId,
          success: false,
          moveCount: 0,
          timeTaken: 0,
          packets: []
        })
      });
      this.loadStats();
    } catch (e) {
      console.error('레벨 시작 로그 기록 실패:', e);
    }
  }

  applyLevelData(data: any) {
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.validationError = null;
    this.showClearModal = false;
    this.currentSeed = data.seed;
    this.seedInput = data.seed;
    this.isGameCompleted = false;

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const levelNum = getLevelNumberFromDifficulty(this.selectedDifficulty as DifficultyLevel);
      url.searchParams.set('seed', data.seed);
      url.searchParams.set('difficulty', String(levelNum));
      url.searchParams.set('minSize', String(this.minSize));
      url.searchParams.set('maxSize', String(this.maxSize));
      window.history.pushState({}, '', url.toString());
    }

    this.level = data;
    this.boardSize = data.width;
    this.updateSettingsDifficultyOnly(this.selectedDifficulty);

    this.committedPaths = {};
    this.draftPaths = {};
    this.originalCommittedPaths = {};
    this.endpoints.forEach((ep: any) => {
      this.committedPaths[ep.colorId] = [];
      this.draftPaths[ep.colorId] = [];
    });
    this.activeColorId = null;
    this.draftPath = [];
    this.undoHistory = [];
    this.moveCount = 0;
    this.dragSessionCount = 0;
    this.lastMovedColorId = null;
    this.gameTimer = 0;
    this.hasStartedTimer = false;
    
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    
    this.packetLog = [];
    this.serverSimulatedPaths = null;
    this.localSimulatedPaths = null;
    this.failedPacketIdx = null;
    this.debugViewerValidationError = null;
    this.debugLogs = [];

    this.logLevelStarted(data.id);
    this.addLog(`[스테이지 로드] Seed: ${this.level.seed} (${this.level.width}x${this.level.height})`, 'system');
    
    tick().then(() => {
      this.requestResize();
    });
  }

  async loadLevelBySeed(seed: string, width?: number, height?: number) {
    this.showClearModal = false;
    this.isGeneratingLevel = true;
    try {
      let url = `/api/level?seed=${encodeURIComponent(seed)}`;
      if (width !== undefined && height !== undefined) {
        url += `&width=${width}&height=${height}`;
      }
      const res = await fetch(url);
      if (!res.ok) {
        this.addLog('레벨 정보 조회 실패', 'system');
        return;
      }
      const data = await res.json();
      this.applyLevelData(data);
    } catch (e: any) {
      this.addLog(`서버 로드 오류: ${e.message}`, 'system');
    } finally {
      this.isGeneratingLevel = false;
    }
  }

  async loadNewPuzzleByDifficulty() {
    this.showClearModal = false;
    this.isGeneratingLevel = true;
    this.addLog(`[새 게임 생성 요청] 난이도: ${this.selectedDifficulty}, 크기: ${this.minSize}~${this.maxSize}`, 'system');

    try {
      const res = await fetch(`/api/level?difficulty=${encodeURIComponent(this.selectedDifficulty)}&minSize=${this.minSize}&maxSize=${this.maxSize}`);
      if (!res.ok) {
        this.addLog('새로운 퍼즐 생성에 실패했습니다.', 'system');
        return;
      }
      const data = await res.json();
      this.addLog(`[생성 완료] 서버 측 필터링 퍼즐 획득 (난이도: ${getDifficultyLabel(data.difficulty)}, NCDI: ${data.ncdi})`, 'success');
      this.applyLevelData(data);
    } catch (e: any) {
      this.addLog(`서버 생성 요청 오류: ${e.message}`, 'system');
    } finally {
      this.isGeneratingLevel = false;
    }
  }

  getEngineLevel(): EngineLevel {
    if (!this.level) {
      return { width: 0, height: 0, elements: [] };
    }
    return {
      width: this.level.width,
      height: this.level.height,
      elements: this.level.elements
    };
  }

  pushToUndoStack() {
    this.undoHistory = [
      ...this.undoHistory,
      {
        paths: JSON.parse(JSON.stringify(this.committedPaths)),
        moveCount: this.moveCount,
        lastMovedColorId: this.lastMovedColorId
      }
    ];
    if (this.undoHistory.length > 50) this.undoHistory.shift();
  }

  undoAction() {
    if (this.isSyncingSettings || this.isReplaying) return;
    if (this.undoHistory.length > 0) {
      const prev = this.undoHistory.pop()!;
      this.committedPaths = prev.paths;
      this.draftPaths = JSON.parse(JSON.stringify(this.committedPaths));
      this.moveCount = prev.moveCount;
      this.lastMovedColorId = prev.lastMovedColorId;
      if (this.packetLog.length > 0) {
        const lastSessionId = this.packetLog[this.packetLog.length - 1].dragSessionId;
        this.packetLog = this.packetLog.filter(p => p.dragSessionId !== lastSessionId);
      }
      this.requestDraw();
      this.addLog('[Undo] 궤적 1회 실행 취소', 'system');
    }
  }

  resetLevel() {
    if (this.isSyncingSettings || this.isReplaying) return;
    this.committedPaths = {};
    this.draftPath = [];
    this.draftPaths = {};
    this.undoHistory = [];
    this.moveCount = 0;
    this.dragSessionCount = 0;
    this.lastMovedColorId = null;
    this.packetLog = [];
    this.serverSimulatedPaths = null;
    this.localSimulatedPaths = null;
    this.failedPacketIdx = null;
    this.debugViewerValidationError = null;
    
    if (this.isGameCompleted) {
      this.gameTimer = 0;
      this.hasStartedTimer = false;
      if (this.timerInterval) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
      }
      this.isGameCompleted = false;
    }
    
    this.requestDraw();
    this.addLog('[초기화] 현재 스테이지 그리기 상태 리셋', 'system');
  }

  checkWinCondition() {
    if (!this.level) return;
    
    let allFinished = true;
    this.endpoints.forEach((ep: any) => {
      const path = this.committedPaths[ep.colorId] || [];
      const hasConnected = path.length >= 2 && (
        (path[0] === ep.start && path[path.length - 1] === ep.end) ||
        (path[0] === ep.end && path[path.length - 1] === ep.start)
      );
      if (!hasConnected) allFinished = false;
    });

    if (!allFinished) return;

    // 점유율 확인
    const occupiedCells = new Set<number>();
    Object.values(this.committedPaths).forEach((p: number[]) => {
      p.forEach(c => occupiedCells.add(c));
    });
    
    const totalCells = this.level.width * this.level.height;
    const obstacleCount = this.obstacles.length;
    const playableCells = totalCells - obstacleCount;

    if (occupiedCells.size === playableCells) {
      // 해결 완료!
      this.isGameCompleted = true;
      if (this.timerInterval) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
      }
      this.logLevelCleared();
    }
  }

  async logLevelCleared() {
    try {
      const res = await fetch('/api/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: this.userId,
          levelId: this.level.id,
          success: true,
          moveCount: this.moveCount,
          timeTaken: this.gameTimer,
          packets: this.packetLog
        })
      });
      
      const resData = await res.json();
      if (!resData.success) {
        this.validationError = resData.error || "서버 검증 실패";
        this.addLog(`[검증 오류] 서버 검증 실패: ${this.validationError}`, 'error');
      } else {
        this.addLog('[검증 성공] 완벽한 해결이 서버에서 검증되었습니다!', 'success');
        this.showClearModal = true;
      }
      this.loadStats();
    } catch (e: any) {
      this.addLog(`서버 검증 요청 실패: ${e.message}`, 'error');
    }
  }

  // --- 리플레이 핵심 로직 ---
  generateReplayFrames() {
    if (!this.level) return [];
    
    const tempPaths: Record<number, number[]> = {};
    this.endpoints.forEach((ep: any) => {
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
    
    for (let packetIdx = 0; packetIdx < this.packetLog.length; packetIdx++) {
      const packet = this.packetLog[packetIdx];
      const prevPacket = packetIdx > 0 ? this.packetLog[packetIdx - 1] : null;
      
      let packetStartDelay = 180;
      if (this.replaySpeedMode === 'realtime' && prevPacket) {
        const prevMovesDuration = prevPacket.moves.reduce((sum: number, m: any) => sum + m.delta, 0);
        const realTimeDiff = (packet.quotient - prevPacket.quotient) * 100 - prevMovesDuration;
        packetStartDelay = Math.max(100, Math.min(realTimeDiff, 1000));
      }
      
      const epForColor = this.endpoints.find((e: any) => e.colorId === packet.colorId);
      if (!epForColor) continue;
      
      const isClickingEndpoint = epForColor && (epForColor.start === packet.startCell || epForColor.end === packet.startCell);
      let existingPath = tempPaths[packet.colorId] || [];
      let startIdxInPath = existingPath.indexOf(packet.startCell);
      
      let path: number[] = [];
      const isSameSession = packetIdx > 0 && this.packetLog[packetIdx - 1].dragSessionId === packet.dragSessionId;
      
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
      const engineLevel = this.getEngineLevel();
      const afterIntersectionPaths = engineProcessIntersection(
        JSON.parse(JSON.stringify(tempPaths)),
        packet.colorId,
        path,
        engineLevel,
        undefined,
        this.pathCutRule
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
        const nextCell = engineGetNextCell(current, move.direction, this.level.width, this.level.height);
        if (nextCell === -1 || this.obstacles.includes(nextCell)) break;
        
        if (this.bridges.includes(current) && path.length >= 2) {
          const entryDir = engineGetDirection(path[path.length - 2], current, this.level.width);
          if (entryDir !== move.direction) break;
        }
        
        const existingIdx = path.indexOf(nextCell);
        if (existingIdx !== -1) {
          path = path.slice(0, existingIdx + 1);
        } else {
          path.push(nextCell);
          const warp = this.warps.find((w: any) => w.cellA === nextCell || w.cellB === nextCell);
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
          this.pathCutRule
        );
        Object.assign(tempPaths, afterMoveIntersectionPaths);
        
        let moveDelay = 30;
        if (this.replaySpeedMode === 'realtime') {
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

  getFrameIdxAtTimestamp(ms: number): number {
    if (this.replayFrames.length === 0) return 0;
    let idx = 0;
    for (let i = 0; i < this.replayFrames.length; i++) {
      if (this.replayFrames[i].timestamp <= ms) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }

  tickRealtime = () => {
    if (this.isReplayPaused || !this.isReplaying) return;
    const now = performance.now();
    const elapsed = now - this.lastTickTime;
    this.lastTickTime = now;
    
    this.currentReplayTimeMs += elapsed;
    const totalDur = this.totalDuration;
    
    if (this.currentReplayTimeMs >= totalDur) {
      this.currentReplayTimeMs = totalDur;
      this.isReplayPaused = true;
      this.isReplayFinished = true;
      this.currentFrameIdx = this.replayFrames.length - 1;
      const frame = this.replayFrames[this.currentFrameIdx];
      this.committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      this.requestDraw();
      this.addLog('[리플레이 완료] 궤적 재생이 완료되었습니다.', 'success');
      return;
    }
    
    const newIdx = this.getFrameIdxAtTimestamp(this.currentReplayTimeMs);
    if (newIdx !== this.currentFrameIdx) {
      this.currentFrameIdx = newIdx;
      const frame = this.replayFrames[this.currentFrameIdx];
      this.committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      this.requestDraw();
    }
    
    this.replayAnimationId = requestAnimationFrame(this.tickRealtime);
  };

  runFastReplayLoop() {
    if (this.replayTimerId) {
      clearTimeout(this.replayTimerId);
      this.replayTimerId = null;
    }
    
    if (this.currentFrameIdx >= this.replayFrames.length) {
      this.isReplayPaused = true;
      this.isReplayFinished = true;
      this.addLog('[리플레이 완료] 궤적 재생이 완료되었습니다.', 'success');
      return;
    }
    
    if (this.isReplayPaused) return;
    
    const frame = this.replayFrames[this.currentFrameIdx];
    this.committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
    this.requestDraw();
    this.currentReplayTimeMs = frame.timestamp;
    
    const nextFrame = this.replayFrames[this.currentFrameIdx + 1];
    const delay = nextFrame ? nextFrame.delay : 100;
    
    this.replayTimerId = setTimeout(() => {
      this.currentFrameIdx++;
      this.runFastReplayLoop();
    }, delay);
  }

  playReplay() {
    if (this.packetLog.length === 0 || !this.level) {
      this.addLog('[오류] 재생할 패킷 로그가 없습니다.', 'system');
      return;
    }

    this.addLog('[리플레이] 궤적 재생을 시작합니다...', 'system');
    
    this.originalPathsBackup = JSON.parse(JSON.stringify(this.committedPaths));
    
    this.isReplaying = true;
    this.isReplayPaused = false;
    this.isReplayFinished = false;
    this.currentFrameIdx = 0;
    this.currentReplayTimeMs = 0;
    
    this.replayFrames = this.generateReplayFrames();
    
    if (this.replaySpeedMode === 'realtime') {
      this.lastTickTime = performance.now();
      if (this.replayAnimationId) cancelAnimationFrame(this.replayAnimationId);
      this.replayAnimationId = requestAnimationFrame(this.tickRealtime);
    } else {
      this.runFastReplayLoop();
    }
  }

  toggleReplayPause() {
    this.isReplayPaused = !this.isReplayPaused;
    if (!this.isReplayPaused) {
      if (this.isReplayFinished) {
        this.isReplayFinished = false;
        this.currentFrameIdx = 0;
        this.currentReplayTimeMs = 0;
      }
      if (this.replaySpeedMode === 'realtime') {
        this.lastTickTime = performance.now();
        if (this.replayAnimationId) cancelAnimationFrame(this.replayAnimationId);
        this.replayAnimationId = requestAnimationFrame(this.tickRealtime);
      } else {
        this.runFastReplayLoop();
      }
    } else {
      if (this.replayTimerId) {
        clearTimeout(this.replayTimerId);
        this.replayTimerId = null;
      }
      if (this.replayAnimationId) {
        cancelAnimationFrame(this.replayAnimationId);
        this.replayAnimationId = null;
      }
    }
  }

  toggleReplaySpeedMode() {
    if (this.replayTimerId) {
      clearTimeout(this.replayTimerId);
      this.replayTimerId = null;
    }
    if (this.replayAnimationId) {
      cancelAnimationFrame(this.replayAnimationId);
      this.replayAnimationId = null;
    }
    
    const savedFrameIdx = this.currentFrameIdx;
    
    this.replaySpeedMode = this.replaySpeedMode === 'fast' ? 'realtime' : 'fast';
    this.addLog(`[리플레이] 속도 모드를 ${this.replaySpeedMode === 'fast' ? '가속' : '실시간'}으로 전환합니다.`, 'system');
    
    this.replayFrames = this.generateReplayFrames();
    this.currentFrameIdx = Math.min(savedFrameIdx, this.replayFrames.length - 1);
    this.currentReplayTimeMs = this.replayFrames[this.currentFrameIdx] ? this.replayFrames[this.currentFrameIdx].timestamp : 0;
    
    if (!this.isReplayPaused) {
      if (this.replaySpeedMode === 'realtime') {
        this.lastTickTime = performance.now();
        this.replayAnimationId = requestAnimationFrame(this.tickRealtime);
      } else {
        this.runFastReplayLoop();
      }
    } else {
      if (this.replayFrames[this.currentFrameIdx]) {
        this.committedPaths = JSON.parse(JSON.stringify(this.replayFrames[this.currentFrameIdx].committedPaths));
        this.requestDraw();
      }
    }
  }

  seekReplayTime(timeMs: number) {
    if (this.replayTimerId) {
      clearTimeout(this.replayTimerId);
      this.replayTimerId = null;
    }
    if (this.replayAnimationId) {
      cancelAnimationFrame(this.replayAnimationId);
      this.replayAnimationId = null;
    }
    
    this.isReplayFinished = false;
    this.currentReplayTimeMs = Math.max(0, Math.min(timeMs, this.totalDuration));
    this.currentFrameIdx = this.getFrameIdxAtTimestamp(this.currentReplayTimeMs);
    
    const frame = this.replayFrames[this.currentFrameIdx];
    if (frame) {
      this.committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      this.requestDraw();
    }
    
    if (!this.isReplayPaused) {
      this.lastTickTime = performance.now();
      this.replayAnimationId = requestAnimationFrame(this.tickRealtime);
    }
  }

  seekReplayFrame(frameIdx: number) {
    if (this.replayTimerId) {
      clearTimeout(this.replayTimerId);
      this.replayTimerId = null;
    }
    if (this.replayAnimationId) {
      cancelAnimationFrame(this.replayAnimationId);
      this.replayAnimationId = null;
    }
    
    this.isReplayFinished = false;
    this.currentFrameIdx = Math.max(0, Math.min(frameIdx, this.replayFrames.length - 1));
    const frame = this.replayFrames[this.currentFrameIdx];
    if (frame) {
      this.currentReplayTimeMs = frame.timestamp;
      this.committedPaths = JSON.parse(JSON.stringify(frame.committedPaths));
      this.requestDraw();
    }
    
    if (!this.isReplayPaused) {
      this.runFastReplayLoop();
    }
  }

  stopReplay(restore: boolean) {
    if (this.replayTimerId) {
      clearTimeout(this.replayTimerId);
      this.replayTimerId = null;
    }
    if (this.replayAnimationId) {
      cancelAnimationFrame(this.replayAnimationId);
      this.replayAnimationId = null;
    }
    this.isReplaying = false;
    this.isReplayPaused = false;
    this.isReplayFinished = false;
    if (restore && this.originalPathsBackup) {
      this.committedPaths = JSON.parse(JSON.stringify(this.originalPathsBackup));
    }
    this.originalPathsBackup = null;
    this.replayFrames = [];
    this.currentFrameIdx = 0;
    this.currentReplayTimeMs = 0;
    this.requestDraw();
  }

  // --- 유틸리티 및 진단 ---
  getFinishedFlows() {
    if (!this.level) return 0;
    let finished = 0;
    this.endpoints.forEach((ep: any) => {
      const path = this.committedPaths[ep.colorId];
      if (path && path.length >= 2 && 
          ((path[0] === ep.start && path[path.length - 1] === ep.end) || 
           (path[0] === ep.end && path[path.length - 1] === ep.start))) {
        finished++;
      }
    });
    return finished;
  }

  getPercentCoverage() {
    if (!this.level) return '0%';
    const usableCells = this.level.width * this.level.height - this.obstacles.length;
    const filledSet = new Set<number>();
    for (const path of Object.values(this.committedPaths)) {
      if (path && path.length >= 2) {
        path.forEach(c => filledSet.add(c));
      }
    }
    return `${Math.floor((filledSet.size / usableCells) * 100)}%`;
  }

  clearDebugViewerStates() {
    this.serverSimulatedPaths = null;
    this.localSimulatedPaths = null;
    this.failedPacketIdx = null;
    this.debugViewerValidationError = null;
    this.validationError = null;
    this.requestDraw();
  }

  runLocalSimulation() {
    if (!this.level) return;
    this.debugViewerValidationError = null;
    this.failedPacketIdx = null;
    
    const engineLevel = this.getEngineLevel();
    const paths: Record<number, number[]> = {};
    this.endpoints.forEach((ep: any) => {
      paths[ep.colorId] = [];
    });

    const simulationResult = simulatePackets(engineLevel, this.packetLog, paths);
    if (!simulationResult.success) {
      this.debugViewerValidationError = simulationResult.error;
      this.failedPacketIdx = simulationResult.failedPacketIndex;
      this.localSimulatedPaths = simulationResult.paths;
      this.addLog(`[로컬 디버그 시뮬레이션] 패킷 ${this.failedPacketIdx} 오류: ${this.debugViewerValidationError}`, 'system');
      this.requestDraw();
      return;
    }
    
    this.localSimulatedPaths = simulationResult.paths;
    this.addLog(`[로컬 디버그 시뮬레이션] 총 ${this.packetLog.length}개 패킷 모방 성공!`, 'success');
    this.requestDraw();
  }

  copyDebugState() {
    const debugState = {
      seed: this.level?.seed,
      width: this.level?.width,
      height: this.level?.height,
      endpoints: this.endpoints,
      packetLog: this.packetLog,
      committedPaths: this.committedPaths,
      serverSimulatedPaths: this.serverSimulatedPaths,
      validationError: this.validationError
    };
    navigator.clipboard.writeText(JSON.stringify(debugState, null, 2))
      .then(() => this.addLog('디버그 상태가 클립보드에 복사되었습니다.', 'success'))
      .catch(err => this.addLog(`복사 실패: ${err}`, 'error'));
  }
}
