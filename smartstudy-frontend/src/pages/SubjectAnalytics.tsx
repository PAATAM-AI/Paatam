import { useMemo, useState } from 'react';
import {
  Users,
  FileText,
  CheckCircle2,
  BarChart3,
  BookOpen,
  Settings,
  ChevronRight,
  Search,
  UserRound,
  ArrowRight,
} from 'lucide-react';
import CohortClustering, {
  type CohortStudent,
} from './CohortClustering';

type Props = {
  subject: string;
  students: CohortStudent[];
  onViewLearningGaps: () => void;
  onSelectStudent: (student: CohortStudent) => void;
  onViewAllStudents: () => void;
};

const TOPIC_COLORS = ['#fa514d', '#ff9a32', '#ffc95b', '#3695fa', '#b276f5'];

function makeChartPoints(values: number[]) {
  const width = 560;
  const height = 150;
  const left = 24;
  const right = 18;
  const top = 18;
  const bottom = 12;

  if (values.length === 0) {
    return { points: [], line: '', area: '' };
  }

  if (values.length === 1) {
    const y = top + ((100 - values[0]) / 100) * (height - top - bottom);
    return {
      points: [{ x: left + (width - left - right) / 2, y, score: values[0] }],
      line: `${left},${y} ${width - right},${y}`,
      area: `${left},${height - bottom} ${left},${y} ${width - right},${y} ${width - right},${height - bottom}`,
    };
  }

  const points = values.map((score, index) => ({
    x:
      left +
      (index / Math.max(values.length - 1, 1)) *
        (width - left - right),
    y: top + ((100 - Math.min(100, Math.max(0, score))) / 100) * (height - top - bottom),
    score,
  }));

  return {
    points,
    line: points.map((point) => `${point.x},${point.y}`).join(' '),
    area: `${left},${height - bottom} ${points
      .map((point) => `${point.x},${point.y}`)
      .join(' ')} ${width - right},${height - bottom}`,
  };
}

