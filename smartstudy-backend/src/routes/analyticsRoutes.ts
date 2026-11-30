import { Router, Response } from 'express';
import { supabase } from '../db/supabase.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/authMiddleware.js';

const router = Router();

/**
 * Student Analytics data contract (all values come from persisted Supabase rows):
 *
 *  - Roster ........... students (+ classes, section, parents), scoped by branch / academic year / class / section.
 *  - Assessments ...... assignments with status 'dispatched' (drafts are not counted as assigned).
 *  - Submissions ...... submissions (regular + bulk scanned share this table).
 *  - Completed ........ status in {pending_review, approved, evaluated, reviewed, completed} (or legacy null status with a
 *                       score) AND a finite score AND max_score > 0. processing / failed / manual_review are excluded.
 *  - Effective score .. final_score for teacher-approved rows when present, otherwise score.
 *  - Percentage ....... min(100, effectiveScore / max_score * 100). No default denominator is ever invented.
 *  - Averages ......... mean of per-answer-sheet percentages (class, subject, trend) and mean of per-sheet percentages
 *                       per student (student, cohort). One consistent definition everywhere.
 *  - Repeat attempts .. for a verified student + assignment only the latest completed attempt counts.
 *  - Student link ..... only a stored student_id that exists in the students table. Names are never matched here.
 *  - Unlinked ......... completed sheets with no verified student_id: counted at assessment level only.
 */

const COMPLETED_STATUSES = new Set(['pending_review', 'approved', 'evaluated', 'reviewed', 'completed']);
const PAGE_SIZE = 1000;

type Period = 'This Term' | 'This Month' | 'Last 30 Days' | 'This Year' | string;

interface AnalyticsFilters {
  branchId?: string;
  startYear?: number;
  className?: string;
  sectionName?: string;
  subject?: string;
  assessmentId?: string;
  period: Period;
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

  const className = pick('class', 'className');
  const sectionName = pick('section', 'sectionName');
  const subject = pick('subject');
  const assessmentId = pick('assessmentId');
  const startYearRaw = Number(pick('startYear'));

  return {
    branchId: pick('branchId') || req.branchId,
    startYear: Number.isFinite(startYearRaw) && startYearRaw > 0 ? startYearRaw : undefined,
    className: isAll(className) ? undefined : className,
    sectionName: isAll(sectionName) ? undefined : sectionName,
    subject: isAll(subject) ? undefined : subject,
    assessmentId: isAll(assessmentId) ? undefined : assessmentId,
    period: pick('period') || 'This Term'
  };
}

/** Reads every row (Supabase caps a single response at 1000 rows) and surfaces query errors instead of hiding them. */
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

function periodWindowStart(period: Period, now = new Date()): number | null {
  if (period === 'This Month') return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  if (period === 'Last 30 Days') return now.getTime() - 30 * 24 * 60 * 60 * 1000;
  if (period === 'This Year') return Date.UTC(now.getUTCFullYear(), 0, 1);
  // 'This Term': no term boundaries exist in the database, so no date narrowing is applied.
  return null;
}

function parseEvaluation(row: any): any | null {
  if (!row?.ai_evaluation_json) return null;
  try {
    return typeof row.ai_evaluation_json === 'string' ? JSON.parse(row.ai_evaluation_json) : row.ai_evaluation_json;
  } catch {
    return null;
  }
}

function isCompletedStatus(row: any): boolean {
  const status = lower(row.status);
  if (!status) return row.score !== null && row.score !== undefined;
  return COMPLETED_STATUSES.has(status);
}

