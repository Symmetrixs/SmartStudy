import { useState, useEffect } from "react";
import { schedulerApi, notesApi } from "../api";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Scheduler.css";

const NAV = [
  {icon:"🏠",label:"Dashboard"},{icon:"📄",label:"Notes"},
  {icon:"💬",label:"AI Chatbot"},{icon:"📝",label:"Quiz Generator"},
  {icon:"🗓️",label:"Study Scheduler",active:true},{icon:"📊",label:"Progress"},
];
const DAYS   = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const COLORS = ["#1a5fb4","#0e7c5a","#7c3aed","#c05621","#be185d","#0369a1"];
export default function Scheduler({ dark, setDark, onNav, user, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, activePage }) {
  const today = new Date();
  const [month,    setMonth]    = useState(today.getMonth());
  const [year,     setYear]     = useState(today.getFullYear());
  const [sessions, setSessions] = useState([]);
  const [notifyOn, setNotifyOn] = useState(true);
  const [form,     setForm]     = useState({ title:"", subject:"", date:"", time:"", dur:"1", color:"#1a5fb4" });
  const [saved,    setSaved]    = useState(false);
  const [loading,  setLoading]  = useState(true);
  const [subjects, setSubjects] = useState([]);          // derived from the student's own uploaded notes
  const [subjectsLoading, setSubjectsLoading] = useState(true);

  useEffect(() => { document.documentElement.setAttribute("data-theme", dark?"dark":"light"); }, [dark]);

  useEffect(() => {
    schedulerApi.list().then(d => setSessions(d.sessions || [])).catch(()=>{}).finally(()=>setLoading(false));
  }, []);

  // Load subjects from the student's own notes — same pattern as the Quiz
  // Generator — instead of a hardcoded, unrelated subject list.
  useEffect(() => {
    notesApi.list().then(d => {
      const notes = d.notes || [];
      const seen = new Set();
      const uniqueSubjects = [];
      notes.forEach(n => {
        const key = n.subject?.trim();
        if (key && !seen.has(key)) { seen.add(key); uniqueSubjects.push(key); }
      });
      setSubjects(uniqueSubjects);
      if (uniqueSubjects.length > 0) {
        setForm(f => ({ ...f, subject: f.subject || uniqueSubjects[0] }));
      }
    }).catch(()=>{}).finally(()=>setSubjectsLoading(false));
  }, []);

  const navigate = (label) => {
    const map = {Dashboard:"dashboard",Notes:"notes","AI Chatbot":"chatbot","Quiz Generator":"quiz","Study Scheduler":"scheduler",Progress:"progress"};
    if (map[label]) onNav(map[label]);
  };

  const firstDay  = new Date(year,month,1).getDay();
  const daysInMon = new Date(year,month+1,0).getDate();
  const daysPrev  = new Date(year,month,0).getDate();
  const cells = [];
  for (let i=firstDay-1;i>=0;i--) cells.push({d:daysPrev-i,cur:false});
  for (let i=1;i<=daysInMon;i++) cells.push({d:i,cur:true});
  while (cells.length%7!==0) cells.push({d:cells.length-daysInMon-firstDay+1,cur:false});

  const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  const eventsOn = (d,cur) => {
    if(!cur) return [];
    const dateStr = `${year}-${String(month+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    return sessions.filter(s=>s.session_date===dateStr);
  };

  const addSession = async () => {
    if (!form.title || !form.date || !form.time) return;
    try {
      const d = await schedulerApi.add({
        title: form.title, subject: form.subject,
        session_date: form.date, session_time: form.time,
        duration_hours: parseFloat(form.dur), color: form.color,
        notify_reminder: notifyOn,
      });
      setSessions(prev => [...prev, d.session]);
      setForm(f => ({title:"",subject:f.subject,date:"",time:"",dur:"1",color:"#1a5fb4"}));
      setSaved(true); setTimeout(()=>setSaved(false),2000);
    } catch(e) { alert(e.message); }
  };

  const del = async (id) => {
    await schedulerApi.delete(id).catch(()=>{});
    setSessions(prev=>prev.filter(s=>s.id!==id));
  };

  const fmtDate = (d) => new Date(d).toLocaleDateString("en-MY",{weekday:"short",month:"short",day:"numeric"});
  const firstName = user?.full_name?.split(" ")[0] || "K";

  return (
    <div className="sched-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon"><svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg></div>
          <span>SmartStudy<br/>Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n=>(
          <div key={n.label} className={`nav-item${n.active?" active":""}`} onClick={()=>navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span><span>{n.label}</span>
            {n.badge&&<span className="nav-badge">{n.badge}</span>}
          </div>
        ))}
        <div className="sidebar-spacer"/>
        <div className="sidebar-user" onClick={()=>onNav("profile")} style={{cursor:"pointer"}}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info"><strong>{firstName}</strong><small>{user?.student_id}</small></div>
        </div>
      </aside>

      <div className="sched-main">
        <div className="topbar">
          <div><h2>🗓️ Study Scheduler</h2><p>Plan your sessions and get in-app reminders automatically</p></div>
          <div className="topbar-actions">
            <button className="topbar-btn" onClick={()=>setDark(!dark)}>{dark?"☀️":"🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "scheduler"} />
          </div>
        </div>

        <div className="sched-content">
          {/* Calendar */}
          <div className="cal-card">
            <div className="cal-nav">
              <button className="cal-nav-btn" onClick={()=>{if(month===0){setMonth(11);setYear(y=>y-1);}else setMonth(m=>m-1);}}>‹</button>
              <h3>{monthNames[month]} {year}</h3>
              <button className="cal-nav-btn" onClick={()=>{if(month===11){setMonth(0);setYear(y=>y+1);}else setMonth(m=>m+1);}}>›</button>
            </div>
            <div className="cal-grid">
              {DAYS.map(d=><div className="cal-day-label" key={d}>{d}</div>)}
              {cells.map((c,i)=>{
                const isToday=c.cur&&c.d===today.getDate()&&month===today.getMonth()&&year===today.getFullYear();
                const evs=eventsOn(c.d,c.cur);
                return (
                  <div key={i} className={`cal-day${isToday?" today":""}${!c.cur?" other-month":""}`}>
                    <div className="day-num">{c.d}</div>
                    {evs.slice(0,2).map(e=>(
                      <div className="cal-event-dot" key={e.id} style={{background:e.color+"22",color:e.color}}>{e.title}</div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right column */}
          <div className="right-col">
            {/* Add session */}
            <div className="add-card">
              <h3>📌 Add Session</h3>
              <div className="form-field">
                <div style={{fontSize:11.5,color:"var(--text-muted)",lineHeight:1.4}}>
                  Schedule a session in advance and get an in-app reminder.
                </div>
              </div>
              <div className="form-field">
                <label>Session Title</label>
                <input className="form-input" placeholder="e.g. Data Structures Revision"
                  value={form.title} onChange={e=>setForm(f=>({...f,title:e.target.value}))}/>
              </div>
              <div className="form-field">
                <label>Subject</label>
                {subjectsLoading ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0"}}>Loading subjects…</div>
                ) : subjects.length === 0 ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0",lineHeight:1.5}}>
                    No subjects found.{" "}
                    <span style={{color:"var(--accent)",cursor:"pointer",textDecoration:"underline"}}
                      onClick={()=>onNav("notes")}>Upload notes first →</span>
                  </div>
                ) : (
                  <select className="form-select" value={form.subject} onChange={e=>setForm(f=>({...f,subject:e.target.value}))}>
                    {subjects.map(s=><option key={s} value={s}>{s}</option>)}
                  </select>
                )}
              </div>
              <div className="form-field">
                <label>Date</label>
                <input className="form-input" type="date" value={form.date} onChange={e=>setForm(f=>({...f,date:e.target.value}))}/>
              </div>
              <div className="form-field">
                <label>Time & Duration</label>
                <div className="time-row">
                  <input className="form-input" type="time" value={form.time} onChange={e=>setForm(f=>({...f,time:e.target.value}))}/>
                  <select className="form-select" value={form.dur} onChange={e=>setForm(f=>({...f,dur:e.target.value}))}>
                    {["1","2","3","4"].map(h=><option key={h} value={h}>{h}hr{h!=="1"?"s":""}</option>)}
                  </select>
                </div>
              </div>
              <div className="form-field">
                <label>Colour</label>
                <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                  {COLORS.map(c=>(
                    <div key={c} onClick={()=>setForm(f=>({...f,color:c}))}
                      style={{width:26,height:26,borderRadius:"50%",background:c,cursor:"pointer",
                        border:form.color===c?"3px solid var(--text-h)":"3px solid transparent",transition:"border .15s"}}/>
                  ))}
                </div>
              </div>
              <div className="email-toggle">
                <div className="email-toggle-left">
                  <span>🔔</span>
                  <div className="email-toggle-text"><strong>Notify Me</strong><small>In-app alert 30 min before session</small></div>
                </div>
                <label className="toggle">
                  <input type="checkbox" checked={notifyOn} onChange={e=>setNotifyOn(e.target.checked)}/>
                  <span className="toggle-slider"/>
                </label>
              </div>
              <button className="add-btn" onClick={addSession}
                disabled={subjects.length === 0 || !form.title || !form.date || !form.time}
                style={subjects.length === 0 || !form.title || !form.date || !form.time ? {opacity:0.5,cursor:"not-allowed"} : {}}>
                {saved ? "✅ Saved!" : "📌 Add Session"}
              </button>
            </div>

            {/* Upcoming sessions */}
            <div className="sessions-card">
              <div className="sessions-hd">
                <h3>Upcoming Sessions</h3>
                <span style={{fontSize:12,color:"var(--text-muted)"}}>{sessions.length} scheduled</span>
              </div>
              {loading ? <div style={{padding:16,color:"var(--text-muted)"}}>Loading…</div>
              : sessions.length===0
                ? <div style={{padding:16,color:"var(--text-muted)",textAlign:"center"}}>No sessions yet.</div>
                : [...sessions].sort((a,b)=>
                    `${a.session_date} ${a.session_time}`.localeCompare(`${b.session_date} ${b.session_time}`)
                  ).map(s=>(
                  <div className="sess-item" key={s.id}>
                    <div className="sess-color" style={{background:s.color}}/>
                    <div className="sess-body">
                      <strong>{s.title}</strong>
                      <span>{s.subject} · {fmtDate(s.session_date)} · {s.session_time} · {s.duration_hours}hr</span>
                    </div>
                    <div className="sess-actions">
                      {s.notify_reminder&&<div className="email-chip">🔔 Reminder</div>}
                      <button className="sess-del" onClick={()=>del(s.id)}>🗑️</button>
                    </div>
                  </div>
                ))
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}