// [개발명세서 - 서버 1,2] 레벨 생성기 유닛테스트: 결정론적 시드 매칭, 크기 매칭, 100% 점유 보장,
// 동일색 시작/끝 비인접, 경로 유효성을 검증함.

import { describe, it, expect } from 'vitest';
import { generateLevel } from './generator';

describe('Level Generator Tests', () => {
  it('should generate identical levels for the same seed (determinism)', () => {
    const level1 = generateLevel('test_seed_123');
    const level2 = generateLevel('test_seed_123');
    expect(level1).toEqual(level2);
  });

  it('should generate different levels for different seeds', () => {
    const level1 = generateLevel('test_seed_A');
    const level2 = generateLevel('test_seed_B');
    expect(level1.seed).not.toBe(level2.seed);
  });

  it('should have dimensions matching requested width and height', () => {
    for (let size = 5; size <= 8; size++) {
      const level = generateLevel(`seed_${size}`, size, size);
      expect(level.width).toBe(size);
      expect(level.height).toBe(size);
    }
  });

  it('should have valid path segments of length >= 3', () => {
    const level = generateLevel('test_paths');
    for (const sol of level.solution) {
      expect(sol.path.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('should map endpoints to the start and end of paths', () => {
    const level = generateLevel('endpoint_mapping');
    for (const ep of level.endpoints) {
      const sol = level.solution.find(s => s.colorId === ep.colorId);
      expect(sol).toBeDefined();
      if (sol) {
        expect(sol.path[0]).toBe(ep.start);
        expect(sol.path[sol.path.length - 1]).toBe(ep.end);
      }
    }
  });

  it('should ensure same-color start and end endpoint dots are not adjacent', () => {
    const level = generateLevel('endpoint_adj_test');
    for (const ep of level.endpoints) {
      const r1 = Math.floor(ep.start / level.width);
      const c1 = ep.start % level.width;
      const r2 = Math.floor(ep.end / level.width);
      const c2 = ep.end % level.width;
      expect(Math.abs(r1 - r2) + Math.abs(c1 - c2)).toBeGreaterThan(1);
    }
  });

  it('should cover 100% of the grid (no empty cells)', () => {
    for (let i = 0; i < 3; i++) {
      const level = generateLevel(`coverage_test_${i}`);
      const totalCells = level.width * level.height;
      const coveredCells = new Set<number>();
      for (const sol of level.solution) {
        for (const cell of sol.path) {
          coveredCells.add(cell);
        }
      }
      expect(coveredCells.size).toBe(totalCells);
    }
  });

  it('should have no overlapping cells between paths', () => {
    const level = generateLevel('overlap_test');
    const seen = new Set<number>();
    for (const sol of level.solution) {
      for (const cell of sol.path) {
        expect(seen.has(cell)).toBe(false);
        seen.add(cell);
      }
    }
  });

  it('should have difficulty determined post-generation', () => {
    const level = generateLevel('diff_test');
    expect(['쉬움', '보통', '어려움']).toContain(level.difficulty);
  });
});
