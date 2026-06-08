import type { GraphStore } from "../graph/graph-store.js";
import type { VectorStore } from "../vector/vector-store.js";
import type { CodeNode } from "../graph/types.js";

/**
 * get_context tool handler
 *
 * Graph-augmented RAG for code understanding. Given a natural-language query:
 *  1. Performs semantic search to find seed nodes (entry points)
 *  2. For each seed, walks the graph to gather structural context:
 *     - Direct dependencies (what it calls/imports)
 *     - Callers (what uses it)
 *     - Contained symbols (what the file/class holds, tree-based)
 *  3. Returns a rich context window with all gathered nodes, de-duplicated
 *     and annotated with how they were discovered.
 *
 * This combines semantic (vector) + relational (import/call) + structural
 * (AST containment) context — essential for accurate code Q&A and editing.
 */
export async function getContext(
  query: string,
  seedLimit: number,
  depth: number,
  vectors: VectorStore,
  graph: GraphStore,
): Promise<string> {
  // ── Step 1: Semantic seed search ─────────────────────────────────────
  const seeds = await vectors.search(query, seedLimit);

  if (seeds.length === 0) {
    return JSON.stringify({
      message: "No results found. Make sure the codebase has been indexed.",
      context: [],
    });
  }

  // ── Step 2: Graph walk from each seed ────────────────────────────────
  // Track each node in the context window along with how it was found
  interface ContextEntry {
    node: CodeNode;
    discoveredVia: string; // e.g. "semantic", "dependency of X", "caller of Y", "contained in Z"
    score?: number;
  }

  const seen = new Map<string, ContextEntry>();

  function addToContext(node: CodeNode, via: string, score?: number) {
    if (!seen.has(node.id)) {
      seen.set(node.id, { node, discoveredVia: via, score });
    }
  }

  // Add semantic seeds first
  for (const seed of seeds) {
    const node = graph.getNode(seed.nodeId);
    if (node) {
      addToContext(node, "semantic_search", seed.score);
    }
  }

  // Walk the graph for each seed up to `depth` hops
  const toExpand = [...seeds.map((s) => s.nodeId)];

  for (let hop = 0; hop < depth; hop++) {
    const nextExpand: string[] = [];

    for (const nodeId of toExpand) {
      const node = graph.getNode(nodeId);
      if (!node) continue;
      const label = `${node.type} ${node.name}`;

      // Dependencies (what this node calls/imports)
      for (const { node: dep, edge } of graph.getDependencies(nodeId)) {
        if (edge.type !== "contains") {
          // Don't traverse up containment edges as dependencies — that's structural
          addToContext(dep, `dependency of "${label}" (${edge.type})`);
          if (!seen.has(dep.id)) nextExpand.push(dep.id);
        }
      }

      // Callers (what uses this node)
      for (const { node: caller, edge } of graph.getCallers(nodeId)) {
        if (edge.type !== "contains") {
          addToContext(caller, `caller of "${label}" (${edge.type})`);
          if (!seen.has(caller.id)) nextExpand.push(caller.id);
        }
      }

      // Structural: siblings in the same file/class (contained by the same parent)
      // Find this node's parent via inEdges with type "contains"
      const inEdges = graph
        .getCallers(nodeId)
        .filter((e) => e.edge.type === "contains");
      for (const { node: parent } of inEdges) {
        // Add sibling symbols (other things contained by the same parent)
        for (const { node: sibling } of graph.getContained(parent.id)) {
          if (sibling.type !== "file") {
            addToContext(
              sibling,
              `co-located in "${parent.name}" (${parent.type})`,
            );
          }
        }
      }
    }

    toExpand.length = 0;
    toExpand.push(...nextExpand);
    if (toExpand.length === 0) break;
  }

  // ── Step 3: Format the context window ────────────────────────────────
  const contextItems = Array.from(seen.values());

  // Sort: semantic seeds first, then by discovery order
  contextItems.sort((a, b) => {
    if (a.score !== undefined && b.score === undefined) return -1;
    if (a.score === undefined && b.score !== undefined) return 1;
    if (a.score !== undefined && b.score !== undefined)
      return b.score - a.score;
    return 0;
  });

  return JSON.stringify({
    query,
    contextNodeCount: contextItems.length,
    seedCount: seeds.length,
    graphHopsApplied: depth,
    context: contextItems.map(({ node, discoveredVia, score }) => ({
      nodeId: node.id,
      name: node.name,
      type: node.type,
      filePath: node.filePath,
      startLine: node.startLine,
      endLine: node.endLine,
      docstring: node.docstring,
      discoveredVia,
      relevanceScore: score !== undefined ? score.toFixed(3) : undefined,
      sourceCode:
        node.type === "file"
          ? undefined // skip raw file nodes — too large
          : node.sourceCode,
    })),
  });
}
