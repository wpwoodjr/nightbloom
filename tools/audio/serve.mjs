// Serves cap.html (this folder) and the audio file given, with HTTP Range support (so media can seek)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const [audio, port] = [process.argv[2], Number(process.argv[3])], here = path.dirname(new URL(import.meta.url).pathname);
http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname, f = p === '/a.webm' ? audio : p === '/cap.html' ? path.join(here, 'cap.html') : null;
  if (!f) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(f).size, type = f.endsWith('.html') ? 'text/html' : f.endsWith('.m4a') ? 'audio/mp4' : 'audio/webm', m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) { const s = m[1] ? Number(m[1]) : size - Number(m[2]), e = m[1] && m[2] ? Number(m[2]) : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1 }); fs.createReadStream(f, { start: s, end: e }).pipe(res); }
  else { res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': size }); fs.createReadStream(f).pipe(res); }
}).listen(port);
