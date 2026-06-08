import { mkdir } from "fs/promises";
import type { CodeNode, NodeType } from "../graph/types.js";
import { embed } from "./embedder.js";
import { buildEmbeddingText } from "./text-builder.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SearchResult {
  nodeId: string;
  name: string;
  type: NodeType;
  docstring?: string;
  filePath: string;
  startLine: number;
  score: number;
}

interface VectorRecord extends Record<string, unknown> {
  id: string;
  name: string;
  type: string;
  filePath: string;
  startLine: number;
  docstring: string;
  vector: number[];
}

// ---------------------------------------------------------------------------
// VectorStore
// ---------------------------------------------------------------------------

/**
 * LanceDB-backed vector store for semantic search over CodeNodes.
 */
export class VectorStore {
  private db: unknown = null;
  private table: unknown = null;
  private embeddingModel: string = "Xenova/all-MiniLM-L6-v2";
  private maxSourceChars: number = 500;

  async init(
    dataDir: string,
    embeddingModel: string,
    maxSourceChars = 500,
  ): Promise<void> {
    this.embeddingModel = embeddingModel;
    this.maxSourceChars = maxSourceChars;

    await mkdir(dataDir, { recursive: true });

    // Dynamic import to handle ESM interop
    const lancedb = await import("@lancedb/lancedb");
    this.db = await lancedb.connect(dataDir);
  }

  /**
   * (Re)indexes all nodes. Drops the existing table and creates a new one.
   */
  async indexNodes(
    nodes: CodeNode[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    if (!this.db) throw new Error("VectorStore not initialized");

    const records: VectorRecord[] = [];

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const text = buildEmbeddingText(node, this.maxSourceChars);
      const vector = await embed(text, this.embeddingModel);

      records.push({
        id: node.id,
        name: node.name,
        type: node.type,
        filePath: node.filePath,
        startLine: node.startLine,
        docstring: node.docstring ?? "",
        vector,
      });

      onProgress?.(i + 1, nodes.length);
    }

    if (records.length === 0) return;

    const lancedb = await import("@lancedb/lancedb");
    const db = this.db as Awaited<ReturnType<typeof lancedb.connect>>;

    // Check if table exists
    const tableNames = await db.tableNames();
    if (tableNames.includes("code_nodes")) {
      await db.dropTable("code_nodes");
    }

    this.table = await db.createTable("code_nodes", records);
  }

  /**
   * Performs a semantic vector search and returns ranked results.
   */
  async search(query: string, limit = 10): Promise<SearchResult[]> {
    if (!this.db) throw new Error("VectorStore not initialized");

    // Try to open the table (may not exist if not yet indexed)
    if (!this.table) {
      try {
        const lancedb = await import("@lancedb/lancedb");
        const db = this.db as Awaited<ReturnType<typeof lancedb.connect>>;
        const tableNames = await db.tableNames();
        if (!tableNames.includes("code_nodes")) return [];
        this.table = await db.openTable("code_nodes");
      } catch {
        return [];
      }
    }

    const queryVector = await embed(query, this.embeddingModel);

    type Table = {
      vectorSearch: (v: number[]) => {
        limit: (n: number) => {
          toArray: () => Promise<(VectorRecord & { _distance: number })[]>;
        };
      };
    };

    const results = await (this.table as Table)
      .vectorSearch(queryVector)
      .limit(limit)
      .toArray();

    return results.map((r) => ({
      nodeId: r.id,
      name: r.name,
      type: r.type as NodeType,
      docstring: r.docstring || undefined,
      filePath: r.filePath,
      startLine: r.startLine,
      // Convert distance to similarity score (cosine distance → similarity)
      score: Math.max(0, 1 - r._distance),
    }));
  }

  /** Drops and recreates the vector table (full wipe). */
  async clear(): Promise<void> {
    if (!this.db) return;
    try {
      const lancedb = await import("@lancedb/lancedb");
      const db = this.db as Awaited<ReturnType<typeof lancedb.connect>>;
      const tableNames = await db.tableNames();
      if (tableNames.includes("code_nodes")) {
        await db.dropTable("code_nodes");
      }
      this.table = null;
    } catch (err) {
      console.warn("[VectorStore] Failed to clear table:", err);
    }
  }
}
