import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { startCommandServer, startStaticServer } from '../dist/esm/index.js';

const execFileAsync = promisify(execFile);
const CLI_BIN = resolve(process.cwd(), 'bin/a11y-gate.mjs');

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      cwd: process.cwd(),
      timeout: 30_000,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    };
  }
}

test('CLI --version, --help, and doctor --json succeed', async () => {
  const ver = await runCli(['--version']);
  assert.equal(ver.code, 0);
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(ver.stdout.trim(), manifest.version);

  const help = await runCli(['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /a11y-gate scan/);
  assert.match(help.stdout, /a11y-gate compare/);
  assert.match(help.stdout, /a11y-gate baseline/);
  assert.match(help.stdout, /a11y-gate doctor/);

  const doc = await runCli(['doctor', '--json']);
  assert.equal(doc.code, 0, doc.stderr || doc.stdout);
  const parsed = JSON.parse(doc.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.node.ok, true);
  assert.equal(parsed.playwright.ok, true);
  assert.equal(parsed.chromium.ok, true);
  assert.equal(parsed.axeCore.ok, true);
});

test('CLI returns exit code 2 for invalid arguments', async () => {
  const cases = [
    [],
    ['unknown-cmd'],
    ['scan'],
    ['scan', '--url', 'http://127.0.0.1:3000', '--serve', '.'],
    ['scan', '--cmd', 'echo hi'],
    ['scan', '--url', 'http://127.0.0.1:3000', '--fail-on', 'invalid'],
    ['scan', '--url', 'http://127.0.0.1:3000', '--format', 'xml'],
    ['compare', 'only-one.json'],
    ['baseline'],
    ['doctor', '--bogus'],
  ];

  for (const args of cases) {
    const res = await runCli(args);
    assert.equal(res.code, 2, `Expected exit 2 for args ${JSON.stringify(args)}, got ${res.code}`);
  }
});

test('CLI returns exit code 1 for malformed JSON or wrong schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'a11y-gate-badjson-'));
  try {
    const badFile = join(dir, 'bad.json');
    const wrongSchema = join(dir, 'wrong.json');
    await writeFile(badFile, '{not valid json', 'utf8');
    await writeFile(wrongSchema, JSON.stringify({ schemaVersion: 'wrong/1' }), 'utf8');

    const res1 = await runCli(['baseline', badFile]);
    assert.equal(res1.code, 1);

    const res2 = await runCli(['compare', wrongSchema, badFile]);
    assert.equal(res2.code, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('startStaticServer serves files on 127.0.0.1 and blocks traversal and symlink escapes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'a11y-gate-static-'));
  const siteDir = join(base, 'site');
  const outsideFile = join(base, 'secret.txt');
  await mkdir(siteDir, { recursive: true });
  await writeFile(join(siteDir, 'index.html'), '<h1>Hello</h1>', 'utf8');
  await writeFile(outsideFile, 'TOP_SECRET', 'utf8');

  let symlinkCreated = false;
  try {
    await symlink(outsideFile, join(siteDir, 'escape.txt'));
    symlinkCreated = true;
  } catch {
    // Symlinks may require elevated privileges on some Windows environments
  }

  const server = await startStaticServer(siteDir);
  try {
    assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);

    const okRes = await fetch(`${server.origin}/`);
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), '<h1>Hello</h1>');

    // Send encoded-slash traversal request to exercise lexical isInside -> 403
    const traversalStatus = await new Promise((resolveStatus, reject) => {
      const parsed = new URL(server.origin);
      const req = http.get(
        { host: parsed.hostname, port: Number(parsed.port), path: '/%2e%2e%2fsecret.txt' },
        res => {
          res.resume();
          resolveStatus(res.statusCode);
        },
      );
      req.on('error', reject);
    });
    assert.equal(traversalStatus, 403);

    // Dotted segment traversal must also never serve outside files
    const dotRes = await fetch(`${server.origin}/%2e%2e/secret.txt`);
    assert.ok(dotRes.status === 403 || dotRes.status === 404);
    assert.notEqual(await dotRes.text(), 'TOP_SECRET');

    if (symlinkCreated) {
      const symRes = await fetch(`${server.origin}/escape.txt`);
      assert.equal(symRes.status, 403);
    }
  } finally {
    await server.close();
    await rm(base, { recursive: true, force: true });
  }
});

test('startCommandServer boots a server, cleans up on close, and reports early exits', async () => {
  // 1. Early non-zero exit detection
  await assert.rejects(
    () =>
      startCommandServer(`${JSON.stringify(process.execPath)} -e "console.error('boom'); process.exit(3)"`, 'http://127.0.0.1:1', {
        timeoutMs: 5_000,
      }),
    /exited early with code 3[\s\S]*boom/,
  );

  // 2. Successful boot + clean shutdown
  // Pick a free ephemeral port first
  const probe = http.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const { port } = probe.address();
  await new Promise(r => probe.close(r));

  const serverScript = `const http=require('http');http.createServer((q,s)=>{s.end('ok')}).listen(${port},'127.0.0.1')`;
  const cmd = `${JSON.stringify(process.execPath)} -e ${JSON.stringify(serverScript)}`;
  const url = `http://127.0.0.1:${port}/`;

  const started = await startCommandServer(cmd, url, { timeoutMs: 10_000 });
  try {
    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'ok');
  } finally {
    await started.close();
  }

  // Verify the server stopped responding after close()
  await assert.rejects(() => fetch(url, { signal: AbortSignal.timeout(1_500) }));
});
