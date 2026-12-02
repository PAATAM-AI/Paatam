import { useMemo, useState } from 'react';
import {
  ChevronRight,
  TrendingUp,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  FileText,
  X,
  ClipboardList,
} from 'lucide-react';
import './StudentPerformanceDetails.css';

type Assessment = {
  id: string;
  title: string;
  subject: string;
  subjectId: string;
  type: string;
  dueDate: string;
  submissionDate: string;
  score: number;
  maxScore: number;
  topic: string;
  aiEvaluation?: any;
};

type AnswerAnalysisQuestion = {
  questionNo: number;
  topic: string;
  question: string;
  studentAnswer: string;
  correctAnswer: string;
  missed: string;
  marksObtained: number;
  maxMarks: number;
  status: 'Correct' | 'Partially Correct' | 'Incorrect' | 'Unattempted';
};

type RemedialPlan = {
  id: string;
  topic: string;
  subject: string;
  generatedOn: string;
  content: string;
  format: string;
  questions: number;
  status: 'Generated' | 'Assigned';
};

type Props = {
  subject?: string;
  isClassTeacher?: boolean;
  isStudent?: boolean;
  student?: {
    id?: string;
    name?: string;
    rollNumber?: string;
    admissionNo?: string;
    className?: string;
    sectionName?: string;
    avgPercentage?: number;
    knowledgeGaps?: string[];
    excelledAreas?: string[];
    recentSubmissions?: Array<{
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
    }>;
  };
  onNavigateToAnalytics: () => void;
  onNavigateToSubjectAnalytics: () => void;
};

const questionFormats = [
  'MCQ',
  'One-word Answer',
  'Short Answer',
  'Long Answer',
];

function getGrade(score: number) {
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 50) return 'C';
  if (score >= 35) return 'D';
  return 'F';
}

function getScoreClass(score: number) {
  if (score >= 70) return 'green';
  if (score >= 40) return 'orange';
  return 'red';
}

