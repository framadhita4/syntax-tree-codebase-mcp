import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { dirname } from "path";
import type { CodeNode, DependencyEdge, SerializedGraph } from "./types.js";

// ---------------------------------------------------------------------------
// GraphStore
// ---------------------------------------------------------------------------

/**
 * In-memory graph of all CodeNodes and DependencyEdges, with fast bidirectional
 * adjacency maps for dependency and caller lookups.
 *
 * Can be serialized to / deserialized from disk as JSON.
 */
export class GraphStore {
  private nodes = new Map<string, CodeNode>();
  private outEdges = new Map<string, DependencyEdge[]>(); // node → dependencies
  private inEdges = new Map<string, DependencyEdge[]>(); // node → callers/consumers

  // --------------------------------------------------------------------------
  // Mutation
  // --------------------------------------------------------------------------

  addNode(node: CodeNode): void {
    this.nodes.set(node.id, node);
  }

  addEdge(edge: DependencyEdge): void {
    if (!this.outEdges.has(edge.from)) this.outEdges.set(edge.from, []);
    if (!this.inEdges.has(edge.to)) this.inEdges.set(edge.to, []);
    this.outEdges.get(edge.from)!.push(edge);
    this.inEdges.get(edge.to)!.push(edge);
  }

  /** Removes all nodes and edges — call before re-indexing. */
  clear(): void {
    this.nodes.clear();
    this.outEdges.clear();
    this.inEdges.clear();
  }

  // --------------------------------------------------------------------------
  // Queries
  // --------------------------------------------------------------------------

  getNode(id: string): CodeNode | undefined {
    return this.nodes.get(id);
  }

  /** Returns all CodeNodes in the graph. */
  getAllNodes(): CodeNode[] {
    return Array.from(this.nodes.values());
  }

  /** Returns nodes whose files match the given absolute path. */
  getNodesByFile(filePath: string): CodeNode[] {
    return Array.from(this.nodes.values()).filter(
      (n) => n.filePath === filePath,
    );
  }

  /** Case-insensitive name lookup. */
  findByName(name: string): CodeNode[] {
    const lower = name.toLowerCase();
    return Array.from(this.nodes.values()).filter((n) =>
      n.name.toLowerCase().includes(lower),
    );
  }

  /** Returns all nodes that the given node depends on (outgoing edges). */
  getDependencies(
    nodeId: string,
  ): Array<{ edge: DependencyEdge; node: CodeNode }> {
    const edges = this.outEdges.get(nodeId) ?? [];
    return edges
      .map((edge) => {
        const node = this.nodes.get(edge.to);
        return node ? { edge, node } : null;
      })
      .filter((x): x is { edge: DependencyEdge; node: CodeNode } => x !== null);
  }

  /** Returns all nodes that depend on the given node (incoming edges — callers). */
  getCallers(nodeId: string): Array<{ edge: DependencyEdge; node: CodeNode }> {
    const edges = this.inEdges.get(nodeId) ?? [];
    return edges
      .map((edge) => {
        const node = this.nodes.get(edge.from);
        return node ? { edge, node } : null;
      })
      .filter((x): x is { edge: DependencyEdge; node: CodeNode } => x !== null);
  }

  /**
   * Returns all nodes structurally contained by the given node (via "contains" edges).
   * Use this for tree-based RAG: given a file or class node, get all its children.
   */
  getContained(
    nodeId: string,
  ): Array<{ edge: DependencyEdge; node: CodeNode }> {
    const edges = (this.outEdges.get(nodeId) ?? []).filter(
      (e) => e.type === "contains",
    );
    return edges
      .map((edge) => {
        const node = this.nodes.get(edge.to);
        return node ? { edge, node } : null;
      })
      .filter((x): x is { edge: DependencyEdge; node: CodeNode } => x !== null);
  }

  /** Summary statistics */
  stats(): { nodeCount: number; edgeCount: number } {
    let edgeCount = 0;
    for (const edges of this.outEdges.values()) edgeCount += edges.length;
    return { nodeCount: this.nodes.size, edgeCount };
  }

  // --------------------------------------------------------------------------
  // Persistence
  // --------------------------------------------------------------------------

  async serialize(filePath: string): Promise<void> {
    const allEdges: DependencyEdge[] = [];
    for (const edges of this.outEdges.values()) allEdges.push(...edges);

    const graph: SerializedGraph = {
      version: 1,
      indexedAt: new Date().toISOString(),
      nodes: Array.from(this.nodes.values()),
      edges: allEdges,
    };

    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(graph, null, 2), "utf-8");
  }

  async deserialize(filePath: string): Promise<boolean> {
    if (!existsSync(filePath)) return false;

    try {
      const raw = await readFile(filePath, "utf-8");
      const graph: SerializedGraph = JSON.parse(raw);

      this.clear();

      for (const node of graph.nodes) this.addNode(node);
      for (const edge of graph.edges) this.addEdge(edge);

      return true;
    } catch (err) {
      console.warn(
        `[GraphStore] Failed to deserialize graph from ${filePath}:`,
        err,
      );
      return false;
    }
  }
}
