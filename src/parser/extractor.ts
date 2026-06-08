import { readFile } from "fs/promises";
import { getParser } from "./tree-sitter-init.js";
import { getPlugin } from "./languages/index.js";
import type { ParsedFile } from "../graph/types.js";

/**
 * Parses a single source file with tree-sitter and extracts all meaningful
 * CodeNodes along with raw import statements and AST containment edges.
 *
 * Delegates AST extraction to the appropriate LanguagePlugin so that
 * this function stays language-agnostic.
 */
export async function parseFile(filePath: string): Promise<ParsedFile> {
  const plugin = getPlugin(filePath);
  if (!plugin) {
    throw new Error(
      `[Extractor] No language plugin registered for: ${filePath}`,
    );
  }

  const source = await readFile(filePath, "utf-8");
  const parser = getParser(filePath);
  const tree = parser.parse(source);
  const root = tree.rootNode;

  const nodes = plugin.extractNodes(root, filePath);
  const imports = plugin.extractImports(root);
  const containmentEdges = plugin.extractContainmentEdges(nodes, filePath);

  return { filePath, nodes, imports, containmentEdges };
}
