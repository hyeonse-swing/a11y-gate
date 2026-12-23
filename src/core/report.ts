import { compareReports } from './compare.js';
import {
  REPORT_SCHEMA_VERSION,
  type A11yBaselineEntry,
  type A11yComparison,
  type A11yImpact,
  type A11yReport,
  type A11yViolation,
  type A11yWaiver,
} from './types.js';

function isReport(input: A11yComparison | A11yReport): input is A11yReport {
  return input.schemaVersion === REPORT_SCHEMA_VERSION;
}

function toComparison(input: A11yComparison | A11yReport): A11yComparison {
  return isReport(input) ? compareReports(null, input) : input;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeMdCell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\r', ' ').replaceAll('\n', ' ');
}

function sanitizeHttpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatWaiverMatcher(waiver: A11yWaiver): string {
  const parts: string[] = [];
  if (waiver.fingerprint) parts.push(`fingerprint=${waiver.fingerprint}`);
  if (waiver.ruleId) parts.push(`ruleId=${waiver.ruleId}`);
  if (waiver.route) parts.push(`route=${waiver.route}`);
  if (waiver.selector) parts.push(`selector=${waiver.selector}`);
  return parts.join(', ');
}

function mdViolationTable(title: string, violations: readonly A11yViolation[]): string[] {
  const lines = [
    `### ${title} (${violations.length})`,
    '',
    '| Impact | Rule | Route | Theme | Viewport | Selector | Fingerprint |',
    '| :---: | --- | --- | :---: | :---: | --- | --- |',
  ];
  for (const v of violations) {
    const selector = v.target.join(' >> ') || '(document)';
    lines.push(
      `| ${v.impact} | \`${escapeMdCell(v.ruleId)}\` | \`${escapeMdCell(v.route)}\` | ${v.theme} | ${escapeMdCell(v.viewport)} | \`${escapeMdCell(selector)}\` | \`${v.fingerprint}\` |`,
    );
  }
  lines.push('');
  return lines;
}

function mdBaselineTable(title: string, entries: readonly A11yBaselineEntry[]): string[] {
  const lines = [
    `### ${title} (${entries.length})`,
    '',
    '| Impact | Rule | Route | Theme | Viewport | Selector | Fingerprint |',
    '| :---: | --- | --- | :---: | :---: | --- | --- |',
  ];
  for (const entry of entries) {
    const selector = entry.target.join(' >> ') || '(document)';
    lines.push(
      `| ${entry.impact} | \`${escapeMdCell(entry.ruleId)}\` | \`${escapeMdCell(entry.route)}\` | ${entry.theme} | ${escapeMdCell(entry.viewport)} | \`${escapeMdCell(selector)}\` | \`${escapeMdCell(entry.fingerprint)}\` |`,
    );
  }
  lines.push('');
  return lines;
}

