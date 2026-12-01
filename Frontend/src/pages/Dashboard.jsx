import { useState, useEffect } from "react";
import { progressApi, notesApi, schedulerApi, authApi, quizApi } from "../api";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Dashboard.css";

const NAV = [
  { icon: "🏠", label: "Dashboard",       active: true },
  { icon: "📄", label: "Notes" },
  { icon: "💬", label: "AI Chatbot" },
  { icon: "📝", label: "Quiz Generator" },
  { icon: "🗓️", label: "Study Scheduler" },
  { icon: "📊", label: "Progress" },
];

const FEATURES = [
  { icon:"📄", title:"Note Simplification", desc:"Upload lecture notes and get AI-generated exam-ready summaries instantly.", action:"Simplify Notes →", color:"#1a5fb4", darkColor:"#4d8fd6", bg:"#D9EAFD", darkBg:"#0d1e35", page:"notes" },
  { icon:"💬", title:"AI Chatbot",          desc:"Ask anything about your course materials — powered by Llama 3 + RAG.",      action:"Open Chat →",      color:"#0e7c5a", darkColor:"#34d399", bg:"#d4f5ea", darkBg:"#0a1f16", page:"chatbot" },
  { icon:"📝", title:"Quiz Generator",      desc:"Auto-generate MCQ quizzes from your uploaded study materials.",             action:"Generate Quiz →",  color:"#7c3aed", darkColor:"#a78bfa", bg:"#ede9fe", darkBg:"#1a1033", page:"quiz" },
  { icon:"🗓️", title:"Study Scheduler",     desc:"Plan your study sessions and get in-app reminders automatically.",         action:"Schedule →",       color:"#c05621", darkColor:"#fb923c", bg:"#feebc8", darkBg:"#1f1005", page:"scheduler" },
];

const NOTE_ICONS = ["📘","📗","📙","📕","📒"];

