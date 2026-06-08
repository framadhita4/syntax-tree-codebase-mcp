import type { GraphStore } from "../graph/graph-store.js";

/**
 * get_dependencies tool handler
 *
 * Returns all nodes that the given node depends on (outgoing edges).
 * Useful for understanding what a function imports, calls, or uses.
 */
export function getDependencies(nodeId: string, graph: GraphStore): string {
  const node = graph.getNode(nodeId);

  if (!node) {
    return JSON.stringify({
      error: `Node '${nodeId}' not found. Use find_concept to discover node IDs.`,
    });
  }

  const deps = graph.getDependencies(nodeId);

  return JSON.stringify({
    nodeId,
    name: node.name,
    dependencyCount: deps.length,
    dependencies: deps.map(({ edge, node: dep }) => ({
      nodeId: dep.id,
      name: dep.name,
      type: dep.type,
      filePath: dep.filePath,
      startLine: dep.startLine,
      edgeType: edge.type,
      importSpecifier: edge.importSpecifier,
    })),
  });
}
