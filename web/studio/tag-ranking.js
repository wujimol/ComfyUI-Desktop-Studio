// One ranking policy for the dictionary worker, offline suggestions and LoRAs.
(() => {
  const normalize=text=>String(text||"").toLowerCase().replace(/\\([()])/g,"$1")
    .replace(/[_\s]+/g," ").trim();
  function entry(item,alt=[],name=item.tag){
    const key=normalize(name), cn=normalize(item.zh);
    const fields=[...new Set([key,cn,...alt.map(normalize)].filter(Boolean))];
    return {item,key,cn,fields,search:fields.join(" "),hits:Math.max(0,Number(item.count)||0)};
  }
  function rank(entries,{query,recent=[],used=[]},prefixes=null,limit=18){
    const q=normalize(query), terms=q.split(" ");
    const known=new Set(used.map(normalize));
    const recency=new Map(recent.map((s,i)=>[normalize(s),1-i/recent.length]));
    const best=[], unique=new Set();
    function consider(e){
      if(!e||unique.has(e.key))return;
      if(q && !terms.every(t=>e.search.includes(t)))return;
      let level=0;
      if(q){
        if(e.key===q||e.cn===q)level=7;
        else if(e.fields.includes(q))level=6;
        else if(e.key.startsWith(q)||e.cn.startsWith(q))level=5;
        else if(e.fields.some(f=>f.startsWith(q)))level=4;
        else if(e.search.includes(" "+q))level=3;
        else if(terms.length>1 && terms.every(t=>e.search.includes(" "+t)||e.search.startsWith(t)))level=2;
        else if(e.search.includes(q))level=1;
      }
      const seen=known.has(e.key), fresh=recency.get(normalize(e.item.tag))||0;
      const hits=e.hits>=900000000?0:Math.min(8,Math.log10(e.hits+1));
      const score=level*100 + hits*5 + fresh*16 - Math.min(15,e.key.length*.35) - (seen?48:0);
      if(best.length===limit && best[limit-1].score>score)return;
      let at=best.length;
      while(at && (score>best[at-1].score ||
        (score===best[at-1].score && e.key<best[at-1].key)))at--;
      if(at>=limit)return;
      best.splice(at,0,{e,score});unique.add(e.key);
      if(best.length>limit)unique.delete(best.pop().e.key);
    }
    // Index includes every primary name, translation and alias. Only fall
    // back to the full list when a prefix search cannot fill the results.
    if(prefixes && q){
      for(const e of prefixes.get(q.slice(0,2))||[])consider(e);
    }
    if(!prefixes || best.length<limit || best[limit-1].score<400){
      for(const e of entries)consider(e);
    }
    return best.map(x=>x.e.item);
  }
  globalThis.StudioMatch={normalize,entry,rank};
})();
