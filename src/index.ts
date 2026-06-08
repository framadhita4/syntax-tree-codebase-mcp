#!/usr/bin/env node
import { join, resolve } from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { loadConfig, type Config } from "./config.js";
import { GraphStore } from "./graph/graph-store.js";
import { VectorStore } from "./vector/vector-store.js";
import { findConcept } from "./tools/find-concept.js";
import { getDefinition } from "./tools/get-definition.js";
import { getDependencies } from "./tools/get-dependencies.js";
import { getCallers } from "./tools/get-callers.js";
import { getContext } from "./tools/get-context.js";
import { reindex } from "./tools/reindex.js";

interface ProjectStore {
  graph: GraphStore;
  vectors: VectorStore;
  config: Config;
}

// Redirect console.log and console.warn to console.error to avoid corrupting MCP stdio transport
console.log = console.error;
console.warn = console.error;

const storeCache = new Map<string, ProjectStore>();

async function getProjectStore(
  requestedTargetDir?: string,
): Promise<ProjectStore> {
  const targetDir = resolve(
    requestedTargetDir ?? process.env["TARGET_DIR"] ?? process.cwd(),
  );

  let store = storeCache.get(targetDir);
  if (store) {
    return store;
  }

  const config = loadConfig({ targetDir });
  const graphPath = join(config.dataDir, "graph.json");
  const vectorDir = join(config.dataDir, "lancedb");

  const graph = new GraphStore();
  const vectors = new VectorStore();

  try {
    const graphLoaded = await graph.deserialize(graphPath);
    if (graphLoaded) {
      console.error(
        `[MCP] Loaded existing index for ${targetDir}: ${graph.stats().nodeCount} nodes`,
      );
      await vectors.init(
        vectorDir,
        config.embeddingModel,
        config.maxEmbedChars,
      );
    } else {
      console.error(
        `[MCP] No existing index found for ${targetDir}. Call 'reindex' to build the index.`,
      );
      await vectors.init(
        vectorDir,
        config.embeddingModel,
        config.maxEmbedChars,
      );
    }
  } catch (err) {
    console.error(
      `[MCP] Failed to initialize store for ${targetDir}:`,
      err instanceof Error ? err.message : err,
    );
    await vectors.init(vectorDir, config.embeddingModel, config.maxEmbedChars);
  }

  store = { graph, vectors, config };
  storeCache.set(targetDir, store);
  return store;
}

