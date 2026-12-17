export const ABSENCE_TYPES = ['ขาด', 'ป่วย', 'ลากิจ', 'สาย'];

// ทุกประเภทถือเป็นการขาดเรียน 1 ครั้งเต็ม
export const COUNTED_TYPES = ['ขาด', 'ป่วย', 'ลากิจ', 'สาย'];

export function getTodayLocalDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatThaiDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '-';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;

  const [year, month, day] = parts;
  const localDate = new Date(year, month - 1, day);

  return localDate.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function getTypeClassName(type) {
  switch (type) {
    case 'ขาด':
      return 'badge-absent';
    case 'ป่วย':
      return 'badge-sick';
    case 'ลากิจ':
      return 'badge-personal';
    case 'สาย':
      return 'badge-late';
    default:
      return 'badge-neutral';
  }
}

export function buildSummary(subjects, absences) {
  const statsMap = new Map();

  absences.forEach((record) => {
    if (!record.subject_id) return;

    if (!statsMap.has(record.subject_id)) {
      statsMap.set(record.subject_id, {
        absentCount: 0,
        breakdown: {
          ขาด: 0,
          ป่วย: 0,
          ลากิจ: 0,
          สาย: 0,
        },
      });
    }

    const entry = statsMap.get(record.subject_id);

    if (entry.breakdown[record.type] !== undefined) {
      entry.breakdown[record.type] += 1;
    }

    if (COUNTED_TYPES.includes(record.type)) {
      entry.absentCount += 1;
    }
  });

  return subjects.map((subject) => {
    const stat = statsMap.get(subject.id) || {
      absentCount: 0,
      breakdown: { ขาด: 0, ป่วย: 0, ลากิจ: 0, สาย: 0 },
    };

    const max = Number(subject.max_absence);
    const absentCount = stat.absentCount;
    const isOverQuota = absentCount > max;
    const isFullQuota = max > 0 && absentCount === max;
    const percentage =
      max > 0
        ? Math.round((absentCount / max) * 100)
        : absentCount > 0
          ? 100
          : 0;

    let status = 'normal';
    if (isOverQuota || isFullQuota) {
      status = 'danger';
    } else if (percentage >= 75) {
      status = 'warning';
    }

    return {
      ...subject,
      absentCount,
      breakdown: stat.breakdown,
      maxAbsence: max,
      remaining: Math.max(0, max - absentCount),
      overBy: Math.max(0, absentCount - max),
      isOverQuota,
      isFullQuota,
      percentage,
      barPercentage: Math.min(100, percentage),
      status,
    };
  });
}

export function buildOverview(summary, absences) {
  const totalSubjects = summary.length;
  const totalAbsences = absences.filter((record) =>
    COUNTED_TYPES.includes(record.type)
  ).length;
  const deletedSubjectAbsences = absences.filter(
    (record) => !record.subject_id && COUNTED_TYPES.includes(record.type)
  ).length;
  const riskSubjectsCount = summary.filter(
    (s) => s.status === 'warning' || s.status === 'danger'
  ).length;
  const overQuotaCount = summary.filter((s) => s.isOverQuota).length;

  return {
    totalSubjects,
    totalAbsences,
    deletedSubjectAbsences,
    riskSubjectsCount,
    overQuotaCount,
  };
}