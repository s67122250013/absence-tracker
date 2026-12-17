import { supabase } from '../lib/supabase';
import { ABSENCE_TYPES } from '../lib/absenceStats';

function validateDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('รูปแบบวันที่ไม่ถูกต้อง');
  }

  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error('วันที่ไม่ถูกต้อง');
  }

  return date;
}

function validateType(type) {
  if (!ABSENCE_TYPES.includes(type)) {
    throw new Error('ประเภทการขาดเรียนไม่ถูกต้อง');
  }
}

function validateSubjectInput({ subjectCode, subjectName, maxAbsence }) {
  const code = String(subjectCode ?? '').trim();
  const name = String(subjectName ?? '').trim();
  const maxText = String(maxAbsence ?? '').trim();

  if (!code || !name) {
    throw new Error('กรุณากรอกรหัสและชื่อวิชา');
  }

  if (maxText === '') {
    throw new Error('กรุณากรอกโควตาการขาดเรียน');
  }

  const max = Number(maxText);
  if (!Number.isInteger(max) || max < 0) {
    throw new Error('โควตาต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป');
  }

  return { code, name, max };
}

function mapSupabaseError(error, fallbackMessage) {
  if (!error) return new Error(fallbackMessage);
  if (error.code === '23505') {
    return new Error('รหัสวิชานี้มีอยู่แล้ว');
  }
  return new Error(error.message || fallbackMessage);
}

