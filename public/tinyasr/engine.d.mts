type Word = { text: string; join?: boolean };
export type State = { words: Word[]; partial: string };
export function wordsText(words: Word[]): string;
export function engine(
  wasm: ArrayBuffer,
  weights: Uint8Array,
  vad: Uint8Array,
  lang: string,
): {
  push(samples: Float32Array): unknown[];
  finish(): unknown[];
  reset(): void;
};
export function collect(state: State, events: unknown[]): void;
