import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { PiKVMClient } from '../src/pikvm/client.js';
import { findPort, parseSwitchState, SwitchState, switchTiming } from '../src/pikvm/ports.js';

switchTiming.settleMs = 300;

const NAMES = ['web', 'Database', '', 'web'];

function switchState(units = 1, active = 1): SwitchState {
  const ports = Array.from({ length: units * 4 }, (_, i) => {
    const unit = Math.floor(i / 4);
    const channel = i % 4;
    return { id: units > 1 ? `${unit + 1}.${channel + 1}` : `${channel + 1}`, name: NAMES[i] ?? '', unit, channel };
  });
  return {
    model: { ports },
    summary: { active_port: active, synced: true },
    video: { links: ports.map((_, i) => i !== 3) },
    usb: { links: ports.map((_, i) => i !== 3) },
  };
}

test('parses ports, names, connections and the active port', () => {
  const ports = parseSwitchState(switchState());
  assert.deepEqual(ports.map((p) => p.id), ['1', '2', '3', '4']);
  assert.deepEqual(ports[1], { id: '2', name: 'Database', active: true, video: true, usb: true });
  assert.deepEqual(ports.map((p) => p.active), [false, true, false, false]);
  assert.equal(ports[3].video, false);
});

test('builds ids when kvmd sends none, and handles no switch at all', () => {
  const strip = (s: SwitchState) => { for (const p of s.model!.ports!) delete p.id; return s; };
  assert.deepEqual(parseSwitchState(strip(switchState(1))).map((p) => p.id), ['1', '2', '3', '4']);
  assert.equal(parseSwitchState(strip(switchState(2)))[5].id, '2.2');
  assert.deepEqual(parseSwitchState({ model: { ports: [] }, summary: { active_port: -1, synced: true } }), []);
  assert.deepEqual(parseSwitchState(undefined), []);
});

test('finds a port by id or exact name, and never guesses', () => {
  const ports = parseSwitchState(switchState());
  assert.equal(findPort(ports, ' 2 ').id, '2');
  assert.equal(findPort(ports, 'database').id, '2');
  assert.throws(() => findPort(ports, 'data'), /No port "data"/);
  assert.throws(() => findPort(ports, 'web'), /More than one port.*1, 4/);
  assert.throws(() => findPort(ports, '0'), /No port/);
  assert.throws(() => findPort(ports, ''), /No port/);
  // On chained units a bare number is ambiguous
  assert.throws(() => findPort(parseSwitchState(switchState(2)), '2'), /No port "2"/);
});

/** Fake kvmd that, like the real one, answers ok first and switches a moment later. */
async function fakeKvmd(opts: { units?: number; stuck?: boolean; synced?: boolean; status?: number } = {}) {
  const state = switchState(opts.units);
  state.summary!.synced = opts.synced ?? true;
  const posts: string[] = [];
  const server = createServer((req, res) => {
    if (opts.status) return void res.writeHead(opts.status).end('{"ok":false}');
    const url = new URL(req.url!, 'http://x');
    if (req.method === 'POST' && url.pathname === '/api/switch/set_active') {
      posts.push(url.search);
      const port = Number(url.searchParams.get('port'));
      if (!opts.stuck) setTimeout(() => { state.summary!.active_port = port; }, 50);
      return void res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true,"result":{}}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, result: state }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const client = new PiKVMClient({
    host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, username: 'admin', password: 'pw',
  });
  client.setCalibrationFactors(1.2, 1.2);
  return { client, posts, stop: () => { client.close(); server.closeAllConnections(); server.close(); } };
}

test('switching sends the 0-based index and clears calibration', async () => {
  const k = await fakeKvmd();
  try {
    const r = await k.client.switchPort('3');
    assert.deepEqual(k.posts, ['?port=2']);
    assert.equal(r.changed, true);
    assert.equal(r.from?.id, '2');
    assert.equal(r.to.id, '3');
    assert.equal(r.warning, undefined);
    assert.equal(k.client.getCalibration(), null);
    assert.equal((await k.client.listPorts()).ports.find((p) => p.active)?.id, '3');
  } finally { k.stop(); }
});

test('chained units: port 2.3 is index 6', async () => {
  const k = await fakeKvmd({ units: 2 });
  try {
    await k.client.switchPort('2.3');
    assert.deepEqual(k.posts, ['?port=6']);
  } finally { k.stop(); }
});

test('the active port, or an unknown one, sends nothing and keeps calibration', async () => {
  const k = await fakeKvmd();
  try {
    assert.equal((await k.client.switchPort('2')).changed, false);
    await assert.rejects(k.client.switchPort('9'), /No port "9"/);
    assert.deepEqual(k.posts, []);
    assert.notEqual(k.client.getCalibration(), null);
  } finally { k.stop(); }
});

test('warns when the switch is not synced', async () => {
  const k = await fakeKvmd({ synced: false });
  try {
    assert.match((await k.client.switchPort('1')).warning ?? '', /not synced/);
  } finally { k.stop(); }
});

test('an unconfirmed switch fails and still clears calibration', async () => {
  const k = await fakeKvmd({ stuck: true });
  try {
    await assert.rejects(k.client.switchPort('1'), /did not confirm port 1/);
    assert.equal(k.client.getCalibration(), null);
  } finally { k.stop(); }
});

test('kvmd without switch support: clear error, but other errors are passed on', async () => {
  const old = await fakeKvmd({ status: 404 });
  const broken = await fakeKvmd({ status: 500 });
  try {
    await assert.rejects(old.client.listPorts(), /No supported multi-port KVM switch/);
    await assert.rejects(broken.client.listPorts(), /API error 500/);
  } finally { old.stop(); broken.stop(); }
});
