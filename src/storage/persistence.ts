/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Quota-safe, versioned browser persistence layer.
 * - localStorage: durable non-sensitive user preferences (filters, bookmarks)
 * - sessionStorage: ephemeral tab-scoped state (draft note inputs, last-viewed context)
 *
 * Security note: Only opaque student record IDs (e.g. "STU-00142"), filter settings,
 * view navigation state, and sanitized short notes are stored. No PII (emails, phone
 * numbers, addresses), credentials, or tokens are ever persisted here.
 */

import {APP_CONFIG} from '../config/env';

export const PERSISTENCE_SCHEMA_VERSION = 1;

export type AttendanceStatus = 'Present' | 'Late' | 'Absent' | 'Excused';
export type StatusFilter = 'All' | AttendanceStatus;
export type SortField = 'date' | 'studentName' | 'id' | 'attendancePct' | 'status';
export type SortDirection = 'asc' | 'desc';
export type AppView = 'attendance' | 'bookmarks' | 'storage' | 'performance';
export type DraftReasonCode = 'none' | 'medical' | 'transport' | 'academic' | 'family' | 'other';

export interface FilterState {
  query: string;
  status: StatusFilter;
  department: string;
  dateFrom: string;
  dateTo: string;
  sortBy: SortField;
  sortDir: SortDirection;
  page: number;
  bookmarksOnly: boolean;
}

export interface BookmarkState {
  ids: string[];
  updatedAt: string;
}

export interface DraftState {
  studentId: string | null;
  note: string;
  reasonCode: DraftReasonCode;
  updatedAt: string;
}

export interface LastViewedState {
  studentId: string | null;
  page: number;
  scrollY: number;
  view: AppView;
  viewedAt: string;
}

export interface PersistedEnvelope<T> {
  version: number;
  updatedAt: string;
  data: T;
}

export type RecoveryReason =
  | 'ok'
  | 'missing'
  | 'corrupt_json'
  | 'wrong_version'
  | 'invalid_schema'
  | 'unavailable';

export interface LoadResult<T> {
  value: T;
  reason: RecoveryReason;
  recovered: boolean;
  readMs: number;
  bytes: number;
}

export type PersistErrorCode = 'quota_exceeded' | 'unavailable' | 'serialize_error' | 'unknown';

export interface PersistResult {
  ok: boolean;
  error?: PersistErrorCode;
  warning?: string;
  persistMs: number;
  bytesWritten: number;
  key: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StorageKeys {
  readonly filters: string;
  readonly bookmarks: string;
  readonly draft: string;
  readonly lastViewed: string;
}

export interface StorageOptions {
  keyPrefix?: string;
  maxQueryLength?: number;
  maxBookmarks?: number;
  maxDraftLength?: number;
  local?: StorageLike | null;
  session?: StorageLike | null;
}

export const DEFAULT_MAX_DRAFT_LENGTH = 280;

const VALID_STATUSES: readonly StatusFilter[] = ['All', 'Present', 'Late', 'Absent', 'Excused'];
const VALID_SORT_FIELDS: readonly SortField[] = [
  'date',
  'studentName',
  'id',
  'attendancePct',
  'status',
];
const VALID_SORT_DIRS: readonly SortDirection[] = ['asc', 'desc'];
const VALID_VIEWS: readonly AppView[] = ['attendance', 'bookmarks', 'storage', 'performance'];
const VALID_REASONS: readonly DraftReasonCode[] = [
  'none',
  'medical',
  'transport',
  'academic',
  'family',
  'other',
];

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RECORD_ID_PATTERN = /^STU-\d{5,6}$/;
const CONTROL_CHARS_SINGLE_LINE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const CONTROL_CHARS_MULTILINE =
  /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;
const ANGLE_BRACKETS = /[<>]/g;

export function getStorageKeys(prefix: string = APP_CONFIG.storageKeyPrefix): StorageKeys {
  const safePrefix = prefix.trim() || APP_CONFIG.storageKeyPrefix;
  return {
    filters: `${safePrefix}:filters`,
    bookmarks: `${safePrefix}:bookmarks`,
    draft: `${safePrefix}:draft`,
    lastViewed: `${safePrefix}:lastViewed`,
  };
}

export function createDefaultFilterState(): FilterState {
  return {
    query: '',
    status: 'All',
    department: 'All',
    dateFrom: '',
    dateTo: '',
    sortBy: 'date',
    sortDir: 'desc',
    page: 1,
    bookmarksOnly: false,
  };
}

export function createDefaultBookmarkState(): BookmarkState {
  return {
    ids: [],
    updatedAt: '',
  };
}

export function createDefaultDraftState(): DraftState {
  return {
    studentId: null,
    note: '',
    reasonCode: 'none',
    updatedAt: '',
  };
}

export function createDefaultLastViewedState(): LastViewedState {
  return {
    studentId: null,
    page: 1,
    scrollY: 0,
    view: 'attendance',
    viewedAt: '',
  };
}

/**
 * Strips C0/C1 control characters, zero-width formatting characters, bidi overrides,
 * and angle brackets, then enforces maxLength.
 */
export function sanitizeSingleLine(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') {
    return '';
  }
  const safeMax = Math.max(0, Math.floor(maxLength));
  return input
    .replace(CONTROL_CHARS_SINGLE_LINE, ' ')
    .replace(ANGLE_BRACKETS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, safeMax);
}

