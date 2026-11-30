import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  FileCheck2,
  CheckCircle2,
  TrendingUp,
  BookOpen,
  Search,
  ChevronDown,
  ChevronRight,
  GraduationCap,
} from 'lucide-react';
import { API_BASE_URL } from '../config/api';
import './Analytics.css';
import SubjectAnalytics from './SubjectAnalytics';
import './SubjectAnalytics.css';
import StudentsList from './StudentsList';
import LearningGapDetails from './LearningGapDetails';
import StudentPerformanceDetails from './StudentPerformanceDetails';

export type GradeDistribution = {
  A: number;
  B: number;
  C: number;
  D: number;
};

export type SubjectPerformance = {
  subject: string;
  papersEvaluated: number;
  avgPercentage: number;
};

export type TrendPoint = {
  label: string;
  score: number;
  date?: string;
  papers?: number;
};

export type CohortData = {
  title: string;
  students: number;
  percentage: number;
  average: number;
  description: string;
  color: string;
};

export type AnalyticsOverview = {
  totalStudents: number;
  evaluatedStudents: number;
  evaluatedSheets: number;
  unlinkedEvaluations: number;
  totalClasses: number;
  totalAssignments: number;
  totalSubmissions: number;
  pendingEvaluations: number;
  failedEvaluations: number;
  manualReviewEvaluations: number;
  avgScore: number | null;
  evaluationCompletionRate: number | null;
  gradeDistribution: GradeDistribution;
  subjectPerformance: SubjectPerformance[];
  trend: TrendPoint[];
  cohorts: CohortData[];
};

export type RecentSubmission = {
  id: string;
  assignmentId?: string;
  subject: string;
  score: number;
  maxScore: number;
  submittedAt: string;
  status?: string;
  samplePaperUrl?: string;
  feedback?: string;
  socraticHint?: string;
  aiEvaluation?: any;
};

export type StudentAnalyticsItem = {
  id: string;
  name: string;
  rollNumber: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  parentName: string;
  parentPhone: string;
  testsTaken: number;
  avgPercentage: number;
  status: 'Excelling' | 'Average' | 'Needs Support' | 'No Tests';
  knowledgeGaps: string[];
  excelledAreas: string[];
  recentSubmissions: RecentSubmission[];
};

const DEFAULT_OVERVIEW: AnalyticsOverview = {
  totalStudents: 0,
  evaluatedStudents: 0,
  evaluatedSheets: 0,
  unlinkedEvaluations: 0,
  totalClasses: 0,
  totalAssignments: 0,
  totalSubmissions: 0,
  pendingEvaluations: 0,
  failedEvaluations: 0,
  manualReviewEvaluations: 0,
  avgScore: null,
  evaluationCompletionRate: null,
  gradeDistribution: { A: 0, B: 0, C: 0, D: 0 },
  subjectPerformance: [],
  trend: [],
  cohorts: [],
};

type FilterOptions = {
  academicYears: Array<{ startYear: number; label: string; isActive: boolean }>;
  activeStartYear: number | null;
  classes: Array<{ name: string; sections: string[] }>;
  subjects: string[];
  assessments: Array<{ id: string; title: string; subject: string; className: string }>;
};

const EMPTY_FILTER_OPTIONS: FilterOptions = {
  academicYears: [],
  activeStartYear: null,
  classes: [],
  subjects: [],
  assessments: [],
};

// Re-fetch when the tab regains focus only if the data is older than this (no polling).
const FOCUS_REFRESH_MIN_AGE_MS = 30_000;

const getStoredBranchId = () => {
  try {
    return localStorage.getItem('paatam_branch_id') || '';
  } catch {
    return '';
  }
};

const formatScore = (score: number | null) =>
  score === null || !Number.isFinite(score) ? '—' : `${Math.round(score)}%`;

