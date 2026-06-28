// [개발명세서 - 완료검증] 서버사이드 완료검증기 유닛테스트: 올바른 경로 성공 판정, 겹침 침범 검출, 장애물 충돌 검출 등의 유효성 검사를 진행함.
// DB 컬럼의 바이너리화(Bytes) 대응을 위해 코덱 유틸리티(encode)로 모크 레벨을 생성하여 테스트합니다.

import { describe, it, expect } from 'vitest';
import { validateReplay } from './validator';
import type { Level } from '@prisma/client';
import { encode2DPoints, encodeEndpoints, encodeWarps } from '../shared/codec';

describe('Validator Tests', () => {
  const mockLevel: Level = {
    id: 1,
    seed: 'test_val',
    width: 3,
    height: 3,
    obstacles: encode2DPoints([], 3, 3) as any,
    bridges: encode2DPoints([], 3, 3) as any,
    warps: encodeWarps([], 3, 3) as any,
    endpoints: encodeEndpoints([
      { start: [0, 0], end: [0, 2] },
      { start: [2, 0], end: [2, 2] }
    ], 3, 3) as any,
    minMoves: 2,
    minK: 0,
    maxK: 0,
    ncdi: 0,
    createdAt: new Date()
  };

  it('should pass validation for a perfectly correct and complete set of paths', () => {
    const levelWithObstacles = {
      ...mockLevel,
      obstacles: encode2DPoints([[1, 0], [1, 1], [1, 2]], 3, 3) as any
    };

    const packets = [
      {
        quotient: 10,
        startCell: 0,
        colorId: 1,
        dragSessionId: 1,
        moves: [
          { delta: 20, direction: 3 }, // Right to 1
          { delta: 30, direction: 3 }  // Right to 2
        ]
      },
      {
        quotient: 15,
        startCell: 6,
        colorId: 2,
        dragSessionId: 2,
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
        colorId: 1,
        dragSessionId: 1,
        moves: [
          { delta: 20, direction: 3 }, // Right to 1
          { delta: 30, direction: 3 }  // Right to 2
        ]
      },
      {
        quotient: 15,
        startCell: 6,
        colorId: 2,
        dragSessionId: 2,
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
    const levelWithObstacles = {
      ...mockLevel,
      obstacles: encode2DPoints([[1, 0]], 3, 3) as any
    };

    const packets = [
      {
        quotient: 10,
        startCell: 0,
        colorId: 1,
        dragSessionId: 1,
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
        colorId: 2,
        dragSessionId: 2,
        moves: [
          { delta: 15, direction: 3 }, // Right to 7
          { delta: 25, direction: 3 }  // Right to 8
        ]
      }
    ];

    const result = validateReplay(levelWithObstacles, JSON.stringify(packets));
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/셀 겹침 검출|엔드포인트 연결 무결성 실패/);
  });
});
