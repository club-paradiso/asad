// CTC prefix beam search. No language model or transcript correction.
// A bounded top-K approximation sums alignments that share a token prefix.
export function logAdd(a,b){
  if(a===-Infinity)return b;
  if(b===-Infinity)return a;
  const max=Math.max(a,b);
  return max+Math.log1p(Math.exp(Math.min(a,b)-max));
}
export function decodeBeamCtc(data,dims,vocab,{beamWidth=8,topK=12,allowed}={}){
  const width=vocab.size;
  if(dims.length!==3||dims[0]!==1||!Number.isSafeInteger(dims[1])||dims[1]<1||
     dims[2]!==width||data.length!==dims[1]*width||
     !Number.isSafeInteger(beamWidth)||beamWidth<1||beamWidth>32||
     !Number.isSafeInteger(topK)||topK<1||topK>64)throw Error("Invalid CTC shape or search bounds");
  const blankIds=[0,1,2]; // decoder removes all three special tokens
  const neg=-Infinity;
  let beams=[{ids:[],key:"",pb:0,pnb:neg,last:-1}];
  for(let frame=0;frame<dims[1];frame++){
    const base=frame*width;
    let max=neg;
    const best=[];
    for(let token=0;token<width;token++){
      const v=data[base+token];
      if(!Number.isFinite(v))throw Error("Non-finite CTC logits");
      max=Math.max(max,v);
      if(token<3||(allowed&&!allowed.has(token)))continue;
      if(best.length===topK&&v<=data[base+best.at(-1)])continue;
      let j=best.length;
      while(j>0&&v>data[base+best[j-1]])j--;
      best.splice(j,0,token);
      if(best.length>topK)best.pop();
    }
    const logp=token=>data[base+token]-max;
    const logblank=blankIds.filter(id=>id<width).reduce((p,id)=>logAdd(p,logp(id)),neg);
    const next=new Map();
    const get=(key,ids,last)=>{
      if(!next.has(key))next.set(key,{key,ids,last,pb:neg,pnb:neg});
      return next.get(key);
    };
    for(const beam of beams){
      const total=logAdd(beam.pb,beam.pnb);
      const stay=get(beam.key,beam.ids,beam.last);
      stay.pb=logAdd(stay.pb,total+logblank);
      const candidates=beam.last>=3&&!best.includes(beam.last)?[...best,beam.last]:best;
      for(const id of candidates){
        const repeated=id===beam.last;
        if(repeated)stay.pnb=logAdd(stay.pnb,beam.pnb+logp(id));
        const source=repeated?beam.pb:total;
        if(source===neg)continue;
        const append=get(beam.key+","+id,[...beam.ids,id],id);
        append.pnb=logAdd(append.pnb,source+logp(id));
      }
    }
    beams=[...next.values()].sort((a,b)=>logAdd(b.pb,b.pnb)-logAdd(a.pb,a.pnb)).slice(0,beamWidth);
  }
  const ids=beams[0].ids;
  const unknownTokens=ids.filter(id=>id===3).length;
  return {text:ids.map(id=>id===3?"�":vocab.get(id)).join("").trim(),unknownTokens};
}

// A candidate for an explicitly selected script; preserve Latin names,
// punctuation, spaces and numeric identifiers. Never force transliteration.
export function allowedHindiTokens(vocab){
  return new Set([...vocab].filter(([id,piece])=>id===3||!/[\p{L}\p{M}]/u.test(piece)||
    [...piece].filter(c=>/[\p{L}\p{M}]/u.test(c)).every(c=>/\p{Script_Extensions=Devanagari}|\p{Script=Latin}/u.test(c))).map(([id])=>id));
}