/**
 * Sanitizes multiline ephemeral notes: strips control/bidi/zero-width chars while
 * preserving intentional line breaks (\n) and blocking raw HTML angle brackets.
 */
export function sanitizeMultiline(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') {
    return '';
  }
  const safeMax = Math.max(0, Math.floor(maxLength));
  return input
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS_MULTILINE, '')
    .replace(ANGLE_BRACKETS, '')
    .trimStart()
    .slice(0, safeMax);
}

export function sanitizeRecordId(input: unknown): string | null {
  if (typeof input !== 'string') {
    return null;
  }
  const cleaned = input.replace(CONTROL_CHARS_SINGLE_LINE, '').trim().toUpperCase();
  return RECORD_ID_PATTERN.test(cleaned) ? cleaned : null;
}

export function sanitizeIsoDate(input: unknown): string {
  if (typeof input !== 'string') {
    return '';
  }
  const cleaned = input.replace(CONTROL_CHARS_SINGLE_LINE, '').trim();
  if (!ISO_DATE_PATTERN.test(cleaned)) {
    return '';
  }
  const parsed = Date.parse(`${cleaned}T00:00:00Z`);
  return Number.isFinite(parsed) ? cleaned : '';
}

function sanitizeTimestamp(input: unknown): string {
  if (typeof input !== 'string') {
    return '';
  }
  const cleaned = input.replace(CONTROL_CHARS_SINGLE_LINE, '').trim();
  if (!cleaned) {
    return '';
  }
  const parsed = Date.parse(cleaned);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function measureUtf8Bytes(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length * 2;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const record = err as {name?: unknown; code?: unknown};
  const name = typeof record.name === 'string' ? record.name : '';
  const code = typeof record.code === 'number' ? record.code : -1;
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    name === 'QUOTA_EXCEEDED_ERR' ||
    code === 22 ||
    code === 1014
  );
}

