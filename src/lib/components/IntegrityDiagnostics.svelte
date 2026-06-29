<!--
// [이그조틱 아키텍처 - Phase 1: 모듈 추출] 노선 무결성 검증 디버그 뷰어를 IntegrityDiagnostics.svelte 컴포넌트로 독립시켜 복잡한 로깅 및 시뮬레이션 진단 UI를 캡슐화합니다.
-->
<script lang="ts">
  import type { GameSession } from '$lib/state/gameSession.svelte';

  let { session }: { session: GameSession } = $props();
</script>

<section class="card debug-viewer-card">
  <div class="debug-viewer-header">
    <div class="title-area">
      <div class="live-status-dot"></div>
      <h2>노선 무결성 정밀 디버그뷰어 (Integrity Diagnostics)</h2>
    </div>
    <div class="actions-area">
      <label class="overlay-toggle-label">
        <input type="checkbox" bind:checked={session.showServerOverlay} />
        서버 점선 표시 (노랑)
      </label>
      <label class="overlay-toggle-label">
        <input type="checkbox" bind:checked={session.showLocalOverlay} />
        로컬 점선 표시 (초록)
      </label>
      <button onclick={() => session.runLocalSimulation()} class="small primary">
        로컬 엔진 시뮬레이션 실행
      </button>
      <button onclick={() => session.clearDebugViewerStates()} class="small secondary">
        디버그 상태 리셋
      </button>
      <button onclick={() => session.copyDebugState()} class="small secondary">
        JSON 상태 복사
      </button>
    </div>
  </div>

  <div class="debug-viewer-body">
    <!-- 1. 패킷 및 시뮬레이션 요약 메타데이터 -->
    <div class="debug-metadata-grid">
      <div class="metadata-box">
        <span class="lbl">현재 기록된 패킷 수</span>
        <span class="val">{session.packetLog.length}개</span>
      </div>
      <div class="metadata-box">
        <span class="lbl">최근 검증 에러</span>
        <span class="val {session.validationError || session.debugViewerValidationError ? 'error-text' : 'success-text'}">
          {session.validationError || session.debugViewerValidationError || '에러 없음 (CLEAN)'}
        </span>
      </div>
      <div class="metadata-box">
        <span class="lbl">실패 패킷 인덱스</span>
        <span class="val {session.failedPacketIdx !== null ? 'error-text' : ''}">
          {session.failedPacketIdx !== null ? `${session.failedPacketIdx}번째 패킷` : 'N/A'}
        </span>
      </div>
    </div>

    <!-- 2. 상태 비교 매핑 (클라이언트 vs 서버 vs 로컬) -->
    <div class="debug-state-compare">
      <div class="compare-column">
        <h3>클라이언트 현 상태 (committedPaths)</h3>
        <div class="path-state-list">
          {#each session.endpoints as ep}
            {@const path = session.committedPaths[ep.colorId] || []}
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
          {#if session.serverSimulatedPaths}
            {#each session.endpoints as ep}
              {@const path = session.serverSimulatedPaths[ep.colorId] || []}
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
          {#if session.localSimulatedPaths}
            {#each session.endpoints as ep}
              {@const path = session.localSimulatedPaths[ep.colorId] || []}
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
          {#if session.packetLog.length === 0}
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
                {#each session.packetLog as pkt, idx}
                  <tr class:highlight-error={idx === session.failedPacketIdx}>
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
          {#if session.debugLogs.length === 0}
            <div class="log-empty">마우스로 노드를 드래그하여 연결을 시작하십시오.</div>
          {:else}
            {#each session.debugLogs as log}
              <div class="log-line {log.type}">{log.text}</div>
            {/each}
          {/if}
        </div>
      </div>
    </div>
  </div>
</section>

<style>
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

  @media (max-width: 900px) {
    .debug-details-grid {
      grid-template-columns: 1fr !important;
    }
  }
</style>