async function main() {
  // ---------------------------------------------------------------------------
  // MCP Server setup
  // ---------------------------------------------------------------------------

  const server = new McpServer({
    name: "syntax-tree-codebase",
    version: "0.1.0",
  });

  // ── Tool: find_concept ─────────────────────────────────────────────────
  server.registerTool(
    "find_concept",
    {
      description:
        "Semantic search over the indexed codebase. Use natural language to find relevant functions, classes, interfaces, or type aliases as entry points for deeper exploration.",
      inputSchema: {
        query: z
          .string()
          .describe(
            "Natural language description of what you are looking for. Examples: 'user authentication logic', 'database connection', 'form validation'",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("Maximum number of results to return (default: 10)"),
        target_dir: z
          .string()
          .optional()
          .describe(
            "The project directory to query. Defaults to the current workspace.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit, target_dir }) => {
      const { vectors, graph } = await getProjectStore(target_dir);
      if (graph.stats().nodeCount === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No index found for the codebase at: ${target_dir ?? process.cwd()}.\nPlease run 'reindex' with target_dir set to this path to generate the index.`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: await findConcept(query, limit ?? 10, vectors),
          },
        ],
      };
    },
  );

  // ── Tool: get_definition ───────────────────────────────────────────────
  server.registerTool(
    "get_definition",
    {
      description:
        "Retrieves the complete, untruncated source code and metadata for a specific code node by its ID. Use this after find_concept to read the exact implementation.",
      inputSchema: {
        node_id: z
          .string()
          .describe("The node ID returned by find_concept or get_dependencies"),
        target_dir: z
          .string()
          .optional()
          .describe(
            "The project directory. Defaults to the current workspace.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ node_id, target_dir }) => {
      const { graph } = await getProjectStore(target_dir);
      return {
        content: [{ type: "text", text: getDefinition(node_id, graph) }],
      };
    },
  );

  // ── Tool: get_dependencies ─────────────────────────────────────────────
  server.registerTool(
    "get_dependencies",
    {
      description:
        "Returns all code nodes that the given node depends on (imports, calls, or uses). Use this to understand what a function requires to work.",
      inputSchema: {
        node_id: z
          .string()
          .describe("The node ID to inspect for outgoing dependencies"),
        target_dir: z
          .string()
          .optional()
          .describe(
            "The project directory. Defaults to the current workspace.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ node_id, target_dir }) => {
      const { graph } = await getProjectStore(target_dir);
      return {
        content: [{ type: "text", text: getDependencies(node_id, graph) }],
      };
    },
  );

  // ── Tool: get_callers ──────────────────────────────────────────────────
  server.registerTool(
    "get_callers",
    {
      description:
        "Returns all code nodes that call or import the given node (reverse lookup). Critical for refactoring impact analysis — tells you what will break if you change this node.",
      inputSchema: {
        node_id: z
          .string()
          .describe("The node ID to find callers/consumers of"),
        target_dir: z
          .string()
          .optional()
          .describe(
            "The project directory. Defaults to the current workspace.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ node_id, target_dir }) => {
      const { graph } = await getProjectStore(target_dir);
      return {
        content: [{ type: "text", text: getCallers(node_id, graph) }],
      };
    },
  );

  // ── Tool: reindex ──────────────────────────────────────────────────────
  server.registerTool(
    "reindex",
    {
      description:
        "Triggers a full re-index of the codebase. Use this when you know files have been added, changed, or deleted since the last index.",
      inputSchema: {
        target_dir: z
          .string()
          .optional()
          .describe(
            "Override the directory to index. Defaults to the server's configured TARGET_DIR.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false, // Rebuilds index, doesn't touch source
        idempotentHint: true,
      },
    },
    async ({ target_dir }) => {
      const { graph, vectors } = await getProjectStore(target_dir);
      return {
        content: [
          {
            type: "text",
            text: await reindex(target_dir, graph, vectors),
          },
        ],
      };
    },
  );

  // ── Tool: get_context ─────────────────────────────────────────────────
  server.registerTool(
    "get_context",
    {
      description:
        "Graph-augmented RAG for code understanding. Finds semantically relevant code, then walks the import/call graph and AST containment tree to gather a rich, multi-hop context window. Returns seed nodes (from semantic search) PLUS their dependencies, callers, and co-located siblings. Use this instead of find_concept when you need deep, interconnected context for complex questions.",
      inputSchema: {
        query: z
          .string()
          .describe(
            "Natural language description of what you need context for. Examples: 'how does the vector store embed nodes', 'graph edge resolution logic'",
          ),
        seed_limit: z
          .number()
          .int()
          .min(1)
          .max(20)
          .default(5)
          .describe(
            "Number of semantic seed nodes to start the graph walk from (default: 5)",
          ),
        depth: z
          .number()
          .int()
          .min(0)
          .max(3)
          .default(1)
          .describe(
            "How many hops to walk the graph from each seed node (0 = seeds only, 1 = direct neighbors, 2 = 2-hop, default: 1)",
          ),
        target_dir: z
          .string()
          .optional()
          .describe(
            "The project directory. Defaults to the current workspace.",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, seed_limit, depth, target_dir }) => {
      const { vectors, graph } = await getProjectStore(target_dir);
      if (graph.stats().nodeCount === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No index found for the codebase at: ${target_dir ?? process.cwd()}.\nPlease run 'reindex' with target_dir set to this path to generate the index.`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: await getContext(
              query,
              seed_limit ?? 5,
              depth ?? 1,
              vectors,
              graph,
            ),
          },
        ],
      };
    },
  );

  // ---------------------------------------------------------------------------
  // Start server
  // ---------------------------------------------------------------------------

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error(`[MCP] syntax-tree-codebase server running dynamically`);
}

main().catch((err) => {
  console.error("[MCP] Fatal startup error:", err);
  process.exit(1);
});
