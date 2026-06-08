import type { CodeNode, DependencyEdge, ParsedFile } from "./types.js";
import { resolveImport } from "./path-resolver.js";

// ---------------------------------------------------------------------------
// Build dependency edges from parsed file data
// ---------------------------------------------------------------------------

/**
 * Given all parsed files and the project root, builds DependencyEdge[]
 * connecting CodeNodes that import from one another.
 *
 * Strategy:
 *  - For each file's raw imports, resolve the import path to a file.
 *  - Find matching CodeNodes in the target file by specifier name.
 *  - Create an "imports" edge from every node in the importing file
 *    to the matched target node (coarse-grained: file-level coupling).
 *  - Also create "calls" edges where an imported function name appears
 *    in the consuming node's source code.
 */
export async function buildDependencyEdges(
  parsedFiles: ParsedFile[],
  projectRoot: string,
): Promise<DependencyEdge[]> {
  // Index nodes by file path for fast lookup
  const nodesByFile = new Map<string, CodeNode[]>();
  for (const pf of parsedFiles) {
    nodesByFile.set(pf.filePath, pf.nodes);
  }

  // Index nodes by name within a file: filePath → name → CodeNode
  const nodeByName = new Map<string, Map<string, CodeNode>>();
  for (const [filePath, nodes] of nodesByFile) {
    const nameMap = new Map<string, CodeNode>();
    for (const node of nodes) {
      nameMap.set(node.name, node);
    }
    nodeByName.set(filePath, nameMap);
  }

  const edges: DependencyEdge[] = [];
  const seen = new Set<string>();

  function addEdge(edge: DependencyEdge) {
    const key = `${edge.from}:${edge.to}:${edge.type}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push(edge);
    }
  }

  for (const parsedFile of parsedFiles) {
    const importingNodes = parsedFile.nodes;
    if (importingNodes.length === 0) continue;

    for (const rawImport of parsedFile.imports) {
      // Resolve the import source → file path
      const resolved = await resolveImport(
        rawImport.source,
        parsedFile.filePath,
        projectRoot,
      );

      if (resolved.kind === "external") {
        // Don't create internal edges for npm packages
        continue;
      }

      const targetNodes = nodesByFile.get(resolved.absolutePath);
      if (!targetNodes || targetNodes.length === 0) continue;

      const targetNameMap = nodeByName.get(resolved.absolutePath)!;

      // For each specifier, find the matching CodeNode in the target file
      for (const specifier of rawImport.specifiers) {
        const targetNode = targetNameMap.get(specifier);
        if (!targetNode) continue;

        // Edge type — detect "calls" vs "uses_type" based on target node type
        const edgeType: DependencyEdge["type"] =
          targetNode.type === "interface" || targetNode.type === "type_alias"
            ? "uses_type"
            : "imports";

        // Create edges from every node in the importing file that uses the specifier
        for (const importingNode of importingNodes) {
          // Heuristic: if the specifier name appears in the node's source, it "calls" / "uses"
          if (importingNode.sourceCode.includes(specifier)) {
            const refinedType: DependencyEdge["type"] =
              edgeType === "imports" &&
              importingNode.type !== "interface" &&
              importingNode.type !== "type_alias"
                ? "calls"
                : edgeType;

            addEdge({
              from: importingNode.id,
              to: targetNode.id,
              type: refinedType,
              importSpecifier: specifier,
            });
          }
        }
      }

      // Default imports — link to the default export of the target file
      if (rawImport.isDefault) {
        const defaultNode = targetNodes.find((n) => n.isDefaultExport);
        if (defaultNode) {
          for (const importingNode of importingNodes) {
            addEdge({
              from: importingNode.id,
              to: defaultNode.id,
              type: "imports",
            });
          }
        }
      }
    }
  }

  return edges;
}