function resolveBrowserStorage(kind: 'local' | 'session'): StorageLike | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function validateFilterState(
  raw: unknown,
  maxQueryLength: number = APP_CONFIG.maxQueryLength,
): FilterState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const query = typeof raw.query === 'string' ? sanitizeSingleLine(raw.query, maxQueryLength) : '';
  const status = VALID_STATUSES.includes(raw.status as StatusFilter)
    ? (raw.status as StatusFilter)
    : null;
  const department =
    typeof raw.department === 'string' ? sanitizeSingleLine(raw.department, 48) || 'All' : 'All';
  const dateFrom = sanitizeIsoDate(raw.dateFrom);
  const dateTo = sanitizeIsoDate(raw.dateTo);
  const sortBy = VALID_SORT_FIELDS.includes(raw.sortBy as SortField)
    ? (raw.sortBy as SortField)
    : null;
  const sortDir = VALID_SORT_DIRS.includes(raw.sortDir as SortDirection)
    ? (raw.sortDir as SortDirection)
    : null;
  const pageRaw = typeof raw.page === 'number' && Number.isFinite(raw.page) ? Math.floor(raw.page) : NaN;
  const bookmarksOnly = typeof raw.bookmarksOnly === 'boolean' ? raw.bookmarksOnly : false;

  if (!status || !sortBy || !sortDir || Number.isNaN(pageRaw) || pageRaw < 1) {
    return null;
  }

  // Ensure inverted date ranges are normalized cleanly
  const normalizedFrom = dateFrom && dateTo && dateFrom > dateTo ? dateTo : dateFrom;
  const normalizedTo = dateFrom && dateTo && dateFrom > dateTo ? dateFrom : dateTo;

  return {
    query,
    status,
    department,
    dateFrom: normalizedFrom,
    dateTo: normalizedTo,
    sortBy,
    sortDir,
    page: Math.min(pageRaw, 100_000),
    bookmarksOnly,
  };
}

export function sanitizeBookmarkIds(
  rawIds: unknown,
  maxBookmarks: number = APP_CONFIG.maxBookmarks,
): string[] | null {
  if (!Array.isArray(rawIds)) {
    return null;
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of rawIds) {
    const id = sanitizeRecordId(candidate);
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
    if (result.length >= maxBookmarks) {
      break;
    }
  }
  return result;
}

export function validateBookmarkState(
  raw: unknown,
  maxBookmarks: number = APP_CONFIG.maxBookmarks,
): BookmarkState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const ids = sanitizeBookmarkIds(raw.ids, maxBookmarks);
  if (ids === null) {
    return null;
  }
  return {
    ids,
    updatedAt: sanitizeTimestamp(raw.updatedAt),
  };
}

export function validateDraftState(
  raw: unknown,
  maxDraftLength: number = DEFAULT_MAX_DRAFT_LENGTH,
): DraftState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const studentId = raw.studentId === null || raw.studentId === undefined
    ? null
    : sanitizeRecordId(raw.studentId);
  if (raw.studentId !== null && raw.studentId !== undefined && studentId === null) {
    return null;
  }
  const note = sanitizeMultiline(raw.note ?? '', maxDraftLength);
  const reasonCode = VALID_REASONS.includes(raw.reasonCode as DraftReasonCode)
    ? (raw.reasonCode as DraftReasonCode)
    : 'none';
  return {
    studentId,
    note,
    reasonCode,
    updatedAt: sanitizeTimestamp(raw.updatedAt),
  };
}

export function validateLastViewedState(raw: unknown): LastViewedState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const studentId = raw.studentId === null || raw.studentId === undefined
    ? null
    : sanitizeRecordId(raw.studentId);
  if (raw.studentId !== null && raw.studentId !== undefined && studentId === null) {
    return null;
  }
  const page = typeof raw.page === 'number' && Number.isFinite(raw.page) && raw.page >= 1
    ? Math.min(Math.floor(raw.page), 100_000)
    : null;
  const scrollY =
    typeof raw.scrollY === 'number' && Number.isFinite(raw.scrollY) && raw.scrollY >= 0
      ? Math.min(Math.round(raw.scrollY), 1_000_000)
      : 0;
  const view = VALID_VIEWS.includes(raw.view as AppView) ? (raw.view as AppView) : null;

  if (page === null || view === null) {
    return null;
  }

  return {
    studentId,
    page,
    scrollY,
    view,
    viewedAt: sanitizeTimestamp(raw.viewedAt),
  };
}

