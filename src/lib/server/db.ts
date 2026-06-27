// [개발명세서 - 서버 3] 데이터베이스 인스턴스 초기화: Prisma 7 SQLite 어댑터를 통해 Node.js 환경에서 better-sqlite3 드라이버를 로드하고 싱글톤 인스턴스를 노출함.

import pkg from '@prisma/client';
const { PrismaClient } = pkg;
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

const adapter = new PrismaBetterSqlite3({ url: process.env.DATABASE_URL || 'file:dev.db' });

export const prisma = new PrismaClient({ adapter });
