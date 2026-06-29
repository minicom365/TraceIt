<!--
[개발명세서 - 프론트 1,2] 글로벌 레이아웃 및 Neon-Dark 테마 적용: Outfit 폰트, radial-gradient 배경, 브라우저 스크롤 억제 및 기본적인 CSS 리셋 레이아웃 설정.
-->
<script lang="ts">
  import favicon from '$lib/assets/favicon.svg';
  let { children } = $props();
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;600;800&display=swap" rel="stylesheet">
</svelte:head>

<div class="app-layout">
  {@render children()}
</div>

<style>
  :global(*) {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    user-select: none;
    -webkit-user-drag: none;
  }

  :global(body) {
    background: radial-gradient(circle at center, #111827 0%, #070a0f 100%);
    color: #f3f4f6;
    font-family: 'Outfit', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    min-height: 100vh;
    overflow-x: hidden;
  }

  .app-layout {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
  }

  /* ── 공통 CSS 변수 ── */
  :global(:root) {
    --primary: #6366f1;
    --primary-glow: rgba(99, 102, 241, 0.4);
    --border: rgba(255, 255, 255, 0.08);
    --bg-card: rgba(17, 24, 39, 0.7);
    --text-muted: #9ca3af;
    --success: #22c55e;
    --danger: #ef4444;
    --accent: #f59e0b;
  }

  /* ── 버튼 공통 스타일 ── */
  :global(button) {
    font-family: 'Outfit', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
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

  :global(button:hover:not(:disabled)) {
    background: rgba(255, 255, 255, 0.08);
    transform: translateY(-2px);
  }

  :global(button:disabled) {
    opacity: 0.4;
    cursor: not-allowed;
  }

  :global(button.primary) {
    background: var(--primary);
    border-color: transparent;
    box-shadow: 0 0 15px var(--primary-glow);
    color: #ffffff;
  }

  :global(button.primary:hover:not(:disabled)) {
    background: #4f46e5;
    box-shadow: 0 0 20px rgba(99, 102, 241, 0.6);
  }

  :global(button.secondary) {
    background: transparent;
    border-color: rgba(255, 255, 255, 0.15);
  }

  :global(button.secondary:hover:not(:disabled)) {
    background: rgba(255, 255, 255, 0.05);
  }

  :global(button.small) {
    padding: 0.35rem 0.8rem;
    font-size: 0.75rem;
    border-radius: 8px;
  }

  :global(button.small.active) {
    background: var(--primary) !important;
    color: white !important;
    border-color: var(--primary) !important;
    box-shadow: 0 0 10px rgba(99, 102, 241, 0.4);
  }

  /* ── 카드 ── */
  :global(.card) {
    background: var(--bg-card);
    backdrop-filter: blur(16px);
    border: 1px solid var(--border);
    border-radius: 24px;
    padding: 1.5rem;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
  }

  /* ── select / input ── */
  :global(select) {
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

  :global(select:focus) {
    border-color: var(--primary);
  }

  :global(input[type="range"]) {
    accent-color: var(--primary);
    cursor: pointer;
    width: 100%;
  }

  :global(input[type="text"], input[type="number"]) {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 0.6rem 0.8rem;
    color: #f3f4f6;
    font-family: inherit;
    font-size: 0.85rem;
    outline: none;
  }

  :global(input[type="text"]:focus, input[type="number"]:focus) {
    border-color: var(--primary);
  }
</style>