function parseEnvelope<T>(
  rawJson: string | null,
  validator: (data: unknown) => T | null,
  fallback: () => T,
): {value: T; reason: RecoveryReason; recovered: boolean} {
  if (rawJson === null) {
    return {value: fallback(), reason: 'missing', recovered: false};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {value: fallback(), reason: 'corrupt_json', recovered: true};
  }
  if (!isPlainObject(parsed) || typeof parsed.version !== 'number') {
    return {value: fallback(), reason: 'invalid_schema', recovered: true};
  }
  if (parsed.version !== PERSISTENCE_SCHEMA_VERSION) {
    return {value: fallback(), reason: 'wrong_version', recovered: true};
  }
  const validated = validator(parsed.data);
  if (validated === null) {
    return {value: fallback(), reason: 'invalid_schema', recovered: true};
  }
  return {value: validated, reason: 'ok', recovered: false};
}

function loadVersioned<T>(
  storage: StorageLike | null,
  key: string,
  validator: (data: unknown) => T | null,
  fallback: () => T,
  cleanOnRecover: boolean = true,
): LoadResult<T> {
  const start = nowMs();
  if (!storage) {
    return {
      value: fallback(),
      reason: 'unavailable',
      recovered: true,
      readMs: nowMs() - start,
      bytes: 0,
    };
  }
  let rawJson: string | null;
  try {
    rawJson = storage.getItem(key);
  } catch {
    return {
      value: fallback(),
      reason: 'unavailable',
      recovered: true,
      readMs: nowMs() - start,
      bytes: 0,
    };
  }

  const bytes = rawJson ? measureUtf8Bytes(rawJson) : 0;
  const result = parseEnvelope(rawJson, validator, fallback);
  if (result.recovered && cleanOnRecover) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore removal failures in restricted storage modes
    }
  }
  return {
    value: result.value,
    reason: result.reason,
    recovered: result.recovered,
    readMs: nowMs() - start,
    bytes,
  };
}

function saveVersioned<T>(storage: StorageLike | null, key: string, data: T): PersistResult {
  const start = nowMs();
  if (!storage) {
    return {
      ok: false,
      error: 'unavailable',
      warning: 'Browser storage is unavailable. Changes remain active in memory for this session.',
      persistMs: nowMs() - start,
      bytesWritten: 0,
      key,
    };
  }
  let serialized: string;
  try {
    const envelope: PersistedEnvelope<T> = {
      version: PERSISTENCE_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      data,
    };
    serialized = JSON.stringify(envelope);
  } catch {
    return {
      ok: false,
      error: 'serialize_error',
      warning: 'Unable to serialize state for persistence.',
      persistMs: nowMs() - start,
      bytesWritten: 0,
      key,
    };
  }

  const bytesWritten = measureUtf8Bytes(serialized);
  try {
    storage.setItem(key, serialized);
    return {
      ok: true,
      persistMs: nowMs() - start,
      bytesWritten,
      key,
    };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      return {
        ok: false,
        error: 'quota_exceeded',
        warning:
          'Storage quota exceeded. Your latest changes stay active in memory; clear unused bookmarks or site storage to resume saving.',
        persistMs: nowMs() - start,
        bytesWritten: 0,
        key,
      };
    }
    return {
      ok: false,
      error: 'unknown',
      warning: 'Storage write was blocked by the browser. Continuing with in-memory state.',
      persistMs: nowMs() - start,
      bytesWritten: 0,
      key,
    };
  }
}

export interface DebouncedWriter<T> {
  schedule(value: T): void;
  flush(): PersistResult | null;
  cancel(): void;
  hasPending(): boolean;
}

