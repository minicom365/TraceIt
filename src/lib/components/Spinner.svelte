<!--
[개발명세서 - 프론트 4] 5x5 퍼즐이 자동 완성되는 형태의 로딩 스피너 컴포넌트.
CSS 변수를 활용하여 자바스크립트 타이머 연산 없이 CPU 사용량을 0%에 가깝게 유지합니다.
-->
<script lang="ts">
  interface Props {
    size?: number;       // 스피너의 가로/세로 픽셀 크기
    showGrid?: boolean;  // 배경 5x5 그리드 노출 여부
    color?: string;      // 선 및 점의 기본 색상 (미지정 시 기본 3가지 무채색 분배)
  }

  let { size = 100, showGrid = true, color }: Props = $props();

  const CELL = 20;
  const HALF = 10;

  // 5x5 해결 궤적 맵 데이터 (완벽 밀착 해 구조)
  const paths = [
    {
      id: 1,
      color: '#FFFFFF',
      cells: [[0,0], [0,1], [0,2], [1,2], [1,1], [1,0], [2,0], [3,0], [4,0]],
      length: 160 // 8 steps * 20px
    },
    {
      id: 2,
      color: '#E2E8F0',
      cells: [[0,3], [1,3], [2,3], [2,2], [2,1], [3,1], [4,1], [4,2], [3,2]],
      length: 160 // 8 steps * 20px
    },
    {
      id: 3,
      color: '#CBD5E1',
      cells: [[0,4], [1,4], [2,4], [3,4], [4,4], [4,3], [3,3]],
      length: 120 // 6 steps * 20px
    }
  ];

  function getCoords(col: number, row: number) {
    return {
      x: col * CELL + HALF,
      y: row * CELL + HALF
    };
  }

  function makePathD(cells: number[][]) {
    let d = '';
    cells.forEach((cell, idx) => {
      const coords = getCoords(cell[0], cell[1]);
      if (idx === 0) d += `M ${coords.x} ${coords.y}`;
      else d += ` L ${coords.x} ${coords.y}`;
    });
    return d;
  }
</script>

<div class="traceit-spinner" style="width: {size}px; height: {size}px;">
  {#if showGrid}
    <div class="grid-bg">
      {#each Array(25) as _}
        <div class="grid-cell"></div>
      {/each}
    </div>
  {/if}
  <svg class="spinner-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
    {#each paths as p}
      {@const start = getCoords(p.cells[0][0], p.cells[0][1])}
      {@const end = getCoords(p.cells[p.cells.length-1][0], p.cells[p.cells.length-1][1])}
      
      <path 
        d={makePathD(p.cells)} 
        class="puzzle-path path-{p.id}" 
        stroke={color || p.color}
        stroke-width="4"
        style="--path-len: {p.length};"
      />
      <circle 
        cx={start.x} 
        cy={start.y} 
        r="4" 
        class="puzzle-dot dot-s-{p.id}" 
        fill={color || p.color}
        style="transform-origin: {start.x}px {start.y}px;"
      />
      <circle 
        cx={end.x} 
        cy={end.y} 
        r="4" 
        class="puzzle-dot dot-e-{p.id}" 
        fill={color || p.color}
        style="transform-origin: {end.x}px {end.y}px;"
      />
    {/each}
  </svg>
</div>

<style>
  .traceit-spinner {
    position: relative;
    overflow: hidden;
    display: inline-block;
    background: transparent;
  }

  .grid-bg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    grid-template-rows: repeat(5, 1fr);
    pointer-events: none;
  }

  .grid-cell {
    border-right: 1px solid rgba(255, 255, 255, 0.02);
    border-bottom: 1px solid rgba(255, 255, 255, 0.02);
  }

  .grid-bg .grid-cell:nth-child(5n) {
    border-right: none;
  }
  .grid-bg .grid-cell:nth-child(n+21) {
    border-bottom: none;
  }

  .spinner-svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
  }

  .puzzle-path {
    stroke-linecap: round;
    stroke-linejoin: round;
    fill: none;
    filter: drop-shadow(0px 0px 2px rgba(255, 255, 255, 0.3));
    stroke-dasharray: var(--path-len);
    stroke-dashoffset: var(--path-len);
    animation: drawPath 1.3s cubic-bezier(0.25, 1, 0.5, 1) infinite;
  }

  .puzzle-dot {
    animation: pulseDot 1.3s ease infinite;
  }

  @keyframes drawPath {
    0% { stroke-dashoffset: var(--path-len); opacity: 0; }
    10% { opacity: 1; }
    45% { stroke-dashoffset: 0; opacity: 1; }
    75% { stroke-dashoffset: 0; opacity: 1; }
    90% { stroke-dashoffset: 0; opacity: 0; }
    100% { stroke-dashoffset: var(--path-len); opacity: 0; }
  }

  @keyframes pulseDot {
    0% { transform: scale(0); opacity: 0; }
    10% { transform: scale(1.1); opacity: 1; }
    45% { transform: scale(1); opacity: 1; }
    75% { transform: scale(1); opacity: 1; }
    90% { transform: scale(0.9); opacity: 0; }
    100% { transform: scale(0); opacity: 0; }
  }
</style>
