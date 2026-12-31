import sys, json,hashlib
from pathlib import Path
from sacrebleu.metrics import BLEU, CHRF
root=Path(sys.argv[1])
manifest=json.loads(Path('benchmarks/audience/freeze.json').read_text())
for key in ['src','ref']:
    assert hashlib.sha256((root/key).read_bytes()).hexdigest()==manifest[key+'_sha256']
rows=json.loads((root/'routes.json').read_text())
ref=(root/'ref').read_text().splitlines()
assert [r['id'] for r in rows]==list(range(len(ref))) and len(rows)==1000
metrics=[BLEU(),CHRF(word_order=2)]
report={}
for key in ['opus','m2m','checkedOpus','checkedM2m','hybrid']:
    hyp=[r[key] for r in rows]
    report[key]=dict(nonempty=sum(bool(t) for t in hyp),**{m.__class__.__name__:round(m.corpus_score(hyp,[ref]).score,3) for m in metrics})
report['signatures']=[str(m.get_signature()) for m in metrics]
report['fallback_recovered']=sum(1 for r in rows if not r['checkedOpus'] and r['hybrid'])
report['note']='Blank responses remain in aggregate metrics. Scores do not measure comprehension or human adequacy.'
print(json.dumps(report,indent=2))