/** Returns the evaluated record's percentage and marks, or null when the row has no valid score/denominator. */
function scoreOf(row: any): { earned: number; max: number; pct: number } | null {
  if (!isCompletedStatus(row)) return null;
  const max = Number(row.max_score);
  if (!Number.isFinite(max) || max <= 0) return null;
  const useFinal = lower(row.status) === 'approved' && row.final_score !== null && row.final_score !== undefined && Number.isFinite(Number(row.final_score));
  const rawEarned = useFinal ? row.final_score : row.score;
  if (rawEarned === null || rawEarned === undefined || rawEarned === '') return null;
  const earned = Number(rawEarned);
  if (!Number.isFinite(earned) || earned < 0) return null;
  const pct = Math.min(100, (earned / max) * 100);
  return { earned: Math.min(earned, max), max, pct };
}

const mean = (values: number[]) => (values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
const round = (value: number | null) => (value === null ? null : Math.round(value));
const timeOf = (value: unknown) => {
  const t = value ? new Date(String(value)).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

async function loadAcademicYears(branchId?: string): Promise<any[]> {
  try {
    return await fetchAll('academic_years', (from, to) => {
      let query = supabase.from('academic_years').select('*').order('start_year', { ascending: false }).range(from, to);
      if (branchId) query = query.eq('branch_id', branchId);
      return query;
    });
  } catch (err: any) {
    console.warn('⚠️ [ANALYTICS] academic_years unavailable:', err?.message || err);
    return [];
  }
}

interface ScopeData {
  classes: any[];
  scopedClasses: any[];
  students: any[];
  allStudentsById: Map<string, any>;
  assignments: any[];
  dispatchedAssignments: any[];
  submissions: any[];
  completed: any[];
  performance: any[];
  superseded: number;
  invalidScoreCount: number;
  unlinked: any[];
  status: { processing: number; failed: number; manualReview: number; completed: number };
  assignmentById: Map<string, any>;
}

async function loadScope(filters: AnalyticsFilters): Promise<ScopeData> {
  const [classRows, studentRows, assignmentRows, submissionRows, academicYears] = await Promise.all([
    fetchAll('classes', (from, to) => {
      let query = supabase.from('classes').select('*, sections:section(*)').order('id').range(from, to);
      if (filters.branchId) query = query.eq('branch_id', filters.branchId);
      return query;
    }),
    fetchAll('students', (from, to) =>
      supabase
        .from('students')
        .select('*, classes(id, name, branch_id), section(id, section_name), parents(name, phone_number)')
        .order('id')
        .range(from, to)
    ),
    fetchAll('assignments', (from, to) => supabase.from('assignments').select('*').order('id').range(from, to)),
    fetchAll('submissions', (from, to) =>
      supabase.from('submissions').select('*').order('submitted_at', { ascending: true }).order('id').range(from, to)
    ),
    loadAcademicYears(filters.branchId)
  ]);

  // Academic year: classes tied to another academic year are excluded; classes without a year stay in scope.
  const yearIds = new Set(
    filters.startYear ? academicYears.filter((y) => Number(y.start_year) === filters.startYear).map((y) => y.id) : []
  );
  const yearFiltered = classRows.filter((c) => !filters.startYear || !c.academic_year_id || yearIds.has(c.academic_year_id));
  const scopedClasses = filters.className
    ? yearFiltered.filter((c) => lower(c.name) === lower(filters.className))
    : yearFiltered;

  const restrictByClass = Boolean(filters.branchId || filters.startYear || filters.className);
  const classIdSet = new Set(scopedClasses.map((c) => c.id));
  const classNameSet = new Set(scopedClasses.map((c) => lower(c.name)));

  let sectionIds: Set<string> | null = null;
  if (filters.sectionName) {
    sectionIds = new Set(
      scopedClasses
        .flatMap((c) => (Array.isArray(c.sections) ? c.sections : []))
        .filter((s: any) => lower(s.section_name || s.name) === lower(filters.sectionName))
        .map((s: any) => s.id)
    );
  }

  const allStudentsById = new Map<string, any>(studentRows.map((st) => [st.id, st]));
  const students = studentRows.filter((st) => {
    if (restrictByClass && !(st.class_id && classIdSet.has(st.class_id))) return false;
    if (filters.sectionName && lower(st.section?.section_name) !== lower(filters.sectionName)) return false;
    return true;
  });
  const scopedStudentIds = new Set(students.map((st) => st.id));

  const assignmentInScope = (a: any): boolean => {
    if (restrictByClass) {
      const byId = a.class_id && classIdSet.has(a.class_id);
      const byName = !a.class_id && a.class_name && classNameSet.has(lower(a.class_name));
      if (!byId && !byName) return false;
    }
    if (filters.sectionName && a.section_id && !(sectionIds && sectionIds.has(a.section_id))) return false;
    if (filters.subject && lower(a.subject) !== lower(filters.subject)) return false;
    if (filters.assessmentId && a.id !== filters.assessmentId) return false;
    return true;
  };

  const windowStart = periodWindowStart(filters.period);
  const assignments = assignmentRows.filter(assignmentInScope);
  const dispatchedAssignments = assignments.filter(
    (a) => lower(a.status || 'dispatched') === 'dispatched' && (windowStart === null || timeOf(a.created_at) >= windowStart)
  );
  const assignmentById = new Map<string, any>(assignmentRows.map((a) => [a.id, a]));

  const seenIds = new Set<string>();
  const submissions = submissionRows.filter((s) => {
    if (!s?.id || seenIds.has(s.id)) return false;
    seenIds.add(s.id);

    const assignment = s.assignment_id ? assignmentById.get(s.assignment_id) : undefined;
    const student = s.student_id ? allStudentsById.get(s.student_id) : undefined;

    if (assignment) {
      if (!assignmentInScope(assignment)) return false;
    } else if (restrictByClass || filters.assessmentId || filters.subject) {
      // Orphan submission: only a verified in-scope student can place it inside a restricted scope.
      if (filters.assessmentId) return false;
      if (!student || !scopedStudentIds.has(student.id)) return false;
      if (filters.subject && lower(s.subject) !== lower(filters.subject)) return false;
    }

    if ((restrictByClass || filters.sectionName) && student && !scopedStudentIds.has(student.id)) return false;
    if (windowStart !== null && timeOf(s.submitted_at) < windowStart) return false;
    return true;
  });

  const status = { processing: 0, failed: 0, manualReview: 0, completed: 0 };
  let invalidScoreCount = 0;
  const completed: any[] = [];
  for (const s of submissions) {
    const st = lower(s.status);
    if (st === 'processing') status.processing++;
    else if (st === 'failed') status.failed++;
    else if (st === 'manual_review') status.manualReview++;
    else if (isCompletedStatus(s)) {
      if (scoreOf(s)) {
        completed.push(s);
        status.completed++;
      } else {
        invalidScoreCount++;
      }
    }
  }

  // Latest attempt per verified student + assignment; unlinked sheets are independent evaluations.
  const latest = new Map<string, any>();
  const performance: any[] = [];
  for (const s of completed) {
    if (s.student_id && scopedStudentIds.has(s.student_id) && s.assignment_id) {
      const key = `${s.student_id}|${s.assignment_id}`;
      const existing = latest.get(key);
      if (!existing || timeOf(s.submitted_at) >= timeOf(existing.submitted_at)) latest.set(key, s);
    } else {
      performance.push(s);
    }
  }
  performance.push(...latest.values());
  const superseded = completed.length - performance.length;
  const unlinked = performance.filter((s) => !(s.student_id && scopedStudentIds.has(s.student_id)));

  return {
    classes: classRows,
    scopedClasses,
    students,
    allStudentsById,
    assignments,
    dispatchedAssignments,
    submissions,
    completed,
    performance,
    superseded,
    invalidScoreCount,
    unlinked,
    status,
    assignmentById
  };
}

function sanitizedFailure(res: Response, label: string, err: any) {
  console.error(`❌ [ANALYTICS] ${label}:`, err?.message || err);
  res.status(500).json({
    success: false,
    errorCode: 'ANALYTICS_QUERY_FAILED',
    message: 'Student analytics could not be loaded from the database. Please retry; if this continues, contact support.'
  });
}

const subjectOf = (row: any, assignmentById: Map<string, any>) =>
  String(assignmentById.get(row.assignment_id)?.subject || row.subject || 'General');

// -------------------------------------------------------------
// Filter options (authorized classes / sections / subjects / assessments / academic years)
// -------------------------------------------------------------
router.get('/analytics/filters', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = (req.query.branchId as string) || req.branchId;
    const [academicYears, classRows, assignmentRows] = await Promise.all([
      loadAcademicYears(branchId),
      fetchAll('classes', (from, to) => {
        let query = supabase.from('classes').select('*, sections:section(*)').order('id').range(from, to);
        if (branchId) query = query.eq('branch_id', branchId);
        return query;
      }),
      fetchAll('assignments', (from, to) => supabase.from('assignments').select('*').order('id').range(from, to))
    ]);

    const yearMap = new Map<number, { startYear: number; endYear: number; isActive: boolean }>();
    for (const y of academicYears) {
      const startYear = Number(y.start_year);
      if (!Number.isFinite(startYear)) continue;
      const current = yearMap.get(startYear);
      yearMap.set(startYear, {
        startYear,
        endYear: Number(y.end_year) || startYear + 1,
        isActive: Boolean(y.is_active) || Boolean(current?.isActive)
      });
    }
    const years = [...yearMap.values()].sort((a, b) => b.startYear - a.startYear);
    const active = years.find((y) => y.isActive) || years[0] || null;

    const classNames = new Set(classRows.map((c) => lower(c.name)));
    const classClassIds = new Set(classRows.map((c) => c.id));
    const sectionsByClass: Record<string, string[]> = {};
    for (const c of classRows) {
      const names = (Array.isArray(c.sections) ? c.sections : [])
        .map((s: any) => String(s.section_name || s.name || '').trim())
        .filter(Boolean);
      const key = String(c.name || '').trim();
      sectionsByClass[key] = Array.from(new Set([...(sectionsByClass[key] || []), ...names])).sort();
    }

    const inBranch = (a: any) =>
      !branchId || (a.class_id && classClassIds.has(a.class_id)) || (!a.class_id && a.class_name && classNames.has(lower(a.class_name)));
    const dispatched = assignmentRows.filter((a) => inBranch(a) && lower(a.status || 'dispatched') === 'dispatched');

    res.json({
      success: true,
      academicYears: years.map((y) => ({ startYear: y.startYear, endYear: y.endYear, label: `${y.startYear}–${y.endYear}`, isActive: y.isActive })),
      activeStartYear: active ? active.startYear : null,
      classes: Object.keys(sectionsByClass).sort().map((name) => ({ name, sections: sectionsByClass[name] })),
      subjects: Array.from(new Set(dispatched.map((a) => String(a.subject || '').trim()).filter(Boolean))).sort(),
      assessments: dispatched.map((a) => ({
        id: a.id,
        title: a.title || 'Assessment',
        subject: a.subject || '',
        className: a.class_name || ''
      }))
    });
  } catch (err: any) {
    sanitizedFailure(res, 'filters', err);
  }
});

