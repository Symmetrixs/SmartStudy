import { useState, useEffect, useRef } from "react";
import { quizApi, notesApi } from "../api";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Quiz.css";

const NAV = [
  {icon:"🏠",label:"Dashboard"},{icon:"📄",label:"Notes"},
  {icon:"💬",label:"AI Chatbot"},{icon:"📝",label:"Quiz Generator",active:true},
  {icon:"🗓️",label:"Study Scheduler"},{icon:"📊",label:"Progress"},
];

const MCQ_QUESTIONS = [
  { q:"What does LIFO stand for in the context of a Stack?", opts:["Last In First Out","Linked Index File Object","Linear Input Format Output","Last Index First Operation"], ans:0, exp:"LIFO = Last In First Out — the last element pushed is the first popped." },
  { q:"Average time complexity of searching a Hash Table?", opts:["O(n)","O(log n)","O(1)","O(n²)"], ans:2, exp:"Hash tables provide O(1) average-case using a hash function." },
  { q:"Which traversal visits root node FIRST in a Binary Tree?", opts:["Inorder","Postorder","Preorder","Level-order"], ans:2, exp:"Preorder: Root → Left → Right." },
  { q:"In a Queue, elements are inserted at __ and removed from __.", opts:["Front, Rear","Rear, Front","Top, Bottom","Bottom, Top"], ans:1, exp:"FIFO — enqueue at Rear, dequeue at Front." },
  { q:"Which data structure uses nodes with pointers to the next element?", opts:["Array","Stack","Linked List","Hash Table"], ans:2, exp:"Linked List nodes contain data + pointer to next node." },
];

const STRUCTURED_QUESTIONS = [
  { q:"Explain the difference between Stack and Queue. Give one real-world example each.", marks:4, modelAns:"Stack = LIFO (e.g. browser back button).\nQueue = FIFO (e.g. print queue).", keyPoints:["LIFO definition","FIFO definition","Stack example","Queue example"] },
  { q:"What is a Binary Search Tree? Describe the rules that define a valid BST.", marks:5, modelAns:"BST: each node has ≤2 children. Left < parent, Right > parent. Both subtrees must also be BSTs.", keyPoints:["BST definition","Left < parent","Right > parent","Recursive property"] },
  { q:"Describe hashing. What is a collision and how can it be resolved?", marks:6, modelAns:"Hashing maps keys to indices for O(1) access.\nCollision = two keys → same index.\nResolution: Chaining (linked list at index) or Open Addressing (find next slot).", keyPoints:["Hash function","Collision definition","Chaining","Open addressing"] },
  { q:"Explain Big-O notation. Compare O(n) and O(log n) with examples.", marks:5, modelAns:"Big-O = worst-case time complexity as input grows.\nO(n) = linear — e.g. linear search.\nO(log n) = logarithmic — e.g. binary search (halves at each step).", keyPoints:["Big-O definition","O(n) explanation","O(n) example","O(log n) explanation","O(log n) example"] },
  { q:"What is a Linked List? Compare Singly and Doubly Linked Lists.", marks:4, modelAns:"Linked List = nodes with data + pointers, non-contiguous memory.\nSingly: one pointer (next). Doubly: two pointers (next + prev), bidirectional.", keyPoints:["Definition","Singly LL","Doubly LL","Trade-off"] },
];

