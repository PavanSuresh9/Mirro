import axios from "axios";

// VITE_API_URL must include the /api suffix in production.
// The localhost default keeps the existing local development setup working.
export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5000/api"
).replace(/\/+$/, "");

// y-websocket adds /<roomName> and its query parameters to this base URL.
// Use secure WebSockets automatically when the API is served over HTTPS.
export const COLLABORATION_URL = (() => {
  const url = new URL(API_BASE_URL);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = url.pathname.replace(/\/api\/?$/, "") + "/collaboration";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
})();

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

export function setAuthToken(token: string) {
  api.defaults.headers.common.Authorization = `Bearer ${token}`;
}
