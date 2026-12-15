export type DatasetId = 'school' | 'shop' | 'film';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type GradeMode = 'result_set' | 'table_state' | 'index_definitions';

export interface ExerciseSource {
  page_slug: string;
  page_title: string;
  heading_path: string;
}

export interface ExerciseHint {
  text: string;
  reveals_solution: boolean;
}

export interface Exercise {
  id: string;
  topic: string;
  difficulty: Difficulty;
  prompt: string;
  dataset_id: DatasetId;
  allow_mutation: boolean;
  allowed_ddl?: string[];
  required_statements?: string[];
  grade_mode?: GradeMode;
  ordered: boolean;
  check_column_aliases: boolean;
  reference_solution: string;
  alternate_solutions: string[];
  wrong_solutions: string[];
  hints: ExerciseHint[];
  explanation: string;
  source: ExerciseSource;
}

export type SqlCellValue = number | string | Uint8Array | null;

export interface ResultPreview {
  tableName?: string;
  columns: string[];
  rows: SqlCellValue[][];
  rowCount: number;
}

export interface SqlErrorPosition {
  line: number;
  column: number;
  near?: string;
}

export type GradeStatus = 'passed' | 'wrong_answer' | 'sql_error' | 'blocked' | 'timeout';

export interface GradeResult {
  status: GradeStatus;
  passed: boolean;
  message: string;
  expected?: ResultPreview;
  actual?: ResultPreview;
  affectedTables?: ResultPreview[];
  errorPosition?: SqlErrorPosition;
  missingStatement?: string;
  durationMs: number;
}

export interface RunResult {
  status: 'ok' | 'sql_error' | 'blocked' | 'timeout';
  message: string;
  result?: ResultPreview;
  affectedTables?: ResultPreview[];
  errorPosition?: SqlErrorPosition;
  durationMs: number;
}

export interface SchemaColumnInfo {
  name: string;
  type: string;
  notnull: boolean;
  pk: boolean;
}

export interface SchemaIndexInfo {
  name: string;
  unique: boolean;
  columns: string[];
}

export interface SchemaTableInfo {
  name: string;
  columns: SchemaColumnInfo[];
  indexes: SchemaIndexInfo[];
  sampleRows: SqlCellValue[][];
  rowCount: number;
}

export interface DatasetSchemaInfo {
  datasetId: DatasetId;
  tables: SchemaTableInfo[];
}

export type PracticeExerciseStatus = 'unsolved' | 'solved' | 'solved_with_help';

export interface PracticeExerciseRecord {
  status: PracticeExerciseStatus;
  hintsRevealed: number;
  usedSolutionHint: boolean;
  attempts: number;
  lastSql: string;
}
