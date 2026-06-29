<!--
// [이그조틱 아키텍처 - Phase 3: 최종 레이아웃 통합] 모놀리식 page.svelte를 다이어트하고, gameSession 세션 인스턴스를 통해 분할된 모든 컴포넌트(Board, ReplayTimeline, StatsSidebar, SettingsModal 등)들을 바인딩하여 아키텍처 결합도를 원천적으로 해결합니다.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { GameSession } from '$lib/state/gameSession.svelte';
  import Spinner from '$lib/components/Spinner.svelte';
  import Board from '$lib/components/Board.svelte';
  import ReplayTimeline from '$lib/components/ReplayTimeline.svelte';
  import StatsSidebar from '$lib/components/StatsSidebar.svelte';
  import SettingsModal from '$lib/components/SettingsModal.svelte';
  import IntegrityDiagnostics from '$lib/components/IntegrityDiagnostics.svelte';
  import { 
    type DifficultyLevel,
    getDifficultyFromLevelNumber,
    getLevelNumberFromDifficulty,
    getDifficultyLabel
  } from '$lib/shared/difficulty';

  const session = new GameSession();

  function formatTime(secs: number) {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function handleCustomSeedSubmit(e: Event) {
    e.preventDefault();
    if (session.isSyncingSettings || session.isReplaying || session.isGameCompleted) return;
    if (session.seedInput.trim()) {
      session.loadLevelBySeed(session.seedInput.trim());
    }
  }

  function generateRandomSeed() {
    if (session.isSyncingSettings || session.isReplaying || session.isGameCompleted) return;
    const rand = Math.random().toString(36).substring(2, 10);
    session.loadLevelBySeed(rand);
  }

  onMount(() => {
    let storedUserId = localStorage.getItem('traceit_user_id');
    if (!storedUserId) {
      storedUserId = 'user_' + Math.random().toString(36).substring(2, 10);
      localStorage.setItem('traceit_user_id', storedUserId);
    }
    session.userId = storedUserId;

    const urlParams = new URLSearchParams(window.location.search);
    const urlSeed = urlParams.get('seed');
    const urlDifficultyParam = urlParams.get('difficulty');
    const urlMinSize = urlParams.get('minSize');
    const urlMaxSize = urlParams.get('maxSize');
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
      session.currentSeed = urlSeed;
      session.seedInput = urlSeed;
    }
    if (urlDifficulty) {
      session.selectedDifficulty = urlDifficulty;
    }
    if (urlMinSize) {
      const parsed = parseInt(urlMinSize);
      if (!isNaN(parsed) && parsed >= 5 && parsed <= 15) session.minSize = parsed;
    }
    if (urlMaxSize) {
      const parsed = parseInt(urlMaxSize);
      if (!isNaN(parsed) && parsed >= 5 && parsed <= 15) session.maxSize = parsed;
    }

    async function loadSettingsAndLevel() {
      try {
        const res = await fetch('/api/settings');
        if (res.ok) {
          const settings = await res.json();
          session.lineWidth = settings.lineWidth;
          session.colorTheme = settings.colorTheme;
          session.pathCutRule = settings.pathCutRule;
          if (!urlDifficulty) {
            session.selectedDifficulty = settings.lastPlayDifficulty || 'Medium';
          }
        }
      } catch (e) {
        console.error('설정 로드 실패:', e);
      }
      session.loadStats();
      
      // 초기 URL 정규화 (seed 없이 시작하는 경우에만 difficulty 반영)
      if (typeof window !== 'undefined' && !urlSeed) {
        const url = new URL(window.location.href);
        const levelNum = getLevelNumberFromDifficulty(session.selectedDifficulty as DifficultyLevel);
        url.searchParams.set('difficulty', String(levelNum));
        url.searchParams.set('minSize', String(session.minSize));
        url.searchParams.set('maxSize', String(session.maxSize));
        window.history.replaceState({}, '', url.toString());
      }

      if (urlSeed) {
        session.loadLevelBySeed(urlSeed);
      } else {
        session.loadNewPuzzleByDifficulty();
      }
    }

    loadSettingsAndLevel();
  });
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
      <!-- 시드 제어용 폼 -->
      <form onsubmit={handleCustomSeedSubmit} class="seed-form">
        <input 
          type="text" 
          bind:value={session.seedInput} 
          placeholder="커스텀 Seed 입력..." 
          disabled={session.isGeneratingLevel || session.isReplaying || session.isGameCompleted || session.isSyncingSettings} 
        />
        <button type="submit" class="secondary small" disabled={session.isGeneratingLevel || session.isReplaying || session.isGameCompleted || session.isSyncingSettings}>
          이동
        </button>
      </form>
      <button onclick={generateRandomSeed} class="secondary small" disabled={session.isGeneratingLevel || session.isReplaying || session.isGameCompleted || session.isSyncingSettings}>
        랜덤 시드
      </button>
    </div>
  </header>

  <div class="dashboard">
    <!-- Main Board -->
    <section class="card board-card">
      {#if session.level && !session.isGeneratingLevel}
        <div class="stats-row">
          <div class="stat-box">
            <span class="label">난이도</span>
            <span class="value">{getDifficultyLabel(session.level.difficulty)}</span>
          </div>
          <div class="stat-box">
            <span class="label">경과 시간</span>
            <span class="value">{formatTime(session.gameTimer)}</span>
          </div>
          <div class="stat-box">
            <span class="label">이동</span>
            <span class="value">{session.moveCount}</span>
          </div>
          <div class="stat-box">
            <span class="label">연결</span>
            <span class="value">{session.getFinishedFlows()} / {session.endpoints.length}</span>
          </div>
          <div class="stat-box">
            <span class="label">점유</span>
            <span class="value">{session.getPercentCoverage()}</span>
          </div>
        </div>

        <div class="board-wrapper" style="max-width: 480px; width: 100%; position: relative;">
          <Board {session} />

          {#if session.isReplayFinished}
            <!-- Replay Completed Overlay -->
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="replay-finished-overlay" onclick={() => session.stopReplay(true)}>
              <div class="overlay-content">
                <span class="overlay-icon">🎬</span>
                <h3>리플레이 재생 완료</h3>
                <p>화면을 클릭하면 원래 게임으로 돌아갑니다.</p>
              </div>
            </div>
          {/if}
        </div>

        {#if session.isReplaying}
          <ReplayTimeline {session} />
        {:else}
          <div class="board-controls-row">
            <button onclick={() => session.showSettingsModal = true} class="secondary" title="사용자 설정">
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/>
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
              </svg>
              <br />
              설정
            </button>
            <button onclick={() => session.undoAction()} disabled={session.undoHistory.length === 0 || session.isGameCompleted}>
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/>
              </svg>
              <br />
              뒤로가기
            </button>
            <button onclick={() => session.resetLevel()}>
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"/>
              </svg>
              <br />
              리셋
            </button>
            <button onclick={() => session.playReplay()} class="primary" disabled={session.packetLog.length === 0}>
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
    <StatsSidebar {session} />
  </div>

  <!-- Integrity Debug Viewer (디버그뷰어) -->
  {#if session.level && !session.isGeneratingLevel}
    <IntegrityDiagnostics {session} />
  {/if}

  <!-- Win Modal Overlay -->
  {#if session.showClearModal}
    <div class="modal-overlay">
      <div class="modal-content">
        <h2 class="modal-title">STAGE CLEAR!</h2>
        <p class="modal-desc">
          서버의 리플레이 시뮬레이터 검증 결과, 노선 무결성 검증을 완벽하게 통과하였습니다!
        </p>

        {#if session.level}
          {#if session.dragSessionCount === session.level.minMoves}
            <div class="badge-all-perfect" style="background: linear-gradient(135deg, #ec4899, #8b5cf6); color: white; padding: 0.5rem 1rem; border-radius: 8px; font-weight: bold; font-size: 1.1rem; text-shadow: 0 0 10px rgba(236, 72, 153, 0.6); margin: 0.8rem auto; display: inline-block; animation: pulse 1.5s infinite;">
              👑 ALL PERFECT! (드래그 수정 없음)
            </div>
          {:else if session.moveCount === session.level.minMoves}
            <div class="badge-perfect" style="background: linear-gradient(135deg, #10b981, #3b82f6); color: white; padding: 0.5rem 1rem; border-radius: 8px; font-weight: bold; font-size: 1.1rem; text-shadow: 0 0 10px rgba(16, 185, 129, 0.6); margin: 0.8rem auto; display: inline-block;">
              ⭐ PERFECT CLEAR! (최소 이동 성공)
            </div>
          {/if}
        {/if}

        <div class="modal-stats" style="margin-top: 0.5rem;">
          <div class="stat-box">
            <span class="label">소요 시간</span>
            <span class="value">{formatTime(session.gameTimer)}</span>
          </div>
          <div class="stat-box">
            <span class="label">이동 횟수</span>
            <span class="value">{session.moveCount}</span>
          </div>
          <div class="stat-box">
            <span class="label">드래그 횟수</span>
            <span class="value">{session.dragSessionCount}</span>
          </div>
        </div>
        <div class="modal-buttons">
          <button class="primary" onclick={() => session.loadNewPuzzleByDifficulty()}>다음 스테이지</button>
          <button onclick={() => { session.showClearModal = false; }}>계속 보기</button>
        </div>
      </div>
    </div>
  {/if}

  <!-- User Settings Modal Overlay -->
  <SettingsModal {session} />

  {#if session.isSyncingSettings}
    <div class="sync-spinner-overlay" role="none">
      <Spinner size={120} showGrid={true} />
      <p style="margin-top: 1.5rem; font-size: 1.05rem; font-weight: 300; color: rgba(255,255,255,0.9);">설정 동기화 중...</p>
    </div>
  {/if}
</main>

<style>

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
    .board-controls-row button {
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

  /* Win Modal Styles */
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
</style>
