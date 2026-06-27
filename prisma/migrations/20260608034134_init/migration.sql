-- CreateTable
CREATE TABLE "Level" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "seed" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "obstacles" TEXT NOT NULL,
    "bridges" TEXT NOT NULL,
    "warps" TEXT NOT NULL,
    "endpoints" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "minMoves" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "PlayLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "levelId" INTEGER NOT NULL,
    "success" BOOLEAN NOT NULL,
    "moveCount" INTEGER NOT NULL,
    "timeTaken" INTEGER NOT NULL,
    "packets" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlayLog_levelId_fkey" FOREIGN KEY ("levelId") REFERENCES "Level" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Level_seed_key" ON "Level"("seed");
