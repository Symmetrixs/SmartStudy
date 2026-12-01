import { useState, useEffect } from "react";
import { authApi } from "../api";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Profile.css";

const NAV = [
  {icon:"🏠",label:"Dashboard"},{icon:"📄",label:"Notes"},
  {icon:"💬",label:"AI Chatbot"},{icon:"📝",label:"Quiz Generator"},
  {icon:"🗓️",label:"Study Scheduler"},{icon:"📊",label:"Progress"},
];

const FACULTIES = [
  "Fakulti Teknologi dan Kejuruteraan Elektronik dan Komputer (FTKEK)",
  "Fakulti Teknologi dan Kejuruteraan Elektrik (FTKE)",
  "Fakulti Teknologi dan Kejuruteraan Mekanikal (FTKM)",
  "Fakulti Teknologi dan Kejuruteraan Industri dan Pembuatan (FTKIP)",
  "Fakulti Teknologi Maklumat dan Komunikasi (FTMK)",
  "Fakulti Kecerdasan Buatan dan Keselamatan Siber (FAIX)",
  "Fakulti Pengurusan Teknologi dan Teknousahawanan (FPTT)",
];

export default function Profile({ dark, setDark, onNav, user, setUser, onLogout, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, activePage }) {
  const [tab,       setTab]      = useState("profile");
  const [editMode,  setEditMode] = useState(false);
  const [saved,     setSaved]    = useState(false);
  const [pwForm,    setPwForm]   = useState({current:"",newPw:"",confirm:""});
  const [pwErrors,  setPwErrors] = useState({});
  const [pwSuccess, setPwSuccess]= useState(false);
  const [showCur,   setShowCur]  = useState(false);
  const [showNew,   setShowNew]  = useState(false);
  const [showCf,    setShowCf]   = useState(false);
  const [notifs,    setNotifs]   = useState({reminder:true,quiz:true,system:true});
  const [editData,  setEditData] = useState({});

  useEffect(() => { document.documentElement.setAttribute("data-theme", dark?"dark":"light"); }, [dark]);
  useEffect(() => { if(user) setEditData({...user}); }, [user]);

  const navigate = (label) => {
    const map = {Dashboard:"dashboard",Notes:"notes","AI Chatbot":"chatbot","Quiz Generator":"quiz","Study Scheduler":"scheduler",Progress:"progress"};
    if(map[label]) onNav(map[label]);
  };

  const saveProfile = async () => {
    try {
      const res = await authApi.updateProfile({
        full_name: editData.full_name,
        phone:     editData.phone,
        year:      editData.year,
        faculty:   editData.faculty,
        program:   editData.program,
      });
      if (setUser && res.user) setUser(res.user);
      setSaved(true); setEditMode(false);
      setTimeout(()=>setSaved(false),2000);
    } catch(e) { alert(e.message); }
  };

  const changePw = async () => {
    const e = {};
    if (!pwForm.current)              e.current = "Enter your current password.";
    if (pwForm.newPw.length < 8)     e.newPw   = "New password must be at least 8 characters.";
    if (pwForm.newPw!==pwForm.confirm) e.confirm = "Passwords do not match.";
    if (Object.keys(e).length) { setPwErrors(e); return; }
    try {
      await authApi.changePassword({currentPassword:pwForm.current,newPassword:pwForm.newPw});
      setPwSuccess(true); setPwForm({current:"",newPw:"",confirm:""}); setPwErrors({});
      setTimeout(()=>setPwSuccess(false),3000);
    } catch(e) { setPwErrors({current:e.message}); }
  };

  const firstName = user?.full_name?.split(" ")[0] || "K";

  return (
    <div className="profile-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon"><svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg></div>
          <span>SmartStudy<br/>Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n=>(
          <div key={n.label} className="nav-item" onClick={()=>navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span><span>{n.label}</span>
            {n.badge&&<span className="nav-badge">{n.badge}</span>}
          </div>
        ))}
        <div className="sidebar-spacer"/>
        <div className="sidebar-user active-user" onClick={()=>onNav("profile")}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info"><strong>{firstName}</strong><small>View Profile</small></div>
        </div>
      </aside>

      <div className="profile-main">
        <div className="topbar">
          <div><h2>👤 My Profile</h2><p>Manage your account details and preferences</p></div>
          <div className="topbar-actions">
            <button className="topbar-btn" onClick={()=>setDark(!dark)}>{dark?"☀️":"🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "profile"} />
            <button className="topbar-btn" onClick={()=>onNav("dashboard")}>🏠</button>
            <button className="topbar-btn" onClick={onLogout} title="Logout">🚪</button>
          </div>
        </div>

        <div className="profile-content">
          {/* Hero */}
          <div className="hero-card">
            <div className="avatar-big">{firstName[0].toUpperCase()}</div>
            <div className="hero-info">
              <h2>{user?.full_name}</h2>
              <p>{user?.student_id} · {user?.year}</p>
              <p style={{fontSize:13}}>{user?.email}</p>
            </div>
          </div>

          {/* Tabs */}
          <div className="profile-tabs">
            {["profile","security","notifications"].map(t=>(
              <button key={t} className={`ptab${tab===t?" active":""}`} onClick={()=>setTab(t)}>
                {t==="profile"?"👤 Profile Details":t==="security"?"🔒 Password & Security":"🔔 Notifications"}
              </button>
            ))}
          </div>

          {/* Profile tab */}
          {tab==="profile" && (
            <div className="tab-card">
              <div className="tab-hd">
                <h3>Personal Information</h3>
                {!editMode
                  ? <button className="action-btn" onClick={()=>setEditMode(true)}>✏️ Edit</button>
                  : <div style={{display:"flex",gap:8}}>
                      <button className="action-btn sec" onClick={()=>setEditMode(false)}>Cancel</button>
                      <button className="action-btn" onClick={saveProfile}>{saved?"✅ Saved!":"💾 Save"}</button>
                    </div>
                }
              </div>
              <div className="info-grid">
                {[
                  {label:"Full Name",   key:"full_name", type:"text",  editable:true },
                  {label:"Student ID",  key:"student_id",type:"text",  editable:false},
                  {label:"UTeM Email",  key:"email",     type:"email", editable:false},
                  {label:"Phone",       key:"phone",     type:"tel",   editable:true },
                  {label:"Year",        key:"year",      type:"text",  editable:true },
                ].map(f=>(
                  <div className="info-field" key={f.key}>
                    <label>{f.label}</label>
                    {editMode && f.editable
                      ? <input type={f.type} value={editData[f.key]||""}
                          onChange={e=>setEditData(p=>({...p,[f.key]:e.target.value}))}/>
                      : <div className="info-val">{!f.editable ? <><span style={{marginRight:4}}>🔒</span>{user?.[f.key]||"—"}</> : user?.[f.key]||"—"}</div>
                    }
                  </div>
                ))}
                <div className="info-field full">
                  <label>Faculty</label>
                  {editMode
                    ? <select value={editData.faculty||""} onChange={e=>setEditData(p=>({...p,faculty:e.target.value}))}>
                        {FACULTIES.map(f=><option key={f}>{f}</option>)}
                      </select>
                    : <div className="info-val">{user?.faculty||"—"}</div>
                  }
                </div>
                <div className="info-field full">
                  <label>Program</label>
                  {editMode
                    ? <input type="text" value={editData.program||""}
                        onChange={e=>setEditData(p=>({...p,program:e.target.value}))}/>
                    : <div className="info-val">{user?.program||"—"}</div>
                  }
                </div>
              </div>
            </div>
          )}

          {/* Security tab */}
          {tab==="security" && (
            <div className="tab-card">
              <div className="tab-hd"><h3>Change Password</h3></div>
              {pwSuccess && <div className="success-banner">✅ Password changed successfully!</div>}
              <div className="pw-section">
                {[
                  {label:"Current Password",     key:"current",show:showCur,toggle:()=>setShowCur(!showCur)},
                  {label:"New Password",          key:"newPw",  show:showNew,toggle:()=>setShowNew(!showNew)},
                  {label:"Confirm New Password",  key:"confirm",show:showCf, toggle:()=>setShowCf(!showCf)},
                ].map(f=>(
                  <div className="info-field" key={f.key}>
                    <label>{f.label}</label>
                    <div className="pw-wrap">
                      <input type={f.show?"text":"password"}
                        placeholder={f.key==="current"?"Enter current password":"Enter new password"}
                        value={pwForm[f.key]}
                        onChange={e=>{setPwForm(p=>({...p,[f.key]:e.target.value}));setPwErrors(er=>({...er,[f.key]:""}));}}
                        className={pwErrors[f.key]?"input-err":""}/>
                      <button className="pw-eye" type="button" onClick={f.toggle}>{f.show?"🙈":"👁️"}</button>
                    </div>
                    {pwErrors[f.key]&&<span className="err-msg">{pwErrors[f.key]}</span>}
                  </div>
                ))}
                <button className="action-btn" style={{width:"fit-content",marginTop:4}} onClick={changePw}>🔒 Update Password</button>
              </div>
              <div className="tab-hd" style={{marginTop:28}}><h3>Account Actions</h3></div>
              <div className="danger-zone">
                <div className="danger-item">
                  <div><strong>Sign out</strong><span>Log out of your account.</span></div>
                  <button className="danger-btn outline" onClick={onLogout}>Sign Out</button>
                </div>
              </div>
            </div>
          )}

          {/* Notifications tab */}
          {tab==="notifications" && (
            <div className="tab-card">
              <div className="tab-hd"><h3>Notification Preferences</h3></div>
              <p style={{fontSize:12.5,color:"var(--text-muted)",margin:"-8px 0 16px",lineHeight:1.6}}>
                SmartStudy delivers notifications in-app via the 🔔 bell icon — not by email.
                Toggle which kinds of alerts you want to see there.
              </p>
              <div className="notif-list">
                {[
                  {key:"reminder",icon:"⏰",title:"Study Session Reminders",desc:"In-app alert 30 minutes before each scheduled session."},
                  {key:"quiz",    icon:"📝",title:"Quiz Results",            desc:"In-app summary right after completing a quiz."},
                  {key:"system",  icon:"ℹ️",title:"System Notices",         desc:"Updates about SmartStudy itself (new features, maintenance)."},
                ].map(n=>(
                  <div className="notif-item" key={n.key}>
                    <span className="notif-icon">{n.icon}</span>
                    <div className="notif-text"><strong>{n.title}</strong><span>{n.desc}</span></div>
                    <label className="toggle">
                      <input type="checkbox" checked={notifs[n.key]} onChange={e=>setNotifs(p=>({...p,[n.key]:e.target.checked}))}/>
                      <span className="toggle-slider"/>
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}