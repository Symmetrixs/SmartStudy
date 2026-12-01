import { useState, useEffect } from "react";
import { authApi } from "../api";
import "./styles/Login.css";

export default function Login({ dark, setDark, onLogin, onRegister, onForgotPassword }) {
  const [studentId, setStudentId] = useState("");
  const [password,  setPassword]  = useState("");
  const [error,     setError]     = useState("");
  const [loading,   setLoading]   = useState(false);
  const [showPw,    setShowPw]    = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  const handleSubmit = async () => {
    setError("");
    if (!studentId.trim() || !password) { setError("Please enter your Student ID and password."); return; }
    setLoading(true);
    try {
      const data = await authApi.login({ studentId: studentId.trim().toUpperCase(), password });
      onLogin(data.user);
    } catch (e) {
      setError(e.message || "Login failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleKey = (e) => { if (e.key === "Enter") handleSubmit(); };

  return (
    <div className="login-page">
      <div className="login-wrapper">
        <button className="theme-toggle" onClick={() => setDark(!dark)} title={dark?"Light mode":"Dark mode"}>
          {dark ? "☀️" : "🌙"}
        </button>

        {/* LEFT */}
        <div className="login-left">
          <div className="blob-mid" />
          <div className="logo">
            <div className="logo-icon">
              <svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg>
            </div>
            <span className="logo-name">SmartStudy Assistant</span>
          </div>
          <div className="hero">
            <h1>Study smarter,<br/><em>not harder.</em></h1>
            <p>Your AI-powered companion for UTeM — simplify notes, practise with quizzes, and stay on schedule, all in one place.</p>
            <div className="features">
              <div className="feature"><div className="feat-icon">📄</div><div className="feat-body"><strong>AI Note Simplification</strong><span>Complex lecture notes condensed into exam-ready summaries.</span></div></div>
              <div className="feature"><div className="feat-icon">💬</div><div className="feat-body"><strong>RAG-Powered Chatbot</strong><span>Ask questions — answers scoped to your own course materials.</span></div></div>
              <div className="feature"><div className="feat-icon">📝</div><div className="feat-body"><strong>Quiz Generator</strong><span>Auto-generate MCQ & structured quizzes from your materials.</span></div></div>
              <div className="feature"><div className="feat-icon">🗓️</div><div className="feat-body"><strong>Study Scheduler</strong><span>Plan sessions and get in-app reminders automatically.</span></div></div>
            </div>
          </div>
          <div className="left-footer">UTeM Students Only &nbsp;·&nbsp; Powered by Llama 3 + Ollama</div>
        </div>

        {/* RIGHT */}
        <div className="login-right">
          <div className="form-inner">
            <div className="form-header">
              <h2>Welcome back</h2>
              <p>Sign in with your UTeM student account</p>
            </div>

            {error && (
              <div style={{ background:"#fee2e2", border:"1px solid #fca5a5", color:"#b91c1c",
                borderRadius:8, padding:"10px 14px", fontSize:13, marginBottom:12 }}>
                ⚠️ {error}
              </div>
            )}

            <div className="field">
              <label htmlFor="studentId">Student ID</label>
              <input id="studentId" type="text" placeholder="e.g. B012345678"
                value={studentId}
                onChange={e => { setStudentId(e.target.value); setError(""); }}
                onKeyDown={handleKey}
                autoComplete="username" />
            </div>

            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="pw-wrap">
                <input id="password" type={showPw ? "text" : "password"} placeholder="••••••••••"
                  value={password}
                  onChange={e => { setPassword(e.target.value); setError(""); }}
                  onKeyDown={handleKey}
                  autoComplete="current-password" />
                <button className="pw-eye" type="button" onClick={() => setShowPw(!showPw)}>
                  {showPw ? "🙈" : "👁️"}
                </button>
              </div>
            </div>

            <div className="form-row">
              <label className="check-label"><input type="checkbox"/> Remember me</label>
              <a href="#" className="forgot" onClick={e=>{ e.preventDefault(); onForgotPassword(); }}>Forgot password?</a>
            </div>

            <button className="btn-signin" type="button" onClick={handleSubmit} disabled={loading}>
              {loading ? "Signing in…" : <><span>🔑</span> Sign In</>}
            </button>

            <p className="footer-note" style={{marginTop:20}}>
              Don&apos;t have an account?{" "}
              <a href="#" onClick={e=>{ e.preventDefault(); onRegister(); }}>Register here</a>
              <br/>
              By signing in you agree to our <a href="#">Terms of Use</a> &amp; <a href="#">Privacy Policy</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}