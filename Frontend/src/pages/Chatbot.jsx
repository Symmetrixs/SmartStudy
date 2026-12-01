import { useState, useEffect, useRef } from "react";
import NotificationBell from "../components/NotificationBell";
import StudyTimer from "../components/StudyTimer";
import "./styles/Chatbot.css";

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
  { icon: "📄", label: "Notes" },
  { icon: "💬", label: "AI Chatbot", active: true },
  { icon: "📝", label: "Quiz Generator" },
  { icon: "🗓️", label: "Study Scheduler" },
  { icon: "📊", label: "Progress" },
];

const SUGGESTIONS = [
  "Explain this week's key concepts",
  "What topics should I focus on for exams?",
  "Summarise my latest lecture notes",
  "Give me a quick quiz on what I uploaded",
];

const HISTORY_KEY = "smartstudy_chat_conversations";

function loadConversations() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveConversations(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    // localStorage full/unavailable — history just won't persist this session
  }
}

function convTitleFromMessages(messages, fallback) {
  const firstUser = messages.find(m => m.role === "user");
  if (!firstUser) return fallback;
  const t = firstUser.text.trim();
  return t.length > 42 ? t.slice(0, 42) + "…" : t;
}

function makeWelcome() {
  return {
    id: 1, role: "ai",
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    text: "Hi! 👋 I'm your SmartStudy AI Assistant, powered by Llama 3.\n\nAsk me anything — general questions, explanations, exam prep, or questions about your uploaded lecture notes. I'll use your notes when they're relevant, but I'm not limited to them.",
    sources: [],
  };
}

// Render markdown-ish text: **bold**, ## heading, bullet -/•
function RichText({ text }) {
  if (!text) return null;
  const lines = text.split("\n");
  return (
    <div>
      {lines.map((line, i) => {
        // Heading
        if (line.startsWith("## ")) {
          return (
            <div key={i} style={{ fontWeight: 600, fontSize: 14, marginTop: 10, marginBottom: 2, color: "var(--color-text-primary, #0d2a5a)" }}>
              {line.slice(3)}
            </div>
          );
        }
        if (line.startsWith("# ")) {
          return (
            <div key={i} style={{ fontWeight: 700, fontSize: 15, marginTop: 12, marginBottom: 4, color: "var(--color-text-primary, #0d2a5a)" }}>
              {line.slice(2)}
            </div>
          );
        }
        // Bullet
        if (line.match(/^[-•*]\s/)) {
          return (
            <div key={i} style={{ display: "flex", gap: 6, marginLeft: 4, marginBottom: 1 }}>
              <span style={{ color: "#378ADD", flexShrink: 0, marginTop: 1 }}>•</span>
              <span>{renderInline(line.slice(2))}</span>
            </div>
          );
        }
        // Numbered list
        if (line.match(/^\d+\.\s/)) {
          const dot = line.indexOf(". ");
          return (
            <div key={i} style={{ display: "flex", gap: 6, marginLeft: 4, marginBottom: 1 }}>
              <span style={{ color: "#378ADD", flexShrink: 0, minWidth: 18 }}>{line.slice(0, dot + 1)}</span>
              <span>{renderInline(line.slice(dot + 2))}</span>
            </div>
          );
        }
        // Empty line
        if (!line.trim()) return <div key={i} style={{ height: 6 }} />;
        // Normal paragraph
        return <div key={i} style={{ marginBottom: 2 }}>{renderInline(line)}</div>;
      })}
    </div>
  );
}

