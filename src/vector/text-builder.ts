import type { CodeNode } from "../graph/types.js";

/**
 * Builds a rich, natural-language-friendly text representation of a CodeNode
 * for embedding. Combines the node's semantic metadata and a truncated source
 * excerpt to give the embedding model the best signal.
 */
export function buildEmbeddingText(
  node: CodeNode,
  maxSourceChars = 500,
): string {
  const parts: string[] = [];

  // 1. Type + name (always present)
  parts.push(`${humanizeType(node.type)}: ${node.name}`);

  // 2. JSDoc / docstring if available
  if (node.docstring) {
    parts.push(node.docstring);
  }

  // 3. Parameters (for functions)
  if (node.parameters && node.parameters.length > 0) {
    parts.push(`parameters: ${node.parameters.join(", ")}`);
  }

  // 4. File context
  const fileHint = node.filePath.split("/").slice(-2).join("/");
  parts.push(`file: ${fileHint}`);

  // 5. Truncated source (gives the model code-level signal)
  const trimmedSource = node.sourceCode
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxSourceChars);
  parts.push(trimmedSource);

  return parts.join("\n");
}

function humanizeType(type: CodeNode["type"]): string {
  switch (type) {
    case "function":
      return "function";
    case "arrow_function":
      return "arrow function";
    case "class":
      return "class";
    case "interface":
      return "interface";
    case "type_alias":
      return "type alias";
    case "enum":
      return "enum";
    case "variable":
      return "variable";
    case "export_default":
      return "default export";
    default:
      return type;
  }
}
