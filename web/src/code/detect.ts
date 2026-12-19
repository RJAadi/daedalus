/**
 * What language a code block's text is in.
 *
 * - `detectByRules` knows the snippets notes are full of. In this order:
 *   1. JSON: the text parses as JSON and starts with `{` or `[`;
 *   2. a shebang on the first line names it (sh, bash or zsh → shell,
 *      python, node → JavaScript, pwsh → PowerShell);
 *   3. Dockerfile: the first instruction line (not blank, not a comment)
 *      starts with `FROM `;
 *   4. Terraform: `resource "`, `variable "`, `provider "` or `module "` at
 *      the start of a line;
 *   5. XML: the text starts with `<?xml` or a tag;
 *   6. YAML: a `---` line and `key: value` lines;
 *   7. shell: a line starting with `$ ` or with one of kubectl, aws, gcloud,
 *      curl, docker, git, helm or az and a space.
 *   Lines may be indented (code copied out of a list in a document).
 * - `detectLanguage` tries the rules, then the guesslang model. The model
 *   runs in a worker (detect.worker.ts), started the first time the rules
 *   know nothing, so TensorFlow.js and the model's files load then and never
 *   with the app. A guess counts when the app has the language and its
 *   confidence is at least 0.5; otherwise the text is Plain text. It rejects
 *   when the model can't run (its worker or files failed to load), so the
 *   caller can keep the language it has.
 */

import type { LanguageId } from '@daedalus/shared';
import type { Detection } from '../types.ts';
import type { ModelAnswer, ModelAsk, ModelGuess } from './detect.worker.ts';

// ---- The rules ----

const SHEBANG: Array<[RegExp, LanguageId]> = [
  [/^(sh|bash|zsh)$/, 'shell'],
  [/^python[\d.]*$/, 'python'],
  [/^node$/, 'javascript'],
  [/^pwsh$/, 'powershell'],
];

const HCL_BLOCK = /^[ \t]*(resource|variable|provider|module) "/m;
const XML_START = /^(<\?xml|<[A-Za-z])/;
const YAML_DOCUMENT = /^---[ \t]*$/m;
const YAML_KEY_VALUE = /^[ \t]*(- )?[\w"'.\/-]+:[ \t]+\S/m;
const SHELL_LINE = /^[ \t]*(\$ |(kubectl|aws|gcloud|curl|docker|git|helm|az) )/m;

/** What a shebang line runs: its interpreter's name (`env`'s program when it goes through env). */
function interpreter(line: string): string {
  const words = line.slice(2).trim().split(/\s+/);
  const name = (path: string | undefined) => path?.split('/').pop() ?? '';
  if (name(words[0]) !== 'env') return name(words[0]);
  return name(words.slice(1).find((w) => !w.startsWith('-') && !w.includes('=')));
}

/** A language the rules are sure of, or null. */
export function detectByRules(text: string): LanguageId | null {
  const trimmed = text.trimStart();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Not JSON (a trailing comma, say): the other rules may know it
    }
  }

  const lines = trimmed.split(/\r\n|\r|\n/);
  if (lines[0].startsWith('#!')) {
    const name = interpreter(lines[0]);
    const known = SHEBANG.find(([pattern]) => pattern.test(name));
    if (known) return known[1];
  }

  const instruction = lines.find((line) => line.trim() && !line.trimStart().startsWith('#'));
  if (instruction && /^FROM\s+\S/.test(instruction.trimStart())) return 'dockerfile';

  if (HCL_BLOCK.test(trimmed)) return 'hcl';
  if (XML_START.test(trimmed)) return 'xml';
  if (YAML_DOCUMENT.test(trimmed) && YAML_KEY_VALUE.test(trimmed)) return 'yaml';
  if (SHELL_LINE.test(trimmed)) return 'shell';
  return null;
}

// ---- The model ----

/** The model's language ids, as the app's. */
const MODEL_LANGUAGES: Record<string, LanguageId> = {
  sh: 'shell',
  ps1: 'powershell',
  json: 'json',
  yaml: 'yaml',
  py: 'python',
  js: 'javascript',
  ts: 'typescript',
  go: 'go',
  sql: 'sql',
  dockerfile: 'dockerfile',
  xml: 'xml',
  html: 'xml',
  md: 'markdown',
};

/** The least confidence a model guess needs to count. */
export const MODEL_THRESHOLD = 0.5;

/** What the model reads: it guesses nothing below 20 characters and reads no more than 100,000 (its own limits). */
const MODEL_MIN = 20;
const MODEL_MAX = 100_000;

const NONE: Detection = { id: 'plain', confidence: 0, by: 'none' };

/** The model's best guess, when it is a language the app has and sure enough. */
function fromModel(guesses: ModelGuess[]): Detection {
  let best: ModelGuess | null = null;
  for (const guess of guesses) if (!best || guess.confidence > best.confidence) best = guess;
  const id = best ? MODEL_LANGUAGES[best.languageId] : undefined;
  if (!best || !id || best.confidence < MODEL_THRESHOLD) return NONE;
  return { id, confidence: best.confidence, by: 'model' };
}

let worker: Worker | null = null;
let asks = 0;
const waiting = new Map<number, { resolve: (guesses: ModelGuess[]) => void; reject: (error: Error) => void }>();

/** The model's worker, started on first use; one that failed to load is let go, and the next ask starts another. */
function modelWorker(): Worker {
  if (worker) return worker;
  const started = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module', name: 'language-detection' });
  started.onmessage = (event: MessageEvent<ModelAnswer>) => {
    const answer = event.data;
    const ask = waiting.get(answer.id);
    waiting.delete(answer.id);
    if ('error' in answer) ask?.reject(new Error(answer.error));
    else ask?.resolve(answer.guesses);
  };
  started.onerror = (event) => {
    event.preventDefault();
    started.terminate();
    if (worker === started) worker = null;
    const error = new Error(`The language detection worker failed${event.message ? `: ${event.message}` : ''}`);
    for (const ask of waiting.values()) ask.reject(error);
    waiting.clear();
  };
  worker = started;
  return started;
}

function askModel(text: string): Promise<ModelGuess[]> {
  return new Promise((resolve, reject) => {
    const id = ++asks;
    waiting.set(id, { resolve, reject });
    modelWorker().postMessage({ id, text } satisfies ModelAsk);
  });
}

/** The language of some code: by the rules, else by the model, else Plain text. */
export async function detectLanguage(text: string): Promise<Detection> {
  const byRule = detectByRules(text);
  if (byRule) return { id: byRule, confidence: 1, by: 'rule' };
  if (text.trim().length < MODEL_MIN) return NONE;
  return fromModel(await askModel(text.slice(0, MODEL_MAX)));
}
