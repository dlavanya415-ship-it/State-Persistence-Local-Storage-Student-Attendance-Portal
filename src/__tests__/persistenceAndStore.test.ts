/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {beforeEach, describe, expect, it, vi} from 'vitest';
import {APP_CONFIG, DEFAULT_CONFIG, parseEnvConfig} from '../config/env';
import {
  buildAttendanceCsv,
  createAttendanceStore,
  csvEscapeCell,
} from '../data/attendanceStore';
import {
  createDebouncedWriter,
  createDefaultFilterState,
  createPersistenceClient,
  PERSISTENCE_SCHEMA_VERSION,
  sanitizeBookmarkIds,
  sanitizeIsoDate,
  sanitizeMultiline,
  sanitizeRecordId,
  sanitizeSingleLine,
  type StorageLike,
  validateDraftState,
  validateFilterState,
} from '../storage/persistence';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function createQuotaThrowingStorage(mode: 'name' | 'code' = 'name'): StorageLike {
  return {
    getItem: () => null,
    removeItem: () => {},
    setItem: () => {
      if (mode === 'name') {
        throw new DOMException('Simulated storage quota exceeded', 'QuotaExceededError');
      }
      const err = new Error('Legacy quota exceeded') as Error & {code: number};
      err.code = 22;
      throw err;
    },
  };
}

describe('Environment config binding (src/config/env.ts)', () => {
  it('binds externalized defaults and clamps invalid overrides safely', () => {
    expect(APP_CONFIG.datasetSize).toBe(60_000);
    expect(APP_CONFIG.pageSize).toBeGreaterThanOrEqual(10);
    expect(APP_CONFIG.maxQueryLength).toBeGreaterThanOrEqual(8);
    expect(APP_CONFIG.maxBookmarks).toBeGreaterThanOrEqual(1);
    expect(APP_CONFIG.storageKeyPrefix.length).toBeGreaterThanOrEqual(3);

    const parsed = parseEnvConfig({
      VITE_DATASET_SIZE: 'not-a-number',
      VITE_PAGE_SIZE: '5000',
      VITE_MAX_QUERY_LENGTH: '2',
      VITE_MAX_BOOKMARKS: '0',
      VITE_STORAGE_KEY_PREFIX: 'bad prefix!@#',
      VITE_PERSIST_DEBOUNCE_MS: '-10',
      VITE_SEED_BUDGET_MS: '1800',
      VITE_QUERY_BUDGET_MS: '90',
      VITE_PERSIST_BUDGET_MS: '40',
    });

    expect(parsed.datasetSize).toBe(DEFAULT_CONFIG.datasetSize);
    expect(parsed.pageSize).toBe(200);
    expect(parsed.maxQueryLength).toBe(8);
    expect(parsed.maxBookmarks).toBe(1);
    expect(parsed.storageKeyPrefix).toBe(DEFAULT_CONFIG.storageKeyPrefix);
    expect(parsed.persistDebounceMs).toBe(0);
    expect(parsed.seedBudgetMs).toBe(1800);
    expect(parsed.queryBudgetMs).toBe(90);
    expect(parsed.persistBudgetMs).toBe(40);
  });
});

describe('Sanitization & schema validation (src/storage/persistence.ts)', () => {
  it('strips C0/C1 control chars, zero-width chars, bidi overrides, and angle brackets', () => {
    const dirty = '\u0000\u0007Hello\u200B\u202E<script>alert(1)</script>\n\tWorld\u007F';
    const cleaned = sanitizeSingleLine(dirty, 32);
    expect(cleaned).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E]/);
    expect(cleaned).not.toContain('<');
    expect(cleaned).not.toContain('>');
    expect(cleaned).toBe('Hello scriptalert(1)/script Worl');
    expect(cleaned.length).toBeLessThanOrEqual(32);
  });

  it('preserves intentional newlines in multiline draft notes while removing controls', () => {
    const dirty = 'Line 1\r\nLine 2\u0000\u202E<b>bold</b>\nLine 3';
    const cleaned = sanitizeMultiline(dirty, 100);
    expect(cleaned).toBe('Line 1\nLine 2bbold/b\nLine 3');
  });

  it('validates record IDs and ISO dates strictly', () => {
    expect(sanitizeRecordId('stu-00421')).toBe('STU-00421');
    expect(sanitizeRecordId('DROP TABLE;')).toBeNull();
    expect(sanitizeRecordId('STU-12')).toBeNull();

    expect(sanitizeIsoDate('2026-12-18')).toBe('2026-12-18');
    expect(sanitizeIsoDate('2026-99-99')).toBe('');
    expect(sanitizeIsoDate('not-a-date')).toBe('');
  });

  it('normalizes inverted date ranges and rejects invalid filter schemas', () => {
    const valid = validateFilterState(
      {
        query: '  Maya\x00Chen  ',
        status: 'Late',
        department: 'Physics',
        dateFrom: '2026-12-10',
        dateTo: '2026-10-01',
        sortBy: 'attendancePct',
        sortDir: 'desc',
        page: 3,
        bookmarksOnly: false,
      },
      24,
    );
    expect(valid).not.toBeNull();
    expect(valid?.query).toBe('Maya Chen');
    expect(valid?.dateFrom).toBe('2026-10-01');
    expect(valid?.dateTo).toBe('2026-12-10');

    expect(validateFilterState({status: 'Bogus', sortBy: 'date', sortDir: 'asc', page: 1})).toBeNull();
    expect(validateFilterState({status: 'All', sortBy: 'date', sortDir: 'asc', page: -2})).toBeNull();
    expect(validateDraftState({studentId: 'INVALID', note: 'hello', reasonCode: 'none'})).toBeNull();
  });

  it('deduplicates, sanitizes, and enforces maxBookmarks limit', () => {
    const raw = [
      'STU-00001',
      'stu-00001',
      'BAD-ID',
      'STU-00002',
      'STU-00003',
      'STU-00004',
      'STU-00005',
    ];
    const capped = sanitizeBookmarkIds(raw, 3);
    expect(capped).toEqual(['STU-00001', 'STU-00002', 'STU-00003']);
  });
});

