import { describe, it, expect } from 'vitest';
import { generateLevel } from './generator';

describe('Level Generator Tests', () => {
  // 비동기 프로세스 병렬 경합을 방지하고 순차 안정성을 확립하기 위해 
  // 모든 테스트 검증을 단일 비동기 흐름 내에서 완벽한 await 직렬 방식으로 실행합니다.
  it('should pass all level generator assertions sequentially', async () => {
    // 1. 일관성 검증 (동일 시드로 호출 시 동일한 메타데이터 규격을 준수하는 퍼즐 반환)
    const level1 = await generateLevel('test_seed_123');
    const level2 = await generateLevel('test_seed_123');
    expect(level1.width).toBe(level2.width);
    expect(level1.height).toBe(level2.height);
    expect(level1.min_k).toBe(level2.min_k);
    expect(level1.max_k).toBe(level2.max_k);

    // 2. 다양성 검증 (다른 시드 = 다른 격자 레이아웃 반환 확인)
    const levelA = await generateLevel('test_seed_A');
    const levelB = await generateLevel('test_seed_B');
    expect(levelA.grid).not.toEqual(levelB.grid);

    // 3. 규격 정밀도 검증 (요청 사이즈에 맞는 정방 격자 반환 보장)
    for (let size = 5; size <= 7; size++) {
      const level = await generateLevel(`seed_${size}`, size, size);
      expect(level.width).toBe(size);
      expect(level.height).toBe(size);
      expect(level.grid.length).toBe(size);
      expect(level.grid[0].length).toBe(size);
    }

    // 4. 끝점 매핑 좌표 범위 검증 (2D 좌표 [y, x] 가 정방 격자 내에 속하는지 검증)
    const epLevel = await generateLevel('endpoint_mapping');
    expect(epLevel.endpoints.length).toBeGreaterThan(0);
    for (const ep of epLevel.endpoints) {
      expect(Array.isArray(ep.start)).toBe(true);
      expect(ep.start[0]).toBeGreaterThanOrEqual(0);
      expect(ep.start[0]).toBeLessThan(epLevel.height);
      expect(ep.start[1]).toBeGreaterThanOrEqual(0);
      expect(ep.start[1]).toBeLessThan(epLevel.width);

      expect(Array.isArray(ep.end)).toBe(true);
      expect(ep.end[0]).toBeGreaterThanOrEqual(0);
      expect(ep.end[0]).toBeLessThan(epLevel.height);
      expect(ep.end[1]).toBeGreaterThanOrEqual(0);
      expect(ep.end[1]).toBeLessThan(epLevel.width);
    }

    // 5. 인접 차단 규칙 검증 (동일 색상 시작/끝 닷이 가로세로로 바로 이웃할 수 없음)
    const adjLevel = await generateLevel('endpoint_adj_test');
    for (const ep of adjLevel.endpoints) {
      const r1 = ep.start[0];
      const c1 = ep.start[1];
      const r2 = ep.end[0];
      const c2 = ep.end[1];
      expect(Math.abs(r1 - r2) + Math.abs(c1 - c2)).toBeGreaterThan(1);
    }

    // 6. 100% 점유율 커버리지 검증 (빈 칸 '.' 없이 채워짐 보장)
    const covLevel = await generateLevel('coverage_test');
    for (let r = 0; r < covLevel.height; r++) {
      for (let c = 0; c < covLevel.width; c++) {
        expect(covLevel.grid[r][c]).not.toBe('.');
      }
    }

    // 7. 사후 난이도 산출 검증
    const diffLevel = await generateLevel('diff_test');
    expect(['Very Easy', 'Easy', 'Medium', 'Hard', 'Very Hard']).toContain(diffLevel.difficulty);
  });
});
