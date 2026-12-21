import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { A11yReport } from './core/types.js';
import { auditUrl as auditUrlCore, type AuditOptions } from './runner/audit.js';
import {
  formatDoctorReport,
  runDoctor as runDoctorCore,
  type DoctorCheckResult,
  type DoctorOptions,
} from './runner/doctor.js';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packageJsonPath = join(packageRoot, 'package.json');
const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { version: string };

export const PACKAGE_VERSION = packageJson.version;

export function auditUrl(options: AuditOptions): Promise<A11yReport> {
  return auditUrlCore({
    ...options,
    toolVersion: options.toolVersion ?? PACKAGE_VERSION,
  });
}

export function runDoctor(options: DoctorOptions = {}): Promise<DoctorCheckResult> {
  return runDoctorCore({
    ...options,
    resolveFrom: options.resolveFrom ?? packageJsonPath,
  });
}

export * from './core/index.js';
export { formatDoctorReport, type AuditOptions, type DoctorCheckResult, type DoctorOptions };
export {
  startCommandServer,
  startStaticServer,
  waitForUrlReady,
  type StartedServer,
} from './runner/server.js';
