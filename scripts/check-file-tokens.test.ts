import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALLOWLISTED_PATHS,
  BYTES_PER_TOKEN,
  checkFiles,
  estimateTokens,
  formatTokenReport,
  MAX_TOKENS,
  runCheckFileTokens,
  shouldCheckFile,
} from "./check-file-tokens";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "check-file-tokens-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("estimateTokens", () => {
  it("divides bytes by four, rounding down", () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(4)).toBe(1);
    expect(estimateTokens(20000)).toBe(5000);
    expect(estimateTokens(20003)).toBe(5000);
    expect(estimateTokens(20004)).toBe(5001);
  });
});

describe("shouldCheckFile", () => {
  it("skips lockfiles, generated snapshots, and binaries", () => {
    expect(shouldCheckFile("package-lock.json")).toBe(false);
    expect(shouldCheckFile("drizzle/meta/0012_snapshot.json")).toBe(false);
    expect(shouldCheckFile("app/logo.png")).toBe(false);
    expect(shouldCheckFile("data.db")).toBe(false);
  });

  it("checks source, tests, and docs", () => {
    expect(shouldCheckFile("app/routes/home.tsx")).toBe(true);
    expect(shouldCheckFile("scripts/seed.ts")).toBe(true);
    expect(shouldCheckFile("app/modules/example/tests/example.test.ts")).toBe(
      true
    );
    expect(shouldCheckFile("README.md")).toBe(true);
  });
});

describe("checkFiles", () => {
  it("allows a file at the 5000-token limit", () => {
    const dir = tempDir();
    const filePath = join(dir, "at-limit.ts");
    writeFileSync(filePath, "a".repeat(MAX_TOKENS * BYTES_PER_TOKEN));

    expect(checkFiles([filePath], { cwd: dir })).toEqual([]);
  });

  it("flags a file over 5000 tokens", () => {
    const dir = tempDir();
    const filePath = join(dir, "too-big.ts");
    const bytes = MAX_TOKENS * BYTES_PER_TOKEN + 4;
    writeFileSync(filePath, "a".repeat(bytes));

    expect(checkFiles([filePath], { cwd: dir })).toEqual([
      { path: "too-big.ts", bytes, tokens: MAX_TOKENS + 1 },
    ]);
  });

  it("skips missing files and lockfiles", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "package-lock.json"),
      "a".repeat(MAX_TOKENS * BYTES_PER_TOKEN + 4)
    );

    expect(checkFiles(["package-lock.json", "gone.ts"], { cwd: dir })).toEqual(
      []
    );
  });

  it("skips files already over the limit until they are split", () => {
    const existing = [...ALLOWLISTED_PATHS].filter((path) => existsSync(path));
    expect(existing.length).toBeGreaterThan(0);
    expect(checkFiles(existing)).toEqual([]);
  });
});

describe("formatTokenReport", () => {
  it("tells the agent how to split the file", () => {
    const report = formatTokenReport([
      { path: "app/routes/home.tsx", bytes: 24000, tokens: 6000 },
    ]);

    expect(report).toContain("error: 1 file over 5000 tokens");
    expect(report).toContain("app/routes/home.tsx  6000 tokens  (24000 bytes)");
    expect(report).toContain(
      "Done when every resulting file is under 5000 tokens"
    );
    expect(report).toContain("app/modules/<name>/");
    expect(report).toContain("app/modules/README.md");
    expect(report).toContain("Move implementation into lib/");
    expect(report).toContain("Split first, then continue the original change");
  });
});

describe("runCheckFileTokens", () => {
  it("returns ok when every file is under the limit", () => {
    const dir = tempDir();
    const filePath = join(dir, "small.ts");
    writeFileSync(filePath, "export const n = 1;\n");

    expect(runCheckFileTokens([filePath], { cwd: dir })).toEqual({ ok: true });
  });

  it("returns a report when a file is over the limit", () => {
    const dir = tempDir();
    const filePath = join(dir, "too-big.ts");
    writeFileSync(filePath, "a".repeat(MAX_TOKENS * BYTES_PER_TOKEN + 4));

    const result = runCheckFileTokens([filePath], { cwd: dir });
    expect(result).toEqual({
      ok: false,
      report: expect.stringMatching(/too-big\.ts[\s\S]*How to split/),
    });
  });
});