export function createDebouncedWriter<T>(
  writeFn: (value: T) => PersistResult,
  delayMs: number = APP_CONFIG.persistDebounceMs,
  onResult?: (result: PersistResult) => void,
): DebouncedWriter<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingValue: T | null = null;
  let hasValue = false;

  const commit = (): PersistResult | null => {
    if (!hasValue) {
      return null;
    }
    const next = pendingValue as T;
    pendingValue = null;
    hasValue = false;
    const result = writeFn(next);
    if (onResult) {
      onResult(result);
    }
    return result;
  };

  return {
    schedule(value: T) {
      pendingValue = value;
      hasValue = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (delayMs <= 0) {
        commit();
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        commit();
      }, delayMs);
    },
    flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      return commit();
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pendingValue = null;
      hasValue = false;
    },
    hasPending() {
      return hasValue;
    },
  };
}

export interface CrossTabEvent {
  slice: 'filters' | 'bookmarks';
  filters?: FilterState;
  bookmarks?: BookmarkState;
  reason: RecoveryReason;
  recovered: boolean;
}

export interface PersistenceClient {
  readonly keys: StorageKeys;
  loadFilters(): LoadResult<FilterState>;
  saveFilters(state: FilterState): PersistResult;
  loadBookmarks(): LoadResult<BookmarkState>;
  saveBookmarks(state: BookmarkState): PersistResult;
  loadDraft(): LoadResult<DraftState>;
  saveDraft(state: DraftState): PersistResult;
  loadLastViewed(): LoadResult<LastViewedState>;
  saveLastViewed(state: LastViewedState): PersistResult;
  clearAll(): void;
  injectRawValue(slice: keyof StorageKeys, rawValue: string): void;
  inspect(): Array<{
    slice: keyof StorageKeys;
    scope: 'localStorage' | 'sessionStorage';
    key: string;
    bytes: number;
    version: number | null;
    status: RecoveryReason;
    preview: string;
  }>;
  subscribeCrossTab(onEvent: (event: CrossTabEvent) => void): () => void;
}

