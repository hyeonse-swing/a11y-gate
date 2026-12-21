import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  BASELINE_SCHEMA_VERSION,
  REPORT_SCHEMA_VERSION,
  auditUrl,
  compareReports,
  createBaselineFromReport,
  fingerprintViolation,
  renderHtmlReport,
} from '../dist/esm/index.js';

const execFileAsync = promisify(execFile);
const CLI_BIN = resolve(process.cwd(), 'bin/a11y-gate.mjs');

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
      cwd: process.cwd(),
      timeout: 60_000,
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

const CLEAN_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Clean Accessible Page</title>
  <style>
    :root { --bg: #ffffff; --fg: #111111; --btn-bg: #1d4ed8; --btn-fg: #ffffff; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #111111; --fg: #f5f5f5; --btn-bg: #93c5fd; --btn-fg: #0b1220; }
    }
    body { margin: 0; padding: 24px; background: var(--bg); color: var(--fg); font-family: sans-serif; }
    button { background: var(--btn-bg); color: var(--btn-fg); border: 0; padding: 10px 16px; border-radius: 6px; }
  </style>
</head>
<body>
  <header><h1>Accessible Demo</h1></header>
  <main>
    <p>High contrast copy in both light and dark themes.</p>
    <button type="button">Save settings</button>
  </main>
</body>
</html>`;

const REGRESSED_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>Regressed Page</title>
  <style>
    :root { --bg: #ffffff; --fg: #111111; --muted: #333333; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #111111; --fg: #f5f5f5; --muted: #242424; }
    }
    body { margin: 0; padding: 24px; background: var(--bg); color: var(--fg); font-family: sans-serif; }
    .dark-only-bug { color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <h1>Regressed Demo</h1>
    <p class="dark-only-bug">Invisible dark-mode contrast regression</p>
    <button id="icon-only" type="button"></button>
  </main>
</body>
</html>`;

const EXTRA_REGRESSION_HTML = REGRESSED_HTML.replace(
  '</main>',
  '  <img id="hero-banner" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">\n  </main>',
);

