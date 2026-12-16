// Parse and rank the full tag dictionary off the editor thread.
importScripts("tag-ranking.js?v=4.1.0");
const rows=[], exact=new Map(), prefixes=new Map();
async function index(){
  const res=await fetch("/pysssss/autocomplete");
  if(!res.ok)throw Error("dictionary unavailable");
  for(const line of (await res.text()).split(/\r?\n/)){
    const [tag,label="",count,cat,...aliases]=line.split(",");
    if(!tag)continue;
    const zh=label.match(/\[([^\]]+)\]\s*$/)?.[1]||"";
    const item={tag,zh,count:+count||0,cat};
    const e=StudioMatch.entry(item,aliases.flatMap(a=>a.split("|")));
    if(!e.key)continue;
    rows.push(e);
    exact.set(e.key,item);
    const keys=new Set();
    for(const field of e.fields){
      keys.add(field.slice(0,1));
      keys.add(field.slice(0,2));
    }
    for(const key of keys){
      if(!prefixes.has(key))prefixes.set(key,[]);
      prefixes.get(key).push(e);
    }
  }
  postMessage({ready:true});
}
onmessage=({data})=>{
  if(data.tags){
    const info=data.tags.map(k=>[k,exact.get(k)]).filter(pair=>pair[1]);
    postMessage({info});
  }else postMessage({id:data.id,list:StudioMatch.rank(rows,data,prefixes)});
};
index().catch(()=>postMessage({unavailable:true}));
