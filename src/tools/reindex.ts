import { resolve } from "path";
import { loadConfig } from "../config.js";
import { runFullIndex, type IndexResult } from "../indexer/indexer.js";
import type { GraphStore } from "../graph/graph-store.js";
import type { VectorStore } from "../vector/vector-store.js";

/**
 * reindex tool handler
 *
 * Triggers a full re-index of the codebase. Useful when the agent detects
 * that files have changed since the last index was built.
 */
export async function reindex(
  targetDir: string | undefined,
  graph: GraphStore,
  vectors: VectorStore,
): Promise<string> {
  try {
    const config = loadConfig(
      targetDir ? { targetDir: resolve(targetDir) } : undefined,
    );

    const result: IndexResult = await runFullIndex(config, graph, vectors);

    return JSON.stringify({
      success: true,
      filesIndexed: result.filesIndexed,
      nodesExtracted: result.nodesExtracted,
      edgesCreated: result.edgesCreated,
      timeMs: result.timeMs,
      message: `Indexed ${result.nodesExtracted} nodes from ${result.filesIndexed} files in ${(result.timeMs / 1000).toFixed(1)}s`,
    });
  } catch (err) {
    return JSON.stringify({
      success: false,
      error: (err as Error).message,
    });
  }
}