export function createPersistenceClient(options: StorageOptions = {}): PersistenceClient {
  const keyPrefix = options.keyPrefix ?? APP_CONFIG.storageKeyPrefix;
  const maxQueryLength = options.maxQueryLength ?? APP_CONFIG.maxQueryLength;
  const maxBookmarks = options.maxBookmarks ?? APP_CONFIG.maxBookmarks;
  const maxDraftLength = options.maxDraftLength ?? DEFAULT_MAX_DRAFT_LENGTH;
  const keys = getStorageKeys(keyPrefix);

  const getLocal = (): StorageLike | null =>
    options.local !== undefined ? options.local : resolveBrowserStorage('local');
  const getSession = (): StorageLike | null =>
    options.session !== undefined ? options.session : resolveBrowserStorage('session');

  const validateFilters = (raw: unknown) => validateFilterState(raw, maxQueryLength);
  const validateBookmarks = (raw: unknown) => validateBookmarkState(raw, maxBookmarks);
  const validateDraft = (raw: unknown) => validateDraftState(raw, maxDraftLength);

  const inspectSlice = (
    slice: keyof StorageKeys,
    scope: 'localStorage' | 'sessionStorage',
    storage: StorageLike | null,
    key: string,
    validator: (data: unknown) => unknown,
  ) => {
    if (!storage) {
      return {
        slice,
        scope,
        key,
        bytes: 0,
        version: null,
        status: 'unavailable' as RecoveryReason,
        preview: '',
      };
    }
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      return {
        slice,
        scope,
        key,
        bytes: 0,
        version: null,
        status: 'unavailable' as RecoveryReason,
        preview: '',
      };
    }
    if (raw === null) {
      return {
        slice,
        scope,
        key,
        bytes: 0,
        version: null,
        status: 'missing' as RecoveryReason,
        preview: '',
      };
    }
    let version: number | null = null;
    let status: RecoveryReason = 'ok';
    try {
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed) && typeof parsed.version === 'number') {
        version = parsed.version;
        if (parsed.version !== PERSISTENCE_SCHEMA_VERSION) {
          status = 'wrong_version';
        } else if (validator(parsed.data) === null) {
          status = 'invalid_schema';
        }
      } else {
        status = 'invalid_schema';
      }
    } catch {
      status = 'corrupt_json';
    }
    return {
      slice,
      scope,
      key,
      bytes: measureUtf8Bytes(raw),
      version,
      status,
      preview: raw.slice(0, 600),
    };
  };

  return {
    keys,

    loadFilters() {
      return loadVersioned(getLocal(), keys.filters, validateFilters, createDefaultFilterState);
    },

    saveFilters(state) {
      const sanitized = validateFilters(state) ?? createDefaultFilterState();
      return saveVersioned(getLocal(), keys.filters, sanitized);
    },

    loadBookmarks() {
      return loadVersioned(
        getLocal(),
        keys.bookmarks,
        validateBookmarks,
        createDefaultBookmarkState,
      );
    },

    saveBookmarks(state) {
      const sanitized = validateBookmarks(state) ?? createDefaultBookmarkState();
      return saveVersioned(getLocal(), keys.bookmarks, sanitized);
    },

    loadDraft() {
      return loadVersioned(getSession(), keys.draft, validateDraft, createDefaultDraftState);
    },

    saveDraft(state) {
      const sanitized = validateDraft(state) ?? createDefaultDraftState();
      return saveVersioned(getSession(), keys.draft, sanitized);
    },

    loadLastViewed() {
      return loadVersioned(
        getSession(),
        keys.lastViewed,
        validateLastViewedState,
        createDefaultLastViewedState,
      );
    },

    saveLastViewed(state) {
      const sanitized = validateLastViewedState(state) ?? createDefaultLastViewedState();
      return saveVersioned(getSession(), keys.lastViewed, sanitized);
    },

    clearAll() {
      const local = getLocal();
      const session = getSession();
      try {
        local?.removeItem(keys.filters);
        local?.removeItem(keys.bookmarks);
      } catch {
        // Ignore restricted storage mode errors
      }
      try {
        session?.removeItem(keys.draft);
        session?.removeItem(keys.lastViewed);
      } catch {
        // Ignore restricted storage mode errors
      }
    },

    injectRawValue(slice, rawValue) {
      const target = slice === 'filters' || slice === 'bookmarks' ? getLocal() : getSession();
      target?.setItem(keys[slice], rawValue);
    },

    inspect() {
      return [
        inspectSlice('filters', 'localStorage', getLocal(), keys.filters, validateFilters),
        inspectSlice('bookmarks', 'localStorage', getLocal(), keys.bookmarks, validateBookmarks),
        inspectSlice('draft', 'sessionStorage', getSession(), keys.draft, validateDraft),
        inspectSlice(
          'lastViewed',
          'sessionStorage',
          getSession(),
          keys.lastViewed,
          validateLastViewedState,
        ),
      ];
    },

    subscribeCrossTab(onEvent) {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        return () => {};
      }
      const handler = (event: StorageEvent) => {
        if (!event.key) {
          return;
        }
        // Only sync localStorage keys (sessionStorage is tab-isolated by spec)
        if (event.key === keys.filters) {
          const parsed = parseEnvelope(
            event.newValue,
            validateFilters,
            createDefaultFilterState,
          );
          onEvent({
            slice: 'filters',
            filters: parsed.value,
            reason: parsed.reason,
            recovered: parsed.recovered,
          });
        } else if (event.key === keys.bookmarks) {
          const parsed = parseEnvelope(
            event.newValue,
            validateBookmarks,
            createDefaultBookmarkState,
          );
          onEvent({
            slice: 'bookmarks',
            bookmarks: parsed.value,
            reason: parsed.reason,
            recovered: parsed.recovered,
          });
        }
      };
      window.addEventListener('storage', handler);
      return () => window.removeEventListener('storage', handler);
    },
  };
}