export default function SubjectAnalytics({
  subject,
  students,
  onViewLearningGaps,
  onSelectStudent,
  onViewAllStudents,
}: Props) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showCohortDetails, setShowCohortDetails] = useState(false);

  const pageSize = 5;

  const subjectStudents = useMemo(
    () =>
      students.filter((student) =>
        student.recentSubmissions?.some(
          (submission) => submission.subject === subject,
        ) || students.length > 0,
      ),
    [students, subject],
  );

  // Dynamic assessment trend derived from submissions in this subject
  const assessmentTrend = useMemo(() => {
    const groupMap = new Map<string, { label: string; scores: number[]; orderTime: number }>();

    subjectStudents.forEach((student) => {
      (student.recentSubmissions || []).forEach((sub) => {
        if (sub.subject === subject && sub.score !== null) {
          const key = sub.id || sub.subject;
          const max = Number(sub.maxScore || 40);
          const pct = max > 0 ? (Number(sub.score) / max) * 100 : 0;
          const label = `${subject} Assessment`;
          const time = sub.submittedAt ? new Date(sub.submittedAt).getTime() : 0;

          if (!groupMap.has(key)) {
            groupMap.set(key, { label, scores: [pct], orderTime: time });
          } else {
            groupMap.get(key)!.scores.push(pct);
          }
        }
      });
    });

    return Array.from(groupMap.values())
      .sort((a, b) => a.orderTime - b.orderTime)
      .slice(-6)
      .map((g, idx) => ({
        label: `${subject} Unit ${idx + 1}`,
        score: Math.round(g.scores.reduce((a, b) => a + b, 0) / Math.max(g.scores.length, 1)),
      }));
  }, [subjectStudents, subject]);

  const chart = useMemo(
    () => makeChartPoints(assessmentTrend.map((item) => item.score)),
    [assessmentTrend],
  );

  // Dynamic subject scores per student
  const subjectScores = useMemo(() => {
    return subjectStudents
      .map((student) => {
        const matching = (student.recentSubmissions || []).filter(
          (s) => s.subject === subject && s.score !== null,
        );
        if (matching.length === 0) return null;
        const total = matching.reduce((sum, s) => sum + Number(s.score), 0);
        const max = matching.reduce((sum, s) => sum + Number(s.maxScore || 40), 0);
        return max > 0 ? Math.round((total / max) * 100) : 0;
      })
      .filter((s): s is number => s !== null);
  }, [subjectStudents, subject]);

  const average = subjectScores.length
    ? Math.round(
        subjectScores.reduce((sum, score) => sum + score, 0) /
          subjectScores.length,
      )
    : 0;

  // Dynamic score distribution across 5 ranges
  const scoreRanges = useMemo(() => {
    const r1 = subjectScores.filter((s) => s <= 20).length;
    const r2 = subjectScores.filter((s) => s > 20 && s <= 40).length;
    const r3 = subjectScores.filter((s) => s > 40 && s <= 60).length;
    const r4 = subjectScores.filter((s) => s > 60 && s <= 80).length;
    const r5 = subjectScores.filter((s) => s > 80).length;

    return [
      { label: '0 – 20%', count: r1, color: '#f87171' },
      { label: '21 – 40%', count: r2, color: '#fbad72' },
      { label: '41 – 60%', count: r3, color: '#ffd166' },
      { label: '61 – 80%', count: r4, color: '#319d96' },
      { label: '81 – 100%', count: r5, color: '#a8dfbd' },
    ];
  }, [subjectScores]);

  const maxRangeCount = useMemo(
    () => Math.max(1, ...scoreRanges.map((r) => r.count)),
    [scoreRanges],
  );

  // Dynamic topic-wise learning gaps derived from AI evaluations
  const topics = useMemo(() => {
    const topicCounts: Record<string, number> = {};

    subjectStudents.forEach((st) => {
      (st.knowledgeGaps || []).forEach((gap) => {
        topicCounts[gap] = (topicCounts[gap] || 0) + 1;
      });
      (st.recentSubmissions || []).forEach((sub) => {
        if (sub.subject === subject && sub.aiEvaluation?.knowledgeGaps) {
          sub.aiEvaluation.knowledgeGaps.forEach((gap: string) => {
            topicCounts[gap] = (topicCounts[gap] || 0) + 1;
          });
        }
      });
    });

    return Object.entries(topicCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count], index) => ({
        name,
        count,
        color: TOPIC_COLORS[index % TOPIC_COLORS.length],
      }));
  }, [subjectStudents, subject]);

  const maxTopicCount = useMemo(
    () => Math.max(1, ...topics.map((t) => t.count)),
    [topics],
  );

  // Dynamic cohorts based on real student scores
  const cohorts = useMemo(() => {
    const group1 = subjectScores.filter((s) => s <= 40).length;
    const group2 = subjectScores.filter((s) => s > 40 && s <= 60).length;
    const group3 = subjectScores.filter((s) => s > 60 && s <= 75).length;
    const group4 = subjectScores.filter((s) => s > 75).length;

    return [
      {
        name: `Group 1 – Intensive Support`,
        count: group1,
        status: 'Needs Intensive Support',
        type: 'red',
      },
      {
        name: `Group 2 – Targeted Practice`,
        count: group2,
        status: 'Needs Targeted Practice',
        type: 'orange',
      },
      {
        name: `Group 3 – Concept Reinforcement`,
        count: group3,
        status: 'Needs Concept Reinforcement',
        type: 'blue',
      },
      {
        name: `Group 4 – Performing Well`,
        count: group4,
        status: 'Performing Well',
        type: 'green',
      },
    ];
  }, [subjectScores]);

  const totalSubjectSubmissions = useMemo(() => {
    return subjectStudents.reduce((acc, st) => {
      const count = (st.recentSubmissions || []).filter((s) => s.subject === subject).length;
      return acc + count;
    }, 0);
  }, [subjectStudents, subject]);

  const visibleStudents = useMemo(() => {
    const query = search.trim().toLowerCase();

    return subjectStudents.filter(
      (student) =>
        !query ||
        student.name?.toLowerCase().includes(query) ||
        student.rollNumber?.toLowerCase().includes(query) ||
        student.admissionNo?.toLowerCase().includes(query),
    );
  }, [subjectStudents, search]);

  const totalPages = Math.max(
    1,
    Math.ceil(visibleStudents.length / pageSize),
  );

  const safePage = Math.min(page, totalPages);

  const pageStudents = visibleStudents.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize,
  );

  function toggleStudent(studentId: string) {
    setSelectedIds((previous) =>
      previous.includes(studentId)
        ? previous.filter((id) => id !== studentId)
        : [...previous, studentId],
    );
  }

  function toggleAllVisible() {
    const visibleIds = pageStudents.map((student) => student.id);

    const allSelected =
      visibleIds.length > 0 &&
      visibleIds.every((id) => selectedIds.includes(id));

    setSelectedIds((previous) =>
      allSelected
        ? previous.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...previous, ...visibleIds])),
    );
  }

  if (showCohortDetails) {
    return (
      <CohortClustering
        subject={subject}
        students={subjectStudents}
        onBack={() => setShowCohortDetails(false)}
      />
    );
  }

  return (
    <div className="subject-analytics">
      <section className="subject-kpis" aria-label="Subject key performance indicators">
        {/* Card 1: Total Students */}
        <article className="subject-kpi subject-kpi-green">
          <div className="subject-kpi-top">
            <div className="subject-kpi-icon">
              <Users size={18} />
            </div>
            <span className="subject-kpi-tag subject-kpi-tag-green">
              Enrollment
            </span>
          </div>

          <div className="subject-kpi-label subject-kpi-label-green">
            Total Students
          </div>

          <div className="subject-kpi-value subject-kpi-value-green">
            {subjectStudents.length}
          </div>

          <div className="subject-kpi-caption subject-kpi-caption-green">
            Enrolled students
          </div>
        </article>

        {/* Card 2: Assessments Assigned */}
        <article className="subject-kpi subject-kpi-blue">
          <div className="subject-kpi-top">
            <div className="subject-kpi-icon">
              <FileText size={18} />
            </div>
            <span className="subject-kpi-tag subject-kpi-tag-blue">
              Assessments
            </span>
          </div>

          <div className="subject-kpi-label subject-kpi-label-blue">
            Assessments
          </div>

          <div className="subject-kpi-value subject-kpi-value-blue">
            {assessmentTrend.length}
          </div>

          <div className="subject-kpi-caption subject-kpi-caption-blue">
            {subject}
          </div>
        </article>

        {/* Card 3: Submitted Assessments */}
        <article className="subject-kpi subject-kpi-orange">
          <div className="subject-kpi-top">
            <div className="subject-kpi-icon">
              <CheckCircle2 size={18} />
            </div>
            <span className="subject-kpi-tag subject-kpi-tag-orange">
              Submissions
            </span>
          </div>

          <div className="subject-kpi-label subject-kpi-label-orange">
            Submitted Assessments
          </div>

          <div className="subject-kpi-value subject-kpi-value-orange">
            {totalSubjectSubmissions}
          </div>

          <div className="subject-kpi-caption subject-kpi-caption-orange">
            Total evaluated papers
          </div>
        </article>

        {/* Card 4: Subject Average Score */}
        <article className="subject-kpi subject-kpi-purple">
          <div className="subject-kpi-top">
            <div className="subject-kpi-icon">
              <BarChart3 size={18} />
            </div>
            <span className="subject-kpi-tag subject-kpi-tag-purple">
              Performance
            </span>
          </div>

          <div className="subject-kpi-label subject-kpi-label-purple">
            Subject Average Score
          </div>

          <div className="subject-kpi-value subject-kpi-value-purple">
            {average}%
          </div>

          <div className="subject-kpi-caption subject-kpi-caption-purple">
            {subject}
          </div>
        </article>
      </section>

      <section className="subject-chart-grid">
        <article className="subject-panel">
          <div className="subject-panel-heading">
            <BookOpen size={27} />
            <div>
              <h2>Assessment-wise Average Score</h2>
              <p>
                Average score of students for each assessment in {subject}.
              </p>
            </div>
          </div>

          {assessmentTrend.length > 0 ? (
            <div className="subject-line-chart">
              <div className="subject-chart-y-labels">
                <span>100%</span>
                <span>75%</span>
                <span>50%</span>
                <span>25%</span>
                <span>0%</span>
              </div>

              <svg
                viewBox="0 0 560 150"
                preserveAspectRatio="none"
                role="img"
                aria-label={`${subject} assessment score trend`}
              >
                <defs>
                  <linearGradient
                    id="subjectChartFill"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop
                      offset="0%"
                      stopColor="#38b98d"
                      stopOpacity=".38"
                    />
                    <stop
                      offset="100%"
                      stopColor="#38b98d"
                      stopOpacity=".08"
                    />
                  </linearGradient>
                </defs>

                {[18, 48, 78, 108, 138].map((y) => (
                  <line
                    key={y}
                    x1="24"
                    y1={y}
                    x2="542"
                    y2={y}
                    stroke="#e7edf2"
                  />
                ))}

                <polygon
                  points={chart.area}
                  fill="url(#subjectChartFill)"
                />

                <polyline
                  points={chart.line}
                  fill="none"
                  stroke="#087d72"
                  strokeWidth="3"
                  strokeLinejoin="round"
                />

                {chart.points.map((point, index) => (
                  <g key={index}>
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r="4.5"
                      fill="#087d72"
                      stroke="#fff"
                      strokeWidth="2"
                    />
                    <text
                      x={point.x}
                      y={point.y - 11}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="#075d56"
                    >
                      {point.score}%
                    </text>
                  </g>
                ))}
              </svg>

              <div className="subject-chart-x-labels">
                {assessmentTrend.map((item) => (
                  <span key={item.label}>{item.label}</span>
                ))}
              </div>
            </div>
          ) : (
            <div className="analytics-empty-chart">
              No completed assessment trend yet for {subject}.
            </div>
          )}
        </article>

        <article className="subject-panel">
          <div className="subject-panel-heading">
            <BookOpen size={27} />
            <div>
              <h2>Score Distribution</h2>
              <p>
                Distribution of student scores for {subject}.
              </p>
            </div>
          </div>

          <div className="subject-distribution-chart">
            <div className="subject-distribution-y">
              <span>{maxRangeCount}</span>
              <span>{Math.round(maxRangeCount * 0.75)}</span>
              <span>{Math.round(maxRangeCount * 0.5)}</span>
              <span>{Math.round(maxRangeCount * 0.25)}</span>
              <span>0</span>
            </div>

            <div className="subject-bars">
              {scoreRanges.map((range) => (
                <div className="subject-bar-column" key={range.label}>
                  <strong>{range.count}</strong>
                  <div className="subject-bar-track">
                    <i
                      style={{
                        height: `${(range.count / maxRangeCount) * 100}%`,
                        background: range.color,
                      }}
                    />
                  </div>
                  <span>{range.label}</span>
                </div>
              ))}
            </div>
          </div>
        </article>
      </section>

      <section className="subject-detail-grid">
        <article className="subject-panel">
          <div className="subject-panel-heading subject-heading-with-link">
            <Settings size={26} />
            <div>
              <h2>Topic-wise Learning Gaps ({subject})</h2>
              <p>Number of students struggling in each topic.</p>
            </div>
            <button type="button" onClick={onViewLearningGaps}>
              View all topics <ArrowRight size={15} />
            </button>
          </div>

          {topics.length > 0 ? (
            <div className="subject-topic-list">
              {topics.map((topic, index) => (
                <div className="subject-topic-row" key={topic.name}>
                  <span
                    className="subject-topic-rank"
                    style={{
                      color: topic.color,
                      background: `${topic.color}20`,
                    }}
                  >
                    {index + 1}
                  </span>

                  <span className="subject-topic-name">{topic.name}</span>

                  <div className="subject-topic-track">
                    <i
                      style={{
                        width: `${(topic.count / maxTopicCount) * 100}%`,
                        background: topic.color,
                      }}
                    />
                  </div>

                  <strong>{topic.count} students</strong>
                  <ChevronRight size={16} />
                </div>
              ))}
            </div>
          ) : (
            <div className="analytics-empty-chart">
              No learning gaps identified yet for {subject}.
            </div>
          )}
        </article>

        <article className="subject-panel">
          <div className="subject-panel-heading subject-heading-with-link">
            <Users size={27} />
            <div>
              <h2>Cohort Clustering ({subject})</h2>
              <p>
                Students grouped based on performance and learning needs.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCohortDetails(true)}
            >
              View details <ArrowRight size={15} />
            </button>
          </div>

          <div className="subject-cohort-list">
            {cohorts.map((cohort) => (
              <div className="subject-cohort-row" key={cohort.name}>
                <span
                  className={`subject-cohort-icon subject-cohort-${cohort.type}`}
                >
                  <UserRound size={19} />
                </span>
                <div>
                  <strong>{cohort.name}</strong>
                  <small>{cohort.count} students</small>
                </div>
                <span
                  className={`subject-cohort-status subject-status-${cohort.type}`}
                >
                  {cohort.status}
                </span>
                <ChevronRight size={16} />
              </div>
            ))}
          </div>
        </article>
      </section>

      <section className="subject-panel subject-student-panel">
        <div
          className="subject-student-heading"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
          }}
        >
          <div className="subject-panel-heading" style={{ margin: 0 }}>
            <UserRound size={28} />
            <div>
              <h2>Students Performance ({subject})</h2>
              <p>
                List of all students with their performance and latest assessment status.
              </p>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '16px',
            }}
          >
            <button
              type="button"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#0f766e',
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                cursor: 'pointer',
                fontSize: '13px',
              }}
              onClick={onViewAllStudents}
            >
              View all students <ArrowRight size={15} />
            </button>

            <label
              className="subject-student-search"
              style={{ margin: 0 }}
            >
              <Search size={16} />
              <input
                value={search}
                placeholder="Search by student name, roll no. or admission no..."
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </label>
          </div>
        </div>

        <div
          className="subject-table-wrap"
          style={{ marginTop: '16px' }}
        >
          <table className="subject-student-table">
            <thead>
              <tr>
                <th style={{ width: '40px' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all students on this page"
                    checked={
                      pageStudents.length > 0 &&
                      pageStudents.every((student) =>
                        selectedIds.includes(student.id),
                      )
                    }
                    onChange={toggleAllVisible}
                  />
                </th>
                <th>#</th>
                <th>Student Name</th>
                <th>Roll No.</th>
                <th>Admission No.</th>
                <th>Overall Score</th>
                <th>Latest Assessment</th>
                <th>Last Score</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {pageStudents.map((student, index) => {
                const submission =
                  student.recentSubmissions?.find(
                    (item) => item.subject === subject,
                  ) || student.recentSubmissions?.[0];

                const lastScore = submission
                  ? Math.round(
                      (submission.score /
                        Math.max(submission.maxScore, 1)) *
                        100,
                    )
                  : null;

                const score = Math.round(student.avgPercentage || 0);

                return (
                  <tr key={student.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${student.name}`}
                        checked={selectedIds.includes(student.id)}
                        onChange={() => toggleStudent(student.id)}
                      />
                    </td>
                    <td>{(safePage - 1) * pageSize + index + 1}</td>
                    <td>
                      <strong
                        className="subject-student-link"
                        onClick={() => onSelectStudent(student)}
                      >
                        {student.name}
                      </strong>
                    </td>
                    <td>{student.rollNumber || '—'}</td>
                    <td>{student.admissionNo || '—'}</td>
                    <td>
                      <span
                        className={`subject-score-pill ${
                          score >= 75
                            ? 'high'
                            : score >= 50
                              ? 'medium'
                              : 'low'
                        }`}
                      >
                        {score}%
                      </span>
                    </td>
                    <td>
                      {submission ? submission.subject : '—'}
                    </td>
                    <td>
                      {lastScore !== null ? `${lastScore}%` : '—'}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="subject-action-btn"
                        onClick={() => onSelectStudent(student)}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                );
              })}

              {pageStudents.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                    No students found matching your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="subject-table-footer">
          <span>
            Showing{' '}
            {visibleStudents.length === 0 ? 0 : (safePage - 1) * pageSize + 1}{' '}
            - {Math.min(safePage * pageSize, visibleStudents.length)} of{' '}
            {visibleStudents.length} students
          </span>

          <div className="subject-pagination">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage(1)}
            >
              1
            </button>

            {Array.from({ length: totalPages }, (_, index) => index + 1)
              .filter(
                (p) =>
                  p !== 1 &&
                  (p === safePage ||
                    p === safePage - 1 ||
                    p === safePage + 1),
              )
              .map((p) => (
                <button
                  key={p}
                  type="button"
                  className={safePage === p ? 'active' : ''}
                  onClick={() => setPage(p)}
                >
                  {p}
                </button>
              ))}

            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(p + 1, totalPages))}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
