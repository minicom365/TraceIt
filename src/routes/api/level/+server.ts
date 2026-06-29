// [개발명세서 - 서버 3] 맵 등록 및 온디맨드 생성 API: DB 조회 후 존재하지 않는 시드는 즉석에서 맵 생성기(generateLevel)를 호출하여 DB에 영구 적재 후 반환함.
// 클라이언트 대신 서버 측에서 난이도 매칭을 위한 시드/크기 반복 생성(최대 30회)을 수행하여 네트워크 왕복을 최소화합니다.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { generateLevel } from '$lib/server/generator';
import { parseDbLevel, serializeBoardForDb } from '$lib/server/adapter';
import { DIFFICULTY_RANGES, type DifficultyLevel, getDifficultyFromLevelNumber } from '$lib/shared/difficulty';

async function getOrGenerateLevel(dbSeed: string, width: number, height: number, minK = 0, maxK = 0) {
  let level = await prisma.level.findUnique({
    where: { seed: dbSeed }
  });

  if (!level) {
    const generated = await generateLevel(dbSeed, width, height, minK, maxK);
    const serialized = serializeBoardForDb(generated);

    try {
      level = await prisma.level.create({
        data: {
          seed: serialized.seed,
          width: serialized.width,
          height: serialized.height,
          obstacles: new Uint8Array(serialized.obstacles),
          bridges: new Uint8Array(serialized.bridges),
          warps: new Uint8Array(serialized.warps),
          endpoints: new Uint8Array(serialized.endpoints),
          minMoves: serialized.minMoves,
          minK: serialized.minK,
          maxK: serialized.maxK,
          ncdi: serialized.ncdi,
        }
      });
    } catch (dbErr: any) {
      if (dbErr.code === 'P2002') {
        const fallbackLevel = await prisma.level.findUnique({
          where: { seed: dbSeed }
        });
        if (fallbackLevel) {
          level = fallbackLevel;
        } else {
          throw dbErr;
        }
      } else {
        throw dbErr;
      }
    }
  }

  // adapter를 사용해 바이너리 맵 디코딩 및 동적 색상 매핑 복원
  const userSettings = await prisma.userSettings.findUnique({ where: { id: 1 } });
  const theme = userSettings?.colorTheme || 'vivid';
  const parsedBoard = parseDbLevel(level, theme);

  // Strip size and k-bounds prefix when returning to keep UI clean
  const displaySeed = parsedBoard.seed.replace(/^\d+x\d+_\d+_\d+_\s*/, '');
  const to1D = (pos: [number, number]): number => pos[0] * parsedBoard.width + pos[1];

  const mappedObstacles = parsedBoard.obstacles.map(to1D);
  const mappedBridges = parsedBoard.bridges.map(to1D);
  const mappedWarps = parsedBoard.warps.map(w => ({
    cellA: to1D(w.cell_a),
    cellB: to1D(w.cell_b),
  }));
  const mappedEndpoints = parsedBoard.endpoints.map(ep => ({
    start: to1D(ep.start),
    end: to1D(ep.end),
    colorId: ep.color_id,
    color: ep.color
  }));

  const elements: any[] = [];
  if (mappedObstacles.length > 0) {
    elements.push({ type: 'obstacle', cells: mappedObstacles });
  }
  if (mappedBridges.length > 0) {
    elements.push({ type: 'bridge', cells: mappedBridges });
  }
  for (const w of mappedWarps) {
    elements.push({ type: 'warp', cells: [w.cellA, w.cellB] });
  }
  for (const ep of mappedEndpoints) {
    elements.push({ type: 'endpoint', cells: [ep.start, ep.end] });
  }

  return {
    id: level.id,
    seed: displaySeed,
    width: parsedBoard.width,
    height: parsedBoard.height,
    elements,
    difficulty: parsedBoard.difficulty,
    minMoves: parsedBoard.min_moves,
    minK: parsedBoard.min_k,
    maxK: parsedBoard.max_k,
    ncdi: parsedBoard.ncdi,
  };
}

export const GET: RequestHandler = async ({ url }) => {
  const seed = url.searchParams.get('seed');
  const difficultyParamRaw = url.searchParams.get('difficulty');
  let difficultyParam: DifficultyLevel | null = null;
  if (difficultyParamRaw) {
    const parsed = parseInt(difficultyParamRaw);
    if (!isNaN(parsed)) {
      difficultyParam = getDifficultyFromLevelNumber(parsed);
    } else {
      difficultyParam = difficultyParamRaw as DifficultyLevel;
    }
  }

  try {
    if (difficultyParam && DIFFICULTY_RANGES[difficultyParam]) {
      // 서버 사이드 온디맨드 난이도 필터 생성 및 루프 수행
      const minSize = parseInt(url.searchParams.get('minSize') || '5');
      const maxSize = parseInt(url.searchParams.get('maxSize') || '15');
      const range = DIFFICULTY_RANGES[difficultyParam];

      let attempts = 0;
      const maxAttempts = 30;
      let bestLevel: any = null;
      let bestDiffError = Infinity;

      while (attempts < maxAttempts) {
        attempts++;
        const size = Math.floor(Math.random() * (maxSize - minSize + 1)) + minSize;
        const randSeed = Math.random().toString(36).substring(2, 10);
        const dbSeed = `${size}x${size}_0_0_${randSeed}`;

        try {
          const data = await getOrGenerateLevel(dbSeed, size, size);
          const ncdi = data.ncdi;

          if (ncdi >= range.minNcdi && ncdi <= range.maxNcdi) {
            return json(data);
          }

          let error = 0;
          if (ncdi < range.minNcdi) error = range.minNcdi - ncdi;
          else if (ncdi > range.maxNcdi) error = ncdi - range.maxNcdi;

          if (error < bestDiffError) {
            bestDiffError = error;
            bestLevel = data;
          }
        } catch (e) {
          console.error(`서버 사이드 난이도 필터 생성 시도 ${attempts} 오류:`, e);
        }
      }

      if (bestLevel) {
        return json(bestLevel);
      }
      return json({ error: '레벨 생성 실패' }, { status: 500 });
    }

    // 단일 시드 조회 또는 특정 조건 생성 요청
    if (!seed) {
      return json({ error: 'seed 또는 difficulty 파라미터가 필요합니다.' }, { status: 400 });
    }

    let width = parseInt(url.searchParams.get('width') || '5');
    let height = parseInt(url.searchParams.get('height') || '5');
    
    // 시드만 오고 사이즈가 누락된 경우 역조회
    if (!url.searchParams.has('width')) {
      const existing = await prisma.level.findFirst({
        where: { seed: { endsWith: `_${seed}` } }
      });
      if (existing) {
        width = existing.width;
        height = existing.height;
      }
    }

    const minK = parseInt(url.searchParams.get('minK') || '0');
    const maxK = parseInt(url.searchParams.get('maxK') || '0');
    const dbSeed = `${width}x${height}_${minK}_${maxK}_${seed}`;

    const levelData = await getOrGenerateLevel(dbSeed, width, height, minK, maxK);
    return json(levelData);

  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
