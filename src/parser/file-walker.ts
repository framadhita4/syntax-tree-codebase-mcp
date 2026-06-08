import fg from "fast-glob";
import { resolve } from "path";
import type { Config } from "../config.js";

/**
 * Recursively walks the target directory and returns absolute paths of
 * all source files matching the configured extensions.
 */
export async function walkFiles(config: Config): Promise<string[]> {
  const { targetDir, extensions, ignorePatterns } = config;

  // Build glob patterns for each extension
  const patterns = extensions.map((ext) => `**/*${ext}`);

  const relativePaths = await fg(patterns, {
    cwd: targetDir,
    ignore: ignorePatterns,
    absolute: false,
    onlyFiles: true,
    followSymbolicLinks: false,
    dot: false,
  });

  // Sort for deterministic ordering
  relativePaths.sort();

  return relativePaths.map((p) => resolve(targetDir, p));
}
