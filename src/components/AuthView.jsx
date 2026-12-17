import { useState } from 'react';
import { Calendar, Lock, Mail } from 'lucide-react';
import { supabase } from '../lib/supabase';

function translateAuthError(message = '') {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  }
  if (lower.includes('email not confirmed')) {
    return 'บัญชีนี้ยังไม่ได้ยืนยันอีเมล กรุณาตรวจสอบกล่องข้อความ';
  }
  if (lower.includes('user already registered')) {
    return 'อีเมลนี้ถูกใช้งานแล้ว';
  }
  if (lower.includes('password should be at least')) {
    return 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร';
  }
  return message || 'เกิดข้อผิดพลาดในการยืนยันตัวตน';
}

export default function AuthView() {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('กรุณากรอกอีเมลและรหัสผ่าน');
      return;
    }

    if (mode === 'signup' && password.length < 6) {
      setError('รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (signInError) throw signInError;
      } else {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
        });
        if (signUpError) throw signUpError;

        if (!data.session) {
          setMessage(
            'สมัครสมาชิกเรียบร้อย กรุณาตรวจสอบอีเมลเพื่อกดลิงก์ยืนยันก่อนเข้าสู่ระบบ'
          );
          setMode('login');
        }
      }
    } catch (err) {
      setError(translateAuthError(err.message));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-icon">
            <Calendar size={24} />
          </div>
          <div>
            <h1>ระบบบันทึกการขาดเรียน</h1>
            <p>นับรวม ขาด • ป่วย • ลากิจ • สาย เป็นโควตาเดียวกัน</p>
          </div>
        </div>

        <div className="auth-tabs">
          <button
            type="button"
            className={mode === 'login' ? 'auth-tab active' : 'auth-tab'}
            onClick={() => {
              setMode('login');
              setError('');
              setMessage('');
            }}
          >
            เข้าสู่ระบบ
          </button>
          <button
            type="button"
            className={mode === 'signup' ? 'auth-tab active' : 'auth-tab'}
            onClick={() => {
              setMode('signup');
              setError('');
              setMessage('');
            }}
          >
            สมัครสมาชิก
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {message && <div className="alert alert-success">{message}</div>}

        <form onSubmit={handleSubmit} className="form-stack">
          <label className="field">
            <span>อีเมล</span>
            <div className="input-with-icon">
              <Mail size={16} />
              <input
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>
          </label>

          <label className="field">
            <span>รหัสผ่าน</span>
            <div className="input-with-icon">
              <Lock size={16} />
              <input
                type="password"
                placeholder={
                  mode === 'signup' ? 'อย่างน้อย 6 ตัวอักษร' : 'กรอกรหัสผ่าน'
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                required
              />
            </div>
          </label>

          <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
            {loading
              ? 'กำลังดำเนินการ...'
              : mode === 'login'
                ? 'เข้าสู่ระบบ'
                : 'สร้างบัญชีใหม่'}
          </button>
        </form>
      </div>
    </div>
  );
}