/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic 60,000-record Student Attendance Store with pre-built inverted
 * indexes (by ID, status, department, and lowercased search haystack) and
 * performance.now() timing instrumentation.
 */

import {APP_CONFIG} from '../config/env';
import {
  type AttendanceStatus,
  type FilterState,
  sanitizeIsoDate,
  sanitizeSingleLine,
} from '../storage/persistence';

export interface AttendanceRecord {
  readonly id: string;
  readonly studentName: string;
  readonly department: string;
  readonly courseCode: string;
  readonly section: string;
  readonly date: string;
  readonly dateInt: number;
  readonly status: AttendanceStatus;
  readonly statusRank: number;
  readonly attendancePct: number;
  readonly minutesLate: number;
  readonly semesterDaysPresent: number;
  readonly semesterDaysTotal: number;
}

export interface AttendanceSummary {
  present: number;
  late: number;
  absent: number;
  excused: number;
  avgAttendance: number;
}

export interface AttendanceQueryResult {
  rows: AttendanceRecord[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  queryMs: number;
  sanitizedQuery: string;
  summary: AttendanceSummary;
}

export interface AttendanceStore {
  readonly records: readonly AttendanceRecord[];
  readonly departments: readonly string[];
  readonly datasetSize: number;
  readonly minDate: string;
  readonly maxDate: string;
  readonly seedMs: number;
  readonly indexStats: {
    idMapSize: number;
    statusBuckets: Record<AttendanceStatus, number>;
    departmentBuckets: Record<string, number>;
  };
  query(
    filters: FilterState,
    options?: {
      bookmarks?: ReadonlySet<string>;
      pageSize?: number;
    },
  ): AttendanceQueryResult;
  getById(id: string): AttendanceRecord | undefined;
}

const FIRST_NAMES = [
  'Aarav', 'Maya', 'Liam', 'Sofia', 'Noah', 'Priya', 'Ethan', 'Elena',
  'Marcus', 'Hana', 'Daniel', 'Amara', 'Lucas', 'Nadia', 'Oliver', 'Zoe',
  'Arjun', 'Clara', 'Gabriel', 'Mei', 'Samuel', 'Isla', 'Julian', 'Ananya',
  'Mateo', 'Freya', 'Kieran', 'Leila', 'Caleb', 'Tessa', 'Rohan', 'Sora',
  'Benjamin', 'Camila', 'Owen', 'Kavya', 'Henry', 'Amina', 'Isaac', 'Lydia',
] as const;

const LAST_NAMES = [
  'Patel', 'Chen', 'Williams', 'Garcia', 'Nakamura', 'Kim', 'Johnson', 'Okafor',
  'Miller', 'Singh', 'Brown', 'Hassan', 'Davis', 'Lopez', 'Martinez', 'Rao',
  'Wilson', 'Kowalski', 'Anderson', 'Mehta', 'Thomas', 'Nguyen', 'Moore', 'Ali',
  'Taylor', 'Fernandez', 'Jackson', 'Ibrahim', 'White', 'Suzuki', 'Harris', 'Das',
  'Clark', 'Morales', 'Lewis', 'Sharma', 'Walker', 'Park', 'Young', 'Nair',
] as const;

const DEPARTMENTS: ReadonlyArray<{
  name: string;
  courses: readonly string[];
}> = [
  {name: 'Computer Science', courses: ['CS-101', 'CS-204', 'CS-318']},
  {name: 'Mathematics', courses: ['MATH-110', 'MATH-221', 'MATH-305']},
  {name: 'Physics', courses: ['PHYS-102', 'PHYS-215', 'PHYS-340']},
  {name: 'Economics', courses: ['ECON-105', 'ECON-212', 'ECON-310']},
  {name: 'Biology', courses: ['BIO-104', 'BIO-208', 'BIO-314']},
  {name: 'History', courses: ['HIST-101', 'HIST-219', 'HIST-302']},
];

const SECTIONS = ['A', 'B', 'C', 'D'] as const;

const STATUS_RANK: Record<AttendanceStatus, number> = {
  Present: 0,
  Excused: 1,
  Late: 2,
  Absent: 3,
};

const ALL_STATUSES: readonly AttendanceStatus[] = ['Present', 'Late', 'Absent', 'Excused'];

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** Fast deterministic PRNG (Mulberry32) so 60k seeds and benchmarks are repeatable. */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildAcademicDates(dayCount: number, endIso: string = '2026-12-18'): Array<{
  iso: string;
  int: number;
}> {
  const result: Array<{iso: string; int: number}> = [];
  const cursor = new Date(`${endIso}T00:00:00Z`);
  while (result.length < dayCount) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const y = cursor.getUTCFullYear();
      const m = cursor.getUTCMonth() + 1;
      const d = cursor.getUTCDate();
      const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      result.push({iso, int: y * 10000 + m * 100 + d});
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return result.reverse();
}

function isoToDateInt(iso: string): number {
  if (!iso) {
    return 0;
  }
  const num = Number(iso.replace(/-/g, ''));
  return Number.isFinite(num) ? num : 0;
}

/** Neutralizes spreadsheet formula injection for exported CSV values. */
export function csvEscapeCell(value: string | number): string {
  const raw = String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export function buildAttendanceCsv(rows: readonly AttendanceRecord[]): string {
  const header = [
    'Record ID',
    'Student Name',
    'Department',
    'Course',
    'Section',
    'Date',
    'Status',
    'Attendance %',
    'Minutes Late',
    'Days Present',
    'Days Total',
  ].join(',');
  const lines = rows.map((row) =>
    [
      row.id,
      row.studentName,
      row.department,
      row.courseCode,
      row.section,
      row.date,
      row.status,
      row.attendancePct.toFixed(1),
      row.minutesLate,
      row.semesterDaysPresent,
      row.semesterDaysTotal,
    ]
      .map(csvEscapeCell)
      .join(','),
  );
  return [header, ...lines].join('\n');
}

export function createAttendanceStore(
  datasetSize: number = APP_CONFIG.datasetSize,
  maxQueryLength: number = APP_CONFIG.maxQueryLength,
  seedValue: number = 20261226,
): AttendanceStore {
  const start = nowMs();
  const safeSize = Math.max(1, Math.floor(datasetSize));
  const rng = createPrng(seedValue);
  const dates = buildAcademicDates(90);
  const minDate = dates[0].iso;
  const maxDate = dates[dates.length - 1].iso;

  const records = new Array<AttendanceRecord>(safeSize);
  const searchHaystack = new Array<string>(safeSize);
  const idMap = new Map<string, number>();

  const statusLists: Record<AttendanceStatus, number[]> = {
    Present: [],
    Late: [],
    Absent: [],
    Excused: [],
  };
  const departmentLists = new Map<string, number[]>();
  for (const dept of DEPARTMENTS) {
    departmentLists.set(dept.name, []);
  }

  for (let i = 0; i < safeSize; i++) {
    const id = `STU-${String(i + 1).padStart(5, '0')}`;
    const first = FIRST_NAMES[(i * 7 + Math.floor(rng() * FIRST_NAMES.length)) % FIRST_NAMES.length];
    const last = LAST_NAMES[(i * 13 + Math.floor(rng() * LAST_NAMES.length)) % LAST_NAMES.length];
    const studentName = `${first} ${last}`;
    const dept = DEPARTMENTS[Math.floor(rng() * DEPARTMENTS.length)];
    const courseCode = dept.courses[Math.floor(rng() * dept.courses.length)];
    const section = SECTIONS[Math.floor(rng() * SECTIONS.length)];
    const day = dates[Math.floor(rng() * dates.length)];

    const statusRoll = rng();
    let status: AttendanceStatus;
    let minutesLate = 0;
    let attendancePct: number;
    const semesterDaysTotal = 90;

    if (statusRoll < 0.78) {
      status = 'Present';
      attendancePct = 86 + Math.round(rng() * 140) / 10;
    } else if (statusRoll < 0.88) {
      status = 'Late';
      minutesLate = 3 + Math.floor(rng() * 38);
      attendancePct = 74 + Math.round(rng() * 200) / 10;
    } else if (statusRoll < 0.95) {
      status = 'Absent';
      attendancePct = 52 + Math.round(rng() * 320) / 10;
    } else {
      status = 'Excused';
      attendancePct = 78 + Math.round(rng() * 200) / 10;
    }

    const semesterDaysPresent = Math.min(
      semesterDaysTotal,
      Math.max(0, Math.round((attendancePct / 100) * semesterDaysTotal)),
    );

    const record: AttendanceRecord = {
      id,
      studentName,
      department: dept.name,
      courseCode,
      section,
      date: day.iso,
      dateInt: day.int,
      status,
      statusRank: STATUS_RANK[status],
      attendancePct: Math.min(100, attendancePct),
      minutesLate,
      semesterDaysPresent,
      semesterDaysTotal,
    };

    records[i] = record;
    searchHaystack[i] =
      `${id} ${studentName} ${dept.name} ${courseCode} section ${section} ${status}`.toLowerCase();
    idMap.set(id, i);
    statusLists[status].push(i);
    departmentLists.get(dept.name)?.push(i);
  }

  const byStatus: Record<AttendanceStatus, Uint32Array> = {
    Present: Uint32Array.from(statusLists.Present),
    Late: Uint32Array.from(statusLists.Late),
    Absent: Uint32Array.from(statusLists.Absent),
    Excused: Uint32Array.from(statusLists.Excused),
  };

  const byDepartment = new Map<string, Uint32Array>();
  const departmentBuckets: Record<string, number> = {};
  for (const dept of DEPARTMENTS) {
    const arr = Uint32Array.from(departmentLists.get(dept.name) ?? []);
    byDepartment.set(dept.name, arr);
    departmentBuckets[dept.name] = arr.length;
  }

  const allIndices = new Uint32Array(safeSize);
  for (let i = 0; i < safeSize; i++) {
    allIndices[i] = i;
  }

  const seedMs = nowMs() - start;

  return {
    records,
    departments: DEPARTMENTS.map((d) => d.name),
    datasetSize: safeSize,
    minDate,
    maxDate,
    seedMs,
    indexStats: {
      idMapSize: idMap.size,
      statusBuckets: {
        Present: byStatus.Present.length,
        Late: byStatus.Late.length,
        Absent: byStatus.Absent.length,
        Excused: byStatus.Excused.length,
      },
      departmentBuckets,
    },

    getById(id: string): AttendanceRecord | undefined {
      const idx = idMap.get(id.trim().toUpperCase());
      return idx === undefined ? undefined : records[idx];
    },

    query(filters, options) {
      const qStart = nowMs();
      const pageSize = Math.max(1, Math.min(200, options?.pageSize ?? APP_CONFIG.pageSize));
      const sanitizedQuery = sanitizeSingleLine(filters.query, maxQueryLength);
      const tokens = sanitizedQuery ? sanitizedQuery.toLowerCase().split(' ').filter(Boolean) : [];
      const fromInt = isoToDateInt(sanitizeIsoDate(filters.dateFrom));
      const toInt = isoToDateInt(sanitizeIsoDate(filters.dateTo));

      // Pick the smallest pre-indexed candidate bucket before scanning
      let candidates: Uint32Array | number[] = allIndices;
      let checkStatus = filters.status !== 'All';
      let checkDept = filters.department !== 'All';

      if (filters.bookmarksOnly) {
        const bookmarkSet = options?.bookmarks;
        const bookmarkedIndices: number[] = [];
        if (bookmarkSet && bookmarkSet.size > 0) {
          for (const id of bookmarkSet) {
            const idx = idMap.get(id);
            if (idx !== undefined) {
              bookmarkedIndices.push(idx);
            }
          }
        }
        candidates = bookmarkedIndices;
      } else {
        const statusBucket =
          filters.status !== 'All' ? byStatus[filters.status] : undefined;
        const deptBucket =
          filters.department !== 'All' ? byDepartment.get(filters.department) : undefined;

        if (statusBucket && deptBucket) {
          if (statusBucket.length <= deptBucket.length) {
            candidates = statusBucket;
            checkStatus = false;
          } else {
            candidates = deptBucket;
            checkDept = false;
          }
        } else if (statusBucket) {
          candidates = statusBucket;
          checkStatus = false;
        } else if (deptBucket) {
          candidates = deptBucket;
          checkDept = false;
        }
      }

      const matched: number[] = [];
      let present = 0;
      let late = 0;
      let absent = 0;
      let excused = 0;
      let pctSum = 0;

      for (let k = 0; k < candidates.length; k++) {
        const idx = candidates[k];
        const rec = records[idx];
        if (checkStatus && rec.status !== filters.status) {
          continue;
        }
        if (checkDept && rec.department !== filters.department) {
          continue;
        }
        if (fromInt > 0 && rec.dateInt < fromInt) {
          continue;
        }
        if (toInt > 0 && rec.dateInt > toInt) {
          continue;
        }
        if (tokens.length > 0) {
          const hay = searchHaystack[idx];
          let allMatch = true;
          for (let t = 0; t < tokens.length; t++) {
            if (!hay.includes(tokens[t])) {
              allMatch = false;
              break;
            }
          }
          if (!allMatch) {
            continue;
          }
        }
        matched.push(idx);
        pctSum += rec.attendancePct;
        if (rec.status === 'Present') {
          present++;
        } else if (rec.status === 'Late') {
          late++;
        } else if (rec.status === 'Absent') {
          absent++;
        } else {
          excused++;
        }
      }

      const dir = filters.sortDir === 'asc' ? 1 : -1;
      const sortBy = filters.sortBy;

      // Candidate buckets (allIndices, byStatus, byDepartment) are already in ascending ID order
      if (!(sortBy === 'id' && dir === 1 && !filters.bookmarksOnly)) {
        matched.sort((aIdx, bIdx) => {
          const a = records[aIdx];
          const b = records[bIdx];
          let cmp = 0;
          switch (sortBy) {
            case 'date':
              cmp = a.dateInt - b.dateInt || aIdx - bIdx;
              break;
            case 'studentName':
              cmp =
                a.studentName < b.studentName
                  ? -1
                  : a.studentName > b.studentName
                    ? 1
                    : aIdx - bIdx;
              break;
            case 'id':
              cmp = aIdx - bIdx;
              break;
            case 'attendancePct':
              cmp = a.attendancePct - b.attendancePct || aIdx - bIdx;
              break;
            case 'status':
              cmp = a.statusRank - b.statusRank || aIdx - bIdx;
              break;
          }
          return cmp * dir;
        });
      }

      const total = matched.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, Math.floor(filters.page) || 1), totalPages);
      const startOffset = (page - 1) * pageSize;
      const endOffset = Math.min(total, startOffset + pageSize);
      const rows = new Array<AttendanceRecord>(Math.max(0, endOffset - startOffset));
      for (let i = startOffset; i < endOffset; i++) {
        rows[i - startOffset] = records[matched[i]];
      }

      return {
        rows,
        total,
        page,
        totalPages,
        pageSize,
        queryMs: nowMs() - qStart,
        sanitizedQuery,
        summary: {
          present,
          late,
          absent,
          excused,
          avgAttendance: total > 0 ? Math.round((pctSum / total) * 10) / 10 : 0,
        },
      };
    },
  };
}

export {ALL_STATUSES, DEPARTMENTS};
