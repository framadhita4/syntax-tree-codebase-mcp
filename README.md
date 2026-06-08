# syntax-tree-codebase-mcp

> An MCP server that gives AI orchestration agents **exact, structural understanding** of any codebase — powered by Tree-sitter AST parsing, a dependency graph, and local semantic vector search.

Instead of relying on naive text-chunking (semantic RAG), this server uses **Tree-sitter** to parse source files at the syntax level. Every function, class, interface, type alias, enum, and other top-level declaration becomes a discrete, semantically complete `CodeNode`. Cross-file dependencies are traced and stored as a navigable graph. AI agents can then _walk_ the codebase with surgical precision.

**Currently supported languages:** TypeScript, TSX, JavaScript (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`). The architecture is designed to be extensible — adding a new language requires a Tree-sitter grammar and a language-specific extractor.

---

## Why this exists

Standard RAG splits code at arbitrary token boundaries, breaking function bodies mid-line and losing context. This matters enormously in mature codebases where a single entry point touches many layers. For example, in a TypeScript stack:

```
API Route → tRPC Router → Service → Repository → Prisma Schema → DB
```

This server gives an agent the ability to start at any point in that chain and traverse both upstream and downstream — with full, unbroken source code at every node.

---

## Features

- **AST-accurate extraction** — Tree-sitter parses source files using language-specific grammars. No token splitting.
- **Multi-language architecture** — Extensible grammar system; currently ships with TypeScript, TSX, and JavaScript support.
- **Docstring capture** — Comments/docstrings above declarations are extracted and used to enrich embeddings.
- **Dependency graph** — Imports, calls, and type usages are resolved into a bidirectional graph.
- **Path alias resolution** — `tsconfig.json` path aliases (`@/lib/db`, `~/utils`, etc.) are resolved to real file paths.
- **Semantic vector search** — Local embeddings (no API key) via `@huggingface/transformers`.
- **Persistent index** — The graph is serialized to `data/graph.json`; restarts are instant.
- **5 MCP tools** — A clean, AI-friendly interface for exploring any codebase.

---

## Architecture

```mermaid
flowchart TD
    A["AI Agent (Client)"]
    A -- "MCP Protocol (stdio)" --> B

    subgraph MCP["MCP Server (src/index.ts)"]
        B["find_concept · get_definition · get_dependencies\nget_callers · reindex"]
    end

    B --> C["VectorStore\n(LanceDB)"]
    B --> D["GraphStore\n(In-memory + JSON)"]

    C --> E
    D --> E

    E["Indexer\n(src/indexer/)"]
    E --> F["File Walker\nfast-glob · extensions filter"]
    F --> G["Tree-sitter Parser\nLanguage-specific grammars\n(TS · TSX · JS · extensible)"]
    G -- "CodeNode[] + RawImport[]" --> H["Dependency Resolver\nResolves imports → file paths\nPath alias resolution\nBuilds DependencyEdge[]"]
```

---

## Project Structure

```
src/
├── index.ts                   # Entry point — MCP server + tool registration
├── config.ts                  # Config loaded from env vars
│
├── parser/
│   ├── file-walker.ts         # Recursive file discovery (fast-glob)
│   ├── tree-sitter-init.ts    # Grammar loader + parser cache
│   └── extractor.ts           # AST → CodeNode[] + RawImport[]
│
├── graph/
│   ├── types.ts               # CodeNode, DependencyEdge, etc.
│   ├── path-resolver.ts       # Import source → absolute file path
│   ├── dependency-resolver.ts # RawImport[] → DependencyEdge[]
│   └── graph-store.ts         # In-memory bidirectional graph + JSON persistence
│
├── vector/
│   ├── text-builder.ts        # CodeNode → embedding input string
│   ├── embedder.ts            # @huggingface/transformers wrapper
│   └── vector-store.ts        # LanceDB wrapper — index + search
│
├── indexer/
│   └── indexer.ts             # Full pipeline orchestrator
│
└── tools/
    ├── find-concept.ts        # find_concept handler
    ├── get-definition.ts      # get_definition handler
    ├── get-dependencies.ts    # get_dependencies handler
    ├── get-callers.ts         # get_callers handler
    └── reindex.ts             # reindex handler

data/                          # Runtime data (git-ignored)
├── graph.json                 # Serialized dependency graph
├── lancedb/                   # LanceDB vector data
└── .cache/                    # HuggingFace model cache

test-fixtures/                 # Minimal multi-file project for testing
├── types.ts                   # Interfaces, type aliases, enum
├── utils.ts                   # Functions (imports types.ts)
├── service.ts                 # Async functions (imports utils.ts + types.ts)
└── index.ts                   # Barrel re-exports
```

---

## Prerequisites

| Requirement | Version  |
| ----------- | -------- |
| Node.js     | ≥ 20.0.0 |
| pnpm        | any      |

---

## Quick Start (Easiest Method)

Since the package is published on npm, you don't need to clone or build the project. You can run it directly via `npx`.

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "codebase": {
      "command": "npx",
      "args": ["-y", "syntax-tree-codebase-mcp"]
    }
  }
}
```

### Antigravity / Cursor / other IDE clients

```json
{
  "mcpServers": {
    "codebase": {
      "command": "npx",
      "args": ["-y", "syntax-tree-codebase-mcp"]
    }
  }
}
```

---

## Configuration

All settings are read from **environment variables**. Every variable has a safe default so you can run with zero configuration.

| Variable          | Default                   | Description                                                   |
| ----------------- | ------------------------- | ------------------------------------------------------------- |
| `TARGET_DIR`      | `process.cwd()`           | Absolute path of the codebase to index                        |
| `EXTENSIONS`      | `.ts,.tsx,.js,.mjs,.cjs`  | Comma-separated file extensions to parse (language-dependent) |
| `IGNORE_PATTERNS` | `**/node_modules/**,...`  | Comma-separated glob patterns to skip                         |
| `EMBEDDING_MODEL` | `Xenova/all-MiniLM-L6-v2` | HuggingFace model ID for local embeddings                     |
| `DATA_DIR`        | `./data`                  | Directory for `graph.json` and LanceDB files                  |
| `MAX_EMBED_CHARS` | `500`                     | Max source characters embedded per node                       |

### Embedding model options

| Model                                 | Dimensions | Disk size | Best for                        |
| ------------------------------------- | ---------- | --------- | ------------------------------- |
| `Xenova/all-MiniLM-L6-v2` _(default)_ | 384        | ~80 MB    | Fast development, general text  |
| `Xenova/bge-small-en-v1.5`            | 384        | ~130 MB   | Better quality, same speed      |
| `jinaai/jina-embeddings-v2-base-code` | 768        | ~520 MB   | Code-specific, highest accuracy |

The model is **downloaded automatically on first run** and cached in `data/.cache/`. Subsequent runs load from cache instantly.

---

## Running as an MCP Server

### Development (with hot reload)

```bash
TARGET_DIR=/path/to/your/project pnpm dev
```

### Production (compiled)

```bash
pnpm build
TARGET_DIR=/path/to/your/project pnpm start
```

### Run the indexer standalone

Useful for pre-indexing a codebase before starting the server:

```bash
TARGET_DIR=/path/to/your/project pnpm index
```

Output:

```
[Indexer] Target directory: /path/to/your/project
[Indexer] Found 312 source files
[Indexer] Parsing files...
[Indexer] Resolving dependencies...
[Indexer] Graph: 1847 nodes, 3204 edges
[Indexer] Saving graph to disk...
[Indexer] Initializing vector store...
[Indexer] Embedding 1847 nodes...
[Indexer] Done in 42.3s

── Index Summary ──────────────────────────────
  Files indexed  : 312
  Nodes extracted: 1847
  Edges created  : 3204
  Time elapsed   : 42.3s
```

---

## Running from Source

If you prefer to clone and build the repository locally instead of using `npx`:

```bash
git clone https://github.com/your-username/syntax-tree-codebase-mcp
cd syntax-tree-codebase-mcp
pnpm install
pnpm build
```

Then configure your MCP client to use the local build:

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "codebase": {
      "command": "node",
      "args": ["/path/to/syntax-tree-codebase-mcp/dist/index.js"]
    }
  }
}
```

### Antigravity / Cursor / other IDE clients

```json
{
  "mcpServers": {
    "codebase": {
      "command": "node",
      "args": ["/path/to/syntax-tree-codebase-mcp/dist/index.js"]
    }
  }
}
```

> **Note:** All server logs are written to **stderr**, so they never interfere with the MCP stdio channel.

---

## MCP Tools Reference

### `find_concept`

Semantic entry-point search. Ask in plain English — returns the most relevant code nodes.

| Parameter | Type     | Required | Description                                      |
| --------- | -------- | -------- | ------------------------------------------------ |
| `query`   | `string` | ✅       | Natural language description of what to find     |
| `limit`   | `number` | ❌       | Max results to return (default: `10`, max: `50`) |

**Example request:**

```json
{ "query": "user authentication and session management", "limit": 5 }
```

**Example response:**

```json
{
  "query": "user authentication and session management",
  "results": [
    {
      "nodeId": "a3f8c12b9e4d1072",
      "name": "validateSession",
      "type": "function",
      "filePath": "/src/lib/auth.ts",
      "startLine": 42,
      "docstring": "Validates an active session token and returns the associated user.",
      "relevanceScore": "0.921"
    }
  ]
}
```

---

### `get_definition`

Retrieves the complete, untruncated source code of a node by ID.

| Parameter | Type     | Required | Description                                       |
| --------- | -------- | -------- | ------------------------------------------------- |
| `node_id` | `string` | ✅       | Node ID from `find_concept` or `get_dependencies` |

**Example response:**

```json
{
  "nodeId": "a3f8c12b9e4d1072",
  "name": "validateSession",
  "type": "function",
  "filePath": "/src/lib/auth.ts",
  "startLine": 42,
  "endLine": 67,
  "docstring": "Validates an active session token...",
  "parameters": ["token", "options"],
  "sourceCode": "export async function validateSession(token: string, options?: SessionOptions): Promise<User | null> {\n  ..."
}
```

---

### `get_dependencies`

Returns all code nodes that a given node **depends on** (outgoing graph edges).

| Parameter | Type     | Required | Description         |
| --------- | -------- | -------- | ------------------- |
| `node_id` | `string` | ✅       | The node to inspect |

**Example response:**

```json
{
  "nodeId": "a3f8c12b9e4d1072",
  "name": "validateSession",
  "dependencyCount": 3,
  "dependencies": [
    {
      "nodeId": "b9d2e45f1a0c8731",
      "name": "db",
      "type": "variable",
      "filePath": "/src/lib/db.ts",
      "edgeType": "calls",
      "importSpecifier": "db"
    },
    {
      "nodeId": "c1e7f88a2b3d4059",
      "name": "SessionOptions",
      "type": "interface",
      "filePath": "/src/types/auth.ts",
      "edgeType": "uses_type",
      "importSpecifier": "SessionOptions"
    }
  ]
}
```

**Edge types:**

| Type         | Meaning                                                   |
| ------------ | --------------------------------------------------------- |
| `imports`    | Symbol is imported from another file                      |
| `calls`      | Imported function/variable appears in the node's body     |
| `uses_type`  | Imported interface or type alias used in type annotations |
| `extends`    | Class extends another class                               |
| `implements` | Class implements an interface                             |

---

### `get_callers`

Reverse lookup — returns all nodes that **call or import** the given node. Essential for refactoring impact analysis.

| Parameter | Type     | Required | Description                   |
| --------- | -------- | -------- | ----------------------------- |
| `node_id` | `string` | ✅       | The node to find consumers of |

**Example response:**

```json
{
  "nodeId": "a3f8c12b9e4d1072",
  "name": "validateSession",
  "callerCount": 4,
  "callers": [
    {
      "nodeId": "d4a1b73c9f2e0856",
      "name": "withAuth",
      "type": "arrow_function",
      "filePath": "/src/middleware/auth.ts",
      "edgeType": "calls"
    }
  ]
}
```

---

### `reindex`

Triggers a full re-index of the codebase. Updates both the graph and the vector store in place.

| Parameter    | Type     | Required | Description                                                |
| ------------ | -------- | -------- | ---------------------------------------------------------- |
| `target_dir` | `string` | ❌       | Override the directory to index (defaults to `TARGET_DIR`) |

**Example response:**

```json
{
  "success": true,
  "filesIndexed": 312,
  "nodesExtracted": 1847,
  "edgesCreated": 3204,
  "timeMs": 42300,
  "message": "Indexed 1847 nodes from 312 files in 42.3s"
}
```

---

## Typical Agent Workflow

```
1. find_concept("user form validation")
   → Returns 5 nodes, picks "validateUserInput" (nodeId: abc123)

