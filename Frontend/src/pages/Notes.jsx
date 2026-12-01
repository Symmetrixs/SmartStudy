import { useState, useEffect, useRef, useCallback } from "react";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Dashboard.css";

const API = "/api";

async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

const NAV = [
  { icon: "🏠", label: "Dashboard" },
  { icon: "📄", label: "Notes", active: true },
  { icon: "💬", label: "AI Chatbot" },
  { icon: "📝", label: "Quiz Generator" },
  { icon: "🗓️", label: "Study Scheduler" },
  { icon: "📊", label: "Progress" },
];

const PALETTE = [
  "#1D9E75","#378ADD","#D85A30","#D4537E",
  "#7F77DD","#BA7517","#639922","#E24B4A",
];
function courseColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function parseSubjectCode(name) {
  const m = name.match(/^([A-Z]{2,5}\d{4})/);
  return m ? m[1] : name.substring(0, 8).toUpperCase();
}

function parseSubjectName(name) {
  const withoutCode = name.replace(/^[A-Z]{2,5}\d{4}\s*/, "").trim();
  const src = withoutCode || name;
  return src.split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ");
}

function fileBadge(note) {
  const url = (note.file_url || "").toLowerCase();
  const title = (note.title || "").toLowerCase();
  if (url.includes(".pptx") || title.includes("pptx")) return ["badge-pptx", "PPTX"];
  if (url.includes(".docx") || url.includes(".doc") || title.includes("docx")) return ["badge-doc", "DOCX"];
  if (note.title?.startsWith("[ETP]")) return ["badge-etp", "ETP"];
  return ["badge-pdf", "PDF"];
}

