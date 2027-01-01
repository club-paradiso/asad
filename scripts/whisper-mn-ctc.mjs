// Shared by the local CLI and the evaluation Web Worker.
function requireValid(condition, message = "Invalid CTC vocabulary or shape") {
  if (!condition) throw Error(message);
}

/** Diagnostic OmniASR greedy CTC decoder, no language model or reference text. */
export function vocabById(data) {
  requireValid(data.vocabSize === 9812);
  requireValid(data.blankId === 0);
  requireValid(data.padId === 1);
  requireValid(data.eosId === 2);
  requireValid(data.unkId === 3);
  requireValid(data.wordDelimiterId === 4);
  const idToPiece = new Map(Object.entries(data.pieces).map(([piece, id]) => [id, piece]));
  requireValid(idToPiece.size === data.vocabSize);
  for (let id = 0; id < data.vocabSize; id++) requireValid(typeof idToPiece.get(id) === "string");
  requireValid(idToPiece.get(4) === " ");
  requireValid(idToPiece.get(0) === "<s>");
  return idToPiece;
}
export function decodeGreedyCtc(data, dims, idToPiece) {
  const width = idToPiece.size;
  requireValid(Number.isSafeInteger(dims[1]) && dims.length === 3 && dims[0] === 1 && dims[2] === width && dims[1] > 0);
  requireValid(data.length === dims[1] * width);
  let previous = -1, output = "", unknownTokens = 0;
  for (let frame = 0; frame < dims[1]; frame++) {
    const base = frame * width;
    let best = -1, max = -Infinity;
    for (let id = 0; id < width; id++) {
      const value = data[base + id];
      requireValid(Number.isFinite(value), "non-finite CTC logits");
      if (value > max) { best = id; max = value; }
    }
    // Collapse consecutive frames before dropping the blank. A blank between
    // identical tokens allows an ordinary doubled letter.
    if (best !== previous && best !== 0) {
      if (best === 3) { output += "�"; unknownTokens++; }
      else if (best !== 1 && best !== 2) output += idToPiece.get(best);
    }
    previous = best;
  }
  return { text: output.trim(), unknownTokens };
}
