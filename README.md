# Rollcall Ledger — Student Attendance Portal (Level 24 State Persistence)

A production-ready React, TypeScript, and Vite Student Attendance Portal implementing quota-safe, versioned `localStorage` and `sessionStorage` persistence over a deterministic, indexed 60,000-record dataset.

## Quick Start

Run type checks, Vitest edge-case and timing-budget tests, production build, and preview in a single command:

```bash
./run.sh
```

To run verification and build without launching the preview server:

```bash
./run.sh --no-preview
```

Individual commands:

```bash
npm run dev      # Start development server on port 3000
npm run lint     # Type-check with TypeScript (tsc --noEmit)
npm test         # Run Vitest suite (edge cases + 60,000-record budgets)
npm run build    # Production Vite build
npm run preview  # Serve production build locally
```

## Externalized Configuration

All dataset limits, persistence tuning, and timing budgets are externalized in `.env.development` and `.env.production` (documented in `.env.example`) and validated/clamped in `src/config/env.ts`:

| Variable | Dev | Prod | Purpose |
| :--- | :---: | :---: | :--- |
| `VITE_DATASET_SIZE` | `60000` | `60000` | Deterministic attendance record count |
| `VITE_PAGE_SIZE` | `50` | `50` | Rows per paginated table view |
| `VITE_MAX_QUERY_LENGTH` | `64` | `64` | Maximum sanitized search query length |
| `VITE_MAX_BOOKMARKS` | `200` | `200` | Hard cap on saved bookmarked record IDs |
| `VITE_STORAGE_KEY_PREFIX` | `attendance_portal_dev` | `attendance_portal` | Namespace prefix for storage keys |
| `VITE_PERSIST_DEBOUNCE_MS` | `250` | `250` | Debounce window for high-frequency writes |
| `VITE_SEED_BUDGET_MS` | `2000` | `1500` | Max budget for seeding & indexing 60,000 rows |
| `VITE_QUERY_BUDGET_MS` | `150` | `100` | Max budget for filtering, sorting & pagination |
| `VITE_PERSIST_BUDGET_MS` | `50` | `35` | Max budget for envelope serialization & write |

## Measured Timings (60,000 Records)

Measured in Node/jsdom via `performance.now()` during `npm test` (`src/__tests__/persistenceAndStore.test.ts`):

| Operation | Measured | Prod Budget | Headroom |
| :--- | :---: | :---: | :---: |
| Seed & index 60,000 records (`seedMs`) | **134.44 ms** | `1500 ms` | ~11.2× faster |
| Full 60,000-row query, sort & paginate (`queryMs`) | **30.41 ms** | `100 ms` | ~3.3× faster |
| Filtered multi-facet query + sort (`queryMs`) | **1.71 ms** | `100 ms` | ~58.5× faster |
| Persist 200 max bookmarks, 2,508 B (`persistMs`) | **0.22 ms** | `35 ms` | ~159× faster |

*All 14 Vitest test cases pass in ~197 ms (total runner duration 1.78 s). Live in-browser timings are also available inside the **Performance** view of the portal.*

## Design Notes

### Versioned Storage Architecture (`src/storage/persistence.ts`)

- **Durable vs. Ephemeral split**:
  - `localStorage`: stores active `filters` and bookmarked opaque record IDs (`bookmarks`) so preferences survive tab closes and restarts.
  - `sessionStorage`: stores the active follow-up `draft` note/reason and `lastViewed` record/page/view so temporary workflow context stays isolated per tab.
