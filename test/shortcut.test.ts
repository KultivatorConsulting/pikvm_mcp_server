import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { PiKVMClient } from '../src/pikvm/client.js';

test('shortcut keys go in the query string, where kvmd reads them', async () => {
  let seen: URL | undefined;
  const server = createServer((req, res) => {
    seen = new URL(req.url!, 'http://x');
    // Like kvmd: a missing "keys" parameter is a 400, whatever the body holds
    res.writeHead(seen.searchParams.has('keys') ? 200 : 400, { 'Content-Type': 'application/json' }).end('{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const client = new PiKVMClient({
    host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, username: 'admin', password: 'pw',
  });
  try {
    await client.sendShortcut(['ControlLeft', 'AltLeft', 'Delete']);
    assert.equal(seen?.pathname, '/api/hid/events/send_shortcut');
    assert.equal(seen?.searchParams.get('keys'), 'ControlLeft,AltLeft,Delete');
  } finally { client.close(); server.closeAllConnections(); server.close(); }
});
