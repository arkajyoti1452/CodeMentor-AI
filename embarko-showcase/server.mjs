import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = dirname(fileURLToPath(import.meta.url));
const page = join(root, 'index.html');
const port = Number(process.env.PORT || 3000);
createServer(async (req, res) => {
  if (req.url?.split('?')[0] !== '/' && req.url?.split('?')[0] !== '/index.html') {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  try {
    const html = await readFile(page);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(html);
  } catch {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('The CodeMentor AI page could not be loaded.');
  }
}).listen(port, '0.0.0.0', () => console.log(`CodeMentor showcase listening on ${port}`));
