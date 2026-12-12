// The worker lives outside the editor's event loop.
(() => {
  if (typeof document !== "undefined") return;
  const rows=[], exact=new Map(), prefixes=new Map();
  const norm=s=>s.toLowerCase().replaceAll("_"," ").trim();
  async function index(){
    const res=await fetch("/pysssss/autocomplete");
    if(!res.ok) return;
    for(const line of (await res.text()).split(/\r?\n/)){
      let [tag,label="",count,cat,...aliases]=line.split(",");
      if(!tag)continue;
      const zh=label.match(/\[([^\]]+)\]\s*$/)?.[1]||"";
      const key=norm(tag), cn=norm(zh), alt=norm(aliases.join(","));
      const item={tag,zh,count:+count||0,cat,key,cn,search:key+" "+cn+" "+alt};
      rows.push(item);exact.set(key,item);
      for(const word of new Set([key,cn])){
        if(!word)continue;
        for(let n=1;n<=Math.min(2,word.length);n++){
          const k=word.slice(0,n);
          if(!prefixes.has(k)) prefixes.set(k,[]);
          prefixes.get(k).push(item);
        }
      }
    }
    postMessage({ready:true});
  }
  onmessage=({data:d})=>{
    if(d.tags){
      const info=d.tags.map(key=>[key,exact.get(key)]).filter(pair=>pair[1]);
      postMessage({info});return;
    }
    const result=new Set(), tokens=d.query.split(" ");
    const matches=item=>item && tokens.every(t=>item.search.includes(t));
    for(const tag of d.recent){
      const entry=exact.get(norm(tag));if(matches(entry))result.add(entry);
      if(result.size>=5)break;
    }
    for(const entry of prefixes.get(d.query.slice(0,2))||[]){
      if(entry.key.startsWith(d.query)||entry.cn.startsWith(d.query))result.add(entry);
      if(result.size>=18)break;
    }
    if(result.size<18)for(const entry of rows){
      if(matches(entry))result.add(entry);
      if(result.size>=18)break;
    }
    postMessage({id:d.id,list:[...result]});
  };
  index().catch(()=>postMessage({unavailable:true}));
})();