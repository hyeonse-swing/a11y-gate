import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  compareReports,
  createBaselineFromReport,
  normalizeRoute,
  parseBaselineJson,
  parseFailOn,
  parseReportJson,
  parseThemes,
  parseViewportSpecs,
  renderHtmlReport,
  renderMarkdownReport,
  type A11yBaseline,
  type A11yComparison,
  type FailOnImpact,
} from './core/index.js';
import { auditUrl, formatDoctorReport, PACKAGE_VERSION, runDoctor } from './index.js';

type OutputFormat = 'md' | 'json' | 'html';

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

const HELP_TEXT = `@ihyeon/a11y-gate v${PACKAGE_VERSION}

Zero-SaaS WCAG 2.0/2.1 A/AA accessibility regression gate CLI.

Usage:
  a11y-gate scan [options]
  a11y-gate compare <baseline.json> <current.json> [options]
  a11y-gate baseline <report.json> [--out <baseline.json>] [--reason <text>]
  a11y-gate doctor [--json]
  a11y-gate --version | --help

Scan options:
  --url <url>                         Target URL to audit
  --serve <dir>                       Serve a local static directory on 127.0.0.1
  --cmd <command>                     Start a local server command (requires --url)
  --routes </,/about>                 Comma-separated routes (default: /)
  --themes <light,dark>               Comma-separated themes (default: light,dark)
  --viewports <desktop,mobile>        Comma-separated viewports: desktop, mobile, WxH
  --tags <wcag2a,wcag2aa,...>         Comma-separated axe-core tags
  --baseline <file>                   Compare against an existing baseline JSON
  --fail-on <minor|moderate|serious|critical>
                                      Minimum new violation impact to fail (default: minor)
  --no-fail-on-expired-waivers        Warn instead of failing on expired waivers
  --format <md|json|html>             Report output format (default: md)
  --out <report.json>                 Write raw scan report JSON (a11y-gate/report-1)
  --report-out <file>                 Write formatted comparison report to file
  --wait-until <load|domcontentloaded|networkidle>
                                      Playwright navigation waitUntil (default: load)
  --wait-ms <ms>                      Extra settle delay after navigation (default: 0)
  --timeout-ms <ms>                   Navigation timeout in ms (default: 30000)

Compare options:
  --fail-on <minor|moderate|serious|critical>
  --no-fail-on-expired-waivers
  --format <md|json|html>             Output format (default: md)
  --out <file>                        Write formatted comparison output to file

Exit codes:
  0  Passed
  1  Gate violation or runtime error
  2  Invalid CLI arguments
`;

function parseFormat(raw: string): OutputFormat {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'md' || normalized === 'markdown') return 'md';
  if (normalized === 'json') return 'json';
  if (normalized === 'html') return 'html';
  throw new CliUsageError(`Invalid --format value "${raw}". Expected md, json, or html.`);
}

function parseNonNegativeInt(raw: string, flag: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new CliUsageError(`Invalid ${flag} value "${raw}". Expected a non-negative integer.`);
  }
  return Number.parseInt(raw.trim(), 10);
}

function takeValue(args: readonly string[], index: number, flag: string): { value: string; nextIndex: number } {
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new CliUsageError(`Missing value for ${flag}.`);
  }
  return { value, nextIndex: index + 1 };
}

async function writeFileSafe(filePath: string, content: string): Promise<void> {
  const abs = resolve(filePath);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content, 'utf8');
}

function formatComparison(comparison: A11yComparison, format: OutputFormat): string {
  switch (format) {
    case 'json':
      return `${JSON.stringify(comparison, null, 2)}\n`;
    case 'html':
      return renderHtmlReport(comparison);
    case 'md':
      return renderMarkdownReport(comparison);
  }
}

