import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  BASELINE_SCHEMA_VERSION,
  COMPARISON_SCHEMA_VERSION,
  DEFAULT_TAGS,
  DEFAULT_THEMES,
  DEFAULT_VIEWPORTS,
  IMPACT_RANK,
  REPORT_SCHEMA_VERSION,
  compareReports,
  createBaselineFromReport,
  fingerprintViolation,
  impactMeetsThreshold,
  parseBaselineJson,
  parseFailOn,
  parseReportJson,
  parseThemes,
  parseViewportSpecs,
  renderHtmlReport,
  renderMarkdownReport,
} from '../dist/esm/core/index.js';

function makeViolation(overrides = {}) {
  const base = {
    route: '/',
    theme: 'dark',
    viewport: 'desktop',
    ruleId: 'color-contrast',
    impact: 'serious',
    description: 'Elements must meet minimum color contrast ratio thresholds',
    help: 'Elements must have sufficient color contrast',
    helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/color-contrast',
    tags: ['wcag2aa', 'wcag143'],
    target: ['main > p.subtitle'],
    htmlSnippet: '<p class="subtitle">Low contrast</p>',
    failureSummary: 'Fix any of the following: Element has insufficient color contrast of 2.1.',
    ...overrides,
  };
  return {
    ...base,
    fingerprint: overrides.fingerprint ?? fingerprintViolation(base),
  };
}

function makeScanTarget(route, theme, viewport, evaluatedRules = ['button-name', 'color-contrast', 'image-alt']) {
  return {
    route,
    url: new URL(route, 'http://127.0.0.1:4173').href,
    theme,
    viewport,
    ...DEFAULT_VIEWPORTS[viewport],
    evaluatedRules,
    violationCount: 0,
    passesCount: 0,
    incompleteCount: 0,
    durationMs: 0,
  };
}

function makeReport(violations = [], overrides = {}) {
  const defaultTargets = DEFAULT_THEMES.flatMap(theme =>
    Object.keys(DEFAULT_VIEWPORTS).map(viewport => makeScanTarget('/', theme, viewport)),
  );
  const targets = overrides.targets ?? defaultTargets;
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generatedAt: '2026-06-01T00:00:00.000Z',
    toolVersion: '0.1.0',
    origin: 'http://127.0.0.1:4173',
    routes: ['/'],
    themes: ['light', 'dark'],
    viewports: [
      { name: 'desktop', width: 1280, height: 800 },
      { name: 'mobile', width: 390, height: 844 },
    ],
    tags: [...DEFAULT_TAGS],
    axeVersion: '4.14.1',
    targets,
    summary: {
      totalTargets: targets.length,
      totalViolations: violations.length,
      byImpact: { critical: 0, serious: 0, moderate: 0, minor: 0, unknown: 0 },
      byTheme: { light: 0, dark: 0 },
    },
    violations,
    ...overrides,
  };
}

test('constants & impact ordering match spec', () => {
  assert.equal(REPORT_SCHEMA_VERSION, 'a11y-gate/report-1');
  assert.equal(BASELINE_SCHEMA_VERSION, 'a11y-gate/baseline-1');
  assert.equal(COMPARISON_SCHEMA_VERSION, 'a11y-gate/comparison-1');
  assert.deepEqual(DEFAULT_THEMES, ['light', 'dark']);
  assert.deepEqual(DEFAULT_VIEWPORTS, {
    desktop: { width: 1280, height: 800 },
    mobile: { width: 390, height: 844 },
  });
  assert.deepEqual(DEFAULT_TAGS, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  assert.ok(IMPACT_RANK.unknown < IMPACT_RANK.minor);
  assert.ok(IMPACT_RANK.minor < IMPACT_RANK.moderate);
  assert.ok(IMPACT_RANK.moderate < IMPACT_RANK.serious);
  assert.ok(IMPACT_RANK.serious < IMPACT_RANK.critical);
  assert.equal(impactMeetsThreshold('serious', 'serious'), true);
  assert.equal(impactMeetsThreshold('moderate', 'serious'), false);
  assert.equal(impactMeetsThreshold('unknown', 'minor'), false);
});

test('fingerprintViolation is deterministic 16-hex SHA-256 and sensitive to every field', () => {
  const base = {
    route: '/pricing',
    theme: 'dark',
    viewport: 'mobile',
    ruleId: 'color-contrast',
    target: ['main', 'p.price'],
  };
  const fp1 = fingerprintViolation(base);
  const fp2 = fingerprintViolation({ ...base });
  assert.equal(fp1, fp2);
  assert.match(fp1, /^[0-9a-f]{16}$/);

  assert.notEqual(fp1, fingerprintViolation({ ...base, route: '/about' }));
  assert.notEqual(fp1, fingerprintViolation({ ...base, theme: 'light' }));
  assert.notEqual(fp1, fingerprintViolation({ ...base, viewport: 'desktop' }));
  assert.notEqual(fp1, fingerprintViolation({ ...base, ruleId: 'button-name' }));
  assert.notEqual(fp1, fingerprintViolation({ ...base, target: ['main', 'p.other'] }));
});

test('parseThemes, parseViewportSpecs, parseFailOn validate inputs cleanly', () => {
  assert.deepEqual(parseThemes('light,dark,light'), ['light', 'dark']);
  assert.throws(() => parseThemes('sepia'), /Invalid theme/);

  assert.deepEqual(parseViewportSpecs('desktop,mobile,1440x900,tablet=768x1024'), [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 390, height: 844 },
    { name: '1440x900', width: 1440, height: 900 },
    { name: 'tablet', width: 768, height: 1024 },
  ]);
  assert.throws(() => parseViewportSpecs('wide'), /Invalid viewport/);
  assert.throws(() => parseViewportSpecs('50x50'), /between 100 and 8192/);

  assert.equal(parseFailOn('SERIOUS'), 'serious');
  assert.throws(() => parseFailOn('blocker'), /Invalid --fail-on/);
});

