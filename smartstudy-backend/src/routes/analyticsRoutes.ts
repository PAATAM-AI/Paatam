import { Router, Response } from 'express';
import { supabase } from '../db/supabase.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/authMiddleware.js';

const router = Router();

/**
 * Student Analytics aggregation built directly from persisted evaluated answer sheets
 * (Classes & Sections -> Class -> Subject -> Assessment Paper -> Scanned Answer Sheet -> Saved Evaluation).
 *
 * Key rules:
 * - No mandatory registration in `students` table: uses verified `student_id` when available,
 *   otherwise persisted roll number or student name scoped within `(class, section)`.
 * - Unidentified sheets (no student_id, roll number, or usable name) contribute to assessment-level
 *   metrics only and never fabricate an individual student row.
 * - Excludes `failed`, `processing`, `manual_review`, `error`, and `pending` submissions.
 *   Includes `pending_review` (AI-evaluated awaiting teacher review), `approved`, `evaluated`,
 *   `reviewed`, `completed`, and legacy null-status rows with valid numeric scores.
 * - Never fabricates a denominator (`max_score`) or fake AI accuracy.
 */

const EXCLUDED_STATUSES = new Set(['failed', 'processing', 'manual_review', 'error', 'pending']);
const GENERIC_NAMES = new Set(['', 'student', 'unknown', 'n/a', 'na', 'none', 'null', 'undefined', 'anonymous']);
const PAGE_SIZE = 1000;

interface AnalyticsFilters {
  branchId?: string;
  year?: string;
  className?: string;
  sectionName?: string;
  subject?: string;
  assessmentId?: string;
  period: string;
}

const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();

function readFilters(req: AuthenticatedRequest): AnalyticsFilters {
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const raw = req.query[key];
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
  };
  const isAll = (value?: string) => !value || /^all\b/i.test(value);

  const year = pick('year', 'academicYear');
  const className = pick('class', 'className');
  const sectionName = pick('section', 'sectionName');
  const subject = pick('subject');
  const assessmentId = pick('assessmentId');

  return {
    branchId: pick('branchId') || req.branchId,
    year: isAll(year) ? undefined : year,
    className: isAll(className) ? undefined : className,
    sectionName: isAll(sectionName) ? undefined : sectionName,
    subject: isAll(subject) ? undefined : subject,
    assessmentId: isAll(assessmentId) ? undefined : assessmentId,
    period: pick('period') || 'This Term'
  };
}

