// [개발명세서 - 서버 데이터베이스 유지보수 스크립트]
// 전략: Prisma 7 SQLite 어댑터를 경유하여 CLI 인자로 전달된 시드명(또는 패턴)에 매칭되는 레벨 레코드를 찾아 안전하게 삭제합니다.
// playLogs는 Cascade 제약조건에 따라 자동 삭제됩니다.

import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({ url: 'file:dev.db' });
const prisma = new PrismaClient({ adapter });

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('사용법: npx tsx scripts/delete_level.ts <seed_or_pattern>');
    console.log('예시 1 (특정 시드 포함 일치): npx tsx scripts/delete_level.ts 10do0m95');
    console.log('예시 2 (전체 초기화): npx tsx scripts/delete_level.ts all');
    process.exit(1);
  }

  const query = args[0];

  if (query === 'all') {
    const confirmAll = await prisma.level.findMany();
    if (confirmAll.length === 0) {
      console.log('[정보] 삭제할 레벨이 존재하지 않습니다.');
      return;
    }
    const result = await prisma.level.deleteMany();
    console.log(`[완료] 데이터베이스의 모든 레벨(${result.count}개)을 삭제하였습니다.`);
    return;
  }

  const targetLevels = await prisma.level.findMany({
    where: {
      seed: {
        contains: query
      }
    }
  });

  if (targetLevels.length === 0) {
    console.log(`[정보] 시드 패턴 "${query}"에 해당하는 레벨을 찾을 수 없습니다.`);
    return;
  }

  console.log(`[정보] 다음 ${targetLevels.length}개의 레벨이 삭제 대상으로 감지되었습니다:`);
  for (const l of targetLevels) {
    console.log(`- ID: ${l.id}, Seed: ${l.seed}, Size: ${l.width}x${l.height}`);
  }

  const deleteIds = targetLevels.map(l => l.id);
  const result = await prisma.level.deleteMany({
    where: {
      id: {
        in: deleteIds
      }
    }
  });

  console.log(`[완료] 성공적으로 ${result.count}개의 레벨이 삭제되었습니다 (관련 PlayLog도 Cascade 삭제됨).`);
}

main().catch(console.error).finally(() => prisma.$disconnect());