test('parseReportJson and parseBaselineJson validate schemas strictly', () => {
  const report = makeReport([makeViolation()]);
  const parsedReport = parseReportJson(JSON.stringify(report));
  assert.equal(parsedReport.schemaVersion, REPORT_SCHEMA_VERSION);
  assert.equal(parsedReport.violations.length, 1);

  assert.throws(() => parseReportJson('{invalid'), /Invalid report JSON/);
  assert.throws(
    () => parseReportJson({ ...report, schemaVersion: 'a11y-gate/report-99' }),
    /Unsupported report schemaVersion/,
  );

  const baseline = createBaselineFromReport(parsedReport, {
    reason: 'Initial baseline',
    waivers: [{ id: 'W-1', ruleId: 'color-contrast', reason: 'Design refresh', expiresAt: '2026-12-31' }],
  });
  const parsedBaseline = parseBaselineJson(JSON.stringify(baseline));
  assert.equal(parsedBaseline.schemaVersion, BASELINE_SCHEMA_VERSION);
  assert.equal(parsedBaseline.entries.length, 1);
  assert.equal(parsedBaseline.entries[0].width, DEFAULT_VIEWPORTS.desktop.width);
  assert.equal(parsedBaseline.entries[0].height, DEFAULT_VIEWPORTS.desktop.height);
  assert.equal(parsedBaseline.waivers?.length, 1);
  assert.deepEqual(parsedReport.targets[0].evaluatedRules, report.targets[0].evaluatedRules);

  assert.throws(() => parseBaselineJson('not json'), /Invalid baseline JSON/);
  assert.throws(
    () => parseBaselineJson({ ...baseline, schemaVersion: 'wrong' }),
    /Unsupported baseline schemaVersion/,
  );
  assert.throws(
    () =>
      parseBaselineJson({
        ...baseline,
        waivers: [{ reason: 'missing matcher' }],
      }),
    /must specify at least one matcher/,
  );
  assert.throws(
    () =>
      parseBaselineJson({
        ...baseline,
        waivers: [{ ruleId: 'color-contrast', reason: 'bad date', expiresAt: 'not-a-date' }],
      }),
    /Invalid ISO date/,
  );
});

test('compareReports handles standalone gating (baseline === null) and failOn thresholds', () => {
  const minor = makeViolation({ ruleId: 'region', impact: 'minor', target: ['div.banner'] });
  const serious = makeViolation({ ruleId: 'color-contrast', impact: 'serious', target: ['p.muted'] });
  const report = makeReport([minor, serious]);

  const strict = compareReports(null, report, { failOn: 'minor' });
  assert.equal(strict.passed, false);
  assert.equal(strict.hasBaseline, false);
  assert.equal(strict.summary.newCount, 2);
  assert.equal(strict.summary.failingNewCount, 2);

  const criticalOnly = compareReports(null, report, { failOn: 'critical' });
  assert.equal(criticalOnly.passed, true);
  assert.equal(criticalOnly.summary.newCount, 2);
  assert.equal(criticalOnly.summary.failingNewCount, 0);

  const seriousOnly = compareReports(null, report, { failOn: 'serious' });
  assert.equal(seriousOnly.passed, false);
  assert.equal(seriousOnly.summary.failingNewCount, 1);
});

