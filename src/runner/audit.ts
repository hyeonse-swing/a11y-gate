import { comparisonPath, localSelectors, reportUrl } from '../core/privacy.js';
import {
  fingerprintViolation,
  normalizeImpact,
  normalizeRoute,
  parseThemes,
  parseViewportSpecs,
} from '../core/compare.js';
import {
  DEFAULT_TAGS,
  DEFAULT_THEMES,
  DEFAULT_VIEWPORTS,
  REPORT_SCHEMA_VERSION,
  type A11yImpact,
  type A11yReport,
  type A11yScanTarget,
  type A11yViolation,
  type ThemeMode,
  type ViewportSpec,
} from '../core/types.js';
import { startCommandServer, startStaticServer, type StartedServer } from './server.js';

export interface AuditOptions {
  url?: string;
  serveDir?: string;
  command?: string;
  commandCwd?: string;
  commandTimeoutMs?: number;
  routes?: readonly string[];
  themes?: readonly ThemeMode[];
  viewports?: readonly ViewportSpec[];
  tags?: readonly string[];
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle';
  waitMs?: number;
  timeoutMs?: number;
  toolVersion?: string;
}

interface RawAxeNode {
  target?: unknown[];
  locator?: string;
  html?: string;
  failureSummary?: string;
  impact?: string | null;
}

interface RawAxeViolation {
  id: string;
  impact?: string | null;
  description?: string;
  help?: string;
  helpUrl?: string;
  tags?: string[];
  nodes: RawAxeNode[];
}

interface RawAxeResults {
  violations: RawAxeViolation[];
  passes: Array<{ id: string }>;
  incomplete: Array<{ id: string }>;
  inapplicable: Array<{ id: string }>;
}

function flattenTarget(rawTarget: unknown[] | undefined): string[] {
  if (!Array.isArray(rawTarget)) return [];
  const out: string[] = [];
  for (const item of rawTarget) {
    if (typeof item === 'string') {
      out.push(item);
    } else if (Array.isArray(item)) {
      out.push(item.map(part => String(part)).join(' >>> '));
    } else if (item && typeof item === 'object') {
      out.push(JSON.stringify(item));
    } else if (item !== undefined && item !== null) {
      out.push(String(item));
    }
  }
  return out;
}

async function loadAxeCore(): Promise<{ source: string; version: string }> {
  const axeModule = (await import('axe-core')) as unknown as {
    default?: { source?: string; version?: string };
    source?: string;
    version?: string;
  };
  const axe = axeModule.default ?? axeModule;
  if (typeof axe.source !== 'string' || axe.source.length === 0) {
    throw new Error('Failed to load axe-core browser source.');
  }
  return {
    source: axe.source,
    version: typeof axe.version === 'string' ? axe.version : 'unknown',
  };
}

