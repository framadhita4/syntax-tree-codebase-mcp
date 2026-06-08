import type { SyntaxNode } from "tree-sitter";
import type { CodeNode, DependencyEdge, RawImport } from "../../graph/types.js";

/**
 * Contract that every language plugin must satisfy.
 *
 * Adding a new language means:
 *   1. Create `src/parser/languages/<lang>.ts` implementing this interface.
 *   2. Register it in `src/parser/languages/index.ts`.
 *   3. Add the grammar package to package.json.
 *   4. Add the file extensions to config.ts DEFAULT_EXTENSIONS.
 */
export interface LanguagePlugin {
  /**
   * File extensions handled by this plugin (e.g. [".rs"]).
   * Each extension maps to exactly one plugin.
   */
  extensions: readonly string[];

  /**
   * Returns the tree-sitter Language object for the given file path.
   * Plugins that handle multiple grammars (e.g. TypeScript vs TSX)
   * can inspect the path to choose the right grammar.
   */
  getLanguage(filePath: string): object;

  /**
   * Extracts CodeNodes (functions, classes, structs, etc.) from the
   * root AST node of a single parsed file.
   */
  extractNodes(root: SyntaxNode, filePath: string): CodeNode[];

  /**
   * Extracts raw import/use statements from the root AST node so that
   * the dependency resolver can build edges between files.
   */
  extractImports(root: SyntaxNode): RawImport[];

  /**
   * Extracts AST structural containment edges from already-extracted nodes.
   * Produces "contains" edges: file→symbol, class→method, etc.
   * These enable tree-based (structural) graph RAG alongside semantic search.
   */
  extractContainmentEdges(
    nodes: CodeNode[],
    filePath: string,
  ): DependencyEdge[];
}
