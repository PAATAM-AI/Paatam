import { Router, Response } from 'express';
import { supabase } from '../db/supabase.js';
import { AuthenticatedRequest, optionalAuth } from '../middleware/authMiddleware.js';

const router = Router();

// Overall Analytics Dashboard KPI & Trends
router.get('/analytics/overview', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = (req.query.branchId as string) || req.branchId;
    const filterClass = (req.query.class as string) || (req.query.className as string);
    const filterSection = (req.query.section as string) || (req.query.sectionName as string);
    const filterYear = req.query.year as string;

    // Fetch submissions, students, classes, assignments
    let subQuery = supabase.from('submissions').select('*').order('submitted_at', { ascending: true });
    let stQuery = supabase.from('students').select('*, classes(id, name, branch_id), section(id, section_name)');
    let clQuery = supabase.from('classes').select('*');
    let asQuery = supabase.from('assignments').select('*');

    if (branchId) {
      clQuery = clQuery.eq('branch_id', branchId);
    }

    const [
      { data: rawSubmissions },
      { data: rawStudents },
      { data: rawClasses },
      { data: rawAssignments }
    ] = await Promise.all([subQuery, stQuery, clQuery, asQuery]);

    let classes = rawClasses || [];
    let students = rawStudents || [];
    let assignments = rawAssignments || [];
    let submissions = rawSubmissions || [];

    // Filter by branch if present
    if (branchId) {
      const branchClassIds = new Set(classes.map(c => c.id));
      students = students.filter(st => !st.class_id || branchClassIds.has(st.class_id));
      const studentIds = new Set(students.map(st => st.id));
      submissions = submissions.filter(sub => !sub.student_id || studentIds.has(sub.student_id));
    }

    // Filter by class name if specified and not 'All Classes'
    if (filterClass && filterClass !== 'All Classes') {
      const targetClassLower = filterClass.trim().toLowerCase();
      const matchingClassIds = new Set(
        classes
          .filter(c => c.name && c.name.toLowerCase() === targetClassLower)
          .map(c => c.id)
      );

      students = students.filter(st => {
        const stClassName = st.classes?.name || '';
        return matchingClassIds.has(st.class_id) || stClassName.toLowerCase() === targetClassLower;
      });

      const studentIds = new Set(students.map(st => st.id));
      submissions = submissions.filter(sub => {
        if (sub.student_id && studentIds.has(sub.student_id)) return true;
        if (sub.class_name && sub.class_name.toLowerCase() === targetClassLower) return true;
        return false;
      });
    }

    // Filter by section name if specified and not 'All Sections'
    if (filterSection && filterSection !== 'All Sections') {
      const targetSectionLower = filterSection.trim().toLowerCase();
      students = students.filter(st => {
        const secName = st.section?.section_name || '';
        return secName.toLowerCase() === targetSectionLower;
      });
      const studentIds = new Set(students.map(st => st.id));
      submissions = submissions.filter(sub => sub.student_id && studentIds.has(sub.student_id));
    }

    const totalSubmissions = submissions.length;
    const totalStudents = students.length;
    const totalClasses = classes.length;
    const totalAssignments = assignments.length;

    // Calculate score metrics
    const validScores = submissions.filter(s => s.score !== null && !isNaN(Number(s.score)));
    const avgScore = validScores.length > 0
      ? Math.round(
          validScores.reduce((acc, curr) => {
            const max = Number(curr.max_score) || 40;
            const pct = max > 0 ? (Number(curr.score) / max) * 100 : 0;
            return acc + pct;
          }, 0) / validScores.length
        )
      : 0;

    // Real AI accuracy calculation derived from submissions & AI evaluations
    let totalConfidence = 0;
    let confidenceCount = 0;
    submissions.forEach(s => {
      if (s.ai_evaluation_json) {
        try {
          const parsed = typeof s.ai_evaluation_json === 'string' ? JSON.parse(s.ai_evaluation_json) : s.ai_evaluation_json;
          if (parsed.metrics?.accuracy) {
            totalConfidence += Number(parsed.metrics.accuracy) * 100;
            confidenceCount++;
          }
        } catch (e) {}
      }
    });

    const aiAccuracy = confidenceCount > 0
      ? Math.round((totalConfidence / confidenceCount) * 10) / 10
      : (validScores.length > 0
          ? Math.round(
              (submissions.filter(s => s.status !== 'failed').length / Math.max(totalSubmissions, 1)) * 1000
            ) / 10
          : 0);

    // Grade Distribution (A: >=80%, B: 60-79%, C: 40-59%, D: <40%)
    const gradeDistribution = { A: 0, B: 0, C: 0, D: 0 };
    validScores.forEach(s => {
      const max = Number(s.max_score) || 40;
      const pct = max > 0 ? (Number(s.score) / max) * 100 : 0;
      if (pct >= 80) gradeDistribution.A++;
      else if (pct >= 60) gradeDistribution.B++;
      else if (pct >= 40) gradeDistribution.C++;
      else gradeDistribution.D++;
    });

    // Subject Breakdown
    const subjectStats: Record<string, { count: number; totalScore: number; maxScore: number }> = {};
    submissions.forEach(s => {
      const subj = s.subject || 'General';
      if (!subjectStats[subj]) subjectStats[subj] = { count: 0, totalScore: 0, maxScore: 0 };
      if (s.score !== null) {
        subjectStats[subj].count++;
        subjectStats[subj].totalScore += Number(s.score);
        subjectStats[subj].maxScore += Number(s.max_score || 40);
      }
    });

    const subjectPerformance = Object.entries(subjectStats).map(([subject, stats]) => ({
      subject,
      papersEvaluated: stats.count,
      avgPercentage: stats.maxScore > 0 ? Math.round((stats.totalScore / stats.maxScore) * 100) : 0
    }));

    // Real chronological Trend points from evaluated submissions
    // Group submissions chronologically by assignment or date
    const assignmentMap = new Map<string, string>();
    assignments.forEach(a => {
      if (a.id) assignmentMap.set(a.id, a.title || 'Assessment');
    });

    const groupedByAssessment = new Map<string, { label: string; scores: number[]; orderTime: number }>();
    validScores.forEach(s => {
      const assignId = s.assignment_id || s.id;
      const label = assignmentMap.get(s.assignment_id) || s.subject ? `${s.subject || 'General'} Test` : 'Assessment';
      const max = Number(s.max_score) || 40;
      const pct = max > 0 ? (Number(s.score) / max) * 100 : 0;
      const time = s.submitted_at ? new Date(s.submitted_at).getTime() : 0;

      if (!groupedByAssessment.has(assignId)) {
        groupedByAssessment.set(assignId, { label, scores: [pct], orderTime: time });
      } else {
        const existing = groupedByAssessment.get(assignId)!;
        existing.scores.push(pct);
        if (time > existing.orderTime) existing.orderTime = time;
      }
    });

    const sortedAssessmentGroups = Array.from(groupedByAssessment.values())
      .sort((a, b) => a.orderTime - b.orderTime)
      .slice(-6);

    const trend = sortedAssessmentGroups.map(g => ({
      label: g.label,
      score: Math.round(g.scores.reduce((sum, v) => sum + v, 0) / Math.max(g.scores.length, 1))
    }));

    // Real Cohort Clustering from student score distributions
    const studentAverages: number[] = [];
    students.forEach(st => {
      const stSubs = validScores.filter(sub =>
        (sub.student_id && sub.student_id === st.id) ||
        (!sub.student_id && sub.student_name && sub.student_name.toLowerCase().trim() === st.name.toLowerCase().trim())
      );
      if (stSubs.length > 0) {
        let totalPct = 0;
        stSubs.forEach(sub => {
          const max = Number(sub.max_score) || 40;
          totalPct += max > 0 ? (Number(sub.score) / max) * 100 : 0;
        });
        studentAverages.push(Math.round(totalPct / stSubs.length));
      }
    });

    const totalGradedStudents = studentAverages.length;
    const highPerf = studentAverages.filter(s => s >= 80);
    const steady = studentAverages.filter(s => s >= 60 && s < 80);
    const attention = studentAverages.filter(s => s >= 40 && s < 60);
    const atRisk = studentAverages.filter(s => s < 40);

    const calcAvg = (arr: number[]) => (arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
    const calcPct = (count: number) => (totalGradedStudents > 0 ? Math.round((count / totalGradedStudents) * 100) : 0);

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
        totalClasses,
        totalAssignments,
        totalSubmissions,
        avgScore,
        aiAccuracy,
        gradeDistribution,
        subjectPerformance,
        trend,
        cohorts
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Error fetching analytics overview' });
  }
});

