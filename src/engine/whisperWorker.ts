/// <reference lib="webworker" />
import { pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

let asr: AutomaticSpeechRecognitionPipeline | null = null;
let loadedModel = '';

interface Req {
  audio: Float32Array;
  model: string;
  language?: string;
  wordLevel: boolean;
}

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

async function load(model: string) {
  if (asr && loadedModel === model) return asr;
  const hasGPU = 'gpu' in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
  const files = new Map<string, number>();
  asr = (await pipeline('automatic-speech-recognition', model, {
    device: hasGPU ? 'webgpu' : 'wasm',
    dtype: hasGPU ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file) {
        files.set(p.file, p.progress ?? 0);
        const avg = [...files.values()].reduce((a, b) => a + b, 0) / files.size;
        post({ type: 'progress', stage: 'Downloading model', progress: avg / 100 });
      }
    },
  } as Record<string, unknown>)) as AutomaticSpeechRecognitionPipeline;
  loadedModel = model;
  return asr;
}

self.onmessage = async (e: MessageEvent<Req>) => {
  const { audio, model, language, wordLevel } = e.data;
  try {
    post({ type: 'progress', stage: 'Loading model', progress: 0 });
    const p = await load(model);
    post({ type: 'progress', stage: 'Transcribing', progress: -1 });
    const base: Record<string, unknown> = { chunk_length_s: 30, stride_length_s: 5 };
    if (language && !model.endsWith('.en')) Object.assign(base, { language, task: 'transcribe' });
    let out: unknown;
    let usedWord = wordLevel;
    try {
      out = await p(audio, { ...base, return_timestamps: wordLevel ? 'word' : true });
    } catch (err) {
      if (!wordLevel) throw err;
      usedWord = false;
      out = await p(audio, { ...base, return_timestamps: true });
    }
    const res = (Array.isArray(out) ? out[0] : out) as { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] };
    post({ type: 'result', text: res.text, chunks: res.chunks ?? [], wordLevel: usedWord });
  } catch (err) {
    post({ type: 'error', error: (err as Error).message ?? String(err) });
  }
};
