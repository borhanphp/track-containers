// Runs the dashboard on your own computer: npm start. Vercel doesn't use this file.

import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const fromHere = (path) => fileURLToPath(new URL(path, import.meta.url));
if (existsSync(fromHere('.env'))) process.loadEnvFile(fromHere('.env'));
const { default: handler } = await import('./handler.js'); // after .env, which it reads as it loads

const PORT = Number(process.env.PORT) || 3049;
const PAGES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/globe.js': ['globe.js', 'text/javascript; charset=utf-8'],
  '/earth.jpg': ['earth.jpg', 'image/jpeg'],
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!Object.hasOwn(PAGES, pathname)) return handler(req, res);
  const [name, type] = PAGES[pathname];
  try {
    const content = await readFile(fromHere(`public/${name}`));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Could not read the page. See the server log.');
  }
});

// Only this computer can open it, because the page has no login.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Container dashboard: http://localhost:${PORT}`);
  if (!process.env.TERMINAL49_API_KEY?.trim()) console.log('No TERMINAL49_API_KEY set, so it is showing sample data.');
});
