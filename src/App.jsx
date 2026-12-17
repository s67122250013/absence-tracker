import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  GripVertical,
  LayoutDashboard,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import AuthView from './components/AuthView';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  ABSENCE_TYPES,
  buildOverview,
  buildSummary,
  formatThaiDate,
  getTodayLocalDate,
  getTypeClassName,
} from './lib/absenceStats';
import {
  addAbsence,
  addSubject,
  deleteAbsence,
  deleteSubject,
  fetchAppData,
  reorderSubjects,
  updateAbsence,
  updateSubject,
} from './services/trackerApi';

const EMPTY_SUBJECT_FORM = {
  subjectCode: '',
  subjectName: '',
  maxAbsence: '3',
};

const HOLD_DELAY_MS = 300;
const MOVE_CANCEL_PX = 8;

function createEmptyAbsenceForm(defaultSubjectId = '') {
  return {
    date: getTodayLocalDate(),
    subjectId: defaultSubjectId,
    type: 'ขาด',
    note: '',
  };
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  const [loadedForUserId, setLoadedForUserId] = useState(null);

  const [subjects, setSubjects] = useState([]);
  const [absences, setAbsences] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [feedback, setFeedback] = useState(null);

  // ตัวกรองหน้าประวัติ
  const [filterSubject, setFilterSubject] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal รายวิชา
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState(null);
  const [subjectForm, setSubjectForm] = useState(EMPTY_SUBJECT_FORM);

  // Modal บันทึกการขาดเรียน
  const [absenceModalOpen, setAbsenceModalOpen] = useState(false);
  const [editingAbsence, setEditingAbsence] = useState(null);
  const [absenceForm, setAbsenceForm] = useState(() => createEmptyAbsenceForm());

  // Modal ยืนยันการลบ (Pop-up แทน window.confirm)
  const [confirmModal, setConfirmModal] = useState(null);

  // สถานะการกดค้างเพื่อจัดเรียงรายวิชา
  const [pendingDragId, setPendingDragId] = useState(null);
  const [dragState, setDragState] = useState(null);
  const cardRefs = useRef(new Map());
  const latestSubjectsRef = useRef([]);
  const dragRef = useRef(null);

  useEffect(() => {
    latestSubjectsRef.current = subjects;
  }, [subjects]);

  const showFeedback = useCallback((type, text) => {
    setFeedback({ type, text });
  }, []);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (!confirmModal || saving) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setConfirmModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmModal, saving]);

  const cleanupDrag = useCallback(() => {
    const drag = dragRef.current;
    if (drag) {
      if (drag.timer) window.clearTimeout(drag.timer);
      window.removeEventListener('pointermove', drag.moveHandler);
      window.removeEventListener('pointerup', drag.upHandler);
      window.removeEventListener('pointercancel', drag.upHandler);
      window.removeEventListener('touchmove', drag.touchMoveHandler);
      window.removeEventListener('contextmenu', drag.contextMenuHandler);
      dragRef.current = null;
    }
    document.body.classList.remove('is-reordering-active');
    setPendingDragId(null);
    setDragState(null);
  }, []);

  useEffect(() => {
    return () => cleanupDrag();
  }, [cleanupDrag]);

  const persistSubjectOrder = useCallback(
    async (nextSubjects, previousSubjects) => {
      const normalized = nextSubjects.map((s, idx) => ({
        ...s,
        sort_order: idx,
      }));
      latestSubjectsRef.current = normalized;
      setSubjects(normalized);
      setSaving(true);
      try {
        const msg = await reorderSubjects(normalized.map((s) => s.id));
        showFeedback('success', msg);
      } catch (err) {
        latestSubjectsRef.current = previousSubjects;
        setSubjects(previousSubjects);
        showFeedback('error', err.message || 'บันทึกลำดับรายวิชาไม่สำเร็จ');
      } finally {
        setSaving(false);
      }
    },
    [showFeedback]
  );

  const moveSubjectByOffset = useCallback(
    async (subjectId, offset) => {
      if (saving || loading) return;
      const previous = latestSubjectsRef.current;
      const fromIndex = previous.findIndex((s) => s.id === subjectId);
      const toIndex = fromIndex + offset;
      if (fromIndex < 0 || toIndex < 0 || toIndex >= previous.length) return;

      const next = [...previous];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      await persistSubjectOrder(next, previous);
    },
    [saving, loading, persistSubjectOrder]
  );

  const startSubjectDrag = useCallback(
    (e, item, immediate = false) => {
      if (saving || loading || subjects.length < 2) return;
      if (dragRef.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      if (!immediate && e.target.closest('button, a, input, select, textarea, label')) {
        return;
      }

      if (e.pointerType === 'mouse' || immediate) {
        e.preventDefault();
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const initialSubjects = [...latestSubjectsRef.current];

      const activateDrag = () => {
        const drag = dragRef.current;
        if (!drag || drag.active) return;
        drag.active = true;
        drag.timer = null;
        window.getSelection?.()?.removeAllRanges?.();
        navigator.vibrate?.(25);
        document.body.classList.add('is-reordering-active');
        setPendingDragId(null);
        setDragState({
          draggedId: item.id,
          subjectCode: item.subject_code,
          subjectName: item.subject_name,
          x: drag.currentX,
          y: drag.currentY,
        });
      };

      const moveHandler = (ev) => {
        const drag = dragRef.current;
        if (!drag || ev.pointerId !== drag.pointerId) return;

        drag.currentX = ev.clientX;
        drag.currentY = ev.clientY;

        if (!drag.active) {
          const dist = Math.hypot(
            ev.clientX - drag.startX,
            ev.clientY - drag.startY
          );
          if (dist > MOVE_CANCEL_PX) {
            cleanupDrag();
          }
          return;
        }

        setDragState((prev) =>
          prev ? { ...prev, x: ev.clientX, y: ev.clientY } : null
        );

        if (Date.now() - drag.lastSwapAt < 120) return;

        let targetId = null;
        for (const [id, el] of cardRefs.current.entries()) {
          if (id === drag.draggedId || !el) continue;
          const rect = el.getBoundingClientRect();
          if (
            ev.clientX >= rect.left &&
            ev.clientX <= rect.right &&
            ev.clientY >= rect.top &&
            ev.clientY <= rect.bottom
          ) {
            targetId = id;
            break;
          }
        }

        if (!targetId) return;

        const current = latestSubjectsRef.current;
        const fromIndex = current.findIndex((s) => s.id === drag.draggedId);
        const toIndex = current.findIndex((s) => s.id === targetId);
        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

        const next = [...current];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        latestSubjectsRef.current = next;
        setSubjects(next);
        drag.lastSwapAt = Date.now();
      };

      const upHandler = (ev) => {
        const drag = dragRef.current;
        if (!drag || ev.pointerId !== drag.pointerId) return;

        const wasActive = drag.active;
        const previousSubjects = drag.initialSubjects;
        const finalSubjects = latestSubjectsRef.current;

        cleanupDrag();

        if (!wasActive) return;

        const changed = finalSubjects.some(
          (s, index) => s.id !== previousSubjects[index]?.id
        );
        if (changed) {
          persistSubjectOrder(finalSubjects, previousSubjects);
        }
      };

      const touchMoveHandler = (ev) => {
        if (dragRef.current?.active) {
          ev.preventDefault();
        }
      };

      const contextMenuHandler = (ev) => {
        if (dragRef.current?.active) {
          ev.preventDefault();
        }
      };

      dragRef.current = {
        active: false,
        timer: null,
        pointerId,
        startX,
        startY,
        currentX: startX,
        currentY: startY,
        draggedId: item.id,
        initialSubjects,
        lastSwapAt: 0,
        moveHandler,
        upHandler,
        touchMoveHandler,
        contextMenuHandler,
      };

      window.addEventListener('pointermove', moveHandler);
      window.addEventListener('pointerup', upHandler);
      window.addEventListener('pointercancel', upHandler);
      window.addEventListener('touchmove', touchMoveHandler, { passive: false });
      window.addEventListener('contextmenu', contextMenuHandler);

      if (immediate) {
        activateDrag();
      } else {
        setPendingDragId(item.id);
        dragRef.current.timer = window.setTimeout(activateDrag, HOLD_DELAY_MS);
      }
    },
    [saving, loading, subjects.length, cleanupDrag, persistSubjectOrder]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      return undefined;
    }

    let mounted = true;

    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      if (mounted) {
        setSession(currentSession);
        setAuthLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        setSession(nextSession);
        setAuthLoading(false);
        if (!nextSession) {
          setSubjects([]);
          setAbsences([]);
          setLoadedForUserId(null);
        }
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user?.id ?? null;
  const isInitialLoading = Boolean(userId && loadedForUserId !== userId);

  const loadData = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const data = await fetchAppData();
      setSubjects(data.subjects);
      setAbsences(data.absences);
    } catch (err) {
      showFeedback('error', err.message || 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoadedForUserId(userId);
      setLoading(false);
    }
  }, [userId, showFeedback]);

  useEffect(() => {
    if (!userId) return undefined;

    let cancelled = false;

    fetchAppData()
      .then((data) => {
        if (!cancelled) {
          setSubjects(data.subjects);
          setAbsences(data.absences);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          showFeedback('error', err.message || 'โหลดข้อมูลไม่สำเร็จ');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadedForUserId(userId);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userId, showFeedback]);

  const summary = useMemo(
    () => buildSummary(subjects, absences),
    [subjects, absences]
  );

  const overview = useMemo(
    () => buildOverview(summary, absences),
    [summary, absences]
  );

  const filteredAbsences = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return absences.filter((record) => {
      if (filterSubject === '__deleted__' && record.subject_id) return false;
      if (
        filterSubject !== 'all' &&
        filterSubject !== '__deleted__' &&
        record.subject_id !== filterSubject
      ) {
        return false;
      }

      if (filterType !== 'all' && record.type !== filterType) {
        return false;
      }

      if (q) {
        const name = (
          record.subjects?.subject_name ||
          record.subject_name_snapshot ||
          ''
        ).toLowerCase();
        const code = (record.subjects?.subject_code || '').toLowerCase();
        const note = (record.note || '').toLowerCase();
        if (!name.includes(q) && !code.includes(q) && !note.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [absences, filterSubject, filterType, searchQuery]);

  // จัดการ Modal รายวิชา
  function openAddSubjectModal() {
    setEditingSubject(null);
    setSubjectForm(EMPTY_SUBJECT_FORM);
    setSubjectModalOpen(true);
  }

  function openEditSubjectModal(subject) {
    setEditingSubject(subject);
    setSubjectForm({
      subjectCode: subject.subject_code,
      subjectName: subject.subject_name,
      maxAbsence: String(subject.max_absence),
    });
    setSubjectModalOpen(true);
  }

  async function handleSaveSubject(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const msg = editingSubject
        ? await updateSubject(editingSubject.id, subjectForm)
        : await addSubject(subjectForm);
      setSubjectModalOpen(false);
      await loadData();
      showFeedback('success', msg);
    } catch (err) {
      showFeedback('error', err.message || 'บันทึกรายวิชาไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteSubject(subject) {
    setConfirmModal({
      kind: 'subject',
      title: 'ยืนยันการลบรายวิชา',
      message: `ต้องการลบรายวิชา "${subject.subject_code} ${subject.subject_name}" หรือไม่?`,
      detail: 'ประวัติการขาดเรียนเดิมของวิชานี้จะยังคงถูกเก็บไว้ในหน้าประวัติ',
      confirmLabel: 'ลบรายวิชา',
      item: subject,
    });
  }

  // จัดการ Modal บันทึกการขาดเรียน
  function openAddAbsenceModal(defaultSubjectId = '') {
    if (subjects.length === 0) {
      showFeedback('error', 'กรุณาเพิ่มรายวิชาอย่างน้อย 1 วิชาก่อนบันทึก');
      setActiveTab('subjects');
      return;
    }
    setEditingAbsence(null);
    setAbsenceForm(
      createEmptyAbsenceForm(defaultSubjectId || subjects[0]?.id || '')
    );
    setAbsenceModalOpen(true);
  }

  function openEditAbsenceModal(record) {
    setEditingAbsence(record);
    setAbsenceForm({
      date: record.absence_date,
      subjectId: record.subject_id || '',
      type: record.type,
      note: record.note || '',
    });
    setAbsenceModalOpen(true);
  }

  async function handleSaveAbsence(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const isKeepingDeletedSubject =
        editingAbsence && !editingAbsence.subject_id && !absenceForm.subjectId;

      const msg = editingAbsence
        ? await updateAbsence(editingAbsence.id, {
            date: absenceForm.date,
            subjectId: isKeepingDeletedSubject ? null : absenceForm.subjectId,
            type: absenceForm.type,
            note: absenceForm.note,
          })
        : await addAbsence(absenceForm);

      setAbsenceModalOpen(false);
      await loadData();
      showFeedback('success', msg);
    } catch (err) {
      showFeedback('error', err.message || 'บันทึกข้อมูลไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteAbsence(record) {
    const label = record.subjects?.subject_name || record.subject_name_snapshot;
    setConfirmModal({
      kind: 'absence',
      title: 'ยืนยันการลบประวัติ',
      message: `ต้องการลบบันทึก "${label}" วันที่ ${formatThaiDate(record.absence_date)} (${record.type}) หรือไม่?`,
      detail: 'เมื่อลบแล้วจะไม่สามารถกู้คืนรายการนี้ได้',
      confirmLabel: 'ลบบันทึก',
      item: record,
    });
  }

  async function handleConfirmDelete() {
    if (!confirmModal || saving) return;
    setSaving(true);
    try {
      if (confirmModal.kind === 'subject') {
        const subject = confirmModal.item;
        const msg = await deleteSubject(subject.id);
        if (filterSubject === subject.id) setFilterSubject('all');
        setConfirmModal(null);
        await loadData();
        showFeedback('success', msg);
      } else {
        const record = confirmModal.item;
        const msg = await deleteAbsence(record.id);
        setConfirmModal(null);
        await loadData();
        showFeedback('success', msg);
      }
    } catch (err) {
      const fallback =
        confirmModal.kind === 'subject'
          ? 'ลบรายวิชาไม่สำเร็จ'
          : 'ลบประวัติไม่สำเร็จ';
      setConfirmModal(null);
      showFeedback('error', err.message || fallback);
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
  }

  if (!isSupabaseConfigured) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h2>ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase</h2>
          <p className="muted-text">
            กรุณาสร้างไฟล์ <code>.env.local</code> ที่โฟลเดอร์นอกสุดของโปรเจกต์
            แล้วใส่ค่า <code>VITE_SUPABASE_URL</code> และ{' '}
            <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> จากนั้นปิดและรัน{' '}
            <code>npm run dev</code> ใหม่อีกครั้ง
          </p>
        </div>
      </div>
    );
  }

  if (authLoading) {
    return <div className="center-loading">กำลังตรวจสอบสถานะผู้ใช้...</div>;
  }

  if (!session) {
    return <AuthView />;
  }

  return (
    <div className="app-shell">
      {/* Header */}
      <header className="topbar">
        <div className="container topbar-inner">
          <div className="brand">
            <div className="brand-icon">
              <Calendar size={20} />
            </div>
            <div>
              <h1>ระบบบันทึกการขาดเรียน</h1>
              <span className="brand-sub">
                นับรวม ขาด • ป่วย • ลากิจ • สาย = 1 ครั้งเท่ากัน
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <span className="user-pill" title={session.user.email}>
              <User size={14} />
              <span className="user-email">{session.user.email}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={loadData}
              disabled={loading}
              title="รีเฟรชข้อมูล"
            >
              <RefreshCw size={16} className={loading ? 'spin' : ''} />
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleSignOut}
              title="ออกจากระบบ"
            >
              <LogOut size={16} />
              <span className="hide-mobile">ออก</span>
            </button>
          </div>
        </div>
      </header>

      <main className="container main-content">
        {/* แจ้งเตือนผลลัพธ์ */}
        {feedback && (
          <div
            className={`alert ${
              feedback.type === 'error' ? 'alert-error' : 'alert-success'
            }`}
          >
            {feedback.type === 'error' ? (
              <AlertTriangle size={16} />
            ) : (
              <CheckCircle2 size={16} />
            )}
            <span>{feedback.text}</span>
            <button
              type="button"
              className="alert-close"
              onClick={() => setFeedback(null)}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* แถบเมนูแท็บ + ปุ่มเพิ่มด่วน */}
        <div className="toolbar">
          <nav className="tabs">
            <button
              type="button"
              className={activeTab === 'dashboard' ? 'tab active' : 'tab'}
              onClick={() => setActiveTab('dashboard')}
            >
              <LayoutDashboard size={16} />
              ภาพรวม
            </button>
            <button
              type="button"
              className={activeTab === 'history' ? 'tab active' : 'tab'}
              onClick={() => setActiveTab('history')}
            >
              <ClipboardList size={16} />
              ประวัติ ({absences.length})
            </button>
            <button
              type="button"
              className={activeTab === 'subjects' ? 'tab active' : 'tab'}
              onClick={() => setActiveTab('subjects')}
            >
              <BookOpen size={16} />
              รายวิชา ({subjects.length})
            </button>
          </nav>

          <div className="toolbar-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={openAddSubjectModal}
            >
              <Plus size={16} />
              เพิ่มวิชา
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openAddAbsenceModal()}
            >
              <Plus size={16} />
              บันทึกการขาดเรียน
            </button>
          </div>
        </div>

        {(loading || isInitialLoading) && subjects.length === 0 && absences.length === 0 ? (
          <div className="empty-card">กำลังโหลดข้อมูล...</div>
        ) : (
          <>
            {/* แท็บที่ 1: ภาพรวม Dashboard */}
            {activeTab === 'dashboard' && (
              <section className="section-stack">
                <div className="stats-grid">
                  <div className="stat-card">
                    <span className="stat-label">รายวิชาทั้งหมด</span>
                    <strong className="stat-value">
                      {overview.totalSubjects}
                    </strong>
                    <span className="stat-note">วิชาที่กำลังติดตาม</span>
                  </div>

                  <div className="stat-card">
                    <span className="stat-label">ขาดเรียนรวมทุกเหตุผล</span>
                    <strong className="stat-value">
                      {overview.totalAbsences}
                    </strong>
                    <span className="stat-note">
                      รวม ขาด / ป่วย / ลากิจ / สาย
                      {overview.deletedSubjectAbsences > 0
                        ? ` (วิชาที่ลบแล้ว ${overview.deletedSubjectAbsences} ครั้ง)`
                        : ''}
                    </span>
                  </div>

                  <div className="stat-card">
                    <span className="stat-label">ใกล้เต็ม / เกินโควตา</span>
                    <strong
                      className={`stat-value ${
                        overview.overQuotaCount > 0
                          ? 'text-danger'
                          : overview.riskSubjectsCount > 0
                            ? 'text-warning'
                            : 'text-success'
                      }`}
                    >
                      {overview.riskSubjectsCount}
                    </strong>
                    <span className="stat-note">
                      {overview.overQuotaCount > 0
                        ? `เกินโควตาแล้ว ${overview.overQuotaCount} วิชา`
                        : 'วิชาที่ต้องระวัง (≥ 75%)'}
                    </span>
                  </div>
                </div>

                {summary.length === 0 ? (
                  <div className="empty-card">
                    <h3>ยังไม่มีรายวิชาในระบบ</h3>
                    <p>เริ่มต้นด้วยการเพิ่มรายวิชาพร้อมกำหนดโควตาการขาดเรียน</p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={openAddSubjectModal}
                    >
                      <Plus size={16} />
                      เพิ่มรายวิชาแรก
                    </button>
                  </div>
                ) : (
                  <>
                    {summary.length > 1 && (
                      <p className="reorder-hint">
                        กดค้างที่การ์ดวิชา หรือจับไอคอน ⋮⋮ เพื่อลากสลับลำดับได้
                      </p>
                    )}

                    <div className="subjects-grid">
                      {summary.map((item) => {
                        const isDraggingSource = dragState?.draggedId === item.id;
                        const isPending = pendingDragId === item.id;

                        return (
                          <article
                            key={item.id}
                            ref={(el) => {
                              if (el) {
                                cardRefs.current.set(item.id, el);
                              } else {
                                cardRefs.current.delete(item.id);
                              }
                            }}
                            onPointerDown={(e) => startSubjectDrag(e, item, false)}
                            className={`subject-card status-${item.status}${
                              isPending ? ' is-drag-pending' : ''
                            }${isDraggingSource ? ' is-dragging-source' : ''}`}
                          >
                            <div className="subject-card-top">
                              <div className="subject-heading">
                                {summary.length > 1 && (
                                  <button
                                    type="button"
                                    className="drag-handle"
                                    title="ลากเพื่อจัดลำดับวิชา"
                                    aria-label={`ลากเพื่อย้ายวิชา ${item.subject_name}`}
                                    onPointerDown={(e) => {
                                      e.stopPropagation();
                                      startSubjectDrag(e, item, true);
                                    }}
                                  >
                                    <GripVertical size={18} />
                                  </button>
                                )}
                                <div>
                                  <span className="subject-code">
                                    {item.subject_code}
                                  </span>
                                  <h3>{item.subject_name}</h3>
                                </div>
                              </div>

                              <span className={`status-pill pill-${item.status}`}>
                                {item.isOverQuota
                                  ? `เกิน ${item.overBy} ครั้ง`
                                  : item.isFullQuota
                                    ? 'เต็มโควตา'
                                    : item.status === 'warning'
                                      ? 'ใกล้เต็ม'
                                      : `เหลือ ${item.remaining} ครั้ง`}
                              </span>
                            </div>

                            <div className="quota-row">
                              <div>
                                <strong>{item.absentCount}</strong>
                                <span className="quota-max">
                                  {' '}
                                  / {item.maxAbsence} ครั้ง
                                </span>
                              </div>
                              <span className="quota-percent">
                                {item.percentage}%
                              </span>
                            </div>

                            <div className="progress-track">
                              <div
                                className={`progress-fill fill-${item.status}`}
                                style={{ width: `${item.barPercentage}%` }}
                              />
                            </div>

                            <div className="breakdown-row">
                              {ABSENCE_TYPES.map((type) => (
                                <span
                                  key={type}
                                  className={`breakdown-chip ${
                                    item.breakdown[type] > 0
                                      ? getTypeClassName(type)
                                      : 'badge-muted'
                                  }`}
                                >
                                  {type} {item.breakdown[type]}
                                </span>
                              ))}
                            </div>

                            <div className="subject-card-actions">
                              <button
                                type="button"
                                className="btn btn-soft"
                                onClick={() => openAddAbsenceModal(item.id)}
                              >
                                <Plus size={15} />
                                บันทึกเพิ่ม
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost"
                                onClick={() => {
                                  setFilterSubject(item.id);
                                  setFilterType('all');
                                  setActiveTab('history');
                                }}
                              >
                                ดูประวัติ
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>
            )}

            {/* แท็บที่ 2: ประวัติย้อนหลัง */}
            {activeTab === 'history' && (
              <section className="panel">
                <div className="panel-header">
                  <h2>ประวัติการขาดเรียนทั้งหมด</h2>
                  <p className="muted-text">
                    แสดง {filteredAbsences.length} จาก {absences.length} รายการ
                  </p>
                </div>

                <div className="filters-row">
                  <div className="input-with-icon filter-search">
                    <Search size={16} />
                    <input
                      type="text"
                      placeholder="ค้นหาชื่อวิชา รหัสวิชา หรือหมายเหตุ..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  <select
                    value={filterSubject}
                    onChange={(e) => setFilterSubject(e.target.value)}
                  >
                    <option value="all">ทุกรายวิชา</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.subject_code} - {s.subject_name}
                      </option>
                    ))}
                    {overview.deletedSubjectAbsences > 0 && (
                      <option value="__deleted__">รายวิชาที่ลบไปแล้ว</option>
                    )}
                  </select>

                  <select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                  >
                    <option value="all">ทุกประเภท</option>
                    {ABSENCE_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>

                {filteredAbsences.length === 0 ? (
                  <div className="empty-inline">
                    ยังไม่มีรายการที่ตรงกับตัวกรอง
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>วันที่</th>
                          <th>รายวิชา</th>
                          <th>ประเภท</th>
                          <th>หมายเหตุ</th>
                          <th className="col-actions">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAbsences.map((record) => {
                          const isDeleted = !record.subject_id;
                          const displayName =
                            record.subjects?.subject_name ||
                            record.subject_name_snapshot;
                          const displayCode = record.subjects?.subject_code;

                          return (
                            <tr key={record.id}>
                              <td className="nowrap">
                                {formatThaiDate(record.absence_date)}
                              </td>
                              <td>
                                <div className="cell-title">
                                  {displayCode && (
                                    <span className="mini-code">
                                      {displayCode}
                                    </span>
                                  )}
                                  <span>{displayName}</span>
                                  {isDeleted && (
                                    <span className="deleted-tag">
                                      ลบวิชาแล้ว
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`type-badge ${getTypeClassName(
                                    record.type
                                  )}`}
                                >
                                  {record.type}
                                </span>
                              </td>
                              <td className="note-cell">
                                {record.note || '-'}
                              </td>
                              <td className="col-actions">
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="แก้ไข"
                                  onClick={() => openEditAbsenceModal(record)}
                                >
                                  <Pencil size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn danger"
                                  title="ลบ"
                                  onClick={() => requestDeleteAbsence(record)}
                                  disabled={saving}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* แท็บที่ 3: จัดการรายวิชา */}
            {activeTab === 'subjects' && (
              <section className="panel">
                <div className="panel-header-row">
                  <div>
                    <h2>จัดการรายวิชา</h2>
                    <p className="muted-text">
                      ตั้งโควตาและกดลูกศรขึ้น/ลงเพื่อจัดลำดับรายวิชา
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={openAddSubjectModal}
                  >
                    <Plus size={16} />
                    เพิ่มรายวิชา
                  </button>
                </div>

                {summary.length === 0 ? (
                  <div className="empty-inline">
                    ยังไม่มีรายวิชา กดปุ่ม &ldquo;เพิ่มรายวิชา&rdquo; เพื่อเริ่มต้น
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>ลำดับ</th>
                          <th>รหัสวิชา</th>
                          <th>ชื่อวิชา</th>
                          <th>ขาดไปแล้ว</th>
                          <th>โควตาสูงสุด</th>
                          <th className="col-actions">จัดการ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.map((subject, index) => (
                          <tr key={subject.id}>
                            <td className="nowrap">
                              <div className="order-controls">
                                <span className="order-number">
                                  {index + 1}
                                </span>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="เลื่อนขึ้น"
                                  onClick={() =>
                                    moveSubjectByOffset(subject.id, -1)
                                  }
                                  disabled={saving || index === 0}
                                >
                                  <ArrowUp size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn"
                                  title="เลื่อนลง"
                                  onClick={() =>
                                    moveSubjectByOffset(subject.id, 1)
                                  }
                                  disabled={
                                    saving || index === summary.length - 1
                                  }
                                >
                                  <ArrowDown size={15} />
                                </button>
                              </div>
                            </td>
                            <td className="nowrap">
                              <span className="mini-code">
                                {subject.subject_code}
                              </span>
                            </td>
                            <td>{subject.subject_name}</td>
                            <td className="nowrap">
                              {subject.absentCount} ครั้ง
                            </td>
                            <td className="nowrap">
                              {subject.maxAbsence} ครั้ง
                            </td>
                            <td className="col-actions">
                              <button
                                type="button"
                                className="icon-btn"
                                title="แก้ไขรายวิชา"
                                onClick={() => openEditSubjectModal(subject)}
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn danger"
                                title="ลบรายวิชา"
                                onClick={() => requestDeleteSubject(subject)}
                                disabled={saving}
                              >
                                <Trash2 size={15} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* การ์ดลอยระหว่างกดค้างลากสลับลำดับ */}
      {dragState && (
        <div
          className="drag-preview"
          style={{
            transform: `translate3d(${dragState.x}px, ${dragState.y}px, 0) translate(-50%, -50%)`,
          }}
        >
          <GripVertical size={18} className="drag-preview-icon" />
          <div>
            <span className="subject-code">{dragState.subjectCode}</span>
            <div className="drag-preview-name">{dragState.subjectName}</div>
          </div>
        </div>
      )}

      {/* Modal เพิ่ม/แก้ไขรายวิชา */}
      {subjectModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => !saving && setSubjectModalOpen(false)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingSubject ? 'แก้ไขรายวิชา' : 'เพิ่มรายวิชาใหม่'}</h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSubjectModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveSubject} className="form-stack">
              <label className="field">
                <span>รหัสวิชา</span>
                <input
                  type="text"
                  placeholder="เช่น CS101"
                  value={subjectForm.subjectCode}
                  onChange={(e) =>
                    setSubjectForm((prev) => ({
                      ...prev,
                      subjectCode: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>ชื่อวิชา</span>
                <input
                  type="text"
                  placeholder="เช่น การเขียนโปรแกรมเบื้องต้น"
                  value={subjectForm.subjectName}
                  onChange={(e) =>
                    setSubjectForm((prev) => ({
                      ...prev,
                      subjectName: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>โควตาขาดเรียนสูงสุด (ครั้ง)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={subjectForm.maxAbsence}
                  onChange={(e) =>
                    setSubjectForm((prev) => ({
                      ...prev,
                      maxAbsence: e.target.value,
                    }))
                  }
                  required
                />
              </label>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSubjectModalOpen(false)}
                  disabled={saving}
                >
                  ยกเลิก
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'กำลังบันทึก...' : 'บันทึก'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal เพิ่ม/แก้ไขบันทึกการขาดเรียน */}
      {absenceModalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => !saving && setAbsenceModalOpen(false)}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                {editingAbsence ? 'แก้ไขประวัติการขาดเรียน' : 'บันทึกการขาดเรียน'}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setAbsenceModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveAbsence} className="form-stack">
              <label className="field">
                <span>วันที่</span>
                <input
                  type="date"
                  value={absenceForm.date}
                  onChange={(e) =>
                    setAbsenceForm((prev) => ({ ...prev, date: e.target.value }))
                  }
                  required
                />
              </label>

              <label className="field">
                <span>รายวิชา</span>
                <select
                  value={absenceForm.subjectId}
                  onChange={(e) =>
                    setAbsenceForm((prev) => ({
                      ...prev,
                      subjectId: e.target.value,
                    }))
                  }
                  required={!(editingAbsence && !editingAbsence.subject_id)}
                >
                  {editingAbsence && !editingAbsence.subject_id && (
                    <option value="">
                      คงไว้เป็น: {editingAbsence.subject_name_snapshot}{' '}
                      (ลบวิชาแล้ว)
                    </option>
                  )}
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.subject_code} - {subject.subject_name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="field">
                <span>ประเภท (ทุกเหตุผลนับเป็นขาด 1 ครั้ง)</span>
                <div className="type-selector">
                  {ABSENCE_TYPES.map((type) => (
                    <button
                      key={type}
                      type="button"
                      className={`type-option ${
                        absenceForm.type === type ? 'selected' : ''
                      }`}
                      onClick={() =>
                        setAbsenceForm((prev) => ({ ...prev, type }))
                      }
                    >
                      {type}
                    </button>
                  ))}
                </div>
              </div>

              <label className="field">
                <span>หมายเหตุ ({absenceForm.note.length}/500)</span>
                <textarea
                  rows="3"
                  maxLength={500}
                  placeholder="รายละเอียดเพิ่มเติม (ถ้ามี)"
                  value={absenceForm.note}
                  onChange={(e) =>
                    setAbsenceForm((prev) => ({ ...prev, note: e.target.value }))
                  }
                />
              </label>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setAbsenceModalOpen(false)}
                  disabled={saving}
                >
                  ยกเลิก
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'กำลังบันทึก...' : 'บันทึก'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal ยืนยันการลบ */}
      {confirmModal && (
        <div
          className="modal-backdrop"
          onClick={() => !saving && setConfirmModal(null)}
        >
          <div
            className="modal modal-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-body">
              <div className="confirm-icon">
                <Trash2 size={24} />
              </div>
              <h3 id="confirm-modal-title">{confirmModal.title}</h3>
              <p className="confirm-message">{confirmModal.message}</p>
              {confirmModal.detail && (
                <p className="confirm-detail">{confirmModal.detail}</p>
              )}
            </div>

            <div className="confirm-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmModal(null)}
                disabled={saving}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleConfirmDelete}
                disabled={saving}
              >
                {saving ? 'กำลังลบ...' : confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}