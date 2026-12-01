import { useState, useEffect } from "react";
import { authApi } from "../api";
import "./styles/Login.css";
import "./styles/Register.css";

const FACULTIES = [
  "Fakulti Teknologi dan Kejuruteraan Elektronik dan Komputer (FTKEK)",
  "Fakulti Teknologi dan Kejuruteraan Elektrik (FTKE)",
  "Fakulti Teknologi dan Kejuruteraan Mekanikal (FTKM)",
  "Fakulti Teknologi dan Kejuruteraan Industri dan Pembuatan (FTKIP)",
  "Fakulti Teknologi Maklumat dan Komunikasi (FTMK)",
  "Fakulti Kecerdasan Buatan dan Keselamatan Siber (FAIX)",
  "Fakulti Pengurusan Teknologi dan Teknousahawanan (FPTT)",
];

export default function Register({ dark, setDark, onLogin, onBack }) {
  const [form,    setForm]    = useState({ fullName:"", studentId:"", email:"", faculty:"", program:"", year:"Year 1", password:"", confirm:"" });
  const [errors,  setErrors]  = useState({});
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPw,  setShowPw]  = useState(false);
  const [showCf,  setShowCf]  = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  const set = (k, v) => { setForm(f => ({...f, [k]: v})); setErrors(e => ({...e, [k]: ""})); };

  const validate = () => {
    const e = {};
    if (!form.fullName.trim())        e.fullName  = "Full name is required.";
    if (!/^B\d{9}$/i.test(form.studentId.trim()))
                                      e.studentId = "Must be B + 9 digits (e.g. B012345678).";
    if (!form.email.toLowerCase().endsWith("@student.utem.edu.my"))
                                      e.email     = "Must use your UTeM student email.";
    if (!form.faculty)                e.faculty   = "Please select your faculty.";
    if (!form.program.trim())         e.program   = "Program name is required.";
    if (form.password.length < 8)    e.password  = "Password must be at least 8 characters.";
    if (form.password !== form.confirm) e.confirm = "Passwords do not match.";
    return e;
  };

  const handleSubmit = async () => {
    const e = validate();
    if (Object.keys(e).length) { setErrors(e); return; }
    setLoading(true);
    try {
      const data = await authApi.register({
        fullName:  form.fullName,
        studentId: form.studentId.toUpperCase(),
        email:     form.email,
        faculty:   form.faculty,
        program:   form.program,
        year:      form.year,
        password:  form.password,
      });
      setSuccess(true);
      setTimeout(() => onLogin(data.user), 1800);
    } catch (err) {
      setErrors({ submit: err.message || "Registration failed." });
    } finally {
      setLoading(false);
    }
  };

  if (success) return (
    <div className="login-page">
      <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",
        minHeight:"100vh",gap:16,textAlign:"center",background:"var(--root-bg)"}}>
        <div style={{fontSize:60}}>🎉</div>
        <h2 style={{fontFamily:"'DM Serif Display',serif",fontSize:28,color:"var(--form-h2)"}}>Account Created!</h2>
        <p style={{fontSize:15,color:"var(--form-sub)"}}>Welcome, {form.fullName.split(" ")[0]}! Redirecting to your dashboard…</p>
      </div>
    </div>
  );

  return (
    <div className="login-page">
      <div className="login-wrapper" style={{minHeight:"100vh"}}>
        <button className="theme-toggle" onClick={() => setDark(!dark)}>{dark?"☀️":"🌙"}</button>

        {/* LEFT */}
        <div className="login-left">
          <div className="blob-mid"/>
          <div className="logo">
            <div className="logo-icon">
              <svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg>
            </div>
            <span className="logo-name">SmartStudy Assistant</span>
          </div>
          <div className="hero">
            <h1>Join SmartStudy<br/><em>today.</em></h1>
            <p>Create your account with your UTeM student email and start simplifying your studies with AI-powered tools.</p>
          </div>
          <div className="left-footer">UTeM Students Only &nbsp;·&nbsp; Powered by Llama 3 + Ollama</div>
        </div>

        {/* RIGHT */}
        <div className="login-right" style={{overflowY:"auto", paddingTop:40, paddingBottom:40}}>
          <div className="form-inner">
            <button className="back-btn" type="button" onClick={onBack}>
              ← Back to Sign In
            </button>

            <div className="form-header">
              <h2>Create Account</h2>
              <p>Already have an account? <span style={{cursor:"pointer"}} onClick={onBack}>Sign in here</span></p>
            </div>

            {errors.submit && (
              <div style={{background:"#fee2e2",border:"1px solid #fca5a5",color:"#b91c1c",
                borderRadius:8,padding:"10px 14px",fontSize:13,marginBottom:12}}>
                ⚠️ {errors.submit}
              </div>
            )}

            {[
              { key:"fullName",  label:"Full Name",        type:"text",  placeholder:"e.g. Ahmad Firdaus bin Abdullah" },
              { key:"studentId", label:"Student ID",       type:"text",  placeholder:"e.g. B012345678" },
              { key:"email",     label:"UTeM Student Email",type:"email", placeholder:"B012345678@student.utem.edu.my" },
              { key:"program",   label:"Program",          type:"text",  placeholder:"e.g. Bachelor of Computer Science" },
            ].map(f => (
              <div className="field" key={f.key}>
                <label htmlFor={f.key}>{f.label}</label>
                <input id={f.key} type={f.type} placeholder={f.placeholder}
                  value={form[f.key]}
                  onChange={e => set(f.key, f.key==="studentId" ? e.target.value.toUpperCase() : e.target.value)}
                  className={errors[f.key] ? "input-err" : ""} />
                {errors[f.key] && <span className="err-msg">{errors[f.key]}</span>}
                {f.key==="email" && !errors.email && form.email.toLowerCase().endsWith("@student.utem.edu.my") &&
                  <span className="ok-msg">✅ Valid UTeM student email</span>}
              </div>
            ))}

            <div className="field">
              <label htmlFor="faculty">Faculty</label>
              <select id="faculty" className={`field-select${errors.faculty?" input-err":""}`}
                value={form.faculty} onChange={e=>set("faculty",e.target.value)}>
                <option value="">Select your faculty…</option>
                {FACULTIES.map(f=><option key={f} value={f}>{f}</option>)}
              </select>
              {errors.faculty && <span className="err-msg">{errors.faculty}</span>}
            </div>

            <div className="field">
              <label htmlFor="year">Year of Study</label>
              <select id="year" className="field-select" value={form.year} onChange={e=>set("year",e.target.value)}>
                {["Year 1","Year 2","Year 3","Year 4"].map(y=><option key={y}>{y}</option>)}
              </select>
            </div>

            {[
              { key:"password", label:"Password",         show:showPw, toggle:()=>setShowPw(!showPw), placeholder:"Min. 8 characters" },
              { key:"confirm",  label:"Confirm Password", show:showCf, toggle:()=>setShowCf(!showCf), placeholder:"Re-enter your password" },
            ].map(f => (
              <div className="field" key={f.key}>
                <label>{f.label}</label>
                <div className="pw-wrap">
                  <input type={f.show?"text":"password"} placeholder={f.placeholder}
                    value={form[f.key]} onChange={e=>set(f.key,e.target.value)}
                    className={errors[f.key]?"input-err":""} />
                  <button className="pw-eye" type="button" onClick={f.toggle}>{f.show?"🙈":"👁️"}</button>
                </div>
                {errors[f.key] && <span className="err-msg">{errors[f.key]}</span>}
              </div>
            ))}

            <button className="btn-signin" style={{marginTop:6}} type="button"
              onClick={handleSubmit} disabled={loading}>
              {loading ? "Creating account…" : "🎓 Create Account"}
            </button>

            <p className="footer-note" style={{marginTop:14}}>
              By registering you agree to our <a href="#">Terms of Use</a> &amp; <a href="#">Privacy Policy</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}