export default function Quiz({ dark, setDark, onNav, user, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, activePage }) {
  const [stage,      setStage]      = useState("setup");
  const [qType,      setQType]      = useState("mcq");
  const [subject,    setSubject]    = useState("");
  const [qty,        setQty]        = useState(5);
  const [current,    setCurrent]    = useState(0);
  const [selected,   setSelected]   = useState(null);
  const [revealed,   setRevealed]   = useState(false);
  const [answers,    setAnswers]    = useState([]);
  const [userAns,    setUserAns]    = useState("");
  const [showModel,  setShowModel]  = useState(false);
  const [selfScores, setSelfScores] = useState([]);
  const [userAnswers,setUserAnswers]= useState([]); // typed answer per structured question, for review later
  const [selfMark,   setSelfMark]   = useState(null);
  const [secs,       setSecs]       = useState(0);
  const [pastResults,setPastResults]= useState([]);
  const [reviewingResult, setReviewingResult] = useState(null); // the past quiz_results row currently being reviewed
  const [subjects,   setSubjects]   = useState([]);   // derived from user's notes
  const [allNotes,   setAllNotes]   = useState([]);    // full note list {id, title, subject}, for the "Choose Note" source
  const [notesLoading, setNotesLoading] = useState(true);
  const [aiQuestions, setAiQuestions] = useState(null);   // AI-generated MCQs (replaces hardcoded set when present)
  const [generating,  setGenerating]  = useState(false);
  const [genError,    setGenError]    = useState("");
  const [genWarning,  setGenWarning]  = useState("");      // e.g. "2 questions were rejected during fact-checking"
  const [sourceMode,  setSourceMode]  = useState("subject"); // "subject" | "note" — generate from one specific note in a course
  const [selectedNoteId, setSelectedNoteId] = useState("");
  const timerRef = useRef();

  useEffect(() => { document.documentElement.setAttribute("data-theme", dark?"dark":"light"); }, [dark]);

  useEffect(() => {
    quizApi.listResults().then(d => setPastResults(d.results || [])).catch(()=>{});
  }, []);

  // Load subjects + full note list from user's uploaded notes
  useEffect(() => {
    notesApi.list().then(d => {
      const notes = d.notes || [];
      setAllNotes(notes);
      // Deduplicate subjects
      const seen = new Set();
      const uniqueSubjects = [];
      notes.forEach(n => {
        const key = n.subject?.trim();
        if (key && !seen.has(key)) { seen.add(key); uniqueSubjects.push(key); }
      });
      setSubjects(uniqueSubjects);
      if (uniqueSubjects.length > 0) setSubject(uniqueSubjects[0]);
      if (notes.length > 0) setSelectedNoteId(notes[0].id);
    }).catch(()=>{}).finally(()=>setNotesLoading(false));
  }, []);

  useEffect(() => {
    if (stage === "quiz") { timerRef.current = setInterval(() => setSecs(s => s+1), 1000); }
    else clearInterval(timerRef.current);
    return () => clearInterval(timerRef.current);
  }, [stage]);

  const navigate = (label) => {
    const map = {Dashboard:"dashboard",Notes:"notes","AI Chatbot":"chatbot","Quiz Generator":"quiz","Study Scheduler":"scheduler",Progress:"progress"};
    if (map[label]) onNav(map[label]);
  };

  const fmt = (s) => `${String(Math.floor(s/60)).padStart(2,"0")}:${String(s%60).padStart(2,"0")}`;
  // AI-generated questions take priority once generated; fall back to the
  // hardcoded placeholder set only if generation hasn't run yet (e.g. on
  // first render, before the student clicks "Generate Quiz").
  const QUESTIONS = aiQuestions && aiQuestions.length > 0
    ? aiQuestions
    : (qType === "mcq" ? MCQ_QUESTIONS : STRUCTURED_QUESTIONS);
  // qty is what the student REQUESTED on the setup screen (3/5/10/15).
  // actualQty is how many questions really exist to answer — these can
  // differ once AI generation + hallucination verification has run, since
  // fewer questions than requested may survive that process. Anything that
  // decides "is this the last question" or displays "X of Y" must use
  // actualQty, not qty, or it reads past the end of QUESTIONS and crashes.
  const actualQty = QUESTIONS.length;
  const mcqScore  = answers.filter((a,i) => a===QUESTIONS[i]?.ans).length;
  const structScore = selfScores.reduce((a,b)=>a+b,0);
  const structTotal = QUESTIONS.reduce((a,q)=>a+(q.marks||0),0);
  const firstName = user?.full_name?.split(" ")[0] || "K";

  const startQuiz = async () => {
    setAnswers([]); setSelfScores([]); setUserAnswers([]);
    setCurrent(0); setSelected(null); setRevealed(false); setUserAns("");
    setShowModel(false); setSelfMark(null);
    setGenError(""); setGenWarning("");
    setGenerating(true);

    try {
      let genBody = { n: qty, difficulty: "medium", question_type: qType };

      if (sourceMode === "note") {
        if (!selectedNoteId) { setGenError("Choose a note first."); setGenerating(false); return; }
        const chosenNote = allNotes.find(n => n.id === selectedNoteId);
        genBody.note_id = selectedNoteId;
        setSubject(chosenNote?.title || chosenNote?.subject || "Note Quiz"); // label the saved result meaningfully
      } else {
        genBody.subject = subject;
      }

      const resp = await quizApi.generate(genBody);

      let normalized;
      if (qType === "mcq") {
        // Normalize backend shape {question, options, answer, explanation}
        // into the shape the rest of this component already expects:
        // {q, opts, ans (index), exp}
        normalized = (resp.questions || []).map(item => {
          const optsArr = item.options || [];
          const ansIdx  = optsArr.findIndex(o => o === item.answer);
          return {
            q:    item.question,
            opts: optsArr,
            ans:  ansIdx >= 0 ? ansIdx : 0,
            exp:  item.explanation || "",
          };
        });
      } else {
        // Normalize backend shape {question, marks, model_answer, key_points}
        // into the shape the rest of this component already expects:
        // {q, marks, modelAns, keyPoints}
        normalized = (resp.questions || []).map(item => ({
          q:         item.question,
          marks:     item.marks || 5,
          modelAns:  item.model_answer || "",
          keyPoints: item.key_points || [],
        }));
      }

      if (normalized.length === 0) {
        setGenError("The AI couldn't generate valid questions from this subject's notes. Try simplifying your notes with AI first, or pick a different subject.");
        setGenerating(false);
        return;
      }

      if (resp.rejected_count > 0) {
        setGenWarning(
          `${resp.rejected_count} question${resp.rejected_count > 1 ? "s" : ""} ` +
          `were rejected during fact-checking (not grounded in your notes) and could not be regenerated in time.`
        );
      }

      setAiQuestions(normalized);
      setStage("quiz"); setSecs(0);
    } catch (e) {
      const isOffline = e.message.toLowerCase().includes("ollama") || e.message.includes("503");
      setGenError(
        isOffline
          ? "Ollama isn't running. Start it with 'ollama serve' and try again."
          : `Quiz generation failed: ${e.message}`
      );
    } finally {
      setGenerating(false);
    }
  };

  const restart = () => { setStage("setup"); setAiQuestions(null); setGenError(""); setGenWarning(""); };

  // "Try Again" on the result screen — replay the SAME question set rather
  // than going back to setup. Only resets per-attempt state (answers,
  // current question index, timer), leaving aiQuestions untouched.
  const retrySameQuiz = () => {
    setAnswers([]); setSelfScores([]); setUserAnswers([]);
    setCurrent(0); setSelected(null); setRevealed(false); setUserAns("");
    setShowModel(false); setSelfMark(null);
    setSecs(0);
    setStage("quiz");
  };

  const openReview = (result) => {
    setReviewingResult(result);
    setStage("review");
  };

  // Retry a PAST quiz (from Recent Quizzes), reconstructing the exact same
  // question set from its saved snapshot. Distinct from retrySameQuiz,
  // which only works for the quiz just completed in this session (relies
  // on aiQuestions still being in memory) — this works for any past
  // result, even after navigating away and back, since the full question
  // snapshot was saved into quiz_results.answers at completion time.
  const retryFromHistory = (result) => {
    const snapshot = result.answers || [];
    if (snapshot.length === 0) return; // older result saved before this feature existed — nothing to replay

    if (result.quiz_type === "mcq") {
      setAiQuestions(snapshot.map(s => ({
        q: s.question, opts: s.options, ans: s.correctIndex, exp: s.explanation || "",
      })));
    } else {
      setAiQuestions(snapshot.map(s => ({
        q: s.question, marks: s.marks, modelAns: s.modelAnswer, keyPoints: s.keyPoints || [],
      })));
    }
    setQType(result.quiz_type);
    setSubject(result.subject);
    setQty(result.total_questions);
    setAnswers([]); setSelfScores([]); setUserAnswers([]);
    setCurrent(0); setSelected(null); setRevealed(false); setUserAns("");
    setShowModel(false); setSelfMark(null);
    setSecs(0);
    setGenError(""); setGenWarning("");
    setReviewingResult(null);
    setStage("quiz");
  };

  const mcqNext = () => {
    if (selected===null) return;
    const updatedAnswers = [...answers, selected];
    setAnswers(updatedAnswers);
    if (current+1 >= actualQty) {
      const finalScore = updatedAnswers.filter((a,i) => a===QUESTIONS[i]?.ans).length;
      saveResult(finalScore, actualQty, updatedAnswers, null);
      setStage("result");
      return;
    }
    setCurrent(c=>c+1); setSelected(null); setRevealed(false);
  };

  const structNext = () => {
    if (selfMark===null) return;
    const updatedScores = [...selfScores, selfMark];
    const updatedUserAnswers = [...userAnswers, userAns];
    setSelfScores(updatedScores);
    setUserAnswers(updatedUserAnswers);
    if (current+1 >= actualQty) {
      const finalScore = updatedScores.reduce((a,b)=>a+b,0);
      saveResult(finalScore, structTotal, updatedScores, updatedUserAnswers);
      setStage("result");
      return;
    }
    setCurrent(c=>c+1); setUserAns(""); setShowModel(false); setSelfMark(null);
  };

  const saveResult = async (score, total, finalAnswers, finalUserAnswers) => {
    try {
      // Build a full per-question record so this result can be reviewed
      // later — not just the bare score. Snapshotting QUESTIONS itself
      // (not just the answer arrays) means review still works even if
      // the underlying notes are edited or deleted afterward.
      const reviewData = qType === "mcq"
        ? QUESTIONS.map((q,i) => ({
            question: q.q, options: q.opts, correctIndex: q.ans,
            explanation: q.exp || "", selected: finalAnswers?.[i] ?? null,
          }))
        : QUESTIONS.map((q,i) => ({
            question: q.q, marks: q.marks, modelAnswer: q.modelAns,
            keyPoints: q.keyPoints || [],
            userAnswer: finalUserAnswers?.[i] ?? "",
            selfMark: finalAnswers?.[i] ?? null,  // selfScores passed as finalAnswers for structured quizzes
          }));

      const d = await quizApi.saveResult({
        subject, quiz_type:qType, total_questions:actualQty,
        score, total_marks:total, time_seconds:secs,
        answers: reviewData,
      });
      setPastResults(prev => [d.result, ...prev]);
    } catch(e) { console.warn("Failed to save result", e); }
  };

  const q = QUESTIONS[current];
  const letters = ["A","B","C","D"];
  const optClass = (i) => {
    if (!revealed) return selected===i?"option selected":"option";
    if (i===q.ans) return "option correct";
    if (i===selected && i!==q.ans) return "option wrong";
    return "option";
  };

  return (
    <div className="quiz-shell">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="sidebar-logo-icon"><svg viewBox="0 0 24 24"><path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zM5 13.18v4L12 21l7-3.82v-4L12 17l-7-3.82z"/></svg></div>
          <span>SmartStudy<br/>Assistant</span>
        </div>
        <div className="sidebar-section-label">Menu</div>
        {NAV.map(n => (
          <div key={n.label} className={`nav-item${n.active?" active":""}`} onClick={() => navigate(n.label)}>
            <span className="nav-icon">{n.icon}</span><span>{n.label}</span>
            {n.badge && <span className="nav-badge">{n.badge}</span>}
          </div>
        ))}
        <div className="sidebar-spacer"/>
        <div className="sidebar-user" onClick={() => onNav("profile")} style={{cursor:"pointer"}}>
          <div className="user-avatar">{firstName[0].toUpperCase()}</div>
          <div className="user-info"><strong>{firstName}</strong><small>{user?.student_id}</small></div>
        </div>
      </aside>

      <div className="quiz-main">
        <div className="topbar">
          <div><h2>📝 Quiz Generator</h2><p>AI-generated MCQ or Structured questions from your course materials</p></div>
          <div className="topbar-actions">
            <button className="topbar-btn" onClick={()=>setDark(!dark)}>{dark?"☀️":"🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "quiz"} />
          </div>
        </div>

        <div className="quiz-content">
          {/* Setup */}
          <div className="setup-card">
            <h3>Generate Quiz</h3>
            <div className="form-field">
              <label>Question Type</label>
              <div className="type-toggle">
                <button className={`type-btn${qType==="mcq"?" active":""}`} onClick={()=>{setQType("mcq"); setAiQuestions(null); setGenError(""); setGenWarning(""); if(stage!=="setup")setStage("setup");}}><span>🔘</span> MCQ</button>
                <button className={`type-btn${qType==="structured"?" active":""}`} onClick={()=>{setQType("structured"); setAiQuestions(null); setGenError(""); setGenWarning(""); if(stage!=="setup")setStage("setup");}}><span>✏️</span> Structured</button>
              </div>
            </div>
            <div className="form-field">
              <label>Source</label>
              <div className="type-toggle">
                <button className={`type-btn${sourceMode==="subject"?" active":""}`}
                  onClick={()=>{setSourceMode("subject"); setGenError(""); if(stage!=="setup")setStage("setup");}}>
                  <span>📚</span> My Courses
                </button>
                <button className={`type-btn${sourceMode==="note"?" active":""}`}
                  onClick={()=>{setSourceMode("note"); setGenError(""); if(stage!=="setup")setStage("setup");}}>
                  <span>📄</span> Choose Note
                </button>
              </div>
            </div>
            {sourceMode === "subject" ? (
              <div className="form-field">
                <label>Subject</label>
                {notesLoading ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0"}}>Loading subjects…</div>
                ) : subjects.length === 0 ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0",lineHeight:1.5}}>
                    ⚠️ No subjects found.{" "}
                    <span style={{color:"var(--accent)",cursor:"pointer",textDecoration:"underline"}}
                      onClick={()=>onNav("notes")}>Upload notes first →</span>
                  </div>
                ) : (
                  <select className="form-select" value={subject} onChange={e=>{setSubject(e.target.value); if(stage!=="setup"){setAiQuestions(null); setGenError(""); setGenWarning(""); setStage("setup");}}}>
                    {subjects.map(s=><option key={s} value={s}>{s}</option>)}
                  </select>
                )}
              </div>
            ) : (
              <div className="form-field">
                <label>Note</label>
                {notesLoading ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0"}}>Loading notes…</div>
                ) : allNotes.length === 0 ? (
                  <div style={{fontSize:13,color:"var(--text-muted)",padding:"8px 0",lineHeight:1.5}}>
                    ⚠️ No notes found.{" "}
                    <span style={{color:"var(--accent)",cursor:"pointer",textDecoration:"underline"}}
                      onClick={()=>onNav("notes")}>Upload notes first →</span>
                  </div>
                ) : (
                  <select className="form-select" value={selectedNoteId}
                    onChange={e=>{setSelectedNoteId(e.target.value); if(stage!=="setup"){setAiQuestions(null); setGenError(""); setGenWarning(""); setStage("setup");}}}>
                    {subjects.map(s => (
                      <optgroup key={s} label={s}>
                        {allNotes.filter(n=>n.subject===s).map(n=>(
                          <option key={n.id} value={n.id}>{n.title}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                )}
                <div style={{fontSize:11,color:"var(--text-muted)",marginTop:6}}>Generates a quiz from just this one note.</div>
              </div>
            )}
            <div className="form-field">
              <label>Number of Questions</label>
              <div className="qty-row">
                {[3,5,10,15].map(n=>(
                  <button key={n} className={`qty-btn${qty===n?" active":""}`} onClick={()=>{setQty(n); if(stage!=="setup"){setAiQuestions(null); setGenError(""); setGenWarning(""); setStage("setup");}}}>{n}</button>
                ))}
              </div>
            </div>
            <button className="gen-btn" onClick={startQuiz}
              disabled={(sourceMode==="subject" ? (subjects.length === 0 || notesLoading) : (!selectedNoteId || allNotes.length === 0)) || generating}
              style={(sourceMode==="subject" ? (subjects.length === 0 || notesLoading) : (!selectedNoteId || allNotes.length === 0)) || generating ? {opacity:0.5,cursor:"not-allowed"} : {}}>
              {generating ? "⏳ Generating from your notes…" : "✨ Generate Quiz"}
            </button>

            {genError && (
              <div style={{marginTop:10,padding:"8px 10px",borderRadius:8,background:"#fef2f2",border:"1px solid #fecaca",color:"#c0392b",fontSize:12.5,lineHeight:1.5}}>
                {genError}
              </div>
            )}
            {genWarning && !genError && (
              <div style={{marginTop:10,padding:"8px 10px",borderRadius:8,background:"#fffbeb",border:"1px solid #fde68a",color:"#92400e",fontSize:12.5,lineHeight:1.5}}>
                ⚠️ {genWarning}
              </div>
            )}
            {generating && (
              <div style={{marginTop:10,fontSize:12,color:"var(--text-muted)",lineHeight:1.5}}>
                {sourceMode === "note"
                  ? `Llama 3 is reading "${allNotes.find(n=>n.id===selectedNoteId)?.title || "this note"}" and writing questions — each answer is fact-checked against it before it's shown to you. This can take 1–3 minutes on CPU.`
                  : `Llama 3 is reading your "${subject}" notes and writing questions — each answer is fact-checked against your notes before it's shown to you. This can take 1–3 minutes on CPU.`}
              </div>
            )}

            <div className="past-quizzes">
              <h4>Recent Quizzes</h4>
              {pastResults.length===0
                ? <div style={{color:"var(--text-muted)",fontSize:13}}>No quizzes taken yet.</div>
                : pastResults.slice(0,5).map((p,i) => {
                  const hasReview = (p.answers || []).length > 0;
                  return (
                    <div className={`past-row${hasReview?" clickable":""}`} key={p.id||i}
                      onClick={()=>{ if(hasReview) openReview(p); }}
                      title={hasReview ? "Click to review your answers" : "No review data saved for this quiz"}>
                      <div className="past-info">
                        <strong>{p.subject}</strong>
                        <span>{p.total_questions} Qs · <span className={`type-chip ${p.quiz_type==="mcq"?"mcq":"struct"}`}>{p.quiz_type.toUpperCase()}</span>{!hasReview && <span style={{color:"var(--text-muted)",marginLeft:6,fontSize:11}}>(no review)</span>}</span>
                      </div>
                      <div className="past-score">
                        {p.score}/{p.total_marks}
                        {p.quiz_type!=="mcq" && <span className="past-score-unit"> marks</span>}
                      </div>
                    </div>
                  );
                })
              }
            </div>
          </div>

          {/* Quiz area */}
          <div className="quiz-area">
            {stage==="setup" && (
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",minHeight:340,gap:14,textAlign:"center"}}>
                <div style={{fontSize:56}}>{qType==="mcq"?"🔘":"✏️"}</div>
                <h3 style={{fontSize:20,fontWeight:600,color:"var(--text-h)"}}>
                  {qType==="mcq"?"Ready for MCQ?":"Ready for Structured Questions?"}
                </h3>
                <p style={{fontSize:14,color:"var(--text-muted)",maxWidth:340}}>
                  Choose your subject, pick number of questions and click Generate Quiz.
                </p>
              </div>
            )}

            {stage==="quiz" && qType==="mcq" && (
              <>
                <div className="quiz-header-card">
                  <div className="quiz-meta">
                    <div className="quiz-meta-left"><h3>{subject}</h3><span>{actualQty} MCQ Questions</span></div>
                    <div className="timer"><span style={{fontSize:18}}>⏱️</span><div><div className="timer-val">{fmt(secs)}</div><div className="timer-lbl">elapsed</div></div></div>
                  </div>
                  <div className="quiz-progress-bar"><div className="quiz-progress-fill" style={{width:`${(current/actualQty)*100}%`}}/></div>
                  <div className="q-counter"><span>Question {current+1} of {actualQty}</span><span>{answers.filter((a,i)=>a===QUESTIONS[i]?.ans).length} correct so far</span></div>
                </div>
                <div className="question-card">
                  <div className="q-num">MCQ · Question {current+1}</div>
                  <div className="q-text">{q.q}</div>
                  <div className="options">
                    {q.opts.map((o,i)=>(
                      <div key={i} className={optClass(i)} onClick={()=>{if(!revealed)setSelected(i);}}>
                        <div className="opt-letter">{letters[i]}</div><div className="opt-text">{o}</div>
                      </div>
                    ))}
                  </div>
                  {revealed && (
                    <div className="explanation">
                      <div className="motivation-msg" style={{marginBottom: q.exp ? 8 : 0, fontWeight:600, fontSize:14,
                        color: selected===q.ans ? "var(--correct-text, #276749)" : "var(--wrong-text, #9b2c2c)"}}>
                        {selected===q.ans
                          ? ["Great job! 🎉", "Correct! Keep it up! ✅", "Nailed it! 🌟", "Excellent! You got it! 💪"][Math.floor(Math.random()*4)]
                          : ["Don't give up! Keep going! 💡", "Almost there, review and try again! 📖", "Keep pushing, you'll get it! 🔥", "Good effort! Learn from it! 💪"][Math.floor(Math.random()*4)]
                        }
                      </div>
                      {q.exp && <div>💡 {q.exp}</div>}
                    </div>
                  )}
                  <div className="q-actions">
                    <button className="q-btn" onClick={restart}>✕ Quit</button>
                    <div style={{display:"flex",gap:8}}>
                      {selected!==null && !revealed && <button className="q-btn" onClick={()=>setRevealed(true)}>Check Answer</button>}
                      {(revealed||selected!==null) && <button className="q-btn primary" onClick={mcqNext}>{current+1>=actualQty?"See Results":"Next →"}</button>}
                    </div>
                  </div>
                </div>
              </>
            )}

            {stage==="quiz" && qType==="structured" && (
              <>
                <div className="quiz-header-card">
                  <div className="quiz-meta">
                    <div className="quiz-meta-left"><h3>{subject}</h3><span>{actualQty} Structured Questions</span></div>
                    <div className="timer"><span style={{fontSize:18}}>⏱️</span><div><div className="timer-val">{fmt(secs)}</div><div className="timer-lbl">elapsed</div></div></div>
                  </div>
                  <div className="quiz-progress-bar"><div className="quiz-progress-fill" style={{width:`${(current/actualQty)*100}%`}}/></div>
                  <div className="q-counter"><span>Question {current+1} of {actualQty}</span><span>{selfScores.reduce((a,b)=>a+b,0)} marks so far</span></div>
                </div>
                <div className="question-card">
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
                    <div className="q-num">Structured · Q{current+1}</div>
                    <div className="marks-badge">{q.marks} marks</div>
                  </div>
                  <div className="q-text">{q.q}</div>
                  <textarea className="struct-answer" placeholder="Write your answer here…"
                    value={userAns} onChange={e=>setUserAns(e.target.value)} disabled={showModel} rows={5}/>
                  <div className="key-points-hint">
                    <span style={{fontSize:12,color:"var(--text-muted)"}}>📌 Key points to cover:</span>
                    <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:6}}>
                      {q.keyPoints.map(kp=><span className="kp-chip" key={kp}>{kp}</span>)}
                    </div>
                  </div>
                  {showModel && (
                    <div className="model-answer">
                      <div className="model-answer-hd">✅ Model Answer</div>
                      <div className="model-answer-body" style={{whiteSpace:"pre-line"}}>{q.modelAns}</div>
                      <div className="self-mark">
                        <span style={{fontSize:13,fontWeight:600,color:"var(--text-h)"}}>Self-mark (0–{q.marks}):</span>
                        <div className="mark-btns">
                          {Array.from({length:q.marks+1},(_,i)=>i).map(m=>(
                            <button key={m} className={`mark-btn${selfMark===m?" active":""}`} onClick={()=>setSelfMark(m)}>{m}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="q-actions">
                    <button className="q-btn" onClick={restart}>✕ Quit</button>
                    <div style={{display:"flex",gap:8}}>
                      {!showModel && userAns.trim().length>0 && <button className="q-btn" onClick={()=>setShowModel(true)}>Show Model Answer</button>}
                      {showModel && selfMark!==null && <button className="q-btn primary" onClick={structNext}>{current+1>=actualQty?"See Results":"Next →"}</button>}
                    </div>
                  </div>
                </div>
              </>
            )}

            {stage==="result" && (
              <div className="result-card">
                <div className="result-score">{qType==="mcq"?`${mcqScore}/${actualQty}`:`${structScore}/${structTotal}`}</div>
                <div className="result-score-unit">{qType==="mcq"?`${actualQty} question${actualQty===1?"":"s"}`:`marks (${actualQty} question${actualQty===1?"":"s"})`}</div>
                <div className="result-label">
                  {(qType==="mcq"?mcqScore/actualQty:structScore/structTotal)>=0.8?"Excellent! 🎉":(qType==="mcq"?mcqScore/actualQty:structScore/structTotal)>=0.6?"Good job! 👍":"Keep practising 💪"}
                </div>
                <div className="result-sub">Completed in {fmt(secs)}</div>
                <div className="result-actions">
                  <button className="r-btn primary" onClick={retrySameQuiz}>Try Again</button>
                  <button className="r-btn sec" onClick={()=>onNav("dashboard")}>Back to Dashboard</button>
                </div>
              </div>
            )}

            {stage==="review" && reviewingResult && (
              <div className="review-card">
                <div className="review-header">
                  <div>
                    <h3>{reviewingResult.subject}</h3>
                    <span className="review-meta">
                      {reviewingResult.score}/{reviewingResult.total_marks}
                      {reviewingResult.quiz_type!=="mcq" && " marks"} ·{" "}
                      {(reviewingResult.answers||[]).length} question{(reviewingResult.answers||[]).length===1?"":"s"} ·{" "}
                      <span className={`type-chip ${reviewingResult.quiz_type==="mcq"?"mcq":"struct"}`}>{reviewingResult.quiz_type.toUpperCase()}</span>
                    </span>
                  </div>
                  <button className="q-btn" onClick={()=>{setReviewingResult(null); setStage("setup");}}>✕ Close</button>
                </div>

                <div className="review-list">
                  {(reviewingResult.answers||[]).map((item, idx) => {
                    if (reviewingResult.quiz_type === "mcq") {
                      const isCorrect = item.selected === item.correctIndex;
                      return (
                        <div className="review-item" key={idx}>
                          <div className="review-q-num">Question {idx+1} {isCorrect ? "✅" : "❌"}</div>
                          <div className="review-q-text">{item.question}</div>
                          <div className="review-opts">
                            {(item.options||[]).map((opt,oi) => {
                              let cls = "review-opt";
                              if (oi===item.correctIndex) cls += " correct";
                              else if (oi===item.selected) cls += " wrong";
                              return (
                                <div className={cls} key={oi}>
                                  <span className="opt-letter">{letters[oi]}</span> {opt}
                                  {oi===item.selected && <span className="review-tag"> Your answer</span>}
                                  {oi===item.correctIndex && oi!==item.selected && <span className="review-tag"> Correct answer</span>}
                                </div>
                              );
                            })}
                          </div>
                          {item.explanation && <div className="explanation">💡 {item.explanation}</div>}
                        </div>
                      );
                    }
                    return (
                      <div className="review-item" key={idx}>
                        <div className="review-q-num">Question {idx+1} · {item.selfMark}/{item.marks} marks</div>
                        <div className="review-q-text">{item.question}</div>
                        <div className="review-your-answer">
                          <strong>Your answer:</strong>
                          <div className="review-answer-body">{item.userAnswer || <em>(left blank)</em>}</div>
                        </div>
                        <div className="model-answer">
                          <div className="model-answer-hd">✅ Model Answer</div>
                          <div className="model-answer-body" style={{whiteSpace:"pre-line"}}>{item.modelAnswer}</div>
                        </div>
                        {item.keyPoints?.length>0 && (
                          <div className="key-points-hint">
                            <span style={{fontSize:12,color:"var(--text-muted)"}}>📌 Key points:</span>
                            <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:6}}>
                              {item.keyPoints.map(kp=><span className="kp-chip" key={kp}>{kp}</span>)}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="result-actions" style={{marginTop:16}}>
                  <button className="r-btn primary" onClick={()=>retryFromHistory(reviewingResult)}>↻ Try Again</button>
                  <button className="r-btn sec" onClick={()=>{setReviewingResult(null); setStage("setup");}}>Back</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}