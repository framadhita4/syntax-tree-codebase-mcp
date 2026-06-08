/**
 * Language plugin for TypeScript, TSX, and JavaScript.
 *
 * Handles: .ts .mts .cts .tsx .js .mjs .cjs
 */

import type { SyntaxNode } from "tree-sitter";
import { createHash } from "crypto";
import { extname } from "path";
// @ts-ignore — tree-sitter-typescript ships CJS without named-export types
import TypeScriptLanguages from "tree-sitter-typescript";
// @ts-ignore — tree-sitter-javascript ships CJS without named-export types
import JavaScript from "tree-sitter-javascript";

const { typescript, tsx } = TypeScriptLanguages;

import type {
  CodeNode,
  NodeType,
  RawImport,
  DependencyEdge,
} from "../../graph/types.js";
import type { LanguagePlugin } from "./types.js";

// ---------------------------------------------------------------------------
// Node ID generation
// ---------------------------------------------------------------------------

function makeNodeId(
  filePath: string,
  name: string,
  type: NodeType,
  startLine: number,
): string {
  return createHash("sha1")
    .update(`${filePath}::${name}::${type}::${startLine}`)
    .digest("hex")
    .slice(0, 16);
}

// ---------------------------------------------------------------------------
// JSDoc extraction
// ---------------------------------------------------------------------------

