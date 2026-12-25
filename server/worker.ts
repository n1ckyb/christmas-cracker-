import { handleApi } from './api';
import { assets } from 'virtual:assets';

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'accelerometer=(self), gyroscope=(self), camera=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};

export default {
  async fetch(request: Request, env: { DB: D1Database }): Promise<Response> {
    const url = new URL(request.url);
    let response: Response;
    if (url.pathname.startsWith('/api/')) {
      response = await handleApi(request, env);
    } else if (request.method !== 'GET' && request.method !== 'HEAD') {
      response = new Response('Method not allowed', { status: 405 });
    } else {
      const asset = assets[url.pathname === '/' ? '/index.html' : url.pathname];
      response = asset
        ? new Response(request.method === 'HEAD' ? null : asset.content, {
            headers: { 'Content-Type': asset.type, 'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' },
          })
        : new Response('Not found', { status: 404 });
    }
    for (const [key, value] of Object.entries(securityHeaders)) response.headers.set(key, value);
    return response;
  },
};
