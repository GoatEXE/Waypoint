import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const home = 'waypoint://app/';
const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function externalLink(raw: string, portalPort: string) {
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return false;
  return url.protocol === 'https:' || url.origin === 'http://127.0.0.1:' + portalPort;
}

export async function control(socketPath: string, route: string, method: string, body?: Buffer) {
  return new Promise<Response>((resolve, reject) => {
    const request = http.request({ socketPath, path: route, method, headers: {
      'content-type': 'application/json', 'content-length': body?.length ?? 0
    } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        for (const key of ['content-type', 'content-disposition']) {
          const value = response.headers[key];
          if (value) headers.set(key, String(value));
        }
        const status = response.statusCode || 502;
        resolve(new Response(status === 204 ? null : Buffer.concat(chunks), { status, headers }));
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

export async function serve(request: Request, root: string, socket: string) {
  const { pathname, search } = new URL(request.url);
  if (!request.url.startsWith(home)) return new Response(null, { status: 403 });
  if (pathname.startsWith('/api/')) {
    if (pathname.startsWith('/api//') || pathname.startsWith('/api/dev')) return new Response(null, { status: 403 });
    if (request.method !== 'GET' && !request.headers.get('content-type')?.startsWith('application/json')) return new Response(null, { status: 415 });
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
    return control(socket, pathname.slice(4) + search, request.method, body);
  }
  const asset = /^\/assets\/[\w.-]+\.(js|css|woff2)$/.exec(pathname);
  const file = asset || pathname === '/favicon.svg' ? pathname.slice(1) : 'index.html';
  const types: Record<string, string> = { js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
  const mime = asset ? types[asset[1]] : file === 'index.html' ? 'text/html' : 'image/svg+xml';
  return new Response(await readFile(path.join(root, file)), { headers: {
    'content-type': mime + '; charset=utf-8', 'content-security-policy': policy, 'x-content-type-options': 'nosniff'
  } });
}