- **Versioned Envelopes**: Every entry is stored under a fixed prefixed key (`${prefix}:filters`, `${prefix}:bookmarks`, `${prefix}:draft`, `${prefix}:lastViewed`) wrapped in `{ version: 1, updatedAt, data }`.
- **Safe Recovery**: Corrupt JSON, missing `version`, wrong schema version, or invalid field values never crash hydration. Affected entries are removed and replaced with typed defaults, and a recovery notice is surfaced in the UI and Storage Inspector.
- **Quota Safety**: `setItem` checks `DOMException` quota errors by both name (`QuotaExceededError`, `NS_ERROR_DOM_QUOTA_REACHED`, `QUOTA_EXCEEDED_ERR`) and legacy numeric code (`22`, `1014`). Failures return a structured `PersistResult` while keeping state active in memory.
- **Debounced Writes & Unload Flush**: High-frequency search input, draft edits, and pagination updates write through `createDebouncedWriter`, with a `beforeunload` flush hook so edits are not lost on refresh.
- **Cross-Tab Sync**: Listens to `window.addEventListener('storage', ...)` for `localStorage` filter and bookmark keys, runs the same schema validator and sanitizer on incoming `newValue`, and ignores unrelated keys.

### Indexed 60,000-Record Store (`src/data/attendanceStore.ts`)

- Seeded deterministically with a Mulberry32 PRNG so UI benchmarks and CI checks remain repeatable.
- Pre-builds `idMap` (`Map<string, number>` for O(1) lookup), `byStatus` (`Uint32Array` buckets), `byDepartment` (`Uint32Array` buckets), and a pre-lowercased `searchHaystack` array so filtering selects the smallest candidate bucket before scanning.
- Uses integer date comparisons (`YYYYMMDD`) and fast lexicographical string compares instead of `localeCompare` to keep 60k sorts well under 35 ms.
- Built-in **Storage Inspector** view lets reviewers inspect exact payloads and byte sizes, inject corrupt JSON or wrong schema versions, re-hydrate to verify recovery, and simulate `QuotaExceededError`.

## Security Check

- **No sensitive data in Web Storage**: Only opaque synthetic record IDs (`STU-00001`), filter/sort settings, active view/page pointers, and short non-PII coordinator drafts are persisted. No emails, phone numbers, addresses, passwords, or auth tokens are ever written to `localStorage` or `sessionStorage`.
- **XSS-safe sanitization & rendering**:
  - Single-line queries and multiline notes strip C0/C1 control characters, zero-width formatting characters, Unicode bidi overrides, and raw angle brackets (`<`, `>`), and strictly clamp string length.
  - All React views render plain text nodes with zero `dangerouslySetInnerHTML`, `innerHTML`, or dynamic code execution.
  - CSV export passes every cell through `csvEscapeCell`, neutralizing spreadsheet formula injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **No secrets in `VITE_*` env**: `.env.development`, `.env.production`, and `.env.example` expose only non-secret frontend configuration (sizes, limits, key prefix, debounce, and timing budgets). Server-side secrets remain outside the `VITE_` namespace.

## Trade-Offs Report

| Decision | Benefit | Trade-Off |
| :--- | :--- | :--- |
| **Web Storage (`localStorage`/`sessionStorage`) vs. IndexedDB** | Synchronous hydration on boot with zero async flicker, tiny payload (<3 KB), native `storage` event for cross-tab sync. | ~5 MB origin quota and main-thread JSON serialization; unsuitable for storing all 60,000 raw records client-side. |
| **In-memory deterministic seed + `Uint32Array` indexes vs. Web Worker** | Zero worker messaging overhead, sub-2 ms filtered queries, straightforward unit testing. | Initial ~134 ms seed runs once on the main thread during app boot. |
| **Debounced writes (250 ms) vs. write-on-every-keystroke** | Reduces JSON serialization churn and storage I/O during typing bursts. | A sudden process crash before `beforeunload` could drop up to 250 ms of pending draft text. |
| **Fixed keys with envelope `version` vs. version-suffixed keys** | Detects and cleans obsolete schema payloads directly on the exact key in place. | Simultaneous open tabs running two different deployed schema versions would reset each other's filter entry until refreshed. |
| **`sessionStorage` for drafts & last-viewed state** | Prevents conflicting draft edits across multiple browser tabs viewing different students. | Drafts do not survive closing the browser tab intentionally (ephemeral scope). |

## CI Pipeline

`.github/workflows/ci.yml` runs on every `push` (and `pull_request`) using Node 22 with `actions/setup-node@v4` `cache: 'npm'`:

1. `npm ci`
2. `npm run lint`
3. `npm test`
4. `npm run build`
