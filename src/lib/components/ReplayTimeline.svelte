<!--
// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 리플레이 탐색 및 타임라인 슬라이더 제어 기능을 ReplayTimeline.svelte로 독립시킵니다.
-->
<script lang="ts">
  import type { GameSession } from '$lib/state/gameSession.svelte';

  let { session }: { session: GameSession } = $props();
</script>

{#if session.isReplaying}
  <div class="replay-panel card">
    <div class="replay-controls-row">
      <button onclick={() => session.toggleReplayPause()} class="secondary" title={session.isReplayPaused ? '재생' : '일시정지'}>
        {#if session.isReplayPaused}
          <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
            <path d="M8 5v14l11-7z" />
          </svg>
        {:else}
          <svg width="16" height="16" fill="currentColor" viewBox="0 0 24 24">
            <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
          </svg>
        {/if}
        <br />
        {session.isReplayPaused ? '재생' : '일시정지'}
      </button>
      <button onclick={() => session.toggleReplaySpeedMode()} class="secondary" class:speed-active={session.replaySpeedMode === 'fast'} title="속도 모드 토글">
        {#if session.replaySpeedMode === 'fast'}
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
        {session.replaySpeedMode === 'fast' ? '가속' : '리얼타임'}
      </button>
      <button onclick={() => session.stopReplay(true)} class="secondary" title="리플레이 종료">
        <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
        <br />
        종료
      </button>
    </div>
    
    <div class="timeline-container">
      <div class="timeline-info">
        <span class="timeline-mode-badge">{session.replaySpeedMode === 'fast' ? '가속 모드 (30ms)' : '실시간 모드'}</span>
        {#if session.replaySpeedMode === 'realtime'}
          <span class="timeline-progress">{(session.currentReplayTimeMs / 1000).toFixed(1)}초 / {(session.totalDuration / 1000).toFixed(1)}초</span>
        {:else}
          <span class="timeline-progress">{session.currentFrameIdx + 1} / {session.replayFrames.length} 프레임</span>
        {/if}
      </div>
      <div class="timeline-slider-wrapper">
        {#if session.replaySpeedMode === 'realtime'}
          <!-- Real-time chronological timeline -->
          {#each session.completionMarks as mark}
            <div 
              class="completion-mark-indicator" 
              style="left: {mark.timePercent}%; background-color: {mark.color};"
              title="{mark.colorName} 연결 완료 시점 ({ (mark.timestamp / 1000).toFixed(1) }초)"
            ></div>
          {/each}
          <input 
            type="range" 
            min="0" 
            max={session.totalDuration} 
            value={session.currentReplayTimeMs} 
            oninput={(e) => session.seekReplayTime(parseInt(e.currentTarget.value))}
            class="timeline-slider"
            disabled={session.totalDuration <= 0}
          />
        {:else}
          <!-- Fast frame-based timeline -->
          {#each session.completionMarks as mark}
            <div 
              class="completion-mark-indicator" 
              style="left: {mark.framePercent}%; background-color: {mark.color};"
              title="{mark.colorName} 연결 완료 시점 ({mark.frameIdx + 1}프레임)"
            ></div>
          {/each}
          <input 
            type="range" 
            min="0" 
            max={session.replayFrames.length - 1} 
            value={session.currentFrameIdx} 
            oninput={(e) => session.seekReplayFrame(parseInt(e.currentTarget.value))}
            class="timeline-slider"
            disabled={session.replayFrames.length <= 1}
          />
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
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
</style>
