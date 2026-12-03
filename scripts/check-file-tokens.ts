import { closeSync, openSync, readSync, statSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_TOKENS = 5000;
export const BYTES_PER_TOKEN = 4;

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".zip",
  ".gz",
  ".wasm",
  ".mp4",
  ".webm",
]);

// Files already over the limit. Delete a path from this set when that file is split.
export const ALLOWLISTED_PATHS = new Set([
  "app/lib/refunds.server.test.ts",
  "app/lib/refunds.server.ts",
  "app/modules/instructor-analytics/lib/instructor-analytics.ts",
  "app/modules/instructor-analytics/tests/instructor-analytics.test.ts",
  "app/routes/courses.$slug.lessons.$lessonId.tsx",
  "app/routes/courses.$slug.tsx",
  "app/routes/instructor.$courseId.lessons.$lessonId.quiz.tsx",
  "app/routes/instructor.$courseId.tsx",
  "app/routes/instructor.analytics.tsx",
  "request-logger/agents.test.ts",
  "request-logger/agents.ts",
  "request-logger/proxy.ts",
  "request-logger/README.md",
  "request-logger/render.ts",
  "scripts/seed.ts",
]);

const SKIP_PATH_PATTERNS = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)bun\.lockb?$/,
  /(^|\/)skills-lock\.json$/,
  /(^|\/)drizzle\/meta\/.*_snapshot\.json$/,
  /(^|\/)node_modules\//,
  /(^|\/)build\//,
  /(^|\/)\.react-router\//,
  /\.db(-journal|-wal|-shm)?$/,
];

export type TokenViolation = {
  path: string;
  bytes: number;
  tokens: number;
};

export function estimateTokens(byteLength: number): number {
  return Math.floor(byteLength / BYTES_PER_TOKEN);
}

export function shouldCheckFile(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  if (SKIP_PATH_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return false;
  }
  if (BINARY_EXTENSIONS.has(extname(normalized).toLowerCase())) {
    return false;
  }
  return true;
}

function byteLengthOfFile(filePath: string): number | undefined {
  try {
    const stats = statSync(filePath);
    if (!stats.isFile()) return undefined;
    return stats.size;
  } catch {
    return undefined;
  }
}

function isBinaryFile(filePath: string): boolean {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(8000);
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } finally {
    closeSync(fd);
  }
}

function displayPath(filePath: string, cwd: string): string {
  const absolute = resolve(cwd, filePath);
  const fromCwd = relative(cwd, absolute);
  if (fromCwd === "" || fromCwd.startsWith("..")) {
    return filePath;
  }
  return fromCwd.replaceAll("\\", "/");
}

export function checkFiles(
  filePaths: string[],
  options: { cwd?: string; maxTokens?: number } = {}
): TokenViolation[] {
  const cwd = options.cwd ?? process.cwd();
  const maxTokens = options.maxTokens ?? MAX_TOKENS;
  const violations: TokenViolation[] = [];

  for (const filePath of filePaths) {
    if (!shouldCheckFile(filePath)) continue;

    const displayed = displayPath(filePath, cwd);
    if (ALLOWLISTED_PATHS.has(displayed)) continue;

    const absolute = resolve(cwd, filePath);
    const bytes = byteLengthOfFile(absolute);
    if (bytes === undefined) continue;
    if (isBinaryFile(absolute)) continue;

    const tokens = estimateTokens(bytes);
    if (tokens > maxTokens) {
      violations.push({
        path: displayed,
        bytes,
        tokens,
      });
    }
  }

  return violations;
}

export function formatTokenReport(
  violations: TokenViolation[],
  maxTokens: number = MAX_TOKENS
): string {
  const noun = violations.length === 1 ? "file" : "files";
  const lines = [
    `error: ${violations.length} ${noun} over ${maxTokens} tokens (bytes / ${BYTES_PER_TOKEN}).`,
    "",
    ...violations.map(
      (violation) =>
        `  ${violation.path}  ${violation.tokens} tokens  (${violation.bytes} bytes)`
    ),
    "",
    `Limit is ${maxTokens}. Split each file before committing. Done when every resulting file is under ${maxTokens} tokens.`,
    "",
    "How to split",
    "",
    "1. Find the seams. Group code that changes together. Put each group behind a small interface.",
    "2. Route files: move domain rules and queries into app/modules/<name>/ with a small entry point. The route stays a thin loader, action, and component. See app/modules/README.md.",
    "3. Module files: keep the public entry point small. Move implementation into lib/ files that the entry point owns.",
    "4. Tests: split by behaviour. Put shared setup in tests/ fixtures. Test through the module's entry points, not internals.",
    "5. Docs and scripts: split by sequence or by branch so each file has one job.",
    "",
    "If deleting the new file would only add imports at the call site, it is not a real split. Do not add more code to the oversized file. Split first, then continue the original change.",
  ];
  return lines.join("\n");
}

export function runCheckFileTokens(
  filePaths: string[],
  options: { cwd?: string; maxTokens?: number } = {}
): { ok: true } | { ok: false; report: string } {
  const maxTokens = options.maxTokens ?? MAX_TOKENS;
  const violations = checkFiles(filePaths, options);
  if (violations.length === 0) {
    return { ok: true };
  }
  return { ok: false, report: formatTokenReport(violations, maxTokens) };
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return fileURLToPath(import.meta.url) === resolve(entry);
}

if (isExecutedDirectly()) {
  const result = runCheckFileTokens(process.argv.slice(2));
  if (!result.ok) {
    console.error(result.report);
    process.exit(1);
  }
}
