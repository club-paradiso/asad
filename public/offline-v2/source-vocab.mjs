// This Marian export ships the Korean decoder vocabulary in tokenizer.json.
// The English encoder has its own ordered SentencePiece Unigram vocabulary.
// Read only ModelProto.pieces from the pinned, SHA-verified source.spm.
// Each piece in this export starts with string piece (1), float score (2).
export function sourceVocab(buffer) {
  const data = new DataView(buffer);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let cursor = 0;
  function length() {
    let value = 0;
    for (let shift = 0; shift <= 21; shift += 7) {
      const byte = data.getUint8(cursor++);
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid piece size");
  }
  const pieces = [];
  while (data.getUint8(cursor) === 10) {
    cursor++;
    const size = length();
    const end = cursor + size;
    if (data.getUint8(cursor++) !== 10) throw new Error("Missing piece");
    const bytes = length();
    const piece = decoder.decode(new Uint8Array(buffer, cursor, bytes));
    cursor += bytes;
    if (data.getUint8(cursor++) !== 21 || cursor + 4 > end) throw new Error("Missing score");
    pieces.push([piece, data.getFloat32(cursor, true)]);
    cursor = end;
  }
  if (pieces.length !== 32000 || pieces[5][0] !== "▁the") throw new Error("Unexpected English vocabulary");
  pieces.push(["<pad>", 0]);
  return pieces;
}