describe('Persistence recovery, quota safety, debouncing & cross-tab sync', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('recovers cleanly from corrupt JSON in localStorage and sessionStorage', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const client = createPersistenceClient({keyPrefix: 'test_portal', local, session});

    client.injectRawValue('filters', '{broken-json');
    client.injectRawValue('draft', '<<<corrupt>>>');

    const loadedFilters = client.loadFilters();
    expect(loadedFilters.recovered).toBe(true);
    expect(loadedFilters.reason).toBe('corrupt_json');
    expect(loadedFilters.value).toEqual(createDefaultFilterState());
    expect(local.getItem(client.keys.filters)).toBeNull();

    const loadedDraft = client.loadDraft();
    expect(loadedDraft.recovered).toBe(true);
    expect(loadedDraft.reason).toBe('corrupt_json');
    expect(loadedDraft.value.note).toBe('');
    expect(session.getItem(client.keys.draft)).toBeNull();
  });

  it('recovers cleanly from wrong schema version payloads', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const client = createPersistenceClient({keyPrefix: 'test_portal', local, session});

    client.injectRawValue(
      'bookmarks',
      JSON.stringify({
        version: PERSISTENCE_SCHEMA_VERSION + 7,
        updatedAt: new Date().toISOString(),
        data: {ids: ['STU-00001']},
      }),
    );

    const loaded = client.loadBookmarks();
    expect(loaded.recovered).toBe(true);
    expect(loaded.reason).toBe('wrong_version');
    expect(loaded.value.ids).toEqual([]);
    expect(local.getItem(client.keys.bookmarks)).toBeNull();
  });

  it('handles QuotaExceededError (name and legacy code 22) without throwing', () => {
    const clientByName = createPersistenceClient({
      keyPrefix: 'test_quota',
      local: createQuotaThrowingStorage('name'),
      session: createQuotaThrowingStorage('name'),
    });
    const res1 = clientByName.saveBookmarks({
      ids: ['STU-00001'],
      updatedAt: new Date().toISOString(),
    });
    expect(res1.ok).toBe(false);
    expect(res1.error).toBe('quota_exceeded');
    expect(res1.warning).toBeTruthy();

    const clientByCode = createPersistenceClient({
      keyPrefix: 'test_quota',
      local: createQuotaThrowingStorage('code'),
      session: createQuotaThrowingStorage('code'),
    });
    const res2 = clientByCode.saveDraft({
      studentId: 'STU-00001',
      note: 'Draft note',
      reasonCode: 'medical',
      updatedAt: new Date().toISOString(),
    });
    expect(res2.ok).toBe(false);
    expect(res2.error).toBe('quota_exceeded');
  });

  it('batches rapid updates via createDebouncedWriter and supports flush/cancel', () => {
    vi.useFakeTimers();
    try {
      const writeSpy = vi.fn((value: number) => ({
        ok: true,
        persistMs: 0.2,
        bytesWritten: 16,
        key: `k:${value}`,
      }));
      const writer = createDebouncedWriter(writeSpy, 200);

      writer.schedule(1);
      writer.schedule(2);
      writer.schedule(3);
      expect(writer.hasPending()).toBe(true);
      expect(writeSpy).not.toHaveBeenCalled();

      vi.advanceTimersByTime(200);
      expect(writeSpy).toHaveBeenCalledTimes(1);
      expect(writeSpy).toHaveBeenCalledWith(3);
      expect(writer.hasPending()).toBe(false);

      writer.schedule(4);
      const flushed = writer.flush();
      expect(flushed?.key).toBe('k:4');
      expect(writeSpy).toHaveBeenCalledTimes(2);

      writer.schedule(5);
      writer.cancel();
      vi.advanceTimersByTime(300);
      expect(writeSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncs validated localStorage updates across tabs and ignores unrelated keys', () => {
    const client = createPersistenceClient({keyPrefix: 'sync_test'});
    const received: Array<{slice: string; reason: string; recovered: boolean}> = [];
    const unsubscribe = client.subscribeCrossTab((ev) => {
      received.push({slice: ev.slice, reason: ev.reason, recovered: ev.recovered});
    });

    try {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'unrelated_key',
          newValue: JSON.stringify({version: 1, data: {}}),
        }),
      );
      expect(received).toHaveLength(0);

      window.dispatchEvent(
        new StorageEvent('storage', {
          key: client.keys.bookmarks,
          newValue: JSON.stringify({
            version: PERSISTENCE_SCHEMA_VERSION,
            updatedAt: new Date().toISOString(),
            data: {ids: ['STU-00010', 'STU-00020'], updatedAt: new Date().toISOString()},
          }),
        }),
      );
      expect(received).toHaveLength(1);
      expect(received[0]).toEqual({slice: 'bookmarks', reason: 'ok', recovered: false});

      window.dispatchEvent(
        new StorageEvent('storage', {
          key: client.keys.filters,
          newValue: '{corrupt',
        }),
      );
      expect(received).toHaveLength(2);
      expect(received[1]).toEqual({slice: 'filters', reason: 'corrupt_json', recovered: true});
    } finally {
      unsubscribe();
    }
  });

  it('stays within persistMs timing budget when saving max bookmarks', () => {
    const client = createPersistenceClient({
      keyPrefix: 'bench_persist',
      maxBookmarks: APP_CONFIG.maxBookmarks,
    });
    const ids = Array.from(
      {length: APP_CONFIG.maxBookmarks},
      (_, i) => `STU-${String(i + 1).padStart(5, '0')}`,
    );
    const result = client.saveBookmarks({ids, updatedAt: new Date().toISOString()});
    expect(result.ok).toBe(true);
    expect(result.persistMs).toBeLessThanOrEqual(APP_CONFIG.persistBudgetMs);
    console.info(
      `[timing] persistMs=${result.persistMs.toFixed(2)}ms (budget=${APP_CONFIG.persistBudgetMs}ms, bytes=${result.bytesWritten})`,
    );
  });
});