export function renderMarkdownReport(input: A11yComparison | A11yReport): string {
  const comparison = toComparison(input);
  const badge = comparison.passed ? 'PASS' : 'FAIL';
  const heading = comparison.hasBaseline
    ? `## @ihyeon/a11y-gate Regression Report — ${badge}`
    : `## @ihyeon/a11y-gate Accessibility Report — ${badge}`;

  const lines: string[] = [
    heading,
    '',
    `- **Origin:** \`${comparison.origin}\``,
    `- **Routes:** ${comparison.routes.map(r => `\`${r}\``).join(', ') || '`/`'}`,
    `- **Matrix:** ${comparison.themes.join(', ')} × ${comparison.viewports.join(', ') || 'default'}`,
    `- **WCAG Tags:** ${comparison.tags.map(t => `\`${t}\``).join(', ') || 'default'}`,
    `- **Fail threshold:** \`${comparison.failOn}\`${comparison.hasBaseline ? ` · **Fail on expired waivers:** ${comparison.failOnExpiredWaivers ? 'yes' : 'no'}` : ''}`,
    '',
    '### Summary',
    '',
    '| Metric | Count |',
    '| --- | ---: |',
    `| Total current violations | ${comparison.summary.totalCurrent} |`,
    `| New violations | ${comparison.summary.newCount} |`,
    `| Failing new violations (>= ${comparison.failOn}) | ${comparison.summary.failingNewCount} |`,
    `| Persisted (baselined) violations | ${comparison.summary.persistedCount} |`,
    `| Resolved violations | ${comparison.summary.resolvedCount} |`,
    ...(comparison.summary.unscannedCount ? [`| Unscanned baseline violations | ${comparison.summary.unscannedCount} |`] : []),
    `| Waived violations | ${comparison.summary.waivedCount} |`,
    `| Expired waivers | ${comparison.summary.expiredWaiverCount} |`,
    '',
  ];

  if (comparison.expiredWaivers.length > 0) {
    lines.push(`### Expired Waivers (${comparison.expiredWaivers.length})`, '');
    for (const item of comparison.expiredWaivers) {
      const idPrefix = item.waiver.id ? `**${escapeMdCell(item.waiver.id)}** — ` : '';
      lines.push(
        `- ${idPrefix}expired \`${item.expiredAt}\` (${item.matchedCount} matched): ${escapeMdCell(item.waiver.reason)} (\`${escapeMdCell(formatWaiverMatcher(item.waiver))}\`)`,
      );
    }
    lines.push('');
  }

  if (comparison.newViolations.length > 0) {
    lines.push(...mdViolationTable(comparison.hasBaseline ? 'New Violations' : 'Violations', comparison.newViolations));
  }

  if (comparison.waivedViolations.length > 0) {
    lines.push(
      `### Waived Violations (${comparison.waivedViolations.length})`,
      '',
      '| Impact | Rule | Route | Theme | Viewport | Waiver Reason | Expires |',
      '| :---: | --- | --- | :---: | :---: | --- | --- |',
    );
    for (const item of comparison.waivedViolations) {
      const v = item.violation;
      lines.push(
        `| ${v.impact} | \`${escapeMdCell(v.ruleId)}\` | \`${escapeMdCell(v.route)}\` | ${v.theme} | ${escapeMdCell(v.viewport)} | ${escapeMdCell(item.waiver.reason)} | ${item.waiver.expiresAt ?? 'never'} |`,
      );
    }
    lines.push('');
  }

  if (comparison.persistedViolations.length > 0) {
    lines.push(...mdViolationTable('Persisted (Baselined) Violations', comparison.persistedViolations));
  }

  if (comparison.resolvedViolations.length > 0) {
    lines.push(...mdBaselineTable('Resolved Violations', comparison.resolvedViolations));
  }

  if (comparison.unscannedViolations?.length) {
    lines.push(...mdBaselineTable('Unscanned Baseline Violations', comparison.unscannedViolations));
  }

  return `${lines.join('\n')}\n`;
}

function impactBadgeClass(impact: A11yImpact): string {
  switch (impact) {
    case 'critical':
      return 'pill--critical';
    case 'serious':
      return 'pill--serious';
    case 'moderate':
      return 'pill--moderate';
    case 'minor':
      return 'pill--minor';
    default:
      return 'pill--neutral';
  }
}

function renderHtmlViolationRows(violations: readonly A11yViolation[]): string {
  return violations
    .map(v => {
      const selector = v.target.join(' >> ') || '(document)';
      const safeHelpUrl = sanitizeHttpUrl(v.helpUrl);
      const ruleCell = safeHelpUrl
        ? `<a href="${escapeHtml(safeHelpUrl)}" rel="noopener noreferrer">${escapeHtml(v.ruleId)}</a>`
        : `<code>${escapeHtml(v.ruleId)}</code>`;
      const detailText = v.help || v.description;
      return `<tr>
  <td><span class="pill ${impactBadgeClass(v.impact)}">${escapeHtml(v.impact)}</span></td>
  <td>
    <div class="rule-id">${ruleCell}</div>
    ${detailText ? `<div class="cell-sub">${escapeHtml(detailText)}</div>` : ''}
  </td>
  <td><code>${escapeHtml(v.route)}</code></td>
  <td>${escapeHtml(v.theme)} · ${escapeHtml(v.viewport)}</td>
  <td><code class="code-wrap">${escapeHtml(selector)}</code></td>
  <td><code>${escapeHtml(v.fingerprint)}</code></td>
</tr>`;
    })
    .join('\n');
}

