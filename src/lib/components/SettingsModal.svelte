<!--
// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 설정 모달 오버레이를 SettingsModal.svelte 컴포넌트로 독립시켜 렌더링 라이프사이클을 개선합니다.
-->
<script lang="ts">
  import type { GameSession } from '$lib/state/gameSession.svelte';

  let { session }: { session: GameSession } = $props();
</script>

{#if session.showSettingsModal}
  <div class="modal-overlay" onclick={() => session.showSettingsModal = false} role="none">
    <div class="modal-content settings-modal-content" onclick={e => e.stopPropagation()} role="none">
      <h2 class="modal-title" style="color: var(--primary); text-shadow: 0 0 15px rgba(99, 102, 241, 0.4);">사용자 설정</h2>
      <div class="settings-form">
        <div class="setting-item" style="text-align: left;">
          <label for="setting-theme" style="margin-bottom: 0.3rem; display: block;">색상 테마</label>
          <select id="setting-theme" bind:value={session.colorTheme} onchange={() => session.updateSettings()} disabled={session.isReplaying || session.isSyncingSettings} style="width: 100%;">
            <option value="vivid">비비드 (Vivid)</option>
            <option value="neon">네온 (Neon)</option>
            <option value="pastel">파스텔 (Pastel)</option>
          </select>
        </div>
        <div class="setting-item" style="text-align: left; margin-top: 0.8rem;">
          <label for="setting-line-width" style="margin-bottom: 0.3rem; display: block;">선 두께 비율: {session.lineWidth}</label>
          <input 
            id="setting-line-width" 
            type="range" 
            min="0.1" 
            max="0.9" 
            step="0.05" 
            bind:value={session.lineWidth} 
            onchange={() => session.updateSettings()} 
            disabled={session.isReplaying || session.isSyncingSettings}
            style="width: 100%; cursor: pointer;"
          />
        </div>
        <div class="setting-item" style="text-align: left; margin-top: 0.8rem;">
          <label for="setting-cut-rule" style="margin-bottom: 0.3rem; display: block;">경로 자르기 규칙</label>
          <select id="setting-cut-rule" bind:value={session.pathCutRule} onchange={() => session.updateSettings()} disabled={session.isReplaying || session.isSyncingSettings} style="width: 100%;">
            <option value="touch">터치 즉시 잘라내기 (Touch)</option>
            <option value="none">잘라내지 않음 (None)</option>
          </select>
        </div>
      </div>
      <div class="modal-buttons" style="margin-top: 2rem;">
        <button class="primary" onclick={() => session.showSettingsModal = false} disabled={session.isSyncingSettings} style="width: 100%;">닫기</button>
      </div>
    </div>
  </div>
{/if}

<style>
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
