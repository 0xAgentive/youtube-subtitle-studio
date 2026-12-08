import { protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';

// Register standard schemes before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

let isProtocolRegistered = false;

export function registerCustomProtocol(rendererDistDir: string): void {
  if (isProtocolRegistered) return;
  isProtocolRegistered = true;
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    let relativePath = url.pathname.replace(/^\/+/u, '');
    if (url.host && url.host !== 'studio') {
      if (url.host === 'index.html') {
        relativePath = 'index.html';
      } else {
        relativePath = relativePath ? `${url.host}/${relativePath}` : url.host;
      }
    }
    relativePath = relativePath.replace(/\/+$/u, '');
    if (!relativePath || relativePath === 'index.html') {
      relativePath = 'index.html';
    }
    const filePath = join(rendererDistDir, relativePath);
    try {
      const data = await readFile(filePath);
      const ext = extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      return new Response(data, {
        headers: {
          'Content-Type': mime,
        },
      });
    } catch (err) {
      console.error(`Failed to load app file: ${filePath}`, err);
      return new Response('File not found', { status: 404 });
    }
  });
}