export async function fetchAppData() {
  const [subjectsRes, absencesRes] = await Promise.all([
    supabase
      .from('subjects')
      .select('id, subject_code, subject_name, max_absence, sort_order, created_at')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('absences')
      .select(
        'id, subject_id, subject_name_snapshot, absence_date, type, note, created_at, subjects ( id, subject_code, subject_name )'
      )
      .order('absence_date', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);

  if (subjectsRes.error) {
    throw mapSupabaseError(subjectsRes.error, 'ไม่สามารถโหลดข้อมูลรายวิชาได้');
  }
  if (absencesRes.error) {
    throw mapSupabaseError(
      absencesRes.error,
      'ไม่สามารถโหลดประวัติการขาดเรียนได้'
    );
  }

  return {
    subjects: subjectsRes.data || [],
    absences: absencesRes.data || [],
  };
}

export async function addSubject(input) {
  const { code, name, max } = validateSubjectInput(input);

  const { data: lastRow, error: orderError } = await supabase
    .from('subjects')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (orderError) {
    throw mapSupabaseError(orderError, 'ไม่สามารถตรวจสอบลำดับรายวิชาได้');
  }

  const nextOrder = lastRow ? Number(lastRow.sort_order) + 1 : 0;

  const { error } = await supabase.from('subjects').insert({
    subject_code: code,
    subject_name: name,
    max_absence: max,
    sort_order: nextOrder,
  });

  if (error) {
    throw mapSupabaseError(error, 'ไม่สามารถเพิ่มรายวิชาได้');
  }

  return 'เพิ่มรายวิชาเรียบร้อยแล้ว';
}

export async function updateSubject(subjectId, input) {
  if (!subjectId) {
    throw new Error('ไม่พบรายวิชาที่ต้องการแก้ไข');
  }

  const { code, name, max } = validateSubjectInput(input);

  const { data, error } = await supabase
    .from('subjects')
    .update({
      subject_code: code,
      subject_name: name,
      max_absence: max,
    })
    .eq('id', subjectId)
    .select('id')
    .single();

  if (error || !data) {
    throw mapSupabaseError(error, 'ไม่พบรายวิชาหรือแก้ไขไม่สำเร็จ');
  }

  const { error: snapshotError } = await supabase
    .from('absences')
    .update({ subject_name_snapshot: name })
    .eq('subject_id', subjectId);

  if (snapshotError) {
    throw mapSupabaseError(
      snapshotError,
      'แก้ไขวิชาแล้ว แต่อัปเดตชื่อในประวัติย้อนหลังไม่สำเร็จ'
    );
  }

  return 'แก้ไขรายวิชาเรียบร้อยแล้ว';
}

export async function reorderSubjects(orderedIds) {
  const updates = orderedIds.map((id, index) =>
    supabase.from('subjects').update({ sort_order: index }).eq('id', id)
  );

  const results = await Promise.all(updates);
  const failed = results.find((res) => res.error);

  if (failed) {
    throw mapSupabaseError(failed.error, 'ไม่สามารถบันทึกลำดับรายวิชาได้');
  }

  return 'บันทึกลำดับรายวิชาเรียบร้อยแล้ว';
}

export async function deleteSubject(subjectId) {
  if (!subjectId) {
    throw new Error('ไม่พบรายวิชาที่ต้องการลบ');
  }

  const { error } = await supabase.from('subjects').delete().eq('id', subjectId);

  if (error) {
    throw mapSupabaseError(error, 'ไม่สามารถลบรายวิชาได้');
  }

  return 'ลบรายวิชาเรียบร้อยแล้ว (ประวัติเดิมยังถูกเก็บไว้)';
}

export async function addAbsence({ date, subjectId, type, note }) {
  const validDate = validateDate(date);
  if (!subjectId) {
    throw new Error('กรุณาเลือกรายวิชา');
  }
  validateType(type);

  const cleanNote = String(note ?? '').trim();
  if (cleanNote.length > 500) {
    throw new Error('หมายเหตุต้องไม่เกิน 500 ตัวอักษร');
  }

  const { data: subject, error: subjectError } = await supabase
    .from('subjects')
    .select('id, subject_name')
    .eq('id', subjectId)
    .single();

  if (subjectError || !subject) {
    throw new Error('ไม่พบรายวิชาที่เลือก');
  }

  const { error } = await supabase.from('absences').insert({
    subject_id: subject.id,
    subject_name_snapshot: subject.subject_name,
    absence_date: validDate,
    type,
    note: cleanNote,
  });

  if (error) {
    throw mapSupabaseError(error, 'ไม่สามารถบันทึกข้อมูลได้');
  }

  return 'บันทึกข้อมูลเรียบร้อยแล้ว';
}

export async function updateAbsence(recordId, { date, subjectId, type, note }) {
  if (!recordId) {
    throw new Error('ไม่พบรายการที่ต้องการแก้ไข');
  }

  const validDate = validateDate(date);
  validateType(type);

  const cleanNote = String(note ?? '').trim();
  if (cleanNote.length > 500) {
    throw new Error('หมายเหตุต้องไม่เกิน 500 ตัวอักษร');
  }

  const payload = {
    absence_date: validDate,
    type,
    note: cleanNote,
  };

  if (subjectId) {
    const { data: subject, error: subjectError } = await supabase
      .from('subjects')
      .select('id, subject_name')
      .eq('id', subjectId)
      .single();

    if (subjectError || !subject) {
      throw new Error('ไม่พบรายวิชาที่เลือก');
    }

    payload.subject_id = subject.id;
    payload.subject_name_snapshot = subject.subject_name;
  }

  const { data, error } = await supabase
    .from('absences')
    .update(payload)
    .eq('id', recordId)
    .select('id')
    .single();

  if (error || !data) {
    throw mapSupabaseError(error, 'ไม่สามารถแก้ไขประวัติได้');
  }

  return 'แก้ไขประวัติเรียบร้อยแล้ว';
}

export async function deleteAbsence(recordId) {
  if (!recordId) {
    throw new Error('ไม่พบรายการที่ต้องการลบ');
  }

  const { error } = await supabase.from('absences').delete().eq('id', recordId);

  if (error) {
    throw mapSupabaseError(error, 'ไม่สามารถลบประวัติได้');
  }

  return 'ลบประวัติเรียบร้อยแล้ว';
}