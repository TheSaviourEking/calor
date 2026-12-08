import type { IncomingMessage, ServerResponse } from 'http'

// Request handler for the realtime services' HTTP server. Socket.IO keeps
// /socket.io/ for itself; everything else lands here.
export function healthHandler(req: IncomingMessage, res: ServerResponse): void {
  const path = (req.url ?? '').split('?')[0]
  if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : 'ok')
    return
  }
  res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' })
  res.end('not found')
}
