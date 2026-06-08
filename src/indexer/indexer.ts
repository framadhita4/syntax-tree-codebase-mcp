import { join, resolve } from "path";
import { loadConfig, type Config } from "../config.js";
import { walkFiles } from "../parser/file-walker.js";
import { parseFile } from "../parser/extractor.js";
import { buildDependencyEdges } from "../graph/dependency-resolver.js";
import { GraphStore } from "../graph/graph-store.js";
import { VectorStore } from "../vector/vector-store.js";
import type { ParsedFile } from "../graph/types.js";

// ---------------------------------------------------------------------------
// Index result
// ---------------------------------------------------------------------------

export interface IndexResult {
  filesIndexed: number;
  nodesExtracted: number;
  edgesCreated: number;
  timeMs: number;
}

// ---------------------------------------------------------------------------
// Main indexer function
// ---------------------------------------------------------------------------

/**
 * Runs a full indexing pipeline:
 *   1. Walk files
 *   2. Parse each file with tree-sitter
 *   3. Resolve dependencies and build the graph
 *   4. Serialize graph to disk
 *   5. Embed all nodes and store in LanceDB
 *
 * @param config   - Configuration (uses loadConfig() if omitted)
 * @param graph    - GraphStore instance to populate
 * @param vectors  - VectorStore instance to populate
 */
export async function runFullIndex(
  config: Config,
  graph: GraphStore,
  vectors: VectorStore,
): Promise<IndexResult> {
  const startTime = Date.now();

  const targetDir = resolve(config.targetDir);
  const graphPath = join(config.dataDir, "graph.json");
  const vectorDir = join(config.dataDir, "lancedb");

  console.log(`[Indexer] Target directory: ${targetDir}`);
  console.log(`[Indexer] Data directory  : ${config.dataDir}`);

  // ── Step 1: Walk files ─────────────────────────────────────────────────
  console.log("[Indexer] Walking files...");
  const filePaths = await walkFiles(config);
  console.log(`[Indexer] Found ${filePaths.length} source files`);

  if (filePaths.length === 0) {
    console.warn(
      "[Indexer] No files found. Check TARGET_DIR and EXTENSIONS settings.",
    );
    return {
      filesIndexed: 0,
      nodesExtracted: 0,
      edgesCreated: 0,
      timeMs: Date.now() - startTime,
    };
  }

  // ── Step 2: Parse all files ────────────────────────────────────────────
  console.log("[Indexer] Parsing files...");
  const parsedFiles: ParsedFile[] = [];
  let parseErrors = 0;

  for (const filePath of filePaths) {
    try {
      const parsed = await parseFile(filePath);
      parsedFiles.push(parsed);
    } catch (err) {
      parseErrors++;
      if (parseErrors <= 5) {
        console.warn(
          `[Indexer] Parse error in ${filePath}:`,
          (err as Error).message,
        );
      }
    }
  }

  if (parseErrors > 5) {
    console.warn(`[Indexer] ... and ${parseErrors - 5} more parse errors`);
  }

  // ── Step 3: Build dependency graph ────────────────────────────────────
  console.log("[Indexer] Resolving dependencies...");
  const edges = await buildDependencyEdges(parsedFiles, targetDir);

  // ── Step 4: Populate and persist graph ───────────────────────────────
  graph.clear();

  let totalNodes = 0;
  for (const pf of parsedFiles) {
    for (const node of pf.nodes) {
      graph.addNode(node);
      totalNodes++;
    }
  }
  // Add import/call/type edges from dependency resolver
  for (const edge of edges) {
    graph.addEdge(edge);
  }
  // Add AST structural containment edges from each parsed file
  for (const pf of parsedFiles) {
    for (const edge of pf.containmentEdges) {
      graph.addEdge(edge);
    }
  }

  const totalEdges =
    edges.length +
    parsedFiles.reduce((sum, pf) => sum + pf.containmentEdges.length, 0);
  console.log(
    `[Indexer] Graph: ${totalNodes} nodes, ${totalEdges} edges (${edges.length} import/call + ${totalEdges - edges.length} containment)`,
  );
  console.log("[Indexer] Saving graph to disk...");
  await graph.serialize(graphPath);

  // ── Step 5: Embed and index in vector store ───────────────────────────
  const allNodes = graph.getAllNodes();
  if (allNodes.length > 0) {
    console.log(`[Indexer] Initializing vector store...`);
    await vectors.init(vectorDir, config.embeddingModel, config.maxEmbedChars);

    console.log(
      `[Indexer] Embedding ${allNodes.length} nodes (this may take a while on first run)...`,
    );
    await vectors.indexNodes(allNodes, (done, total) => {
      if (done % 50 === 0 || done === total) {
        process.stderr.write(`\r[Indexer] Embedding: ${done}/${total}`);
      }
    });
    process.stderr.write("\n");
  }

  const timeMs = Date.now() - startTime;
  console.log(`[Indexer] Done in ${(timeMs / 1000).toFixed(1)}s`);

  return {
    filesIndexed: parsedFiles.length,
    nodesExtracted: totalNodes,
    edgesCreated: graph.stats().edgeCount,
    timeMs,
  };
}

// ---------------------------------------------------------------------------
// CLI entry point (npm run index)
// ---------------------------------------------------------------------------

// Check if this module is the entry point
const isMain =
  process.argv[1]?.endsWith("indexer.ts") ||
  process.argv[1]?.endsWith("indexer.js");

if (isMain) {
  const config = loadConfig();
  const graph = new GraphStore();
  const vectors = new VectorStore();

  runFullIndex(config, graph, vectors)
    .then((result) => {
      console.log("\n── Index Summary ──────────────────────────────");
      console.log(`  Files indexed  : ${result.filesIndexed}`);
      console.log(`  Nodes extracted: ${result.nodesExtracted}`);
      console.log(`  Edges created  : ${result.edgesCreated}`);
      console.log(`  Time elapsed   : ${(result.timeMs / 1000).toFixed(1)}s`);
    })
    .catch((err) => {
      console.error("[Indexer] Fatal error:", err);
      process.exit(1);
    });
}