async function fetchAll(label: string, build: (from: number, to: number) => any): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${label}: ${error.message}`);
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function fetchOptional(label: string, build: (from: number, to: number) => any): Promise<any[]> {
  try {
    return await fetchAll(label, build);
  } catch (err: any) {
    console.warn(`⚠️ [ANALYTICS] Optional table ${label} unavailable:`, err?.message || err);
    return [];
  }
}

function parseJsonSafe(value: unknown): any | null {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function timeOf(value: unknown): number {
  const t = value ? new Date(String(value)).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
}

function parseStartYear(yearLabel?: string): number | null {
  if (!yearLabel) return null;
  const match = yearLabel.match(/(20\d{2})/);
  return match ? Number(match[1]) : null;
}

function formatAcademicYear(startYear: number): string {
  return `${startYear}–${startYear + 1}`;
}

function deriveYearFromTimestamp(ts: unknown): number | null {
  const t = timeOf(ts);
  if (!t) return null;
  const yr = new Date(t).getUTCFullYear();
  return yr > 2000 ? yr : null;
}

function periodWindowStart(period: string, now = new Date()): number | null {
  if (period === 'This Month') return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  if (period === 'Last 30 Days') return now.getTime() - 30 * 24 * 60 * 60 * 1000;
  if (period === 'This Year') return Date.UTC(now.getUTCFullYear(), 0, 1);
  return null;
}

function extractQuestionsMaxMarks(assignment: any): number | null {
  if (!assignment?.questions_json) return null;
  const parsed = parseJsonSafe(assignment.questions_json);
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const total = parsed.reduce((sum: number, q: any) => {
    const m = Number(q?.marks);
    return sum + (Number.isFinite(m) && m > 0 ? m : 0);
  }, 0);
  return total > 0 ? total : null;
}

function isEligibleCompletedStatus(row: any): boolean {
  const status = lower(row.status);
  if (!status) return row.score !== null && row.score !== undefined;
  return !EXCLUDED_STATUSES.has(status);
}

function resolveEvaluationScore(
  row: any,
  parsedEval: any,
  assignment: any
): { earned: number; max: number; pct: number } | null {
  if (!isEligibleCompletedStatus(row)) return null;

  const candidateMax = [row.max_score, parsedEval?.maxScore, extractQuestionsMaxMarks(assignment)]
    .map((v) => Number(v))
    .find((v) => Number.isFinite(v) && v > 0);
  if (!candidateMax) return null;

  const isApproved = lower(row.status) === 'approved';
  const rawEarned =
    isApproved && row.final_score !== null && row.final_score !== undefined && row.final_score !== ''
      ? row.final_score
      : row.score !== null && row.score !== undefined && row.score !== ''
        ? row.score
        : parsedEval?.score;

  if (rawEarned === null || rawEarned === undefined || rawEarned === '') return null;
  const earnedNum = Number(rawEarned);
  if (!Number.isFinite(earnedNum) || earnedNum < 0) return null;

  const earned = Math.min(earnedNum, candidateMax);
  const pct = Math.min(100, (earned / candidateMax) * 100);
  return { earned, max: candidateMax, pct };
}

function getClassSectionNames(cls: any): string[] {
  const list = Array.isArray(cls?.sections)
    ? cls.sections
    : Array.isArray(cls?.section)
      ? cls.section
      : [];
  const names: string[] = list
    .map((s: any) => String(s?.section_name || s?.name || '').trim())
    .filter(Boolean);
  if (names.length > 0) return Array.from(new Set<string>(names)).sort();
  if (typeof cls?.section === 'string' && cls.section.trim()) {
    return cls.section
      .split(',')
      .map((s: string) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseClassAndSectionFromLabel(label: string): { className: string; sectionName: string } {
  const trimmed = label.trim();
  const match = trimmed.match(/^(.+?)\s*[-–—]\s*(?:section\s*)?([A-Za-z0-9]+)$/i);
  if (match) {
    return { className: match[1].trim(), sectionName: match[2].trim() };
  }
  return { className: trimmed, sectionName: '' };
}

interface EvaluatedRecord {
  submission: any;
  assignment: any | null;
  parsedEval: any | null;
  score: { earned: number; max: number; pct: number };
  className: string;
  sectionName: string;
  subject: string;
  assessmentId: string;
  assessmentTitle: string;
  academicStartYear: number | null;
  submittedTime: number;
  studentKey: string | null;
  studentName: string;
  rollNumber: string;
  admissionNo: string;
  parentName: string;
  parentPhone: string;
}

interface LoadedAnalytics {
  records: EvaluatedRecord[];
  filterOptions: {
    academicYears: string[];
    classes: Array<{ name: string; sections: string[] }>;
    subjects: string[];
    assessments: Array<{ id: string; title: string; subject: string; className: string }>;
  };
}

async function loadEvaluatedAnalytics(filters: AnalyticsFilters): Promise<LoadedAnalytics> {
  const [classRows, assignmentRows, submissionRows, studentRows, academicYearRows] = await Promise.all([
    fetchAll('classes', (from, to) =>
      supabase.from('classes').select('*, sections:section(*), class_subjects(*)').order('name').range(from, to)
    ),
    fetchAll('assignments', (from, to) =>
      supabase.from('assignments').select('*').order('created_at', { ascending: false }).range(from, to)
    ),
    fetchAll('submissions', (from, to) =>
      supabase.from('submissions').select('*').order('submitted_at', { ascending: true }).order('id').range(from, to)
    ),
    fetchOptional('students', (from, to) =>
      supabase
        .from('students')
        .select('id, name, roll_number, admission_no, class_id, section_id, classes(id, name), section(id, section_name), parents(name, phone_number)')
        .order('id')
        .range(from, to)
    ),
    fetchOptional('academic_years', (from, to) =>
      supabase.from('academic_years').select('*').order('start_year', { ascending: false }).range(from, to)
    )
  ]);

  // Respect branch isolation when a branchId is present, while keeping classes created without a branch_id
  // (matching how Classes.tsx creates classes via POST /api/classes with branch_id = null).
  const allowedClasses = filters.branchId
    ? classRows.filter((c) => !c.branch_id || c.branch_id === filters.branchId)
    : classRows;
  const excludedClassIds = new Set(
    filters.branchId
      ? classRows.filter((c) => c.branch_id && c.branch_id !== filters.branchId).map((c) => c.id)
      : []
  );

  const classById = new Map<string, any>();
  const classByName = new Map<string, any>();
  const sectionById = new Map<string, { sectionName: string; classId: string }>();

  for (const cls of allowedClasses) {
    classById.set(cls.id, cls);
    if (cls.name) classByName.set(lower(cls.name), cls);
    const secList = Array.isArray(cls.sections) ? cls.sections : [];
    for (const sec of secList) {
      if (sec?.id) {
        sectionById.set(sec.id, {
          sectionName: String(sec.section_name || sec.name || '').trim(),
          classId: cls.id
        });
      }
    }
  }

  const academicYearById = new Map<string, number>();
  for (const ay of academicYearRows) {
    const startYear = Number(ay.start_year);
    if (ay.id && Number.isFinite(startYear) && startYear > 2000) {
      academicYearById.set(ay.id, startYear);
    }
  }

  const studentById = new Map<string, any>(studentRows.map((st) => [st.id, st]));
  const assignmentById = new Map<string, any>(assignmentRows.map((a) => [a.id, a]));

  // Build normalized evaluated records from all persisted submissions
  const seenSubIds = new Set<string>();
  const allEvaluated: EvaluatedRecord[] = [];

  for (const sub of submissionRows) {
    if (!sub?.id || seenSubIds.has(sub.id)) continue;
    seenSubIds.add(sub.id);

    const assignment = sub.assignment_id ? assignmentById.get(sub.assignment_id) || null : null;
    if (assignment?.class_id && excludedClassIds.has(assignment.class_id)) continue;

    const parsedEval = parseJsonSafe(sub.ai_evaluation_json);
    const score = resolveEvaluationScore(sub, parsedEval, assignment);
    if (!score) continue;

    const linkedStudent = sub.student_id ? studentById.get(sub.student_id) || null : null;

    // Resolve class & section using Classes & Sections relationships first, then assignment/submission metadata
    let clsObj =
      (assignment?.class_id ? classById.get(assignment.class_id) : null) ||
      (linkedStudent?.class_id ? classById.get(linkedStudent.class_id) : null) ||
      null;

    const rawClassLabel = String(
      clsObj?.name || assignment?.class_name || sub.class_name || linkedStudent?.classes?.name || ''
    ).trim();
    const parsedLabel = parseClassAndSectionFromLabel(rawClassLabel);
    if (!clsObj && parsedLabel.className) {
      clsObj = classByName.get(lower(parsedLabel.className)) || null;
    }

    const className = String(clsObj?.name || parsedLabel.className || 'Unassigned Class').trim();

    let sectionName = '';
    if (assignment?.section_id && sectionById.has(assignment.section_id)) {
      sectionName = sectionById.get(assignment.section_id)!.sectionName;
    } else if (linkedStudent?.section?.section_name) {
      sectionName = String(linkedStudent.section.section_name).trim();
    } else if (typeof assignment?.section === 'string' && assignment.section.trim()) {
      sectionName = assignment.section.trim();
    } else if (parsedLabel.sectionName) {
      sectionName = parsedLabel.sectionName;
    } else if (clsObj) {
      const clsSections = getClassSectionNames(clsObj);
      if (clsSections.length === 1) sectionName = clsSections[0];
    }

    const subject = String(assignment?.subject || sub.subject || 'General').trim();
    const assessmentId = String(assignment?.id || sub.assignment_id || sub.id);
    const assessmentTitle = String(assignment?.title || `${subject} Assessment`).trim();

    const academicStartYear =
      (clsObj?.academic_year_id && academicYearById.get(clsObj.academic_year_id)) ||
      deriveYearFromTimestamp(sub.submitted_at) ||
      deriveYearFromTimestamp(assignment?.created_at) ||
      deriveYearFromTimestamp(clsObj?.created_at) ||
      null;

    // Student identity without mandatory registration:
    // 1. Verified student_id
    // 2. Persisted roll number within (class, section)
    // 3. Persisted student_name within (class, section)
    // 4. Null (assessment-level only, never invent a student)
    const rawName = String(linkedStudent?.name || sub.student_name || '').trim();
    const usableName = !GENERIC_NAMES.has(lower(rawName)) ? rawName : '';
    const rollNumber = String(linkedStudent?.roll_number || sub.roll_number || parsedEval?.rollNo || '').trim();
    const admissionNo = String(linkedStudent?.admission_no || '').trim();

    let studentKey: string | null = null;
    if (sub.student_id) {
      studentKey = `id:${sub.student_id}`;
    } else if (rollNumber && !GENERIC_NAMES.has(lower(rollNumber))) {
      studentKey = `roll:${lower(className)}|${lower(sectionName)}|${lower(rollNumber)}`;
    } else if (usableName) {
      studentKey = `name:${lower(className)}|${lower(sectionName)}|${lower(usableName)}`;
    }

    allEvaluated.push({
      submission: sub,
      assignment,
      parsedEval,
      score,
      className,
      sectionName,
      subject,
      assessmentId,
      assessmentTitle,
      academicStartYear,
      submittedTime: timeOf(sub.submitted_at) || timeOf(assignment?.created_at),
      studentKey,
      studentName: usableName || (rollNumber ? `Roll ${rollNumber}` : ''),
      rollNumber: rollNumber || '—',
      admissionNo: admissionNo || '—',
      parentName: String(linkedStudent?.parents?.name || '—'),
      parentPhone: String(linkedStudent?.parents?.phone_number || '—')
    });
  }

  // Build filter options from actual Classes & Sections + evaluated papers
  const sectionsByClass = new Map<string, Set<string>>();
  for (const cls of allowedClasses) {
    const name = String(cls.name || '').trim();
    if (!name) continue;
    if (!sectionsByClass.has(name)) sectionsByClass.set(name, new Set());
    for (const sec of getClassSectionNames(cls)) {
      sectionsByClass.get(name)!.add(sec);
    }
  }
  for (const rec of allEvaluated) {
    if (rec.className && rec.className !== 'Unassigned Class') {
      if (!sectionsByClass.has(rec.className)) sectionsByClass.set(rec.className, new Set());
      if (rec.sectionName) sectionsByClass.get(rec.className)!.add(rec.sectionName);
    }
  }

  const subjectSet = new Set<string>();
  for (const cls of allowedClasses) {
    if (Array.isArray(cls.class_subjects)) {
      for (const cs of cls.class_subjects) {
        if (cs?.name) subjectSet.add(String(cs.name).trim());
      }
    }
  }
  for (const rec of allEvaluated) {
    if (rec.subject) subjectSet.add(rec.subject);
  }

  const assessmentOptionsMap = new Map<string, { id: string; title: string; subject: string; className: string }>();
  for (const rec of allEvaluated) {
    if (!assessmentOptionsMap.has(rec.assessmentId)) {
      assessmentOptionsMap.set(rec.assessmentId, {
        id: rec.assessmentId,
        title: rec.assessmentTitle,
        subject: rec.subject,
        className: rec.className
      });
    }
  }

  const yearSet = new Set<number>();
  for (const ay of academicYearRows) {
    const yr = Number(ay.start_year);
    if (Number.isFinite(yr) && yr > 2000) yearSet.add(yr);
  }
  for (const cls of allowedClasses) {
    const yr = deriveYearFromTimestamp(cls.created_at);
    if (yr) yearSet.add(yr);
  }
  for (const rec of allEvaluated) {
    if (rec.academicStartYear) yearSet.add(rec.academicStartYear);
  }
  if (yearSet.size === 0) yearSet.add(new Date().getUTCFullYear());

  const academicYears = [...yearSet].sort((a, b) => b - a).map(formatAcademicYear);

  // Apply user-selected filters consistently across all metrics
  const requestedStartYear = parseStartYear(filters.year);
  const windowStart = periodWindowStart(filters.period);

  const filtered = allEvaluated.filter((rec) => {
    if (requestedStartYear !== null && rec.academicStartYear !== null && rec.academicStartYear !== requestedStartYear) {
      return false;
    }
    if (filters.className && lower(rec.className) !== lower(filters.className)) return false;
    if (filters.sectionName && lower(rec.sectionName) !== lower(filters.sectionName)) return false;
    if (filters.subject && lower(rec.subject) !== lower(filters.subject)) return false;
    if (filters.assessmentId && rec.assessmentId !== filters.assessmentId) return false;
    if (windowStart !== null && rec.submittedTime > 0 && rec.submittedTime < windowStart) return false;
    return true;
  });

  return {
    records: filtered,
    filterOptions: {
      academicYears,
      classes: [...sectionsByClass.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, secs]) => ({ name, sections: [...secs].sort() })),
      subjects: [...subjectSet].sort(),
      assessments: [...assessmentOptionsMap.values()].sort((a, b) => a.title.localeCompare(b.title))
    }
  };
}

function aggregateStudentsFromRecords(records: EvaluatedRecord[]) {
  const groups = new Map<string, EvaluatedRecord[]>();
  for (const rec of records) {
    if (!rec.studentKey) continue;
    const list = groups.get(rec.studentKey) || [];
    list.push(rec);
    groups.set(rec.studentKey, list);
  }

  return [...groups.entries()]
    .map(([studentKey, studentRecords]) => {
      // Sort newest first for recentSubmissions
      const sorted = [...studentRecords].sort((a, b) => b.submittedTime - a.submittedTime);
      const latestRec = sorted[0];

      // Deduplicate repeated attempts per assignment (latest attempt wins for overall average)
      const latestByAssignment = new Map<string, EvaluatedRecord>();
      for (const rec of sorted) {
        if (!latestByAssignment.has(rec.assessmentId)) {
          latestByAssignment.set(rec.assessmentId, rec);
        }
      }
      const uniqueEvaluations = [...latestByAssignment.values()];
      const avgPercentage =
        uniqueEvaluations.length > 0
          ? Math.round(uniqueEvaluations.reduce((sum, r) => sum + r.score.pct, 0) / uniqueEvaluations.length)
          : 0;

      const knowledgeGaps: string[] = [];
      const excelledAreas: string[] = [];
      for (const rec of uniqueEvaluations) {
        if (Array.isArray(rec.parsedEval?.knowledgeGaps)) {
          knowledgeGaps.push(...rec.parsedEval.knowledgeGaps.filter((v: unknown) => typeof v === 'string' && v.trim()));
        }
        if (Array.isArray(rec.parsedEval?.excelledAreas)) {
          excelledAreas.push(...rec.parsedEval.excelledAreas.filter((v: unknown) => typeof v === 'string' && v.trim()));
        }
      }

      const recentSubmissions = sorted.map((rec) => ({
        id: rec.submission.id,
        assignmentId: rec.assessmentId,
        assessmentTitle: rec.assessmentTitle,
        subject: rec.subject,
        topic: rec.submission.topic || rec.submission.topic_name || null,
        score: rec.score.earned,
        maxScore: rec.score.max,
        submittedAt: rec.submission.submitted_at || '',
        status: rec.submission.status || 'evaluated',
        samplePaperUrl: rec.submission.sample_paper_url || '',
        feedback: rec.submission.final_feedback || rec.submission.feedback || rec.parsedEval?.feedback || '',
        socraticHint: rec.submission.final_hint || rec.submission.socratic_hint || rec.parsedEval?.socraticHint || '',
        aiEvaluation: rec.parsedEval
      }));

      return {
        id: latestRec.submission.student_id || studentKey,
        name: latestRec.studentName,
        rollNumber: latestRec.rollNumber,
        admissionNo: latestRec.admissionNo,
        className: latestRec.className,
        sectionName: latestRec.sectionName || '—',
        parentName: latestRec.parentName,
        parentPhone: latestRec.parentPhone,
        testsTaken: uniqueEvaluations.length,
        avgPercentage,
        status: (
          uniqueEvaluations.length === 0
            ? 'No Tests'
            : avgPercentage >= 70
              ? 'Excelling'
              : avgPercentage >= 45
                ? 'Average'
                : 'Needs Support'
        ) as 'Excelling' | 'Average' | 'Needs Support' | 'No Tests',
        knowledgeGaps: Array.from(new Set(knowledgeGaps)).slice(0, 5),
        excelledAreas: Array.from(new Set(excelledAreas)).slice(0, 5),
        recentSubmissions
      };
    })
    .sort((a, b) => b.avgPercentage - a.avgPercentage || a.name.localeCompare(b.name));
}

const DEMO_STUDENT_PERSONAS: Record<
  string,
  { id: string; name: string; email: string; className: string; sectionName: string }
> = {
  'student-204': {
    id: 'student-204',
    name: 'Nikhil Sharma',
    email: 'student.demo@paatam.in',
    className: 'Class 10',
    sectionName: 'A'
  }
};

function isStudentRequest(req: AuthenticatedRequest): boolean {
  const jwtRole = String(req.user?.role || '').toUpperCase();
  if (jwtRole === 'STUDENT') return true;
  const demoRole = String(req.headers['x-demo-role'] || '').toUpperCase();
  return demoRole === 'STUDENT';
}

function resolveStudentIdentity(req: AuthenticatedRequest): {
  id: string;
  name: string;
  className: string;
  sectionName: string;
} | null {
  // 1. Trusted Supabase JWT identity when authenticated
  if (req.user) {
    const meta = req.user.raw?.user_metadata || {};
    const id = String(meta.student_id || req.user.id || '').trim();
    const name = String(meta.full_name || meta.name || '').trim();
    if (!id && !name) return null;
    return {
      id: id || req.user.id,
      name: name || req.user.email || 'Student',
      className: String(meta.class_name || meta.className || '').trim(),
      sectionName: String(meta.section_name || meta.sectionName || '').trim()
    };
  }

  // 2. Explicit server-allowlisted demo student persona (arbitrary student IDs are rejected)
  const demoPersonaId = String(req.headers['x-demo-persona'] || '').trim();
  const persona = DEMO_STUDENT_PERSONAS[demoPersonaId];
  if (!persona) return null;

  return {
    id: persona.id,
    name: persona.name,
    className: persona.className,
    sectionName: persona.sectionName
  };
}

function sendSanitizedError(res: Response, label: string, err: any) {
  console.error(`❌ [ANALYTICS] ${label}:`, err?.message || err);
  res.status(500).json({
    success: false,
    message: 'Unable to load student analytics from the database. Please try again.'
  });
}

// -------------------------------------------------------------
// Student-Only Individual Performance (logged-in student only)
// -------------------------------------------------------------
router.get('/analytics/me', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const identity = resolveStudentIdentity(req);
    if (!identity) {
      return res.status(401).json({
        success: false,
        message: 'Student identity could not be verified.'
      });
    }

    const filters = readFilters(req);
    const { records } = await loadEvaluatedAnalytics({
      branchId: filters.branchId,
      period: 'This Term'
    });

    const targetId = lower(identity.id);
    const targetName = lower(identity.name);

    const ownRecords = records.filter((rec) => {
      if (rec.submission.student_id && lower(rec.submission.student_id) === targetId) return true;
      if (targetName && rec.studentName && lower(rec.studentName) === targetName) return true;
      return false;
    });

    if (ownRecords.length === 0) {
      return res.json({
        success: true,
        student: {
          id: identity.id,
          name: identity.name,
          rollNumber: '—',
          admissionNo: '—',
          className: identity.className || '—',
          sectionName: identity.sectionName || '—',
          parentName: '—',
          parentPhone: '—',
          testsTaken: 0,
          avgPercentage: 0,
          status: 'No Tests',
          knowledgeGaps: [],
          excelledAreas: [],
          recentSubmissions: []
        }
      });
    }

    const aggregated = aggregateStudentsFromRecords(ownRecords);
    // Merge across classes only if the same verified student identity has multiple records
    const sorted = [...ownRecords].sort((a, b) => b.submittedTime - a.submittedTime);
    const latestRec = sorted[0];
    const latestByAssignment = new Map<string, EvaluatedRecord>();
    for (const rec of sorted) {
      if (!latestByAssignment.has(rec.assessmentId)) {
        latestByAssignment.set(rec.assessmentId, rec);
      }
    }
    const uniqueEvaluations = [...latestByAssignment.values()];
    const avgPercentage = Math.round(
      uniqueEvaluations.reduce((sum, r) => sum + r.score.pct, 0) / uniqueEvaluations.length
    );

    const student = aggregated.length === 1
      ? aggregated[0]
      : {
          id: identity.id,
          name: identity.name,
          rollNumber: latestRec.rollNumber,
          admissionNo: latestRec.admissionNo,
          className: latestRec.className || identity.className || '—',
          sectionName: latestRec.sectionName || identity.sectionName || '—',
          parentName: latestRec.parentName,
          parentPhone: latestRec.parentPhone,
          testsTaken: uniqueEvaluations.length,
          avgPercentage,
          status: avgPercentage >= 70 ? 'Excelling' : avgPercentage >= 45 ? 'Average' : 'Needs Support',
          knowledgeGaps: Array.from(new Set(aggregated.flatMap((a) => a.knowledgeGaps))).slice(0, 5),
          excelledAreas: Array.from(new Set(aggregated.flatMap((a) => a.excelledAreas))).slice(0, 5),
          recentSubmissions: aggregated
            .flatMap((a) => a.recentSubmissions)
            .sort((a, b) => timeOf(b.submittedAt) - timeOf(a.submittedAt))
        };

    res.json({ success: true, student });
  } catch (err: any) {
    sendSanitizedError(res, 'me', err);
  }
});

// -------------------------------------------------------------
// Overall Analytics Dashboard KPIs, Trends, Subjects & Cohorts
// -------------------------------------------------------------
router.get('/analytics/overview', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (isStudentRequest(req)) {
      return res.status(403).json({
        success: false,
        message: 'Student accounts can only access their own individual performance.'
      });
    }
    const filters = readFilters(req);
    const { records, filterOptions } = await loadEvaluatedAnalytics(filters);

    const evaluatedStudentsList = aggregateStudentsFromRecords(records);
    const totalStudents = evaluatedStudentsList.length;
    const distinctAssessments = new Set(records.map((r) => r.assessmentId));
    const distinctClasses = new Set(records.map((r) => r.className).filter(Boolean));
    const totalAssignments = distinctAssessments.size;
    const totalSubmissions = records.length;

    const avgScore =
      records.length > 0
        ? Math.round(records.reduce((sum, r) => sum + r.score.pct, 0) / records.length)
        : null;

    const gradeDistribution = { A: 0, B: 0, C: 0, D: 0 };
    for (const rec of records) {
      if (rec.score.pct >= 80) gradeDistribution.A++;
      else if (rec.score.pct >= 60) gradeDistribution.B++;
      else if (rec.score.pct >= 40) gradeDistribution.C++;
      else gradeDistribution.D++;
    }

    // Subject-wise average score
    const subjectMap = new Map<string, number[]>();
    for (const rec of records) {
      const list = subjectMap.get(rec.subject) || [];
      list.push(rec.score.pct);
      subjectMap.set(rec.subject, list);
    }
    const subjectPerformance = [...subjectMap.entries()]
      .map(([subject, pcts]) => ({
        subject,
        papersEvaluated: pcts.length,
        avgPercentage: Math.round(pcts.reduce((sum, v) => sum + v, 0) / pcts.length)
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject));

    // Chronological assessment trend
    const assessmentMap = new Map<string, { label: string; pcts: number[]; latestTime: number }>();
    for (const rec of records) {
      const existing = assessmentMap.get(rec.assessmentId);
      if (!existing) {
        assessmentMap.set(rec.assessmentId, {
          label: rec.assessmentTitle,
          pcts: [rec.score.pct],
          latestTime: rec.submittedTime
        });
      } else {
        existing.pcts.push(rec.score.pct);
        if (rec.submittedTime > existing.latestTime) existing.latestTime = rec.submittedTime;
      }
    }
    const trend = [...assessmentMap.values()]
      .sort((a, b) => a.latestTime - b.latestTime)
      .slice(-6)
      .map((entry) => ({
        label: entry.label,
        score: Math.round(entry.pcts.reduce((sum, v) => sum + v, 0) / entry.pcts.length)
      }));

    // Cohort clustering from evaluated students
    const studentAvgs = evaluatedStudentsList.map((s) => s.avgPercentage);
    const highPerf = studentAvgs.filter((v) => v >= 80);
    const steady = studentAvgs.filter((v) => v >= 60 && v < 80);
    const attention = studentAvgs.filter((v) => v >= 40 && v < 60);
    const atRisk = studentAvgs.filter((v) => v < 40);

    const calcAvg = (arr: number[]) => (arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
    const calcPct = (count: number) => (totalStudents > 0 ? Math.round((count / totalStudents) * 100) : 0);

    const cohorts = [
      {
        title: 'High Performers',
        students: highPerf.length,
        percentage: calcPct(highPerf.length),
        average: calcAvg(highPerf),
        description: 'Consistently scoring above 80%',
        color: 'purple'
      },
      {
        title: 'Steady Learners',
        students: steady.length,
        percentage: calcPct(steady.length),
        average: calcAvg(steady),
        description: 'Performing within expected 60–79% range',
        color: 'green'
      },
      {
        title: 'Needs Attention',
        students: attention.length,
        percentage: calcPct(attention.length),
        average: calcAvg(attention),
        description: 'Scoring between 40–59%, benefit from review',
        color: 'orange'
      },
      {
        title: 'At Risk',
        students: atRisk.length,
        percentage: calcPct(atRisk.length),
        average: calcAvg(atRisk),
        description: 'Scoring below 40%, requires targeted intervention',
        color: 'red'
      }
    ];

    res.json({
      success: true,
      stats: {
        totalStudents,
        totalClasses: distinctClasses.size,
        totalAssignments,
        totalSubmissions,
        avgScore,
        gradeDistribution,
        subjectPerformance,
        trend,
        cohorts
      },
      filterOptions
    });
  } catch (err: any) {
    sendSanitizedError(res, 'overview', err);
  }
});

// -------------------------------------------------------------
// Student-Specific Analytics Drilldown (from evaluated papers)
// -------------------------------------------------------------
router.get('/analytics/students', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (isStudentRequest(req)) {
      return res.status(403).json({
        success: false,
        message: 'Student accounts can only access their own individual performance.'
      });
    }
    const filters = readFilters(req);
    const { records } = await loadEvaluatedAnalytics(filters);
    const students = aggregateStudentsFromRecords(records);

    res.json({ success: true, students });
  } catch (err: any) {
    sendSanitizedError(res, 'students', err);
  }
});

export default router;
