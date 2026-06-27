// [개발명세서 - 완료검증 및 이벤트 유효성 검사 정책] 리플레이 검증 및 로그 저장 API: 서버단 리플레이 시뮬레이션을 거친 뒤 최종 무결성을 검증하고, 유효한 플레이 기록인 경우 DB에 로그를 축적함.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { validateReplay } from '$lib/server/validator';

export const POST: RequestHandler = async ({ request }) => {
  try {
    const { levelId, success, moveCount, timeTaken, packets } = await request.json();

    if (!levelId || moveCount === undefined || timeTaken === undefined || !packets) {
      return json({ error: '필수 데이터가 누락되었습니다.' }, { status: 400 });
    }

    // Fetch level from database
    const levelDb = await prisma.level.findUnique({
      where: { id: Number(levelId) }
    });

    if (!levelDb) {
      return json({ error: '존재하지 않는 레벨 ID입니다.' }, { status: 404 });
    }

    // Verify replay integrity
    const validation = validateReplay(levelDb, JSON.stringify(packets));
    if (!validation.valid) {
      return json({ error: `무결성 검사 실패: ${validation.reason}` }, { status: 400 });
    }

    // Save PlayLog to database
    const playLog = await prisma.playLog.create({
      data: {
        levelId: Number(levelId),
        success: Boolean(success),
        moveCount: Number(moveCount),
        timeTaken: Number(timeTaken),
        packets: JSON.stringify(packets)
      }
    });

    return json({ success: true, logId: playLog.id });
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