function renderHtmlBaselineRows(entries: readonly A11yBaselineEntry[]): string {
  return entries
    .map(entry => {
      const selector = entry.target.join(' >> ') || '(document)';
      return `<tr>
  <td><span class="pill ${impactBadgeClass(entry.impact)}">${escapeHtml(entry.impact)}</span></td>
  <td><code>${escapeHtml(entry.ruleId)}</code></td>
  <td><code>${escapeHtml(entry.route)}</code></td>
  <td>${escapeHtml(entry.theme)} · ${escapeHtml(entry.viewport)}</td>
  <td><code class="code-wrap">${escapeHtml(selector)}</code></td>
  <td><code>${escapeHtml(entry.fingerprint)}</code></td>
</tr>`;
    })
    .join('\n');
}

function renderHtmlBaselineSection(
  id: string,
  title: string,
  caption: string,
  entries: readonly A11yBaselineEntry[],
): string {
  if (entries.length === 0) return '';
  return `<section class="panel" aria-labelledby="${id}">
  <h2 id="${id}">${title} (${entries.length})</h2>
  <div class="table-wrap" tabindex="0" role="region" aria-label="${title}">
    <table>
      <caption class="sr-only">${caption}</caption>
      <thead>
        <tr>
          <th scope="col">Impact</th>
          <th scope="col">Rule</th>
          <th scope="col">Route</th>
          <th scope="col">Context</th>
          <th scope="col">Selector</th>
          <th scope="col">Fingerprint</th>
        </tr>
      </thead>
      <tbody>${renderHtmlBaselineRows(entries)}</tbody>
    </table>
  </div>
</section>`;
}