test('compareReports separates new, persisted, and resolved violations against baseline', () => {
  const vPersisted = makeViolation({ ruleId: 'color-contrast', target: ['#hero p'] });
  const vResolved = makeViolation({ ruleId: 'button-name', impact: 'critical', target: ['#old-btn'] });
  const vNew = makeViolation({ ruleId: 'image-alt', impact: 'critical', target: ['#new-img'] });

  const baselineReport = makeReport([vPersisted, vResolved]);
  const baseline = createBaselineFromReport(baselineReport);

  const currentReport = makeReport([vPersisted, vNew]);
  const cmp = compareReports(baseline, currentReport, { failOn: 'serious' });

  assert.equal(cmp.passed, false);
  assert.equal(cmp.summary.totalCurrent, 2);
  assert.equal(cmp.summary.newCount, 1);
  assert.equal(cmp.summary.failingNewCount, 1);
  assert.equal(cmp.summary.persistedCount, 1);
  assert.equal(cmp.summary.resolvedCount, 1);
  assert.equal(cmp.newViolations[0].ruleId, 'image-alt');
  assert.equal(cmp.persistedViolations[0].ruleId, 'color-contrast');
  assert.equal(cmp.resolvedViolations[0].ruleId, 'button-name');
});

test('compareReports resolves only violations from target combinations the report scanned', () => {
  const vResolved = makeViolation({ route: '/checkout?plan=monthly', theme: 'dark', viewport: 'desktop' });
  const vOmittedRoute = makeViolation({ ...vResolved, route: '/checkout?plan=yearly', fingerprint: undefined });
  const vOmittedCombination = makeViolation({ route: vResolved.route, theme: 'light', viewport: 'mobile' });
  const baseline = createBaselineFromReport(makeReport([vResolved, vOmittedRoute, vOmittedCombination], {
    targets: [vResolved, vOmittedRoute, vOmittedCombination].map(
      v => makeScanTarget(v.route, v.theme, v.viewport),
    ),
  }));
  const currentReport = makeReport([], {
    routes: [vResolved.route, vOmittedRoute.route],
    targets: [
      makeScanTarget(vResolved.route, 'dark', 'desktop'),
      makeScanTarget(vResolved.route, 'dark', 'mobile'),
      makeScanTarget(vResolved.route, 'light', 'desktop'),
    ],
  });

  const cmp = compareReports(baseline, currentReport);
  assert.equal(cmp.passed, true);
  assert.equal(cmp.summary.resolvedCount, 1);
  assert.equal(cmp.summary.unscannedCount, 2);
  assert.deepEqual(cmp.resolvedViolations.map(entry => entry.fingerprint), [vResolved.fingerprint]);
  assert.deepEqual(
    cmp.unscannedViolations.map(entry => entry.fingerprint),
    [vOmittedCombination.fingerprint, vOmittedRoute.fingerprint],
  );
  assert.match(renderMarkdownReport(cmp), /Unscanned Baseline Violations \(2\)/);
  assert.match(renderHtmlReport(cmp), /Unscanned Baseline Violations \(2\)/);

  const legacyReport = parseReportJson({ ...currentReport, targets: undefined });
  const legacyCmp = compareReports(baseline, legacyReport);
  assert.equal(legacyCmp.summary.resolvedCount, 0);
  assert.equal(legacyCmp.summary.unscannedCount, baseline.entries.length);
});

test('compareReports requires conclusive rule coverage and matching dimensions to resolve an absent violation', () => {
  const violation = makeViolation();
  const target = makeScanTarget(violation.route, violation.theme, violation.viewport);
  const baseline = createBaselineFromReport(makeReport([violation]));
  for (const coverage of [
    { ...target, evaluatedRules: ['button-name'] },
    { ...target, evaluatedRules: undefined },
    { ...target, width: target.width - 100 },
    { ...target, height: target.height - 100 },
  ]) {
    const current = makeReport([], { targets: [coverage] });
    const { summary } = compareReports(baseline, current);
    assert.equal(summary.resolvedCount, 0);
    assert.equal(summary.unscannedCount, 1);
  }

  const legacy = parseBaselineJson({
    ...baseline,
    entries: baseline.entries.map(({ width, height, ...entry }) => entry),
  });
  const current = makeReport([], { targets: [target] });
  assert.equal(compareReports(legacy, current).summary.unscannedCount, 1);
  assert.equal(compareReports(legacy, makeReport([violation])).summary.persistedCount, 1);
  assert.equal(compareReports(baseline, current).summary.resolvedCount, 1);
});

