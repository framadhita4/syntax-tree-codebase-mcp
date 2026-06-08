/**
 * Central language plugin registry.
 *
 * To add a new language:
 *   1. Create `src/parser/languages/<lang>.ts` implementing LanguagePlugin.
 *   2. Import it here and add it to the PLUGINS array.
 *   3. Add the grammar package to package.json (`pnpm add tree-sitter-<lang>`).
 *   4. Add the extensions to `src/config.ts` DEFAULT_EXTENSIONS.
 */

import { extname } from "path";
import type { LanguagePlugin } from "./types.js";
import { typescriptPlugin } from "./typescript.js";
import { rustPlugin } from "./rust.js";

// ── Registry ────────────────────────────────────────────────────────────────

/**
 * All registered language plugins, in priority order.
 * The first plugin whose `extensions` array contains the file extension wins.
 */
const PLUGINS: LanguagePlugin[] = [typescriptPlugin, rustPlugin];

// Build a fast extension → plugin lookup map at module init time
const extensionMap = new Map<string, LanguagePlugin>();
for (const plugin of PLUGINS) {
  for (const ext of plugin.extensions) {
    if (extensionMap.has(ext)) {
      throw new Error(
        `[LanguageRegistry] Duplicate extension "${ext}" registered by multiple plugins`,
      );
    }
    extensionMap.set(ext, plugin);
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns the language plugin for the given file path, or `undefined`
 * if the file extension is not handled by any registered plugin.
 */
export function getPlugin(filePath: string): LanguagePlugin | undefined {
  const ext = extname(filePath).toLowerCase();
  return extensionMap.get(ext);
}

/**
 * Returns every file extension that has a registered plugin.
 * Used by config.ts to populate DEFAULT_EXTENSIONS automatically.
 */
export function allSupportedExtensions(): string[] {
  return Array.from(extensionMap.keys());
}
