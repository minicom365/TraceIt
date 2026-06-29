// [개발명세서 - 공유] 난이도 코드 단일화 정의 및 NCDI 범위 매핑 모듈
// 클라이언트와 서버 양측에서 공용으로 사용되며, 난이도 문자열 코드와 NCDI 수치 기준을 동기화합니다.

export type DifficultyLevel = 'Very Easy' | 'Easy' | 'Medium' | 'Hard' | 'Very Hard';

export interface DifficultyRange {
  minNcdi: number;
  maxNcdi: number;
}

export const DIFFICULTY_RANGES: Record<DifficultyLevel, DifficultyRange> = {
  'Very Easy': { minNcdi: 0, maxNcdi: 15 },
  'Easy': { minNcdi: 16, maxNcdi: 30 },
  'Medium': { minNcdi: 31, maxNcdi: 45 },
  'Hard': { minNcdi: 46, maxNcdi: 60 },
  'Very Hard': { minNcdi: 61, maxNcdi: 120 }
};

export function getDifficultyFromNcdi(ncdi: number): DifficultyLevel {
  if (ncdi > 60) return 'Very Hard';
  if (ncdi > 45) return 'Hard';
  if (ncdi > 30) return 'Medium';
  if (ncdi > 15) return 'Easy';
  return 'Very Easy';
}

export const DIFFICULTY_LEVEL_NUMBERS: Record<DifficultyLevel, number> = {
  'Very Easy': 1,
  'Easy': 2,
  'Medium': 3,
  'Hard': 4,
  'Very Hard': 5
};

export function getDifficultyFromLevelNumber(levelNum: number): DifficultyLevel {
  if (levelNum === 5) return 'Very Hard';
  if (levelNum === 4) return 'Hard';
  if (levelNum === 3) return 'Medium';
  if (levelNum === 2) return 'Easy';
  return 'Very Easy';
}

export function getLevelNumberFromDifficulty(difficulty: DifficultyLevel): number {
  return DIFFICULTY_LEVEL_NUMBERS[difficulty] || 3;
}

// 번역 및 다국어 표기용 메타데이터 리스트
export interface DifficultyMetadata {
  key: DifficultyLevel;
  levelNumber: number;
  labelEn: string;
  labelKo: string;
  rangeDescription: string;
}

export const DIFFICULTY_LIST: DifficultyMetadata[] = [
  { key: 'Very Easy', levelNumber: 1, labelEn: 'Very Easy', labelKo: '매우 쉬움', rangeDescription: 'NCDI ≤ 15' },
  { key: 'Easy', levelNumber: 2, labelEn: 'Easy', labelKo: '쉬움', rangeDescription: '16–30' },
  { key: 'Medium', levelNumber: 3, labelEn: 'Medium', labelKo: '보통', rangeDescription: '31–45' },
  { key: 'Hard', levelNumber: 4, labelEn: 'Hard', labelKo: '어려움', rangeDescription: '46–60' },
  { key: 'Very Hard', levelNumber: 5, labelEn: 'Very Hard', labelKo: '매우 어려움', rangeDescription: '61+' }
];

export function getDifficultyLabel(difficulty: string, lang: 'ko' | 'en' = 'ko'): string {
  const cleanKey = difficulty as DifficultyLevel;
  const found = DIFFICULTY_LIST.find(d => d.key === cleanKey);
  if (!found) return difficulty;
  return lang === 'ko' ? found.labelKo : found.labelEn;
}