2. get_definition("abc123")
   → Returns full source code of validateUserInput

3. get_dependencies("abc123")
   → Reveals it calls "sanitizeString" and uses "ValidationSchema" type

4. get_definition("<sanitizeString nodeId>")
   → Reads that implementation too

5. get_callers("abc123")
   → Shows which API routes invoke validateUserInput — impact analysis done
```

---

## Data Model

### `CodeNode`

Every parsed declaration becomes a `CodeNode`:

```typescript
interface CodeNode {
  id: string; // 16-char hex hash of filePath+name+type+startLine
  name: string; // e.g. "validateUserInput"
  type: NodeType; // "function" | "arrow_function" | "class" |
  // "interface" | "type_alias" | "enum" |
  // "variable" | "export_default"
  filePath: string; // Absolute path to source file
  startLine: number; // 1-indexed
  endLine: number; // 1-indexed
  sourceCode: string; // Full, unbroken source text of this declaration
  docstring?: string; // Stripped JSDoc comment, if present
  parameters?: string[]; // Parameter names (for functions/arrows)
  exportedAs?: string; // Named export alias, if different from name
  isDefaultExport: boolean;
}
```

### `DependencyEdge`

```typescript
interface DependencyEdge {
  from: string; // Consumer node ID
  to: string; // Dependency node ID
  type: EdgeType; // "imports" | "calls" | "uses_type" |
  // "extends" | "implements"
  importSpecifier?: string; // e.g. "db" from `import { db } from ...`
}
```

### `graph.json` schema

The serialized graph written to disk:

```json
{
  "version": 1,
  "indexedAt": "2026-06-08T08:00:00.000Z",
  "nodes": [
    /* CodeNode[] */
  ],
  "edges": [
    /* DependencyEdge[] */
  ]
}
```

---

## What gets extracted

The following table shows extraction support for **TypeScript/JavaScript** (the currently shipped grammars). Other languages will follow the same pattern with language-appropriate constructs.

| Construct                   | `NodeType`                           | Extracted           |
| --------------------------- | ------------------------------------ | ------------------- |
| `function foo() {}`         | `function`                           | name, params, JSDoc |
| `const foo = () => {}`      | `arrow_function`                     | name, params, JSDoc |
| `const foo = function() {}` | `arrow_function`                     | name, params, JSDoc |
| `class Foo {}`              | `class`                              | name, JSDoc         |
| `interface Foo {}`          | `interface`                          | name, JSDoc         |
| `type Foo = ...`            | `type_alias`                         | name, JSDoc         |
| `enum Foo {}`               | `enum`                               | name, JSDoc         |
| `export default function`   | `function` + `isDefaultExport: true` | all of the above    |

**Does not extract (TS/JS):** Class method bodies (only the class container), type-only re-exports, ambient declarations (`.d.ts` files are ignored by default).

---

## Known Limitations

- **Limited language support** — Currently ships with TypeScript, TSX, and JavaScript grammars only. Adding new languages requires implementing a grammar + extractor.
- **No type-level analysis** — Tree-sitter provides syntactic parsing only. It cannot resolve TypeScript generics or conditional types.
- **Heuristic call detection** — "calls" edges are created when an imported symbol's name appears in a node's source text. This may produce false positives in rare cases (e.g. a symbol used in a string).
- **No incremental re-indexing** — Changes require a full `reindex`. File watching is not yet implemented.
- **Single `tsconfig.json`** — Monorepos with multiple `tsconfig.json` files are partially supported (only the root or first found config is used).

---

## Development

```bash
# Type-check without emitting
pnpm typecheck

# Build to dist/
pnpm build

# Run with hot reload (tsx watch)
TARGET_DIR=./test-fixtures pnpm dev

# Run indexer against test fixtures
TARGET_DIR=./test-fixtures pnpm index
```

---

## Tech Stack

| Library                                                                               | Purpose                          |
| ------------------------------------------------------------------------------------- | -------------------------------- |
| [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) | MCP server framework             |
| [`tree-sitter`](https://tree-sitter.github.io) + language grammars                    | AST parsing (extensible)         |
| [`@lancedb/lancedb`](https://lancedb.github.io/lancedb/)                              | Embedded vector database         |
| [`@huggingface/transformers`](https://huggingface.co/docs/transformers.js)            | Local ONNX embedding inference   |
| [`fast-glob`](https://github.com/mrmlnc/fast-glob)                                    | Recursive file discovery         |
| [`zod`](https://zod.dev)                                                              | MCP tool input schema validation |
| `typescript` + `tsx`                                                                  | Language and dev runner          |