function extractDocstring(node: SyntaxNode): string | undefined {
  const sibling = node.previousNamedSibling;
  if (!sibling) return undefined;
  if (
    sibling.type === "comment" &&
    sibling.text.trimStart().startsWith("/**")
  ) {
    return sibling.text
      .replace(/^\/\*\*/, "")
      .replace(/\*\/$/, "")
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean)
      .join(" ");
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Parameter extraction
// ---------------------------------------------------------------------------

function extractParams(formalParams: SyntaxNode | null): string[] {
  if (!formalParams) return [];
  const params: string[] = [];
  for (const child of formalParams.namedChildren) {
    const nameNode =
      child.childForFieldName("pattern") ??
      child.childForFieldName("name") ??
      (child.type === "identifier" ? child : null);
    if (nameNode) {
      params.push(nameNode.text.replace(/\?$/, ""));
    }
  }
  return params;
}

// ---------------------------------------------------------------------------
// CodeNode builder
// ---------------------------------------------------------------------------

function buildNode(
  name: string,
  type: NodeType,
  filePath: string,
  node: SyntaxNode,
  extras: Partial<
    Pick<
      CodeNode,
      "docstring" | "parameters" | "exportedAs" | "isDefaultExport"
    >
  > = {},
): CodeNode {
  const startLine = node.startPosition.row + 1;
  const endLine = node.endPosition.row + 1;
  return {
    id: makeNodeId(filePath, name, type, startLine),
    name,
    type,
    filePath,
    startLine,
    endLine,
    sourceCode: node.text,
    isDefaultExport: false,
    ...extras,
  };
}

// ---------------------------------------------------------------------------
// Single AST node → CodeNode
// ---------------------------------------------------------------------------

function extractFromNode(
  node: SyntaxNode,
  filePath: string,
  isExported: boolean,
  isDefault: boolean,
  previousNode?: SyntaxNode,
): CodeNode | null {
  const docstring = extractDocstring(previousNode ?? node);

  if (node.type === "function_declaration") {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return null;
    const params = extractParams(node.childForFieldName("parameters"));
    return buildNode(nameNode.text, "function", filePath, node, {
      docstring,
      parameters: params,
      isDefaultExport: isDefault,
      exportedAs: isExported ? nameNode.text : undefined,
    });
  }

  if (node.type === "class_declaration") {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return null;
    return buildNode(nameNode.text, "class", filePath, node, {
      docstring,
      isDefaultExport: isDefault,
      exportedAs: isExported ? nameNode.text : undefined,
    });
  }

  if (node.type === "interface_declaration") {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return null;
    return buildNode(nameNode.text, "interface", filePath, node, {
      docstring,
      isDefaultExport: isDefault,
      exportedAs: isExported ? nameNode.text : undefined,
    });
  }

  if (node.type === "type_alias_declaration") {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return null;
    return buildNode(nameNode.text, "type_alias", filePath, node, {
      docstring,
      isDefaultExport: isDefault,
      exportedAs: isExported ? nameNode.text : undefined,
    });
  }

  if (node.type === "enum_declaration") {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return null;
    return buildNode(nameNode.text, "enum", filePath, node, {
      docstring,
      isDefaultExport: isDefault,
      exportedAs: isExported ? nameNode.text : undefined,
    });
  }

  if (
    node.type === "lexical_declaration" ||
    node.type === "variable_declaration"
  ) {
    for (const decl of node.namedChildren) {
      if (decl.type !== "variable_declarator") continue;
      const nameNode = decl.childForFieldName("name");
      const value = decl.childForFieldName("value");
      if (!nameNode || !value) continue;
      if (
        value.type === "arrow_function" ||
        value.type === "function_expression"
      ) {
        const params = extractParams(value.childForFieldName("parameters"));
        return buildNode(nameNode.text, "arrow_function", filePath, node, {
          docstring,
          parameters: params,
          isDefaultExport: isDefault,
          exportedAs: isExported ? nameNode.text : undefined,
        });
      }
    }
    return null;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Import extraction
// ---------------------------------------------------------------------------

function extractImports(root: SyntaxNode): RawImport[] {
  const imports: RawImport[] = [];

  for (const child of root.namedChildren) {
    if (child.type !== "import_statement") continue;

    const sourceNode = child.childForFieldName("source");
    if (!sourceNode) continue;
    const source = sourceNode.text.replace(/^['"]|['"]$/g, "");

    const importClause = child.namedChildren.find(
      (c) => c.type === "import_clause",
    );
    const specifiers: string[] = [];
    let isDefault = false;
    let isNamespace = false;
    let namespaceAlias: string | undefined;

    if (importClause) {
      for (const c of importClause.namedChildren) {
        if (c.type === "identifier") {
          isDefault = true;
          specifiers.push(c.text);
        } else if (c.type === "namespace_import") {
          isNamespace = true;
          const alias = c.namedChildren.find((n) => n.type === "identifier");
          if (alias) namespaceAlias = alias.text;
        } else if (c.type === "named_imports") {
          for (const spec of c.namedChildren) {
            if (spec.type === "import_specifier") {
              const nameNode = spec.childForFieldName("name");
              if (nameNode) specifiers.push(nameNode.text);
            }
          }
        }
      }
    }

    imports.push({
      source,
      specifiers,
      isDefault,
      isNamespace,
      namespaceAlias,
    });
  }

  return imports;
}

// ---------------------------------------------------------------------------
// Plugin implementation
// ---------------------------------------------------------------------------

function extractNodes(root: SyntaxNode, filePath: string): CodeNode[] {
  const nodes: CodeNode[] = [];

  // Synthetic file node — represents the file itself as a graph vertex.
  // Its ID is derived from the file path so it is stable across re-indexes.
  const fileNodeId = createHash("sha1")
    .update(`file::${filePath}`)
    .digest("hex")
    .slice(0, 16);
  const fileNode: CodeNode = {
    id: fileNodeId,
    name: filePath.split("/").pop() ?? filePath,
    type: "file",
    filePath,
    startLine: 1,
    endLine: root.endPosition.row + 1,
    sourceCode: "", // intentionally empty — the file itself is too large to embed
    isDefaultExport: false,
  };
  nodes.push(fileNode);

  const children = root.namedChildren;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const prev = i > 0 ? children[i - 1] : undefined;

    const direct = extractFromNode(child, filePath, false, false, prev);
    if (direct) {
      nodes.push(direct);
      continue;
    }

    if (child.type === "export_statement") {
      const isDefault = child.namedChildren.some(
        (c) => c.type === "default" || child.text.startsWith("export default"),
      );
      for (const inner of child.namedChildren) {
        const extracted = extractFromNode(
          inner,
          filePath,
          true,
          isDefault,
          prev,
        );
        if (extracted) {
          nodes.push(extracted);
          break;
        }
      }
    }
  }

  return nodes;
}

// ---------------------------------------------------------------------------
// Containment edges (tree-structural / AST edges for graph RAG)
// ---------------------------------------------------------------------------

/**
 * Builds "contains" edges:
 *  - file node → every top-level symbol
 *  - class node → any symbol whose line range is fully inside the class's range
 *    (captures methods extracted at top level that live inside a class body)
 */
function extractContainmentEdges(
  nodes: CodeNode[],
  _filePath: string,
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];

  const fileNode = nodes.find((n) => n.type === "file");
  if (!fileNode) return edges;

  const classNodes = nodes.filter((n) => n.type === "class");
  const symbolNodes = nodes.filter((n) => n.type !== "file");

  for (const symbol of symbolNodes) {
    // Determine the most specific container: prefer a class that fully encloses
    // the symbol over the file node.
    const enclosingClass = classNodes.find(
      (cls) =>
        cls.id !== symbol.id &&
        cls.startLine <= symbol.startLine &&
        cls.endLine >= symbol.endLine,
    );

    edges.push({
      from: enclosingClass ? enclosingClass.id : fileNode.id,
      to: symbol.id,
      type: "contains",
    });
  }

  return edges;
}

// ---------------------------------------------------------------------------
// Plugin implementation
// ---------------------------------------------------------------------------

export const typescriptPlugin: LanguagePlugin = {
  extensions: [".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs"],

  getLanguage(filePath: string): object {
    const ext = extname(filePath).toLowerCase();
    if (ext === ".tsx") return tsx;
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return JavaScript;
    // .ts, .mts, .cts
    return typescript;
  },

  extractNodes,
  extractImports,
  extractContainmentEdges,
};