test('E2E: clean page passes across light/dark x desktop/mobile with 0 violations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'a11y-gate-clean-'));
  try {
    await writeFile(join(dir, 'index.html'), CLEAN_HTML, 'utf8');
    const reportPath = join(dir, 'report.json');
    const res = await runCli([
      'scan',
      '--serve',
      dir,
      '--themes',
      'light,dark',
      '--viewports',
      'desktop,mobile',
      '--out',
      reportPath,
    ]);
    assert.equal(res.code, 0, res.stderr || res.stdout);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.schemaVersion, REPORT_SCHEMA_VERSION);
    assert.equal(report.targets.length, 4);
    assert.equal(report.summary.totalViolations, 0);
    assert.match(res.stdout, /PASS/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('E2E: regressed page fails, baseline suppresses known issues, new violation and expired waiver fail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'a11y-gate-e2e-'));
  const siteDir = join(dir, 'site');
  const reportPath = join(dir, 'report.json');
  const baselinePath = join(dir, 'baseline.json');
  const expiredBaselinePath = join(dir, 'baseline-expired.json');

  try {
    await writeFile(join(dir, 'dummy.txt'), 'ok', 'utf8');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(siteDir, { recursive: true });
    await writeFile(join(siteDir, 'index.html'), REGRESSED_HTML, 'utf8');

    // 1. Scan without baseline -> fails (exit 1) and detects dark-mode color-contrast + button-name
    const initial = await runCli([
      'scan',
      '--serve',
      siteDir,
      '--themes',
      'light,dark',
      '--viewports',
      'desktop,mobile',
      '--out',
      reportPath,
    ]);
    assert.equal(initial.code, 1, 'Expected regressed page to exit 1');
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    const ruleIds = new Set(report.violations.map(v => v.ruleId));
    assert.ok(ruleIds.has('color-contrast'), 'Expected color-contrast violation in dark theme');
    assert.ok(ruleIds.has('button-name'), 'Expected button-name violation');
    const contrastThemes = new Set(report.violations.filter(v => v.ruleId === 'color-contrast').map(v => v.theme));
    assert.deepEqual([...contrastThemes], ['dark'], 'color-contrast regression should be dark-mode specific');

    // 2. Capture baseline via CLI
    const baseRes = await runCli(['baseline', reportPath, '--out', baselinePath, '--reason', 'Known debt']);
    assert.equal(baseRes.code, 0, baseRes.stderr);
    const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
    assert.equal(baseline.schemaVersion, BASELINE_SCHEMA_VERSION);
    assert.ok(baseline.entries.length >= 6); // 4 button-name (2x2) + 2 color-contrast (dark x 2)

    // 3. Re-scan with baseline -> passes (exit 0, 0 new violations)
    const baselined = await runCli([
      'scan',
      '--serve',
      siteDir,
      '--themes',
      'light,dark',
      '--viewports',
      'desktop,mobile',
      '--baseline',
      baselinePath,
      '--format',
      'json',
    ]);
    assert.equal(baselined.code, 0, baselined.stderr || baselined.stdout);
    const baselinedComparison = JSON.parse(baselined.stdout);
    assert.equal(baselinedComparison.passed, true);
    assert.equal(baselinedComparison.summary.newCount, 0);
    assert.equal(baselinedComparison.summary.persistedCount, baseline.entries.length);

    // 4. Add a new violation (missing img alt) -> fails (exit 1)
    await writeFile(join(siteDir, 'index.html'), EXTRA_REGRESSION_HTML, 'utf8');
    const regressedAgain = await runCli([
      'scan',
      '--serve',
      siteDir,
      '--themes',
      'light,dark',
      '--viewports',
      'desktop,mobile',
      '--baseline',
      baselinePath,
      '--format',
      'json',
    ]);
    assert.equal(regressedAgain.code, 1, 'Expected new image-alt violation to fail gate');
    const newCmp = JSON.parse(regressedAgain.stdout);
    assert.equal(newCmp.passed, false);
    assert.ok(newCmp.newViolations.some(v => v.ruleId === 'image-alt'));

    // 5. Restore baselined HTML and attach an expired waiver -> fails (exit 1)
    await writeFile(join(siteDir, 'index.html'), REGRESSED_HTML, 'utf8');
    const expiredBaseline = {
      ...baseline,
      waivers: [
        {
          id: 'WAIVER-OLD',
          ruleId: 'color-contrast',
          reason: 'Expired temporary exception',
          expiresAt: '2020-01-01',
        },
      ],
    };
    await writeFile(expiredBaselinePath, JSON.stringify(expiredBaseline, null, 2), 'utf8');

    const expiredRes = await runCli([
      'scan',
      '--serve',
      siteDir,
      '--themes',
      'light,dark',
      '--viewports',
      'desktop,mobile',
      '--baseline',
      expiredBaselinePath,
      '--format',
      'json',
    ]);
    assert.equal(expiredRes.code, 1, 'Expected expired waiver to fail gate');
    const expiredCmp = JSON.parse(expiredRes.stdout);
    assert.equal(expiredCmp.passed, false);
    assert.equal(expiredCmp.summary.expiredWaiverCount, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Dogfood self-audit: rendered PASS and FAIL HTML reports have 0 WCAG 2.0/2.1 A/AA violations in light & dark x desktop & mobile', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'a11y-gate-dogfood-'));
  try {
    const cleanReport = {
      schemaVersion: REPORT_SCHEMA_VERSION,
      generatedAt: '2026-06-01T00:00:00.000Z',
      toolVersion: '0.1.0',
      origin: 'http://127.0.0.1:4173',
      routes: ['/', '/pricing'],
      themes: ['light', 'dark'],
      viewports: [
        { name: 'desktop', width: 1280, height: 800 },
        { name: 'mobile', width: 390, height: 844 },
      ],
      tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      axeVersion: '4.14.1',
      targets: [],
      summary: {
        totalTargets: 8,
        totalViolations: 0,
        byImpact: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 },
        byTheme: { light: 0, dark: 0 },
      },
      violations: [],
    };
    const passComparison = compareReports(null, cleanReport);

    const makeSampleViolation = (ruleId, impact, theme, viewport, target, help) => ({
      fingerprint: fingerprintViolation({ route: '/dashboard', theme, viewport, ruleId, target }),
      route: '/dashboard',
      theme,
      viewport,
      ruleId,
      impact,
      description: help,
      help,
      helpUrl: `https://dequeuniversity.com/rules/axe/4.10/${ruleId}`,
      tags: ['wcag2aa', 'wcag21aa'],
      target,
      htmlSnippet: '<button></button>',
      failureSummary: 'Fix element accessibility.',
    });

    const vNewCritical = makeSampleViolation('button-name', 'critical', 'dark', 'mobile', ['#toolbar > button.icon-only-action'], 'Buttons must have discernible text');
    const vNewSerious = makeSampleViolation('color-contrast', 'serious', 'dark', 'desktop', ['main > section.hero > p.muted-caption'], 'Elements must have sufficient color contrast');
    const vNewModerate = makeSampleViolation('region', 'moderate', 'light', 'desktop', ['div.announcement-bar'], 'All page content should be contained by landmarks');
    const vNewMinor = makeSampleViolation('empty-heading', 'minor', 'light', 'mobile', ['h3.placeholder'], 'Headings should not be empty');
    const vPersisted = makeSampleViolation('link-name', 'serious', 'light', 'desktop', ['footer > a.social-icon'], 'Links must have discernible text');
    const vWaived = makeSampleViolation('image-alt', 'critical', 'dark', 'desktop', ['img.legacy-chart'], 'Images must have alternate text');
    const vResolved = makeSampleViolation('label', 'critical', 'light', 'mobile', ['input#search-old'], 'Form elements must have labels');

    const baselineReport = {
      ...cleanReport,
      routes: ['/dashboard'],
      violations: [vPersisted, vResolved],
    };
    const baseline = createBaselineFromReport(baselineReport, {
      waivers: [
        {
          id: 'WAIVER-ACTIVE',
          ruleId: 'image-alt',
          selector: 'img.legacy-chart',
          reason: 'Chart library upgrade scheduled',
          expiresAt: '2099-12-31',
        },
        {
          id: 'WAIVER-EXPIRED',
          ruleId: 'color-contrast',
          route: '/dashboard',
          reason: 'Temporary beta contrast waiver',
          expiresAt: '2020-01-01',
        },
      ],
    });
    const currentFailReport = {
      ...cleanReport,
      routes: ['/dashboard'],
      violations: [vNewCritical, vNewSerious, vNewModerate, vNewMinor, vPersisted, vWaived],
    };
    const failComparison = compareReports(baseline, currentFailReport, {
      failOn: 'minor',
      now: '2026-06-01T00:00:00.000Z',
    });

    await writeFile(join(dir, 'pass.html'), renderHtmlReport(passComparison), 'utf8');
    await writeFile(join(dir, 'fail.html'), renderHtmlReport(failComparison), 'utf8');

    const selfAudit = await auditUrl({
      serveDir: dir,
      routes: ['/pass.html', '/fail.html'],
      themes: ['light', 'dark'],
      viewports: [
        { name: 'desktop', width: 1280, height: 800 },
        { name: 'mobile', width: 390, height: 844 },
      ],
      tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });

    assert.equal(selfAudit.targets.length, 8);
    assert.equal(
      selfAudit.summary.totalViolations,
      0,
      `Expected 0 WCAG violations on rendered HTML reports, found:\n${JSON.stringify(selfAudit.violations, null, 2)}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
