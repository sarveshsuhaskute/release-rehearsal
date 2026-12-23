// Serves the built page. Any unknown path gets index.html, as is usual for a single-page app.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

const root = path.join(import.meta.dirname, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

createServer((req, res) => {
  const wanted = path.join(root, path.normalize(new URL(req.url, 'http://x').pathname));
  const found = wanted.startsWith(root) && existsSync(wanted) && statSync(wanted).isFile();
  const file = found ? wanted : path.join(root, 'index.html');
  res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT), '127.0.0.1');
