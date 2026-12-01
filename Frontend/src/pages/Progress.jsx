import { useState, useEffect } from "react";
import { progressApi } from "../api";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Progress.css";

const NAV = [
  {icon:"🏠",label:"Dashboard"},{icon:"📄",label:"Notes"},
  {icon:"💬",label:"AI Chatbot"},{icon:"📝",label:"Quiz Generator"},
  {icon:"🗓️",label:"Study Scheduler"},{icon:"📊",label:"Progress",active:true},
];

const WEEK = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const SUBJ_COLORS = ["c1","c2","c3","c4","c5"];

// Map a percentage to a verdict word — gives the bar meaning beyond the number
function scoreVerdict(pct) {
  if (pct >= 80) return "Strong";
  if (pct >= 60) return "Solid";
  if (pct >= 40) return "Building";
  return "Needs work";
}

export default function Progress({ dark, setDark, onNav, user, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, statsVersion, activePage }) {
  const [stats,    setStats]    = useState({notes_simplified:0,quizzes_taken:0,study_hours:0,streak_days:0,active_days_this_week:0,best_streak_days:0});

  function fmtHours(h) {
    const totalMins = Math.round((h || 0) * 60);
    const hrs  = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs === 0)  return `${mins}min`;
    if (mins === 0) return `${hrs}h`;
    return `${hrs}h ${mins}min`;
  }
  const [subjects, setSubjects] = useState([]);
  const [weeklyHours, setWeeklyHours] = useState([0,0,0,0,0,0,0]);
  const [loading,  setLoading]  = useState(true);
  const firstName = user?.full_name?.split(" ")[0] || "K";

  useEffect(() => { document.documentElement.setAttribute("data-theme", dark?"dark":"light"); }, [dark]);

  useEffect(() => {
    setLoading(true);
    progressApi.get().then(d => {
      setStats(d.stats || {});
      setSubjects(d.subject_progress || []);
      if (d.weekly_hours && Array.isArray(d.weekly_hours)) {
        setWeeklyHours(d.weekly_hours);
      }
    }).catch(()=>{}).finally(()=>setLoading(false));
  }, [statsVersion]);

  const navigate = (label) => {
    const map = {Dashboard:"dashboard",Notes:"notes","AI Chatbot":"chatbot","Quiz Generator":"quiz","Study Scheduler":"scheduler",Progress:"progress"};
    if (map[label]) onNav(map[label]);
  };

  const todayIdx = (() => {
    const d = new Date().getDay(); // 0=Sun..6=Sat
    return d === 0 ? 6 : d - 1; // convert to Mon=0..Sun=6
  })();

  const maxH = Math.max(...weeklyHours, 1);
  const totalWeekHours = weeklyHours.reduce((a,b)=>a+b, 0);

  // Build a 28-day streak grid (4 weeks), ending today — the signature
  // element. We only have stats.streak_days (a count), not full history
  // from the API, so render it as a "flame trail": the most recent N
  // days lit in sequence, walking backward from today. This visualizes
  // the same number the stat card shows, just spatially.
  const streakCells = Array.from({ length: 28 }, (_, i) => {
    const daysAgo = 27 - i; // oldest first, today last
    return { daysAgo, active: daysAgo < stats.streak_days };
  });

  return (
    <div className="prog-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon"><svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg></div>
          <span>SmartStudy<br/>Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n=>(
          <div key={n.label} className={`nav-item${n.active?" active":""}`} onClick={()=>navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span><span>{n.label}</span>
          </div>
        ))}
        <div className="sidebar-spacer"/>
        <div className="sidebar-user" onClick={()=>onNav("profile")} style={{cursor:"pointer"}}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info"><strong>{firstName}</strong><small>{user?.student_id}</small></div>
        </div>
      </aside>

      <div className="prog-main">
        <div className="topbar">
          <div><h2>📊 Progress</h2><p>Track your study activity and quiz performance</p></div>
          <div className="topbar-actions">
            <button className="topbar-btn" onClick={()=>setDark(!dark)}>{dark?"☀️":"🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "progress"} />
          </div>
        </div>

        <div className="prog-content">
          {/* Stat cards — now with gradient icon chips and trend hints */}
          <div className="stat-row">
            {[
              {icon:"📄", label:"Notes Simplified", value: loading?"…":stats.notes_simplified, cls:"s1", hint:`${stats.notes_simplified||0} of your uploads turned into study guides`},
              {icon:"📝", label:"Quizzes Taken",     value: loading?"…":stats.quizzes_taken,    cls:"s2", hint:"AI-generated quizzes you've completed"},
              {icon:"⏱️", label:"Study Hours",       value: loading?"…":fmtHours(stats.study_hours), cls:"s3", hint:"From sessions that have already happened"},
              {icon:"🔥", label:"Day Streak",        value: loading?"…":stats.streak_days,      cls:"s4", hint: stats.streak_days>0 ? "Keep it going!" : "Study today to start one"},
            ].map(s=>(
              <div className="stat-card" key={s.label} title={s.hint}>
                <div className={`stat-icon ${s.cls}`}>{s.icon}</div>
                <div className="stat-info">
                  <strong>{s.value}</strong>
                  <span>{s.label}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="two-col">
            {/* Weekly study hours — redesigned bar chart */}
            <div className="card">
              <div className="card-hd">
                <h3>Weekly Study Hours</h3>
                <span>{totalWeekHours > 0 ? `${totalWeekHours}h this week` : "No completed sessions yet"}</span>
              </div>
              <div className="bar-chart">
                {weeklyHours.map((h,i)=>(
                  <div className="bar-wrap" key={i}>
                    <div className="bar-val">{h>0?`${h}h`:""}</div>
                    <div
                      className="bar"
                      style={{
                        height: `${Math.max((h/maxH)*100, h>0?6:2)}%`,
                        background: i===todayIdx
                          ? "linear-gradient(180deg, var(--accent), var(--c3))"
                          : h>0 ? "var(--accent)" : "var(--bar-inactive)",
                      }}
                    />
                    <div className="bar-lbl" style={i===todayIdx?{color:"var(--accent)",fontWeight:700}:{}}>{WEEK[i]}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Subject progress — colored bars + verdict label */}
            <div className="card">
              <div className="card-hd">
                <h3>Subject Progress</h3>
                <span>Avg. quiz score</span>
              </div>
              {loading ? (
                <div style={{padding:"24px 0",color:"var(--text-muted)",textAlign:"center",fontSize:13}}>Loading…</div>
              ) : subjects.length===0 ? (
                <div style={{padding:"24px 0",color:"var(--text-muted)",textAlign:"center",fontSize:13,lineHeight:1.6}}>
                  📝 No quizzes taken yet.<br/>Take a quiz to see your subject breakdown here.
                </div>
              ) : (
                <div className="subj-list">
                  {subjects.map((s,i)=>{
                    const colorVar = `var(--${SUBJ_COLORS[i % SUBJ_COLORS.length]})`;
                    return (
                      <div className="subj-item" key={s.subject}>
                        <div className="subj-row">
                          <div className="subj-name">
                            <span className="subj-dot" style={{background:colorVar}}/>
                            {s.subject}
                          </div>
                          <div className="subj-pct" style={{color:colorVar}}>{s.percentage}%</div>
                        </div>
                        <div className="prog-track">
                          <div className="prog-fill" style={{width:`${s.percentage}%`, background:colorVar}}/>
                        </div>
                        <div className="subj-meta">
                          <span>{scoreVerdict(s.percentage)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Streak trail — the signature element: a 4-week flame trail
              instead of a bare number, so consistency has something to
              look at and build, not just read. */}
          <div className="card">
            <div className="card-hd">
              <h3>🔥 Study Activity</h3>
              <span>
                {stats.active_days_this_week > 0
                  ? `${stats.active_days_this_week}/7 days active this week`
                  : "No activity yet this week — any day you study counts"}
              </span>
            </div>
            <div className="streak-grid">
              {streakCells.map((cell, i) => (
                <div
                  key={i}
                  className={`streak-day${cell.active ? " active" : " inactive"}${cell.daysAgo===0 ? " today" : ""}`}
                  title={cell.daysAgo===0 ? "Today" : `${cell.daysAgo} day${cell.daysAgo>1?"s":""} ago`}
                />
              ))}
            </div>
            <div className="streak-footer">
              <div className="streak-stat">
                <strong>{stats.active_days_this_week}<span style={{fontSize:14,fontWeight:500,color:"var(--text-muted)"}}>/7</span></strong>
                <span>Active days this week</span>
              </div>
              <div className="streak-stat">
                <strong>{stats.streak_days}</strong>
                <span>Current streak</span>
              </div>
              <div className="streak-stat">
                <strong>{stats.best_streak_days}</strong>
                <span>Best streak</span>
              </div>
              <div className="streak-stat">
                <strong>{fmtHours(stats.study_hours)}</strong>
                <span>Total study time</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}