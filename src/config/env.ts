/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Typed, validated environment configuration bound from Vite's non-secret VITE_* variables.
 * Never store API keys, tokens, or credentials in VITE_* variables.
 */

export interface AppConfig {
  readonly datasetSize: number;
  readonly pageSize: number;
  readonly maxQueryLength: number;
  readonly maxBookmarks: number;
  readonly storageKeyPrefix: string;
  readonly persistDebounceMs: number;
  readonly seedBudgetMs: number;
  readonly queryBudgetMs: number;
  readonly persistBudgetMs: number;
}

export const DEFAULT_CONFIG: AppConfig = {
  datasetSize: 60_000,
  pageSize: 50,
  maxQueryLength: 64,
  maxBookmarks: 200,
  storageKeyPrefix: 'attendance_portal',
  persistDebounceMs: 250,
  seedBudgetMs: 1500,
  queryBudgetMs: 100,
  persistBudgetMs: 35,
};

const KEY_PREFIX_PATTERN = /^[a-zA-Z0-9_-]{3,40}$/;

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function parseStorageKeyPrefix(raw: string | undefined, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  return KEY_PREFIX_PATTERN.test(trimmed) ? trimmed : fallback;
}

export function parseEnvConfig(
  env: Record<string, string | undefined>,
): AppConfig {
  return {
    datasetSize: parsePositiveInt(env.VITE_DATASET_SIZE, DEFAULT_CONFIG.datasetSize, 100, 250_000),
    pageSize: parsePositiveInt(env.VITE_PAGE_SIZE, DEFAULT_CONFIG.pageSize, 10, 200),
    maxQueryLength: parsePositiveInt(env.VITE_MAX_QUERY_LENGTH, DEFAULT_CONFIG.maxQueryLength, 8, 256),
    maxBookmarks: parsePositiveInt(env.VITE_MAX_BOOKMARKS, DEFAULT_CONFIG.maxBookmarks, 1, 2_000),
    storageKeyPrefix: parseStorageKeyPrefix(
      env.VITE_STORAGE_KEY_PREFIX,
      DEFAULT_CONFIG.storageKeyPrefix,
    ),
    persistDebounceMs: parsePositiveInt(
      env.VITE_PERSIST_DEBOUNCE_MS,
      DEFAULT_CONFIG.persistDebounceMs,
      0,
      5_000,
    ),
    seedBudgetMs: parsePositiveInt(env.VITE_SEED_BUDGET_MS, DEFAULT_CONFIG.seedBudgetMs, 10, 30_000),
    queryBudgetMs: parsePositiveInt(env.VITE_QUERY_BUDGET_MS, DEFAULT_CONFIG.queryBudgetMs, 1, 5_000),
    persistBudgetMs: parsePositiveInt(
      env.VITE_PERSIST_BUDGET_MS,
      DEFAULT_CONFIG.persistBudgetMs,
      1,
      5_000,
    ),
  };
}

const viteEnv: Record<string, string | undefined> =
  typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env as Record<string, string | undefined>)
    : {};

export const APP_CONFIG: AppConfig = Object.freeze(parseEnvConfig(viteEnv));
