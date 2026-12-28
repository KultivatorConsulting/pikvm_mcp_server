import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, IncomingHttpHeaders, Server } from 'node:http';
import { createHash } from 'node:crypto';
import { AddressInfo, Socket } from 'node:net';
import sharp from 'sharp';
import { PiKVMClient } from '../src/pikvm/client.js';

const PASSWORD = 'pw';
const CODE = '123456';

/** Fake kvmd: streamer runs only while a /api/ws?stream=1 socket is open. Optional 2FA. */
async function fakeKvmd(twoFactor: boolean, signal = true) {
  const jpeg = await sharp({ create: { width: 64, height: 36, channels: 3, background: '#000' } }).jpeg().toBuffer();
  const sockets = new Set<Socket>();
  const tokens = new Set<string>();
  const stats = { wsOpened: 0, wsRejected: 0 };
  const authed = (h: IncomingHttpHeaders) => {
    const tok = /auth_token=([^;]+)/.exec(h.cookie ?? '')?.[1];
    if (tok && tokens.has(tok)) return true;
    // With 2FA on, the bare password in the headers is never enough.
    return !twoFactor && h['x-kvmd-user'] === 'admin' && h['x-kvmd-passwd'] === PASSWORD;
  };
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/api/auth/login') {
        const f = new URLSearchParams(body);
        if (f.get('passwd') === PASSWORD + CODE) {
          tokens.add('t1');
          res.writeHead(200, { 'Set-Cookie': 'auth_token=t1; HttpOnly' }).end('{"ok":true,"result":{}}');
        } else res.writeHead(403).end('{"ok":false}');
        return;
      }
      if (!authed(req.headers)) return void res.writeHead(403).end('{"ok":false}');
      const live = [...sockets].some((s) => !s.destroyed);
      if (req.url === '/api/streamer') {
        const streamer = live ? { source: { online: signal, resolution: { width: 1920, height: 1080 } } } : null;
        return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, result: { streamer } }));
      }
      if (req.url?.startsWith('/api/streamer/snapshot')) {
        if (!live) return void res.writeHead(503).end('{"ok":false,"result":{"error":"UnavailableError"}}');
        return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(jpeg);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true,"result":{}}');
    });
  });
  server.on('upgrade', (req, socket: Socket) => {
    if (!authed(req.headers)) {
      stats.wsRejected++;
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    stats.wsOpened++;
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const stop = () => { for (const s of sockets) s.destroy(); server.close(); };
  return { host, stats, stop };
}

test('no 2FA: screenshot works with no browser open', async () => {
  const k = await fakeKvmd(false);
  const c = new PiKVMClient({ host: k.host, username: 'admin', password: PASSWORD });
  try {
    const shot = await c.screenshot();
    assert.equal(shot.actualWidth, 1920);
    await c.screenshot();
    assert.equal(k.stats.wsOpened, 1, 'socket reused');
  } finally { c.close(); k.stop(); }
});

test('2FA: screenshot works after pikvm_login', async () => {
  const k = await fakeKvmd(true);
  const c = new PiKVMClient({ host: k.host, username: 'admin', password: PASSWORD });
  try {
    await c.login(CODE);
    const shot = await c.screenshot();
    assert.equal(shot.actualWidth, 1920);
  } finally { c.close(); k.stop(); }
});

test('mouse move before any screenshot opens the stream', async () => {
  const k = await fakeKvmd(false);
  const c = new PiKVMClient({ host: k.host, username: 'admin', password: PASSWORD });
  try {
    await c.mouseMove(100, 100);
    assert.equal(k.stats.wsOpened, 1);
  } finally { c.close(); k.stop(); }
});

test('2FA before login: clear error', async () => {
  const k = await fakeKvmd(true);
  const c = new PiKVMClient({ host: k.host, username: 'admin', password: PASSWORD });
  try {
    await assert.rejects(c.screenshot(), /pikvm_login/);
  } finally { c.close(); k.stop(); }
});

// Takes about 10 s: it waits for the client's real timeout.
test('no signal: clear error after timeout', async () => {
  const k = await fakeKvmd(false, false);
  const c = new PiKVMClient({ host: k.host, username: 'admin', password: PASSWORD });
  try {
    await assert.rejects(c.screenshot(), /no video signal/);
  } finally { c.close(); k.stop(); }
});
