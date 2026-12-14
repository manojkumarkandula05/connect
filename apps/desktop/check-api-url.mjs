// The desktop app is served from tauri://, so it must be told where the CONNECT server is.
// Production builds need https. Plain http is accepted only for a server on this computer or the local network (test builds).
const url = process.env.VITE_API_URL ?? '';
const local = /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?\/?$/.test(url);
if (!/^https:\/\//.test(url) && !local) {
  console.error('Set VITE_API_URL=https://your-connect-server (or http://localhost:4000 for a local test build) before building.');
  process.exit(1);
}
if (local) console.warn(`Building a LOCAL TEST installer that talks to ${url}. Do not distribute it.`);