// -------------------------------------------------------------
// Overview KPIs, trend, subject breakdown and cohorts
// -------------------------------------------------------------
router.get('/analytics/overview', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const filters = readFilters(req);
    const scope = await loadScope(filters);
    const { performance, assignmentById, students } = scope;

    const scored = performance.map((row) => ({ row, score: scoreOf(row)! }));
    const avgScore = round(mean(scored.map((entry) => entry.score.pct)));

    const gradeDistribution = { A: 0, B: 0, C: 0, D: 0 };
    scored.forEach(({ score }) => {
      if (score.pct >= 80) gradeDistribution.A++;
      else if (score.pct >= 60) gradeDistribution.B++;
      else if (score.pct >= 40) gradeDistribution.C++;
      else gradeDistribution.D++;
    });

    const bySubject = new Map<string, number[]>();
    scored.forEach(({ row, score }) => {
      const subject = subjectOf(row, assignmentById);
      bySubject.set(subject, [...(bySubject.get(subject) || []), score.pct]);
    });
    const subjectPerformance = [...bySubject.entries()]
      .map(([subject, pcts]) => ({ subject, papersEvaluated: pcts.length, avgPercentage: round(mean(pcts)) as number }))
      .sort((a, b) => a.subject.localeCompare(b.subject));

    const byAssessment = new Map<string, { label: string; pcts: number[]; last: number }>();
    scored.forEach(({ row, score }) => {
      const key = row.assignment_id || row.id;
      const assignment = assignmentById.get(row.assignment_id);
      const label = String(assignment?.title || `${subjectOf(row, assignmentById)} assessment`);
      const time = timeOf(row.submitted_at);
      const entry = byAssessment.get(key) || { label, pcts: [], last: 0 };
      entry.pcts.push(score.pct);
      entry.last = Math.max(entry.last, time);
      byAssessment.set(key, entry);
    });
    const trend = [...byAssessment.values()]
      .filter((entry) => entry.last > 0)
      .sort((a, b) => a.last - b.last)
      .slice(-8)
      .map((entry) => ({
        label: entry.label,
        score: round(mean(entry.pcts)) as number,
        date: new Date(entry.last).toISOString(),
        papers: entry.pcts.length
      }));

    // Cohorts use verified roster students only (unlinked sheets never enter individual performance).
    const perStudent = new Map<string, number[]>();
    const rosterIds = new Set(students.map((st) => st.id));
    scored.forEach(({ row, score }) => {
      if (row.student_id && rosterIds.has(row.student_id)) {
        perStudent.set(row.student_id, [...(perStudent.get(row.student_id) || []), score.pct]);
      }
    });
    const studentAverages = [...perStudent.values()].map((pcts) => Math.round(mean(pcts) as number));
    const evaluatedStudents = studentAverages.length;
    const bands = {
      high: studentAverages.filter((v) => v >= 80),
      steady: studentAverages.filter((v) => v >= 60 && v < 80),
      attention: studentAverages.filter((v) => v >= 40 && v < 60),
      risk: studentAverages.filter((v) => v < 40)
    };
    const share = (n: number) => (evaluatedStudents > 0 ? Math.round((n / evaluatedStudents) * 100) : 0);
    const avgOf = (arr: number[]) => (arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
    const cohorts = [
      { title: 'High Performers', students: bands.high.length, percentage: share(bands.high.length), average: avgOf(bands.high), description: 'Consistently scoring above 80%', color: 'purple' },
      { title: 'Steady Learners', students: bands.steady.length, percentage: share(bands.steady.length), average: avgOf(bands.steady), description: 'Performing within expected 60–79% range', color: 'green' },
      { title: 'Needs Attention', students: bands.attention.length, percentage: share(bands.attention.length), average: avgOf(bands.attention), description: 'Scoring between 40–59%, benefit from review', color: 'orange' },
      { title: 'At Risk', students: bands.risk.length, percentage: share(bands.risk.length), average: avgOf(bands.risk), description: 'Scoring below 40%, requires targeted intervention', color: 'red' }
    ];

    const received = scope.submissions.length;
    const resolved = received - scope.status.processing;

    res.json({
      success: true,
      stats: {
        totalStudents: students.length,
        evaluatedStudents,
        evaluatedSheets: performance.length,
        unlinkedEvaluations: scope.unlinked.length,
        totalClasses: scope.scopedClasses.length,
        totalAssignments: scope.dispatchedAssignments.length,
        totalSubmissions: received,
        pendingEvaluations: scope.status.processing,
        failedEvaluations: scope.status.failed,
        manualReviewEvaluations: scope.status.manualReview,
        supersededAttempts: scope.superseded,
        excludedInvalidScores: scope.invalidScoreCount,
        avgScore,
        // Share of resolved (non-processing) submissions that produced a usable score. Not a grading-accuracy measure.
        evaluationCompletionRate: resolved > 0 ? Math.round((scope.status.completed / resolved) * 1000) / 10 : null,
        gradeDistribution,
        subjectPerformance,
        trend,
        cohorts
      },
      scope: {
        branchId: filters.branchId || null,
        classCount: scope.scopedClasses.length,
        period: filters.period,
        termBoundariesConfigured: false,
        periodNote:
          filters.period === 'This Term'
            ? 'Term boundaries are not configured, so this covers the full academic year with no date narrowing.'
            : null,
        generatedAt: new Date().toISOString()
      }
    });
  } catch (err: any) {
    sanitizedFailure(res, 'overview', err);
  }
});

