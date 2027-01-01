export declare function turboDecodeOptions(language: string): {
  language: string;
  task: "transcribe";
  return_timestamps: false;
  max_new_tokens: number;
  do_sample: false;
  num_beams: 1;
  repetition_penalty?: number;
  no_repeat_ngram_size?: number;
};
export declare function isDegenerateTranscript(text: string): boolean;
export declare function hasTranscriptContent(text: string): boolean;
export declare function wrongTranscriptScript(text: string, code?: string): boolean;
export declare function hasUnknownTranscriptToken(text: string): boolean;
