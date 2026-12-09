import { calculateSubjectAverage, calculateGeneralAverage } from '../../school-calculations.js';

function safePositiveInt(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function mentionForAverage(average) {
  if (average === null || average === undefined) return 'À compléter';
  if (average >= 16) return 'Excellent';
  if (average >= 14) return 'Très bien';
  if (average >= 12) return 'Bien';
  if (average >= 10) return 'Passable';
  return 'À accompagner';
}

export function competitionRank(rows) {
  let rank = 0;
  let rankedCount = 0;
  let previous = null;
  return rows.map((row) => {
    const average = row.general_average === null ? null : Number(row.general_average);
    if (average === null) return { ...row, rank: null };
    const rounded = Math.round(average * 100) / 100;
    rankedCount += 1;
    if (previous === null || rounded !== previous) rank = rankedCount;
    previous = rounded;
    return { ...row, general_average: rounded, rank };
  });
}

export async function getResultsPilotage(db, params = {}) {
  const yearId = safePositiveInt(params.year_id);
  const classId = safePositiveInt(params.class_id);
  const period = ['annual', 'semester1', 'semester2'].includes(params.period) ? params.period : 'annual';
  const threshold = Number.isFinite(Number(params.threshold)) ? Math.min(20, Math.max(0, Number(params.threshold))) : 12;
  const page = safePositiveInt(params.page) || 1;
  const pageSize = Math.min(1000, Math.max(1, safePositiveInt(params.page_size) || 20));
  const search = String(params.search || '').trim().toLowerCase();
  const sort = params.sort === 'asc' ? 'asc' : 'desc';
  const series = String(params.series || '').trim();

  let years;
  if (yearId) {
    [years] = await db.execute(
      'SELECT id,label,starts_on,ends_on,is_current,is_active FROM school_years WHERE id=? LIMIT 1',
      [yearId]
    );
  } else {
    [years] = await db.execute(
      "SELECT id,label,starts_on,ends_on,is_current,is_active FROM school_years WHERE is_active=TRUE ORDER BY is_current DESC,label DESC LIMIT 1"
    );
  }
  if (!years.length) return { empty: true, year: null, ranking: [], ranking_total: 0, page, page_size: pageSize };

  const year = years[0];
  const [terms] = await db.execute(
    'SELECT id,name,starts_on,ends_on,is_closed FROM terms WHERE school_year_id=? ORDER BY name',
    [year.id]
  );

  let selectedTerms = terms;
  if (period === 'semester1') selectedTerms = terms.filter((term) => term.name === 'Semestre1');
  if (period === 'semester2') selectedTerms = terms.filter((term) => term.name === 'Semestre2');
  if (!selectedTerms.length) {
    return { empty: true, year, period, terms, ranking: [], ranking_total: 0, page, page_size: pageSize };
  }

  const termIds = selectedTerms.map((term) => term.id);
  const classParams = [year.id];
  let classWhere = 'c.school_year_id=?';
  if (classId) {
    classWhere += ' AND c.id=?';
    classParams.push(classId);
  }
  if (series) {
    classWhere += ' AND c.level=?';
    classParams.push(series);
  }

  const [classes] = await db.execute(
    `SELECT c.id,c.name,c.level,c.is_active,
      COUNT(DISTINCT CASE WHEN e.status='ACTIVE' AND st.is_active=TRUE THEN e.id END) AS enrolled
     FROM classes c
     LEFT JOIN enrollments e ON e.class_id=c.id AND e.school_year_id=c.school_year_id
     LEFT JOIN students st ON st.id=e.student_id
     WHERE ${classWhere}
     GROUP BY c.id,c.name,c.level,c.is_active
     ORDER BY c.name`,
    classParams
  );
  if (!classes.length) return { empty: true, year, period, terms, classes: [], ranking: [], ranking_total: 0, page, page_size: pageSize };

  const classIds = classes.map((classRow) => classRow.id);
  const [enrollments] = await db.execute(
    `SELECT e.id AS enrollment_id,e.status,e.class_id,c.name AS class_name,c.level AS series,st.id AS student_id,
      st.matricule,st.first_name,st.last_name,st.is_active
     FROM enrollments e
     JOIN students st ON st.id=e.student_id
     JOIN classes c ON c.id=e.class_id
     WHERE e.school_year_id=? AND e.class_id IN (${classIds.map(() => '?').join(',')})
       AND e.status='ACTIVE' AND st.is_active=TRUE
     ORDER BY st.last_name,st.first_name`,
    [year.id, ...classIds]
  );
  const [statusCounts] = await db.execute(
    `SELECT
       SUM(CASE WHEN e.status='ACTIVE' AND st.is_active=TRUE THEN 1 ELSE 0 END) AS active_enrolled,
       SUM(CASE WHEN st.is_active=FALSE THEN 1 ELSE 0 END) AS inactive_enrolled,
       SUM(CASE WHEN e.status IN ('COMPLETED','TRANSFERRED','WITHDRAWN') THEN 1 ELSE 0 END) AS archived_enrolled
     FROM enrollments e JOIN students st ON st.id=e.student_id
     WHERE e.school_year_id=? AND e.class_id IN (${classIds.map(() => '?').join(',')})`,
    [year.id, ...classIds]
  );

  const [assignments] = await db.execute(
    `SELECT cs.id AS class_subject_id,cs.class_id,cs.term_id,s.id AS subject_id,s.name AS subject_name,
      s.coefficient,cs.coefficient AS assigned_coefficient,cs.has_composition
     FROM class_subjects cs
     JOIN subjects s ON s.id=cs.subject_id
     WHERE cs.class_id IN (${classIds.map(() => '?').join(',')})
       AND cs.term_id IN (${termIds.map(() => '?').join(',')}) AND cs.is_active=TRUE
     ORDER BY cs.class_id,cs.term_id,s.name`,
    [...classIds, ...termIds]
  );

  const gradeParams = [...termIds];
  const [grades] = enrollments.length
    ? await db.execute(
        `SELECT g.enrollment_id,g.class_subject_id,g.term_id,g.devoir1,g.devoir2,g.composition
         FROM student_grades g
         WHERE g.term_id IN (${termIds.map(() => '?').join(',')})
           AND g.enrollment_id IN (${enrollments.map(() => '?').join(',')})`,
        [...gradeParams, ...enrollments.map((row) => row.enrollment_id)]
      )
    : [[]];

  const gradeMap = new Map(grades.map((grade) => [
    `${grade.enrollment_id}:${grade.class_subject_id}:${grade.term_id}`,
    grade
  ]));

  const assignmentByClass = new Map();
  assignments.forEach((assignment) => {
    const key = `${assignment.class_id}:${assignment.term_id}`;
    if (!assignmentByClass.has(key)) assignmentByClass.set(key, []);
    assignmentByClass.get(key).push(assignment);
  });

  const ranking = [];
  const subjectsMap = new Map();
  const classStatsMap = new Map();

  for (const student of enrollments) {
    const studentSubjects = [];
    const studentAssignments = period === 'annual'
      ? selectedTerms.flatMap((term) => assignmentByClass.get(`${student.class_id}:${term.id}`) || [])
      : (assignmentByClass.get(`${student.class_id}:${selectedTerms[0].id}`) || []);

    if (period === 'annual') {
      const subjectTerms = new Map();
      studentAssignments.forEach((assignment) => {
        if (!subjectTerms.has(assignment.subject_id)) subjectTerms.set(assignment.subject_id, []);
        subjectTerms.get(assignment.subject_id).push(assignment);
      });
      for (const [subjectId, subjectAssignments] of subjectTerms) {
        const semesterAverages = subjectAssignments.map((assignment) => {
          const grade = gradeMap.get(`${student.enrollment_id}:${assignment.class_subject_id}:${assignment.term_id}`);
          const average = calculateSubjectAverage({
            devoir1: grade?.devoir1 == null ? null : Number(grade.devoir1),
            devoir2: grade?.devoir2 == null ? null : Number(grade.devoir2),
            composition: grade?.composition == null ? null : Number(grade.composition),
            hasComposition: Boolean(assignment.has_composition)
          });
          return average;
        });
        if (semesterAverages.length !== selectedTerms.length || semesterAverages.some((value) => value === null)) continue;
        const annualAverage = semesterAverages.reduce((sum, value) => sum + value, 0) / semesterAverages.length;
        const assignment = subjectAssignments[0];
        const subject = {
          subject_id: subjectId,
          name: assignment.subject_name,
          coefficient: Number(assignment.coefficient),
          average: annualAverage
        };
        studentSubjects.push(subject);
        aggregateSubject(subjectsMap, subject, student.class_id, student.class_name, student.series, annualAverage);
      }
    } else {
      const term = selectedTerms[0];
      const assignmentsForStudent = assignmentByClass.get(`${student.class_id}:${term.id}`) || [];
      for (const assignment of assignmentsForStudent) {
        const grade = gradeMap.get(`${student.enrollment_id}:${assignment.class_subject_id}:${assignment.term_id}`);
        const average = calculateSubjectAverage({
          devoir1: grade?.devoir1 == null ? null : Number(grade.devoir1),
          devoir2: grade?.devoir2 == null ? null : Number(grade.devoir2),
          composition: grade?.composition == null ? null : Number(grade.composition),
          hasComposition: Boolean(assignment.has_composition)
        });
        if (average === null) continue;
        const subject = {
          subject_id: assignment.subject_id,
          name: assignment.subject_name,
          coefficient: Number(assignment.coefficient),
          average
        };
        studentSubjects.push(subject);
        aggregateSubject(subjectsMap, subject, student.class_id, student.class_name, student.series, average);
      }
    }

    const allAssignmentsComplete = period === 'annual'
      ? (() => {
          const subjectIds = new Set(studentAssignments.map((assignment) => assignment.subject_id));
          return subjectIds.size > 0 && [...subjectIds].every((subjectId) =>
            studentSubjects.some((subject) => subject.subject_id === subjectId)
          );
        })()
      : (studentSubjects.length > 0 && studentSubjects.length === (assignmentByClass.get(`${student.class_id}:${selectedTerms[0].id}`) || []).length);
    const generalAverage = allAssignmentsComplete ? calculateGeneralAverage(studentSubjects) : null;

    const difficulties = studentSubjects
      .filter((subject) => subject.average !== null && subject.average < 12)
      .sort((a, b) => a.average - b.average)
      .slice(0, 4)
      .map((subject) => ({ name: subject.name, average: Math.round(subject.average * 100) / 100 }));

    const rankedRow = {
      student_id: student.student_id,
      enrollment_id: student.enrollment_id,
      matricule: student.matricule,
      first_name: student.first_name,
      last_name: student.last_name,
      class_id: student.class_id,
      class_name: student.class_name,
      series: student.series,
      general_average: generalAverage === null ? null : Math.round(generalAverage * 100) / 100,
      mention: mentionForAverage(generalAverage),
      difficulties
    };
    ranking.push(rankedRow);
  }

  let filtered = ranking.filter((row) => {
    if (search && !`${row.first_name} ${row.last_name} ${row.matricule}`.toLowerCase().includes(search)) return false;
    if (params.threshold !== undefined && params.threshold !== '' && row.general_average === null) return false;
    if (params.threshold !== undefined && params.threshold !== '' && row.general_average < threshold) return false;
    return true;
  });
  filtered.sort((a, b) => {
    if (a.general_average === null && b.general_average === null) return 0;
    if (a.general_average === null) return 1;
    if (b.general_average === null) return -1;
    const diff = sort === 'asc' ? a.general_average - b.general_average : b.general_average - a.general_average;
    return diff || 0;
  });

  const valid = filtered.filter((row) => row.general_average !== null);
  const rankedRows = competitionRank(valid);
  const rankById = new Map(rankedRows.map((row) => [row.student_id, row]));
  filtered = filtered.map((row) => {
    const ranked = rankById.get(row.student_id);
    return ranked ? ranked : row;
  });

  const rankingTotal = filtered.length;
  const from = (page - 1) * pageSize;
  const paged = filtered.slice(from, from + pageSize);

  const validAverages = ranking.filter((row) => row.general_average !== null).map((row) => row.general_average);
  const totalEnrolled = Number(statusCounts[0]?.active_enrolled || 0)
    + Number(statusCounts[0]?.inactive_enrolled || 0)
    + Number(statusCounts[0]?.archived_enrolled || 0);
  const atLeastThreshold = validAverages.filter((average) => average >= threshold).length;
  const belowThreshold = validAverages.filter((average) => average < threshold).length;
  const establishmentAverage = validAverages.length
    ? validAverages.reduce((sum, average) => sum + average, 0) / validAverages.length
    : null;
  const best = validAverages.length ? ranking.filter((row) => row.general_average === Math.max(...validAverages)).sort((a, b) => `${a.last_name}${a.first_name}`.localeCompare(`${b.last_name}${b.first_name}`))[0] : null;

  const distribution = [
    { label: '16 à 20', name: 'Très bonnes performances', count: validAverages.filter((value) => value >= 16).length },
    { label: '14 à moins de 16', name: 'Bonnes performances', count: validAverages.filter((value) => value >= 14 && value < 16).length },
    { label: '12 à moins de 14', name: 'Résultats satisfaisants', count: validAverages.filter((value) => value >= 12 && value < 14).length },
    { label: 'Moins de 12', name: 'Résultats à améliorer', count: validAverages.filter((value) => value < 12).length }
  ];

  const classStats = classes.map((classRow) => {
    const rows = ranking.filter((row) => row.class_id === classRow.id);
    const averages = rows.filter((row) => row.general_average !== null).map((row) => row.general_average);
    const top = averages.length ? rows.filter((row) => row.general_average === Math.max(...averages)).sort((a, b) => `${a.last_name}${a.first_name}`.localeCompare(`${b.last_name}${b.first_name}`))[0] : null;
    const low = averages.length ? Math.min(...averages) : null;
    const passCount = averages.filter((value) => value >= threshold).length;
    return {
      class_id: classRow.id,
      name: classRow.name,
      series: classRow.level,
      enrolled: Number(classRow.enrolled),
      evaluated: averages.length,
      average: averages.length ? averages.reduce((sum, value) => sum + value, 0) / averages.length : null,
      at_least_threshold: passCount,
      below_threshold: averages.length - passCount,
      success_rate: averages.length ? (passCount / averages.length) * 100 : null,
      best_average: averages.length ? Math.max(...averages) : null,
      lowest_average: low,
      first_student: top ? `${top.first_name} ${top.last_name}` : null
    };
  });

  const subjects = [...subjectsMap.values()].map((subject) => {
    const values = subject.averages;
    return {
      subject_id: subject.subject_id,
      name: subject.name,
      coefficient: subject.coefficient,
      classes: subject.classNames || [],
      average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
      best_average: values.length ? Math.max(...values) : null,
      lowest_average: values.length ? Math.min(...values) : null,
      evaluated: values.length,
      below_threshold: values.filter((value) => value < threshold).length
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const support = ranking.filter((row) => row.general_average !== null && row.general_average < 12).map((row) => ({
    ...row,
    level: row.general_average < 8 ? 'Accompagnement prioritaire'
      : row.general_average < 10 ? 'Difficultés importantes'
      : 'Vigilance'
  })).sort((a, b) => a.general_average - b.general_average);

  return {
    empty: false,
    year,
    period,
    threshold,
    stats: {
      total_enrolled: totalEnrolled,
      active_enrolled: Number(statusCounts[0]?.active_enrolled || 0),
      inactive_enrolled: Number(statusCounts[0]?.inactive_enrolled || 0),
      archived_enrolled: Number(statusCounts[0]?.archived_enrolled || 0),
      at_least_threshold: atLeastThreshold,
      below_threshold: belowThreshold,
      success_rate: validAverages.length ? (atLeastThreshold / validAverages.length) * 100 : null,
      establishment_average: establishmentAverage,
      best_average: best ? best.general_average : null,
      best_student: best ? `${best.first_name} ${best.last_name}` : null,
      best_class: best ? best.class_name : null,
      evaluated: validAverages.length,
      unevaluated: totalEnrolled - validAverages.length,
      evaluated_classes: classStats.filter((row) => row.evaluated > 0).length
    },
    distribution,
    ranking: paged,
    ranking_total: rankingTotal,
    page,
    page_size: pageSize,
    pages: Math.max(1, Math.ceil(rankingTotal / pageSize)),
    classes: classStats,
    subjects,
    support,
    evolution: await getEvolution(db, year.id, classIds)
  };
}

async function getEvolution(db, yearId, classIds) {
  const [terms] = await db.execute(
    'SELECT id,name FROM terms WHERE school_year_id=? ORDER BY name',
    [yearId]
  );
  if (!terms.length || !classIds.length) return [];

  const evolution = [];
  for (const term of terms) {
    const [students] = await db.execute(
      `SELECT e.id AS enrollment_id,e.class_id
       FROM enrollments e JOIN students st ON st.id=e.student_id
       WHERE e.school_year_id=? AND e.class_id IN (${classIds.map(() => '?').join(',')})
         AND e.status='ACTIVE' AND st.is_active=TRUE`,
      [yearId, ...classIds]
    );
    const [assignments] = await db.execute(
      `SELECT cs.id AS class_subject_id,cs.class_id,s.id AS subject_id,s.coefficient,s.name AS subject_name,cs.has_composition
       FROM class_subjects cs JOIN subjects s ON s.id=cs.subject_id
       WHERE cs.class_id IN (${classIds.map(() => '?').join(',')}) AND cs.term_id=? AND cs.is_active=TRUE`,
      [...classIds, term.id]
    );
    const [grades] = students.length && assignments.length
      ? await db.execute(
          `SELECT g.enrollment_id,g.class_subject_id,g.devoir1,g.devoir2,g.composition
           FROM student_grades g
           WHERE g.term_id=? AND g.enrollment_id IN (${students.map(() => '?').join(',')})
             AND g.class_subject_id IN (${assignments.map(() => '?').join(',')})`,
          [term.id, ...students.map((row) => row.enrollment_id), ...assignments.map((row) => row.class_subject_id)]
        )
      : [[]];
    const gradeMap = new Map(grades.map((grade) => [`${grade.enrollment_id}:${grade.class_subject_id}`, grade]));
    const averages = [];
    for (const student of students) {
      const subjects = assignments
        .filter((assignment) => assignment.class_id === student.class_id)
        .map((assignment) => {
          const grade = gradeMap.get(`${student.enrollment_id}:${assignment.class_subject_id}`);
          const average = calculateSubjectAverage({
            devoir1: grade?.devoir1 == null ? null : Number(grade.devoir1),
            devoir2: grade?.devoir2 == null ? null : Number(grade.devoir2),
            composition: grade?.composition == null ? null : Number(grade.composition),
            hasComposition: Boolean(assignment.has_composition)
          });
          return { coefficient: Number(assignment.coefficient), average };
        });
      if (subjects.length && subjects.every((subject) => subject.average !== null)) {
        const average = calculateGeneralAverage(subjects);
        if (average !== null) averages.push(average);
      }
    }
    evolution.push({
      label: term.name,
      average: averages.length ? averages.reduce((sum, value) => sum + value, 0) / averages.length : null
    });
  }
  return evolution;
}

function aggregateSubject(map, subject, classId, className, series, average) {
  if (!map.has(subject.subject_id)) {
    map.set(subject.subject_id, {
      subject_id: subject.subject_id,
      name: subject.name,
      coefficient: subject.coefficient,
      averages: [],
      classNames: []
    });
  }
  const record = map.get(subject.subject_id);
  record.averages.push(average);
  const label = `${className}${series ? ` — ${series}` : ''}`;
  if (!record.classNames.includes(label)) record.classNames.push(label);
}
