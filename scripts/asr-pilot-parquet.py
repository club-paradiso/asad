"""Extract three public evaluation clips with pyarrow; no cloud inference."""
import json
from pathlib import Path
import sys
import pyarrow.parquet as pq

dest = Path(sys.argv[1])
file = pq.ParquetFile(dest / "data.parquet")
batch = next(file.iter_batches(batch_size=91, columns=['id','transcription','audio']))
for index in (10,50,90):
    row = batch.slice(index,1).to_pylist()[0]
    (dest / f"{index}.wav").write_bytes(row.pop("audio")["bytes"])
    row["audio"] = [{"src":"https://datasets-server.huggingface.co/"}]
    (dest / f"{index}.json").write_text(json.dumps({"rows":[{"row_idx":index,"row":row}]}))
