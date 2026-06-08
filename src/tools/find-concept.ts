import type { VectorStore } from "../vector/vector-store.js";

/**
 * find_concept tool handler
 *
 * Performs semantic vector search over all indexed CodeNodes and returns
 * the top matches as entry points for further exploration.
 */
export async function findConcept(
  query: string,
  limit: number,
  vectors: VectorStore,
): Promise<string> {
  const results = await vectors.search(query, limit);

  if (results.length === 0) {
    return JSON.stringify({
      message: "No results found. Make sure the codebase has been indexed.",
      results: [],
    });
  }

  return JSON.stringify({
    query,
    results: results.map((r) => ({
      nodeId: r.nodeId,
      name: r.name,
      type: r.type,
      filePath: r.filePath,
      startLine: r.startLine,
      docstring: r.docstring,
      relevanceScore: r.score.toFixed(3),
    })),
  });
}
