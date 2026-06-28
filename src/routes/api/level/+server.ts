// [개발명세서 - 서버 3] 맵 등록 및 온디맨드 생성 API: DB 조회 후 존재하지 않는 시드는 즉석에서 맵 생성기(generateLevel)를 호출하여 DB에 영구 적재 후 반환함.
// 바이너리 데이터 적재 및 수식 기반 색상 매핑을 처리하는 adapter를 사용해 DB I/O를 최적화했습니다.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { generateLevel } from '$lib/server/generator';
import { parseDbLevel, serializeBoardForDb } from '$lib/server/adapter';

export const GET: RequestHandler = async ({ url }) => {
  const seed = url.searchParams.get('seed');
  if (!seed) {
    return json({ error: 'seed 파라미터가 필요합니다.' }, { status: 400 });
  }

  const width = parseInt(url.searchParams.get('width') || '5');
  const height = parseInt(url.searchParams.get('height') || '5');
  const minK = parseInt(url.searchParams.get('minK') || '0');
  const maxK = parseInt(url.searchParams.get('maxK') || '0');

  // 시드 명명 규칙 단일화: 8자리 문자열 또는 지정된 Seed 패턴에 맞춰 가상 DB 키 생성
  const dbSeed = `${width}x${height}_${minK}_${maxK}_${seed}`;

  try {
    // Check if level already exists in database
    let level = await prisma.level.findUnique({
      where: { seed: dbSeed }
    });

    if (!level) {
      // Generate new level with hyper-parameters asynchronously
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
      end: to1D(ep.end)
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

    // Return level in the format UI expects
    return json({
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
    });
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
