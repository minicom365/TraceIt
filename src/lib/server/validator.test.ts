// [개발명세서 - 완료검증] 서버사이드 완료검증기 유닛테스트: 올바른 경로 성공 판정, 겹침 침범 검출, 장애물 충돌 검출 등의 유효성 검사를 진행함.

import { describe, it, expect } from 'vitest';
import { validateReplay } from './validator';
import type { Level } from '@prisma/client';

describe('Validator Tests', () => {
  const mockLevel: Level = {
    id: 1,
    seed: 'test_val',
    width: 3,
    height: 3,
    obstacles: JSON.stringify([]),
    bridges: JSON.stringify([]),
    warps: JSON.stringify([]),
    endpoints: JSON.stringify([
      { colorId: 1, color: '#ff3366', start: 0, end: 2 },
      { colorId: 2, color: '#33ccff', start: 6, end: 8 }
    ]),
    difficulty: '쉬움',
    minMoves: 2,
    createdAt: new Date()
  };

  it('should pass validation for a perfectly correct and complete set of paths', () => {
    const levelWithObstacles = {
      ...mockLevel,
      obstacles: JSON.stringify([3, 4, 5])
    };

    const packets = [
      {
        quotient: 10,
        startCell: 0,
        moves: [
          { delta: 20, direction: 3 }, // Right to 1
          { delta: 30, direction: 3 }  // Right to 2
        ]
      },
      {
        quotient: 15,
        startCell: 6,
        moves: [
          { delta: 15, direction: 3 }, // Right to 7
          { delta: 25, direction: 3 }  // Right to 8
        ]
      }
    ];

    const result = validateReplay(levelWithObstacles, JSON.stringify(packets));
    expect(result.valid).toBe(true);
  });

  it('should fail validation when there are empty cells left', () => {
    const packets = [
      {
        quotient: 10,
        startCell: 0,
        moves: [
          { delta: 20, direction: 3 }, // Right to 1
          { delta: 30, direction: 3 }  // Right to 2
        ]
      },
      {
        quotient: 15,
        startCell: 6,
        moves: [
          { delta: 15, direction: 3 }, // Right to 7
          { delta: 25, direction: 3 }  // Right to 8
        ]
      }
    ];

    const result = validateReplay(mockLevel, JSON.stringify(packets));
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('미점유 빈칸 발생');
  });

  it('should fail validation when paths overlap', () => {
    // Path 1 (0 to 2): 0 -> 1 -> 4 -> 7 -> 8 -> 5 -> 2 (all adjacent, no self-intersection)
    // Path 2 (6 to 8): 6 -> 7 -> 8
    // Overlapping cells: 7 and 8
    // Cell 3 is empty, so we mark it as an obstacle to avoid triggering the empty cell check first.
    const levelWithObstacles = {
      ...mockLevel,
      obstacles: JSON.stringify([3])
    };

    const packets = [
      {
        quotient: 10,
        startCell: 0,
        moves: [
          { delta: 20, direction: 3 }, // Right to 1
          { delta: 25, direction: 1 }, // Down to 4
          { delta: 30, direction: 1 }, // Down to 7
          { delta: 35, direction: 3 }, // Right to 8
          { delta: 40, direction: 0 }, // Up to 5
          { delta: 45, direction: 0 }  // Up to 2
        ]
      },
      {
        quotient: 15,
        startCell: 6,
        moves: [
          { delta: 15, direction: 3 }, // Right to 7
          { delta: 25, direction: 3 }  // Right to 8
        ]
      }
    ];

    const result = validateReplay(levelWithObstacles, JSON.stringify(packets));
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('셀 겹침 검출');
  });
});
