import { useState, useEffect, useRef } from "react";
import { authApi, timerApi } from "./api";
import Login     from "./pages/Login";
import ForgotPassword from "./pages/ForgotPassword";
import Register  from "./pages/Register";
import Dashboard from "./pages/Dashboard";
import Notes     from "./pages/Notes";
import Chatbot   from "./pages/Chatbot";
import Quiz      from "./pages/Quiz";
import Scheduler from "./pages/Scheduler";
import Progress  from "./pages/Progress";
import Profile   from "./pages/Profile";

const TIMER_STORAGE_KEY = "ss_study_timer";

function App() {
  const [page, setPage]   = useState("login");
  const [dark, setDark]   = useState(() => localStorage.getItem("ss_dark") === "true");
  const [user, setUser]   = useState(null);
  const [loading, setLoading] = useState(true);
  // Incremented every time the focus timer stops and successfully saves a
  // session — Progress and Dashboard useEffects depend on this so they
  // automatically re-fetch study_hours instead of showing a stale value.
  const [statsVersion, setStatsVersion] = useState(0);

  // ── Focus timer (topbar) ──────────────────────────────────────────────
  // Lives here (above every page) rather than inside any one page, so the
  // SAME timer is shown no matter which page's topbar is currently
  // visible — starting it on Dashboard and switching to Quiz shows the
  // identical running timer, not a separate per-page instance.
  //
  // Tracks real timestamps (startedAt / accumulatedBeforePause) rather
  // than just incrementing a counter every tick, so elapsed time stays
  // accurate even if the tab is backgrounded and setInterval ticks get
  // delayed/dropped by the browser — recomputing from Date.now() each
  // tick self-corrects instead of drifting.
  const [timerRunning, setTimerRunning] = useState(false);
  const [timerPaused, setTimerPaused]   = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const startedAtRef = useRef(null);          // ms timestamp of current run segment
  const accumulatedRef = useRef(0);            // ms accumulated across pause/resume cycles
  const sessionStartRef = useRef(null);        // ISO string of when THIS session first started (for the saved log)
  const tickRef = useRef(null);

  // Restore an in-progress timer after a real page refresh (not just
  // in-app navigation, which already preserves state without this).
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TIMER_STORAGE_KEY) || "null");
      if (saved && (saved.running || saved.paused)) {
        accumulatedRef.current = saved.accumulatedMs || 0;
        sessionStartRef.current = saved.sessionStart || new Date().toISOString();
        if (saved.running) {
          startedAtRef.current = Date.now();
          setTimerRunning(true);
        } else {
          setTimerPaused(true);
        }
        setElapsedSeconds(Math.floor(accumulatedRef.current / 1000));
      }
    } catch { /* ignore corrupt/missing saved state */ }
  }, []);

  const persistTimerState = () => {
    localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify({
      running: timerRunning, paused: timerPaused,
      accumulatedMs: accumulatedRef.current,
      sessionStart: sessionStartRef.current,
    }));
  };

  useEffect(() => {
    if (!timerRunning) {
      clearInterval(tickRef.current);
      return;
    }
    tickRef.current = setInterval(() => {
      const liveMs = accumulatedRef.current + (Date.now() - startedAtRef.current);
      setElapsedSeconds(Math.floor(liveMs / 1000));
    }, 1000);
    return () => clearInterval(tickRef.current);
  }, [timerRunning]);

  const handleTimerStart = () => {
    sessionStartRef.current = new Date().toISOString();
    accumulatedRef.current = 0;
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    setTimerPaused(false);
    setTimerRunning(true);
    setTimeout(persistTimerState, 0);
  };

  const handleTimerPause = () => {
    accumulatedRef.current += Date.now() - startedAtRef.current;
    setTimerRunning(false);
    setTimerPaused(true);
    setTimeout(persistTimerState, 0);
  };

  const handleTimerResume = () => {
    startedAtRef.current = Date.now();
    setTimerPaused(false);
    setTimerRunning(true);
    setTimeout(persistTimerState, 0);
  };

  const handleTimerStop = () => {
    const finalMs = timerRunning
      ? accumulatedRef.current + (Date.now() - startedAtRef.current)
      : accumulatedRef.current;
    const finalSeconds = Math.floor(finalMs / 1000);

    setTimerRunning(false);
    setTimerPaused(false);
    setElapsedSeconds(0);
    localStorage.removeItem(TIMER_STORAGE_KEY);

    // Only worth saving if at least a few seconds were logged — avoids
    // littering the database with accidental 0-1 second start/stop clicks.
    if (finalSeconds >= 5) {
      timerApi.log({
        duration_seconds: finalSeconds,
        started_at: sessionStartRef.current,
        ended_at: new Date().toISOString(),
      }).then(() => {
        // Trigger Progress and Dashboard to re-fetch stats so study_hours
        // updates immediately without the student having to refresh the page.
        setStatsVersion(v => v + 1);
      }).catch(() => {});
    }
    accumulatedRef.current = 0;
    sessionStartRef.current = null;
  };

  const timerProps = {
    elapsedSeconds, running: timerRunning, paused: timerPaused,
    onTimerStart: handleTimerStart, onTimerPause: handleTimerPause,
    onTimerResume: handleTimerResume, onTimerStop: handleTimerStop,
  };

  // Persist dark mode
  useEffect(() => {
    localStorage.setItem("ss_dark", dark);
  }, [dark]);

  // On mount — check if already logged in (session cookie)
  useEffect(() => {
    authApi.me()
      .then(data => { setUser(data.user); setPage("dashboard"); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleLogin = (userData) => {
    setUser(userData);
    setPage("dashboard");
  };

  const handleLogout = async () => {
    await authApi.logout().catch(() => {});
    setUser(null);
    setPage("login");
  };

  // Must be AFTER handleLogin and handleLogout are declared — they are
  // const arrow functions and are NOT hoisted, so referencing them before
  // their declaration causes a ReferenceError (temporal dead zone).
  const props = { dark, setDark, onNav: setPage, user, setUser, onLogout: handleLogout, statsVersion, activePage: page, ...timerProps };

  if (loading) return (
    <div style={{ display:"flex", alignItems:"center", justifyContent:"center",
      minHeight:"100vh", background:"var(--page-bg,#f0f5fc)", fontSize:18,
      color:"var(--text-h,#0d2a5a)", fontFamily:"DM Sans, sans-serif" }}>
      Loading SmartStudy…
    </div>
  );

  // Pre-authentication pages: still conditionally rendered, since there's
  // no in-progress state worth preserving before login.
  if (page === "register")  return (
    <Register dark={dark} setDark={setDark}
      onLogin={handleLogin}
      onBack={() => setPage("login")} />
  );
  if (page === "forgotPassword") return (
    <ForgotPassword dark={dark} setDark={setDark}
      onBack={() => setPage("login")} />
  );
  if (!user) return (
    <Login dark={dark} setDark={setDark}
      onLogin={handleLogin}
      onRegister={() => setPage("register")}
      onForgotPassword={() => setPage("forgotPassword")} />
  );

  // Authenticated pages: ALL stay mounted for the whole session. Only the
  // active one is visible (display:block); the rest are display:none but
  // still alive in memory — so a half-finished quiz, an unsent chatbot
  // draft, an in-progress ULearn import, or a partially-filled scheduler
  // form is still exactly as you left it when you navigate back, instead
  // of being wiped and rebuilt from scratch.
  //
  // NOTE: display:none does NOT stop a component's useEffect/setInterval
  // from running in the background — it only hides it visually. This is
  // exactly the behavior needed for e.g. quiz/chatbot/scheduler state to
  // survive navigation, and for ULearn scan-status polling to keep
  // checking in the background even while you're looking at another tab.
  const PAGES = [
    ["dashboard", Dashboard],
    ["notes",     Notes],
    ["chatbot",   Chatbot],
    ["quiz",      Quiz],
    ["scheduler", Scheduler],
    ["progress",  Progress],
    ["profile",   Profile],
  ];

  return (
    <>
      {PAGES.map(([key, Component]) => (
        <div key={key} style={{ display: page === key ? "block" : "none" }}>
          <Component {...props} />
        </div>
      ))}
    </>
  );
}

export default App;