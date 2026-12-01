import { useState, useEffect, useRef, useCallback } from "react";
import { notificationsApi } from "../api";
import "./NotificationBell.css";

const POLL_INTERVAL_MS = 30000; // check for new notifications every 30s

function timeAgo(isoString) {
  const diffMs = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const TYPE_ICON = {
  reminder: "⏰",
  system:   "ℹ️",
  quiz:     "📝",
  note:     "📄",
};

/**
 * NotificationBell — drop this into any page's topbar-actions row,
 * right next to the dark mode toggle. Self-contained: manages its own
 * open/closed state, polls for unread count, and lets the user mark
 * notifications as read or open the linked page.
 *
 * Props:
 *   onNav(routeKey) — same navigation callback every page already has
 *   isActive        — true when this page is the currently visible one;
 *                     polling is suspended when false so the 7 always-
 *                     mounted pages don't all fire simultaneously.
 */
export default function NotificationBell({ onNav, isActive = true }) {
  const [open, setOpen]               = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading]         = useState(false);
  const panelRef = useRef(null);
  const bellRef  = useRef(null);

  const fetchUnreadCount = useCallback(() => {
    notificationsApi.unreadCount()
      .then(d => setUnreadCount(d.unread_count || 0))
      .catch(() => {});
  }, []);

  const fetchNotifications = useCallback(() => {
    setLoading(true);
    notificationsApi.list(20, 0)
      .then(d => setNotifications(d.notifications || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  // Poll unread count only when this page is the currently visible one.
  // With 7 pages permanently mounted, running all 7 intervals in the
  // background causes a flood of unread-count requests — gating on
  // isActive means only one bell polls at a time.
  useEffect(() => {
    if (!isActive) return;
    fetchUnreadCount(); // immediate fetch when page becomes visible
    const interval = setInterval(fetchUnreadCount, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [fetchUnreadCount, isActive]);

  // Load the actual list only when the panel opens
  useEffect(() => {
    if (open) fetchNotifications();
  }, [open, fetchNotifications]);

  // Close on outside click
  useEffect(() => {
    function handleClick(e) {
      if (
        panelRef.current && !panelRef.current.contains(e.target) &&
        bellRef.current && !bellRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    }
    if (open) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open]);

  const handleMarkRead = async (id, e) => {
    e.stopPropagation();
    try {
      await notificationsApi.markRead(id);
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
      setUnreadCount(c => Math.max(0, c - 1));
    } catch (_) {}
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch (_) {}
  };

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    try {
      await notificationsApi.delete(id);
      setNotifications(prev => prev.filter(n => n.id !== id));
    } catch (_) {}
  };

  const handleClickNotification = (n) => {
    if (!n.is_read) {
      notificationsApi.markRead(n.id).catch(() => {});
      setNotifications(prev => prev.map(x => x.id === n.id ? { ...x, is_read: true } : x));
      setUnreadCount(c => Math.max(0, c - 1));
    }
    if (n.link && onNav) {
      onNav(n.link);
      setOpen(false);
    }
  };

  return (
    <div className="notif-wrap">
      <button
        ref={bellRef}
        className="topbar-btn notif-bell-btn"
        onClick={() => setOpen(o => !o)}
        title="Notifications"
      >
        🔔
        {unreadCount > 0 && (
          <span className="notif-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>
        )}
      </button>

      {open && (
        <div className="notif-panel" ref={panelRef}>
          <div className="notif-panel-hd">
            <strong>Notifications</strong>
            {unreadCount > 0 && (
              <button className="notif-mark-all" onClick={handleMarkAllRead}>Mark all read</button>
            )}
          </div>

          <div className="notif-list">
            {loading ? (
              <div className="notif-empty">Loading…</div>
            ) : notifications.length === 0 ? (
              <div className="notif-empty">
                <div style={{ fontSize: 28, marginBottom: 6 }}>🔔</div>
                No notifications yet.
              </div>
            ) : (
              notifications.map(n => (
                <div
                  key={n.id}
                  className={`notif-item${n.is_read ? "" : " unread"}`}
                  onClick={() => handleClickNotification(n)}
                >
                  <div className="notif-icon">{TYPE_ICON[n.type] || "🔔"}</div>
                  <div className="notif-body">
                    <div className="notif-title">{n.title}</div>
                    <div className="notif-message">{n.message}</div>
                    <div className="notif-time">{timeAgo(n.created_at)}</div>
                  </div>
                  <div className="notif-actions">
                    {!n.is_read && (
                      <button className="notif-action-btn" onClick={(e) => handleMarkRead(n.id, e)} title="Mark as read">✓</button>
                    )}
                    <button className="notif-action-btn" onClick={(e) => handleDelete(n.id, e)} title="Delete">🗑️</button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}