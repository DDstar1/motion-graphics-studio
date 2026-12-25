import 'server-only';
import { request } from 'node:http';

/** A fixed Unix socket; no user-provided host, path, shell command or filename. */
export function environmentControl(method: 'GET' | 'POST', body?: unknown): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ socketPath: '/app/environment-control/control.sock', path: '/environment', method,
      headers: raw ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw) } : {} }, res => {
      res.on('error', () => reject(new Error('Environment controller unavailable.')));
      res.on('aborted', () => reject(new Error('Environment controller unavailable.')));
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 256000) req.destroy(new Error('Response too large')); else chunks.push(chunk); });
      res.on('end', () => { try { resolve({ status: res.statusCode ?? 503, data: JSON.parse(Buffer.concat(chunks).toString()) }); } catch { reject(new Error('Environment controller unavailable.')); } });
    });
    req.setTimeout(5000, () => req.destroy(new Error('Environment controller unavailable.')));
    req.on('error', () => reject(new Error('Environment controller unavailable.')));
    req.end(raw);
  });
}
