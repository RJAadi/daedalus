/**
 * The language detection worker: the guesslang model from
 * `@vscode/vscode-languagedetection`, run with TensorFlow.js on the CPU.
 *
 * The model reads its two files from the app's own copies of them (Vite
 * serves and bundles them from the package's `model/` folder), loaded the
 * first time it has something to read. It is given both loaders, so it
 * never falls back to reading files itself, and nothing here asks another
 * address for anything.
 *
 * Each message is `{ id, text }`; the answer is `{ id, guesses }` (every
 * language the model knows with its confidence) or `{ id, error }`.
 */

import { ModelOperations, type ModelResult } from '@vscode/vscode-languagedetection';
import modelUrl from '@vscode/vscode-languagedetection/model/model.json?url';
import weightsUrl from '@vscode/vscode-languagedetection/model/group1-shard1of1.bin?url';

export type ModelGuess = ModelResult;
export type ModelAsk = { id: number; text: string };
export type ModelAnswer = { id: number; guesses: ModelGuess[] } | { id: number; error: string };

async function load(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

let model: ModelOperations | null = null;

/** The model, made on first use. */
function theModel(): ModelOperations {
  model ??= new ModelOperations({
    modelJsonLoaderFunc: async () => (await load(modelUrl)).json(),
    weightsLoaderFunc: async () => (await load(weightsUrl)).arrayBuffer(),
  });
  return model;
}

/** The model's guesses for one message. */
export async function answer({ id, text }: ModelAsk): Promise<ModelAnswer> {
  try {
    return { id, guesses: await theModel().runModel(text) };
  } catch (error) {
    return { id, error: error instanceof Error ? error.message : String(error) };
  }
}

/** The worker's side of a message channel (the app's lib is the DOM one). */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ModelAsk>) => void) | null;
  postMessage(message: ModelAnswer): void;
}

declare const WorkerGlobalScope: unknown;

if (typeof WorkerGlobalScope !== 'undefined') {
  const scope = self as unknown as WorkerScope;
  scope.onmessage = (event) => void answer(event.data).then((reply) => scope.postMessage(reply));
}
