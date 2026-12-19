/**
 * The model half of language detection, with ModelOperations mocked: the
 * worker (detect.worker.ts) runs in this thread behind a stand-in Worker.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ModelOperationsOptions, ModelResult } from '@vscode/vscode-languagedetection';

const model = vi.hoisted(() => ({
  runModel: vi.fn<(text: string) => Promise<ModelResult[]>>(),
  options: [] as Array<ModelOperationsOptions | undefined>,
}));

vi.mock('@vscode/vscode-languagedetection', () => ({
  ModelOperations: class {
    constructor(options?: ModelOperationsOptions) {
      model.options.push(options);
    }
    runModel(text: string) {
      return model.runModel(text);
    }
  },
}));

const { answer } = await import('../src/code/detect.worker.ts');
const { detectLanguage, MODEL_THRESHOLD } = await import('../src/code/detect.ts');

/** The worker, run here: each message goes to the worker's handler and its answer comes back as a message. */
const started: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(
    readonly url: string | URL,
    readonly options?: WorkerOptions
  ) {
    started.push(this);
  }
  postMessage(data: Parameters<typeof answer>[0]) {
    void answer(data).then((reply) => this.onmessage?.(new MessageEvent('message', { data: reply })));
  }
  terminate() {}
}

beforeAll(() => {
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  model.runModel.mockReset();
  vi.unstubAllGlobals();
  vi.stubGlobal('Worker', FakeWorker);
});

/** Text no rule knows (and long enough for the model). */
const UNKNOWN = 'this is some text that no rule recognises at all';

const scores = (...pairs: Array<[string, number]>): ModelResult[] => pairs.map(([languageId, confidence]) => ({ languageId, confidence }));

describe('detectLanguage with the model', () => {
  it('starts the worker only when the rules know nothing, once', async () => {
    model.runModel.mockResolvedValue(scores(['py', 0.9]));
    expect(await detectLanguage('kubectl get pods\nkubectl get svc')).toEqual({ id: 'shell', confidence: 1, by: 'rule' });
    // Too short for the model: nothing to ask it
    expect(await detectLanguage('x = 1')).toEqual({ id: 'plain', confidence: 0, by: 'none' });
    expect(started).toHaveLength(0);
    expect(model.runModel).not.toHaveBeenCalled();

    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'python', confidence: 0.9, by: 'model' });
    expect(await detectLanguage(`${UNKNOWN} again`)).toEqual({ id: 'python', confidence: 0.9, by: 'model' });
    expect(started).toHaveLength(1);
    expect(String(started[0].url)).toMatch(/\/code\/detect\.worker\.ts\b/);
    expect(started[0].options).toMatchObject({ type: 'module' });
    expect(model.runModel).toHaveBeenCalledWith(UNKNOWN);
  });

  it('maps the model\'s languages onto the app\'s', async () => {
    const map: Array<[string, string]> = [
      ['sh', 'shell'],
      ['ps1', 'powershell'],
      ['json', 'json'],
      ['yaml', 'yaml'],
      ['py', 'python'],
      ['js', 'javascript'],
      ['ts', 'typescript'],
      ['go', 'go'],
      ['sql', 'sql'],
      ['dockerfile', 'dockerfile'],
      ['xml', 'xml'],
      ['html', 'xml'],
      ['md', 'markdown'],
    ];
    for (const [modelId, appId] of map) {
      model.runModel.mockResolvedValueOnce(scores([modelId, 0.7], ['rb', 0.2]));
      expect(await detectLanguage(UNKNOWN), modelId).toEqual({ id: appId, confidence: 0.7, by: 'model' });
    }
  });

  it(`a guess counts from ${0.5} up; below that the text stays plain`, async () => {
    expect(MODEL_THRESHOLD).toBe(0.5);
    model.runModel.mockResolvedValueOnce(scores(['go', 0.5], ['rs', 0.3]));
    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'go', confidence: 0.5, by: 'model' });
    model.runModel.mockResolvedValueOnce(scores(['go', 0.49], ['rs', 0.3]));
    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'plain', confidence: 0, by: 'none' });
    // The best guess decides, whatever order the scores come in
    model.runModel.mockResolvedValueOnce(scores(['rs', 0.1], ['sql', 0.8]));
    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'sql', confidence: 0.8, by: 'model' });
  });

  it('a language the app doesn\'t have, or no guess at all, is plain', async () => {
    model.runModel.mockResolvedValueOnce(scores(['rb', 0.95], ['py', 0.03]));
    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'plain', confidence: 0, by: 'none' });
    model.runModel.mockResolvedValueOnce([]);
    expect(await detectLanguage(UNKNOWN)).toEqual({ id: 'plain', confidence: 0, by: 'none' });
  });

  it('a long text goes to the model cut to the 100,000 characters it reads', async () => {
    model.runModel.mockResolvedValueOnce(scores(['md', 0.6]));
    const long = `${UNKNOWN}\n`.repeat(5000);
    expect(await detectLanguage(long)).toMatchObject({ id: 'markdown', by: 'model' });
    expect(model.runModel.mock.calls[0][0]).toBe(long.slice(0, 100_000));
  });

  it('the model fails: detection rejects, and the next call asks again', async () => {
    model.runModel.mockRejectedValueOnce(new Error('weights missing'));
    await expect(detectLanguage(UNKNOWN)).rejects.toThrow(/weights missing/);
    model.runModel.mockResolvedValueOnce(scores(['json', 0.8]));
    expect(await detectLanguage(UNKNOWN)).toMatchObject({ id: 'json', by: 'model' });
  });

  it('the model reads its two files from the app\'s own copies, never by itself', async () => {
    model.runModel.mockResolvedValueOnce([]);
    await detectLanguage(UNKNOWN);
    expect(model.options).toHaveLength(1);
    const options = model.options[0]!;
    expect(options.modelJsonLoaderFunc).toBeTypeOf('function');
    expect(options.weightsLoaderFunc).toBeTypeOf('function');

    const asked: string[] = [];
    const weights = new Uint8Array([1, 2, 3]).buffer;
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return url.endsWith('.json') ? new Response('{"format":"graph-model"}') : new Response(weights);
    });
    expect(await options.modelJsonLoaderFunc!()).toEqual({ format: 'graph-model' });
    expect(new Uint8Array(await options.weightsLoaderFunc!())).toEqual(new Uint8Array([1, 2, 3]));
    // The package's model files, as the app serves them: paths on its own origin
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatch(/^\/.*vscode-languagedetection\/model\/model\.json$/);
    expect(asked[1]).toMatch(/^\/.*vscode-languagedetection\/model\/group1-shard1of1\.bin$/);

    // A file that isn't there fails the load rather than feeding the model an error page
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { status: 404 }));
    await expect(options.modelJsonLoaderFunc!()).rejects.toThrow(/404/);
  });
});
