// [개발명세서 - 서버 3] 맵 등록 및 온디맨드 생성 API: DB 조회 후 존재하지 않는 시드는 즉석에서 맵 생성기(generateLevel)를 호출하여 DB에 영구 적재 후 반환함.

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/server/db';
import { generateLevel } from '$lib/server/generator';

export const GET: RequestHandler = async ({ url }) => {
  const seed = url.searchParams.get('seed');
  if (!seed) {
    return json({ error: 'seed 파라미터가 필요합니다.' }, { status: 400 });
  }

  const width = parseInt(url.searchParams.get('width') || '5');
  const height = parseInt(url.searchParams.get('height') || '5');
  const minK = parseInt(url.searchParams.get('minK') || '0');
  const maxK = parseInt(url.searchParams.get('maxK') || '0');
  const dbSeed = `${width}x${height}_${minK}_${maxK}_${seed}`;

  try {
    // Check if level already exists in database
    let level = await prisma.level.findUnique({
      where: { seed: dbSeed }
    });

    if (!level) {
      // Generate new level with hyper-parameters asynchronously
      const generated = await generateLevel(dbSeed, width, height, minK, maxK);
      try {
        level = await prisma.level.create({
          data: {
            seed: generated.seed,
            width: generated.width,
            height: generated.height,
            obstacles: JSON.stringify(generated.obstacles),
            bridges: JSON.stringify(generated.bridges),
            warps: JSON.stringify(generated.warps),
            endpoints: JSON.stringify(generated.endpoints),
            difficulty: generated.difficulty,
            minMoves: generated.min_moves,
            minK: generated.min_k,
            maxK: generated.max_k,
            ncdi: generated.ncdi,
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

    // Strip size and k-bounds prefix when returning to keep UI clean
    const displaySeed = level.seed.replace(/^\d+x\d+_\d+_\d+_\s*/, '');

    // Return level in the format UI expects
    return json({
      id: level.id,
      seed: displaySeed,
      width: level.width,
      height: level.height,
      obstacles: JSON.parse(level.obstacles),
      bridges: JSON.parse(level.bridges),
      warps: JSON.parse(level.warps),
      endpoints: JSON.parse(level.endpoints),
      difficulty: level.difficulty,
      minMoves: level.minMoves,
      minK: level.minK,
      maxK: level.maxK,
      ncdi: level.ncdi,
    });
  } catch (error: any) {
    return json({ error: error.message }, { status: 500 });
  }
};