async function handleScan(args: readonly string[]): Promise<number> {
  let url: string | undefined;
  let serveDir: string | undefined;
  let command: string | undefined;
  let routesRaw: string | undefined;
  let themesRaw: string | undefined;
  let viewportsRaw: string | undefined;
  let tagsRaw: string | undefined;
  let baselinePath: string | undefined;
  let failOn: FailOnImpact = 'minor';
  let failOnExpiredWaivers = true;
  let format: OutputFormat = 'md';
  let outPath: string | undefined;
  let reportOutPath: string | undefined;
  let waitUntil: 'load' | 'domcontentloaded' | 'networkidle' = 'load';
  let waitMs = 0;
  let timeoutMs = 30_000;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    } else if (arg === '--url') {
      ({ value: url, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--serve') {
      ({ value: serveDir, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--cmd') {
      ({ value: command, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--routes') {
      ({ value: routesRaw, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--themes') {
      ({ value: themesRaw, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--viewports') {
      ({ value: viewportsRaw, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--tags') {
      ({ value: tagsRaw, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--baseline') {
      ({ value: baselinePath, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--fail-on') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      try {
        failOn = parseFailOn(taken.value);
      } catch (error) {
        throw new CliUsageError(error instanceof Error ? error.message : String(error));
      }
    } else if (arg === '--no-fail-on-expired-waivers') {
      failOnExpiredWaivers = false;
    } else if (arg === '--format') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      format = parseFormat(taken.value);
    } else if (arg === '--out') {
      ({ value: outPath, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--report-out') {
      ({ value: reportOutPath, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--wait-until') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      if (taken.value !== 'load' && taken.value !== 'domcontentloaded' && taken.value !== 'networkidle') {
        throw new CliUsageError(`Invalid --wait-until value "${taken.value}". Expected load, domcontentloaded, or networkidle.`);
      }
      waitUntil = taken.value;
    } else if (arg === '--wait-ms') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      waitMs = parseNonNegativeInt(taken.value, arg);
    } else if (arg === '--timeout-ms') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      timeoutMs = parseNonNegativeInt(taken.value, arg);
    } else {
      throw new CliUsageError(`Unknown argument for scan: ${arg}`);
    }
  }

  if (!url && !serveDir) {
    throw new CliUsageError('scan requires either --url <url> or --serve <dir>.');
  }
  if (url && serveDir) {
    throw new CliUsageError('scan accepts either --url or --serve, not both.');
  }
  if (command && !url) {
    throw new CliUsageError('--cmd requires --url <url>.');
  }

  let routes: string[] | undefined;
  let themes;
  let viewports;
  let tags: string[] | undefined;

  try {
    if (routesRaw !== undefined) {
      routes = routesRaw
        .split(',')
        .map(r => r.trim())
        .filter(Boolean)
        .map(normalizeRoute);
      if (routes.length === 0) {
        throw new CliUsageError('--routes must include at least one route.');
      }
    }
    if (themesRaw !== undefined) {
      themes = parseThemes(themesRaw);
    }
    if (viewportsRaw !== undefined) {
      viewports = parseViewportSpecs(viewportsRaw);
    }
    if (tagsRaw !== undefined) {
      tags = tagsRaw
        .split(',')
        .map(t => t.trim())
        .filter(Boolean);
      if (tags.length === 0) {
        throw new CliUsageError('--tags must include at least one WCAG tag.');
      }
    }
  } catch (error) {
    if (error instanceof CliUsageError) throw error;
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }

  let baseline: A11yBaseline | null = null;
  if (baselinePath) {
    const rawBaseline = await readFile(resolve(baselinePath), 'utf8');
    baseline = parseBaselineJson(rawBaseline);
  }

  const report = await auditUrl({
    url,
    serveDir,
    command,
    routes,
    themes,
    viewports,
    tags,
    waitUntil,
    waitMs,
    timeoutMs,
  });

  if (outPath) {
    await writeFileSafe(outPath, `${JSON.stringify(report, null, 2)}\n`);
  }

  const comparison = compareReports(baseline, report, {
    failOn,
    failOnExpiredWaivers,
  });
  const formatted = formatComparison(comparison, format);

  if (reportOutPath) {
    await writeFileSafe(reportOutPath, formatted);
  } else {
    process.stdout.write(formatted);
  }

  return comparison.passed ? 0 : 1;
}

async function handleCompare(args: readonly string[]): Promise<number> {
  const positionals: string[] = [];
  let failOn: FailOnImpact = 'minor';
  let failOnExpiredWaivers = true;
  let format: OutputFormat = 'md';
  let outPath: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    } else if (arg === '--fail-on') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      try {
        failOn = parseFailOn(taken.value);
      } catch (error) {
        throw new CliUsageError(error instanceof Error ? error.message : String(error));
      }
    } else if (arg === '--no-fail-on-expired-waivers') {
      failOnExpiredWaivers = false;
    } else if (arg === '--format') {
      const taken = takeValue(args, i, arg);
      i = taken.nextIndex;
      format = parseFormat(taken.value);
    } else if (arg === '--out') {
      ({ value: outPath, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg.startsWith('-')) {
      throw new CliUsageError(`Unknown argument for compare: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length !== 2) {
    throw new CliUsageError('compare requires exactly 2 positional arguments: <baseline.json> <current.json>.');
  }

  const [baselineFile, currentFile] = positionals;
  const [rawBaseline, rawCurrent] = await Promise.all([
    readFile(resolve(baselineFile), 'utf8'),
    readFile(resolve(currentFile), 'utf8'),
  ]);

  const baseline = parseBaselineJson(rawBaseline);
  const current = parseReportJson(rawCurrent);
  const comparison = compareReports(baseline, current, {
    failOn,
    failOnExpiredWaivers,
  });
  const formatted = formatComparison(comparison, format);

  if (outPath) {
    await writeFileSafe(outPath, formatted);
  } else {
    process.stdout.write(formatted);
  }

  return comparison.passed ? 0 : 1;
}

async function handleBaseline(args: readonly string[]): Promise<number> {
  const positionals: string[] = [];
  let outPath: string | undefined;
  let reason: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    } else if (arg === '--out') {
      ({ value: outPath, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg === '--reason') {
      ({ value: reason, nextIndex: i } = takeValue(args, i, arg));
    } else if (arg.startsWith('-')) {
      throw new CliUsageError(`Unknown argument for baseline: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  if (positionals.length !== 1) {
    throw new CliUsageError('baseline requires 1 positional argument: <report.json>.');
  }

  const rawReport = await readFile(resolve(positionals[0]), 'utf8');
  const report = parseReportJson(rawReport);
  const baseline = createBaselineFromReport(report, { reason });
  const serialized = `${JSON.stringify(baseline, null, 2)}\n`;

  if (outPath) {
    await writeFileSafe(outPath, serialized);
  } else {
    process.stdout.write(serialized);
  }

  return 0;
}

async function handleDoctor(args: readonly string[]): Promise<number> {
  let asJson = false;
  for (const arg of args) {
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    } else if (arg === '--json') {
      asJson = true;
    } else {
      throw new CliUsageError(`Unknown argument for doctor: ${arg}`);
    }
  }

  const result = await runDoctor();
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(formatDoctorReport(result));
  }
  return result.ok ? 0 : 1;
}

export async function main(argv: readonly string[]): Promise<number> {
  try {
    if (argv.length === 0) {
      process.stderr.write(HELP_TEXT);
      return 2;
    }

    const [command, ...rest] = argv;
    if (command === '--version' || command === '-v') {
      process.stdout.write(`${PACKAGE_VERSION}\n`);
      return 0;
    }
    if (command === '--help' || command === '-h') {
      process.stdout.write(HELP_TEXT);
      return 0;
    }

    switch (command) {
      case 'scan':
        return await handleScan(rest);
      case 'compare':
        return await handleCompare(rest);
      case 'baseline':
        return await handleBaseline(rest);
      case 'doctor':
        return await handleDoctor(rest);
      default:
        throw new CliUsageError(`Unknown command "${command}". Run "a11y-gate --help" for usage.`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof CliUsageError) {
      process.stderr.write(`Error: ${message}\n`);
      return 2;
    }
    process.stderr.write(`Error: ${message}\n`);
    return 1;
  }
}