function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// ── Inject Notes-specific styles (scoped to .ns- prefix) ─────────────────────
const NOTES_CSS = `
.ns-shell{display:flex;height:100%;min-height:0;overflow:hidden}
.ns-left{width:260px;min-width:260px;background:var(--card-bg,#fff);border-right:1px solid var(--card-border,#e2edf9);display:flex;flex-direction:column;overflow:hidden;flex-shrink:0}
.ns-left-top{padding:16px 16px 10px;border-bottom:1px solid var(--card-border,#e2edf9);flex-shrink:0}
.ns-left-label{font-size:10px;font-weight:700;color:var(--text-muted,#7a9ab8);letter-spacing:.07em;text-transform:uppercase;margin-bottom:10px}
.ns-upload-zone{border:1.5px dashed var(--card-border,#e2edf9);border-radius:10px;padding:14px 10px;text-align:center;cursor:pointer;transition:border-color .15s,background .15s;background:var(--page-bg,#f0f5fc)}
.ns-upload-zone:hover,.ns-upload-zone.drag{border-color:var(--accent,#1a5fb4);background:var(--accent-light,#D9EAFD)}
.ns-upload-icon{font-size:20px;margin-bottom:4px}
.ns-upload-label{font-size:12px;color:var(--text-muted,#7a9ab8);line-height:1.4}
.ns-upload-label strong{color:var(--accent,#1a5fb4);cursor:pointer}
.ns-upload-types{font-size:10px;color:var(--text-muted,#7a9ab8);margin-top:3px}
.ns-btn-outline{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:7px;border-radius:8px;border:1px solid var(--card-border,#e2edf9);background:var(--card-bg,#fff);font-size:12px;color:var(--text-b,#3a5a80);cursor:pointer;margin-top:7px;transition:background .12s;box-sizing:border-box}
.ns-btn-outline:hover{background:var(--page-bg,#f0f5fc)}
.ns-btn-primary{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:7px;border-radius:8px;border:none;background:var(--accent,#1a5fb4);color:#fff;font-size:12px;cursor:pointer;margin-top:5px;transition:background .12s;box-sizing:border-box}
.ns-btn-primary:hover{opacity:.9}
.ns-btn-primary:disabled{opacity:.55;cursor:not-allowed}
.ns-import-box{background:var(--accent-light,#D9EAFD);border:1px solid var(--accent,#1a5fb4);border-radius:10px;padding:12px;margin-top:8px;font-size:12px}
.ns-import-title{font-size:11px;font-weight:700;color:var(--accent,#1a5fb4);margin-bottom:8px}
.ns-input{width:100%;padding:6px 8px;border-radius:6px;border:1px solid var(--card-border,#e2edf9);font-size:12px;background:var(--card-bg,#fff);color:var(--text-b,#3a5a80);box-sizing:border-box;margin-bottom:5px}
.ns-import-warn{font-size:10px;color:var(--text-muted,#7a9ab8);background:#fffbeb;border:1px solid #fde68a;border-radius:5px;padding:5px 7px;margin:4px 0 6px;line-height:1.4}
.ns-import-running{font-size:11px;color:var(--accent,#1a5fb4);display:flex;align-items:center;gap:6px;padding:4px 0}
.ns-import-done{font-size:11px;color:#0e7c5a;font-weight:600;padding:4px 0}
.ns-import-err{font-size:11px;color:#c0392b;font-weight:600;padding:2px 0}
.ns-spinner{width:11px;height:11px;border:2px solid var(--card-border,#e2edf9);border-top-color:var(--accent,#1a5fb4);border-radius:50%;animation:ns-spin .7s linear infinite;flex-shrink:0}
@keyframes ns-spin{to{transform:rotate(360deg)}}
.ns-course-section-label{padding:10px 16px 4px;font-size:10px;font-weight:700;color:var(--text-muted,#7a9ab8);letter-spacing:.07em;text-transform:uppercase}
.ns-course-list{flex:1;overflow-y:auto;padding:4px 0}
.ns-course-row{display:flex;align-items:center;gap:10px;padding:8px 16px;cursor:pointer;border-left:3px solid transparent;transition:background .1s}
.ns-course-row:hover{background:var(--page-bg,#f0f5fc)}
.ns-course-row.active{background:var(--accent-light,#D9EAFD);border-left-color:var(--accent,#1a5fb4)}
.ns-course-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.ns-course-info{flex:1;min-width:0}
.ns-course-code{font-size:12px;font-weight:600;color:var(--text-h,#0d2a5a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ns-course-cnt{font-size:11px;color:var(--text-muted,#7a9ab8)}
.ns-row-del{padding:2px 6px;border-radius:4px;border:none;background:none;color:var(--text-muted,#7a9ab8);cursor:pointer;font-size:12px;flex-shrink:0;opacity:0;transition:opacity .1s,color .1s}
.ns-course-row:hover .ns-row-del{opacity:1}
.ns-row-del:hover{color:#c0392b}
.ns-main{flex:1;display:flex;flex-direction:column;overflow:hidden;background:var(--page-bg,#f0f5fc)}
.ns-grid-wrap{flex:1;overflow-y:auto;padding:24px}
.ns-page-title{font-size:20px;font-weight:700;color:var(--text-h,#0d2a5a);margin-bottom:4px}
.ns-page-sub{font-size:13px;color:var(--text-muted,#7a9ab8);margin-bottom:20px}
.ns-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:14px}
.ns-card{background:var(--card-bg,#fff);border:1px solid var(--card-border,#e2edf9);border-radius:12px;padding:18px 16px 14px;cursor:pointer;position:relative;overflow:hidden;transition:box-shadow .15s,border-color .15s;box-shadow:var(--card-shadow)}
.ns-card:hover{box-shadow:0 6px 24px rgba(26,95,180,.13);border-color:var(--accent,#1a5fb4)}
.ns-card-bar{position:absolute;top:0;left:0;right:0;height:4px}
.ns-card-del{position:absolute;top:10px;right:10px;padding:3px 7px;border-radius:5px;border:none;background:rgba(255,255,255,.9);color:#bbb;cursor:pointer;font-size:12px;opacity:0;transition:opacity .15s,color .1s}
.ns-card:hover .ns-card-del{opacity:1}
.ns-card-del:hover{color:#c0392b}
.ns-card-code{font-size:11px;font-weight:700;color:var(--text-muted,#7a9ab8);letter-spacing:.04em;margin-top:6px;margin-bottom:5px}
.ns-card-name{font-size:14px;font-weight:600;color:var(--text-h,#0d2a5a);line-height:1.35;margin-bottom:14px}
.ns-card-footer{display:flex;align-items:center;justify-content:space-between}
.ns-card-count{font-size:12px;color:var(--text-muted,#7a9ab8)}
.ns-card-arr{font-size:15px;color:var(--card-border,#e2edf9)}
.ns-notes-wrap{flex:1;overflow-y:auto;padding:20px 24px}
.ns-notes-header{display:flex;align-items:center;gap:10px;margin-bottom:14px;flex-wrap:wrap}
.ns-back{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--accent,#1a5fb4);cursor:pointer;padding:5px 10px;border-radius:7px;border:1px solid var(--card-border,#e2edf9);background:var(--card-bg,#fff);transition:background .1s;flex-shrink:0}
.ns-back:hover{background:var(--accent-light,#D9EAFD)}
.ns-notes-title{flex:1;font-size:15px;font-weight:700;color:var(--text-h,#0d2a5a)}
.ns-btn-del-all{display:flex;align-items:center;gap:5px;font-size:12px;padding:5px 12px;border-radius:7px;border:1px solid #f5c6c0;background:#fff5f4;color:#c0392b;cursor:pointer;transition:background .1s;flex-shrink:0}
.ns-btn-del-all:hover{background:#fce8e6}
.ns-note-row{display:flex;align-items:center;gap:10px;padding:11px 14px;background:var(--card-bg,#fff);border:1px solid var(--card-border,#e2edf9);border-radius:9px;cursor:pointer;margin-bottom:7px;transition:border-color .12s,background .12s;box-shadow:var(--card-shadow)}
.ns-note-row:hover{border-color:var(--accent,#1a5fb4);background:var(--accent-light,#D9EAFD)}
.ns-badge{font-size:10px;font-weight:700;padding:2px 7px;border-radius:4px;text-transform:uppercase;letter-spacing:.04em;flex-shrink:0}
.badge-pdf{background:#E6F1FB;color:#1860A8}
.badge-etp{background:#d4f5ea;color:#0e7c5a}
.badge-pptx{background:#feebc8;color:#c05621}
.badge-doc{background:#ede9fe;color:#7c3aed}
.badge-new{background:#fef9c3;color:#854d0e;font-size:9px;margin-left:auto;flex-shrink:0}
.ns-note-title{flex:1;font-size:13px;font-weight:500;color:var(--text-h,#0d2a5a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ns-note-date{font-size:11px;color:var(--text-muted,#7a9ab8);flex-shrink:0}
.ns-note-del{padding:3px 6px;border-radius:4px;border:none;background:none;color:var(--text-muted,#7a9ab8);cursor:pointer;font-size:12px;flex-shrink:0;transition:color .1s}
.ns-note-del:hover{color:#c0392b}
.ns-viewer{flex:1;display:flex;flex-direction:column;overflow:hidden}
.ns-viewer-hd{padding:12px 20px;border-bottom:1px solid var(--card-border,#e2edf9);display:flex;align-items:center;gap:10px;flex-shrink:0;background:var(--card-bg,#fff)}
.ns-viewer-title-block{flex:1;min-width:0}
.ns-viewer-title{font-size:14px;font-weight:700;color:var(--text-h,#0d2a5a);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ns-viewer-sub{font-size:11px;color:var(--text-muted,#7a9ab8);margin-top:1px}
.ns-tabs{display:flex;border-bottom:1px solid var(--card-border,#e2edf9);padding:0 20px;background:var(--card-bg,#fff);flex-shrink:0}
.ns-tab{padding:9px 14px;font-size:13px;cursor:pointer;color:var(--text-muted,#7a9ab8);border-bottom:2px solid transparent;background:none;border-left:none;border-right:none;border-top:none;margin-bottom:-1px;transition:color .1s}
.ns-tab.active{color:var(--accent,#1a5fb4);border-bottom-color:var(--accent,#1a5fb4)}
.ns-viewer-body{flex:1;overflow:hidden;position:relative}
.ns-viewer-body iframe{width:100%;height:100%;border:none;display:block}
.ns-text-view{padding:24px;overflow-y:auto;height:100%;box-sizing:border-box;font-size:13.5px;line-height:1.9;color:var(--text-b,#3a5a80);white-space:pre-wrap;font-family:'DM Sans',system-ui,sans-serif;background:var(--card-bg,#fff)}
.ns-simplify-bar{padding:10px 20px;background:var(--accent-light,#D9EAFD);border-top:1px solid var(--card-border,#e2edf9);display:flex;align-items:center;gap:10px;flex-shrink:0}
.ns-btn-simplify{display:flex;align-items:center;gap:6px;padding:7px 18px;border-radius:8px;border:none;background:var(--accent,#1a5fb4);color:#fff;font-size:13px;cursor:pointer;font-weight:600;transition:background .12s}
.ns-btn-simplify:hover{opacity:.9}
.ns-btn-simplify:disabled{opacity:.55;cursor:not-allowed}
.ns-simplify-hint{font-size:12px;color:var(--text-muted,#7a9ab8)}
.ns-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;gap:10px;text-align:center;padding:32px;color:var(--text-muted,#7a9ab8)}
.ns-empty-icon{font-size:48px;margin-bottom:4px}
.ns-empty-title{font-size:16px;font-weight:700;color:var(--text-h,#0d2a5a)}
.ns-empty p{font-size:13px;line-height:1.5;max-width:260px;margin:0}
.ns-modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px}
.ns-modal{background:var(--card-bg,#fff);border-radius:14px;padding:28px;width:100%;max-width:400px;box-shadow:0 20px 60px rgba(0,0,0,.18)}
.ns-modal h3{font-size:16px;font-weight:700;color:var(--text-h,#0d2a5a);margin:0 0 8px}
.ns-modal p{font-size:13px;color:var(--text-b,#3a5a80);margin:0 0 20px;line-height:1.5}
.ns-modal-btns{display:flex;gap:10px;justify-content:flex-end}
.ns-modal-cancel{padding:8px 18px;border-radius:8px;border:1px solid var(--card-border,#e2edf9);background:var(--card-bg,#fff);font-size:13px;cursor:pointer;color:var(--text-b,#3a5a80)}
.ns-modal-ok{padding:8px 18px;border-radius:8px;border:none;background:#c0392b;color:#fff;font-size:13px;cursor:pointer;font-weight:600}
.ns-modal-wide{max-width:600px;padding:34px}
.ns-modal-field-row{display:grid;grid-template-columns:1fr 2fr;gap:12px;margin-top:8px}
.ns-modal-sublabel{font-size:10px;font-weight:600;color:var(--text-muted,#7a9ab8);margin-bottom:4px}
.ns-modal-ok-blue{padding:8px 18px;border-radius:8px;border:none;background:var(--accent,#1a5fb4);color:#fff;font-size:13px;cursor:pointer;font-weight:600}
.ns-modal-ok-blue:disabled{opacity:.5;cursor:not-allowed}
.ns-modal-label{font-size:11px;font-weight:700;color:var(--text-muted,#7a9ab8);letter-spacing:.05em;text-transform:uppercase;margin:14px 0 6px}
.ns-modal-label:first-of-type{margin-top:0}
.ns-modal-hint{font-size:11px;color:var(--text-muted,#7a9ab8);margin:-3px 0 0}
.ns-modal-dropzone{border:1.5px dashed var(--card-border,#e2edf9);border-radius:10px;padding:26px 12px;text-align:center;cursor:pointer;background:var(--page-bg,#f0f5fc);transition:border-color .15s,background .15s}
.ns-modal-dropzone:hover,.ns-modal-dropzone.drag{border-color:var(--accent,#1a5fb4);background:var(--accent-light,#D9EAFD)}
.ns-modal-dropzone-icon{font-size:20px;margin-bottom:4px}
.ns-modal-dropzone-label{font-size:12px;color:var(--text-muted,#7a9ab8);line-height:1.4}
.ns-modal-dropzone-label strong{color:var(--accent,#1a5fb4)}
.ns-file-chip-list{display:flex;flex-direction:column;gap:6px;margin:10px 0 0;max-height:130px;overflow-y:auto}
.ns-file-chip{display:flex;align-items:center;gap:8px;background:var(--page-bg,#f0f5fc);border:1px solid var(--card-border,#e2edf9);border-radius:7px;padding:6px 10px;font-size:12px;color:var(--text-b,#3a5a80)}
.ns-file-chip-name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ns-file-chip-rm{border:none;background:none;color:var(--text-muted,#7a9ab8);cursor:pointer;font-size:13px;flex-shrink:0}
.ns-file-chip-rm:hover{color:#c0392b}
.ns-modal-toggle-group{display:flex;gap:8px;margin-top:4px}
.ns-modal-toggle-btn{flex:1;padding:8px;border-radius:8px;border:1.5px solid var(--card-border,#e2edf9);background:var(--card-bg,#fff);color:var(--text-b,#3a5a80);font-size:12px;font-weight:600;cursor:pointer;transition:background .12s,border-color .12s,color .12s}
.ns-modal-toggle-btn.active{border-color:var(--accent,#1a5fb4);background:var(--accent-light,#D9EAFD);color:var(--accent,#1a5fb4)}
.ns-select{width:100%;padding:6px 8px;border-radius:6px;border:1px solid var(--card-border,#e2edf9);font-size:12px;background:var(--card-bg,#fff);color:var(--text-b,#3a5a80);box-sizing:border-box;margin-bottom:5px}
`;

