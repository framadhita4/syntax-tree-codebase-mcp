import { readFile } from "fs/promises";
import { resolve, dirname, join } from "path";
import { existsSync } from "fs";

// ---------------------------------------------------------------------------
// tsconfig path alias support
// ---------------------------------------------------------------------------

interface TsConfigPaths {
  baseUrl?: string;
  paths: Record<string, string[]>;
}

const tsconfigCache = new Map<string, TsConfigPaths | null>();

async function loadTsConfigPaths(
  projectRoot: string,
): Promise<TsConfigPaths | null> {
  if (tsconfigCache.has(projectRoot)) return tsconfigCache.get(projectRoot)!;

  const candidates = [
    join(projectRoot, "tsconfig.json"),
    join(projectRoot, "tsconfig.app.json"),
    join(projectRoot, "tsconfig.base.json"),
  ];

  for (const tsconfigPath of candidates) {
    if (!existsSync(tsconfigPath)) continue;
    try {
      const raw = await readFile(tsconfigPath, "utf-8");
      // Strip JSON comments (tsconfig allows them)
      const cleaned = raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      const parsed = JSON.parse(cleaned);
      const compilerOptions = parsed.compilerOptions ?? {};
      const result: TsConfigPaths = {
        baseUrl: compilerOptions.baseUrl
          ? resolve(dirname(tsconfigPath), compilerOptions.baseUrl)
          : undefined,
        paths: compilerOptions.paths ?? {},
      };
      tsconfigCache.set(projectRoot, result);
      return result;
    } catch {
      // ignore malformed tsconfig
    }
  }

  tsconfigCache.set(projectRoot, null);
  return null;
}

// ---------------------------------------------------------------------------
// File resolution helpers
// ---------------------------------------------------------------------------

const TS_RESOLUTION_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  "/index.ts",
  "/index.tsx",
  "/index.js",
];

const RUST_RESOLUTION_EXTENSIONS = [".rs", "/mod.rs", "/lib.rs", "/main.rs"];

function tryResolveFile(
  candidate: string,
  extensions: string[] = TS_RESOLUTION_EXTENSIONS,
): string | null {
  // Exact path
  if (existsSync(candidate) && !candidate.endsWith("/")) {
    return candidate;
  }
  // Try appending extensions
  for (const ext of extensions) {
    const withExt = candidate + ext;
    if (existsSync(withExt)) return withExt;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type ResolvedPath =
  | { kind: "internal"; absolutePath: string }
  | { kind: "external"; packageName: string };

/**
 * Resolves an import source string to either an internal file path or
 * an external package name.
 *
 * @param importSource - The raw import string (e.g. "@/lib/db", "./utils", "react")
 * @param importingFile - Absolute path of the file containing the import
 * @param projectRoot  - Root of the project (to find tsconfig.json)
 */
export async function resolveImport(
  importSource: string,
  importingFile: string,
  projectRoot: string,
): Promise<ResolvedPath> {
  const importingDir = dirname(importingFile);

  // 1. Relative imports (JS/TS)
  if (importSource.startsWith("./") || importSource.startsWith("../")) {
    // TypeScript ESM projects import with .js extensions (Node16/Bundler moduleResolution),
    // but the actual files on disk are .ts. Strip the JS suffix so tryResolveFile
    // can find the .ts counterpart (e.g. "../graph/types.js" → "../graph/types.ts").
    const stripped = importSource.replace(/\.(js|mjs|cjs)$/, "");
    const base = resolve(importingDir, stripped);
    const resolved = tryResolveFile(base);
    if (resolved) return { kind: "internal", absolutePath: resolved };
    // Could not resolve — still mark as internal to avoid false external
    return { kind: "internal", absolutePath: base };
  }

  // 1b. Rust crate-relative paths (`crate::`, `super::`, `self::`)
  if (
    importSource.startsWith("crate::") ||
    importSource.startsWith("super::") ||
    importSource.startsWith("self::")
  ) {
    // Convert `crate::foo::bar` → `<projectRoot>/src/foo/bar`
    // The Rust convention is that crate root = src/lib.rs or src/main.rs
    let relative = importSource
      .replace(/^crate::/, "")
      .replace(/^self::/, "")
      .replace(/^super::/, "../")
      .replace(/::/g, "/");

    // Try resolving relative to src/ (conventional Rust crate root)
    const srcBase = resolve(projectRoot, "src", relative);
    const fromSrc = tryResolveFile(srcBase, RUST_RESOLUTION_EXTENSIONS);
    if (fromSrc) return { kind: "internal", absolutePath: fromSrc };

    // Try resolving relative to the importing file's directory
    const localBase = resolve(importingDir, relative);
    const fromLocal = tryResolveFile(localBase, RUST_RESOLUTION_EXTENSIONS);
    if (fromLocal) return { kind: "internal", absolutePath: fromLocal };

    // Could not resolve — still internal
    return { kind: "internal", absolutePath: srcBase };
  }

  // 2. Try tsconfig path aliases
  const tsPaths = await loadTsConfigPaths(projectRoot);
  if (tsPaths) {
    // Iterate alias patterns (e.g. "@/*": ["./src/*"])
    for (const [pattern, replacements] of Object.entries(tsPaths.paths)) {
      const prefix = pattern.endsWith("/*") ? pattern.slice(0, -2) : pattern;
      if (importSource === pattern || importSource.startsWith(prefix + "/")) {
        for (const replacement of replacements) {
          const replBase = replacement.endsWith("/*")
            ? replacement.slice(0, -2)
            : replacement;
          const suffix =
            importSource === pattern
              ? ""
              : importSource.slice(prefix.length + 1);
          const base = resolve(
            tsPaths.baseUrl ?? projectRoot,
            replBase,
            suffix,
          );
          const resolved = tryResolveFile(base);
          if (resolved) return { kind: "internal", absolutePath: resolved };
        }
      }
    }

    // 3. baseUrl-relative (non-relative, non-aliased, non-scoped)
    if (tsPaths.baseUrl && !importSource.startsWith("@")) {
      const base = resolve(tsPaths.baseUrl, importSource);
      const resolved = tryResolveFile(base);
      if (resolved) return { kind: "internal", absolutePath: resolved };
    }
  }

  // 4. External package — anything that isn't relative and wasn't resolved
  const packageName = importSource.startsWith("@")
    ? importSource.split("/").slice(0, 2).join("/")
    : importSource.split("/")[0];

  return { kind: "external", packageName: packageName ?? importSource };
}
