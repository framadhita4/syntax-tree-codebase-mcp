/**
 * Language plugin for Rust.
 *
 * Handles: .rs
 *
 * Rust AST node types (tree-sitter-rust):
 *   function_item        → "function"
 *   struct_item          → "struct"
 *   enum_item            → "enum"
 *   trait_item           → "trait"
 *   impl_item            → "impl"  (associated methods extracted as children)
 *   type_alias           → "type_alias"  (via type_item in the grammar)
 *   use_declaration      → RawImport
 */

import type { SyntaxNode } from "tree-sitter";
import { createHash } from "crypto";
// @ts-ignore — tree-sitter-rust ships CJS without named-export types
import Rust from "tree-sitter-rust";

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
// Doc-comment extraction  (/// or /** */ comments above declarations)
// ---------------------------------------------------------------------------

function extractDocstring(node: SyntaxNode): string | undefined {
  // Collect consecutive line_comment siblings that start with ///
  const docLines: string[] = [];
  let sib = node.previousNamedSibling;
  while (sib && sib.type === "line_comment" && sib.text.startsWith("///")) {
    docLines.unshift(sib.text.replace(/^\/\/\/\s?/, "").trim());
    sib = sib.previousNamedSibling;
  }
  // Also accept block_comment /** … */
  if (docLines.length === 0 && sib?.type === "block_comment") {
    return sib.text
      .replace(/^\/\*\*?/, "")
      .replace(/\*\/$/, "")
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean)
      .join(" ");
  }
  return docLines.length > 0 ? docLines.join(" ") : undefined;
}

// ---------------------------------------------------------------------------
// Parameter extraction (fn params)
// ---------------------------------------------------------------------------

