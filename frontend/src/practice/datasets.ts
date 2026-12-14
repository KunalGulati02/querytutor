import schoolSql from './datasets/school.sql?raw';
import shopSql from './datasets/shop.sql?raw';
import filmSql from './datasets/film.sql?raw';
import schoolHiddenSql from './datasets/school_hidden.sql?raw';
import shopHiddenSql from './datasets/shop_hidden.sql?raw';
import filmHiddenSql from './datasets/film_hidden.sql?raw';
import type { DatasetId } from './types';

export const DATASETS: Record<DatasetId, string> = {
  school: schoolSql,
  shop: shopSql,
  film: filmSql,
};

export const HIDDEN_DATASETS: Record<DatasetId, string> = {
  school: schoolHiddenSql,
  shop: shopHiddenSql,
  film: filmHiddenSql,
};

export function getDatasetSql(datasetId: DatasetId): string {
  const sql = DATASETS[datasetId];
  if (!sql) {
    throw new Error(`Unknown dataset: ${datasetId}`);
  }
  return sql;
}

export function getHiddenDatasetSql(datasetId: DatasetId): string {
  const sql = HIDDEN_DATASETS[datasetId];
  if (!sql) {
    throw new Error(`Unknown hidden dataset: ${datasetId}`);
  }
  return sql;
}