function injectCSS(id, css) {
  if (document.getElementById(id)) return;
  const el = document.createElement("style");
  el.id = id;
  el.textContent = css;
  document.head.appendChild(el);
}

// ── Confirm modal ─────────────────────────────────────────────────────────────
function ConfirmModal({ title, message, onConfirm, onCancel }) {
  return (
    <div className="ns-modal-bg" onClick={onCancel}>
      <div className="ns-modal" onClick={e => e.stopPropagation()}>
        <h3>{title}</h3>
        <p>{message}</p>
        <div className="ns-modal-btns">
          <button className="ns-modal-cancel" onClick={onCancel}>Cancel</button>
          <button className="ns-modal-ok" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  );
}

// ── Add Note manually modal (subject + file picker from computer) ───────────
function AddNoteModal({ subjects, defaultSubject, onClose, onAdded }) {
  const isExistingDefault = defaultSubject && subjects.includes(defaultSubject);
  const [courseMode, setCourseMode] = useState(isExistingDefault ? "existing" : (subjects.length > 0 ? "existing" : "new"));
  const [existingSubject, setExistingSubject] = useState(isExistingDefault ? defaultSubject : (subjects[0] || ""));
  const [courseCode, setCourseCode] = useState(isExistingDefault ? "" : parseSubjectCode(defaultSubject || ""));
  const [courseName, setCourseName] = useState(isExistingDefault ? "" : parseSubjectName(defaultSubject || ""));
  const [files, setFiles] = useState([]);          // File[] queued, not yet uploaded
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [failed, setFailed] = useState([]);        // [{file, message}]
  const [doneCount, setDoneCount] = useState(0);   // successfully saved this session
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const subject = courseMode === "existing"
    ? existingSubject
    : `${courseCode.trim()} ${courseName.trim()}`.trim();

  const canSubmit = courseMode === "existing"
    ? !!existingSubject
    : (courseCode.trim() && courseName.trim());

  const ACCEPTED = ["pdf", "pptx", "ppt", "docx", "doc", "txt"];

  function addFiles(list) {
    const valid = [];
    const rejected = [];
    for (const f of list) {
      const ext = f.name.split(".").pop().toLowerCase();
      if (ACCEPTED.includes(ext)) valid.push(f);
      else rejected.push(f.name);
    }
    if (rejected.length) setError(`Unsupported file type: ${rejected.join(", ")}`);
    else setError("");
    if (valid.length) {
      setFiles(prev => {
        const existingNames = new Set(prev.map(f => f.name + f.size));
        const merged = [...prev];
        for (const f of valid) if (!existingNames.has(f.name + f.size)) merged.push(f);
        return merged;
      });
    }
  }

  function removeFile(idx) {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  }

  function retryFailed() {
    setFiles(failed.map(f => f.file));
    setFailed([]);
    setError("");
  }

  async function handleSubmit() {
    if (!canSubmit || files.length === 0 || uploading) return;
    setUploading(true);
    setError("");
    setFailed([]);
    setProgress({ done: 0, total: files.length });

    const newFailures = [];
    let successCount = 0;

    // Sequential, one at a time — so a single slow/failed file can't silently
    // wipe out the rest, and we can show live progress.
    for (const file of files) {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", file.name.replace(/\.[^.]+$/, ""));
      fd.append("subject", subject);
      try {
        const res = await fetch(`${API}/notes/upload`, { method: "POST", credentials: "include", body: fd });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `Upload failed (HTTP ${res.status})`);
        }
        successCount++;
      } catch (e) {
        newFailures.push({ file, message: e.message || "Upload failed" });
      }
      setProgress(p => ({ ...p, done: p.done + 1 }));
    }

    setUploading(false);
    setDoneCount(c => c + successCount);

    if (newFailures.length > 0) {
      // Keep the modal open and show exactly what failed — never auto-close
      // on a partial failure, so nothing silently disappears.
      setFiles([]);
      setFailed(newFailures);
      setError(
        `${successCount} of ${files.length} file(s) saved. ${newFailures.length} failed:\n` +
        newFailures.map(f => `• ${f.file.name}: ${f.message}`).join("\n")
      );
      if (successCount > 0) onAdded({ keepOpen: true }); // refresh list in background, don't close
      return;
    }

    // All succeeded — safe to close.
    onAdded({ keepOpen: false });
  }

  return (
    <div className="ns-modal-bg" onClick={uploading ? undefined : onClose}>
      <div className="ns-modal ns-modal-wide" onClick={e => e.stopPropagation()}>
        <h3>Add Note Manually</h3>
        <p>Choose a course and import one or more files from your computer.</p>

        <div className="ns-modal-label">Course</div>
        <div className="ns-modal-toggle-group">
          <button
            type="button"
            className={`ns-modal-toggle-btn${courseMode === "existing" ? " active" : ""}`}
            onClick={() => setCourseMode("existing")}
            disabled={subjects.length === 0}
          >
            Existing Course
          </button>
          <button
            type="button"
            className={`ns-modal-toggle-btn${courseMode === "new" ? " active" : ""}`}
            onClick={() => setCourseMode("new")}
          >
            New Course
          </button>
        </div>

        {courseMode === "existing" ? (
          subjects.length === 0 ? (
            <div className="ns-modal-hint" style={{ marginTop: 8 }}>You don't have any courses yet — use "New Course" instead.</div>
          ) : (
            <select className="ns-select" style={{ marginTop: 8 }} value={existingSubject} onChange={e => setExistingSubject(e.target.value)}>
              {subjects.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          )
        ) : (
          <div className="ns-modal-field-row">
            <div>
              <div className="ns-modal-sublabel">Course Code</div>
              <input
                className="ns-input"
                placeholder="e.g. BAZ3423"
                value={courseCode}
                onChange={e => setCourseCode(e.target.value.toUpperCase())}
                autoFocus
              />
            </div>
            <div>
              <div className="ns-modal-sublabel">Course Name</div>
              <input
                className="ns-input"
                placeholder="e.g. Information Technology Security"
                value={courseName}
                onChange={e => setCourseName(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="ns-modal-label">File(s)</div>
        <div
          className={`ns-modal-dropzone${dragging ? " drag" : ""}`}
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => { e.preventDefault(); setDragging(false); addFiles([...e.dataTransfer.files]); }}
          onClick={() => inputRef.current?.click()}
        >
          <div className="ns-modal-dropzone-icon">📁</div>
          <div className="ns-modal-dropzone-label">Drag & drop or <strong>click to browse</strong></div>
          <div className="ns-modal-hint">PDF · DOCX · PPTX · TXT — you can select multiple files at once</div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.pptx,.ppt,.docx,.doc,.txt"
          multiple
          style={{ display: "none" }}
          onChange={e => { addFiles([...e.target.files]); e.target.value = ""; }}
        />

        {files.length > 0 && (
          <div className="ns-file-chip-list">
            {files.map((f, i) => (
              <div className="ns-file-chip" key={f.name + f.size + i}>
                <span>📄</span>
                <span className="ns-file-chip-name">{f.name}</span>
                <button className="ns-file-chip-rm" onClick={() => removeFile(i)} disabled={uploading}>✕</button>
              </div>
            ))}
          </div>
        )}

        {uploading && (
          <div className="ns-import-running" style={{ marginTop: 10 }}>
            <span className="ns-spinner" />
            Uploading {progress.done} / {progress.total}…
          </div>
        )}

        {!uploading && doneCount > 0 && failed.length === 0 && (
          <div className="ns-import-done" style={{ marginTop: 10 }}>✓ {doneCount} note{doneCount === 1 ? "" : "s"} saved.</div>
        )}

        {error && <div className="ns-import-err" style={{ whiteSpace: "pre-line", marginTop: 10 }}>{error}</div>}

        <div className="ns-modal-btns" style={{ marginTop: 18 }}>
          {failed.length > 0 ? (
            <>
              <button className="ns-modal-cancel" onClick={onClose}>Close</button>
              <button className="ns-modal-ok-blue" onClick={retryFailed}>Retry {failed.length} Failed</button>
            </>
          ) : (
            <>
              <button className="ns-modal-cancel" onClick={onClose} disabled={uploading}>
                {doneCount > 0 ? "Done" : "Cancel"}
              </button>
              <button
                className="ns-modal-ok-blue"
                onClick={handleSubmit}
                disabled={!canSubmit || files.length === 0 || uploading}
              >
                {uploading ? "Adding…" : `Add ${files.length || ""} Note${files.length === 1 ? "" : "s"}`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Import panel (3-phase: credentials → scan → pick → save) ────────────────
// The "pick" phase renders as a FULL-AREA OVERLAY over the main content,
// so the checklist has room to breathe instead of being squeezed in the sidebar.
function ImportPanel({ onShowPicker }) {
  // This component only handles credentials + scan trigger.
  // The picker overlay is rendered at the top level (Notes component).
  const [phase, setPhase] = useState("creds");
  const [email, setEmail]       = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg]           = useState("");
  const pollRef = useRef(null);

  function stopPoll() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }
  useEffect(() => () => stopPoll(), []);

  async function startScan() {
    if (!email || !password) return;
    setPhase("scanning"); setMsg("Logging into ULearn and discovering your notes…");
    try {
      await apiFetch("/scraper/scan", {
        method: "POST",
        body: JSON.stringify({ ulearn_email: email, ulearn_password: password }),
      });
      pollRef.current = setInterval(async () => {
        try {
          const r = await apiFetch("/scraper/scan-status");
          if (r.status === "done") {
            stopPoll();
            onShowPicker({ courses: r.courses || [], email, password });
            setPhase("creds"); // reset for next time
          } else if (r.status === "error") {
            stopPoll(); setPhase("error"); setMsg(r.error || "Scan failed.");
          }
        } catch (_) {}
      }, 2500);
    } catch (e) { setPhase("error"); setMsg(e.message); }
  }

  return (
    <div className="ns-import-box">
      <div className="ns-import-title">🎓 ULearn Import</div>
      {(phase === "creds" || phase === "error") && <>
        <input className="ns-input" placeholder="MatricNo@student.utem.edu.my"
          value={email} onChange={e => setEmail(e.target.value)} />
        <input className="ns-input" type="password" placeholder="UTeM / Office 365 password"
          value={password} onChange={e => setPassword(e.target.value)} />
        <div className="ns-import-warn">🔒 Credentials are used only for this request and never stored.</div>
        {phase === "error" && <div className="ns-import-err">✕ {msg}</div>}
        <button className="ns-btn-primary" onClick={startScan} disabled={!email || !password}>
          Scan my ULearn notes
        </button>
      </>}
      {phase === "scanning" && (
        <div className="ns-import-running"><span className="ns-spinner" />{msg}</div>
      )}
    </div>
  );
}

// ── File picker overlay (full-area, shown over main content) ─────────────────
function FilePickerOverlay({ courses, email, password, onSaved, onCancel }) {
  const [selected, setSelected] = useState(() => {
    const s = {};
    courses.forEach(c => c.files.forEach(f => { s[f.url] = true; }));
    return s;
  });
  const [phase, setPhase] = useState("pick"); // pick | saving | done | error
  const [msg, setMsg]     = useState("");
  const pollRef = useRef(null);

  function stopPoll() {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }
  useEffect(() => () => stopPoll(), []);

  function toggleFile(url) {
    setSelected(p => ({ ...p, [url]: !p[url] }));
  }
  function toggleCourse(course) {
    const allOn = course.files.every(f => selected[f.url]);
    setSelected(p => {
      const next = { ...p };
      course.files.forEach(f => { next[f.url] = !allOn; });
      return next;
    });
  }
  const totalSelected = Object.values(selected).filter(Boolean).length;
  const totalFiles = courses.reduce((a, c) => a + c.files.length, 0);

  async function saveSelected() {
    const selections = [];
    courses.forEach(c =>
      c.files.forEach(f => {
        if (selected[f.url])
          selections.push({ title: f.title, url: f.url,
                            week: f.week, course_name: c.name, course_url: c.url });
      })
    );
    if (!selections.length) return;
    setPhase("saving");
    setMsg(`Downloading and saving ${selections.length} file(s) — this may take a few minutes…`);
    try {
      await apiFetch("/scraper/save-selected", {
        method: "POST",
        body: JSON.stringify({ ulearn_email: email, ulearn_password: password, selections }),
      });
      pollRef.current = setInterval(async () => {
        try {
          const r = await apiFetch("/scraper/status");
          if (r.status === "done") {
            stopPoll(); setPhase("done");
            setMsg(`✓ Saved ${r.result?.saved ?? 0} notes to your library.`);
            setTimeout(onSaved, 1800);
          } else if (r.status === "error") {
            stopPoll(); setPhase("error"); setMsg(r.error || "Save failed.");
          }
        } catch (_) {}
      }, 2500);
    } catch (e) { setPhase("error"); setMsg(e.message); }
  }

  return (
    <div style={{
      position: "absolute", inset: 0, background: "var(--page-bg,#f0f5fc)",
      zIndex: 10, display: "flex", flexDirection: "column", overflow: "hidden"
    }}>
      {/* Header */}
      <div style={{
        padding: "16px 24px", background: "var(--card-bg,#fff)",
        borderBottom: "1px solid var(--card-border,#e2edf9)",
        display: "flex", alignItems: "center", gap: 12, flexShrink: 0
      }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-h,#0d2a5a)" }}>
            Select Notes to Import
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted,#7a9ab8)", marginTop: 2 }}>
            Found {totalFiles} lecture files across {courses.length} courses — tick what you want to save
          </div>
        </div>
        {phase === "pick" && (
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--text-muted,#7a9ab8)" }}>
              {totalSelected} selected
            </span>
            <button className="ns-btn-outline" style={{ width: "auto", marginTop: 0, padding: "6px 14px" }}
              onClick={onCancel}>Cancel</button>
            <button className="ns-btn-primary" style={{ width: "auto", marginTop: 0, padding: "6px 18px", fontSize: 13 }}
              onClick={saveSelected} disabled={totalSelected === 0}>
              Save {totalSelected > 0 ? totalSelected : ""} file{totalSelected !== 1 ? "s" : ""}
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      {phase === "pick" && (
        <div style={{ flex: 1, overflowY: "auto", padding: "20px 24px" }}>
          {courses.map(course => {
            const color = courseColor(course.name);
            const code  = parseSubjectCode(course.name);
            const name  = parseSubjectName(course.name);
            const allOn = course.files.every(f => selected[f.url]);
            return (
              <div key={course.id} style={{
                background: "var(--card-bg,#fff)",
                border: "1px solid var(--card-border,#e2edf9)",
                borderRadius: 10, marginBottom: 12, overflow: "hidden",
                boxShadow: "var(--card-shadow)"
              }}>
                {/* Course header */}
                <div
                  style={{
                    display: "flex", alignItems: "center", gap: 10,
                    padding: "12px 16px", cursor: "pointer",
                    borderBottom: "1px solid var(--card-border,#e2edf9)",
                    background: allOn ? "var(--accent-light,#D9EAFD)" : "var(--card-bg,#fff)"
                  }}
                  onClick={() => toggleCourse(course)}
                >
                  <input type="checkbox" readOnly checked={allOn}
                    style={{ accentColor: "var(--accent,#1a5fb4)", width: 16, height: 16, flexShrink: 0 }} />
                  <div style={{ width: 10, height: 10, borderRadius: "50%", background: color, flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: "var(--text-h,#0d2a5a)" }}>
                      {code}
                    </span>
                    <span style={{ fontSize: 13, color: "var(--text-b,#3a5a80)", marginLeft: 8 }}>
                      {name}
                    </span>
                  </div>
                  <span style={{ fontSize: 12, color: "var(--text-muted,#7a9ab8)" }}>
                    {course.files.filter(f => selected[f.url]).length} / {course.files.length} selected
                  </span>
                </div>
                {/* File rows */}
                <div style={{ padding: "4px 0" }}>
                  {course.files.map(f => (
                    <div
                      key={f.url}
                      style={{
                        display: "flex", alignItems: "center", gap: 10,
                        padding: "8px 16px 8px 32px", cursor: "pointer",
                        background: selected[f.url] ? "var(--accent-light,#D9EAFD)" : "transparent",
                        transition: "background .1s"
                      }}
                      onClick={() => toggleFile(f.url)}
                    >
                      <input type="checkbox" readOnly checked={!!selected[f.url]}
                        style={{ accentColor: "var(--accent,#1a5fb4)", width: 14, height: 14, flexShrink: 0 }} />
                      <span style={{
                        fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4,
                        background: "#E6F1FB", color: "#1860A8", textTransform: "uppercase",
                        letterSpacing: ".04em", flexShrink: 0
                      }}>PDF</span>
                      <span style={{
                        flex: 1, fontSize: 13, color: "var(--text-b,#3a5a80)",
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"
                      }}>{f.title}</span>
                      <span style={{ fontSize: 11, color: "var(--text-muted,#7a9ab8)", flexShrink: 0 }}>
                        {f.week}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(phase === "saving" || phase === "done" || phase === "error") && (
        <div style={{
          flex: 1, display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center", gap: 16, padding: 32
        }}>
          {phase === "saving" && <>
            <span className="ns-spinner" style={{ width: 32, height: 32, borderWidth: 4 }} />
            <div style={{ fontSize: 15, color: "var(--text-h,#0d2a5a)", fontWeight: 600 }}>Saving your notes…</div>
            <div style={{ fontSize: 13, color: "var(--text-muted,#7a9ab8)", textAlign: "center", maxWidth: 340 }}>{msg}</div>
          </>}
          {phase === "done" && <>
            <div style={{ fontSize: 40 }}>✅</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-h,#0d2a5a)" }}>Import complete</div>
            <div style={{ fontSize: 13, color: "var(--text-muted,#7a9ab8)" }}>{msg}</div>
          </>}
          {phase === "error" && <>
            <div style={{ fontSize: 40 }}>❌</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#c0392b" }}>Something went wrong</div>
            <div style={{ fontSize: 13, color: "var(--text-muted,#7a9ab8)", textAlign:"center", maxWidth:340 }}>{msg}</div>
            <button className="ns-btn-outline" style={{ width:"auto", marginTop:8, padding:"8px 20px" }}
              onClick={onCancel}>Close</button>
          </>}
        </div>
      )}
    </div>
  );
}


// ── File viewer ───────────────────────────────────────────────────────────────
// ── Markdown renderer for AI summary ─────────────────────────────────────────
function MarkdownView({ text }) {
  if (!text) return null;
  const lines = text.split("\n");
  return (
    <div style={{ fontSize: 13.5, lineHeight: 1.85, color: "var(--text-b,#3a5a80)" }}>
      {lines.map((line, i) => {
        if (line.startsWith("## ")) return (
          <div key={i} style={{ fontWeight: 700, fontSize: 14, color: "var(--text-h,#0d2a5a)", marginTop: 18, marginBottom: 4, borderBottom: "1px solid var(--card-border,#e2edf9)", paddingBottom: 3 }}>
            {line.slice(3)}
          </div>
        );
        if (line.startsWith("# ")) return (
          <div key={i} style={{ fontWeight: 700, fontSize: 16, color: "var(--text-h,#0d2a5a)", marginTop: 22, marginBottom: 6 }}>
            {line.slice(2)}
          </div>
        );
        if (line.match(/^[-•*]\s/)) return (
          <div key={i} style={{ display: "flex", gap: 8, marginLeft: 4, marginBottom: 3 }}>
            <span style={{ color: "#1a5fb4", flexShrink: 0, marginTop: 2 }}>•</span>
            <span>{renderBold(line.slice(2))}</span>
          </div>
        );
        if (line.match(/^\d+\.\s/)) {
          const dot = line.indexOf(". ");
          return (
            <div key={i} style={{ display: "flex", gap: 8, marginLeft: 4, marginBottom: 3 }}>
              <span style={{ color: "#1a5fb4", flexShrink: 0, minWidth: 20 }}>{line.slice(0, dot + 1)}</span>
              <span>{renderBold(line.slice(dot + 2))}</span>
            </div>
          );
        }
        if (!line.trim()) return <div key={i} style={{ height: 8 }} />;
        return <div key={i} style={{ marginBottom: 3 }}>{renderBold(line)}</div>;
      })}
    </div>
  );
}

function renderBold(text) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**")
      ? <strong key={i} style={{ color: "var(--text-h,#0d2a5a)" }}>{p.slice(2, -2)}</strong>
      : p
  );
}

// ── File viewer ───────────────────────────────────────────────────────────────
function FileViewer({ note, onBack, onSimplify }) {
  const [tab, setTab]           = useState("file");
  const [simplifying, setSimplifying] = useState(false);
  const [simplified, setSimplified]   = useState(note.simplified || null);
  const [statusMsg, setStatusMsg]     = useState("");
  const pollRef = useRef(null);
  const [badgeCls, badgeLabel]  = fileBadge(note);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  // Resume-on-return: simplification runs server-side in a background
  // thread, so it keeps going even if the student navigates away — but the
  // old code only ever checked the (possibly stale) `note` prop on mount,
  // so coming back showed "No summary yet" even though the job was still
  // running or had actually finished. Always ask the backend for the real
  // current status when this note is opened, and resume watching if it's
  // still in progress.
  useEffect(() => {
    let cancelled = false;
    setSimplified(note.simplified || null);
    setSimplifying(false);
    setStatusMsg("");
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }

    (async () => {
      try {
        const r = await apiFetch(`/notes/${note.id}`);
        const n = r.note;
        if (cancelled || !n) return;
        if (n.status === "done" && n.simplified) {
          setSimplified(n.simplified);
        } else if (n.status === "processing") {
          // A job is still running from before — pick up watching it
          // instead of leaving the student stuck on "click Simplify again".
          setSimplifying(true);
          setTab("summary");
          setStatusMsg("Still generating — this kept running in the background while you were away.");
          startPolling();
        } else if (n.status === "error") {
          setStatusMsg("AI error — " + (n.simplified || "check Flask logs"));
        }
      } catch (_) {}
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  function startPolling() {
    let tries = 0;
    pollRef.current = setInterval(async () => {
      tries++;
      try {
        const r = await apiFetch(`/notes/${note.id}`);
        const n = r.note;
        if (n?.status === "done" && n?.simplified) {
          clearInterval(pollRef.current);
          setSimplified(n.simplified);
          setTab("summary");
          setSimplifying(false);
          setStatusMsg("");
          if (onSimplify) onSimplify(n);
        } else if (n?.status === "error") {
          clearInterval(pollRef.current);
          setSimplifying(false);
          setStatusMsg("AI error — " + (n.simplified || "check Flask logs"));
        }
      } catch (_) {}
      if (tries > 220) {   // 220 × 3s ≈ 11 min — gives backend's 10-min Ollama timeout room to fire first
        clearInterval(pollRef.current);
        setSimplifying(false);
        setStatusMsg("Still no response after 11 minutes. Check the Flask/Docker logs — Ollama may be overloaded or stuck.");
      }
    }, 3000);
  }

  async function handleSimplify(force = false) {
    if (simplifying) return;
    setSimplifying(true);
    setStatusMsg(force ? "Re-generating from scratch…" : "Contacting Ollama…");

    try {
      // POST — backend returns 200 (cache/DB hit) or 202 (queued/already running)
      const resp = await apiFetch(`/notes/${note.id}/simplify${force ? "?force=true" : ""}`, { method: "POST" });

      // ── Instant return (cache or DB hit) ──────────────────────────────────
      if (resp.status === "done" && resp.simplified) {
        setSimplified(resp.simplified);
        setTab("summary");
        setSimplifying(false);
        setStatusMsg("");
        if (onSimplify) onSimplify({ ...note, simplified: resp.simplified, status: "done" });
        return;
      }

      // ── Processing — poll until done. This also covers the case where a
      // job was already running from before this button click (backend
      // won't double-start Ollama) — either way we just watch it through. ──
      setStatusMsg("Llama 3 is generating your study guide… on CPU this can take 2–8 minutes for a full lecture, especially the first run. Feel free to navigate away — it'll keep running and pick up right here when you come back.");
      startPolling();

    } catch (e) {
      setSimplifying(false);
      setStatusMsg("Error: " + e.message);
    }
  }

  return (
    <div className="ns-viewer">
      <div className="ns-viewer-hd">
        <button className="ns-back" onClick={onBack}>← Back</button>
        <div className="ns-viewer-title-block">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className={`ns-badge ${badgeCls}`}>{badgeLabel}</span>
            <span className="ns-viewer-title">{note.title}</span>
          </div>
          <div className="ns-viewer-sub">{note.subject}</div>
        </div>
      </div>

      <div className="ns-tabs">
        <button className={`ns-tab${tab === "file" ? " active" : ""}`} onClick={() => setTab("file")}>📄 File</button>
        <button className={`ns-tab${tab === "summary" ? " active" : ""}`} onClick={() => setTab("summary")}>✨ AI Summary</button>
      </div>

      <div className="ns-viewer-body">
        {tab === "file" && (
          note.file_url ? (
            <iframe
              src={(() => {
                const url = note.file_url;
                const lower = url.toLowerCase();
                if (lower.endsWith(".pdf") || lower.includes(".pdf?")) return url;
                return `https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`;
              })()}
              title={note.title}
              allow="fullscreen"
            />
          ) : (
            <div className="ns-empty">
              <div className="ns-empty-icon">🔗</div>
              <div className="ns-empty-title">File not stored</div>
              <p>No file attached. The AI can still summarise if content was extracted during import.</p>
            </div>
          )
        )}

        {tab === "summary" && (
          <div className="ns-text-view" style={{ padding: 28, overflowY: "auto", height: "100%", boxSizing: "border-box", background: "var(--card-bg,#fff)" }}>
            {simplifying ? (
              <div className="ns-empty" style={{ height: "auto", paddingTop: 60 }}>
                <span className="ns-spinner" style={{ width: 28, height: 28, borderWidth: 3 }} />
                <div className="ns-empty-title" style={{ marginTop: 16 }}>Generating summary…</div>
                <p style={{ maxWidth: 320, textAlign: "center" }}>{statusMsg}</p>
              </div>
            ) : simplified ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                  <div style={{ fontSize: 11, color: "var(--text-muted,#7a9ab8)", display: "flex", alignItems: "center", gap: 6 }}>
                    ✨ <span>AI-generated exam summary</span>
                  </div>
                  <button
                    onClick={() => handleSimplify(true)}
                    style={{ fontSize: 11, padding: "3px 10px", borderRadius: 6, border: "1px solid var(--card-border,#e2edf9)", background: "var(--page-bg,#f0f5fc)", cursor: "pointer", color: "var(--text-muted,#7a9ab8)" }}
                  >
                    🔄 Re-generate
                  </button>
                </div>
                <MarkdownView text={simplified} />
              </>
            ) : (
              <div className="ns-empty" style={{ height: "auto", paddingTop: 60 }}>
                <div className="ns-empty-icon">✨</div>
                <div className="ns-empty-title">No summary yet</div>
                <p>Click <strong>Simplify with AI</strong> below to generate an exam-ready study guide from this note.</p>
                {statusMsg && <p style={{ color: "#c0392b", marginTop: 8, fontSize: 12 }}>{statusMsg}</p>}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ns-simplify-bar">
        <button className="ns-btn-simplify" onClick={() => handleSimplify(false)} disabled={simplifying}>
          {simplifying
            ? <><span className="ns-spinner" style={{ borderTopColor: "#fff" }} /> Simplifying…</>
            : <>✨ Simplify with AI</>
          }
        </button>
        <span className="ns-simplify-hint">
          {simplified ? "Click again to refresh (uses cache — instant if unchanged)" : "AI condenses this into an exam-ready summary"}
        </span>
      </div>
    </div>
  );
}

// ── Notes list ────────────────────────────────────────────────────────────────
function NotesList({ course, notes, onSelectNote, onBack, onDeleteNote, onDeleteAll }) {
  const [confirmAll, setConfirmAll] = useState(false);

  return (
    <div className="ns-viewer" style={{ background: "var(--page-bg,#f0f5fc)" }}>
      <div className="ns-viewer-hd">
        <button className="ns-back" onClick={onBack}>← Courses</button>
        <div className="ns-viewer-title-block">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: courseColor(course), display: "inline-block", flexShrink: 0 }} />
            <span className="ns-viewer-title">{parseSubjectName(course)}</span>
          </div>
          <div className="ns-viewer-sub">{parseSubjectCode(course)} · {notes.length} note{notes.length !== 1 ? "s" : ""}</div>
        </div>
        <button className="ns-btn-del-all" onClick={() => setConfirmAll(true)}>🗑 Delete all</button>
      </div>

      <div className="ns-notes-wrap">
        {notes.length === 0 ? (
          <div className="ns-empty" style={{ height: 280 }}>
            <div className="ns-empty-icon">📂</div>
            <div className="ns-empty-title">No notes</div>
            <p>Import from ULearn or upload a file to add notes to this course.</p>
          </div>
        ) : notes.map(note => {
          const [cls, label] = fileBadge(note);
          return (
            <div key={note.id} className="ns-note-row" onClick={() => onSelectNote(note)}>
              <span className={`ns-badge ${cls}`}>{label}</span>
              <span className="ns-note-title">{note.title}</span>
              {note.status === "new" && <span className="ns-badge badge-new">NEW</span>}
              <span className="ns-note-date">{formatDate(note.created_at)}</span>
              <button className="ns-note-del" title="Delete" onClick={e => { e.stopPropagation(); onDeleteNote(note.id); }}>✕</button>
            </div>
          );
        })}
      </div>

      {confirmAll && (
        <ConfirmModal
          title="Delete all notes?"
          message={`Permanently delete all ${notes.length} note${notes.length !== 1 ? "s" : ""} in "${parseSubjectName(course)}"? This cannot be undone.`}
          onConfirm={() => { setConfirmAll(false); onDeleteAll(course); }}
          onCancel={() => setConfirmAll(false)}
        />
      )}
    </div>
  );
}

// ── Course grid ───────────────────────────────────────────────────────────────
function CourseGrid({ notes, onSelectCourse, onDeleteCourse }) {
  const [confirmCourse, setConfirmCourse] = useState(null);

  const courses = {};
  for (const n of notes) {
    if (!courses[n.subject]) courses[n.subject] = [];
    courses[n.subject].push(n);
  }
  const list = Object.entries(courses).sort((a, b) => a[0].localeCompare(b[0]));

  if (list.length === 0) {
    return (
      <div className="ns-empty" style={{ flex: 1 }}>
        <div className="ns-empty-icon">📚</div>
        <div className="ns-empty-title">No courses yet</div>
        <p>Click <strong>Import from ULearn</strong> on the left to pull your lecture notes automatically.</p>
      </div>
    );
  }

  return (
    <div className="ns-grid-wrap">
      <div className="ns-page-title">My Courses</div>
      <div className="ns-page-sub">{list.length} course{list.length !== 1 ? "s" : ""} — click to view notes</div>
      <div className="ns-grid">
        {list.map(([subject, subNotes]) => {
          const color = courseColor(subject);
          return (
            <div key={subject} className="ns-card" onClick={() => onSelectCourse(subject)}>
              <div className="ns-card-bar" style={{ background: color }} />
              <button className="ns-card-del" title="Delete course" onClick={e => { e.stopPropagation(); setConfirmCourse(subject); }}>✕</button>
              <div className="ns-card-code">{parseSubjectCode(subject)}</div>
              <div className="ns-card-name">{parseSubjectName(subject)}</div>
              <div className="ns-card-footer">
                <span className="ns-card-count">{subNotes.length} note{subNotes.length !== 1 ? "s" : ""}</span>
                <span className="ns-card-arr">›</span>
              </div>
            </div>
          );
        })}
      </div>

      {confirmCourse && (
        <ConfirmModal
          title="Delete course?"
          message={`Permanently delete all notes in "${parseSubjectName(confirmCourse)}"? This cannot be undone.`}
          onConfirm={() => { const c = confirmCourse; setConfirmCourse(null); onDeleteCourse(c); }}
          onCancel={() => setConfirmCourse(null)}
        />
      )}
    </div>
  );
}

// ── Main Notes page ───────────────────────────────────────────────────────────
export default function Notes({ dark, setDark, onNav, user, onLogout, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, activePage }) {
  injectCSS("ns-styles", NOTES_CSS);

  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showImport, setShowImport] = useState(false);
  const [activeCourse, setActiveCourse] = useState(null);
  const [activeNote, setActiveNote] = useState(null);
  const [pickerData, setPickerData] = useState(null); // {courses, email, password}
  const [showAddModal, setShowAddModal] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  const loadNotes = useCallback(async () => {
    try { const r = await apiFetch("/notes/"); setNotes(r.notes || []); } catch (_) {}
    setLoading(false);
  }, []);

  useEffect(() => { loadNotes(); }, [loadNotes]);

  const navigate = (label) => {
    const map = { Dashboard: "dashboard", Notes: "notes", "AI Chatbot": "chatbot",
      "Quiz Generator": "quiz", "Study Scheduler": "scheduler", Progress: "progress" };
    if (map[label]) onNav(map[label]);
  };

  async function deleteNote(id) {
    try {
      await apiFetch(`/notes/${id}`, { method: "DELETE" });
      setNotes(p => p.filter(n => n.id !== id));
      if (activeNote?.id === id) setActiveNote(null);
    } catch (e) { alert(e.message); }
  }

  async function deleteAllForCourse(subject) {
    try {
      await apiFetch(`/notes/by-subject/${encodeURIComponent(subject)}`, { method: "DELETE" });
      setNotes(p => p.filter(n => n.subject !== subject));
      setActiveCourse(null); setActiveNote(null);
    } catch (e) { alert(e.message); }
  }

  const subjects = [...new Set(notes.map(n => n.subject))].sort();
  const courseNotesFor = s => notes.filter(n => n.subject === s);
  const firstName = user?.full_name?.split(" ")[0] || user?.student_id || "Student";

  return (
    <div className="dash-shell">
      {/* ── Sidebar (identical to Dashboard) ── */}
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon">
            <svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z" /></svg>
          </div>
          <span>SmartStudy<br />Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n => (
          <div key={n.label} className={`nav-item${n.active ? " active" : ""}`} onClick={() => navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span>
            <span>{n.label}</span>
          </div>
        ))}
        <div className="sidebar-spacer" />
        <div className="sidebar-user" onClick={() => onNav("profile")} style={{ cursor: "pointer" }}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info">
            <strong>{firstName}</strong>
            <small>{user?.student_id || ""}</small>
          </div>
        </div>
      </aside>

      {/* ── Content area ── */}
      <div className="dash-content" style={{ padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {/* Topbar */}
        <div className="topbar">
          <div>
            <h2>Note Simplification</h2>
            <p>Upload your lecture notes — AI will turn them into exam-ready summaries</p>
          </div>
          <div className="topbar-actions">
            <button className="topbar-btn" onClick={() => setDark(!dark)}>{dark ? "☀️" : "🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "notes"} />
            <button className="topbar-btn" onClick={onLogout} title="Logout">🚪</button>
          </div>
        </div>

        {showAddModal && (
          <AddNoteModal
            subjects={subjects}
            defaultSubject={activeCourse || ""}
            onClose={() => setShowAddModal(false)}
            onAdded={({ keepOpen } = {}) => { loadNotes(); if (!keepOpen) setShowAddModal(false); }}
          />
        )}

        {/* Notes shell — left panel + main area */}
        <div className="ns-shell">
          {/* Left upload/course panel */}
          <div className="ns-left">
            <div className="ns-left-top">
              <div className="ns-left-label">Upload Notes</div>
              <button className="ns-btn-outline" style={{ marginTop: 0 }} onClick={() => setShowAddModal(true)}>+ Add Note Manually</button>
              <button className="ns-btn-primary" onClick={() => setShowImport(v => !v)}>
                🎓 {showImport ? "Close Import" : "Import from ULearn"}
              </button>
              {showImport && (
                <ImportPanel
                  onShowPicker={(data) => { setPickerData(data); setShowImport(false); }}
                />
              )}
            </div>

            <div className="ns-course-section-label">
              My Courses <span style={{ fontWeight: 400, color: "var(--text-muted,#7a9ab8)", marginLeft: 4 }}>{subjects.length}</span>
            </div>
            <div className="ns-course-list">
              {loading ? (
                <div style={{ padding: "20px", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>Loading…</div>
              ) : subjects.length === 0 ? (
                <div style={{ padding: "16px", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.5 }}>No courses yet. Import from ULearn to get started.</div>
              ) : subjects.map(s => {
                const count = courseNotesFor(s).length;
                return (
                  <div key={s} className={`ns-course-row${activeCourse === s ? " active" : ""}`} onClick={() => { setActiveCourse(s); setActiveNote(null); }}>
                    <div className="ns-course-dot" style={{ background: courseColor(s) }} />
                    <div className="ns-course-info">
                      <div className="ns-course-code">{parseSubjectCode(s)}</div>
                      <div className="ns-course-cnt">{count} note{count !== 1 ? "s" : ""}</div>
                    </div>
                    <button className="ns-row-del" title="Delete course" onClick={e => { e.stopPropagation(); deleteAllForCourse(s); }}>✕</button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Main content */}
          <div className="ns-main" style={{ position: "relative" }}>
            {pickerData && (
              <FilePickerOverlay
                courses={pickerData.courses}
                email={pickerData.email}
                password={pickerData.password}
                onSaved={() => { setPickerData(null); loadNotes(); }}
                onCancel={() => setPickerData(null)}
              />
            )}
            {loading ? (
              <div className="ns-empty"><span className="ns-spinner" style={{ width: 22, height: 22, borderWidth: 3 }} /></div>
            ) : activeNote ? (
              <FileViewer
                key={activeNote.id}
                note={activeNote}
                onBack={() => setActiveNote(null)}
                onSimplify={updated => setNotes(p => p.map(n => n.id === updated.id ? { ...n, ...updated } : n))}
              />
            ) : activeCourse ? (
              <NotesList
                course={activeCourse}
                notes={courseNotesFor(activeCourse)}
                onSelectNote={setActiveNote}
                onBack={() => setActiveCourse(null)}
                onDeleteNote={deleteNote}
                onDeleteAll={deleteAllForCourse}
              />
            ) : (
              <CourseGrid
                notes={notes}
                onSelectCourse={s => { setActiveCourse(s); setActiveNote(null); }}
                onDeleteCourse={deleteAllForCourse}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}