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
    touch-action: none; /* Prevents double-tap zoom and scrolling gestures */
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
</style>