function extractParams(params: SyntaxNode | null): string[] {
  if (!params) return [];
  const result: string[] = [];
  for (const child of params.namedChildren) {
    // parameter node has a `pattern` field (the binding) and a `type` field
    // self / &self / &mut self are "self_parameter"
    if (child.type === "self_parameter") {
      result.push("self");
      continue;
    }
    const pattern = child.childForFieldName("pattern");
    if (pattern) {
      result.push(pattern.text.replace(/^mut\s+/, ""));
    }
  }
  return result;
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
// Top-level node extraction
// ---------------------------------------------------------------------------

/**
 * Returns true when the node (or its ancestors up to the source file)
 * includes a `visibility_modifier` that makes it `pub`.
 */
function isPub(node: SyntaxNode): boolean {
  // A declaration_list child node is inside a mod; for top-level items
  // just check whether the node itself starts with a visibility_modifier.
  for (const child of node.children) {
    if (child.type === "visibility_modifier") return true;
    // Stop at the first non-attribute, non-modifier token
    if (
      child.type !== "attribute_item" &&
      child.type !== "inner_attribute_item"
    )
      break;
  }
  return false;
}

function tryExtract(node: SyntaxNode, filePath: string): CodeNode | null {
  const docstring = extractDocstring(node);

  switch (node.type) {
    case "function_item": {
      const nameNode = node.childForFieldName("name");
      if (!nameNode) return null;
      const params = extractParams(node.childForFieldName("parameters"));
      return buildNode(nameNode.text, "function", filePath, node, {
        docstring,
        parameters: params,
        exportedAs: isPub(node) ? nameNode.text : undefined,
      });
    }

    case "struct_item": {
      const nameNode = node.childForFieldName("name");
      if (!nameNode) return null;
      return buildNode(nameNode.text, "struct", filePath, node, {
        docstring,
        exportedAs: isPub(node) ? nameNode.text : undefined,
      });
    }

    case "enum_item": {
      const nameNode = node.childForFieldName("name");
      if (!nameNode) return null;
      return buildNode(nameNode.text, "enum", filePath, node, {
        docstring,
        exportedAs: isPub(node) ? nameNode.text : undefined,
      });
    }

    case "trait_item": {
      const nameNode = node.childForFieldName("name");
      if (!nameNode) return null;
      return buildNode(nameNode.text, "trait", filePath, node, {
        docstring,
        exportedAs: isPub(node) ? nameNode.text : undefined,
      });
    }

    case "type_item": {
      // `type Foo = Bar;`
      const nameNode = node.childForFieldName("name");
      if (!nameNode) return null;
      return buildNode(nameNode.text, "type_alias", filePath, node, {
        docstring,
        exportedAs: isPub(node) ? nameNode.text : undefined,
      });
    }

    case "impl_item": {
      // `impl Foo` or `impl Trait for Foo`
      // Use the type name as the node name so it's searchable
      const typeNode = node.childForFieldName("type");
      if (!typeNode) return null;
      const name = typeNode.text;
      return buildNode(name, "impl", filePath, node, {
        docstring,
      });
    }

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Import (use_declaration) extraction
// ---------------------------------------------------------------------------

/**
 * Converts a tree-sitter-rust `use_declaration` node to RawImport[].
 *
 * Examples:
 *   use std::collections::HashMap;           → source: "std::collections::HashMap"
 *   use crate::utils::{foo, bar};            → source: "crate::utils", specifiers: ["foo","bar"]
 *   use crate::graph::types::CodeNode;       → source: "crate::graph::types::CodeNode"
 */
function extractUseDeclaration(node: SyntaxNode): RawImport[] {
  // The argument field holds the use_tree
  const useTree = node.childForFieldName("argument");
  if (!useTree) return [];
  return flattenUseTree(useTree, "");
}

function flattenUseTree(tree: SyntaxNode, prefix: string): RawImport[] {
  switch (tree.type) {
    case "identifier":
    case "scoped_identifier": {
      // Leaf path segment
      const full = prefix ? `${prefix}::${tree.text}` : tree.text;
      // Split at the last `::` to form source + specifier
      const lastSep = full.lastIndexOf("::");
      const source = lastSep >= 0 ? full.slice(0, lastSep) : full;
      const specifier = lastSep >= 0 ? full.slice(lastSep + 2) : "";
      return [
        {
          source,
          specifiers: specifier ? [specifier] : [],
          isDefault: false,
          isNamespace: false,
        },
      ];
    }

    case "use_as_clause": {
      // `foo as Bar`
      const inner = tree.childForFieldName("path");
      if (!inner) return [];
      const full = prefix ? `${prefix}::${inner.text}` : inner.text;
      const lastSep = full.lastIndexOf("::");
      const source = lastSep >= 0 ? full.slice(0, lastSep) : full;
      const specifier = lastSep >= 0 ? full.slice(lastSep + 2) : full;
      return [
        {
          source,
          specifiers: [specifier],
          isDefault: false,
          isNamespace: false,
        },
      ];
    }

    case "use_wildcard": {
      // `foo::*`
      return [
        { source: prefix, specifiers: [], isDefault: false, isNamespace: true },
      ];
    }

    case "use_list": {
      // `{ a, b, c }`
      const results: RawImport[] = [];
      for (const child of tree.namedChildren) {
        results.push(...flattenUseTree(child, prefix));
      }
      return results;
    }

    case "scoped_use_list": {
      // `foo::{ a, b }`
      const pathNode = tree.childForFieldName("path");
      const listNode = tree.childForFieldName("list");
      const newPrefix = pathNode
        ? prefix
          ? `${prefix}::${pathNode.text}`
          : pathNode.text
        : prefix;
      if (!listNode) return [];
      return flattenUseTree(listNode, newPrefix);
    }

    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Public extraction functions
// ---------------------------------------------------------------------------

function extractNodes(root: SyntaxNode, filePath: string): CodeNode[] {
  const nodes: CodeNode[] = [];

  // Synthetic file node
  const fileNodeId = createHash("sha1")
    .update(`file::${filePath}`)
    .digest("hex")
    .slice(0, 16);
  nodes.push({
    id: fileNodeId,
    name: filePath.split("/").pop() ?? filePath,
    type: "file",
    filePath,
    startLine: 1,
    endLine: root.endPosition.row + 1,
    sourceCode: "",
    isDefaultExport: false,
  });

  for (const child of root.namedChildren) {
    const node = tryExtract(child, filePath);
    if (node) nodes.push(node);
  }
  return nodes;
}

function extractImports(root: SyntaxNode): RawImport[] {
  const imports: RawImport[] = [];
  for (const child of root.namedChildren) {
    if (child.type === "use_declaration") {
      imports.push(...extractUseDeclaration(child));
    }
  }
  return imports;
}

function extractContainmentEdges(
  nodes: CodeNode[],
  _filePath: string,
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];

  const fileNode = nodes.find((n) => n.type === "file");
  if (!fileNode) return edges;

  // impl_item nodes act as structural containers for their methods
  const implNodes = nodes.filter((n) => n.type === "impl");
  const symbolNodes = nodes.filter((n) => n.type !== "file");

  for (const symbol of symbolNodes) {
    const enclosingImpl = implNodes.find(
      (impl) =>
        impl.id !== symbol.id &&
        impl.startLine <= symbol.startLine &&
        impl.endLine >= symbol.endLine,
    );

    edges.push({
      from: enclosingImpl ? enclosingImpl.id : fileNode.id,
      to: symbol.id,
      type: "contains",
    });
  }

  return edges;
}

// ---------------------------------------------------------------------------
// Plugin export
// ---------------------------------------------------------------------------

export const rustPlugin: LanguagePlugin = {
  extensions: [".rs"],

  getLanguage(_filePath: string): object {
    return Rust.language as object;
  },

  extractNodes,
  extractImports,
  extractContainmentEdges,
};
