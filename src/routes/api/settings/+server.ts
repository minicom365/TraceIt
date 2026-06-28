// [개발명세서 - 서버 3] 사용자 설정 및 관리자 테이블 연동 API
// 전략: 단일 Row(ID=1)을 활용하여 전역 선 두께, 색상 테마, 드래그 차단(cut) 규칙, 마지막 플레이 격자 크기를 관리하고 패치합니다.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';

// 기본 설정값 반환 및 자동 초기화
export const GET: RequestHandler = async () => {
  try {
    const settings = await prisma.userSettings.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        lineWidth: 0.3,
        colorTheme: 'vivid',
        pathCutRule: 'touch',
        lastPlaySizeWidth: 5,
        lastPlaySizeHeight: 5,
      },
    });
    return json(settings);
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};

// 설정 값 업데이트
export const POST: RequestHandler = async ({ request }) => {
  try {
    const data = await request.json();
    
    const updated = await prisma.userSettings.update({
      where: { id: 1 },
      data: {
        lineWidth: data.lineWidth !== undefined ? Number(data.lineWidth) : undefined,
        colorTheme: data.colorTheme !== undefined ? String(data.colorTheme) : undefined,
        pathCutRule: data.pathCutRule !== undefined ? String(data.pathCutRule) : undefined,
        lastPlaySizeWidth: data.lastPlaySizeWidth !== undefined ? Number(data.lastPlaySizeWidth) : undefined,
        lastPlaySizeHeight: data.lastPlaySizeHeight !== undefined ? Number(data.lastPlaySizeHeight) : undefined,
      },
    });

    return json(updated);
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