export async function auditUrl(options: AuditOptions & { toolVersion: string }): Promise<A11yReport> {
  if (options.url && options.serveDir) {
    throw new Error('Specify either "url" or "serveDir", not both.');
  }
  if (!options.url && !options.serveDir) {
    throw new Error('Either "url" or "serveDir" is required.');
  }
  if (options.command && !options.url) {
    throw new Error('"command" requires "url" to know which URL to wait for and audit.');
  }

  const themes = options.themes && options.themes.length > 0 ? parseThemes(options.themes) : [...DEFAULT_THEMES];
  const viewports: ViewportSpec[] =
    options.viewports && options.viewports.length > 0
      ? [...options.viewports]
      : parseViewportSpecs(Object.keys(DEFAULT_VIEWPORTS));
  const tags =
    options.tags && options.tags.length > 0
      ? options.tags.map(t => t.trim()).filter(Boolean)
      : [...DEFAULT_TAGS];
  if (tags.length === 0) {
    throw new Error('At least one WCAG tag is required.');
  }

  const waitUntil = options.waitUntil ?? 'load';
  const waitMs = options.waitMs ?? 0;
  const timeoutMs = options.timeoutMs ?? 30_000;

  let managedServer: StartedServer | null = null;
  let origin: string;
  let routes: string[];

  if (options.serveDir) {
    managedServer = await startStaticServer(options.serveDir);
    origin = managedServer.origin;
    routes =
      options.routes && options.routes.length > 0
        ? Array.from(new Set(options.routes.map(normalizeRoute)))
        : ['/'];
  } else {
    const parsedUrl = new URL(options.url!);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Unsupported URL protocol "${parsedUrl.protocol}". Expected http: or https:.`);
    }
    origin = parsedUrl.origin;
    const defaultRoute = `${parsedUrl.pathname || '/'}${parsedUrl.search}`;
    routes =
      options.routes && options.routes.length > 0
        ? Array.from(new Set(options.routes.map(normalizeRoute)))
        : [defaultRoute];

    if (options.command) {
      managedServer = await startCommandServer(options.command, options.url!, {
        cwd: options.commandCwd,
        timeoutMs: options.commandTimeoutMs ?? 30_000,
      });
    }
  }

  let browser: import('playwright').Browser | null = null;
  try {
    if (new Set(routes.map(comparisonPath)).size !== routes.length) {
      throw new Error('Routes collapse to the same private report path. Scan each variant separately.');
    }
    const [{ chromium }, axeCore] = await Promise.all([import('playwright'), loadAxeCore()]);
    browser = await chromium.launch({ headless: true });
    const browserVersion = browser.version();

    const targets: A11yScanTarget[] = [];
    const violations: A11yViolation[] = [];

    for (const theme of themes) {
      for (const viewport of viewports) {
        const context = await browser.newContext({
          colorScheme: theme,
          viewport: { width: viewport.width, height: viewport.height },
        });
        try {
          const page = await context.newPage();
          for (const navigationRoute of routes) {
            const route = comparisonPath(navigationRoute);
            const targetUrl = new URL(navigationRoute, origin).toString();
            const startedAt = Date.now();
            const response = await page.goto(targetUrl, { waitUntil, timeout: timeoutMs });
            if (response && !response.ok()) {
              throw new Error(`Cannot scan route "${route}" because navigation returned HTTP ${response.status()}.`);
            }
            if (waitMs > 0) {
              await page.waitForTimeout(waitMs);
            }
            await page.addScriptTag({ content: axeCore.source });
            const rawResults = (await page.evaluate(async (runTags: string[]) => {
              const w = globalThis as unknown as {
                axe?: {
                  run: (
                    context: unknown,
                    options: { runOnly: { type: 'tag'; values: string[] } },
                  ) => Promise<RawAxeResults>;
                };
              };
              if (!w.axe) {
                throw new Error('axe-core failed to initialize in page context.');
              }
              const findings = await w.axe.run((globalThis as unknown as { document: unknown }).document, {
                runOnly: { type: 'tag', values: runTags },
              });
              for (const rule of findings.violations) {
                for (const node of rule.nodes) {
                  const [selector] = node.target ?? [];
                  if (typeof selector !== 'string' || node.target?.length !== 1) continue;
                  try {
                    // Structural positions locate the element without exposing IDs, classes or attributes.
                    let el = document.querySelector(selector);
                    const path: string[] = [];
                    while (el?.parentElement) {
                      path.unshift(':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')');
                      el = el.parentElement;
                    }
                    if (el === document.documentElement) node.locator = [':root', ...path].join(' > ');
                  } catch { /* axe can also produce non-CSS locators for frames and shadow roots */ }
                }
              }
              return findings;
            }, [...tags])) as RawAxeResults;

            let routeViolationCount = 0;
            for (const rule of rawResults.violations) {
              const ruleTags = Array.isArray(rule.tags) ? rule.tags.map(String) : [];
              const nodes = Array.isArray(rule.nodes) && rule.nodes.length > 0 ? rule.nodes : [{}];
              for (const node of nodes) {
                const rawTarget = flattenTarget(node.target);
                // Preserve matching for existing baselines, never serialize page-controlled selectors.
                const target = node.locator ? [node.locator] : rawTarget.map(() => '[element]');
                const impact = normalizeImpact(node.impact ?? rule.impact);
                const fingerprint = fingerprintViolation({
                  route: navigationRoute,
                  theme,
                  viewport: viewport.name,
                  ruleId: rule.id,
                  target: rawTarget,
                });
                violations.push({
                  fingerprint,
                  route,
                  theme,
                  viewport: viewport.name,
                  ruleId: rule.id,
                  impact,
                  description: rule.description ?? '',
                  help: rule.help ?? '',
                  helpUrl: rule.helpUrl ?? '',
                  tags: ruleTags,
                  target,
                  htmlSnippet: '',
                  failureSummary: rule.help ?? '',
                });
                localSelectors.set(violations[violations.length - 1]!, rawTarget);
                routeViolationCount += 1;
              }
            }

            const incompleteRuleIds = new Set(rawResults.incomplete.map(rule => rule.id));
            const evaluatedRules = [...new Set(
              [...rawResults.passes, ...rawResults.violations, ...rawResults.inapplicable]
                .map(rule => rule.id)
                .filter(id => !incompleteRuleIds.has(id)),
            )].sort();
            targets.push({
              route,
              url: reportUrl(targetUrl),
              theme,
              viewport: viewport.name,
              width: viewport.width,
              height: viewport.height,
              evaluatedRules,
              violationCount: routeViolationCount,
              passesCount: Array.isArray(rawResults.passes) ? rawResults.passes.length : 0,
              incompleteCount: Array.isArray(rawResults.incomplete) ? rawResults.incomplete.length : 0,
              durationMs: Date.now() - startedAt,
            });
          }
        } finally {
          await context.close();
        }
      }
    }

    const byImpact: Record<A11yImpact, number> = {
      critical: 0,
      serious: 0,
      moderate: 0,
      minor: 0,
      unknown: 0,
    };
    const byTheme: Record<ThemeMode, number> = {
      light: 0,
      dark: 0,
    };
    for (const v of violations) {
      byImpact[v.impact] += 1;
      byTheme[v.theme] += 1;
    }

    return {
      schemaVersion: REPORT_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      toolVersion: options.toolVersion,
      origin,
      routes: routes.map(comparisonPath),
      themes,
      viewports,
      tags,
      axeVersion: axeCore.version,
      browserVersion,
      targets,
      summary: {
        totalTargets: targets.length,
        totalViolations: violations.length,
        byImpact,
        byTheme,
      },
      violations,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (managedServer) {
      await managedServer.close().catch(() => {});
    }
  }
}
