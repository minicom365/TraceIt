// [개발명세서 - 서버 4] 사용자 통계 및 플레이 이력 관리 API: 사용자의 플레이 이력 로그를 조회하여 총 성공, 실패(미해결), 오버런 비율, 평균 세포단위 풀이 속도를 연산하고 이전 기록을 반환함.
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { calculateDifficultyFromNcdi } from '$lib/server/adapter';

export const GET: RequestHandler = async ({ url }) => {
  try {
    const userId = url.searchParams.get('userId') || 'anonymous';

    // Fetch all play logs for this user, including their level information
    const logs = await prisma.playLog.findMany({
      where: { userId },
      include: { level: true },
      orderBy: { createdAt: 'desc' }
    });

    // 1. 총 해결 수 (Total Cleared) - 서로 다른 퍼즐의 수
    const clearedLogs = logs.filter(l => l.success);
    const uniqueClearedLevelIds = new Set(clearedLogs.map(l => l.levelId));
    const clearedCount = uniqueClearedLevelIds.size;

    // 서로 같은 진짜 총 해결수는 예약용으로 남겨둠
    const realTotalClearedCount = clearedLogs.length;

    // 2. 총 미해결 수 (Total Unsolved)
    // - Unique level IDs played:
    const attemptedLevelIds = new Set(logs.map(l => l.levelId));
    // - Unique level IDs cleared:
    const clearedLevelIds = new Set(clearedLogs.map(l => l.levelId));
    // - Unsolved count is unique levels played but never cleared
    const unsolvedCount = Math.max(0, attemptedLevelIds.size - clearedLevelIds.size);

    // 3. 평균 최소이동 오버 퍼센티지 (Average Minimum Move Overrun Percentage)
    // - Formula: ((moveCount - minMoves) / minMoves) * 100
    let totalOverrunPct = 0;
    let validOverrunCount = 0;
    clearedLogs.forEach(l => {
      if (l.level.minMoves > 0) {
        const overrun = ((l.moveCount - l.level.minMoves) / l.level.minMoves) * 100;
        totalOverrunPct += overrun;
        validOverrunCount++;
      }
    });
    const avgOverrunPct = validOverrunCount > 0 ? (totalOverrunPct / validOverrunCount) : 0;

    // 4. 색상 길이 대비 평균 풀이시간 (Average Solve Time Relative to Path Length)
    // - Formula: timeTaken / pathLength
    let totalSecsPerCell = 0;
    let validSecsPerCellCount = 0;
    clearedLogs.forEach(l => {
      if (l.pathLength > 0) {
        totalSecsPerCell += (l.timeTaken / l.pathLength);
        validSecsPerCellCount++;
      }
    });
    const avgSecsPerCell = validSecsPerCellCount > 0 ? (totalSecsPerCell / validSecsPerCellCount) : 0;

    // Group history list by level to return aggregated status per level
    const levelStatsMap = new Map<number, {
      levelId: number;
      seed: string;
      width: number;
      height: number;
      difficulty: string;
      success: boolean;
      bestTime: number;
      bestMoves: number;
      minMoves: number;
      playedAt: Date;
    }>();

    // Process from oldest to newest to ensure latest statuses override
    [...logs].reverse().forEach(l => {
      const existing = levelStatsMap.get(l.levelId);
      // Clean up the seed name display
      const displaySeed = l.level.seed;
      const difficulty = calculateDifficultyFromNcdi(l.level.ncdi);

      if (!existing) {
        levelStatsMap.set(l.levelId, {
          levelId: l.levelId,
          seed: displaySeed,
          width: l.level.width,
          height: l.level.height,
          difficulty,
          success: l.success,
          bestTime: l.success ? l.timeTaken : 0,
          bestMoves: l.success ? l.moveCount : 0,
          minMoves: l.level.minMoves,
          playedAt: l.createdAt
        });
      } else {
        if (l.success) {
          existing.success = true;
          existing.bestTime = existing.bestTime === 0 ? l.timeTaken : Math.min(existing.bestTime, l.timeTaken);
          existing.bestMoves = existing.bestMoves === 0 ? l.moveCount : Math.min(existing.bestMoves, l.moveCount);
        }
        existing.playedAt = l.createdAt;
      }
    });

    const history = Array.from(levelStatsMap.values()).sort((a, b) => b.playedAt.getTime() - a.playedAt.getTime());

    return json({
      stats: {
        clearedCount,
        realTotalClearedCount,
        unsolvedCount,
        avgOverrunPct: Number(avgOverrunPct.toFixed(1)),
        avgSecsPerCell: Number(avgSecsPerCell.toFixed(2))
      },
      history
    });
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