function renderInline(text) {
  // Handle **bold**
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

export default function Chatbot({ dark, setDark, onNav, user, elapsedSeconds, running, paused, onTimerStart, onTimerPause, onTimerResume, onTimerStop, activePage }) {
  const [messages, setMessages] = useState([makeWelcome()]);
  const [input, setInput]       = useState("");
  const [typing, setTyping]     = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [status, setStatus]     = useState({ ollama: "checking", docs_loaded: 0 });
  const [conversations, setConversations] = useState([]); // [{id, title, messages, updatedAt}]
  const [activeConvId, setActiveConvId] = useState(null);
  const [showHistory, setShowHistory] = useState(true);
  const bottomRef = useRef();
  const textareaRef = useRef();
  const waitTimerRef = useRef(null);

  const firstName = user?.full_name?.split(" ")[0] || user?.student_id || "Student";

  // Load past conversations from localStorage on mount, or start a fresh one.
  useEffect(() => {
    const stored = loadConversations();
    if (stored.length > 0) {
      const mostRecent = [...stored].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      setConversations(stored);
      setActiveConvId(mostRecent.id);
      setMessages(mostRecent.messages?.length ? mostRecent.messages : [makeWelcome()]);
    } else {
      const first = { id: Date.now(), title: "New Chat", messages: [makeWelcome()], updatedAt: Date.now() };
      setConversations([first]);
      setActiveConvId(first.id);
    }
  }, []);

  // Keep the active conversation's saved messages/title in sync as the chat grows.
  useEffect(() => {
    if (!activeConvId) return;
    setConversations(prev => {
      const next = prev.map(c =>
        c.id === activeConvId
          ? { ...c, messages, title: convTitleFromMessages(messages, c.title || "New Chat"), updatedAt: Date.now() }
          : c
      );
      saveConversations(next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  function newChat() {
    const conv = { id: Date.now(), title: "New Chat", messages: [makeWelcome()], updatedAt: Date.now() };
    setConversations(prev => {
      const next = [conv, ...prev];
      saveConversations(next);
      return next;
    });
    setActiveConvId(conv.id);
    setMessages([makeWelcome()]);
  }

  function switchConv(id) {
    if (id === activeConvId) return;
    const conv = conversations.find(c => c.id === id);
    if (!conv) return;
    setActiveConvId(id);
    setMessages(conv.messages?.length ? conv.messages : [makeWelcome()]);
  }

  function deleteConv(id, e) {
    e.stopPropagation();
    setConversations(prev => {
      const filtered = prev.filter(c => c.id !== id);
      if (id === activeConvId) {
        if (filtered.length > 0) {
          const next = [...filtered].sort((a, b) => b.updatedAt - a.updatedAt)[0];
          setActiveConvId(next.id);
          setMessages(next.messages?.length ? next.messages : [makeWelcome()]);
          saveConversations(filtered);
          return filtered;
        }
        const fresh = { id: Date.now(), title: "New Chat", messages: [makeWelcome()], updatedAt: Date.now() };
        setActiveConvId(fresh.id);
        setMessages([makeWelcome()]);
        saveConversations([fresh]);
        return [fresh];
      }
      saveConversations(filtered);
      return filtered;
    });
  }

  // Load Ollama status on mount
  useEffect(() => {
    apiFetch("/chatbot/status")
      .then(s => setStatus(s))
      .catch(() => setStatus({ ollama: "offline", docs_loaded: 0 }));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, typing]);

  // Build history array from messages (last 10, for context)
  function buildHistory() {
    return messages
      .filter(m => m.id !== 1) // exclude welcome
      .slice(-10)
      .map(m => ({ role: m.role, text: m.text }));
  }

  const send = async (text) => {
    const q = (text || input).trim();
    if (!q || typing) return;
    setInput("");

    const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    const userMsg = { id: Date.now(), role: "user", time: now(), text: q, sources: [] };
    setMessages(prev => [...prev, userMsg]);
    setTyping(true);

    // Tick a "waiting" counter so the student sees progress instead of a
    // frozen spinner during long CPU-bound Ollama generations (can be
    // 1-5+ minutes for a tutor-style answer with note context).
    setWaitSeconds(0);
    waitTimerRef.current = setInterval(() => {
      setWaitSeconds(s => s + 1);
    }, 1000);

    try {
      const result = await apiFetch("/chatbot/chat", {
        method: "POST",
        body: JSON.stringify({ message: q, history: buildHistory() }),
      });

      setMessages(prev => [...prev, {
        id: Date.now() + 1,
        role: "ai",
        time: now(),
        text: result.answer || "*(no response)*",
        sources: result.sources || [],
      }]);
    } catch (e) {
      const isOffline = e.message.includes("503") || e.message.toLowerCase().includes("ollama");
      const isTimeout = e.message.includes("504") || e.message.toLowerCase().includes("timed out");
      setMessages(prev => [...prev, {
        id: Date.now() + 1,
        role: "ai",
        time: now(),
        text: isOffline
          ? "⚠️ Ollama isn't running.\n\nTo fix this:\n1. Open a new terminal / command prompt\n2. Run: **ollama serve**\n3. Refresh this page"
          : isTimeout
            ? "⚠️ The server took too long to respond. This can happen on a busy CPU-only setup. Try a shorter question, or try again — Ollama may still be loading the model into memory."
            : `⚠️ Error: ${e.message}`,
        sources: [],
        isError: true,
      }]);
    } finally {
      clearInterval(waitTimerRef.current);
      setTyping(false);
    }
  };

  const handleKey = (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const navigate = (label) => {
    const map = {
      Dashboard: "dashboard", Notes: "notes", "AI Chatbot": "chatbot",
      "Quiz Generator": "quiz", "Study Scheduler": "scheduler", Progress: "progress",
    };
    if (map[label]) onNav(map[label]);
  };

  const isOffline = status.ollama === "offline";
  const isChecking = status.ollama === "checking";

  const ragLabel = isChecking
    ? "Checking Ollama…"
    : isOffline
      ? "⚠ Ollama offline — run: ollama serve"
      : `● RAG Active · ${status.docs_loaded} note${status.docs_loaded !== 1 ? "s" : ""} loaded`;

  const ragStyle = isOffline
    ? { background: "#fef2f2", color: "#c0392b", border: "1px solid #fecaca", borderRadius: 8, padding: "4px 12px", fontSize: 12 }
    : { background: "#e1f5ee", color: "#0f6e56", border: "1px solid #9fe1cb", borderRadius: 8, padding: "4px 12px", fontSize: 12 };

  return (
    <div className="chat-shell">
      {/* Sidebar */}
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
          <div className="user-avatar">{(firstName[0] || "?").toUpperCase()}</div>
          <div className="user-info">
            <strong>{firstName}</strong>
            <small>{user?.student_id || ""}</small>
          </div>
        </div>
      </aside>

      {/* Chat history panel */}
      {showHistory && (
        <aside className="chat-history-panel">
          <div className="chat-history-header">
            <span>Chats</span>
            <button className="chat-history-new" onClick={newChat} title="New chat">＋</button>
          </div>
          <div className="chat-history-list">
            {[...conversations].sort((a, b) => b.updatedAt - a.updatedAt).map(c => (
              <div
                key={c.id}
                className={`chat-history-item${c.id === activeConvId ? " active" : ""}`}
                onClick={() => switchConv(c.id)}
              >
                <span className="chat-history-item-title">{c.title || "New Chat"}</span>
                <button className="chat-history-item-del" onClick={e => deleteConv(c.id, e)} title="Delete chat">✕</button>
              </div>
            ))}
          </div>
        </aside>
      )}

      {/* Main chat area */}
      <div className="chat-main">
        {/* Topbar */}
        <div className="topbar">
          <div className="topbar-left">
            <h2>💬 AI Study Chatbot</h2>
            <p>Your AI assistant — answers anything, and uses your lecture notes when relevant</p>
          </div>
          <div className="topbar-right">
            <span style={ragStyle}>{ragLabel}</span>
            <button className="topbar-btn" onClick={() => setShowHistory(s => !s)} title="Toggle chat history">🕘</button>
            <button className="topbar-btn" onClick={() => setDark(!dark)}>{dark ? "☀️" : "🌙"}</button>
            <StudyTimer elapsedSeconds={elapsedSeconds} running={running} paused={paused}
              onStart={onTimerStart} onPause={onTimerPause} onResume={onTimerResume} onStop={onTimerStop} />
            <NotificationBell onNav={onNav} isActive={activePage === "chatbot"} />
            <button className="topbar-btn" onClick={newChat} title="New chat">＋</button>
          </div>
        </div>

        {/* Banners */}
        {isOffline && (
          <div style={{ background: "#fef2f2", borderBottom: "1px solid #fecaca", padding: "10px 24px", fontSize: 13, color: "#c0392b" }}>
            <strong>Ollama is not running.</strong> Open a terminal and run{" "}
            <code style={{ background: "#fee2e2", padding: "1px 6px", borderRadius: 4 }}>ollama serve</code>{" "}
            — then refresh. If you haven't pulled the model yet:{" "}
            <code style={{ background: "#fee2e2", padding: "1px 6px", borderRadius: 4 }}>ollama pull llama3</code>
          </div>
        )}
        {!isOffline && !isChecking && status.docs_loaded === 0 && (
          <div style={{ background: "#fffbeb", borderBottom: "1px solid #fde68a", padding: "10px 24px", fontSize: 13, color: "#92400e" }}>
            <strong>No notes uploaded yet.</strong>{" "}
            <button onClick={() => onNav("notes")} style={{ background: "none", border: "none", color: "#1a5fb4", cursor: "pointer", fontSize: 13, textDecoration: "underline", padding: 0 }}>
              Go to Notes
            </button>{" "}
            and import or upload your lecture files so the tutor can teach from them.
          </div>
        )}

        {/* Messages */}
        <div className="chat-body">
          {messages.map(m => (
            <div key={m.id} className={`msg ${m.role}`}>
              <div className="msg-avatar">{m.role === "ai" ? "🤖" : (firstName[0] || "?").toUpperCase()}</div>
              <div style={{ maxWidth: "75%", minWidth: 0 }}>
                <div className={`msg-bubble${m.isError ? " msg-error" : ""}`}>
                  {m.role === "ai" ? <RichText text={m.text} /> : m.text}
                </div>
                {m.sources && m.sources.length > 0 && (
                  <div className="sources" style={{ marginTop: 6 }}>
                    <span style={{ fontSize: 11, color: "var(--text-muted, #7a9ab8)", marginRight: 6 }}>From your notes:</span>
                    {m.sources.map(s => (
                      <span key={s} className="source-chip">{s}</span>
                    ))}
                  </div>
                )}
                <div className="msg-time">{m.time}</div>
              </div>
            </div>
          ))}

          {typing && (
            <div className="msg ai">
              <div className="msg-avatar">🤖</div>
              <div>
                <div className="typing-indicator">
                  <div className="typing-dot" />
                  <div className="typing-dot" />
                  <div className="typing-dot" />
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted, #7a9ab8)", marginTop: 4, paddingLeft: 2 }}>
                  {waitSeconds < 10
                    ? "Thinking…"
                    : waitSeconds < 30
                      ? `Reading your notes… (${waitSeconds}s)`
                      : waitSeconds < 90
                        ? `Still working — CPU inference takes a bit (${waitSeconds}s)`
                        : `Still generating… this can take a few minutes on CPU (${waitSeconds}s)`}
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="chat-input-area">
          <div className="suggestions">
            {SUGGESTIONS.map(s => (
              <button key={s} className="suggest-chip" onClick={() => send(s)} disabled={typing || isOffline}>
                {s}
              </button>
            ))}
          </div>
          <div className="input-row">
            <textarea
              ref={textareaRef}
              className="chat-input"
              placeholder={isOffline ? "Start Ollama first (ollama serve)…" : "Ask me anything…"}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKey}
              rows={1}
              disabled={isOffline}
            />
            <button className="send-btn" onClick={() => send()} disabled={typing || isOffline || !input.trim()}>
              ➤
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}