// -------------------------------------------------------------
// Student-level drilldown (verified student_id links only)
// -------------------------------------------------------------
router.get('/analytics/students', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const filters = readFilters(req);
    const scope = await loadScope(filters);

    const byStudent = new Map<string, any[]>();
    for (const row of scope.performance) {
      if (!row.student_id) continue;
      byStudent.set(row.student_id, [...(byStudent.get(row.student_id) || []), row]);
    }

    const studentAnalytics = scope.students.map((student) => {
      const rows = (byStudent.get(student.id) || []).sort((a, b) => timeOf(b.submitted_at) - timeOf(a.submitted_at));
      const pcts = rows.map((row) => scoreOf(row)!.pct);
      const avg = mean(pcts);
      const avgPercentage = avg === null ? 0 : Math.round(avg);
      const knowledgeGaps: string[] = [];
      const excelledAreas: string[] = [];

      const recentSubmissions = rows.map((row) => {
        const evaluation = parseEvaluation(row);
        if (Array.isArray(evaluation?.knowledgeGaps)) knowledgeGaps.push(...evaluation.knowledgeGaps.filter((v: unknown) => typeof v === 'string'));
        if (Array.isArray(evaluation?.excelledAreas)) excelledAreas.push(...evaluation.excelledAreas.filter((v: unknown) => typeof v === 'string'));
        const score = scoreOf(row)!;
        return {
          id: row.id,
          assignmentId: row.assignment_id || '',
          assessmentTitle: scope.assignmentById.get(row.assignment_id)?.title || '',
          subject: subjectOf(row, scope.assignmentById),
          topic: row.topic || row.topic_name || null,
          score: score.earned,
          maxScore: score.max,
          submittedAt: row.submitted_at || '',
          status: row.status || 'evaluated',
          samplePaperUrl: row.sample_paper_url || '',
          feedback: row.final_feedback || row.feedback || evaluation?.feedback || '',
          socraticHint: row.final_hint || row.socratic_hint || evaluation?.socraticHint || '',
          aiEvaluation: evaluation
        };
      });

      return {
        id: student.id,
        name: student.name,
        rollNumber: student.roll_number || 'N/A',
        admissionNo: student.admission_no || 'N/A',
        className: student.classes?.name || '',
        sectionName: student.section?.section_name || '',
        parentName: student.parents?.name || 'N/A',
        parentPhone: student.parents?.phone_number || 'N/A',
        testsTaken: rows.length,
        avgPercentage,
        status: rows.length === 0 ? 'No Tests' : avgPercentage >= 70 ? 'Excelling' : avgPercentage >= 45 ? 'Average' : 'Needs Support',
        knowledgeGaps: Array.from(new Set(knowledgeGaps)).slice(0, 5),
        excelledAreas: Array.from(new Set(excelledAreas)).slice(0, 5),
        recentSubmissions
      };
    });

    res.json({
      success: true,
      students: studentAnalytics,
      meta: {
        unlinkedEvaluations: scope.unlinked.length,
        generatedAt: new Date().toISOString()
      }
    });
  } catch (err: any) {
    sanitizedFailure(res, 'students', err);
  }
});

export default router;