export function renderHtmlReport(input: A11yComparison | A11yReport): string {
  const comparison = toComparison(input);
  const statusText = comparison.passed ? 'PASS' : 'FAIL';
  const statusClass = comparison.passed ? 'badge--pass' : 'badge--fail';
  const headingTitle = comparison.hasBaseline
    ? '@ihyeon/a11y-gate Regression Report'
    : '@ihyeon/a11y-gate Accessibility Report';

  const expiredBlock = comparison.expiredWaivers.length
    ? `<section class="panel panel--fail" aria-labelledby="heading-expired-waivers">
  <h2 id="heading-expired-waivers">Expired Waivers (${comparison.expiredWaivers.length})</h2>
  <ul class="list">${comparison.expiredWaivers
    .map(item => {
      const idText = item.waiver.id ? `<strong>${escapeHtml(item.waiver.id)}</strong> — ` : '';
      return `<li>${idText}expired <code>${escapeHtml(item.expiredAt)}</code> (${item.matchedCount} matched): ${escapeHtml(item.waiver.reason)} (<code>${escapeHtml(formatWaiverMatcher(item.waiver))}</code>)</li>`;
    })
    .join('')}</ul>
</section>`
    : '';

  const newTitle = comparison.hasBaseline
    ? `New Violations (${comparison.newViolations.length})`
    : `Violations (${comparison.newViolations.length})`;
  const newBlock = comparison.newViolations.length
    ? `<section class="panel panel--fail" aria-labelledby="heading-new-violations">
  <h2 id="heading-new-violations">${newTitle}</h2>
  <div class="table-wrap" tabindex="0" role="region" aria-label="${escapeHtml(newTitle)}">
    <table>
      <caption class="sr-only">New accessibility violations detected in current scan</caption>
      <thead>
        <tr>
          <th scope="col">Impact</th>
          <th scope="col">Rule</th>
          <th scope="col">Route</th>
          <th scope="col">Context</th>
          <th scope="col">Selector</th>
          <th scope="col">Fingerprint</th>
        </tr>
      </thead>
      <tbody>${renderHtmlViolationRows(comparison.newViolations)}</tbody>
    </table>
  </div>
</section>`
    : `<section class="panel panel--pass" aria-labelledby="heading-clean">
  <h2 id="heading-clean">${comparison.hasBaseline ? 'No New Regressions' : 'No Accessibility Violations'}</h2>
  <p class="empty-note">All audited targets passed the <code>${escapeHtml(comparison.failOn)}</code> threshold across ${escapeHtml(comparison.themes.join(', '))} themes.</p>
</section>`;

  const waivedBlock = comparison.waivedViolations.length
    ? `<section class="panel" aria-labelledby="heading-waived">
  <h2 id="heading-waived">Waived Violations (${comparison.waivedViolations.length})</h2>
  <div class="table-wrap" tabindex="0" role="region" aria-label="Waived Violations">
    <table>
      <caption class="sr-only">Accessibility violations suppressed by active waivers</caption>
      <thead>
        <tr>
          <th scope="col">Impact</th>
          <th scope="col">Rule</th>
          <th scope="col">Route</th>
          <th scope="col">Context</th>
          <th scope="col">Waiver Reason</th>
          <th scope="col">Expires</th>
        </tr>
      </thead>
      <tbody>${comparison.waivedViolations
        .map(item => {
          const v = item.violation;
          return `<tr>
  <td><span class="pill ${impactBadgeClass(v.impact)}">${escapeHtml(v.impact)}</span></td>
  <td><code>${escapeHtml(v.ruleId)}</code></td>
  <td><code>${escapeHtml(v.route)}</code></td>
  <td>${escapeHtml(v.theme)} · ${escapeHtml(v.viewport)}</td>
  <td>${escapeHtml(item.waiver.reason)}</td>
  <td><code>${escapeHtml(item.waiver.expiresAt ?? 'never')}</code></td>
</tr>`;
        })
        .join('\n')}</tbody>
    </table>
  </div>
</section>`
    : '';

  const persistedBlock = comparison.persistedViolations.length
    ? `<section class="panel" aria-labelledby="heading-persisted">
  <h2 id="heading-persisted">Persisted (Baselined) Violations (${comparison.persistedViolations.length})</h2>
  <div class="table-wrap" tabindex="0" role="region" aria-label="Persisted Violations">
    <table>
      <caption class="sr-only">Existing accessibility violations tracked in baseline</caption>
      <thead>
        <tr>
          <th scope="col">Impact</th>
          <th scope="col">Rule</th>
          <th scope="col">Route</th>
          <th scope="col">Context</th>
          <th scope="col">Selector</th>
          <th scope="col">Fingerprint</th>
        </tr>
      </thead>
      <tbody>${renderHtmlViolationRows(comparison.persistedViolations)}</tbody>
    </table>
  </div>
</section>`
    : '';

  const resolvedBlock = renderHtmlBaselineSection(
    'heading-resolved',
    'Resolved Violations',
    'Previously baselined violations that are now resolved',
    comparison.resolvedViolations,
  );
  const unscannedBlock = renderHtmlBaselineSection(
    'heading-unscanned',
    'Unscanned Baseline Violations',
    'Baseline violations whose target dimensions or rule coverage could not be confirmed',
    comparison.unscannedViolations ?? [],
  );

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(headingTitle)} — ${statusText}</title>
<style>
  :root {
    --paper: #faf9f6;
    --surface: #ffffff;
    --ink: #161614;
    --muted: #4a4a45;
    --line: #dcdad3;
    --code-bg: #f0eee9;
    --link: #1d4ed8;
    --pass: #14532d;
    --pass-bg: #dcfce7;
    --fail: #7f1d1d;
    --fail-bg: #fee2e2;
    --serious: #9a3412;
    --serious-bg: #ffedd5;
    --moderate: #713f12;
    --moderate-bg: #fef9c3;
    --minor: #1e3a8a;
    --minor-bg: #dbeafe;
    --radius: 10px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --paper: #111110;
      --surface: #1b1b19;
      --ink: #f3f2ee;
      --muted: #c2c2ba;
      --line: #34342f;
      --code-bg: #292926;
      --link: #93c5fd;
      --pass: #bbf7d0;
      --pass-bg: #103b22;
      --fail: #fecaca;
      --fail-bg: #5c1414;
      --serious: #fed7aa;
      --serious-bg: #5c2808;
      --moderate: #fef08a;
      --moderate-bg: #4a3706;
      --minor: #bfdbfe;
      --minor-bg: #172c5c;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px 20px 64px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--paper);
    color: var(--ink);
    line-height: 1.5;
  }
  a { color: var(--link); text-underline-offset: 2px; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.85em;
    background: var(--code-bg);
    color: var(--ink);
    padding: 1px 5px;
    border-radius: 4px;
  }
  .code-wrap { overflow-wrap: anywhere; word-break: break-word; }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .wrap { max-width: 1040px; margin: 0 auto; display: grid; gap: 20px; }
  .main { display: grid; gap: 20px; }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 20px 24px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  h1 { margin: 0; font-size: 1.3rem; }
  h2 { margin: 0 0 12px; font-size: 1.05rem; }
  .meta { color: var(--muted); font-size: 0.875rem; margin: 4px 0 0; }
  .badge {
    padding: 6px 14px;
    border-radius: 999px;
    font-weight: 700;
    font-size: 0.875rem;
    letter-spacing: 0.04em;
  }
  .badge--pass { background: var(--pass-bg); color: var(--pass); }
  .badge--fail { background: var(--fail-bg); color: var(--fail); }
  .panel {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 20px 24px;
  }
  .panel--fail { border-color: var(--fail); }
  .panel--pass { border-color: var(--pass); }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 12px;
    margin: 0;
  }
  .stat {
    padding: 12px 14px;
    background: var(--paper);
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .stat dt { color: var(--muted); font-size: 0.8rem; margin: 0 0 4px; }
  .stat dd { margin: 0; font-size: 1.35rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .table-wrap { width: 100%; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 10px 8px; border-bottom: 1px solid var(--line); text-align: left; font-size: 0.9rem; vertical-align: top; }
  thead th { color: var(--muted); font-weight: 600; font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.03em; }
  .rule-id { font-weight: 600; }
  .cell-sub { color: var(--muted); font-size: 0.8rem; margin-top: 2px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 6px; font-weight: 600; font-size: 0.8rem; text-transform: capitalize; }
  .pill--critical { background: var(--fail-bg); color: var(--fail); }
  .pill--serious { background: var(--serious-bg); color: var(--serious); }
  .pill--moderate { background: var(--moderate-bg); color: var(--moderate); }
  .pill--minor { background: var(--minor-bg); color: var(--minor); }
  .pill--neutral { background: var(--code-bg); color: var(--ink); }
  .list { margin: 0; padding-left: 20px; display: grid; gap: 6px; }
  .empty-note { margin: 0; color: var(--muted); }
  footer { color: var(--muted); font-size: 0.8rem; text-align: center; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>${escapeHtml(headingTitle)}</h1>
      <p class="meta">Origin: <code>${escapeHtml(comparison.origin)}</code> · Matrix: ${escapeHtml(comparison.themes.join(', '))} × ${escapeHtml(comparison.viewports.join(', ') || 'default')} · Fail threshold: <code>${escapeHtml(comparison.failOn)}</code></p>
    </div>
    <span class="badge ${statusClass}" role="status">${statusText}</span>
  </header>
  <main class="main">
    <section class="panel" aria-labelledby="heading-summary">
      <h2 id="heading-summary">Summary</h2>
      <dl class="stats">
        <div class="stat"><dt>Current</dt><dd>${comparison.summary.totalCurrent}</dd></div>
        <div class="stat"><dt>New</dt><dd>${comparison.summary.newCount}</dd></div>
        <div class="stat"><dt>Failing New</dt><dd>${comparison.summary.failingNewCount}</dd></div>
        <div class="stat"><dt>Persisted</dt><dd>${comparison.summary.persistedCount}</dd></div>
        <div class="stat"><dt>Resolved</dt><dd>${comparison.summary.resolvedCount}</dd></div>
        ${comparison.summary.unscannedCount ? `<div class="stat"><dt>Unscanned</dt><dd>${comparison.summary.unscannedCount}</dd></div>` : ''}
        <div class="stat"><dt>Waived</dt><dd>${comparison.summary.waivedCount}</dd></div>
        <div class="stat"><dt>Expired Waivers</dt><dd>${comparison.summary.expiredWaiverCount}</dd></div>
      </dl>
    </section>
    ${expiredBlock}
    ${newBlock}
    ${waivedBlock}
    ${persistedBlock}
    ${resolvedBlock}
    ${unscannedBlock}
  </main>
  <footer>Generated by @ihyeon/a11y-gate · ${escapeHtml(comparison.comparedAt)}</footer>
</div>
</body>
</html>
`;
}
