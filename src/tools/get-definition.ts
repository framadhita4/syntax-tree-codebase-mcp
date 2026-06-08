import type { GraphStore } from "../graph/graph-store.js";

/**
 * get_definition tool handler
 *
 * Retrieves the complete source code and metadata for a specific CodeNode
 * by its node_id. Returns the full, unbroken source code of the declaration.
 */
export function getDefinition(nodeId: string, graph: GraphStore): string {
  const node = graph.getNode(nodeId);

  if (!node) {
    return JSON.stringify({
      error: `Node '${nodeId}' not found. Use find_concept to discover node IDs.`,
    });
  }

  return JSON.stringify({
    nodeId: node.id,
    name: node.name,
    type: node.type,
    filePath: node.filePath,
    startLine: node.startLine,
    endLine: node.endLine,
    isDefaultExport: node.isDefaultExport,
    exportedAs: node.exportedAs,
    docstring: node.docstring,
    parameters: node.parameters,
    sourceCode: node.sourceCode,
  });
}