test('compareReports enforces active vs expired waivers', () => {
  const vWaived = makeViolation({
    route: '/legacy',
    ruleId: 'color-contrast',
    impact: 'serious',
    target: ['.promo-banner > span'],
  });
  const currentReport = makeReport([vWaived], { routes: ['/legacy'] });

  const activeBaseline = parseBaselineJson({
    schemaVersion: BASELINE_SCHEMA_VERSION,
    generatedAt: '2026-01-01T00:00:00.000Z',
    entries: [],
    waivers: [
      {
        id: 'W-ACTIVE',
        ruleId: 'color-contrast',
        route: '/legacy',
        selector: '.promo-banner',
        reason: 'Scheduled redesign',
        expiresAt: '2026-07-01',
      },
    ],
  });

  const beforeExpiry = compareReports(activeBaseline, currentReport, {
    failOn: 'minor',
    now: '2026-06-15T12:00:00.000Z',
  });
  assert.equal(beforeExpiry.passed, true);
  assert.equal(beforeExpiry.summary.waivedCount, 1);
  assert.equal(beforeExpiry.summary.newCount, 0);
  assert.equal(beforeExpiry.summary.expiredWaiverCount, 0);

  const afterExpiry = compareReports(activeBaseline, currentReport, {
    failOn: 'minor',
    now: '2026-07-02T00:00:01.000Z',
  });
  assert.equal(afterExpiry.passed, false);
  assert.equal(afterExpiry.summary.waivedCount, 0);
  assert.equal(afterExpiry.summary.newCount, 1);
  assert.equal(afterExpiry.summary.expiredWaiverCount, 1);
  assert.equal(afterExpiry.expiredWaivers[0].matchedCount, 1);

  // Even if the underlying violation is fixed, an expired waiver still fails by default
  const emptyCurrent = makeReport([], { routes: ['/legacy'] });
  const expiredUnused = compareReports(activeBaseline, emptyCurrent, {
    failOn: 'minor',
    now: '2026-07-02T00:00:01.000Z',
  });
  assert.equal(expiredUnused.passed, false);
  assert.equal(expiredUnused.summary.expiredWaiverCount, 1);
  assert.equal(expiredUnused.expiredWaivers[0].matchedCount, 0);

  const allowedExpired = compareReports(activeBaseline, emptyCurrent, {
    failOn: 'minor',
    failOnExpiredWaivers: false,
    now: '2026-07-02T00:00:01.000Z',
  });
  assert.equal(allowedExpired.passed, true);
});

test('renderMarkdownReport and renderHtmlReport handle both report & comparison safely', () => {
  const xssViolation = makeViolation({
    ruleId: 'button-name',
    impact: 'critical',
    help: 'Fix <script>alert(1)</script> button',
    helpUrl: 'javascript:alert(1)',
    target: ['button[data-x="<b>bad</b>"]'],
  });
  const report = makeReport([xssViolation]);
  const md = renderMarkdownReport(report);
  assert.match(md, /@ihyeon\/a11y-gate Accessibility Report — FAIL/);
  assert.match(md, /`button-name`/);

  const html = renderHtmlReport(report);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /<main class="main">/);
  assert.match(html, /<h1>/);
  assert.match(html, /<th scope="col">/);
  assert.match(html, /<caption class="sr-only">/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('./core bundle has zero runtime imports of playwright or axe-core', async () => {
  const coreFiles = [
    'dist/esm/core/index.js',
    'dist/esm/core/types.js',
    'dist/esm/core/compare.js',
    'dist/esm/core/report.js',
    'dist/cjs/core/index.js',
    'dist/cjs/core/types.js',
    'dist/cjs/core/compare.js',
    'dist/cjs/core/report.js',
  ];
  for (const rel of coreFiles) {
    const src = await readFile(resolve(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(src, /playwright|axe-core/, `${rel} must not reference playwright or axe-core`);
  }
});

test('query variants retain legacy coverage and selector waivers without exporting sensitive values', async () => {
  const { comparisonPath, localSelectors, shareable } = await import('../dist/esm/core/privacy.js');
  const route = '/orders/fixture42?status=private';
  const v = makeViolation({ route, target: ['.promo-banner'] });
  const protectedRoute = comparisonPath(route);
  const baseline = createBaselineFromReport(makeReport([v], { targets: [makeScanTarget(route, v.theme, v.viewport)] }));
  const report = key => makeReport([], { routes: [key], targets: [makeScanTarget(key, v.theme, v.viewport)] });
  assert.equal(compareReports(baseline, report(protectedRoute)).summary.resolvedCount, 1);
  assert.equal(compareReports(baseline, report(comparisonPath(route + 'Other'))).summary.unscannedCount, 1);
  const current = { ...v, route: protectedRoute, target: [':root > :nth-child(2)'] };
  localSelectors.set(current, v.target);
  const waived = compareReports({ ...baseline, waivers: [{ route, selector: '.promo-banner', reason: 'fixture' }] }, { ...report(protectedRoute), violations: [current] });
  assert.equal(waived.summary.waivedCount, 1);
  assert.doesNotMatch(JSON.stringify(shareable(waived)), /promo-banner|fixture42|status=private/);
});
