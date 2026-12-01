import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    open: true,
    // Notes.jsx and Chatbot.jsx call the backend using relative "/api/..."
    // paths (instead of the absolute VITE_API_BASE_URL used elsewhere in
    // api.js). Without this proxy, those two pages 404 in `npm run dev`
    // because Vite has no idea the Flask backend exists on port 5000 —
    // it would otherwise only work by accident inside Docker, where Nginx
    // does this same proxying for the production build.
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: true,
      },
    },
  },
});