// Student-Specific Analytics Drilldown
router.get('/analytics/students', optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = (req.query.branchId as string) || req.branchId;
    const filterClass = (req.query.class as string) || (req.query.className as string);
    const filterSection = (req.query.section as string) || (req.query.sectionName as string);

    let stQuery = supabase
      .from('students')
      .select('*, classes(id, name, branch_id), section(id, section_name), parents(name, phone_number)')
      .order('name');

    const { data: rawStudents, error: stErr } = await stQuery;
    if (stErr) throw stErr;

    const { data: rawSubmissions } = await supabase
      .from('submissions')
      .select('*')
      .order('submitted_at', { ascending: false });

    let students = rawStudents || [];
    let submissions = rawSubmissions || [];

    // Filter by branch
    if (branchId) {
      students = students.filter(st => !st.classes?.branch_id || st.classes.branch_id === branchId);
    }

    // Filter by class name
    if (filterClass && filterClass !== 'All Classes') {
      const targetClassLower = filterClass.trim().toLowerCase();
      students = students.filter(st => {
        const clsName = st.classes?.name || '';
        return clsName.toLowerCase() === targetClassLower;
      });
    }

    // Filter by section name
    if (filterSection && filterSection !== 'All Sections') {
      const targetSectionLower = filterSection.trim().toLowerCase();
      students = students.filter(st => {
        const secName = st.section?.section_name || '';
        return secName.toLowerCase() === targetSectionLower;
      });
    }

    // Aggregate submissions by student_id or student_name
    const studentAnalytics = students.map(student => {
      const studentSubs = submissions.filter(sub => 
        (sub.student_id && sub.student_id === student.id) ||
        (!sub.student_id && sub.student_name && sub.student_name.toLowerCase().trim() === student.name.toLowerCase().trim())
      );

      const gradedSubs = studentSubs.filter(s => s.score !== null);
      let totalScore = 0;
      let totalMaxScore = 0;
      const knowledgeGaps: string[] = [];
      const excelledAreas: string[] = [];

      gradedSubs.forEach(s => {
        totalScore += Number(s.score || 0);
        totalMaxScore += Number(s.max_score || 40);

        if (s.ai_evaluation_json) {
          try {
            const evalJson = typeof s.ai_evaluation_json === 'string' ? JSON.parse(s.ai_evaluation_json) : s.ai_evaluation_json;
            if (Array.isArray(evalJson.knowledgeGaps)) knowledgeGaps.push(...evalJson.knowledgeGaps);
            if (Array.isArray(evalJson.excelledAreas)) excelledAreas.push(...evalJson.excelledAreas);
          } catch (e) {}
        }
      });

      const avgPercentage = totalMaxScore > 0 ? Math.round((totalScore / totalMaxScore) * 100) : 0;

      return {
        id: student.id,
        name: student.name,
        rollNumber: student.roll_number || 'N/A',
        admissionNo: student.admission_no || 'N/A',
        className: student.classes?.name || 'Class 10',
        sectionName: student.section?.section_name || 'A',
        parentName: student.parents?.name || 'N/A',
        parentPhone: student.parents?.phone_number || 'N/A',
        testsTaken: studentSubs.length,
        avgPercentage,
        status: avgPercentage >= 70 ? 'Excelling' : avgPercentage >= 45 ? 'Average' : studentSubs.length === 0 ? 'No Tests' : 'Needs Support',
        knowledgeGaps: Array.from(new Set(knowledgeGaps)).slice(0, 5),
        excelledAreas: Array.from(new Set(excelledAreas)).slice(0, 5),
        recentSubmissions: studentSubs.map(s => {
          let parsedAiEval: any = null;
          if (s.ai_evaluation_json) {
            try {
              parsedAiEval = typeof s.ai_evaluation_json === 'string'
                ? JSON.parse(s.ai_evaluation_json)
                : s.ai_evaluation_json;
            } catch (e) {}
          }

          return {
            id: s.id,
            assignmentId: s.assignment_id || '',
            subject: s.subject || 'General',
            topic: s.topic || s.topic_name || null,
            score: Number(s.score ?? 0),
            maxScore: Number(s.max_score || 40),
            submittedAt: s.submitted_at || '',
            status: s.status || 'evaluated',
            samplePaperUrl: s.sample_paper_url || '',
            feedback: s.feedback || parsedAiEval?.feedback || '',
            socraticHint: s.socratic_hint || parsedAiEval?.socraticHint || '',
            aiEvaluation: parsedAiEval
          };
        })
      };
    });

    res.json({ success: true, students: studentAnalytics });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Error fetching student analytics' });
  }
});

export default router;
