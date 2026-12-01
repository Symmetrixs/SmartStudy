import { useState, useRef, useEffect } from "react";
import "./StudyTimer.css";

function fmt(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * StudyTimer — topbar focus timer. Drop into any page's topbar-actions row.
 *
 * All actual timer state (running/paused, elapsed seconds) lives in
 * App.jsx and is passed down as props, so it's the SAME timer no matter
 * which page's topbar is currently visible — starting it on the
 * Dashboard and then switching to Quiz shows the same running timer,
 * rather than each page having its own independent (and confusingly
 * different) instance.
 *
 * Props:
 *   elapsedSeconds — current elapsed time, ticking up once per second
 *   running        — true if actively counting (not paused, not stopped)
 *   paused         — true if started but currently on a break
 *   onStart()  — begin a new session from zero
 *   onPause()  — pause without losing elapsed time
 *   onResume() — resume from a paused state
 *   onStop()   — end the session, save it, reset to zero
 */
export default function StudyTimer({ elapsedSeconds, running, paused, onStart, onPause, onResume, onStop }) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef(null);
  const btnRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    function handleClick(e) {
      if (panelRef.current && !panelRef.current.contains(e.target) &&
          btnRef.current && !btnRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const active = running || paused;

  return (
    <div className="timer-wrap">
      <button
        ref={btnRef}
        className={`topbar-btn timer-btn${active ? " timer-active" : ""}${paused ? " timer-paused" : ""}`}
        onClick={() => setOpen(o => !o)}
        title={active ? `Focus timer: ${fmt(elapsedSeconds)}` : "Start a focus timer"}
      >
        {active ? <span className="timer-btn-time">{fmt(elapsedSeconds)}</span> : "⏱️"}
      </button>

      {open && (
        <div className="timer-panel" ref={panelRef}>
          <div className="timer-panel-title">📚 Focus Timer</div>

          <div className="timer-display">{fmt(elapsedSeconds)}</div>
          <div className="timer-status">
            {!active && "Ready to start"}
            {running && "Studying…"}
            {paused && "On a break"}
          </div>

          <div className="timer-controls">
            {!active && (
              <button className="timer-action primary" onClick={onStart}>▶ Start</button>
            )}
            {running && (
              <>
                <button className="timer-action" onClick={onPause}>⏸ Pause</button>
                <button className="timer-action stop" onClick={onStop}>⏹ Stop</button>
              </>
            )}
            {paused && (
              <>
                <button className="timer-action primary" onClick={onResume}>▶ Resume</button>
                <button className="timer-action stop" onClick={onStop}>⏹ Stop</button>
              </>
            )}
          </div>

          {active && (
            <div className="timer-hint">
              This keeps running even if you switch tabs — come back anytime.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
