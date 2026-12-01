// ─────────────────────────────────────────────────────────────
//  api.js  —  central fetch wrapper for all Flask API calls
//  Base URL comes from Vite .env → VITE_API_BASE_URL
// ─────────────────────────────────────────────────────────────

const BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

async function request(method, path, body = null) {
  const opts = {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  };
  if (body) opts.body = JSON.stringify(body);

  const res  = await fetch(`${BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

export const api = {
  get:    (path)        => request("GET",    path),
  post:   (path, body)  => request("POST",   path, body),
  put:    (path, body)  => request("PUT",    path, body),
  patch:  (path, body)  => request("PATCH",  path, body),
  delete: (path)        => request("DELETE", path),
};

export const authApi = {
  login:          (data) => api.post("/api/auth/login",           data),
  register:       (data) => api.post("/api/auth/register",        data),
  logout:         ()     => api.post("/api/auth/logout"),
  me:             ()     => api.get ("/api/auth/me"),
  updateProfile:  (data) => api.put ("/api/auth/update",          data),
  changePassword: (data) => api.put ("/api/auth/change-password", data),
  resetPassword:  (data) => api.post("/api/auth/reset-password",  data),
};

export const notesApi = {
  list:     ()         => api.get   ("/api/notes/"),
  create:   (data)     => api.post  ("/api/notes/",          data),
  get:      (id)       => api.get   (`/api/notes/${id}`),
  update:   (id, data) => api.put   (`/api/notes/${id}`,     data),
  delete:   (id)       => api.delete(`/api/notes/${id}`),
  simplify: (id)       => api.post  (`/api/notes/${id}/simplify`),
};

export const quizApi = {
  generate:     (data) => api.post  ("/api/quiz/generate",      data),
  listResults:  ()     => api.get   ("/api/quiz/results"),
  saveResult:   (data) => api.post  ("/api/quiz/results",     data),
  deleteResult: (id)   => api.delete(`/api/quiz/results/${id}`),
};

export const schedulerApi = {
  list:   ()           => api.get   ("/api/scheduler/sessions"),
  add:    (data)       => api.post  ("/api/scheduler/sessions",       data),
  update: (id, data)   => api.put   (`/api/scheduler/sessions/${id}`, data),
  delete: (id)         => api.delete(`/api/scheduler/sessions/${id}`),
};

export const notificationsApi = {
  list:         (limit=20, offset=0) => api.get   (`/api/notifications?limit=${limit}&offset=${offset}`),
  unreadCount:  ()                   => api.get   ("/api/notifications/unread-count"),
  markRead:     (id)                 => api.patch (`/api/notifications/${id}/read`, {}),
  markAllRead:  ()                   => api.patch ("/api/notifications/read-all", {}),
  delete:       (id)                 => api.delete(`/api/notifications/${id}`),
};

export const progressApi = {
  get: () => api.get("/api/progress/"),
};

export const timerApi = {
  log: (payload) => api.post("/api/timer/log", payload),
};

export const scraperApi = {
  start:  (ulearn_email, ulearn_password) => api.post("/api/scraper/ulearn", { ulearn_email, ulearn_password }),
  status: ()                              => api.get ("/api/scraper/status"),
};