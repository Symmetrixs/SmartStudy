import { useState, useEffect } from "react";
import { authApi } from "../api";
import "./styles/Login.css";

export default function ForgotPassword({ dark, setDark, onBack }) {
  const [studentId, setStudentId] = useState("");
  const [email,     setEmail]     = useState("");
  const [newPw,     setNewPw]     = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [error,     setError]     = useState("");
  const [success,   setSuccess]   = useState(false);
  const [loading,   setLoading]   = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  const handleSubmit = async () => {
    setError("");
    if (!studentId.trim() || !email.trim() || !newPw || !confirmPw) {
      setError("Please fill in all fields.");
      return;
    }
    if (newPw.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPw !== confirmPw) {
      setError("Passwords don't match.");
      return;
    }

    setLoading(true);
    try {
      await authApi.resetPassword({
        studentId: studentId.trim().toUpperCase(),
        email: email.trim().toLowerCase(),
        newPassword: newPw,
      });
      setSuccess(true);
    } catch (e) {
      setError(e.message || "Couldn't reset your password. Please try again.");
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

        {/* LEFT — same hero as Login, for visual consistency */}
        <div className="login-left">
          <div className="blob-mid" />
          <div className="logo">
            <div className="logo-icon">
              <svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg>
            </div>
            <span className="logo-name">SmartStudy Assistant</span>
          </div>
          <div className="hero">
            <h1>Forgot your<br/><em>password?</em></h1>
            <p>No worries — verify your Student ID and registered UTeM email to set a new one. No email link needed.</p>
          </div>
          <div className="left-footer">UTeM Students Only &nbsp;·&nbsp; Powered by Llama 3 + Ollama</div>
        </div>

        {/* RIGHT */}
        <div className="login-right">
          <div className="form-inner">
            {success ? (
              <>
                <div className="form-header">
                  <h2>Password reset ✅</h2>
                  <p>You can now sign in with your new password.</p>
                </div>
                <button className="btn-signin" type="button" onClick={onBack}>
                  <span>🔑</span> Back to Sign In
                </button>
              </>
            ) : (
              <>
                <div className="form-header">
                  <h2>Reset your password</h2>
                  <p>Confirm your Student ID and registered email to continue.</p>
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
                  <label htmlFor="email">Registered Email</label>
                  <input id="email" type="email" placeholder="e.g. B012345678@student.utem.edu.my"
                    value={email}
                    onChange={e => { setEmail(e.target.value); setError(""); }}
                    onKeyDown={handleKey}
                    autoComplete="email" />
                </div>

                <div className="field">
                  <label htmlFor="newPw">New Password</label>
                  <input id="newPw" type="password" placeholder="At least 8 characters"
                    value={newPw}
                    onChange={e => { setNewPw(e.target.value); setError(""); }}
                    onKeyDown={handleKey}
                    autoComplete="new-password" />
                </div>

                <div className="field">
                  <label htmlFor="confirmPw">Confirm New Password</label>
                  <input id="confirmPw" type="password" placeholder="Re-enter new password"
                    value={confirmPw}
                    onChange={e => { setConfirmPw(e.target.value); setError(""); }}
                    onKeyDown={handleKey}
                    autoComplete="new-password" />
                </div>

                <button className="btn-signin" type="button" onClick={handleSubmit} disabled={loading}>
                  {loading ? "Resetting…" : <><span>🔒</span> Reset Password</>}
                </button>

                <p className="footer-note" style={{marginTop:20}}>
                  Remembered your password?{" "}
                  <a href="#" onClick={e=>{ e.preventDefault(); onBack(); }}>Back to Sign In</a>
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
