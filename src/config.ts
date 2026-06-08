import { join } from "path";

/**
 * Configuration for the syntax-tree-codebase MCP server.
 * Values are resolved from environment variables with sensible defaults.
 */

export interface Config {
  /** Absolute path to the root of the codebase to index */
  targetDir: string;
  /** File extensions to parse (e.g. [".ts", ".tsx", ".js"]) */
  extensions: string[];
  /** Glob patterns to exclude during file walking */
  ignorePatterns: string[];
  /** HuggingFace model ID for embeddings */
  embeddingModel: string;
  /** Directory to store graph.json and LanceDB data */
  dataDir: string;
  /** Maximum number of characters of source code to embed per node */
  maxEmbedChars: number;
}

const DEFAULT_EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".cjs", ".rs"];
const DEFAULT_IGNORE_PATTERNS = [
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.git/**",
  "**/coverage/**",
  "**/.next/**",
  "**/out/**",

  // Rust
  "**/target/**",

  // TypeScript
  "**/*.d.ts",
  "**/*.test.ts",
  "**/*.spec.ts",
  "**/*.test.tsx",
  "**/*.spec.tsx",
];

export function loadConfig(overrides?: Partial<Config>): Config {
  const targetDir =
    overrides?.targetDir ?? process.env["TARGET_DIR"] ?? process.cwd();

  const extensions =
    overrides?.extensions ??
    (process.env["EXTENSIONS"]
      ? process.env["EXTENSIONS"].split(",").map((e) => e.trim())
      : DEFAULT_EXTENSIONS);

  const ignorePatterns =
    overrides?.ignorePatterns ??
    (process.env["IGNORE_PATTERNS"]
      ? process.env["IGNORE_PATTERNS"].split(",").map((p) => p.trim())
      : DEFAULT_IGNORE_PATTERNS);

  const embeddingModel =
    overrides?.embeddingModel ??
    process.env["EMBEDDING_MODEL"] ??
    "Xenova/all-MiniLM-L6-v2";

  const dataDir =
    overrides?.dataDir ??
    process.env["DATA_DIR"] ??
    join(targetDir, ".syntax-tree");

  const maxEmbedChars =
    overrides?.maxEmbedChars ??
    (process.env["MAX_EMBED_CHARS"]
      ? parseInt(process.env["MAX_EMBED_CHARS"], 10)
      : 500);

  return {
    targetDir,
    extensions,
    ignorePatterns,
    embeddingModel,
    dataDir,
    maxEmbedChars,
  };
}
