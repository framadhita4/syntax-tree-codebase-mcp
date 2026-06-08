/**
 * Core data model for the syntax-tree-codebase MCP server.
 * Every parsed entity in the codebase is represented as a CodeNode.
 */

// ---------------------------------------------------------------------------
// Node model
// ---------------------------------------------------------------------------

export type NodeType =
  // JavaScript / TypeScript
  | "function"
  | "arrow_function"
  | "class"
  | "interface"
  | "type_alias"
  | "enum"
  | "variable"
  | "export_default"

  // Rust
  | "struct"
  | "trait"
  | "impl"

  // Structural / synthetic
  | "file"; // Represents the file itself — parent of all top-level declarations

/**
 * A discrete, meaningful entity extracted from a source file via AST parsing.
 */
export interface CodeNode {
  /** Deterministic ID: sha1-like hash of filePath + name + type + startLine */
  id: string;
  /** Identifier name (e.g. "validateUserInput", "UserSchema") */
  name: string;
  /** Semantic category of the declaration */
  type: NodeType;
  /** Absolute path to the source file */
  filePath: string;
  /** 1-indexed line number where the node begins */
  startLine: number;
  /** 1-indexed line number where the node ends */
  endLine: number;
  /** Full source code text of this node */
  sourceCode: string;
  /** JSDoc comment above the node, if present */
  docstring?: string;
  /** Parameter names for functions/arrow functions */
  parameters?: string[];
  /** The name under which this node is exported, if applicable */
  exportedAs?: string;
  /** Whether this node is the default export of its file */
  isDefaultExport: boolean;
}

// ---------------------------------------------------------------------------
// Graph / edge model
// ---------------------------------------------------------------------------

export type EdgeType =
  | "imports" // File A imports a symbol from File B
  | "calls" // Function A calls Function B
  | "uses_type" // Node A references Type/Interface B
  | "extends" // Class A extends Class B
  | "implements" // Class A implements Interface B
  | "contains"; // AST structural: file/class contains a symbol (tree-based RAG)

/**
 * A directed dependency relationship between two CodeNodes.
 */
export interface DependencyEdge {
  /** ID of the consuming node (the one that depends) */
  from: string;
  /** ID of the dependency node */
  to: string;
  /** Nature of the relationship */
  type: EdgeType;
  /** The imported specifier name, if this is an import edge */
  importSpecifier?: string;
}

// ---------------------------------------------------------------------------
// Raw import data (intermediate, used by dependency resolver)
// ---------------------------------------------------------------------------

export interface RawImport {
  /** The raw import path string (e.g. "@/lib/db", "./utils", "react") */
  source: string;
  /** Named specifiers imported (e.g. ["db", "schema"]) */
  specifiers: string[];
  /** True if it's a default import */
  isDefault: boolean;
  /** True if it's a namespace import (import * as X) */
  isNamespace: boolean;
  /** The namespace alias for namespace imports */
  namespaceAlias?: string;
}

// ---------------------------------------------------------------------------
// Parsed file result (output of extractor)
// ---------------------------------------------------------------------------

export interface ParsedFile {
  /** Absolute path of the parsed file */
  filePath: string;
  /** All CodeNodes extracted from this file */
  nodes: CodeNode[];
  /** Raw import statements parsed from the file */
  imports: RawImport[];
  /** AST structural containment edges (file→symbol, class→method) */
  containmentEdges: DependencyEdge[];
}

// ---------------------------------------------------------------------------
// Serialized graph (for disk persistence)
// ---------------------------------------------------------------------------

export interface SerializedGraph {
  version: number;
  indexedAt: string; // ISO 8601
  nodes: CodeNode[];
  edges: DependencyEdge[];
}
