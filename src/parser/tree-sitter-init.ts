/**
 * tree-sitter-init.ts
 *
 * Thin wrapper that maps file paths to configured tree-sitter Parser instances
 * by delegating to the language plugin registry.
 *
 * Do NOT add language-specific logic here — add a new LanguagePlugin instead.
 */

import Parser from "tree-sitter";
import { extname } from "path";
import { getPlugin, allSupportedExtensions } from "./languages/index.js";

// Cache parsers so we only initialise each grammar once per extension
const cache = new Map<string, Parser>();

/**
 * Returns a configured tree-sitter Parser for the given file path.
 * Parsers are cached and reused across calls.
 *
 * Throws if the file extension has no registered language plugin.
 */
export function getParser(filePath: string): Parser {
  const ext = extname(filePath).toLowerCase();

  if (cache.has(ext)) {
    return cache.get(ext)!;
  }

  const plugin = getPlugin(filePath);
  if (!plugin) {
    throw new Error(
      `[tree-sitter] Unsupported file extension: "${ext}". ` +
        `Registered extensions: ${allSupportedExtensions().join(", ")}`,
    );
  }

  const parser = new Parser();
  parser.setLanguage(plugin.getLanguage(filePath) as Parameters<typeof parser.setLanguage>[0]);
  cache.set(ext, parser);
  return parser;
}

/**
 * Returns true if the file extension is handled by any registered language plugin.
 */
export function isSupportedExtension(filePath: string): boolean {
  return getPlugin(filePath) !== undefined;
}
