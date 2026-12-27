import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// config.ts reads ../.env relative to itself, so run a copy in a throwaway project
// instead of touching a developer's real .env.
const repo = fileURLToPath(new URL('..', import.meta.url));
const project = mkdtempSync(join(tmpdir(), 'pikvm-config-'));
after(() => rmSync(project, { recursive: true, force: true }));

mkdirSync(join(project, 'src'));
copyFileSync(join(repo, 'src/config.ts'), join(project, 'src/config.ts'));
symlinkSync(join(repo, 'node_modules'), join(project, 'node_modules'), 'junction');
writeFileSync(join(project, 'package.json'), '{"type":"module"}');
writeFileSync(join(project, '.env'), [
  'PIKVM_HOST=https://from-dotenv.example',
  'PIKVM_USERNAME=dotenv-user',
  'PIKVM_PASSWORD=dotenv-password',
].join('\n'));
writeFileSync(
  join(project, 'print.ts'),
  "import { loadConfig } from './src/config.js';\nconsole.log(JSON.stringify(loadConfig().pikvm));\n",
);

function loadWith(vars: Record<string, string>) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PIKVM_')));
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'print.ts'], {
    cwd: project,
    env: { ...env, ...vars },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('environment variables take precedence over .env', () => {
  const config = loadWith({
    PIKVM_HOST: 'https://from-client.example',
    PIKVM_USERNAME: 'client-user',
    PIKVM_PASSWORD: 'client-password',
  });
  assert.equal(config.host, 'https://from-client.example');
  assert.equal(config.username, 'client-user');
  assert.equal(config.password, 'client-password');
});

test('.env supplies settings when the environment has none', () => {
  const config = loadWith({});
  assert.equal(config.host, 'https://from-dotenv.example');
  assert.equal(config.username, 'dotenv-user');
  assert.equal(config.password, 'dotenv-password');
});