describe('60,000-record attendance store & timing budgets (src/data/attendanceStore.ts)', () => {
  it('seeds, indexes, filters, sorts, and paginates 60,000 records within budgets', () => {
    const store = createAttendanceStore(APP_CONFIG.datasetSize, APP_CONFIG.maxQueryLength);
    expect(store.datasetSize).toBe(60_000);
    expect(store.records).toHaveLength(60_000);
    expect(store.seedMs).toBeLessThanOrEqual(APP_CONFIG.seedBudgetMs);

    // Deterministic O(1) ID lookup
    const first = store.getById('STU-00001');
    expect(first).toBeDefined();
    expect(first?.id).toBe('STU-00001');

    // Full filtered & sorted query across 60k records
    const allResult = store.query(
      {
        ...createDefaultFilterState(),
        sortBy: 'date',
        sortDir: 'desc',
        page: 2,
      },
      {pageSize: APP_CONFIG.pageSize},
    );
    expect(allResult.total).toBe(60_000);
    expect(allResult.rows).toHaveLength(APP_CONFIG.pageSize);
    expect(allResult.page).toBe(2);
    expect(allResult.totalPages).toBe(Math.ceil(60_000 / APP_CONFIG.pageSize));
    expect(allResult.queryMs).toBeLessThanOrEqual(APP_CONFIG.queryBudgetMs);

    // Narrow query with sanitized control chars
    const filtered = store.query(
      {
        ...createDefaultFilterState(),
        status: 'Late',
        department: 'Computer Science',
        query: '  STU-\x0000  ',
        sortBy: 'studentName',
        sortDir: 'asc',
      },
      {pageSize: APP_CONFIG.pageSize},
    );
    expect(filtered.sanitizedQuery).toBe('STU- 00');
    expect(filtered.queryMs).toBeLessThanOrEqual(APP_CONFIG.queryBudgetMs);

    // Bookmarks-only filter
    const bookmarked = store.query(
      {...createDefaultFilterState(), bookmarksOnly: true},
      {bookmarks: new Set(['STU-00001', 'STU-00099']), pageSize: APP_CONFIG.pageSize},
    );
    expect(bookmarked.total).toBe(2);
    expect(bookmarked.rows.map((r) => r.id).sort()).toEqual(['STU-00001', 'STU-00099']);

    console.info(
      `[timing] seedMs=${store.seedMs.toFixed(2)}ms (budget=${APP_CONFIG.seedBudgetMs}ms) | query60kMs=${allResult.queryMs.toFixed(2)}ms | filteredMs=${filtered.queryMs.toFixed(2)}ms (budget=${APP_CONFIG.queryBudgetMs}ms)`,
    );
  });

  it('neutralizes CSV spreadsheet formula injection on export', () => {
    expect(csvEscapeCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(csvEscapeCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(csvEscapeCell('@malicious')).toBe("'@malicious");

    const store = createAttendanceStore(120, APP_CONFIG.maxQueryLength);
    const csv = buildAttendanceCsv(store.records.slice(0, 3));
    const lines = csv.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('Record ID,Student Name,Department');
  });
});