function createTrendPoints(trendPoints: TrendPoint[]) {
  const width = 600;
  const height = 190;
  const left = 36;
  const right = 12;
  const top = 14;
  const bottom = 20;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;

  if (!trendPoints || trendPoints.length === 0) {
    return { points: [], line: '', area: '', labels: [] };
  }

  if (trendPoints.length === 1) {
    const y = top + ((100 - Math.min(100, Math.max(0, trendPoints[0].score))) / 100) * chartHeight;
    return {
      points: [
        {
          x: left + chartWidth / 2,
          y,
          value: Math.round(trendPoints[0].score),
          label: trendPoints[0].label,
        },
      ],
      line: `${left},${y} ${width - right},${y}`,
      area: `${left},${height - bottom} ${left},${y} ${width - right},${y} ${width - right},${height - bottom}`,
      labels: [trendPoints[0].label],
    };
  }

  const points = trendPoints.map((item, index) => ({
    x: left + (index / Math.max(trendPoints.length - 1, 1)) * chartWidth,
    y: top + ((100 - Math.min(100, Math.max(0, item.score))) / 100) * chartHeight,
    value: Math.round(item.score),
    label: item.label,
  }));

  return {
    points,
    line: points.map((point) => `${point.x},${point.y}`).join(' '),
    area: `${left},${height - bottom} ${points
      .map((point) => `${point.x},${point.y}`)
      .join(' ')} ${width - right},${height - bottom}`,
    labels: trendPoints.map((t) => t.label),
  };
}

interface AnalyticsProps {
  initialView?: 'analytics' | 'studentsList';
}