export default function Dashboard({ dark, setDark, onNav, user, onLogout, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, statsVersion, activePage }) {
  const [stats,    setStats]    = useState({ notes_simplified:0, quizzes_taken:0, study_hours:0, streak_days:0 });

  function fmtHours(h) {
    const totalMins = Math.round((h || 0) * 60);
    const hrs  = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs === 0)  return `${mins}min`;
    if (mins === 0) return `${hrs}h`;
    return `${hrs}h ${mins}min`;
  }
  const [notes,    setNotes]    = useState([]);
  const [allNotes, setAllNotes] = useState([]);
  const [quizResults, setQuizResults] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [progress, setProgress] = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  function loadDashboardData() {
    setLoading(true);
    return Promise.all([
      progressApi.get(),
      notesApi.list(),
      schedulerApi.list(),
      quizApi.listResults().catch(() => ({ results: [] })),
    ]).then(([prog, notesData, sessData, quizData]) => {
      setStats(prog.stats || {});
      setNotes((notesData.notes || []).slice(0, 4));
      setAllNotes(notesData.notes || []);
      setQuizResults(quizData.results || []);

      const now = new Date();
      const upcoming = (sessData.sessions || [])
        .filter(s => new Date(`${s.session_date}T${s.session_time}`) >= now)
        .sort((a,b) =>
          `${a.session_date} ${a.session_time}`.localeCompare(`${b.session_date} ${b.session_time}`)
        );
      setSessions(upcoming.slice(0, 3));

      setProgress(prog.subject_progress || []);
    }).catch(() => {}).finally(() => setLoading(false));
  }

  useEffect(() => {
    loadDashboardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statsVersion]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = user?.full_name?.split(" ")[0] || user?.student_id || "Student";

  const navigate = (label) => {
    const map = { Dashboard:"dashboard", Notes:"notes", "AI Chatbot":"chatbot",
      "Quiz Generator":"quiz", "Study Scheduler":"scheduler", Progress:"progress" };
    if (map[label]) onNav(map[label]);
  };

  const statusColor = { new:"#6b7280", processing:"#d97706", done:"#16a34a" };
  const statusLabel = { new:"New", processing:"In Progress", done:"Simplified" };

  const fmtDate = (d) => {
    const dt = new Date(d);
    const now = new Date();
    const diff = Math.floor((now - dt) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return `${diff} days ago`;
  };

  const fmtSession = (s) => {
    const dt = new Date(`${s.session_date}T${s.session_time}`);
    return dt.toLocaleDateString("en-MY", { weekday:"short", month:"short", day:"numeric" }) +
      `, ${s.session_time}`;
  };

  return (
    <div className="dash-shell">
      {/* SIDEBAR */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon">
            <svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg>
          </div>
          <span>SmartStudy<br/>Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n => (
          <div key={n.label} className={`nav-item${n.active?" active":""}`} onClick={() => navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span>
            <span>{n.label}</span>
          </div>
        ))}
        <div className="sidebar-spacer"/>
        <div className="sidebar-user" onClick={() => onNav("profile")} style={{cursor:"pointer"}}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info">
            <strong>{firstName}</strong>
            <small>{user?.student_id || ""}</small>
          </div>
        </div>
      </aside>

      {/* MAIN */}
      <div className="dash-content">
        {/* Topbar */}
        <div className="topbar">
          <div>
            <h2>{greeting}, {firstName} 👋</h2>
            <p>{stats.notes_simplified} notes simplified · {sessions.length} sessions upcoming</p>
          </div>
          <div className="topbar-actions">
            <div className="search-bar" style={{ position: "relative" }}>
              <span>🔍</span>
              <input
                placeholder="Search notes, quizzes…"
                value={searchQuery}
                onChange={e => { setSearchQuery(e.target.value); setSearchOpen(true); }}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
              />
              {searchOpen && searchQuery.trim() && (() => {
                const q = searchQuery.trim().toLowerCase();
                const matchedNotes = allNotes
                  .filter(n => (n.title || "").toLowerCase().includes(q) || (n.subject || "").toLowerCase().includes(q))
                  .slice(0, 5);
                const matchedQuizzes = quizResults
                  .filter(r => (r.subject || "").toLowerCase().includes(q))
                  .slice(0, 4);
                const nothing = matchedNotes.length === 0 && matchedQuizzes.length === 0;
                return (
                  <div className="search-dropdown">
                    {nothing && <div className="search-empty">No matches for "{searchQuery}"</div>}
                    {matchedNotes.length > 0 && (
                      <>
                        <div className="search-group-label">Notes</div>
                        {matchedNotes.map(n => (
                          <div key={n.id} className="search-result" onMouseDown={() => onNav("notes")}>
                            <span className="search-result-icon">📄</span>
                            <div className="search-result-text">
                              <div className="search-result-title">{n.title}</div>
                              <div className="search-result-sub">{n.subject}</div>
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                    {matchedQuizzes.length > 0 && (
                      <>
                        <div className="search-group-label">Quizzes</div>
                        {matchedQuizzes.map(r => (
                          <div key={r.id} className="search-result" onMouseDown={() => onNav("quiz")}>
                            <span className="search-result-icon">📝</span>
                            <div className="search-result-text">
                              <div className="search-result-title">{r.subject}</div>
                              <div className="search-result-sub">{r.quiz_type === "mcq" ? "MCQ" : "Structured"} · {r.score}/{r.total_marks}</div>
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                );
              })()}
            </div>
            <button className="topbar-btn" onClick={() => setDark(!dark)}>{dark?"☀️":"🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "dashboard"} />
            <button className="topbar-btn" onClick={onLogout} title="Logout">🚪</button>
          </div>
        </div>

        {/* Stats */}
        <div className="stat-row">
          {[
            { icon:"📄", label:"Notes Simplified", value: loading?"…":stats.notes_simplified, cls:"s1" },
            { icon:"📝", label:"Quizzes Taken",    value: loading?"…":stats.quizzes_taken,    cls:"s2" },
            { icon:"⏱️", label:"Study Hours",      value: loading?"…":fmtHours(stats.study_hours),      cls:"s3" },
            { icon:"🔥", label:"Day Streak",        value: loading?"…":stats.streak_days,      cls:"s4" },
          ].map(s => (
            <div className="stat-card" key={s.label}>
              <div className={`stat-icon ${s.cls}`}>{s.icon}</div>
              <div className="stat-info">
                <div className="stat-value">{s.value}</div>
                <div className="stat-label">{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Quick Access */}
        <div className="section-hd">Quick Access</div>
        <div className="feature-grid">
          {FEATURES.map(f => (
            <div className="feature-card" key={f.title}
              style={{ "--fc-color": dark ? f.darkColor : f.color, "--fc-bg": dark ? f.darkBg : f.bg, cursor:"pointer" }}
              onClick={() => onNav(f.page)}>
              <div className="fc-icon">{f.icon}</div>
              <div className="fc-body">
                <div className="fc-title">{f.title}</div>
                <div className="fc-desc">{f.desc}</div>
                <div className="fc-action">{f.action}</div>
              </div>
            </div>
          ))}
        </div>

        {/* Bottom two-col */}
        <div className="two-col">
          {/* Recent Notes */}
          <div className="dash-card">
            <div className="card-hd">
              <span>Recent Notes</span>
              <span className="card-link" onClick={() => onNav("notes")}>View all</span>
            </div>
            {loading ? <div style={{padding:20,color:"var(--text-muted)"}}>Loading…</div>
            : notes.length === 0 ? (
              <div className="empty-tile" onClick={()=>onNav("notes")} style={{cursor:"pointer"}}>
                <div className="empty-tile-icon">📄</div>
                <div className="empty-tile-text">
                  <strong>No notes yet</strong>
                  <span>Upload your first lecture note to get started</span>
                </div>
                <div className="empty-tile-cta">Upload Note →</div>
              </div>
            ) : notes.map((n, i) => (
              <div className="note-item" key={n.id}>
                <div className="ni-thumb">{NOTE_ICONS[i % NOTE_ICONS.length]}</div>
                <div className="ni-body">
                  <div className="ni-title">{n.title}</div>
                  <div className="ni-sub">{n.subject} · {fmtDate(n.created_at)}</div>
                </div>
                <span className="ni-tag" style={{background: statusColor[n.status]+"22", color: statusColor[n.status]}}>
                  {statusLabel[n.status]}
                </span>
              </div>
            ))}
          </div>

          {/* Right column */}
          <div style={{display:"flex",flexDirection:"column",gap:20}}>
            {/* Upcoming Sessions */}
            <div className="dash-card">
              <div className="card-hd">
                <span>Upcoming Sessions</span>
                <span className="card-link" onClick={() => onNav("scheduler")}>Schedule</span>
              </div>
              {loading ? <div style={{padding:20,color:"var(--text-muted)"}}>Loading…</div>
              : sessions.length === 0 ? (
                <div className="empty-tile" onClick={()=>onNav("scheduler")} style={{cursor:"pointer"}}>
                  <div className="empty-tile-icon">🗓️</div>
                  <div className="empty-tile-text">
                    <strong>No sessions yet</strong>
                    <span>Schedule your first study block</span>
                  </div>
                  <div className="empty-tile-cta">Add Session →</div>
                </div>
              ) : sessions.map(s => (
                <div className="sess-row" key={s.id}>
                  <div className="sess-dot" style={{background: s.color}}/>
                  <div className="sess-body">
                    <div className="sess-title">{s.title}</div>
                    <div className="sess-time">{s.duration_hours}hr</div>
                  </div>
                  <span className="sess-when">{fmtSession(s)}</span>
                </div>
              ))}
            </div>

            {/* Subject Progress */}
            <div className="dash-card">
              <div className="card-hd"><span>Subject Progress</span></div>
              {loading ? <div style={{padding:20,color:"var(--text-muted)"}}>Loading…</div>
              : progress.length === 0 ? (
                <div className="empty-tile" onClick={()=>onNav("quiz")} style={{cursor:"pointer"}}>
                  <div className="empty-tile-icon">📝</div>
                  <div className="empty-tile-text">
                    <strong>No quiz data yet</strong>
                    <span>Complete a quiz to track subject progress</span>
                  </div>
                  <div className="empty-tile-cta">Take a Quiz →</div>
                </div>
              ) : progress.map(p => (
                <div className="prog-row" key={p.subject}>
                  <div className="prog-label">{p.subject}</div>
                  <div className="prog-bar"><div className="prog-fill" style={{width:`${p.percentage}%`}}/></div>
                  <div className="prog-pct">{p.percentage}%</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}