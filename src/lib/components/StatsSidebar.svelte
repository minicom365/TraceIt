<!--
// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 게임 설정, 플레이 통계 및 히스토리를 StatsSidebar.svelte 컴포넌트로 독립시켜 레이아웃 관심사를 분리합니다.
-->
<script lang="ts">
  import type { GameSession } from '$lib/state/gameSession.svelte';
  import { DIFFICULTY_LIST, getDifficultyLabel } from '$lib/shared/difficulty';

  let { session }: { session: GameSession } = $props();

  function handleDifficultyChange() {
    // URL은 실시간 업데이트 하지 않음. 새 게임을 시작할 때만 변경.
  }
</script>

<aside class="sidebar">
  <!-- 난이도 및 격자 범위 설정 -->
  <section class="card panel">
    <h2 class="panel-title">게임 설정</h2>
    <div class="setting-form" style="display: flex; flex-direction: column; gap: 0.8rem; text-align: left;">
      <div class="setting-item">
        <label for="difficulty-select" style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">목표 난이도</label>
        <select id="difficulty-select" bind:value={session.selectedDifficulty} onchange={handleDifficultyChange} disabled={session.isReplaying || session.isSyncingSettings || session.isGeneratingLevel} style="width: 100%;">
          {#each DIFFICULTY_LIST as d}
            <option value={d.key}>{d.labelKo} / {d.labelEn} ({d.rangeDescription})</option>
          {/each}
        </select>
      </div>
      <div style="display: flex; gap: 0.5rem;">
        <div class="setting-item" style="flex: 1;">
          <label for="min-size-select" style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">최소 크기</label>
          <select id="min-size-select" bind:value={session.minSize} disabled={session.isReplaying || session.isSyncingSettings} style="width: 100%;">
            {#each Array(11).keys() as i}
              <option value={i + 5}>{i + 5} x {i + 5}</option>
            {/each}
          </select>
        </div>
        <div class="setting-item" style="flex: 1;">
          <label for="max-size-select" style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.3rem; display: block;">최대 크기</label>
          <select id="max-size-select" bind:value={session.maxSize} disabled={session.isReplaying || session.isSyncingSettings} style="width: 100%;">
            {#each Array(11).keys() as i}
              <option value={i + 5}>{i + 5} x {i + 5}</option>
            {/each}
          </select>
        </div>
      </div>
      <button onclick={() => session.loadNewPuzzleByDifficulty()} class="primary" disabled={session.isReplaying || session.isSyncingSettings || session.isGeneratingLevel} style="margin-top: 0.4rem; padding: 0.7rem;">
        {#if session.isGeneratingLevel}생성 중...{:else}새 게임 생성{/if}
      </button>
    </div>
  </section>

  <!-- 사용자 플레이 통계 -->
  <section class="card panel">
    <h2 class="panel-title">플레이 통계</h2>
    {#if session.userStats}
      <div class="stats-grid" style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem; text-align: left; margin-bottom: 0.5rem;">
        <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
          <div style="font-size: 0.75rem; color: var(--text-muted);">총 해결 수</div>
          <div style="font-size: 1.1rem; font-weight: bold; color: var(--success);">{session.userStats.clearedCount}</div>
        </div>
        <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05);">
          <div style="font-size: 0.75rem; color: var(--text-muted);">총 미해결 수</div>
          <div style="font-size: 1.1rem; font-weight: bold; color: var(--danger);">{session.userStats.unsolvedCount}</div>
        </div>
        <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05); grid-column: span 2;">
          <div style="font-size: 0.75rem; color: var(--text-muted);">평균 오버런 (최소 이동 대비)</div>
          <div style="font-size: 1.1rem; font-weight: bold; color: var(--primary);">{session.userStats.avgOverrunPct}%</div>
        </div>
        <div class="stat-mini-box" style="background: rgba(255,255,255,0.02); padding: 0.5rem; border-radius: 6px; border: 1px solid rgba(255,255,255,0.05); grid-column: span 2;">
          <div style="font-size: 0.75rem; color: var(--text-muted);">색상 길이당 풀이시간</div>
          <div style="font-size: 1.1rem; font-weight: bold; color: var(--accent);">{session.userStats.avgSecsPerCell}초/칸</div>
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
      <button class="small" class:active={session.historyFilter === 'all'} onclick={() => session.historyFilter = 'all'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
        전체
      </button>
      <button class="small" class:active={session.historyFilter === 'solved'} onclick={() => session.historyFilter = 'solved'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
        해결
      </button>
      <button class="small" class:active={session.historyFilter === 'unsolved'} onclick={() => session.historyFilter = 'unsolved'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
        미해결
      </button>
      <button class="small" class:active={session.historyFilter === 'perfect'} onclick={() => session.historyFilter = 'perfect'} style="flex: 1; padding: 0.3rem; font-size: 0.75rem;">
        퍼펙트
      </button>
    </div>

    <div style="overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 0.5rem; padding-right: 0.2rem; max-height: 240px;">
      {#if session.filteredHistory.length > 0}
        {#each session.filteredHistory as item}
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
            <button onclick={() => session.loadLevelBySeed(item.seed, item.width, item.height)} class="small secondary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;" disabled={session.isGameCompleted || session.isReplaying}>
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

<style>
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

  .setting-form {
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

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.5rem;
    text-align: left;
    margin-bottom: 0.5rem;
  }

  .stat-mini-box {
    background: rgba(255, 255, 255, 0.02);
    padding: 0.5rem;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.05);
  }

  .filter-buttons {
    display: flex;
    gap: 0.3rem;
    margin-bottom: 0.5rem;
  }

  .history-item {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.06);
    padding: 0.5rem;
    border-radius: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    text-align: left;
  }
</style>