export default function Analytics({ initialView = 'analytics' }: AnalyticsProps) {
  const [currentView, setCurrentView] = useState<'analytics' | 'studentsList' | 'learningGaps'>(initialView);

  const [overview, setOverview] = useState<AnalyticsOverview>(DEFAULT_OVERVIEW);
  const [students, setStudents] = useState<StudentAnalyticsItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [periodNote, setPeriodNote] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(EMPTY_FILTER_OPTIONS);
  const [filtersReady, setFiltersReady] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClass, setSelectedClass] = useState('All Classes');
  const [selectedSection, setSelectedSection] = useState('All Sections');
  const [selectedSubject, setSelectedSubject] = useState('All Subjects');
  const [selectedAssessment, setSelectedAssessment] = useState('All Assessments');
  const [selectedPeriod, setSelectedPeriod] = useState('This Term');
  // Empty string = no academic-year filter (used until the configured active year is loaded, or if none is configured).
  const [academicYear, setAcademicYear] = useState('');

  const [selectedStudent, setSelectedStudent] = useState<StudentAnalyticsItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);

  const pageSize = 5;

  const filtersInitialisedRef = useRef(false);

  // Authorized filter options (classes, sections, subjects, assessments, academic years) come from the database.
  useEffect(() => {
    let cancelled = false;

    async function loadFilterOptions() {
      try {
        const params = new URLSearchParams();
        const branchId = getStoredBranchId();
        if (branchId) params.set('branchId', branchId);
        const response = await fetch(`${API_BASE_URL}/api/analytics/filters?${params.toString()}`, { cache: 'no-store' });
        const data: any = await response.json().catch(() => null);
        if (cancelled) return;
        if (response.ok && data?.success) {
          setFilterOptions({
            academicYears: Array.isArray(data.academicYears) ? data.academicYears : [],
            activeStartYear: data.activeStartYear ?? null,
            classes: Array.isArray(data.classes) ? data.classes : [],
            subjects: Array.isArray(data.subjects) ? data.subjects : [],
            assessments: Array.isArray(data.assessments) ? data.assessments : [],
          });
          if (!filtersInitialisedRef.current) {
            setAcademicYear(data.activeStartYear ? String(data.activeStartYear) : '');
          }
        }
      } catch {
        // The main analytics request below reports connectivity problems.
      } finally {
        filtersInitialisedRef.current = true;
        if (!cancelled) setFiltersReady(true);
      }
    }

    void loadFilterOptions();

    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (!filtersReady) return;
    let cancelled = false;

    async function loadAnalytics() {
      setIsLoading(true);
      setLoadError(null);

      try {
        const params = new URLSearchParams({ period: selectedPeriod });
        const branchId = getStoredBranchId();
        if (branchId) params.set('branchId', branchId);
        if (academicYear) params.set('startYear', academicYear);
        if (selectedClass !== 'All Classes') params.set('class', selectedClass);
        if (selectedSection !== 'All Sections') params.set('section', selectedSection);
        if (selectedSubject !== 'All Subjects') params.set('subject', selectedSubject);
        if (selectedAssessment !== 'All Assessments') params.set('assessmentId', selectedAssessment);
        const query = params.toString();

        const [overviewResponse, studentsResponse] = await Promise.all([
          fetch(`${API_BASE_URL}/api/analytics/overview?${query}`, { cache: 'no-store' }),
          fetch(`${API_BASE_URL}/api/analytics/students?${query}`, { cache: 'no-store' }),
        ]);

        const overviewData: any = await overviewResponse.json().catch(() => null);
        const studentsData: any = await studentsResponse.json().catch(() => null);

        if (cancelled) return;

        const overviewOk = overviewResponse.ok && overviewData?.success && overviewData?.stats;
        const studentsOk = studentsResponse.ok && studentsData?.success && Array.isArray(studentsData.students);

        if (!overviewOk || !studentsOk) {
          setLoadError(
            overviewData?.message ||
              studentsData?.message ||
              'Student analytics could not be loaded. Please retry.',
          );
          return;
        }

        setOverview({
          ...DEFAULT_OVERVIEW,
          ...overviewData.stats,
          gradeDistribution: {
            ...DEFAULT_OVERVIEW.gradeDistribution,
            ...overviewData.stats.gradeDistribution,
          },
          subjectPerformance: Array.isArray(overviewData.stats.subjectPerformance)
            ? overviewData.stats.subjectPerformance
            : [],
          trend: Array.isArray(overviewData.stats.trend) ? overviewData.stats.trend : [],
          cohorts: Array.isArray(overviewData.stats.cohorts) ? overviewData.stats.cohorts : [],
        });
        setStudents(studentsData.students);
        setPeriodNote(overviewData.scope?.periodNote || null);
        setLastUpdated(Date.now());
      } catch {
        if (!cancelled) {
          setLoadError('Unable to reach the analytics service. Check your connection and retry.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadAnalytics();

    return () => {
      cancelled = true;
    };
  }, [
    filtersReady,
    academicYear,
    selectedClass,
    selectedSection,
    selectedSubject,
    selectedAssessment,
    selectedPeriod,
    refreshKey,
  ]);

  // Refetch when the user returns to this tab (e.g. after grading elsewhere). Not polling, not a realtime stream.
  useEffect(() => {
    const refreshIfStale = () => {
      if (document.visibilityState === 'hidden' || isLoading) return;
      if (lastUpdated !== null && Date.now() - lastUpdated < FOCUS_REFRESH_MIN_AGE_MS) return;
      setRefreshKey((key) => key + 1);
    };

    window.addEventListener('focus', refreshIfStale);
    document.addEventListener('visibilitychange', refreshIfStale);

    return () => {
      window.removeEventListener('focus', refreshIfStale);
      document.removeEventListener('visibilitychange', refreshIfStale);
    };
  }, [isLoading, lastUpdated]);

  const classOptions = useMemo(
    () => filterOptions.classes.map((item) => item.name),
    [filterOptions.classes],
  );

  const sectionOptions = useMemo(
    () =>
      Array.from(
        new Set(
          filterOptions.classes
            .filter((item) => selectedClass === 'All Classes' || item.name === selectedClass)
            .flatMap((item) => item.sections),
        ),
      ).sort(),
    [filterOptions.classes, selectedClass],
  );

  const subjectOptions = filterOptions.subjects;

  const assessmentOptions = useMemo(
    () =>
      filterOptions.assessments.filter(
        (item) =>
          (selectedSubject === 'All Subjects' || item.subject === selectedSubject) &&
          (selectedClass === 'All Classes' || item.className === selectedClass),
      ),
    [filterOptions.assessments, selectedSubject, selectedClass],
  );

  const filteredStudents = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return students.filter((student) => {
      const matchesSearch =
        !query ||
        student.name?.toLowerCase().includes(query) ||
        student.rollNumber?.toLowerCase().includes(query) ||
        student.admissionNo?.toLowerCase().includes(query);

      const matchesClass =
        selectedClass === 'All Classes' ||
        student.className === selectedClass;

      const matchesSection =
        selectedSection === 'All Sections' ||
        student.sectionName === selectedSection;

      const matchesSubject =
        selectedSubject === 'All Subjects' ||
        student.recentSubmissions.some(
          (submission) => submission.subject === selectedSubject,
        );

      const matchesAssessment =
        selectedAssessment === 'All Assessments' ||
        student.recentSubmissions.some(
          (submission) => submission.assignmentId === selectedAssessment,
        );

      return (
        matchesSearch &&
        matchesClass &&
        matchesSection &&
        matchesSubject &&
        matchesAssessment
      );
    });
  }, [
    students,
    searchTerm,
    selectedClass,
    selectedSection,
    selectedSubject,
    selectedAssessment,
  ]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredStudents.length / pageSize),
  );
  const safePage = Math.min(currentPage, totalPages);

  const paginatedStudents = filteredStudents.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchTerm,
    selectedClass,
    selectedSection,
    selectedSubject,
    selectedAssessment,
    selectedPeriod,
    academicYear,
  ]);

  const trend = useMemo(
    () => createTrendPoints(overview.trend || []),
    [overview.trend],
  );

  const subjectColors = ['purple', 'green', 'orange', 'blue', 'pink'];
  const subjectChartData = useMemo(() => {
    return overview.subjectPerformance.map((subject, index) => ({
      subject: subject.subject,
      score: Math.round(subject.avgPercentage || 0),
      color: subjectColors[index % subjectColors.length],
    }));
  }, [overview.subjectPerformance]);

  const hasData = !isLoading && !loadError;
  const totalStudents = overview.totalStudents;
  const totalAssignments = overview.totalAssignments;
  const totalSubmissions = overview.totalSubmissions;
  const averageScore = overview.avgScore;
  const rosterWithoutLinks =
    hasData && overview.totalStudents === 0 && overview.evaluatedSheets > 0;

  function toggleStudent(studentId: string) {
    setSelectedIds((previous) =>
      previous.includes(studentId)
        ? previous.filter((id) => id !== studentId)
        : [...previous, studentId],
    );
  }

  function toggleAllVisible() {
    const visibleIds = paginatedStudents.map((student) => student.id);
    const allSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedIds.includes(id));

    setSelectedIds((previous) =>
      allSelected
        ? previous.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...previous, ...visibleIds])),
    );
  }

  if (currentView === 'studentsList') {
    return (
      <StudentsList
        students={students}
        onBack={() => setCurrentView('analytics')}
        onSelectStudent={(student) => setSelectedStudent(student as any)}
      />
    );
  }

  if (selectedStudent) {
    return (
      <StudentPerformanceDetails
        student={selectedStudent}
        subject={selectedSubject}
        isClassTeacher={false}
        onNavigateToAnalytics={() => {
          setSelectedStudent(null);
          setSelectedSubject('All Subjects');
          setCurrentView('analytics');
        }}
        onNavigateToSubjectAnalytics={() => {
          setSelectedStudent(null);
          setCurrentView('analytics');
        }}
      />
    );
  }

  if (currentView === 'learningGaps') {
    return (
      <LearningGapDetails
        subject={selectedSubject === 'All Subjects' ? 'Mathematics' : selectedSubject}
        students={filteredStudents}
        onBack={() => setCurrentView('analytics')}
      />
    );
  }

  return (
    <div className="analytics-page">
      {currentView === 'analytics' && (
        <header className="analytics-page-header">
          <div className="analytics-page-heading">
            <h1>Student Analytics</h1>
            <p>
              Overview of student performance for your classes and subjects.
            </p>
          </div>

          <section
            className="analytics-filters"
            aria-label="Analytics filters"
          >
            <label className="analytics-filter">
              <span>Academic Year</span>
              <div className="analytics-select-wrap">
                <select
                  value={academicYear}
                  onChange={(event) => setAcademicYear(event.target.value)}
                >
                  <option value="">All Years</option>
                  {filterOptions.academicYears.map((year) => (
                    <option key={year.startYear} value={String(year.startYear)}>
                      {year.label}
                      {year.isActive ? ' (Active)' : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>

            <label className="analytics-filter">
              <span>Class</span>
              <div className="analytics-select-wrap">
                <select
                  value={selectedClass}
                  onChange={(event) => {
                    setSelectedClass(event.target.value);
                    setSelectedSection('All Sections');
                    setSelectedAssessment('All Assessments');
                  }}
                >
                  <option>All Classes</option>
                  {classOptions.map((className) => (
                    <option key={className}>{className}</option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>

            <label className="analytics-filter">
              <span>Section</span>
              <div className="analytics-select-wrap">
                <select
                  value={selectedSection}
                  onChange={(event) => setSelectedSection(event.target.value)}
                >
                  <option>All Sections</option>
                  {sectionOptions.map((section) => (
                    <option key={section}>{section}</option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>

            <label className="analytics-filter">
              <span>Subject</span>
              <div className="analytics-select-wrap">
                <select
                  value={selectedSubject}
                  onChange={(event) => {
                    setSelectedSubject(event.target.value);
                    setSelectedAssessment('All Assessments');
                  }}
                >
                  <option>All Subjects</option>
                  {subjectOptions.map((subject) => (
                    <option key={subject}>{subject}</option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>

            <label className="analytics-filter">
              <span>Assessment</span>
              <div className="analytics-select-wrap">
                <select
                  value={selectedAssessment}
                  onChange={(event) => setSelectedAssessment(event.target.value)}
                >
                  <option>All Assessments</option>
                  {assessmentOptions.map((assessment) => (
                    <option key={assessment.id} value={assessment.id}>
                      {assessment.title}
                    </option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            </label>

            <label className="analytics-filter">
              <span>Period</span>
              <div className="analytics-select-wrap">
                <select
                  value={selectedPeriod}
                  onChange={(event) => setSelectedPeriod(event.target.value)}
                >
                  <option>This Term</option>
                  <option>This Month</option>
                  <option>Last 30 Days</option>
                  <option>This Year</option>
                </select>
                <ChevronDown size={15} />
              </div>
            </label>
          </section>

          <div className="analytics-refresh-row" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 13, color: '#64748b' }}>
            <button
              type="button"
              className="analytics-view-all"
              onClick={() => setRefreshKey((key) => key + 1)}
              disabled={isLoading}
            >
              {isLoading ? 'Refreshing…' : 'Refresh data'}
            </button>
            {lastUpdated && !loadError && (
              <span>Updated {new Date(lastUpdated).toLocaleTimeString()} · refreshes when you return to this tab</span>
            )}
            {periodNote && selectedPeriod === 'This Term' && <span>{periodNote}</span>}
          </div>
        </header>
      )}

      {loadError && (
        <div className="analytics-empty-chart" role="alert">
          {loadError}{' '}
          <button type="button" className="analytics-view-all" onClick={() => setRefreshKey((key) => key + 1)}>
            Retry
          </button>
        </div>
      )}

      {isLoading && (
        <div className="analytics-loading">
          <span className="analytics-spinner" />
          Loading student analytics…
        </div>
      )}

      {selectedSubject === 'All Subjects' ? (
        <>
          <section
            className="analytics-kpis"
            aria-label="Key performance indicators"
          >
            <article className="analytics-kpi analytics-kpi-green">
              <div className="analytics-kpi-top">
                <div className="analytics-kpi-icon">
                  <Users size={18} />
                </div>
                <span className="analytics-kpi-tag">Enrollment</span>
              </div>
              <div className="analytics-kpi-label">Total Students</div>
              <div className="analytics-kpi-value">
                {hasData ? totalStudents.toLocaleString() : '—'}
              </div>
              <div className="analytics-kpi-caption">
                {hasData && overview.evaluatedStudents > 0
                  ? `Students in roster · ${overview.evaluatedStudents} with evaluated papers`
                  : 'Registered students in this scope'}
              </div>
            </article>

            <article className="analytics-kpi analytics-kpi-blue">
              <div className="analytics-kpi-top">
                <div className="analytics-kpi-icon">
                  <FileCheck2 size={18} />
                </div>
                <span className="analytics-kpi-tag">Assessments</span>
              </div>
              <div className="analytics-kpi-label">Assessments Assigned</div>
              <div className="analytics-kpi-value">
                {hasData ? totalAssignments.toLocaleString() : '—'}
              </div>
              <div className="analytics-kpi-caption">
                {totalAssignments > 0 ? 'Dispatched assessments' : 'No assessments assigned yet'}
              </div>
            </article>

            <article className="analytics-kpi analytics-kpi-orange">
              <div className="analytics-kpi-top">
                <div className="analytics-kpi-icon">
                  <CheckCircle2 size={18} />
                </div>
                <span className="analytics-kpi-tag">Submissions</span>
              </div>
              <div className="analytics-kpi-label">Submitted Assessments</div>
              <div className="analytics-kpi-value">
                {hasData ? totalSubmissions.toLocaleString() : '—'}
              </div>
              <div className="analytics-kpi-caption">
                {hasData
                  ? `${overview.evaluatedSheets} evaluated · ${overview.pendingEvaluations + overview.manualReviewEvaluations} pending/review · ${overview.failedEvaluations} failed`
                  : 'Recorded submissions'}
              </div>
            </article>

            <article className="analytics-kpi analytics-kpi-purple">
              <div className="analytics-kpi-top">
                <div className="analytics-kpi-icon">
                  <TrendingUp size={18} />
                </div>
                <span className="analytics-kpi-tag">Performance</span>
              </div>
              <div className="analytics-kpi-label">Class Average Score</div>
              <div className="analytics-kpi-value">
                {hasData ? formatScore(averageScore) : '—'}
              </div>
              <div className="analytics-kpi-caption">
                {hasData && averageScore !== null
                  ? 'Mean of evaluated answer-sheet percentages'
                  : 'Awaiting completed evaluations'}
              </div>
            </article>
          </section>

          {hasData && overview.evaluatedSheets > 0 && (
            <p style={{ margin: '4px 0 12px', fontSize: 13, color: '#475569' }}>
              {overview.evaluatedSheets} evaluated answer sheet{overview.evaluatedSheets === 1 ? '' : 's'} ·{' '}
              {overview.evaluatedStudents} identified student{overview.evaluatedStudents === 1 ? '' : 's'} ·{' '}
              {overview.unlinkedEvaluations} not linked to a roster student
              {rosterWithoutLinks
                ? '. No registered students exist in this scope, so these sheets count toward assessment-level metrics only.'
                : overview.unlinkedEvaluations > 0
                  ? ' (included in class, subject and trend metrics, excluded from individual student scores).'
                  : '.'}
            </p>
          )}

          <section className="analytics-chart-grid">
            <article className="analytics-panel analytics-trend-panel">
              <div className="analytics-panel-heading">
                <div>
                  <h2>Class Performance Trend</h2>
                  <p>Average score across completed assessments</p>
                </div>
                <span className="analytics-icon-button" title="Assessment trend">
                  <TrendingUp size={18} />
                </span>
              </div>

              <div className="analytics-trend-summary">
                <strong>Latest completed assessments (loaded from the database)</strong>
              </div>

              {trend.points.length > 0 ? (
                <div className="analytics-line-chart">
                  <div className="analytics-y-axis">
                    <span>100%</span>
                    <span>75%</span>
                    <span>50%</span>
                    <span>25%</span>
                    <span>0%</span>
                  </div>

                  <svg
                    className="analytics-trend-svg"
                    viewBox="0 0 600 190"
                    preserveAspectRatio="none"
                    role="img"
                    aria-label="Assessment averages"
                  >
                    <defs>
                      <linearGradient
                        id="analyticsTrendFill"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop offset="0%" stopColor="#36b98b" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#36b98b" stopOpacity="0.06" />
                      </linearGradient>
                    </defs>

                    {[14, 53, 92, 131, 170].map((y) => (
                      <line
                        key={y}
                        x1="36"
                        y1={y}
                        x2="588"
                        y2={y}
                        className="analytics-grid-line"
                      />
                    ))}

                    <polygon points={trend.area} fill="url(#analyticsTrendFill)" />

                    <polyline
                      points={trend.line}
                      fill="none"
                      stroke="#159b78"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {trend.points.map((point, index) => (
                      <g key={`${point.x}-${index}`}>
                        <circle
                          cx={point.x}
                          cy={point.y}
                          r="4.5"
                          fill="#159b78"
                          stroke="#ffffff"
                          strokeWidth="2"
                        />
                        <text
                          x={point.x}
                          y={point.y - 12}
                          textAnchor="middle"
                          fill="#14785f"
                          fontSize="11"
                          fontWeight="700"
                        >
                          {point.value}%
                        </text>
                      </g>
                    ))}
                  </svg>

                  <div className="analytics-x-axis">
                    {trend.labels.map((label, index) => (
                      <span key={`${label}-${index}`}>{label}</span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="analytics-empty-chart">
                  {isLoading ? 'Loading assessment trend…' : loadError ? 'Trend unavailable until the data loads.' : 'No completed evaluations in this scope yet. Evaluated answer sheets appear here after you refresh.'}
                </div>
              )}
            </article>

            <article className="analytics-panel analytics-subject-panel">
              <div className="analytics-panel-heading">
                <div>
                  <h2>Subject-wise Average Score</h2>
                  <p>Performance comparison by subject</p>
                </div>
              </div>

              {subjectChartData.length > 0 ? (
                <>
                  <div className="analytics-subject-bars">
                    {subjectChartData.map((subject) => (
                      <div className="analytics-subject-row" key={subject.subject}>
                        <span className="analytics-subject-name">{subject.subject}</span>
                        <div className="analytics-bar-track">
                          <div
                            className={`analytics-bar-fill analytics-bar-${subject.color}`}
                            style={{
                              width: `${Math.max(0, Math.min(100, subject.score))}%`,
                            }}
                          />
                        </div>
                        <strong>{subject.score}%</strong>
                      </div>
                    ))}
                  </div>

                  <div className="analytics-subject-footer">
                    <BookOpen size={17} />
                    <span>Average across subjects</span>
                    <strong>
                      {Math.round(
                        subjectChartData.reduce(
                          (sum, subject) => sum + subject.score,
                          0,
                        ) / Math.max(subjectChartData.length, 1),
                      )}%
                    </strong>
                  </div>
                </>
              ) : (
                <div className="analytics-empty-chart">
                  {isLoading ? 'Loading subject averages…' : loadError ? 'Subject averages unavailable until the data loads.' : 'No completed evaluations with a subject in this scope yet.'}
                </div>
              )}
            </article>
          </section>

          <section className="analytics-panel analytics-cohort-panel">
            <div className="analytics-panel-heading">
              <div>
                <h2>Cohort Clustering</h2>
                <p>Student groups based on performance patterns</p>
              </div>
            </div>

            {overview.cohorts && overview.cohorts.length > 0 && overview.cohorts.some(c => c.students > 0) ? (
              <div className="analytics-cohort-grid">
                {overview.cohorts.map((cohort) => (
                  <article
                    className={`analytics-cohort-card analytics-cohort-${cohort.color}`}
                    key={cohort.title}
                  >
                    <div className="analytics-cohort-top">
                      <span className="analytics-cohort-icon">
                        <GraduationCap size={20} />
                      </span>
                      <strong>{cohort.percentage}%</strong>
                    </div>
                    <h3>{cohort.title}</h3>
                    <div className="analytics-cohort-count">
                      <strong>{cohort.students}</strong>
                      <span>students</span>
                    </div>
                    <p>{cohort.description}</p>
                    <div className="analytics-cohort-progress">
                      <span style={{ width: `${cohort.average}%` }} />
                    </div>
                    <div className="analytics-cohort-average">
                      <span>Cohort average</span>
                      <strong>{cohort.average}%</strong>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="analytics-empty-chart">
                {isLoading ? 'Loading cohorts…' : loadError ? 'Cohorts unavailable until the data loads.' : 'Cohorts form once registered students have completed evaluations.'}
              </div>
            )}
          </section>

          <section className="analytics-panel analytics-students-panel">
            <div className="analytics-student-list-header">
              <div className="analytics-student-list-title">
                <Users size={24} />
                <div>
                  <h2>
                    Students in{' '}
                    {selectedClass === 'All Classes' ? 'All Classes' : selectedClass}
                    {selectedSection !== 'All Sections' ? ` - Section ${selectedSection}` : ''}
                  </h2>
                  <p>
                    List of all students with their performance and latest
                    assessment status.
                  </p>
                </div>
              </div>

              <button
                type="button"
                className="analytics-view-all"
                onClick={() => setCurrentView('studentsList')}
              >
                View all students <ChevronRight size={15} />
              </button>

              <label className="analytics-student-list-search">
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Search by student name, enrollment no. or admission no..."
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                />
              </label>
            </div>

            <div className="analytics-table-wrap">
              <table className="analytics-student-table analytics-compact-table">
                <thead>
                  <tr>
                    <th className="analytics-checkbox-cell">
                      <input
                        type="checkbox"
                        aria-label="Select all students on this page"
                        checked={
                          paginatedStudents.length > 0 &&
                          paginatedStudents.every((student) =>
                            selectedIds.includes(student.id),
                          )
                        }
                        onChange={toggleAllVisible}
                      />
                    </th>
                    <th>#</th>
                    <th>Student Name</th>
                    <th>Enrollment No.</th>
                    <th>Admission No.</th>
                    <th>Overall Score</th>
                    <th>Latest Assessment</th>
                    <th>Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {paginatedStudents.map((student, index) => {
                    const latestSubmission = student.recentSubmissions?.[0];
                    const score = Math.round(student.avgPercentage || 0);

                    return (
                      <tr key={student.id}>
                        <td className="analytics-checkbox-cell">
                          <input
                            type="checkbox"
                            aria-label={`Select ${student.name}`}
                            checked={selectedIds.includes(student.id)}
                            onChange={() => toggleStudent(student.id)}
                          />
                        </td>

                        <td>
                          {(safePage - 1) * pageSize + index + 1}
                        </td>

                        <td>
                          <strong
                            className="analytics-student-name-link"
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedStudent(student)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setSelectedStudent(student);
                              }
                            }}
                          >
                            {student.name}
                          </strong>
                        </td>

                        <td>{student.rollNumber || '—'}</td>
                        <td>{student.admissionNo || '—'}</td>

                        <td>
                          <span
                            className={`analytics-score-pill ${
                              score >= 75
                                ? 'high'
                                : score >= 50
                                  ? 'medium'
                                  : 'low'
                            }`}
                          >
                            {student.testsTaken > 0 ? `${score}%` : '—'}
                          </span>
                        </td>

                        <td>
                          {latestSubmission ? latestSubmission.subject : '—'}
                        </td>

                        <td>
                          <button
                            type="button"
                            className="analytics-row-action"
                            onClick={() => setSelectedStudent(student)}
                            aria-label={`View individual performance for ${student.name}`}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  {paginatedStudents.length === 0 && (
                    <tr>
                      <td colSpan={8} className="analytics-empty-row">
                        {isLoading
                          ? 'Loading students...'
                          : 'No students match the selected filters or roster.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="analytics-table-footer">
              <div className="analytics-pagination">
                <span>
                  Showing{' '}
                  {filteredStudents.length === 0
                    ? 0
                    : (safePage - 1) * pageSize + 1}
                  {' - '}
                  {Math.min(safePage * pageSize, filteredStudents.length)}{' '}
                  of {filteredStudents.length} students
                </span>

                <div className="analytics-pagination-controls">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(1)}
                    aria-label="First page"
                  >
                    1
                  </button>

                  {Array.from({ length: totalPages }, (_, index) => index + 1)
                    .filter(
                      (page) =>
                        page !== 1 &&
                        (page === safePage ||
                          page === safePage - 1 ||
                          page === safePage + 1),
                    )
                    .map((page) => (
                      <button
                        key={page}
                        type="button"
                        className={safePage === page ? 'active' : ''}
                        onClick={() => setCurrentPage(page)}
                      >
                        {page}
                      </button>
                    ))}

                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() =>
                      setCurrentPage((page) => Math.min(page + 1, totalPages))
                    }
                    aria-label="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          </section>
        </>
      ) : (
        <SubjectAnalytics
          subject={selectedSubject}
          students={filteredStudents}
          onViewLearningGaps={() => setCurrentView('learningGaps')}
          onSelectStudent={(student) => setSelectedStudent(student as any)}
          onViewAllStudents={() => setCurrentView('studentsList')}
        />
      )}
    </div>
  );
}
