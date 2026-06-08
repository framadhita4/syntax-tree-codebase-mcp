import type { GraphStore } from "../graph/graph-store.js";

/**
 * get_callers tool handler
 *
 * Returns all nodes that call or import the given node (incoming edges).
 * Crucial for refactoring impact analysis — tells you what breaks if you
 * change the target node.
 */
export function getCallers(nodeId: string, graph: GraphStore): string {
  const node = graph.getNode(nodeId);

  if (!node) {
    return JSON.stringify({
      error: `Node '${nodeId}' not found. Use find_concept to discover node IDs.`,
    });
  }

  const callers = graph.getCallers(nodeId);

  return JSON.stringify({
    nodeId,
    name: node.name,
    callerCount: callers.length,
    callers: callers.map(({ edge, node: caller }) => ({
      nodeId: caller.id,
      name: caller.name,
      type: caller.type,
      filePath: caller.filePath,
      startLine: caller.startLine,
      edgeType: edge.type,
      importSpecifier: edge.importSpecifier,
    })),
  });
}
