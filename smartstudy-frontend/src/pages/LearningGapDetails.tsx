import { useMemo, useState } from 'react';
import {
  Users,
  BarChart3,
  BookOpen,
  ChevronRight,
  ChevronDown,
  Search,
  Info,
  UserRound,
  AlertTriangle,
  Star,
} from 'lucide-react';

type Props = {
  subject: string;
  students?: any[];
  onBack: () => void;
};

export default function LearningGapDetails({ subject, students = [], onBack }: Props) {
  const [academicYear, setAcademicYear] = useState('2025–2026');
  const [selectedClass, setSelectedClass] = useState('All Classes');
  const [selectedSection, setSelectedSection] = useState('All Sections');
  const [selectedAssessment, setSelectedAssessment] = useState('Latest Assessment');
  const [scoreRangeFilter, setScoreRangeFilter] = useState('Below 40% (0 – 40%)');
  const [searchQuery, setSearchQuery] = useState('');

  // Extract all student scores for this subject
  const studentSubjectScores = useMemo(() => {
    return students.map((student) => {
      const matchingSub = (student.recentSubmissions || []).find(
        (s: any) => s.subject === subject,
      ) || student.recentSubmissions?.[0];

      let score = student.avgPercentage;
      if (matchingSub && matchingSub.score !== null) {
        const max = Number(matchingSub.maxScore || 40);
        score = max > 0 ? Math.round((Number(matchingSub.score) / max) * 100) : 0;
      }

      const gaps: string[] = [];
      if (Array.isArray(student.knowledgeGaps)) gaps.push(...student.knowledgeGaps);
      if (matchingSub?.aiEvaluation?.knowledgeGaps && Array.isArray(matchingSub.aiEvaluation.knowledgeGaps)) {
        gaps.push(...matchingSub.aiEvaluation.knowledgeGaps);
      }

      return {
        id: student.id,
        name: student.name,
        rollNumber: student.rollNumber || '—',
        admissionNo: student.admissionNo || '—',
        score: score ?? 0,
        weakTopics: Array.from(new Set(gaps)),
      };
    });
  }, [students, subject]);

  // Dynamic 5 KPI Score Ranges
  const kpis = useMemo(() => {
    const scores = studentSubjectScores.map((s) => s.score);
    return {
      below20: scores.filter((s) => s <= 20).length,
      from21to40: scores.filter((s) => s > 20 && s <= 40).length,
      from41to60: scores.filter((s) => s > 40 && s <= 60).length,
      from61to80: scores.filter((s) => s > 60 && s <= 80).length,
      above80: scores.filter((s) => s > 80).length,
    };
  }, [studentSubjectScores]);

  // Dynamic Topic Learning Gaps derived from real student knowledge gaps
  const { topicsData, topicSupportData } = useMemo(() => {
    const topicMap: Record<string, { totalScore: number; studentCount: number; below40Count: number }> = {};

    studentSubjectScores.forEach((st) => {
      st.weakTopics.forEach((topic) => {
        if (!topicMap[topic]) {
          topicMap[topic] = { totalScore: 0, studentCount: 0, below40Count: 0 };
        }
        topicMap[topic].totalScore += st.score;
        topicMap[topic].studentCount += 1;
        if (st.score <= 40) {
          topicMap[topic].below40Count += 1;
        }
      });
    });

    const entries = Object.entries(topicMap);

    const topics = entries.map(([chapter, stats], idx) => {
      const avg = Math.round(stats.totalScore / Math.max(stats.studentCount, 1));
      const coverage = Math.min(100, Math.round((stats.studentCount / Math.max(studentSubjectScores.length, 1)) * 100));
      return {
        id: idx + 1,
        chapter,
        avgScore: `${avg}%`,
        belowCount: `${stats.below40Count} students`,
        coverage: `${coverage}%`,
        coverageWidth: `${coverage}%`,
        scoreColor: avg < 50 ? '#fa514d' : '#319d96',
        barColor: avg < 40 ? '#ef4444' : avg < 60 ? '#f59e0b' : '#22c55e',
        studentCount: stats.studentCount,
        below40Count: stats.below40Count,
      };
    });

    const support = [...topics]
      .sort((a, b) => b.below40Count - a.below40Count)
      .slice(0, 5)
      .map((t, idx) => ({
        id: idx + 1,
        topic: t.chapter,
        count: `${t.below40Count} students`,
      }));

    return { topicsData: topics, topicSupportData: support };
  }, [studentSubjectScores]);

  // Filter low performance students based on score and filter
  const lowPerformanceStudents = useMemo(() => {
    return studentSubjectScores
      .filter((st) => {
        if (scoreRangeFilter === '0 – 20%') return st.score <= 20;
        if (scoreRangeFilter === '21 – 40%') return st.score > 20 && st.score <= 40;
        return st.score <= 40;
      })
      .map((st) => ({
        id: st.id,
        name: st.name,
        rollNumber: st.rollNumber,
        admissionNo: st.admissionNo,
        score: `${st.score}%`,
        range: st.score <= 20 ? '0 – 20%' : '21 – 40%',
        rangeColor: st.score <= 20 ? '#f87171' : '#fbad72',
        weakTopics: st.weakTopics.length > 0 ? st.weakTopics.join(', ') : 'Foundational concepts',
      }));
  }, [studentSubjectScores, scoreRangeFilter]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lowPerformanceStudents.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q),
    );
  }, [lowPerformanceStudents, searchQuery]);

  return (
    <div className="subject-analytics learning-gap-page">
      {/* Breadcrumb */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#64748b', marginBottom: '12px' }}>
        <span
          onClick={onBack}
          style={{ cursor: 'pointer', color: '#0f766e', fontWeight: 500 }}
        >
          Student Analytics
        </span>
        <ChevronRight size={14} />
        <span
          onClick={onBack}
          style={{ cursor: 'pointer', color: '#0f766e', fontWeight: 500 }}
        >
          Subject-wise Analytics
        </span>
        <ChevronRight size={14} />
        <span style={{ color: '#0f172a', fontWeight: 600 }}>Learning Gap Details</span>
      </div>

      {/* Header Container */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '24px', marginBottom: '20px' }}>
        <div style={{ flexShrink: 0 }}>
          <h1 style={{ fontSize: '24px', fontWeight: 700, color: '#0f172a', margin: 0 }}>Learning Gap Details</h1>
          <p style={{ color: '#475569', fontSize: '13px', margin: '4px 0 0 0' }}>
            {subject} · Live diagnostic analysis from evaluated student answer sheets
          </p>
        </div>

        {/* Filters Group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
          <label className="analytics-filter" style={{ margin: 0 }}>
            <span>Academic Year</span>
            <div className="analytics-select-wrap">
              <select value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
                <option>2025–2026</option>
                <option>2026–2027</option>
              </select>
              <ChevronDown size={15} />
            </div>
          </label>

          <label className="analytics-filter" style={{ margin: 0 }}>
            <span>Class</span>
            <div className="analytics-select-wrap">
              <select value={selectedClass} onChange={(e) => setSelectedClass(e.target.value)}>
                <option>All Classes</option>
              </select>
              <ChevronDown size={15} />
            </div>
          </label>

          <label className="analytics-filter" style={{ margin: 0 }}>
            <span>Section</span>
            <div className="analytics-select-wrap">
              <select value={selectedSection} onChange={(e) => setSelectedSection(e.target.value)}>
                <option>All Sections</option>
              </select>
              <ChevronDown size={15} />
            </div>
          </label>

          <label className="analytics-filter" style={{ margin: 0 }}>
            <span>Subject</span>
            <div className="analytics-select-wrap">
              <select value={subject} disabled>
                <option>{subject}</option>
              </select>
              <ChevronDown size={15} />
            </div>
          </label>

          <label className="analytics-filter" style={{ margin: 0 }}>
            <span>Assessment</span>
            <div className="analytics-select-wrap">
              <select value={selectedAssessment} onChange={(e) => setSelectedAssessment(e.target.value)}>
                <option>Latest Assessment</option>
              </select>
              <ChevronDown size={15} />
            </div>
          </label>
        </div>
      </div>

      {/* 5 KPI Cards */}
      <section className="subject-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: '10px' }}>
        <article className="subject-kpi subject-kpi-red" style={{ padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px' }}>
          <div className="subject-kpi-icon" style={{ background: '#fee2e2', color: '#dc2626', padding: '8px', borderRadius: '6px' }}><AlertTriangle size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '11px', color: '#991b1b', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Students Below 20%</span>
            <strong style={{ fontSize: '18px', color: '#7f1d1d', display: 'block' }}>{kpis.below20}</strong>
            <small style={{ fontSize: '10px', color: '#b91c1c', whiteSpace: 'nowrap' }}>Immediate support</small>
          </div>
        </article>

        <article className="subject-kpi subject-kpi-orange" style={{ padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', background: '#fff7ed', border: '1px solid #ffedd5', borderRadius: '8px' }}>
          <div className="subject-kpi-icon" style={{ background: '#ffedd5', color: '#ea580c', padding: '8px', borderRadius: '6px' }}><UserRound size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '11px', color: '#9a3412', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Students 21% - 40%</span>
            <strong style={{ fontSize: '18px', color: '#7c2d12', display: 'block' }}>{kpis.from21to40}</strong>
            <small style={{ fontSize: '10px', color: '#c2410c', whiteSpace: 'nowrap' }}>Focused practice</small>
          </div>
        </article>

        <article className="subject-kpi subject-kpi-yellow" style={{ padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', background: '#fefce8', border: '1px solid #fef08a', borderRadius: '8px' }}>
          <div className="subject-kpi-icon" style={{ background: '#fef08a', color: '#ca8a04', padding: '8px', borderRadius: '6px' }}><Info size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '11px', color: '#854d0e', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Students 41% - 60%</span>
            <strong style={{ fontSize: '18px', color: '#713f12', display: 'block' }}>{kpis.from41to60}</strong>
            <small style={{ fontSize: '10px', color: '#a16207', whiteSpace: 'nowrap' }}>Moderate support</small>
          </div>
        </article>

        <article className="subject-kpi subject-kpi-purple" style={{ padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', background: '#faf5ff', border: '1px solid #f3e8ff', borderRadius: '8px' }}>
          <div className="subject-kpi-icon" style={{ background: '#f3e8ff', color: '#9333ea', padding: '8px', borderRadius: '6px' }}><BarChart3 size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '11px', color: '#6b21a8', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Students 61% - 80%</span>
            <strong style={{ fontSize: '18px', color: '#581c87', display: 'block' }}>{kpis.from61to80}</strong>
            <small style={{ fontSize: '10px', color: '#9333ea', whiteSpace: 'nowrap' }}>Performing well</small>
          </div>
        </article>

        <article className="subject-kpi subject-kpi-blue" style={{ padding: '10px', display: 'flex', alignItems: 'center', gap: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px' }}>
          <div className="subject-kpi-icon" style={{ background: '#dbeafe', color: '#2563eb', padding: '8px', borderRadius: '6px' }}><Star size={18} /></div>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '11px', color: '#1e40af', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Students 81% - 100%</span>
            <strong style={{ fontSize: '18px', color: '#1e3a8a', display: 'block' }}>{kpis.above80}</strong>
            <small style={{ fontSize: '10px', color: '#2563eb', whiteSpace: 'nowrap' }}>Strong performance</small>
          </div>
        </article>
      </section>

      {/* Two Side-by-Side Panels */}
      <section className="subject-chart-grid" style={{ marginTop: '20px' }}>
        <article className="subject-panel" style={{ overflowX: 'hidden' }}>
          <div className="subject-panel-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <BookOpen size={20} />
              <div>
                <h2>Topic-wise Learning Gaps</h2>
                <p>Average score and number of students below 40% for each topic in {subject}.</p>
              </div>
            </div>
          </div>

          <div style={{ marginTop: '12px', width: '100%', overflowX: 'hidden' }}>
            <table className="subject-student-table" style={{ width: '100%', tableLayout: 'auto' }}>
              <thead>
                <tr>
                  <th style={{ padding: '8px 6px', fontSize: '11px', width: '30px' }}>#</th>
                  <th style={{ padding: '8px 8px', fontSize: '11px' }}>Chapter / Topic</th>
                  <th style={{ padding: '8px 6px', fontSize: '11px', textAlign: 'center' }}>Average Score</th>
                  <th style={{ padding: '8px 6px', fontSize: '11px', textAlign: 'center' }}>Students Below 40%</th>
                  <th style={{ padding: '8px 8px', fontSize: '11px' }}>Topic Coverage</th>
                  <th style={{ padding: '8px 4px', fontSize: '11px', width: '30px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {topicsData.map((t) => (
                  <tr key={t.id}>
                    <td style={{ padding: '10px 6px', fontSize: '12px' }}>{t.id}</td>
                    <td style={{ padding: '10px 8px', fontSize: '12px', whiteSpace: 'nowrap' }}><strong>{t.chapter}</strong></td>
                    <td style={{ padding: '10px 6px', textAlign: 'center' }}>
                      <span style={{ padding: '3px 8px', borderRadius: '4px', background: `${t.scoreColor}15`, color: t.scoreColor, fontWeight: 700, fontSize: '11px', display: 'inline-block' }}>
                        {t.avgScore}
                      </span>
                    </td>
                    <td style={{ padding: '10px 6px', fontSize: '12px', textAlign: 'center', whiteSpace: 'nowrap' }}>{t.belowCount}</td>
                    <td style={{ padding: '10px 8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ width: '70px', height: '6px', background: '#f1f5f9', borderRadius: '3px', overflow: 'hidden', flexShrink: 0 }}>
                          <div style={{ width: t.coverageWidth, height: '100%', background: t.barColor }} />
                        </div>
                        <span style={{ fontSize: '12px', fontWeight: 600, color: '#334155', minWidth: '32px' }}>{t.coverage}</span>
                      </div>
                    </td>
                    <td style={{ padding: '10px 4px', textAlign: 'center' }}><ChevronRight size={16} color="#94a3b8" /></td>
                  </tr>
                ))}
                {topicsData.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                      No topic learning gaps identified yet for {subject}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>

        <article className="subject-panel" style={{ overflowX: 'hidden' }}>
          <div className="subject-panel-heading">
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <Users size={20} />
              <div>
                <h2>Students Needing Support by Topic</h2>
                <p>Top topics with highest number of students below 40%.</p>
              </div>
            </div>
          </div>

          <div style={{ marginTop: '12px', width: '100%', overflowX: 'hidden' }}>
            <table className="subject-student-table" style={{ width: '100%', tableLayout: 'auto' }}>
              <thead>
                <tr>
                  <th style={{ padding: '8px 8px', fontSize: '11px', width: '30px' }}>#</th>
                  <th style={{ padding: '8px 12px', fontSize: '11px' }}>Topic</th>
                  <th style={{ padding: '8px 12px', fontSize: '11px' }}>Number of Students</th>
                  <th style={{ padding: '8px 6px', fontSize: '11px', width: '30px', textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {topicSupportData.map((ts) => (
                  <tr key={ts.id}>
                    <td style={{ padding: '12px 8px', fontSize: '12px' }}>{ts.id}</td>
                    <td style={{ padding: '12px 12px', fontSize: '12px', whiteSpace: 'nowrap' }}><strong>{ts.topic}</strong></td>
                    <td style={{ padding: '12px 12px', fontSize: '12px', whiteSpace: 'nowrap' }}>{ts.count}</td>
                    <td style={{ padding: '12px 6px', textAlign: 'center' }}><ChevronRight size={16} color="#94a3b8" /></td>
                  </tr>
                ))}
                {topicSupportData.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                      No support topics identified yet for {subject}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      {/* Bottom Panel: Students with Low Performance */}
      <section className="subject-panel subject-student-panel" style={{ marginTop: '20px' }}>
        <div className="subject-student-heading" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div className="subject-panel-heading">
            <UserRound size={24} />
            <div>
              <h2>Students with Low Performance ({scoreRangeFilter})</h2>
              <p>List of students evaluated in this score range for {subject}.</p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#f8fafc', border: '1px solid #cbd5e1', padding: '6px 12px', borderRadius: '6px' }}>
              <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>Score Range</span>
              <select value={scoreRangeFilter} onChange={(e) => setScoreRangeFilter(e.target.value)} style={{ border: 'none', background: 'transparent', fontWeight: 600, fontSize: '13px', outline: 'none' }}>
                <option>Below 40% (0 – 40%)</option>
                <option>0 – 20%</option>
                <option>21 – 40%</option>
              </select>
            </div>

            <label className="subject-student-search">
              <Search size={16} />
              <input
                value={searchQuery}
                placeholder="Search by student name, roll no. or admission no..."
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
          </div>
        </div>

        <div className="subject-table-wrap">
          <table className="subject-student-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Student Name</th>
                <th>Roll No.</th>
                <th>Admission No.</th>
                <th>Score</th>
                <th>Score Range</th>
                <th>Major Weak Topics (from submission analysis)</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.map((st, idx) => (
                <tr key={st.id}>
                  <td>{idx + 1}</td>
                  <td><strong>{st.name}</strong></td>
                  <td>{st.rollNumber}</td>
                  <td>{st.admissionNo}</td>
                  <td>
                    <span style={{ padding: '3px 8px', borderRadius: '4px', background: '#fee2e2', color: '#dc2626', fontWeight: 700, fontSize: '12px' }}>
                      {st.score}
                    </span>
                  </td>
                  <td>
                    <span style={{ padding: '3px 8px', borderRadius: '4px', background: `${st.rangeColor}20`, color: st.rangeColor, fontWeight: 600, fontSize: '12px' }}>
                      {st.range}
                    </span>
                  </td>
                  <td>{st.weakTopics}</td>
                </tr>
              ))}
              {filteredStudents.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                    No students fall in this score range.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="subject-table-footer" style={{ marginTop: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '13px', color: '#64748b' }}>
            Showing {filteredStudents.length} of {lowPerformanceStudents.length} students ({scoreRangeFilter})
          </span>
          <div className="subject-pagination">
            <button className="active">1</button>
          </div>
        </div>
      </section>
    </div>
  );
}
