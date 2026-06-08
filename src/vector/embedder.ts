import os from "os";
import path from "path";

// Using dynamic import to work around ESM/CJS interop for @huggingface/transformers
let pipelineInstance: unknown = null;
let modelName: string | null = null;

type FeatureExtractionPipeline = (
  text: string | string[],
  options: { pooling: string; normalize: boolean },
) => Promise<{ data: Float32Array }>;

/**
 * Lazy-loads the HuggingFace embedding pipeline. The model is downloaded on
 * first use and cached locally by the transformers library.
 */
async function getPipeline(model: string): Promise<FeatureExtractionPipeline> {
  if (pipelineInstance && modelName === model) {
    return pipelineInstance as FeatureExtractionPipeline;
  }

  // Dynamic import to avoid top-level side effects at module load time
  const { pipeline, env } = await import("@huggingface/transformers");

  // Store model cache in a global user cache directory to avoid downloading per-project
  const home = os.homedir();
  const cacheRoot =
    process.env.HF_HOME ||
    (process.env.XDG_CACHE_HOME
      ? path.join(process.env.XDG_CACHE_HOME, "huggingface")
      : path.join(home, ".cache", "huggingface"));
  env.cacheDir = cacheRoot;

  console.log(
    `[Embedder] Loading model: ${model} (may download on first run)...`,
  );
  pipelineInstance = await pipeline("feature-extraction", model, {
    dtype: "fp32",
  });
  modelName = model;
  console.log(`[Embedder] Model loaded: ${model}`);

  return pipelineInstance as FeatureExtractionPipeline;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Generates a normalized embedding vector for the given text.
 */
export async function embed(text: string, model: string): Promise<number[]> {
  const pipe = await getPipeline(model);
  const output = await pipe(text, { pooling: "mean", normalize: true });
  return Array.from(output.data);
}

/**
 * Generates embeddings for a batch of texts. Processes sequentially to avoid
 * memory pressure; can be upgraded to parallel with a concurrency limit.
 */
export async function embedBatch(
  texts: string[],
  model: string,
  onProgress?: (done: number, total: number) => void,
): Promise<number[][]> {
  const results: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    results.push(await embed(texts[i]!, model));
    onProgress?.(i + 1, texts.length);
  }
  return results;
}
