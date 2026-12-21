import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export interface DoctorCheckResult {
  ok: boolean;
  node: {
    ok: boolean;
    version: string;
    required: string;
  };
  playwright: {
    ok: boolean;
    version: string | null;
    error?: string;
  };
  chromium: {
    ok: boolean;
    executablePath: string | null;
    exists: boolean;
    error?: string;
  };
  axeCore: {
    ok: boolean;
    version: string | null;
    hasSource: boolean;
    error?: string;
  };
}

export interface DoctorOptions {
  resolveFrom?: string;
}

const REQUIRED_NODE_RANGE = '^22.13.0 || ^24.0.0 || >=26.0.0';

function isNodeSupported(version: string): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  if (major === 22) return minor >= 13;
  if (major === 24) return true;
  return major >= 26;
}

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorCheckResult> {
  const nodeVersion = process.version;
  const nodeOk = isNodeSupported(nodeVersion);
  const resolveAnchor = options.resolveFrom ?? join(process.cwd(), 'package.json');
  const req = createRequire(resolveAnchor);

  let playwrightOk = false;
  let playwrightVersion: string | null = null;
  let playwrightError: string | undefined;

  let chromiumOk = false;
  let executablePath: string | null = null;
  let chromiumExists = false;
  let chromiumError: string | undefined;

  try {
    try {
      const pwPkg = req('playwright/package.json') as { version?: string };
      playwrightVersion = typeof pwPkg.version === 'string' ? pwPkg.version : null;
    } catch {
      playwrightVersion = null;
    }

    const pw = await import('playwright');
    if (pw && pw.chromium) {
      playwrightOk = true;
      try {
        executablePath = pw.chromium.executablePath();
        chromiumExists = Boolean(executablePath && existsSync(executablePath));
        chromiumOk = chromiumExists;
        if (!chromiumExists) {
          chromiumError = 'Chromium binary not found. Run: npx playwright install chromium';
        }
      } catch (error) {
        chromiumError = error instanceof Error ? error.message : String(error);
      }
    } else {
      playwrightError = 'Playwright chromium export is unavailable.';
    }
  } catch (error) {
    playwrightError = error instanceof Error ? error.message : String(error);
    chromiumError = 'Playwright could not be loaded.';
  }

  let axeOk = false;
  let axeVersion: string | null = null;
  let hasSource = false;
  let axeError: string | undefined;

  try {
    const axeModule = (await import('axe-core')) as unknown as {
      default?: { source?: string; version?: string };
      source?: string;
      version?: string;
    };
    const axe = axeModule.default ?? axeModule;
    axeVersion = typeof axe.version === 'string' ? axe.version : null;
    hasSource = typeof axe.source === 'string' && axe.source.length > 0;
    axeOk = Boolean(axeVersion && hasSource);
    if (!axeOk) {
      axeError = 'axe-core source or version is missing.';
    }
  } catch (error) {
    axeError = error instanceof Error ? error.message : String(error);
  }

  return {
    ok: nodeOk && playwrightOk && chromiumOk && axeOk,
    node: {
      ok: nodeOk,
      version: nodeVersion,
      required: REQUIRED_NODE_RANGE,
    },
    playwright: {
      ok: playwrightOk,
      version: playwrightVersion,
      ...(playwrightError ? { error: playwrightError } : {}),
    },
    chromium: {
      ok: chromiumOk,
      executablePath,
      exists: chromiumExists,
      ...(chromiumError ? { error: chromiumError } : {}),
    },
    axeCore: {
      ok: axeOk,
      version: axeVersion,
      hasSource,
      ...(axeError ? { error: axeError } : {}),
    },
  };
}

export function formatDoctorReport(result: DoctorCheckResult): string {
  const icon = (ok: boolean) => (ok ? 'OK' : 'FAIL');
  const lines = [
    `@ihyeon/a11y-gate doctor — ${result.ok ? 'READY' : 'ISSUES FOUND'}`,
    `- [${icon(result.node.ok)}] Node.js: ${result.node.version} (required: ${result.node.required})`,
    `- [${icon(result.playwright.ok)}] Playwright: ${result.playwright.version ?? 'unknown'}${result.playwright.error ? ` (${result.playwright.error})` : ''}`,
    `- [${icon(result.chromium.ok)}] Chromium: ${result.chromium.executablePath ?? 'not found'}${result.chromium.error ? ` (${result.chromium.error})` : ''}`,
    `- [${icon(result.axeCore.ok)}] axe-core: ${result.axeCore.version ?? 'unknown'} (source: ${result.axeCore.hasSource ? 'loaded' : 'missing'})${result.axeCore.error ? ` (${result.axeCore.error})` : ''}`,
  ];
  return `${lines.join('\n')}\n`;
}
