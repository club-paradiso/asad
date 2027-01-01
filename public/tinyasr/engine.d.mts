type Word = { text: string; join?: boolean };
export type State = { words: Word[]; partial: string };
export function wordsText(words: Word[]): string;
export function engine(
  wasm: ArrayBuffer,
  weights: Uint8Array,
  vad: Uint8Array,
  lang: string,
  options?: { lowCpu?: boolean; reuse?: boolean },
): {
  prepare(lowCpu?: boolean): void;
  push(samples: Float32Array, lowCpu?: boolean): unknown[];
  finish(): unknown[];
  reset(): void;
  memoryBytes(): number;
};
export function collect(state: State, events: unknown[]): void;
