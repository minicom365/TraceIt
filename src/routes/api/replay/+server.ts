// [개발명세서 - 완료검증 및 이벤트 유효성 검사 정책] 리플레이 검증 및 로그 저장 API: 서버단 리플레이 시뮬레이션을 거친 뒤 최종 무결성을 검증하고, 유효한 플레이 기록인 경우 DB에 로그를 축적함.
// 이원화 압축 정책에 의거하여 PlayLog.packets는 JSON 문자열을 Gzip으로 압축하여 SQLite Bytes 속성에 저장합니다.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { validateReplay } from '$lib/server/validator';
import zlib from 'zlib';

export const POST: RequestHandler = async ({ request }) => {
  try {
    const { levelId, success, moveCount, timeTaken, packets, userId } = await request.json();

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

    // Load synchronized path cut rule
    const settingsDb = await prisma.userSettings.findUnique({
      where: { id: 1 }
    });
    const pathCutRule = settingsDb?.pathCutRule || 'touch';

    // Verify replay integrity (de-serialization happens inside using our codec decoders) if successful
    let validation: any = { valid: true, serverSimulatedPaths: {} };
    let pathLength = 0;

    if (success) {
      validation = validateReplay(levelDb, JSON.stringify(packets), pathCutRule);
      if (!validation.valid) {
        return json({ 
          error: `무결성 검사 실패: ${validation.reason}`,
          failedPacketIndex: validation.failedPacketIndex,
          serverSimulatedPaths: validation.serverSimulatedPaths
        }, { status: 400 });
      }
      pathLength = Object.values(validation.serverSimulatedPaths || {}).reduce((sum: number, p: any) => sum + p.length, 0);
    }

    // Gzip compress the packets JSON to save database space (data swelling prevention)
    const compressedPackets = zlib.gzipSync(Buffer.from(JSON.stringify(packets)));

    // Save PlayLog to database
    const playLog = await prisma.playLog.create({
      data: {
        userId: userId !== undefined ? String(userId) : 'anonymous',
        levelId: Number(levelId),
        success: Boolean(success),
        moveCount: Number(moveCount),
        timeTaken: Number(timeTaken),
        pathLength: Number(pathLength),
        packets: Buffer.from(compressedPackets)
      }
    });

    return json({ success: true, logId: playLog.id, serverSimulatedPaths: validation.serverSimulatedPaths });
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