export default function StudentPerformanceDetails({
  student,
  subject = 'All Subjects',
  isClassTeacher = false,
  isStudent = false,
  onNavigateToAnalytics,
  onNavigateToSubjectAnalytics,
}: Props) {
  const [activeTab, setActiveTab] = useState<
    | 'overview'
    | 'assessments'
    | 'topicPerformance'
    | 'answerAnalysis'
    | 'learningGaps'
    | 'remedialPlan'
  >('overview');

  const [plans, setPlans] = useState<RemedialPlan[]>([]);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedFormat, setSelectedFormat] = useState('MCQ');
  const [questionCount, setQuestionCount] = useState(10);
  const [planError, setPlanError] = useState('');
  const [viewPlan, setViewPlan] = useState<RemedialPlan | null>(null);

  const subjectSpecific = subject !== 'All Subjects';
  const [selectedAnalysisSubject, setSelectedAnalysisSubject] = useState(subjectSpecific ? subject : 'All Subjects');
  const [selectedAnalysisAssessmentId, setSelectedAnalysisAssessmentId] = useState('');
  const [selectedTopicSubject] = useState(subjectSpecific ? subject : 'All Subjects');

  const studentName = student?.name || 'Student';
  const rollNo = student?.rollNumber || '—';
  const admissionNo = student?.admissionNo || '—';
  const className = student?.className || 'Class 10';
  const sectionName = student?.sectionName || 'Section A';

  // Real assessments mapped directly from the student's evaluated submissions
  const assessments: Assessment[] = useMemo(() => {
    const rawSubs = student?.recentSubmissions || [];
    const mapped = rawSubs.map((submission, index) => {
      const subj = submission.subject || 'General';
      return {
        id: submission.id || `sub-${index}`,
        title: `${subj} Assessment`,
        subject: subj,
        subjectId: subj.toUpperCase().replace(/\s+/g, '-'),
        type: 'Assessment',
        dueDate: '—',
        submissionDate: submission.submittedAt
          ? new Date(submission.submittedAt).toLocaleDateString()
          : '—',
        score: Number(submission.score ?? 0),
        maxScore: Number(submission.maxScore || 40),
        topic: subj,
        aiEvaluation: submission.aiEvaluation,
      };
    });

    return subjectSpecific ? mapped.filter((item) => item.subject === subject) : mapped;
  }, [student?.recentSubmissions, subject, subjectSpecific]);

  // Real topic gaps derived from student records & submission AI evaluations
  const availableTopics = useMemo(() => {
    const gaps = new Set<string>();
    (student?.knowledgeGaps || []).forEach((g) => gaps.add(g));
    (student?.recentSubmissions || []).forEach((sub) => {
      if (sub.aiEvaluation?.knowledgeGaps && Array.isArray(sub.aiEvaluation.knowledgeGaps)) {
        sub.aiEvaluation.knowledgeGaps.forEach((g: string) => gaps.add(g));
      }
    });

    if (gaps.size > 0) return Array.from(gaps);
    return subjectSpecific
      ? [`${subject} Core Concepts`]
      : ['General Assessment Concepts'];
  }, [student?.knowledgeGaps, student?.recentSubmissions, subject, subjectSpecific]);

  // Real excelled areas from student evaluation records
  const excelledAreas = useMemo(() => {
    const areas = new Set<string>();
    (student?.excelledAreas || []).forEach((a) => areas.add(a));
    (student?.recentSubmissions || []).forEach((sub) => {
      if (sub.aiEvaluation?.excelledAreas && Array.isArray(sub.aiEvaluation.excelledAreas)) {
        sub.aiEvaluation.excelledAreas.forEach((a: string) => areas.add(a));
      }
    });
    return Array.from(areas);
  }, [student?.excelledAreas, student?.recentSubmissions]);

  // Real subject score breakdown derived from recentSubmissions
  const subjectScores = useMemo(() => {
    const subjMap: Record<string, { totalScore: number; maxScore: number }> = {};
    (student?.recentSubmissions || []).forEach((s) => {
      const subj = s.subject || 'General';
      if (!subjMap[subj]) subjMap[subj] = { totalScore: 0, maxScore: 0 };
      subjMap[subj].totalScore += Number(s.score || 0);
      subjMap[subj].maxScore += Number(s.maxScore || 40);
    });

    return Object.entries(subjMap).map(([subjName, stats]) => {
      const pct = stats.maxScore > 0 ? Math.round((stats.totalScore / stats.maxScore) * 100) : 0;
      return {
        subject: subjName,
        score: pct,
        color: pct >= 70 ? '#34d399' : pct >= 40 ? '#fbbf24' : '#f87171',
      };
    });
  }, [student?.recentSubmissions]);

  // Real topic-wise performance derived from evaluated topics
  const topicPerformanceRows = useMemo(() => {
    const rows: Array<{ subject: string; topic: string; score: number; questions: number; status: 'Strong' | 'Moderate' | 'Needs Support' }> = [];
    const seenTopics = new Set<string>();

    (student?.recentSubmissions || []).forEach((sub) => {
      const subj = sub.subject || 'General';
      const evalJson = sub.aiEvaluation;

      if (evalJson?.questionEvaluations && Array.isArray(evalJson.questionEvaluations)) {
        evalJson.questionEvaluations.forEach((q: any) => {
          const tName = q.benchmarkKey || `${subj} Question ${q.questionNo || 1}`;
          if (!seenTopics.has(tName)) {
            seenTopics.add(tName);
            const earned = Number(q.earnedMarks ?? 0);
            const total = Number(q.marks || 5);
            const pct = total > 0 ? Math.round((earned / total) * 100) : 0;
            rows.push({
              subject: subj,
              topic: tName,
              score: pct,
              questions: 1,
              status: pct >= 70 ? 'Strong' : pct >= 40 ? 'Moderate' : 'Needs Support',
            });
          }
        });
      }

      if (evalJson?.knowledgeGaps && Array.isArray(evalJson.knowledgeGaps)) {
        evalJson.knowledgeGaps.forEach((gap: string) => {
          if (!seenTopics.has(gap)) {
            seenTopics.add(gap);
            rows.push({
              subject: subj,
              topic: gap,
              score: 35,
              questions: 1,
              status: 'Needs Support',
            });
          }
        });
      }

      if (evalJson?.excelledAreas && Array.isArray(evalJson.excelledAreas)) {
        evalJson.excelledAreas.forEach((area: string) => {
          if (!seenTopics.has(area)) {
            seenTopics.add(area);
            rows.push({
              subject: subj,
              topic: area,
              score: 88,
              questions: 1,
              status: 'Strong',
            });
          }
        });
      }
    });

    return subjectSpecific ? rows.filter((r) => r.subject === subject) : rows;
  }, [student?.recentSubmissions, subject, subjectSpecific]);

  const topicPerformanceSummary = useMemo(() => {
    const total = topicPerformanceRows.length;
    const strong = topicPerformanceRows.filter((item) => item.score >= 70).length;
    const moderate = topicPerformanceRows.filter((item) => item.score >= 40 && item.score < 70).length;
    const needsSupport = total - strong - moderate;
    const average = total
      ? Math.round(topicPerformanceRows.reduce((sum, item) => sum + item.score, 0) / total)
      : 0;
    return { total, strong, moderate, needsSupport, average };
  }, [topicPerformanceRows]);

  const normalizedAssessments = useMemo(() => {
    return assessments.map((assessment) => ({
      ...assessment,
      percentage: Math.round(
        (assessment.score / Math.max(assessment.maxScore, 1)) * 100,
      ),
    }));
  }, [assessments]);

  const subjectAverage = useMemo(() => {
    return normalizedAssessments.length > 0
      ? Math.round(
          normalizedAssessments.reduce(
            (total, assessment) => total + assessment.percentage,
            0,
          ) / normalizedAssessments.length,
        )
      : null;
  }, [normalizedAssessments]);

  const overallAverage =
    assessments.length > 0 && student?.avgPercentage != null
      ? Math.round(student.avgPercentage)
      : null;

  const displayAverage = subjectSpecific ? subjectAverage : overallAverage;

  const latestAssessment = normalizedAssessments.length
    ? [...normalizedAssessments].sort(
        (a, b) =>
          new Date(b.submissionDate).getTime() -
          new Date(a.submissionDate).getTime(),
      )[0]
    : null;

  const currentPlans = plans.filter(
    (plan) => !subjectSpecific || plan.subject === subject,
  );

  const analysisSubject = subjectSpecific ? subject : selectedAnalysisSubject;
  const analysisAssessments = assessments.filter(
    (assessment) => analysisSubject === 'All Subjects' || assessment.subject === analysisSubject,
  );
  const selectedAnalysisAssessment =
    analysisAssessments.find((assessment) => assessment.id === selectedAnalysisAssessmentId) ||
    analysisAssessments[0] || null;

  // Real question-level evaluation data from the live AI evaluation JSON
  const answerAnalysisQuestions: AnswerAnalysisQuestion[] = useMemo(() => {
    if (!selectedAnalysisAssessment) return [];

    const evals = selectedAnalysisAssessment.aiEvaluation?.questionEvaluations;
    if (Array.isArray(evals) && evals.length > 0) {
      return evals.map((q: any, idx: number) => {
        const qNum = Number(q.questionNo || idx + 1);
        const marksObtained = Number(q.earnedMarks ?? 0);
        const maxMarks = Number(q.marks || 5);
        const status: AnswerAnalysisQuestion['status'] =
          marksObtained >= maxMarks
            ? 'Correct'
            : marksObtained > 0
              ? 'Partially Correct'
              : !q.studentAnswerSnippet
                ? 'Unattempted'
                : 'Incorrect';

        return {
          questionNo: qNum,
          topic: q.benchmarkKey || selectedAnalysisAssessment.subject,
          question: q.benchmarkKey || `Question ${qNum}`,
          studentAnswer: q.studentAnswerSnippet || 'No answer submitted.',
          correctAnswer: q.feedback || 'Expected benchmark solution',
          missed: q.reasoning || q.feedback || 'Review fundamental concepts',
          marksObtained,
          maxMarks,
          status,
        };
      });
    }

    if (selectedAnalysisAssessment.score != null) {
      const earned = selectedAnalysisAssessment.score;
      const total = selectedAnalysisAssessment.maxScore;
      const status: AnswerAnalysisQuestion['status'] =
        earned >= total * 0.8 ? 'Correct' : earned > 0 ? 'Partially Correct' : 'Incorrect';
      return [
        {
          questionNo: 1,
          topic: selectedAnalysisAssessment.subject,
          question: `Evaluation - ${selectedAnalysisAssessment.subject}`,
          studentAnswer: selectedAnalysisAssessment.aiEvaluation?.ocrText || 'Handwriting evaluated by AI',
          correctAnswer: selectedAnalysisAssessment.aiEvaluation?.feedback || 'Evaluated against benchmark rubric',
          missed: selectedAnalysisAssessment.aiEvaluation?.knowledgeGaps?.join(', ') || 'See AI feedback',
          marksObtained: earned,
          maxMarks: total,
          status,
        },
      ];
    }

    return [];
  }, [selectedAnalysisAssessment]);

  const answerAnalysisSummary = useMemo(() => {
    return answerAnalysisQuestions.reduce(
      (summary, question) => {
        summary.marksObtained += question.marksObtained;
        summary.maxMarks += question.maxMarks;
        summary[question.status] += 1;
        return summary;
      },
      { marksObtained: 0, maxMarks: 0, Correct: 0, 'Partially Correct': 0, Incorrect: 0, Unattempted: 0 },
    );
  }, [answerAnalysisQuestions]);

  const answerAnalysisWrongQuestions = useMemo(() => {
    return answerAnalysisQuestions.filter((question) => question.status !== 'Correct');
  }, [answerAnalysisQuestions]);

  const openPlanModal = () => {
    setSelectedTopic(availableTopics[0] || '');
    setSelectedFormat('MCQ');
    setQuestionCount(10);
    setPlanError('');
    setShowPlanModal(true);
  };

  const generatePlan = () => {
    if (!selectedTopic) {
      setPlanError('Please select a topic gap.');
      return;
    }

    if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > 100) {
      setPlanError('Choose between 1 and 100 questions.');
      return;
    }

    const newPlan: RemedialPlan = {
      id: `plan-${Date.now()}`,
      topic: selectedTopic,
      subject: subjectSpecific ? subject : selectedTopicSubject,
      generatedOn: new Date().toLocaleDateString(),
      content: `${selectedFormat} Assessment (${questionCount} questions)`,
      format: selectedFormat,
      questions: questionCount,
      status: 'Generated',
    };

    setPlans((previousPlans) => [newPlan, ...previousPlans]);
    setActiveTab('remedialPlan');
    setShowPlanModal(false);
    setPlanError('');
  };

  const assignPlan = (planId: string) => {
    setPlans((previousPlans) =>
      previousPlans.map((plan) =>
        plan.id === planId ? { ...plan, status: 'Assigned' } : plan,
      ),
    );
  };

  return (
    <div className="spd-main-container">
      <div className="spd-header-section">
        {!isStudent && (
          <nav className="spd-breadcrumb" aria-label="Breadcrumb">
            <button
              type="button"
              className="spd-breadcrumb-link"
              onClick={onNavigateToAnalytics}
            >
              Student Analytics
            </button>

            <ChevronRight size={14} />

            <button
              type="button"
              className="spd-breadcrumb-link"
              onClick={onNavigateToSubjectAnalytics}
            >
              Subject-wise Analytics
            </button>

            <ChevronRight size={14} />

            <span className="spd-current" aria-current="page">
              Individual Student Performance
            </span>
          </nav>
        )}

        <div className="spd-title-row">
          <div>
            <h1>Individual Student Performance</h1>
            <p>
              {subjectSpecific
                ? `${subject} performance and learning insights for ${studentName}.`
                : `Detailed performance and learning insights for ${studentName} across all subjects.`}
            </p>
          </div>

          {!isStudent && (
            <div className="spd-actions-row">
              <button
                type="button"
                className="spd-btn-primary"
                onClick={() => window.print()}
              >
                <Sparkles size={15} />
                Send Report
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Student Profile Banner */}
      <div className="spd-profile-banner">
        <div className="spd-profile-info">
          <div className="spd-avatar">
            {studentName
              .split(' ')
              .map((part) => part[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </div>

          <div>
            <h2>{studentName}</h2>
            <p>
              {className} - {sectionName} | Roll No: {rollNo} |
              Admission No: {admissionNo}
            </p>
          </div>
        </div>

        <div className="spd-quick-metrics">
          <div className="spd-metric-card">
            <span className="spd-metric-label">
              {subjectSpecific ? `${subject} Average` : 'Overall Average'}
            </span>
            <div className="spd-metric-val-row">
              <strong className="spd-text-orange">
                {displayAverage == null ? '—' : `${displayAverage}%`}
              </strong>
              {displayAverage != null && (
                <span className={`spd-grade-badge ${getGrade(displayAverage).toLowerCase()}`}>
                  {getGrade(displayAverage)}
                </span>
              )}
            </div>
          </div>

          <div className="spd-metric-card">
            <span className="spd-metric-label">Latest Assessment</span>
            <strong>{latestAssessment?.title || 'No assessment'}</strong>
          </div>

          <div className="spd-metric-card">
            <span className="spd-metric-label">Latest Score</span>
            <strong
              className={
                latestAssessment && latestAssessment.percentage < 40
                  ? 'spd-text-red'
                  : 'spd-text-orange'
              }
            >
              {latestAssessment ? `${latestAssessment.percentage}%` : '—'}
            </strong>
          </div>

          <div className="spd-metric-card alert">
            <span className="spd-metric-label">Performance Status</span>
            <strong className="spd-status-risk">
              <AlertTriangle size={15} />
              {displayAverage == null
                ? 'No Data'
                : displayAverage >= 80
                  ? 'Excelling'
                  : displayAverage >= 60
                    ? 'Average'
                    : 'Needs Support'}
            </strong>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="spd-tabs-nav">
        <button className={activeTab === 'overview' ? 'active' : ''} onClick={() => setActiveTab('overview')}>Overview</button>
        <button className={activeTab === 'assessments' ? 'active' : ''} onClick={() => setActiveTab('assessments')}>Assessments</button>
        <button className={activeTab === 'topicPerformance' ? 'active' : ''} onClick={() => setActiveTab('topicPerformance')}>Topic-wise Performance</button>
        <button className={activeTab === 'answerAnalysis' ? 'active' : ''} onClick={() => setActiveTab('answerAnalysis')}>Answer Analysis</button>
        <button className={activeTab === 'learningGaps' ? 'active' : ''} onClick={() => setActiveTab('learningGaps')}>Learning Gaps</button>
        <button className={activeTab === 'remedialPlan' ? 'active' : ''} onClick={() => setActiveTab('remedialPlan')}>Remedial Plan</button>
      </div>

      {activeTab === 'overview' && (
        <>
          <div className={`spd-overview-grid ${!isClassTeacher || subjectSpecific ? 'spd-subject-teacher-grid' : ''}`}>
            {/* Assessment Performance */}
            <div className="spd-panel">
              <div className="spd-panel-header">
                <div className="spd-panel-icon teal"><TrendingUp size={18} /></div>
                <div>
                  <h3>
                    {subjectSpecific
                      ? `${subject} Assessment Performance`
                      : 'Performance Across Assessments'}
                  </h3>
                  <p>Scores in completed assessments.</p>
                </div>
              </div>

              {normalizedAssessments.length ? (
                <div className="spd-bar-chart-container">
                  <div className="spd-chart-y">
                    <span>100%</span><span>75%</span><span>50%</span><span>25%</span><span>0%</span>
                  </div>

                  <div className="spd-bars-row">
                    {normalizedAssessments.map((item) => (
                      <div className="spd-bar-col" key={item.id}>
                        <span className="spd-bar-score">{item.percentage}%</span>
                        <div
                          className={`spd-bar-fill ${getScoreClass(item.percentage)}`}
                          style={{ height: `${item.percentage}%` }}
                          title={`${item.title}: ${item.percentage}%`}
                        />
                        <span>{item.title}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="spd-empty-state">
                  {isStudent
                    ? 'No evaluated assessments available yet.'
                    : `No completed assessment data recorded for ${studentName}.`}
                </p>
              )}
            </div>

            {/* Class teachers subject breakdown */}
            {isClassTeacher && !subjectSpecific && (
              <div className="spd-panel">
                <div className="spd-panel-header">
                  <div className="spd-panel-icon blue"><BookOpen size={18} /></div>
                  <div>
                    <h3>Subject-wise Average Score</h3>
                    <p>{studentName}'s average across subjects.</p>
                  </div>
                </div>

                <div className="spd-subject-list">
                  <div className="spd-subject-table-header">
                    <span>Subject</span><span>Average Score</span>
                  </div>
                  {subjectScores.length > 0 ? (
                    subjectScores.map((item) => (
                      <div className="spd-subject-row" key={item.subject}>
                        <span>{item.subject}</span>
                        <div className="spd-subject-progress-wrap">
                          <div className="spd-subject-track">
                            <div
                              className="spd-subject-fill"
                              style={{ width: `${item.score}%`, background: item.color }}
                            />
                          </div>
                          <strong>{item.score}%</strong>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="spd-empty-state">No graded subjects yet.</p>
                  )}
                </div>
              </div>
            )}

            {/* Learning Insights */}
            <div className="spd-panel spd-insights-panel">
              <div className="spd-panel-header">
                <div className="spd-panel-icon yellow"><Sparkles size={18} /></div>
                <div>
                  <h3>Learning Insights</h3>
                  <p>{subjectSpecific ? subject : 'All subjects'}</p>
                </div>
              </div>

              <div className="spd-insights-section">
                <h4 className="spd-green-title"><CheckCircle2 size={15} /> Strengths</h4>
                <ul>
                  {excelledAreas.length > 0 ? (
                    excelledAreas.map((area) => <li key={area}>{area}</li>)
                  ) : (
                    <li>No strengths evaluated yet.</li>
                  )}
                </ul>
              </div>

              <div className="spd-insights-section">
                <h4 className="spd-red-title"><AlertTriangle size={15} /> Topics to Review</h4>
                <ul>
                  {availableTopics.slice(0, 4).map((topic) => (
                    <li key={topic}>{topic}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Recent Assessments Table */}
          <div className="spd-panel spd-table-panel">
            <div className="spd-panel-header space-between">
              <div>
                <h3>{subjectSpecific ? `${subject} Assessments` : 'Recent Assessments'}</h3>
                <p>Assessments attempted by this student.</p>
              </div>
              <button type="button" className="spd-text-link" onClick={() => setActiveTab('assessments')}>
                View all assessments <ArrowRight size={14} />
              </button>
            </div>

            <div className="spd-table-wrap">
              <table className="spd-table">
                <thead>
                  <tr>
                    <th>#</th><th>Assessment Title</th><th>Subject</th><th>Subject ID</th>
                    <th>Type</th><th>Due Date</th><th>Submission Date</th><th>Score</th><th>Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {normalizedAssessments.map((item, index) => (
                    <tr key={item.id}>
                      <td>{index + 1}</td>
                      <td><strong>{item.title}</strong></td>
                      <td>{item.subject}</td>
                      <td>{item.subjectId}</td>
                      <td>{item.type}</td>
                      <td>{item.dueDate}</td>
                      <td>{item.submissionDate}</td>
                      <td><span className="spd-table-score">{item.percentage}%</span></td>
                      <td><span className={`spd-grade-badge ${getGrade(item.percentage).toLowerCase()}`}>{getGrade(item.percentage)}</span></td>
                    </tr>
                  ))}
                  {!normalizedAssessments.length && (
                    <tr><td colSpan={9} className="spd-empty-state">No assessments found for this student.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Feedback and Remedial Plan */}
          <div className="spd-bottom-grid">
            <div className="spd-panel">
              <div className="spd-panel-header">
                <div className="spd-panel-icon blue"><Sparkles size={18} /></div>
                <div><h3>Feedback & Learning Support</h3></div>
              </div>

              <div className="spd-feedback-box">
                <div className="spd-feedback-row">
                  <span className="spd-fb-label">Feedback</span>
                  <p>
                    {latestAssessment?.aiEvaluation?.feedback ||
                     latestAssessment?.aiEvaluation?.knowledgeGaps?.join('. ') ||
                     "Review the student's evaluated answer sheets in Scan & Grade for targeted feedback."}
                  </p>
                </div>
                <div className="spd-feedback-row">
                  <span className="spd-fb-label">Teaching Hint</span>
                  <p>
                    {latestAssessment?.aiEvaluation?.socraticHint ||
                     "Select identified topic gaps to generate AI-assisted remedial worksheets."}
                  </p>
                </div>
              </div>

              <button type="button" className="spd-panel-footer-link" onClick={() => setActiveTab('learningGaps')}>
                View learning gaps <ArrowRight size={14} />
              </button>
            </div>

            <div className="spd-panel">
              <div className="spd-panel-header space-between">
                <div className="spd-flex-group">
                  <div className="spd-panel-icon orange"><FileText size={18} /></div>
                  <div>
                    <h3>Remedial Plan & Practice</h3>
                    <p>
                      {subjectSpecific
                        ? `Practice plans for ${subject} learning gaps.`
                        : 'Practice plans for the selected student.'}
                    </p>
                  </div>
                </div>
                {!isStudent && (
                  <button type="button" className="spd-btn-primary sm" onClick={openPlanModal}>
                    <Sparkles size={14} /> Generate New Plan
                  </button>
                )}
              </div>

              <div className="spd-table-wrap">
                <table className="spd-remedial-table">
                  <thead>
                    <tr><th>Topic / Gap</th><th>Generated On</th><th>Content</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    {currentPlans.map((plan) => (
                      <tr key={plan.id}>
                        <td><strong>{plan.topic}</strong><small className="spd-plan-subject">{plan.subject}</small></td>
                        <td>{plan.generatedOn}</td>
                        <td>{plan.content}</td>
                        <td>
                          <div className="spd-action-btns">
                            <button type="button" className="spd-sm-btn" onClick={() => setViewPlan(plan)}>View</button>
                            {!isStudent && (
                              <button
                                type="button"
                                className="spd-sm-btn primary"
                                onClick={() => assignPlan(plan.id)}
                                disabled={plan.status === 'Assigned'}
                              >
                                {plan.status === 'Assigned' ? 'Assigned' : 'Assign'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!currentPlans.length && (
                      <tr><td colSpan={4} className="spd-empty-state">No remedial plans generated yet. Select a topic gap to create one.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Assessments Tab */}
      {activeTab === 'assessments' && (
        <div className="spd-panel spd-table-panel">
          <h3>{subjectSpecific ? `${subject} Assessments` : 'All Assessments'}</h3>
          <div className="spd-table-wrap">
            <table className="spd-table">
              <thead><tr><th>Assessment</th><th>Subject</th><th>Topic</th><th>Score</th><th>Grade</th></tr></thead>
              <tbody>
                {normalizedAssessments.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td><td>{item.subject}</td><td>{item.topic}</td>
                    <td>{item.percentage}%</td><td>{getGrade(item.percentage)}</td>
                  </tr>
                ))}
                {!normalizedAssessments.length && <tr><td colSpan={5} className="spd-empty-state">No assessment records available.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Topic-wise Performance Tab */}
      {activeTab === 'topicPerformance' && (
        <div className="spd-topic-performance-layout">
          <section className="spd-panel spd-topic-summary-panel">
            <div className="spd-topic-section-heading">
              <h3>Topic Performance Overview</h3>
              <p>{subjectSpecific ? `${subject} topic performance` : 'All subjects · topic performance'}</p>
            </div>
            <div className="spd-topic-summary-content">
              <div
                className="spd-topic-donut"
                style={{
                  background: `conic-gradient(#16a66a 0% ${topicPerformanceSummary.total ? (topicPerformanceSummary.strong / topicPerformanceSummary.total) * 100 : 0}%, #f5b544 ${topicPerformanceSummary.total ? (topicPerformanceSummary.strong / topicPerformanceSummary.total) * 100 : 0}% ${topicPerformanceSummary.total ? ((topicPerformanceSummary.strong + topicPerformanceSummary.moderate) / topicPerformanceSummary.total) * 100 : 0}%, #ef6262 ${topicPerformanceSummary.total ? ((topicPerformanceSummary.strong + topicPerformanceSummary.moderate) / topicPerformanceSummary.total) * 100 : 0}% 100%)`,
                }}
              >
                <div className="spd-topic-donut-center">
                  <strong>{topicPerformanceSummary.average}%</strong>
                  <span>Average Score</span>
                </div>
              </div>
              <div className="spd-topic-legend">
                <div><i className="strong" /><span>Strong (≥ 70%)</span><strong>{topicPerformanceSummary.strong}</strong></div>
                <div><i className="moderate" /><span>Moderate (40% – 69%)</span><strong>{topicPerformanceSummary.moderate}</strong></div>
                <div><i className="support" /><span>Needs Support (&lt; 40%)</span><strong>{topicPerformanceSummary.needsSupport}</strong></div>
              </div>
            </div>
          </section>

          <section className="spd-panel spd-topic-details-panel">
            <div className="spd-topic-section-heading">
              <h3>{subjectSpecific ? `${subject} Topic-wise Performance Details` : 'Topic-wise Performance Details'}</h3>
              <p>{subjectSpecific ? 'Topic scores for the selected subject' : 'Topics across all subjects for this student'}</p>
            </div>
            <div className="spd-topic-table-wrap">
              <table className="spd-topic-table">
                <thead>
                  <tr>
                    {!subjectSpecific && <th>Subject</th>}
                    <th>Topic</th>
                    <th>Average Score</th>
                    <th>Questions</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {topicPerformanceRows.map((item) => (
                    <tr key={`${item.subject}-${item.topic}`}>
                      {!subjectSpecific && <td><span className="spd-topic-subject">{item.subject}</span></td>}
                      <td className="spd-topic-name">{item.topic}</td>
                      <td><span className={`spd-topic-score ${item.score >= 70 ? 'strong' : item.score >= 40 ? 'moderate' : 'support'}`}>{item.score}%</span></td>
                      <td>{item.questions}</td>
                      <td><span className={`spd-topic-status ${item.status === 'Strong' ? 'strong' : item.status === 'Moderate' ? 'moderate' : 'support'}`}>{item.status === 'Strong' ? 'Performing Well' : item.status === 'Moderate' ? 'Moderate' : 'Needs Support'}</span></td>
                    </tr>
                  ))}
                  {!topicPerformanceRows.length && (
                    <tr><td colSpan={subjectSpecific ? 4 : 5} className="spd-topic-empty">No topic-level evaluation records available.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Answer Analysis Tab */}
      {activeTab === 'answerAnalysis' && (
        <div className="spd-answer-analysis">
          <div className="spd-panel spd-answer-filter-panel">
            <div className="spd-panel-header space-between">
              <div>
                <h3>Answer Analysis</h3>
                <p>Review the student's responses, marks and areas that need improvement.</p>
              </div>
            </div>
            <div className="spd-answer-filters">
              <div className="spd-answer-filter-field">
                <label htmlFor="spd-analysis-subject">Subject</label>
                <select
                  id="spd-analysis-subject"
                  value={analysisSubject}
                  disabled={subjectSpecific}
                  onChange={(event) => {
                    setSelectedAnalysisSubject(event.target.value);
                    setSelectedAnalysisAssessmentId('');
                  }}
                >
                  <option value="All Subjects">All Subjects</option>
                  {Array.from(new Set(assessments.map((item) => item.subject))).map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </div>
              <div className="spd-answer-filter-field">
                <label htmlFor="spd-analysis-assessment">Assessment</label>
                <select
                  id="spd-analysis-assessment"
                  value={selectedAnalysisAssessment?.id || ''}
                  onChange={(event) => setSelectedAnalysisAssessmentId(event.target.value)}
                  disabled={!analysisAssessments.length}
                >
                  {analysisAssessments.map((item) => (
                    <option key={item.id} value={item.id}>{item.title}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {selectedAnalysisAssessment ? (
            <>
              <div className="spd-answer-summary-grid">
                <div className="spd-answer-summary-card spd-answer-summary-primary">
                  <span>Marks Obtained</span>
                  <strong>{answerAnalysisSummary.marksObtained} / {answerAnalysisSummary.maxMarks}</strong>
                  <small>{Math.round((answerAnalysisSummary.marksObtained / Math.max(answerAnalysisSummary.maxMarks, 1)) * 100)}% score</small>
                </div>
                <div className="spd-answer-summary-card">
                  <span>Questions Needing Review</span>
                  <strong>{answerAnalysisWrongQuestions.length}</strong>
                  <small>Incorrect, partially correct or unanswered</small>
                </div>
                <div className="spd-answer-summary-card">
                  <span>Partially Correct</span>
                  <strong className="spd-answer-orange">{answerAnalysisSummary['Partially Correct']}</strong>
                  <small>Some key points missing</small>
                </div>
                <div className="spd-answer-summary-card">
                  <span>Incorrect / Unattempted</span>
                  <strong className="spd-answer-red">{answerAnalysisSummary.Incorrect + answerAnalysisSummary.Unattempted}</strong>
                  <small>{answerAnalysisSummary.Incorrect} incorrect · {answerAnalysisSummary.Unattempted} unanswered</small>
                </div>
              </div>

              <div className="spd-panel spd-answer-question-panel">
                <div className="spd-panel-header space-between">
                  <div>
                    <h3>Questions Requiring Attention</h3>
                    <p>{selectedAnalysisAssessment.title} · {selectedAnalysisAssessment.subject} · {answerAnalysisWrongQuestions.length} questions to review</p>
                  </div>
                  <span className="spd-answer-total-marks">{answerAnalysisSummary.marksObtained}/{answerAnalysisSummary.maxMarks} marks</span>
                </div>
                <div className="spd-answer-question-list">
                  {answerAnalysisWrongQuestions.length > 0 ? (
                    answerAnalysisWrongQuestions.map((item) => (
                      <article className="spd-answer-question-card" key={`${selectedAnalysisAssessment.id}-${item.questionNo}`}>
                        <div className="spd-answer-question-heading">
                          <div>
                            <span className="spd-answer-q-number">Q{item.questionNo}</span>
                            <span className="spd-answer-topic">{item.topic}</span>
                          </div>
                          <div className="spd-answer-result-group">
                            <span className={`spd-answer-status ${item.status.toLowerCase().replace(/\s+/g, '-')}`}>{item.status}</span>
                            <strong>{item.marksObtained}/{item.maxMarks} marks</strong>
                          </div>
                        </div>
                        <p className="spd-answer-question-text">{item.question}</p>
                        <div className="spd-answer-detail-grid">
                          <div className="spd-answer-detail student">
                            <span>Student's Answer</span>
                            <p>{item.status === 'Unattempted' ? 'No answer submitted.' : item.studentAnswer}</p>
                          </div>
                          <div className="spd-answer-detail missed">
                            <span>What was missed</span>
                            <p>{item.missed}</p>
                          </div>
                          <div className="spd-answer-detail expected">
                            <span>Expected Answer</span>
                            <p>{item.correctAnswer}</p>
                          </div>
                        </div>
                      </article>
                    ))
                  ) : (
                    <div className="spd-panel spd-empty-state">
                      All questions evaluated in this assessment were answered correctly.
                    </div>
                  )}
                </div>
              </div>

              <div className="spd-paatam-insight-panel">
                <div className="spd-paatam-insight-heading">
                  <div className="spd-paatam-insight-icon"><Sparkles size={18} /></div>
                  <div>
                    <h3>Paatam.ai Insight</h3>
                    <p>Learning observations for the selected assessment</p>
                  </div>
                </div>
                <div className="spd-paatam-insight-content">
                  <p>
                    {answerAnalysisWrongQuestions.length === 0
                      ? 'All questions met benchmark criteria for this submission.'
                      : `${answerAnalysisWrongQuestions.length} answers need review. Focus on the missing concepts and feedback highlighted by the AI evaluation.`}
                  </p>
                  <ul>
                    <li>Review partially correct answers to understand where partial marks were awarded.</li>
                    <li>Revisit incorrect answers to reinforce fundamental concepts and solution steps.</li>
                    <li>Refer to the Socratic hint for targeted remedial guidance.</li>
                  </ul>
                </div>
              </div>
            </>
          ) : (
            <div className="spd-panel spd-empty-state">No assessments are available for the selected subject.</div>
          )}
        </div>
      )}

      {/* Learning Gaps Tab */}
      {activeTab === 'learningGaps' && (
        <div className="spd-panel">
          <div className="spd-panel-header space-between">
            <div>
              <h3>{subjectSpecific ? `${subject} Learning Gaps` : 'Learning Gaps'}</h3>
              <p>Select an identified topic to prepare a focused remedial assessment.</p>
            </div>
          </div>
          <div className="spd-topic-list">
            {availableTopics.map((topic) => (
              <div className="spd-topic-row" key={topic}>
                <span>{topic}</span>
                <button
                  type="button"
                  className="spd-sm-btn primary"
                  onClick={() => {
                    setSelectedTopic(topic);
                    setShowPlanModal(true);
                  }}
                >
                  Generate plan
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Remedial Plan Tab */}
      {activeTab === 'remedialPlan' && (
        <div className="spd-panel spd-table-panel">
          <div className="spd-panel-header space-between">
            <div>
              <h3>{subjectSpecific ? `${subject} Remedial Plans` : 'Remedial Plans'}</h3>
              <p>Generated practice assessments for learning gaps.</p>
            </div>
            {!isStudent && (
              <button type="button" className="spd-btn-primary sm" onClick={openPlanModal}>
                <Sparkles size={14} /> Generate New Plan
              </button>
            )}
          </div>
          <div className="spd-table-wrap">
            <table className="spd-remedial-table">
              <thead><tr><th>Topic / Gap</th><th>Generated On</th><th>Content</th><th>Actions</th></tr></thead>
              <tbody>
                {currentPlans.map((plan) => (
                  <tr key={plan.id}>
                    <td>{plan.topic}<small className="spd-plan-subject">{plan.subject}</small></td>
                    <td>{plan.generatedOn}</td><td>{plan.content}</td>
                    <td>
                      <div className="spd-action-btns">
                        <button className="spd-sm-btn" type="button" onClick={() => setViewPlan(plan)}>View</button>
                        {!isStudent && (
                          <button className="spd-sm-btn primary" type="button" disabled={plan.status === 'Assigned'} onClick={() => assignPlan(plan.id)}>
                            {plan.status === 'Assigned' ? 'Assigned' : 'Assign'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!currentPlans.length && <tr><td colSpan={4} className="spd-empty-state">No remedial plans generated yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Generate Plan Modal */}
      {showPlanModal && (
        <div
          className="spd-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowPlanModal(false);
          }}
        >
          <section
            className="spd-plan-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="spd-plan-modal-title"
          >
            <div className="spd-modal-header">
              <div className="spd-modal-title-icon"><ClipboardList size={20} /></div>
              <div>
                <h2 id="spd-plan-modal-title">Generate Remedial Plan</h2>
                <p>Create a practice assessment for this student's learning gap.</p>
              </div>
              <button className="spd-modal-close" type="button" onClick={() => setShowPlanModal(false)} aria-label="Close modal">
                <X size={20} />
              </button>
            </div>

            <div className="spd-modal-body">
              {planError && <div className="spd-modal-error">{planError}</div>}

              <div className="spd-form-group">
                <label htmlFor="spd-topic-select">Identified Gap Topic</label>
                <select
                  id="spd-topic-select"
                  value={selectedTopic}
                  onChange={(event) => setSelectedTopic(event.target.value)}
                >
                  {availableTopics.map((topic) => (
                    <option key={topic} value={topic}>{topic}</option>
                  ))}
                </select>
              </div>

              <div className="spd-form-group">
                <label htmlFor="spd-format-select">Assessment Format</label>
                <select
                  id="spd-format-select"
                  value={selectedFormat}
                  onChange={(event) => setSelectedFormat(event.target.value)}
                >
                  {questionFormats.map((format) => (
                    <option key={format} value={format}>{format}</option>
                  ))}
                </select>
              </div>

              <div className="spd-form-group">
                <label htmlFor="spd-count-input">Number of Questions</label>
                <input
                  id="spd-count-input"
                  type="number"
                  min="1"
                  max="100"
                  value={questionCount}
                  onChange={(event) => setQuestionCount(Number(event.target.value))}
                />
              </div>
            </div>

            <div className="spd-modal-footer">
              <button
                type="button"
                className="spd-sm-btn"
                onClick={() => setShowPlanModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="spd-btn-primary"
                onClick={generatePlan}
              >
                <Sparkles size={14} /> Generate Plan
              </button>
            </div>
          </section>
        </div>
      )}

      {/* View Plan Modal */}
      {viewPlan && (
        <div
          className="spd-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setViewPlan(null);
          }}
        >
          <section
            className="spd-plan-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="spd-view-plan-title"
          >
            <div className="spd-modal-header">
              <div className="spd-modal-title-icon"><FileText size={20} /></div>
              <div>
                <h2 id="spd-view-plan-title">{viewPlan.topic}</h2>
                <p>{viewPlan.subject} · {viewPlan.content} · Created on {viewPlan.generatedOn}</p>
              </div>
              <button className="spd-modal-close" type="button" onClick={() => setViewPlan(null)} aria-label="Close modal">
                <X size={20} />
              </button>
            </div>

            <div className="spd-modal-body">
              <div className="spd-plan-preview">
                <p>This remedial practice has been generated targeting the identified learning gap: <strong>{viewPlan.topic}</strong>.</p>
                <ul>
                  <li>Format: {viewPlan.format}</li>
                  <li>Target Questions: {viewPlan.questions}</li>
                  <li>Status: {viewPlan.status}</li>
                </ul>
              </div>
            </div>

            <div className="spd-modal-footer">
              <button
                type="button"
                className="spd-sm-btn"
                onClick={() => setViewPlan(null)}
              >
                Close
              </button>
              {!isStudent && viewPlan.status !== 'Assigned' && (
                <button
                  type="button"
                  className="spd-btn-primary"
                  onClick={() => {
                    assignPlan(viewPlan.id);
                    setViewPlan(null);
                  }}
                >
                  Assign to Student
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
