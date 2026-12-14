(() => {
  if (!document.getElementById("studioApp")) return;
  const preset=new URLSearchParams(location.search).get("preset");
  const moss4Sft=preset==="moss4sft";
  const mossStudio=preset==="moss8"||moss4Sft;
  const mossTurbo="moss_image_base_8step_turbo_lora_v1a.safetensors";
  const mossDistilled="moss_sft_4step_chk60000_rank_64_lora_comfyui.safetensors";
  const profileSuffix=moss4Sft?".moss4sft":mossStudio?".moss8":"";
  // Optional, installation-specific aliases and style defaults stay out of the shared bundle.
  let localDefaults={};
  try{localDefaults=JSON.parse(document.getElementById("studioLocalDefaults")?.textContent||"{}")||{};}catch{}
  const STORAGE_KEY = "comfy_desktop_studio_v1"+profileSuffix;
  const FAV_KEY = "comfy_desktop_studio_favs_v1";
  const DEFAULT_NEG = "worst quality, low quality, blurry, watermark, text, bad anatomy, extra fingers";

  const FALLBACK_TAGS = [
    { tag: "@hgkstyle", label: "@hgkstyle [HGK Anima 画师风]" },
    { tag: "1girl", label: "1girl [1个女孩]" },
    { tag: "solo", label: "solo [单人]" },
    { tag: "2girls", label: "2girls [2个女孩]" },
    { tag: "smile", label: "smile [微笑]" },
    { tag: "closed mouth", label: "closed mouth [闭嘴]" },
    { tag: "parted lips", label: "parted lips [微张嘴唇]" },
    { tag: ":o", label: ":o [圆圈嘴]" },
    { tag: "thick lips", label: "thick lips [厚嘴唇]" },
    { tag: "blush", label: "blush [脸红]" },
    { tag: "large breasts", label: "large breasts [大胸]" },
    { tag: "white shirt", label: "white shirt [白衬衫]" },
    { tag: "outdoors", label: "outdoors [户外]" },
    { tag: "indoors", label: "indoors [室内]" },
    { tag: "sunlight", label: "sunlight [阳光]" },
    { tag: "dim lighting", label: "dim lighting [暗调光影]" },
  ].map((x) => ({ ...x, lower: (x.tag + " " + x.label).toLowerCase() }));

  // Keep the socket identity of an in-flight job across a page reload.
  const queueKey="studio3.jobs"+profileSuffix;
  let clientId="cds-"+(crypto.randomUUID?.()||Math.random().toString(36).slice(2));
  try {
    const saved=JSON.parse(sessionStorage.getItem(queueKey)||"null");
    if(saved?.current?.id && saved.current.clientId)clientId=saved.current.clientId;
  } catch {}
  let bootstrap = null;
  let acEntries = FALLBACK_TAGS;
  let acMatches = [];
  let acActiveIdx = 0;
  let recentImages = [];
  let currentIndex = 0;
  let activeTab = "pos"; // pos | neg
  let isGenerating = false;
  let activePromptId = null;
  let genStartTime = 0;
  let statusTimer = null;
  let elapsedTimer = null;
  let ws = null;
  let lockSeed = false;
  let favOnly = false;
  let favSet = loadFavs();
  let renderedMainUrl = "";

  let draggedStudioItem = null;

  const state = loadState();
  lockSeed=!!state.locked;

  function loadFavs() {
    try {
      const raw = localStorage.getItem(FAV_KEY);
      if (raw) return new Set(JSON.parse(raw));
    } catch (_) {}
    return new Set();
  }

  function saveFavs() {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favSet)));
    } catch (_) {}
  }

  function loadState() {
    let parsed = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (_) {}
    const base = {
      leftWidth: 0, layoutVersion:3, locked:false, prefix:"", suffix:"", color:true, original:false, displayModeVersion:1, chime:false, calm:false,
      activePanel: "",
      enterToGen: true,
      posPrompt: "@hgkstyle, 1girl, solo, dark brown hair, loose ponytail, brown eyes, smile, closed mouth, white shirt, sitting by sunlit window, warm afternoon light",
      negPrompt: DEFAULT_NEG,
      mode: "auto",
      unet: "",
      clip: "",
      clipType: "stable_diffusion",
      vae: "",
      ckpt: "",
      width: 832,
      height: 1216,
      steps: 8,
      cfg: 1.0,
      sampler: "euler",
      scheduler: "simple",
      batch: 1,
      seed: "",
      loras: [],
      lorasInit: false,
      snapref: { enabled: false, mode: "Character", fidelity: 1.0, adapter: "", images: [] },
    };
    if(mossStudio)Object.assign(base,{
      mode:"split",unet:"moss_image_base_bf16.safetensors",
      clip:"qwen3.5_9b_int8_convrot.safetensors",clipType:"moss_image",vae:"flux2-vae_small.safetensors",
      width:1024,height:1024,steps:8,cfg:1,sampler:"euler",scheduler:"simple",
      lorasInit:true,loras:[{name:mossTurbo,strength:1,enabled:true}],
      posPrompt:"一幅手绘动画插画。傍晚的海边小镇，一位穿浅蓝色连衣裙的年轻女子推着自行车走上石板坡道。海风吹起她的短发，远处的海面闪着金色的碎光，路边白墙上落着斑驳的树影。",
      negPrompt:""
    });
    if(moss4Sft)Object.assign(base,{
      unet:"moss_image_sft_int8_convrot.safetensors",width:832,height:1216,
      steps:4,cfg:1,scheduler:"normal",
      loras:[{name:mossDistilled,strength:1,enabled:true},...(localDefaults.sftStyles||[])],
      posPrompt:""
    });
    const merged = parsed ? { ...base, ...parsed } : base;
    if(parsed?.layoutVersion!==3)merged.leftWidth=0;
    // Switch legacy installs to a single lightweight frame, once.
    if(parsed?.displayModeVersion!==1)merged.original=false;
    merged.snapref = { ...base.snapref, ...(merged.snapref || {}) };
    if (typeof merged.activePanel !== "string") merged.activePanel = "";
    if (!Array.isArray(merged.snapref.images)) merged.snapref.images = [];
    if (!Array.isArray(merged.loras)) merged.loras = [];
    return merged;
  }

  function saveState() {
    syncPromptRows();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  const $ = (id) => document.getElementById(id);

  function showToast(msg, ms = 2200) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add("hidden"), ms);
  }

  function setStatus(mode, text) {
    $("statusDot").className = "dot " + mode;
    $("statusText").textContent = text;
  }

  function imageUrl(item) {
    const p = new URLSearchParams({
      filename: item.filename,
      subfolder: item.subfolder || "",
      type: item.type || "output",
    });
    return "/view?" + p.toString();
  }

  function imgKey(item) {
    return `${item.subfolder || ""}/${item.filename}`;
  }

  // Shared controls and accessible monochrome icons
  const paths = {
    spark:"M10 2Q10 12 1 13Q10 14 10 23Q11 14 20 13Q11 12 10 2ZM19 2v6m-3-3h6",
    phone:"M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2M11 19h2",
    nodes:"M3 4h6v6H3zM15 14h6v6h-6zM9 7h3v10h3",
    gear:"M4 7h8m4 0h4M4 17h3m4 0h9M12 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
    pin:"M9 3h10l-1 3v5l3 3v1H7v-1l3-3V6zM14 15v7",
    search:"M18 10a7 7 0 1 0-14 0a7 7 0 1 0 14 0m-2 5 5 6",
    close:"M6 6l12 12M6 18 18 6", clock:"M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0M12 7v5l3 2",
    list:"M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5",
    layers:"M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
    stop:"M5 5h14v14H5z",paste:"M8 5H4v16h16V5h-4M8 3h8v4H8zM8 12h8M8 16h5",
    focus:"M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5",
    copy:"M8 8h12v13H8zM4 16V3h12",reuse:"M4 11a8 8 0 1 1 1 6M3 5v7h7",
    download:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
    grid:"M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    filter:"M2 5h20l-8 9v5l-4 2v-7z",left:"M15 5l-7 7 7 7",right:"M9 5l7 7-7 7",
    star:"M12 2l3 6.6 7 .8-5 5 1.3 7-6.3-3.5-6.3 3.5 1.3-7-5-5 7-.8z",
    zoom:"M17 10a7 7 0 1 0-14 0a7 7 0 1 0 14 0m-2 5 6 6M7 10h6m-3-3v6",
    lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
    dice:"M3 3h18v18H3zM7 7h.5m4.5 5h.5m4.5 5h.5M7 17h.5M17 7h.5"
  };
  function icon(el, key, solid=false) {
    const ns="http://www.w3.org/2000/svg";
    const svg=document.createElementNS(ns,"svg"), p=document.createElementNS(ns,"path");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    p.setAttribute("d",paths[key]);
    for(const [k,v] of Object.entries({stroke:"currentColor",fill:solid?"currentColor":"none","stroke-width":1.7,"stroke-linecap":"round","stroke-linejoin":"round"})) p.setAttribute(k,v);
    svg.append(p);
    el.querySelector("svg")?.remove();
    el.prepend(svg);
    if(el.title) el.setAttribute("aria-label",el.title);
  }
  function el(type, text="", cls="") {
    const n=document.createElement(type);
    n.className=cls;
    n.textContent=text;
    return n;
  }
  function action(name, fn, cls="") {
    const b=el("button",name,cls);
    b.type="button";
    b.onclick=fn;
    return b;
  }
  const sheet=$("sheet"), section=$("sheetBody");
  function panel(title,key="") {
    sheet.dataset.view=key;
    $("sheetTitle").textContent=title;
    section.replaceChildren();
    if(!sheet.open) sheet.showModal();
    sheet.scrollTop=0;
    return section;
  }
  function field(title,node) {
    const line=el("label",title);
    line.append(node);
    return line;
  }
  function check(label,value,change) {
    const line=el("label",label,"check"), box=el("input");
    box.type="checkbox";box.checked=value;box.onchange=()=>change(box.checked);
    line.prepend(box);
    return line;
  }
  function row(...items) {const r=el("div","","row3");r.append(...items);return r;}
  function download(url,name) {
    const a=el("a");a.href=url;a.download=name;a.click();
  }
  // Keep quick clicks visible without moving controls or delaying their actions.
  const pressTimers=new WeakMap();
  function showPress(button){
    if(!button || button.disabled)return;
    clearTimeout(pressTimers.get(button));
    button.classList.add("pressed");
    pressTimers.set(button,setTimeout(()=>{
      button.classList.remove("pressed");
      pressTimers.delete(button);
    },145));
  }
  function bindShell() {
    $("genRow").addEventListener("click",event=>showPress(event.target.closest("button")),true);
    $("btnLockSeed").replaceChildren();
    document.querySelectorAll("[data-icon]").forEach(n=>icon(n,n.dataset.icon));
    for(const [id,key] of Object.entries({btnPrevImg:"left",btnNextImg:"right",btnSaveImg:"download",btnFullscreen:"zoom",btnRefreshHistory:"reuse",btnFilterFav:"star",btnStarCur:"star"})) {
      $(id).replaceChildren();icon($(id),key);
    }
    $("closeSheet").onclick=()=>sheet.close();
    sheet.onclick=e=>{if(e.target===sheet) {
      const b=sheet.getBoundingClientRect();
      if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom) sheet.close();
    }};
    $("paneResizer").title="拖动调整宽度 · 双击恢复默认";
    document.addEventListener("pointerdown",e=>{
      if(state.activePanel && !sheet.open && !$("paramsDrawer").contains(e.target) && !$("genRow")?.contains(e.target)){
        state.activePanel="";syncDockUI();saveState();
      }
      const b=e.target.closest("button");
      if(!b || b.closest("#genRow") || document.body.classList.contains("calm") || matchMedia("(prefers-reduced-motion: reduce)").matches)return;
      const r=b.getBoundingClientRect(), wave=el("span","","touchWave");
      const size=Math.min(74,r.width,r.height*1.6);
      Object.assign(wave.style,{width:size+"px",height:size+"px",left:(e.clientX-size/2)+"px",top:(e.clientY-size/2)+"px"});
      (sheet.open?sheet:document.body).append(wave);
      setTimeout(()=>wave.remove(),500);
    });
    $("paneResizer").ondblclick=()=>{state.leftWidth=0;setWidth();saveState();};
    window.addEventListener("resize",setWidth);
    $("settings").onclick=()=>{
      const file=el("input");file.type="file";file.accept=".json";file.hidden=true;
      file.onchange=async()=>{
        try {
          const data=JSON.parse(await file.files[0].text());
          if(data.studio!==3 || typeof data.values?.posPrompt!=="string") throw Error();
          const base=loadState();
          for(const k of Object.keys(base)) {
            const val=data.values[k];
            if(k==="snapref" || k==="activePanel" || val==null) continue;
            if(k==="loras" && Array.isArray(val)) state.loras=val.filter(x=>typeof x?.name==="string"&&Number.isFinite(+x.strength));
            else if(typeof val===typeof base[k] && typeof val!=="object") state[k]=val;
          }
          state.activePanel="";lockSeed=!!state.locked;
          document.body.classList.toggle("calm",state.calm);
          initDefaultsFromBootstrap();syncUIFromState();sheet.close();showToast("设置已导入");
        } catch {sheet.close();showToast("请选择画室 3.0 导出的设置");}
      };
      panel("画室偏好").append(
        action("发送当前配置到手机",sendMobileMix,"primary"),
        el("small","仅共享模型、LoRA、画幅和采样参数。同一 ComfyUI 用户下的手机可在「预设」中接收最新一份，不含提示词、种子或参考图。"),
        check("减少动画",state.calm,v=>{state.calm=v;document.body.classList.toggle("calm",v);saveState();}),
        check("完成时播放轻提示音",state.chime,v=>{state.chime=v;if(v)ring();saveState();}),
        check("提示词高亮",state.color,v=>{state.color=v;paint();saveState();}),
        check("主画布直接显示 PNG 原图（较慢）",state.original,v=>{state.original=v;saveState();renderedMainUrl="";renderViewerAndHistory();}),
        action("恢复默认栏宽",()=>{$("paneResizer").ondblclick();sheet.close();}),
        el("small","仅导出当前提示词、固定词及参数。图片、历史、队列和参考图不导出。换主机后可在这里导入。"),
        row(action("导出设置",()=>{
          const {snapref,activePanel,...values}=state;
          const u=URL.createObjectURL(new Blob([JSON.stringify({studio:3,values})],{type:"application/json"}));
          download(u,"Studio-3.json");setTimeout(()=>URL.revokeObjectURL(u),5000);
        }),action("导入设置",()=>file.click())),file,
        el("small","Tab 专注看图 · ← → 翻页 · 双击分栏线重置 · Ctrl+F 搜索 · Alt+点击停用标签 · Ctrl+滚轮调权重")
      );
    };
    document.body.classList.toggle("calm",state.calm);
  }
  function setWidth(){
    const w=state.leftWidth||innerWidth*.33;
    document.documentElement.style.setProperty("--left-w",Math.round(Math.max(340,Math.min(760,w)))+"px");
  }
  function version(name) {
    const m=shortLoraName(name).match(/hgk[_ -]anima[_ -]v(\d+)([_-]mask)?/i);
    return m?"V"+m[1]+(m[2]?" M":""):shortLoraName(name);
  }
  const chosen=new Set(),cards=new Map();
  let styleFilter="",hours=0,selecting=false,unseen=0,displayId=0,selectedKey="",recentRequest=0;
  const currentItem=()=>visibleImages()[currentIndex];
  const styles=item=>(item.loras||[]).map(version);
  function visibleImages(){
    return recentImages.filter(im=>(!favOnly||favSet.has(imgKey(im)))&&
      (!styleFilter||styles(im).includes(styleFilter))&&(!hours||im.mtime>Date.now()/1000-hours*3600));
  }
  function previewUrl(im,size=1280){
    if(im.type&&im.type!=="output")return imageUrl(im);
    const params=new URLSearchParams({filename:im.filename,subfolder:im.subfolder||"",size,t:im.mtime||0});
    return "/studio/api/preview?"+params;
  }
  function atLatest(){return currentIndex===0&&!styleFilter&&!hours&&!favOnly;}
  function following(){return atLatest()&&$("lightbox").classList.contains("hidden")&&!$("studioApp").classList.contains("focus");}
  function setUnseen(count){
    unseen=count;
    $("fresh").classList.toggle("hidden",!count);
    if(count)$("fresh").textContent="↑ "+count+" 张新图";
  }
  function updateRecent(images,follow,added){
    const old=currentItem();
    recentImages=images;
    currentIndex=follow||!old?0:Math.max(0,visibleImages().findIndex(i=>imgKey(i)===imgKey(old)));
    if(!follow&&added)setUnseen(unseen+added);
    renderViewerAndHistory();
    if(follow)$("historyList").scrollTop=0;
  }
  function receive(items){
    const follow=following(),keys=new Set(items.map(imgKey));
    // Start the selected frame before the thumbnail grid requests any images.
    if(follow && items.length){
      const url=frameUrl(items[0],state.original);
      warmFrames.set(url,loadFrame(url));
    }
    recentRequest++;
    updateRecent([...items,...recentImages.filter(im=>!keys.has(imgKey(im)))],follow,items.length);
  }
  async function refreshRecent(first=false){
    const id=++recentRequest;
    try{
      const r=await fetch("/studio/api/recent?limit=300",{cache:"no-store"});
      if(!r.ok)throw Error();
      const data=await r.json();
      if(id!==recentRequest)return;
      const images=data.images||[],follow=first||following();
      const known=new Set(recentImages.map(imgKey));
      let added=0;
      while(added<images.length&&!known.has(imgKey(images[added])))added++;
      updateRecent(images,follow,added);
    }catch{showToast("刷新历史记录失败");}
  }
  function pulse(node,cls){
    node.classList.remove(cls);
    requestAnimationFrame(()=>{node.classList.add(cls);});
  }
  function markStar(button,on){
    if(button.dataset.star===String(on))return;
    button.dataset.star=String(on);
    if(on&&!button.classList.contains("fav"))pulse(button,"bump");
    button.classList.toggle("fav",on);
    button.replaceChildren();icon(button,"star",on);
    button.style.color=on?"#ffe2a0":"";
  }
  function toggleFavorite(item){
    const k=imgKey(item);
    if(favSet.has(k))favSet.delete(k);else favSet.add(k);
    saveFavs();renderViewerAndHistory();
  }
  function renderViewerAndHistory(){
    const list=visibleImages(),rail=$("historyList");
    $("historyCount").textContent=list.length;
    const keep=new Set(list.map(imgKey));
    for(const [k,card] of cards)if(!keep.has(k)){card.remove();cards.delete(k);}
    list.forEach((item,i)=>{
      const k=imgKey(item);
      let card=cards.get(k);
      if(!card){
        card=el("div","","hist-card");cards.set(k,card);
        const im=el("img"),tag=el("span","","hist-tag");
        im.alt=item.filename;im.draggable=false;im.loading="lazy";im.decoding="async";im.fetchPriority="low";
        const star=action("",e=>{e.stopPropagation();toggleFavorite(card.item);},"hist-star");
        const copy=action("",e=>{e.stopPropagation();copyOriginal(card.item);},"hist-copy");
        copy.title="复制原图";icon(copy,"copy");
        star.title="收藏";card.append(im,star,copy,tag);
        card.draggable=true;
        card.ondragstart=e=>{draggedStudioItem=card.item;e.dataTransfer.setData("application/x-studio-image",JSON.stringify(card.item));};
        card.ondragend=()=>{draggedStudioItem=null;$("importDropOverlay").classList.add("hidden");};
        card.onclick=e=>{
          if(e.ctrlKey||e.metaKey||selecting){toggleSelect(card.item);return;}
          $("rightPane").classList.remove("wide");go(card.index);
        };
        if(i<10)card.classList.add("enter");
      }
      card.item=item;card.index=i;
      card.firstChild.style.aspectRatio=item.width && item.height
        ? "auto "+item.width+" / "+item.height : "";
      const url=previewUrl(item,256);
      if(card.dataset.url!==url){
        card.dataset.url=url;const im=card.firstChild;
        im.onerror=()=>{im.onerror=null;im.src=imageUrl(item)+"&preview=webp;55";};im.src=url;
      }
      markStar(card.children[1],favSet.has(k));
      const label=styles(item).join(" + ")||"#"+(i+1);
      if(card.lastChild.textContent!==label)card.lastChild.textContent=label;
      card.classList.toggle("selected",chosen.has(k));
      if(rail.children[i]!==card)rail.insertBefore(card,rail.children[i]||null);
    });
    currentIndex=Math.min(currentIndex,Math.max(0,list.length-1));
    go(currentIndex,false,list);
  }
  // Measure before detaching the ID: both the fitted size and the lightbox
  // transform are ID-dependent. Freeze the outgoing pixels in host coordinates.
  function swapFrame(id,next,animate=true){
    const old=$(id),host=old.parentElement;
    const fade=animate && old.naturalWidth && old.offsetWidth &&
      !document.body.classList.contains("calm") && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box=fade && old.getBoundingClientRect();
    const bounds=fade && host.getBoundingClientRect();
    next.id=id;next.alt=old.alt;next.className=old.className;
    if(!fade){
      host.querySelectorAll(".outgoing-image").forEach(n=>n.remove());
      old.replaceWith(next);
      return;
    }
    old.removeAttribute("id");
    old.className="outgoing-image";
    old.alt="";old.setAttribute("aria-hidden","true");
    old.style.cssText="position:absolute;pointer-events:none;transform:none;transition:none";
    Object.assign(old.style,{
      left:(box.left-bounds.left)+"px",top:(box.top-bounds.top)+"px",
      width:box.width+"px",height:box.height+"px"
    });
    // Earlier transitions stay on top until they finish, even during fast paging.
    old.before(next);
    const animation=old.animate([{opacity:1},{opacity:0}],{duration:160,easing:"ease-out",fill:"forwards"});
    animation.onfinish=animation.oncancel=()=>old.remove();
  }
  const warmFrames=new Map();
  function frameUrl(item,original){
    return original?imageUrl(item)+"&t="+(item.mtime||0):previewUrl(item);
  }
  function loadFrame(src,priority="high"){
    const image=warmFrames.get(src)||new Image();
    warmFrames.delete(src);
    image.fetchPriority=priority;
    if(!image.hasAttribute("src"))image.src=src;
    return image;
  }
  function preloadNeighbors(items,original){
    const urls=items.filter(Boolean).map(item=>frameUrl(item,original));
    for(const key of warmFrames.keys())if(!urls.includes(key))warmFrames.delete(key);
    if(navigator.connection?.saveData)return;
    for(const url of urls)if(!warmFrames.has(url))warmFrames.set(url,loadFrame(url,"low"));
  }
  // Keep the copy target tied to the decoded frame while another image loads.
  const frameItems=new WeakMap();
  function displayedItem(){
    const frame=$("lightbox").classList.contains("hidden")?$("mainImage"):$("lightboxImg");
    return frameItems.get(frame);
  }
  async function showMainFrame(item,id,original,adjacent){
    const incoming=loadFrame(frameUrl(item,original));
    try {await incoming.decode();}
    catch {
      if(id!==displayId)return;
      if(!original)return showMainFrame(item,id,true,adjacent);
      $("imageNote").textContent="原图加载失败";renderedMainUrl="";return;
    }
    if(id!==displayId)return;
    incoming.dataset.key=imgKey(item);
    frameItems.set(incoming,item);
    swapFrame("mainImage",incoming);
    $("copyImage").disabled=false;
    incoming.classList.add("visible");
    bindMainImage(incoming);
    $("imageNote").textContent=(original?"原图":"预览")+" · "+incoming.naturalWidth+" × "+incoming.naturalHeight;
    setTimeout(()=>{
      if(id===displayId && !isGenerating)preloadNeighbors(adjacent,original);
    },400);
  }
  function go(idx,scroll=true,list=visibleImages()){
    if(list.length&&(idx<0||idx>=list.length))return;
    currentIndex=idx;
    const item=list[idx],main=$("mainImage");
    if(item&&atLatest()&&unseen)setUnseen(0);
    cards.get(selectedKey)?.classList.remove("active");
    selectedKey=item?imgKey(item):"";
    const card=cards.get(selectedKey);
    card?.classList.add("active");
    if(scroll)card?.scrollIntoView({block:"nearest"});
    $("emptyStage").classList.toggle("hidden",!!item);
    if(!item){
      frameItems.delete(main);
      $("copyImage").disabled=true;
      displayId++;renderedMainUrl="";main.removeAttribute("src");main.classList.remove("visible");
      $("imageNote").textContent="";$("stageInfo").textContent=recentImages.length?"没有符合筛选的图片":"准备就绪";
      main.parentElement.querySelectorAll(".outgoing-image").forEach(n=>n.remove());return;
    }
    $("stageInfo").textContent=(idx+1)+" / "+list.length+"    ·    "+(styles(item).join(" + ")||item.filename);
    $("stageInfo").title=item.filename;
    markStar($("btnStarCur"),favSet.has(selectedKey));
    const url=frameUrl(item,state.original);
    if(renderedMainUrl===url)return;
    renderedMainUrl=url;
    const id=++displayId;
    if(!$("lightbox").classList.contains("hidden"))openOriginal(item);
    if(main.getAttribute("src")===url && main.naturalWidth){
      $("imageNote").textContent=(state.original?"原图":"预览")+" · "+main.naturalWidth+" × "+main.naturalHeight;
      return;
    }
    setTimeout(()=>{
      if(displayId===id && renderedMainUrl===url && $("mainImage").dataset.key!==imgKey(item))$("imageNote").textContent="加载中";
    },350);
    showMainFrame(item,id,state.original,[list[idx-1],list[idx+1]]);
  }
  async function originalPng(item){
    const response=await fetch(frameUrl(item,true));
    if(!response.ok)throw Error("读取原图失败");
    const blob=await response.blob();
    if(blob.type==="image/png")return blob;
    const bitmap=await createImageBitmap(blob);
    const canvas=el("canvas");
    try{
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      canvas.getContext("2d").drawImage(bitmap,0,0);
    }finally{bitmap.close();}
    return new Promise((resolve,reject)=>canvas.toBlob(
      png=>png?resolve(png):reject(Error("图片转换失败")),"image/png"));
  }
  let copyingImage=false;
  async function copyOriginal(item){
    if(!item)return showToast("请等图片加载完成");
    if(copyingImage)return;
    if(!navigator.clipboard?.write||!window.ClipboardItem){
      return showToast("浏览器不支持直接复制，请在全屏原图上右键复制图片",4200);
    }
    copyingImage=true;
    const notice=setTimeout(()=>showToast("正在复制原图…",10000),300);
    try{
      // Start the clipboard write during the user gesture, before the fetch resolves.
      const png=originalPng(item);
      png.catch(()=>{}); // A denied clipboard request may never consume the image.
      await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
      showToast("已复制原图");
    }catch(error){
      showToast(error.name==="NotAllowedError"?"请允许浏览器访问剪贴板，或在全屏原图上右键复制图片":"复制失败，请在全屏原图上右键复制图片",4200);
    }finally{
      clearTimeout(notice);copyingImage=false;
    }
  }
  function imageMenu(item){
    panel("图片操作").append(el("small",item.filename),action("复用生成参数",()=>{sheet.close();importStudioHistoryItem(item);}),
      action("复制正面提示词",async()=>{
        sheet.close();
        try{
          const buf=await (await fetch(imageUrl(item))).arrayBuffer();
          const png=await parsePngTextChunks(buf);
          const meta=extractComfyPromptMeta(JSON.parse(png.chunks.prompt),null);
          if(!meta?.posPrompt)throw Error();
          await navigator.clipboard.writeText(meta.posPrompt);showToast("已复制提示词");
        }catch{showToast("未读到 ComfyUI 提示词或剪贴板权限受限");}
      }),action("保存原图",()=>{sheet.close();download(imageUrl(item),item.filename);}),
      action(chosen.has(imgKey(item))?"取消选择":"加入多选",()=>{sheet.close();toggleSelect(item);}));
  }
  let zoom=1,dx=0,dy=0,pan=null;
  function zoomAt(factor,x=0,y=0){
    const img=$("lightboxImg");if(!img.naturalWidth)return;
    const next=factor?Math.max(.03,Math.min(12,factor)):Math.min(innerWidth/img.naturalWidth,innerHeight/img.naturalHeight,1);
    dx=factor?x-(x-dx)*next/zoom:0;dy=factor?y-(y-dy)*next/zoom:0;zoom=next;
    img.style.transform="translate(-50%,-50%) translate("+dx+"px,"+dy+"px) scale("+zoom+")";
    $("zoomText").textContent=img.naturalWidth+" × "+img.naturalHeight+" · "+Math.round(zoom*100)+"%";
  }
  let originalRequest=0;
  async function openOriginal(item){
    if(!item)return;
    const request=++originalRequest,box=$("lightbox");
    const opening=box.classList.contains("hidden");
    const src=frameUrl(item,true);
    const incoming=new Image();
    incoming.src=src;
    const mainId=displayId;
    if(!opening)$("zoomText").textContent="读取原图…";
    try {await incoming.decode();}
    catch {
      if(request===originalRequest && mainId===displayId)showToast("原图读取失败");
      return;
    }
    if(request!==originalRequest || mainId!==displayId || (!opening && box.classList.contains("hidden")))return;
    pan=null;
    incoming.style.transition="none";
    frameItems.set(incoming,item);
    swapFrame("lightboxImg",incoming,!opening);
    bindOriginalImage(incoming);
    zoomAt(0);
    box.classList.remove("hidden");
    requestAnimationFrame(()=>requestAnimationFrame(()=>incoming.style.removeProperty("transition")));
  }
  function bindMainImage(img){
    img.onclick = () => $("btnFullscreen").click();
    img.draggable = true;
    img.ondragstart = (ev) => {
      const list = visibleImages();
      if (!list.length) return;
      const item = list[currentIndex];
      draggedStudioItem = item;
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "copy";
        try {
          ev.dataTransfer.setData("application/x-studio-image", JSON.stringify(item));
          ev.dataTransfer.setData("text/plain", item.filename || "");
        } catch (_) {}
      }
    };
    img.ondragend = () => {
      draggedStudioItem = null;
      const impOv = $("importDropOverlay");
      if (impOv) impOv.classList.add("hidden");
    };
  }
  function bindGallery(){
    $("btnFullscreen").onclick=()=>openOriginal(currentItem());
    $("focus").onclick=()=>{$("studioApp").classList.toggle("focus");};
    $("reuse").onclick=()=>{if(currentItem())importStudioHistoryItem(currentItem());};
    $("copyImage").onclick=$("btnLbCopy").onclick=()=>copyOriginal(displayedItem());
    $("moreImage").onclick=()=>{const item=displayedItem();if(item)imageMenu(item);};
    $("fresh").onclick=()=>{
      setUnseen(0);styleFilter="";hours=0;favOnly=false;currentIndex=0;
      markStar($("btnFilterFav"),false);$("btnFilterFav").classList.remove("active");
      selectionUI();renderViewerAndHistory();$("historyList").scrollTop=0;
    };
    $("layout").onclick=()=>{
      const c=$("rightPane").classList,d=c.contains("dual"),w=c.contains("wide");
      c.toggle("wide",d);c.toggle("dual",!d&&!w);
    };
    $("filters").onclick=()=>{
      const style=el("select"),time=el("select");
      style.append(new Option("全部风格",""));
      for(const v of new Set(recentImages.flatMap(styles)))style.append(new Option(v,v));
      style.value=styleFilter;
      for(const [n,v] of [["全部时间",0],["最近一小时",1],["最近六小时",6],["最近一天",24]])time.append(new Option(n,v));
      time.value=hours;
      panel("筛选图库").append(field("LoRA",style),field("生成时间",time),
        check("点击图片进行多选",selecting,v=>{selecting=v;selectionUI();}),
        el("small","按住 Ctrl 点击多选，主图下方的「•••」可复用参数。"),
        action("应用",()=>{styleFilter=style.value;hours=+time.value;sheet.close();currentIndex=0;selectionUI();renderViewerAndHistory();},"primary"));
    };
    $("unselect").onclick=()=>{chosen.clear();selecting=false;selectionUI();renderViewerAndHistory();};
    $("downloadMany").onclick=async()=>{
      for(const item of recentImages.filter(im=>chosen.has(imgKey(im)))){
        download(imageUrl(item),item.filename);await new Promise(resolve=>setTimeout(resolve,340));
      }
    };
    let quietTimer;
    $("centerPane").onpointermove=()=>{
      $("centerPane").classList.remove("quiet");clearTimeout(quietTimer);
      quietTimer=setTimeout(()=>{if(!document.querySelector(".floating:hover"))$("centerPane").classList.add("quiet");},1800);
    };
    bindOriginalImage($("lightboxImg"));
    $("lightbox").addEventListener("wheel",e=>{
      e.preventDefault();zoomAt(zoom*Math.exp(-e.deltaY*.0015),e.clientX-innerWidth/2,e.clientY-innerHeight/2);
    },{passive:false});
    document.querySelectorAll("[data-zoom]").forEach(b=>b.onclick=()=>zoomAt(+b.dataset.zoom));
  }
  function bindOriginalImage(img){
    img.draggable=false;
    img.ondblclick=()=>zoomAt(0);
    img.onpointerdown=e=>{if(e.button!==0)return;pan={x:e.clientX-dx,y:e.clientY-dy};img.setPointerCapture(e.pointerId);};
    img.onpointermove=e=>{if(pan){dx=e.clientX-pan.x;dy=e.clientY-pan.y;zoomAt(zoom);}};
    img.onlostpointercapture=()=>{pan=null;};
  }

  function fillSelect(sel, items, preferred) {
    sel.innerHTML = "";
    const list = items && items.length ? items : ["(无可用)"];
    list.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      sel.appendChild(opt);
    });
    if (preferred && list.includes(preferred)) sel.value = preferred;
    else if (list.length) sel.value = list[0];
    return sel.value;
  }

  function pickMatch(list, patterns) {
    if (!list || !list.length) return "";
    for (const pat of patterns) {
      const found = list.find((x) => x.toLowerCase().includes(pat));
      if (found) return found;
    }
    return list[0];
  }

  const mossLabels={base:"Base",heal:"Heal",sft:"SFT"};
  function mossKind(name){
    const file=shortLoraName(name).toLowerCase();
    return /moss/.test(file) ? file.match(/(?:^|[-_. ])(base|heal|sft)(?:$|[-_. ])/i)?.[1] || "" : "";
  }
  function acceleratorKind(name){
    const file=shortLoraName(name).toLowerCase();
    const local=file.match(/^极速(?:4|8)步(?:蒸馏)?[_ -](base|sft|heal)(?:专用|[_ -]|$)/);
    if(local)return local[1];
    if(/^moss_sft_4step_/.test(file))return "sft";
    if(/^hgk[-_]/.test(file))return "";
    if(/^(helives_v1[ab]|lodestones_dmd|lora_dmd2)$/.test(file) || /hades.*moss.*turbo.*faithful/.test(file))return "base";
    if(!/(?:^|[-_. ])(?:turbo|dmd2?|ladd\d*)(?:$|[-_. ])/.test(file))return "";
    if(!/moss|8[-_ ]?steps?|helives|lodestones/.test(file))return "";
    return file.match(/(?:^|[-_. ])(heal|sft|base)(?:$|[-_. ])/)?.[1] || "";
  }
  function fourStep(name){
    return /^(?:极速4步|moss_sft_4step_)/i.test(shortLoraName(name));
  }
  function speedLabel(name){
    if(!name)return "原速";
    const f=shortLoraName(name);
    if(fourStep(name))return "蒸馏";
    if(/^极速8步_SFT/i.test(f))return "DMD";
    if(/faithful/i.test(f))return "Faithful";
    if(/dmd2/i.test(f))return "DMD2";
    if(/dmd/i.test(f))return "DMD";
    const suffix=f.match(/[_-](v\d+[ab])\b/i)?.[1];
    return suffix?"Turbo "+suffix:"Turbo";
  }
  function speedOptions(kind){
    return bootstrap.loras.filter(name=>acceleratorKind(name)===kind);
  }
  function activeSpeed(){
    return state.loras.find(l=>l.enabled!==false && acceleratorKind(l.name));
  }
  function mossModel(kind){
    const models=bootstrap.unets.filter(n=>mossKind(n)===kind);
    return [state.unet,state.mossVariants?.[kind],models.find(n=>/bf16/i.test(n)),models[0]].find(n=>models.includes(n));
  }
  // Keep sampling choices independent of the prompt, seed, resolution and style LoRAs.
  function rememberMoss(){
    const kind=mossKind(state.unet);
    if(!kind || state.mode==="ckpt")return;
    const item=activeSpeed(),name=item?.name||"";
    if(item && acceleratorKind(name)!==kind)return;
    (state.mossVariants??={})[kind]=state.unet;
    state.mossRecipes??={};
    const recipe=state.mossRecipes[state.unet]??={};
    recipe.last=name;
    const {steps,cfg,sampler,scheduler}=state;
    recipe[name||"standard"]={steps,cfg,sampler,scheduler,strength:item?.strength??1};
  }
  function applyMoss(unet,requested){
    const kind=mossKind(unet),options=speedOptions(kind);
    const recipe=state.mossRecipes?.[unet]||{};
    const preferred=(moss4Sft && options.find(fourStep))
      ||options.find(n=>shortLoraName(n)===shortLoraName(mossTurbo))
      ||options.find(n=>/turbo|helives|极速8步/i.test(n))||options.find(n=>!fourStep(n))||options[0];
    const choice=requested??recipe.last??preferred;
    const name=options.includes(choice)?choice:"";
    const saved=recipe[name||"standard"];
    const keepEncoder=state.mode!=="ckpt" && state.clipType==="moss_image";
    const clip=(keepEncoder && bootstrap.clips.includes(state.clip) && /qwen3[._]5/i.test(state.clip) && state.clip)
      ||bootstrap.clips.find(n=>/qwen3[._]5.*9b.*int8/i.test(n))||bootstrap.clips.find(n=>/qwen3[._]5/i.test(n));
    const vae=(keepEncoder && bootstrap.vaes.includes(state.vae) && /flux2[-_]vae/i.test(state.vae) && state.vae)
      ||bootstrap.vaes.find(n=>/flux2[-_]vae_small/i.test(n))||bootstrap.vaes.find(n=>/flux2[-_]vae/i.test(n));
    if(!clip || !vae || !bootstrap.clip_types.includes("moss_image")){
      showToast("缺少 MOSS 编码器或 Flux2 VAE，未切换底模");
      $("unetSelect").value=state.unet;
      return false;
    }
    const sampler=saved?.sampler??(name?"euler":"er_sde");
    const scheduler=saved?.scheduler??(fourStep(name)?"normal":"simple");
    Object.assign(state,{mode:"split",unet,clip,vae,clipType:"moss_image",lorasInit:true,
      steps:saved?.steps??(fourStep(name)?4:name?8:25),cfg:saved?.cfg??(name?1:2.5),
      sampler:bootstrap.samplers.includes(sampler)?sampler:pickMatch(bootstrap.samplers,["euler"]),
      scheduler:bootstrap.schedulers.includes(scheduler)?scheduler:pickMatch(bootstrap.schedulers,["simple"])});
    state.snapref.enabled=false;
    state.loras=state.loras.filter(l=>!acceleratorKind(l.name));
    for(const l of state.loras)if(/anima|hgk/i.test(l.name)&&!/moss/i.test(l.name))l.enabled=false;
    if(name)state.loras.unshift({name,strength:saved?.strength??1,enabled:true});
    return true;
  }
  function selectMoss(unet,speed,disabledItem){
    rememberMoss();
    if(!applyMoss(unet,speed))return;
    if(disabledItem)state.loras.unshift({...disabledItem,enabled:false,tagLinked:false});
    syncSpeedText(!!speed);
    saveState();syncUIFromState();
    showToast(mossLabels[mossKind(unet)]+" · "+speedLabel(activeSpeed()?.name)+" · "+state.steps+" 步 · CFG "+state.cfg,1500);
  }
  function handleAccelerator(name,enabled,disabledItem){
    const kind=acceleratorKind(name);
    if(!kind || state.mode==="ckpt" || !mossKind(state.unet))return false;
    if(enabled && (kind!==mossKind(state.unet)||!bootstrap.loras.includes(name))){
      showToast("请先选择对应的 "+mossLabels[kind]+" 底模，并检查加速文件");
      renderLoras();
    }else{
      selectMoss(state.unet,enabled?name:"",disabledItem);
    }
    return true;
  }
  function renderMossBar(){
    const kind=state.mode!=="ckpt" && mossKind(state.unet);
    mossRef.sync();
    kj.sync();
    $("mossBar").classList.toggle("hidden",!kind||!bootstrap);
    if(!kind||!bootstrap)return;
    const models=$("mossModels"),speed=$("mossSpeed");
    models.replaceChildren();
    for(const [k,label] of Object.entries(mossLabels)){
      const unet=mossModel(k);
      if(!unet)continue;
      const b=action(label,()=>{if(state.unet!==unet)selectMoss(unet);});
      b.title=unet;
      b.setAttribute("aria-pressed",String(k===kind));
      models.append(b);
    }
    const selected=activeSpeed()?.name||"";
    speed.replaceChildren();
    const options=speedOptions(kind);
    for(const name of ["",...options]){
      const steps=name===selected?state.steps:state.mossRecipes?.[state.unet]?.[name||"standard"]?.steps??(fourStep(name)?4:name?8:25);
      const option=new Option(speedLabel(name)+" · "+steps+" 步",name);
      option.title=name||"不使用加速 LoRA";
      speed.add(option);
    }
    speed.value=selected;
    speed.disabled=!options.length;
    speed.classList.toggle("fast",!!selected);
    speed.title=selected||(!options.length?"未安装匹配的加速 LoRA":"不使用加速 LoRA");
    speed.onchange=()=>selectMoss(state.unet,speed.value);
  }

  function initDefaultsFromBootstrap() {
    if (!bootstrap) return;
    const aliases=localDefaults.loraAliases||{};
    for(const item of state.loras){
      const alias=aliases[item.name];
      if(alias && !bootstrap.loras.includes(item.name) && bootstrap.loras.includes(alias))item.name=alias;
    }
    const previous=state.unet;
    if (state.mode === "auto") {
      if (bootstrap.unets.length && (!bootstrap.checkpoints.length || bootstrap.unets.some((u) => u.toLowerCase().includes("anima")))) {
        state.mode = "split";
      } else if (bootstrap.checkpoints.length) {
        state.mode = "ckpt";
      } else {
        state.mode = "split";
      }
    }
    if (!state.unet || !bootstrap.unets.includes(state.unet)) {
      state.unet = (mossStudio && (mossModel("heal")||mossModel("base")||mossModel("sft")))
        || pickMatch(bootstrap.unets, ["anima-turbo-v1.2.", "anima-turbo", "anima", "flux"]);
    }
    if (!state.clip || !bootstrap.clips.includes(state.clip)) {
      state.clip = pickMatch(bootstrap.clips, ["qwen_3", "qwen", "t5", "clip"]);
    }
    if (!state.vae || !bootstrap.vaes.includes(state.vae)) {
      state.vae = pickMatch(bootstrap.vaes, ["qwen_image_vae", "ae", "vae"]);
    }
    if (!state.ckpt || !bootstrap.checkpoints.includes(state.ckpt)) {
      state.ckpt = pickMatch(bootstrap.checkpoints, ["xl", "illustrious", "pony"]);
    }
    if (!state.clipType || !bootstrap.clip_types.includes(state.clipType)) {
      state.clipType = bootstrap.clip_types.includes("stable_diffusion")
        ? "stable_diffusion"
        : bootstrap.clip_types[0] || "stable_diffusion";
    }
    if (!bootstrap.samplers.includes(state.sampler)) {
      state.sampler = bootstrap.samplers.includes("euler") ? "euler" : bootstrap.samplers[0];
    }
    if (!bootstrap.schedulers.includes(state.scheduler)) {
      state.scheduler = bootstrap.schedulers.includes("simple") ? "simple" : bootstrap.schedulers[0];
    }
    const kind=mossKind(state.unet);
    if(kind && state.mode!=="ckpt"){
      const speeds=state.loras.filter(l=>l.enabled!==false&&acceleratorKind(l.name));
      if(previous!==state.unet || state.clipType!=="moss_image" || !/qwen3[._]5/i.test(state.clip) || !/flux2[-_]vae/i.test(state.vae)
          || speeds.length>1 || speeds.some(l=>acceleratorKind(l.name)!==kind||!bootstrap.loras.includes(l.name))){
        applyMoss(state.unet);
      }
    }
    // Default SnapRef adapter
    const adapters = bootstrap.snapref_adapters || [];
    if(!adapters.length || !bootstrap.has_snapref){
      $("dockBtn-snapref").classList.add("hidden");
      if(state.activePanel==="snapref")state.activePanel="";
      state.snapref.enabled=false;
    }
    if (adapters.length && (!state.snapref.adapter || !adapters.includes(state.snapref.adapter))) {
      state.snapref.adapter = adapters[0];
    }
    // Default LoRA auto-init (HGK V5 preferred if available)
    if (!state.lorasInit && bootstrap.loras && bootstrap.loras.length) {
      state.lorasInit = true;
      if (!state.loras.length && !/<lora:/i.test(state.posPrompt || "")) {
        const hit =
          bootstrap.loras.find((x) => x.toLowerCase().includes("hgk_anima_v5-000020")) ||
          bootstrap.loras.find((x) => x.toLowerCase().includes("hgk_anima_v5")) ||
          bootstrap.loras.find((x) => x.toLowerCase().includes("hgk"));
        if (hit) {
          state.loras.push({ name: hit, strength: 1.0, enabled: true });
        }
      }
    }
    saveState();
  }

  function shortLoraName(name) {
    return (name || "").replace(/\.(safetensors|ckpt|pt)$/i, "").split(/[\\/]/).pop();
  }

  function syncRangeFill(rangeEl) {
    if (!rangeEl) return;
    const min = parseFloat(rangeEl.min || "0");
    const max = parseFloat(rangeEl.max || "100");
    const val = parseFloat(rangeEl.value || String(min));
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    rangeEl.style.setProperty("--pct", pct.toFixed(1) + "%");
  }

  function roundStep(val, decimals) {
    const f = 10 ** (decimals || 0);
    return Math.round(val * f) / f;
  }

  function bindStepper({ minusBtn, plusBtn, numInput, rangeInput, min, max, step, decimals = 0, onChange }) {
    const apply = (raw) => {
      let v = parseFloat(raw);
      if (isNaN(v)) v = min;
      v = Math.max(min, Math.min(max, roundStep(v, decimals)));
      if (numInput) numInput.value = decimals > 0 ? v.toFixed(decimals) : String(v);
      if (rangeInput) {
        rangeInput.value = String(v);
        syncRangeFill(rangeInput);
      }
      if (onChange) onChange(v);
    };
    const currentValue=()=>Number.isFinite(numInput.valueAsNumber)?numInput.valueAsNumber:min;
    if (minusBtn) minusBtn.onclick = () => apply(currentValue() - step);
    if (plusBtn) plusBtn.onclick = () => apply(currentValue() + step);
    if (numInput) {
      numInput.onchange = () => apply(numInput.value);
      numInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          apply(numInput.value);
          numInput.blur();
        }
      });
    }
    if (rangeInput) {
      rangeInput.oninput = () => apply(rangeInput.value);
    }
    return apply;
  }

  function annotatedImageName(img) {
    return img.subfolder ? `${img.subfolder}/${img.filename}` : img.filename;
  }

  function renderSnapref() {
    const sr = state.snapref;
    const hasNode = !!(bootstrap && bootstrap.has_snapref);
    const adapters = (bootstrap && bootstrap.snapref_adapters) || [];
    $("snaprefWarn").classList.toggle("hidden", !bootstrap || (hasNode && adapters.length > 0));
    $("snaprefEnabled").checked = !!sr.enabled;
    $("btnClearSnapref").classList.toggle("hidden", sr.images.length === 0);
    $("btnAddSnapref").classList.toggle("hidden", sr.images.length >= 4);

    const fid = Math.max(0, Math.min(1, Number(sr.fidelity ?? 1.0)));
    $("snaprefFidelityInput").value = fid.toFixed(2);
    fillSelect($("snaprefAdapter"), adapters, sr.adapter);

    document.querySelectorAll("#snaprefModes .snapref-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === sr.mode);
    });

    const dz = $("snaprefDropzone");
    dz.classList.toggle("hidden", sr.images.length > 0);

    const list = $("snaprefList");
    list.innerHTML = "";
    sr.images.forEach((img, idx) => {
      const isEnabled = img.enabled !== false;
      const item = document.createElement("div");
      item.className = "snapref-item" + (isEnabled ? "" : " disabled");

      const sw = document.createElement("label");
      sw.className = "ios-switch";
      sw.title = "启用/停用这张参考图";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = isEnabled;
      chk.onchange = () => {
        img.enabled = chk.checked;
        saveState();
        renderSnapref();
      };
      const sl = document.createElement("span");
      sl.className = "ios-slider";
      sw.append(chk, sl);

      const thumb = document.createElement("img");
      thumb.className = "snapref-thumb";
      thumb.src = thumbUrl({ filename: img.filename, subfolder: img.subfolder || "", type: "input" });
      thumb.alt = img.filename;

      const nameEl = document.createElement("span");
      nameEl.className = "snapref-name";
      nameEl.title = img.filename;
      nameEl.textContent = `${idx + 1}. ${img.filename}`;

      item.append(sw, thumb, nameEl);

      if (sr.mode === "Mix") {
        const roleSel = document.createElement("select");
        roleSel.className = "snapref-role";
        [
          ["char", "角色"],
          ["style", "画风"],
          ["cs", "全"],
        ].forEach(([val, label]) => {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = label;
          roleSel.appendChild(opt);
        });
        roleSel.value = img.role || "char";
        roleSel.onchange = () => { img.role = roleSel.value; saveState(); };
        item.appendChild(roleSel);
      }

      const rng = document.createElement("input");
      rng.type = "range";
      rng.className = "inline-range";
      rng.min = "0.1";
      rng.max = "2.0";
      rng.step = "0.05";
      rng.value = Number(img.strength ?? 1.0);
      syncRangeFill(rng);

      const stepper = document.createElement("div");
      stepper.className = "num-stepper";
      const mBtn = document.createElement("button");
      mBtn.type = "button";
      mBtn.className = "step-btn";
      mBtn.textContent = "−";
      const nInp = document.createElement("input");
      nInp.type = "number";
      nInp.min = "0.1";
      nInp.max = "2.0";
      nInp.step = "0.05";
      nInp.value = Number(img.strength ?? 1.0).toFixed(2);
      const pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "step-btn";
      pBtn.textContent = "＋";
      stepper.append(mBtn, nInp, pBtn);

      bindStepper({
        minusBtn: mBtn,
        plusBtn: pBtn,
        numInput: nInp,
        rangeInput: rng,
        min: 0.1,
        max: 2.0,
        step: 0.05,
        decimals: 2,
        onChange: (v) => {
          img.strength = v;
          saveState();
        },
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "row-del-btn";
      delBtn.textContent = "×";
      delBtn.title = "移除这张参考图";
      delBtn.onclick = () => {
        sr.images.splice(idx, 1);
        if (!sr.images.length) sr.enabled = false;
        saveState();
        renderSnapref();
      };

      item.append(rng, stepper, delBtn);
      list.appendChild(item);
    });
    updateParamsSummary();
  }

  function renderLoras() {
    const picker = $("loraPicker");
    const allLoras = bootstrap?.loras || [];
    const prevPick = picker.value;
    picker.innerHTML = "";
    if (!allLoras.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "(暂无可用 LoRA)";
      picker.appendChild(opt);
    } else {
      allLoras.forEach((full) => {
        const opt = document.createElement("option");
        opt.value = full;
        opt.textContent = shortLoraName(full);
        picker.appendChild(opt);
      });
      if (prevPick && allLoras.includes(prevPick)) picker.value = prevPick;
    }

    const listEl = $("loraList");
    listEl.innerHTML = "";
    state.loras.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "lora-item" + (item.enabled === false ? " disabled" : "");

      const sw = document.createElement("label");
      sw.className = "ios-switch";
      sw.title = "启用/停用此 LoRA";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = item.enabled !== false;
      chk.onchange = () => {
        if(handleAccelerator(item.name,chk.checked,chk.checked?null:item))return;
        item.enabled = chk.checked;
        if(item.enabled&&item.strength===0)item.strength=1;
        writeTag(item);
        saveState();
        renderLoras();
      };
      const sl = document.createElement("span");
      sl.className = "ios-slider";
      sw.append(chk, sl);

      const nameEl = document.createElement("span");
      nameEl.className = "lora-name";
      nameEl.title = item.name;
      nameEl.textContent = shortLoraName(item.name);

      const rng = document.createElement("input");
      rng.type = "range";
      rng.className = "inline-range";
      rng.min = String(Math.min(0,item.strength??1));
      rng.max = String(Math.max(2,item.strength??1));
      rng.step = "0.01";
      rng.value = Number(item.strength ?? 1.0);
      syncRangeFill(rng);

      const stepper = document.createElement("div");
      stepper.className = "num-stepper";
      const mBtn = document.createElement("button");
      mBtn.type = "button";
      mBtn.className = "step-btn";
      mBtn.textContent = "−";
      const nInp = document.createElement("input");
      nInp.type = "number";
      nInp.min = "-10";
      nInp.max = "10";
      nInp.step = "0.01";
      nInp.value = Number(item.strength ?? 1.0).toFixed(2);
      const pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "step-btn";
      pBtn.textContent = "＋";
      stepper.append(mBtn, nInp, pBtn);

      bindStepper({
        minusBtn: mBtn,
        plusBtn: pBtn,
        numInput: nInp,
        rangeInput: rng,
        min: -10,
        max: 10,
        step: 0.05,
        decimals: 2,
        onChange: (v) => {
          rng.min=String(Math.min(0,v));rng.max=String(Math.max(2,v));
          rng.value=v;syncRangeFill(rng);
          item.strength = v;
          writeTag(item);
          saveState();
          updateParamsSummary();
        },
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "row-del-btn";
      delBtn.textContent = "×";
      delBtn.title = "移除此 LoRA";
      delBtn.onclick = () => {
        if(item.enabled!==false && handleAccelerator(item.name,false))return;
        writeTag(item,true);
        state.loras.splice(idx, 1);
        saveState();
        renderLoras();
      };

      row.append(sw, nameEl, rng, stepper, delBtn);
      listEl.appendChild(row);
    });

    updateLoraPromptHint();
    updateParamsSummary();
  }

  function updateLoraPromptHint() {
    const { found, missing, ignored } = extractPromptLoras(fullPrompt());
    const hint = $("loraPromptHint");
    if (!found.length && !missing.length && !ignored.length) {
      hint.classList.add("hidden");
      hint.textContent = "";
      return;
    }
    const parts = [];
    if(found.length)parts.push("已同步 "+new Set(found.map(x=>x.name)).size+" 个标签");
    if (ignored.length) parts.push("加速以顶部选择为准，已忽略：" + ignored.join(", "));
    if (missing.length) parts.push("未找到: " + missing.join(", "));
    hint.textContent = parts.join(" · ");
    hint.classList.remove("hidden");
  }

  async function uploadSnaprefFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith("image/"));
    if (!files.length) return;
    const avail = 4 - state.snapref.images.length;
    if (avail <= 0) return showToast("SnapRef 最多支持 4 张参考图");
    const batch = files.slice(0, avail);
    let added = 0;
    for (const file of batch) {
      try {
        const fd = new FormData();
        fd.append("image", file, file.name || `snapref_${Date.now()}.png`);
        fd.append("type", "input");
        fd.append("overwrite", "false");
        const res = await fetch("/upload/image", { method: "POST", body: fd });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        state.snapref.images.push({
          filename: data.name,
          subfolder: data.subfolder || "",
          strength: 1.0,
          enabled: true,
          role: added === 0 && state.snapref.images.length === 0 ? "char" : "style",
        });
        added += 1;
      } catch (e) {
        showToast("参考图上传失败: " + e.message);
      }
    }
    if (added > 0) {
      state.snapref.enabled = true;
      state.activePanel = "snapref";
      saveState();
      renderSnapref();
      syncDockUI();
      showToast(`已添加 ${added} 张参考图`);
    }
  }

  function syncQuickChips() {
    document.querySelectorAll("#stepsQuick .qchip").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.val) === Number(state.steps));
    });
    document.querySelectorAll("#cfgQuick .qchip").forEach((b) => {
      b.classList.toggle("active", Math.abs(parseFloat(b.dataset.val) - Number(state.cfg)) < 0.01);
    });
  }

  function syncDockUI() {
    const active = state.activePanel || "";
    const drawer = $("paramsDrawer");
    if (drawer) drawer.classList.toggle("is-open", !!active);
    const pane = $("leftPane");
    if (pane) pane.classList.toggle("panel-open", !!active);
    ["lora", "snapref", "res", "sampler", "model"].forEach((key) => {
      const open = key === active;
      const card = $(`secCard-${key}`);
      if (card) card.classList.toggle("is-open", open);
      const btn = $(`dockBtn-${key}`);
      if (btn) btn.classList.toggle("active", open);
    });
    if (active) {
      const sc = $("paramsScroll");
      if (sc) sc.scrollTop = 0;
    }
  }

  function toggleDockPanel(key) {
    state.activePanel = state.activePanel === key ? "" : key;
    saveState();
    syncDockUI();
  }

  function updateParamsSummary() {
    const enabledLoras = (state.loras || []).filter(x=>x.enabled!==false);
    const loraMap = new Map();
    enabledLoras.forEach((x) => loraMap.set(x.name, x));
    const activeLoraCount = loraMap.size;

    const sr = state.snapref || { enabled: false, images: [], mode: "Character" };
    const totalSrCount = (sr.images || []).length;
    const enabledSrCount = (sr.images || []).filter((x) => x.enabled !== false).length;
    const srActive = !!(sr.enabled && enabledSrCount > 0);

    // Module header badges
    const loraBadge = $("loraSummaryBadge");
    if (activeLoraCount === 0) {
      loraBadge.textContent = "未启用";
    } else if (activeLoraCount === 1) {
      const first = Array.from(loraMap.values())[0];
      loraBadge.textContent = `${shortLoraName(first.name)} · ${Number(first.strength).toFixed(2)}`;
    } else {
      loraBadge.textContent = `${activeLoraCount} 个启用`;
    }
    $("secCard-lora").classList.toggle("is-active", activeLoraCount > 0);
    const picks=[...loraMap.values()];
    $("dockBtn-lora").querySelector(".dock-name").textContent=picks.length?version(picks[0].name)+(picks.length>1?" +"+(picks.length-1):""):"LoRA";
    $("dockVal-lora").textContent=picks.length?Number(picks[0].strength).toFixed(2):"关";
    $("dockBtn-lora").title=picks.map(p=>shortLoraName(p.name)+" · "+p.strength).join("\n")||"选择 LoRA";
    $("dockBtn-lora").classList.toggle("has-val", activeLoraCount > 0);

    const modeMap = { "Character": "仅角色", "Character & Style": "角色+画风", "Style": "仅画风", "Mix": "混合" };
    const modeLabel = modeMap[sr.mode] || sr.mode;
    if (totalSrCount === 0) {
      $("snaprefSummaryBadge").textContent = "0/4";
    } else if (srActive) {
      $("snaprefSummaryBadge").textContent = enabledSrCount === totalSrCount
        ? `${enabledSrCount}张 · ${modeLabel}`
        : `${enabledSrCount}/${totalSrCount}张 · ${modeLabel}`;
    } else {
      $("snaprefSummaryBadge").textContent = `已暂停 · ${totalSrCount}张`;
    }
    $("secCard-snapref").classList.toggle("is-active", srActive);
    $("dockVal-snapref").textContent = srActive ? `${enabledSrCount}张` : (totalSrCount > 0 ? "暂停" : "0/4");
    $("dockBtn-snapref").classList.toggle("has-val", srActive);

    $("resLabel").textContent = `${state.width} × ${state.height}`;
    $("secCard-res").classList.add("is-active");
    $("dockVal-res").textContent = `${state.width}×${state.height}`;

    $("samplerSummaryBadge").textContent = `${state.steps}步 · CFG ${Number(state.cfg).toFixed(1)}`;
    $("secCard-sampler").classList.add("is-active");
    $("dockVal-sampler").textContent = `${state.steps}步·${Number(state.cfg).toFixed(1)}`;

    const isSplit = state.mode !== "ckpt";
    const modelShort = isSplit ? shortLoraName(state.unet || "") : shortLoraName(state.ckpt || "");
    $("modelSummaryBadge").textContent = modelShort ? `${isSplit ? "分体" : "整合"} · ${modelShort}` : (isSplit ? "分体模式" : "整合包");
    $("secCard-model").classList.add("is-active");
    let dockModel = "模型";
    if (/moss/i.test(modelShort)) dockModel = mossLabels[mossKind(modelShort)]||"MOSS";
    else if (/turbo/i.test(modelShort)) dockModel = "Turbo";
    else if (/base/i.test(modelShort)) dockModel = "Base";
    else if (/anima/i.test(modelShort)) dockModel = "Anima";
    else if (modelShort) dockModel = modelShort.slice(0, 8);
    $("dockVal-model").textContent = dockModel;
  }

  // Both editors grow to their content. Only the enclosing surface scrolls.
  function fitPromptFields(){
    const area=$("prefixArea"),input=$("prefixEditor");
    area.hidden=activeTab!=="pos";
    if(!area.hidden&&input.value!==state.prefix)input.value=state.prefix;
    if(CSS.supports("field-sizing","content"))return;
    const surface=$("promptScroll"),top=surface.scrollTop;
    if(!surface.clientWidth)return;
    for(const field of area.hidden?[$("promptEditor")]:[input,$("promptEditor")]){
      field.style.height="0px";
      field.style.height=field.scrollHeight+"px";
    }
    surface.scrollTop=top;
  }
  function bindPrefix(){
    const input=$("prefixEditor");
    input.addEventListener("blur",commitPrefix);
    input.addEventListener("wheel",e=>{
      if(!e.ctrlKey||!e.deltaY)return;
      e.preventDefault();adjustWeightInEditor(e.deltaY<0 ? .1 : -.1,false,input);hideAutocomplete();
    },{passive:false});
    if(!CSS.supports("field-sizing","content"))new ResizeObserver(fitPromptFields).observe($("promptScroll"));
  }

  function updateTokenCounter() {
    fitPromptFields();
    paint();updateParamsSummary();updateLoraPromptHint();
    const text=activeTab==="pos"?fullPrompt():cleanTags(state.negPrompt);
    const words = text.trim() ? text.trim().split(/[\s,]+/).length : 0;
    const approxTok = Math.round(words * 1.3);
    const pct = Math.min(100, Math.round((approxTok / 512) * 100));
    $("tokFill").style.width = `${pct}%`;
    $("tokCount").textContent = `~${approxTok} / 512 tok`;
  }

  function syncPromptTabUI() {
    const isPos = activeTab === "pos";
    $("tabPos").classList.toggle("active", isPos);
    pulse($("pigment"),"switching");
    $("tabNeg").classList.toggle("active", !isPos);
    $("promptEditor").value = isPos ? (state.posPrompt || "") : (state.negPrompt || "");
    $("btnClearPrompt").title=isPos?"仅清空正文，保留固定前缀与 LoRA":"清空负面提示词";
    $("promptEditor").placeholder = isPos
      ? "输入或粘贴正面提示词，例如 @hgkstyle, 1girl, solo..."
      : "输入负面提示词（CFG=1.0 时通常影响极小）...";
    updateTokenCounter();
    hideAutocomplete();
  }

  function syncUIFromState() {
    syncPromptRows();
    setWidth();
    icon($("btnLockSeed"),lockSeed?"lock":"dice");
    $("chkEnterGen").checked = state.enterToGen !== false;
    syncPromptTabUI();

    $("widthInput").value = String(state.width);
    $("heightInput").value = String(state.height);
    document.querySelectorAll("#resPresets .preset-btn").forEach((b) => {
      const m = Number(b.dataset.w) === Number(state.width) && Number(b.dataset.h) === Number(state.height);
      b.classList.toggle("active", m);
    });

    $("stepsRange").value = String(state.steps);
    $("stepsInput").value = String(state.steps);
    syncRangeFill($("stepsRange"));

    $("cfgRange").value = String(state.cfg);
    $("cfgInput").value = Number(state.cfg).toFixed(1);
    syncRangeFill($("cfgRange"));

    syncQuickChips();

    $("batchSelect").value = String(state.batch || 1);
    $("seedInput").value = state.seed || "";

    if (bootstrap) {
      fillSelect($("samplerSelect"), bootstrap.samplers, state.sampler);
      fillSelect($("schedulerSelect"), bootstrap.schedulers, state.scheduler);
      fillSelect($("unetSelect"), bootstrap.unets, state.unet);
      fillSelect($("clipSelect"), bootstrap.clips, state.clip);
      fillSelect($("clipTypeSelect"), bootstrap.clip_types, state.clipType);
      fillSelect($("vaeSelect"), bootstrap.vaes, state.vae);
      fillSelect($("ckptSelect"), bootstrap.checkpoints, state.ckpt);
    }

    const isSplit = state.mode !== "ckpt";
    $("pillSplit").classList.toggle("active", isSplit);
    $("pillCkpt").classList.toggle("active", !isSplit);
    $("splitFields").classList.toggle("hidden", !isSplit);
    $("ckptFields").classList.toggle("hidden", isSplit);

    renderLoras();
    renderSnapref();
    syncDockUI();
    renderMossBar();
  }

  // The panel is the only source of weights for inference. A completed tag
  // links one row to its text, without making unrelated panel rows transient.
  const tagPattern=()=>/<lora:([^:<>\r\n]+)(?::([+-]?\d*\.?\d+))?(?::([+-]?\d*\.?\d+))?>/gi;
  // Keep the first paragraph reserved for LoRAs. Leave the original spelling
  // (including an optional CLIP weight) and all non-tag lines intact.
  function collectLoraParagraph(text,group) {
    if(!/<lora:/i.test(text))return text;
    const lines=[];
    for(const line of text.split("\n")){
      const matches=Array.from(line.matchAll(tagPattern())).filter(m=>
        m[1].trim()&&!/(?:^|[,，])[ \t]*⦸[^,，]*$/.test(line.slice(0,m.index)));
      if(!matches.length){lines.push(line);continue;}
      for(const m of matches){
        const name=resolveLoraName(m[1]);
        const key=name||m[1].trim().toLowerCase();
        group.set(key,m[0]);
      }
      let rest=line;
      for(const m of matches.reverse()){
        let start=m.index,end=start+m[0].length;
        const right=rest.slice(end).match(/^[ \t]*[,，][ \t]*/);
        const left=rest.slice(0,start).match(/[,，][ \t]*$/);
        if(right)end+=right[0].length;
        else if(left&&!rest.slice(end).trim())start-=left[0].length;
        else if(!start||/[ \t]/.test(rest[start-1]))end+=rest.slice(end).match(/^[ \t]*/)[0].length;
        rest=rest.slice(0,start)+rest.slice(end);
      }
      if(rest.trim())lines.push(rest);
    }
    return lines.join("\n");
  }
  function arrangeTags(adopt=false,force=false){
    const fixed=$("prefixEditor");
    const incoming=tagPattern().test(state.posPrompt);
    if($("promptEditor").classList.contains("composing"))return;
    if(!force&&!adopt&&!incoming&&document.activeElement===fixed)return;
    const tags=new Map();
    const plain=collectLoraParagraph(state.prefix,tags);
    const suffix=collectLoraParagraph(state.suffix,tags);
    // New text pasted into the body takes precedence over an older pinned tag.
    const body=collectLoraParagraph(state.posPrompt,tags);
    if(adopt){
      const hasSpeed=Array.from(tags.keys()).some(n=>tagSpeed(n)===modelFamily()&&tagSpeed(n));
      for(const item of state.loras){
        if(!item.name||item.enabled===false||item.tagLinked||tags.has(item.name))continue;
        if(!bootstrap.loras.includes(item.name)||(hasSpeed&&tagSpeed(item.name)))continue;
        tags.set(item.name,tagText(item));
      }
    }
    const paragraph=Array.from(tags.values()).join(", ");
    const prefix=paragraph?paragraph+(plain?"\n"+plain:""):plain;
    if(prefix===state.prefix&&body===state.posPrompt&&suffix===state.suffix)return;
    state.prefix=prefix;
    state.suffix=suffix;
    state.posPrompt=body;
    redrawTags();
  }
  function commitPrefix(){
    if(!bootstrap)return;
    arrangeTags(false,true);
    saveState();
  }

  function tagSources(){
    return ["prefix","posPrompt","suffix"];
  }
  function tagSpeed(name){return acceleratorKind(name);}
  function modelFamily(){return state.mode==="ckpt"?"":mossKind(state.unet);}
  function scanTags(){
    const tags=[];
    for(const field of tagSources()){
      const text=state[field]||"";
      for(const match of text.matchAll(tagPattern())){
        const start=match.index, end=start+match[0].length;
        if(/(?:^|[,，\n])[ \t]*⦸[^,，\n]*$/.test(text.slice(0,start)))continue;
        const name=resolveLoraName(match[1]);
        const strength=Number(match[2]??1),clip=match[3]===undefined?undefined:Number(match[3]);
        if(!name||!Number.isFinite(strength)||(clip!==undefined&&!Number.isFinite(clip)))continue;
        tags.push({field,start,end,name,raw:match[1],strength,clip});
      }
    }
    return tags;
  }
  function tagText(item,raw){
    const stem=shortLoraName(item.name);
    const label=raw||(resolveLoraName(stem)===item.name?stem:item.name);
    return "<lora:"+label+":"+item.strength+(item.clipStrength==null?"":":"+item.clipStrength)+">";
  }
  function replaceTagText(tag,next){
    const text=state[tag.field];
    let {start,end}=tag;
    if(!next){
      const after=text.slice(end).match(/^[ \t]*[,，][ \t]*/);
      const before=text.slice(0,start).match(/[,，][ \t]*$/);
      if(after)end+=after[0].length;
      else if(before)start-=before[0].length;
      else if((start===0||text[start-1]==="\n")&&text[end]==="\n")end++;
      else if(end===text.length&&text[start-1]==="\n")start--;
    }
    state[tag.field]=text.slice(0,start)+next+text.slice(end);
  }
  function redrawTags(){
    const editor=$("promptEditor");
    if(activeTab==="pos"&&editor.value!==state.posPrompt){
      const tail=editor.value.length-editor.selectionEnd;
      editor.value=state.posPrompt;
      if(document.activeElement===editor){
        const cursor=Math.max(0,editor.value.length-tail);
        editor.setSelectionRange(cursor,cursor);
      }
    }
    updateTokenCounter();
  }
  // Only write into the editor for an explicit panel action. Never replace
  // textarea contents while the user is composing a prompt.
  function writeTag(item,remove=false){
    const enabled=!remove&&item.enabled!==false;
    const tags=scanTags().filter(t=>t.name===item.name);
    if(tags.length)item.tagField=tags[tags.length-1].field;
    for(const tag of tags.reverse())replaceTagText(tag,enabled?tagText(item,tag.raw):"");
    if(enabled&&!tags.length){
      state.prefix+=(state.prefix?"\n":"")+tagText(item);
      item.tagField="prefix";
    }
    item.tagLinked=enabled;
    if(tags.length||enabled){arrangeTags(false,true);redrawTags();}
  }
  function syncSpeedText(add=false){
    const tags=scanTags().filter(t=>tagSpeed(t.name));
    const current=state.loras.find(l=>l.enabled!==false&&tagSpeed(l.name)===modelFamily()&&tagSpeed(l.name));
    if(!tags.length&&!add)return;
    for(const tag of tags.reverse())replaceTagText(tag,current?tagText(current):"");
    if(current){
      if(!tags.length)return writeTag(current);
      current.tagLinked=true;
      current.tagField=tags[0].field;
    }
    if(tags.length)redrawTags();
  }
  function setTagSpeed(name){
    rememberMoss();
    if(!applyMoss(state.unet,name))return false;
    $("stepsRange").value=$("stepsInput").value=state.steps;
    $("cfgRange").value=$("cfgInput").value=state.cfg;
    syncRangeFill($("stepsRange"));syncRangeFill($("cfgRange"));
    $("samplerSelect").value=state.sampler;
    $("schedulerSelect").value=state.scheduler;
    renderMossBar();
    return true;
  }
  let tagSnapshot,tagOwner,tagRows;
  function syncPromptRows(){
    if(!bootstrap)return;
    const snapshot=()=>JSON.stringify([state.mode,state.unet,...tagSources().map(k=>state[k])]);
    const adopt=tagOwner!==state||tagRows!==state.loras;
    if(!adopt&&tagSnapshot===snapshot())return;
    arrangeTags(adopt);
    const linked=new Map();
    let fast=null,changed=false;
    for(const t of scanTags()){
      const family=tagSpeed(t.name);
      if(family){
        if(family===modelFamily())fast=t;
      }else linked.set(t.name,t);
    }
    const running=state.loras.find(l=>l.enabled!==false&&tagSpeed(l.name));
    const desired=fast&&fast.strength!==0?fast.name:"";
    if((fast||running?.tagLinked)&&(running?.name||"")!==desired){
      if(setTagSpeed(desired))changed=true;
    }
    if(fast&&desired&&state.loras.some(l=>l.name===desired&&l.enabled!==false))linked.set(desired,fast);
    const rows=new Map();
    for(const item of state.loras){
      if((item.tagLinked&&!linked.has(item.name))||rows.has(item.name)){changed=true;continue;}
      rows.set(item.name,item);
    }
    for(const [name,t] of linked){
      let item=rows.get(name);
      if(!item){item={name};rows.set(name,item);changed=true;}
      const enabled=t.strength!==0;
      if(item.enabled!==enabled||item.strength!==t.strength||item.clipStrength!==t.clip)changed=true;
      Object.assign(item,{enabled,strength:t.strength,tagLinked:true,tagField:t.field});
      if(t.clip===undefined)delete item.clipStrength;
      else item.clipStrength=t.clip;
    }
    if(changed)state.loras=[...rows.values()];
    tagOwner=state;tagSnapshot=snapshot();tagRows=state.loras;
    if(changed)renderLoras();
  }

  function resolveLoraName(rawName) {
    const all = (bootstrap && bootstrap.loras) || [];
    const q = (rawName || "").trim();
    if (!q || !all.length) return null;
    const ql = q.toLowerCase();
    // 1. Exact match
    let hit = all.find((x) => x.toLowerCase() === ql);
    if (hit) return hit;
    // 2. Match without extension or by basename
    const stripExt = (s) => s.replace(/\.(safetensors|ckpt|pt)$/i, "").toLowerCase();
    const baseOf = (s) => stripExt(s.split(/[\\/]/).pop());
    const qStem = baseOf(q);
    const alias=Object.entries(localDefaults.loraAliases||{}).find(([key])=>baseOf(key)===qStem)?.[1];
    if(alias&&all.includes(alias)&&!all.some(n=>baseOf(n)===qStem))return alias;
    hit = all.find(x=>stripExt(x)===stripExt(q));
    if(hit)return hit;
    const candidates=all.filter(x=>baseOf(x)===qStem);
    if(candidates.length)return candidates.length===1?candidates[0]:null;
    return null;
  }

  function extractPromptLoras(text) {
    const found = [];
    const missing = [];
    const ignored = [];
    const managed=state.mode!=="ckpt" && mossKind(state.unet);
    const re = tagPattern();
    const cleanedRaw = (text || "").replace(re, (_, rawName, w1, w2) => {
      const matched = resolveLoraName(rawName);
      const strength = w1 !== undefined ? parseFloat(w1) : 1.0;
      const clipStr = w2 !== undefined ? parseFloat(w2) : strength;
      if (matched) {
        if(managed && acceleratorKind(matched) && matched!==activeSpeed()?.name){
          ignored.push(shortLoraName(matched));
        }else if (!isNaN(strength) && strength !== 0) {
          found.push({ name: matched, strength, clipStrength: isNaN(clipStr) ? strength : clipStr });
        }
      } else {
        missing.push(rawName.trim());
      }
      return "";
    });
    // Clean up extra horizontal commas/spaces left by stripped <lora:...> while preserving newlines
    const cleaned = cleanedRaw
      .replace(/^[ \t]*,[ \t]*/gm, "")
      .replace(/,[ \t]*,/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    return { cleaned, found, missing, ignored };
  }

  // References only live in this tab. Queued jobs get their own image paths and roles.
  const mossRef = (() => {
    const refs=[];
    let enabled=false, busy=false, auto=false, replacing=-1, customBias=false, caps;
    const panel=$("crPanel"), open=$("crOpen");
    const isSft=()=>state.mode!=="ckpt" && mossKind(state.unet)==="sft";
    const current=()=>displayedItem();
    const roles={
      identity:["仅身份 · 脸和发型","only for the character's identity, face, hair and eyes, ignoring clothing, pose, background and drawing style"],
      character:["角色 · 含服装","for the character and outfit, ignoring the drawing style and background"],
      style:["仅画风 · 线条和上色","only for linework, shading and drawing style, ignoring identity, clothes and composition"],
      outfit:["仅服装","only for the outfit, ignoring the character's face, hair, drawing style and background"],
      character_style:["角色与画风","for the character, outfit and drawing style, ignoring pose and background"]
    };
    const active=()=>!!(enabled && refs.length && caps?.ready && isSft());
    // The reference panel and main speed picker share one per-model recipe.
    function renderSpeed(){
      if(!isSft()||!bootstrap)return;
      const pick=$("crSpeed"),selected=activeSpeed()?.name||"";
      const options=speedOptions("sft");
      pick.replaceChildren();
      for(const name of ["",...options]){
        const saved=state.mossRecipes?.[state.unet]?.[name||"standard"];
        const steps=name===selected?state.steps:saved?.steps??(fourStep(name)?4:name?8:25);
        const option=new Option(speedLabel(name)+" · "+steps+" 步",name);
        option.title=name||"不使用加速 LoRA";
        pick.add(option);
      }
      pick.value=selected;
      pick.disabled=busy||!options.length;
      pick.title=selected||"不使用加速 LoRA";
      $("crSampling").textContent="SFT · CFG "+Number(state.cfg).toFixed(1)+" · "+state.sampler+" / "+state.scheduler;
    }
    function notice(text,error=false){
      $("crStatus").classList.toggle("error",error);
      $("crStatus").textContent=text;
    }
    function recommend(){
      $("crStrength").value=0.85;
      customBias=false;
      updateBias();
    }
    function updateBias(){
      const role=refs[0]?.role;
      if(!customBias)$("crBias").value=refs.length>1?0.45:auto?0.35:
        role==="style"||role==="outfit"?0.15:role==="character_style"?0.45:0.25;
      $("crValue").textContent=Number($("crStrength").value).toFixed(2);
      $("crBiasValue").textContent=Number($("crBias").value).toFixed(2);
    }
    function paint(){
      const on=active();
      open.classList.toggle("hidden",!isSft());
      open.setAttribute("aria-pressed",String(on));
      open.title=on?"MossRef · "+refs.length+" 张 · "+(auto?"自动":refs.map(r=>roles[r.role][0].split(" · ")[0]).join("、")):"角色与画风参考";
      open.setAttribute("aria-label",open.title);
      $("crMini").hidden=!on;
      $("crIcon").hidden=on;
      if(!on)$("crMini").removeAttribute("src");
      else if($("crMini").getAttribute("src")!==refs[0].url)$("crMini").src=refs[0].url;
      renderSpeed();
      $("crEnabled").checked=on;
      $("crEnabled").disabled=busy||!refs.length;
      $("crCurrent").disabled=busy||!current()||!caps?.ready;
      $("crDrop").disabled=busy||!caps?.ready;
      $("crActions").hidden=refs.length>=3;
      $("crCount").textContent=refs.length+" / 3";
      $("crClose").disabled=$("crDone").disabled=busy;
      $("crManual").disabled=$("crAuto").disabled=busy;
      $("crManual").setAttribute("aria-pressed",String(!auto));
      $("crAuto").setAttribute("aria-pressed",String(auto));
      $("crHint").textContent=!caps?.ready?"缺少 "+(caps?.missing?.join("、")||"MossRef v2")+"，请安装后重启 ComfyUI。":
        auto?"按提示词决定用途。可用 Picture 1、Picture 2、Picture 3 指定各图要保留的内容。":
        !refs.length?"最多 3 张，可多选。首图默认仅身份，第二张默认仅画风。":
        "按图号自动添加参考指令。最多两种用途，同类图片会排在一起。仅身份时建议用画风 LoRA 或提示词指定画风。";
      updateBias();
    }
    function makeButton(text,fn,description){
      const b=document.createElement("button");
      b.type="button";b.textContent=text;b.onclick=fn;b.disabled=busy;
      b.setAttribute("aria-label",description);
      return b;
    }
    function drawRows(){
      const list=$("crList");list.replaceChildren();
      refs.forEach((ref,i)=>{
        const label="图 "+(i+1);
        const row=document.createElement("div");row.className="cr-row";row.dataset.role=auto?"auto":ref.role;
        const pic=makeButton("",()=>choose(i),"替换"+label);
        pic.className="cr-pic";
        const thumb=document.createElement("img");thumb.src=ref.url;thumb.alt=label;thumb.draggable=false;
        const sub=document.createElement("small");sub.textContent="替换";pic.append(thumb,sub);
        const body=document.createElement("div");body.className="cr-details";
        const caption=document.createElement("div");caption.className="cr-caption";
        const title=document.createElement("b");title.textContent=label;caption.append(title);
        if(i)caption.append(makeButton("上移",()=>{
          const group=auto?[ref]:refs.filter(x=>x.role===ref.role);
          const from=refs.indexOf(group[0]);
          if(!auto && refs[i-1].role!==ref.role){
            refs.splice(from,group.length);refs.unshift(...group);
          }else [refs[i-1],refs[i]]=[refs[i],refs[i-1]];
          change();
        },"上移"+label+"，同类保持相邻"));
        caption.append(makeButton("移除",()=>{refs.splice(i,1);if(!refs.length)enabled=false;change();},"移除"+label));
        const select=document.createElement("select");select.setAttribute("aria-label",label+"的参考模式");
        if(auto)select.add(new Option("自动 · 根据提示词","auto"));
        else for(const [value,[text]] of Object.entries(roles))select.add(new Option(text,value));
        select.disabled=auto||busy;
        select.value=auto?"auto":ref.role;
        select.onchange=()=>{
          const proposed=refs.map(x=>x===ref?select.value:x.role);
          if(new Set(proposed).size>2){
            select.value=ref.role;
            notice("最多两种用途。可先合并另外两张的用途，或改用自动识别。",true);return;
          }
          ref.role=select.value;change();
        };
        body.append(caption,select);row.append(pic,body);list.append(row);
      });
    }
    function change(message="",error=false){
      if(!auto && refs.length===3 && refs[0].role===refs[2].role && refs[0].role!==refs[1].role){
        [refs[1],refs[2]]=[refs[2],refs[1]];
        message+=" 已将同用途的图片排在一起。";
      }
      notice(message,error);drawRows();paint();syncUIFromState();
    }
    function openPanel(){
      if(!isSft())return;
      if(!busy)notice("");
      drawRows();paint();
      if(!panel.open)panel.showModal();
    }
    function choose(index){
      replacing=index;
      $("crFile").multiple=index<0;
      $("crFile").click();
    }
    async function send(file){
      const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file?.type];
      if(!ext)throw Error("请选择 PNG、JPG 或 WebP 图片");
      if(file.size>32*1024*1024)throw Error("单张图片请控制在 32 MB 以内");
      if(window.createImageBitmap){
        const bitmap=await createImageBitmap(file);bitmap.close();
      }
      const fd=new FormData();
      fd.append("image",file,"ref-"+(crypto.randomUUID?.()||Date.now())+"."+ext);
      fd.append("type","input");fd.append("subfolder","studio-mossref");
      const res=await fetch("/upload/image",{method:"POST",body:fd,signal:AbortSignal.timeout(90000)});
      if(!res.ok)throw Error("图片上传失败，请重试");
      const data=await res.json();
      if(!data.name||data.type!=="input")throw Error("未收到参考图文件名");
      return {path:[data.subfolder,data.name].filter(Boolean).join("/"),
        url:imageUrl({filename:data.name,subfolder:data.subfolder,type:"input"})};
    }
    async function upload(files,source,index=-1){
      if(busy||!caps?.ready||!isSft())return;
      const items=source?[source]:Array.from(files||[]);
      if(!items.length)return;
      if(items.length>(index>=0?1:3-refs.length)){
        notice("最多 3 张，请减少选择，或点缩略图替换。",true);return;
      }
      busy=true;paint();drawRows();
      let message="",failed=false;
      try{
        const additions=[];
        for(const item of items){
          notice("正在准备参考图 "+(additions.length+1)+" / "+items.length+"…");
          let file=item;
          if(source){
            const res=await fetch(imageUrl(source),{signal:AbortSignal.timeout(45000)});
            if(!res.ok)throw Error("当前图片已无法读取，请重新选择");
            file=await res.blob();
          }
          const result=await send(file);
          const previous=additions.at(-1)||refs.at(-1);
          const n=refs.length+additions.length;
          result.role=index>=0?refs[index].role:!n?"identity":n===1?"style":previous.role;
          additions.push(result);
        }
        if(index>=0)refs[index]=additions[0];
        else refs.push(...additions);
        enabled=true;
      }catch(e){
        failed=true;message=e.name==="Error"?e.message:"无法读取或上传图片，请重试";
      }finally{busy=false;change(message,failed);}
    }
    function init(){
      caps=bootstrap.mossref;
      $("crSpeed").onchange=e=>{
        selectMoss(state.unet,e.target.value);
        renderSpeed();
      };
      open.onclick=openPanel;
      $("crClose").onclick=$("crDone").onclick=()=>panel.close();
      panel.onclick=e=>{if(e.target===panel && !busy){
        const r=panel.getBoundingClientRect();
        if(e.clientY<r.top||e.clientY>r.bottom||e.clientX<r.left||e.clientX>r.right)panel.close();
      }};
      panel.onkeydown=e=>e.stopPropagation();
      panel.oncancel=e=>{if(busy)e.preventDefault();};
      $("crDrop").onclick=()=>choose(-1);
      $("crFile").onchange=e=>{
        const files=Array.from(e.target.files);e.target.value="";
        upload(files,null,replacing);replacing=-1;
      };
      $("crCurrent").onclick=()=>upload([],current());
      $("crEnabled").onchange=e=>{enabled=e.target.checked;change();};
      $("crStrength").oninput=updateBias;
      $("crBias").oninput=()=>{customBias=true;updateBias();};
      $("crReset").onclick=recommend;
      $("crManual").onclick=()=>{auto=false;change();};
      $("crAuto").onclick=()=>{auto=true;change();};
      panel.onpaste=e=>{
        e.stopPropagation();
        if(e.clipboardData?.files.length){e.preventDefault();upload(e.clipboardData.files);}
      };
      panel.ondragenter=panel.ondragover=e=>{
        e.stopPropagation();e.preventDefault();panel.classList.add("over");
      };
      panel.ondragleave=()=>panel.classList.remove("over");
      panel.ondrop=e=>{
        e.stopPropagation();e.preventDefault();panel.classList.remove("over");
        upload(e.dataTransfer.files);
      };
      paint();
    }
    function sync(){
      if(!caps){open.classList.add("hidden");return;}
      if(!isSft())enabled=false;
      paint();
    }
    function graph(prompt,seed,layers,batch){
      const g={};
      let next=0;
      function add(class_type,inputs){
        const id=String(++next);
        g[id]={class_type,inputs};
        return [id,0];
      }
      let model=add("UNETLoader",{unet_name:state.unet,weight_dtype:"default"});
      const clip=add("CLIPLoader",{clip_name:caps.clip,type:"moss_image",device:"default"});
      const vae=add("VAELoader",{vae_name:caps.vae});
      const guide=auto?"":refs.map((r,i)=>"Use Picture "+(i+1)+" "+roles[r.role][1]+".").join(" ");
      const text={clip,prompt:guide?guide+"\n\n"+prompt:prompt,edit_format:"ai-toolkit",image_strength:0.05};
      const inputs={model,vae,adapter:caps.adapter,cfg_reference:"positive",ref_edge:refs.length===1?768:512,
        ref_attn_bias:Number($("crBias").value),target_strength:Number($("crStrength").value)};
      refs.forEach((ref,i)=>{
        const image=add("LoadImage",{image:ref.path});
        const suffix=i?"_"+(i+1):"";
        inputs["reference_image"+suffix]=image;
        inputs["role"+suffix]=auto?"auto":ref.role;
        text["images.image_"+i]=image;
      });
      // MossRef supplies cached reference features. The text encoder must not receive a VAE.
      const positive=add("TextEncodeMOSSImageEdit",text);
      if(guide)g[positive[0]]._meta={studioGuide:guide};
      const negative=add("CLIPTextEncode",{clip,text:cleanTags(state.negPrompt)});
      model=add("MossRefApply",{...inputs,positive});
      // Apply the selected SFT accelerator and style stack to denoising only.
      const selected=activeSpeed()?.name;
      for(const layer of layers){
        const family=acceleratorKind(layer.name);
        if(layer.name===caps.legacy || (family && (family!=="sft" || layer.name!==selected)))continue;
        model=add("LoraLoaderModelOnly",{model,lora_name:layer.name,strength_model:layer.strength});
      }
      const latent=add("EmptyFlux2LatentImage",{width:+state.width||832,height:+state.height||1216,batch_size:batch});
      const samples=add("KSampler",{model,positive,negative,latent_image:latent,seed,steps:Number(state.steps),cfg:Number(state.cfg),
        sampler_name:state.sampler,scheduler:state.scheduler,denoise:1});
      const images=add("VAEDecode",{samples,vae});
      add("SaveImage",{images,filename_prefix:"DesktopStudio"});
      return kj.apply(g);
    }
    return {init,sync,active,graph,openPanel,send,photos:()=>refs.slice(),upload,isSft,busy:()=>busy,count:()=>refs.length};
  })();

  const kj = window.createStudioTools({
    state:()=>state, caps:()=>bootstrap?.kj, bridge:"StudioMossRefWeight",
    isMoss:()=>state.mode!=="ckpt" && !!mossKind(state.unet),
    editor:()=>activeTab==="pos"?$("promptEditor"):null,
    current:()=>displayedItem(),
    refs:mossRef.photos, send:mossRef.send, imageUrl,
  });

  function buildPromptGraph(single=false) {
    const seedVal =
      !single && lockSeed && state.seed !== "" && !isNaN(Number(state.seed))
        ? Number(state.seed)
        : Math.floor(Math.random() * 2 ** 32);

    if (!lockSeed) {
      state.seed = String(seedVal);
      $("seedInput").value = state.seed;
      saveState();
    }

    const { cleaned: posClean, missing: missingLoras, ignored } = extractPromptLoras(fullPrompt());
    if(ignored.length)showToast("加速以顶部选择为准，已跳过提示词里的其他加速 LoRA");
    if (missingLoras.length) {
      showToast("未找到 LoRA: " + missingLoras.join(", "), 3500);
    }

    const isMoss = state.mode !== "ckpt" && (/moss/i.test(state.unet || "") || state.clipType === "moss_image");
    const availLoras = (bootstrap && bootstrap.loras) || [];
    const loraMap = new Map();
    const missingPanel = [];
    const skippedIncompat = [];
    (state.loras || []).forEach((l) => {
      if (l.enabled === false || !l.name) return;
      if (isMoss && /anima|hgk/i.test(l.name) && !/moss/i.test(l.name)) {
        skippedIncompat.push(shortLoraName(l.name));
        return;
      }
      if (availLoras.length && !availLoras.includes(l.name)) {
        missingPanel.push(shortLoraName(l.name));
        return;
      }
      loraMap.set(l.name, {
        name: l.name,
        strength: Number(l.strength ?? 1.0),
        clipStrength: Number(l.clipStrength ?? l.strength ?? 1.0),
      });
    });
    if (missingPanel.length) {
      showToast("以下面板 LoRA 在当前服务器未找到，已跳过: " + missingPanel.join(", "), 3500);
    } else if (skippedIncompat.length) {
      showToast("当前为 MOSS 模型，已自动跳过不兼容的 Anima LoRA: " + skippedIncompat.join(", "), 3200);
    }
    const activeLoras = Array.from(loraMap.values());
    if(mossRef.active())return mossRef.graph(posClean,seedVal,activeLoras,single?1:Number(state.batch)||1);
    const graph = {};
    let nextId = 1;
    const alloc = () => String(nextId++);

    let modelRef = null;
    let clipRef = null;
    let vaeRef = null;
    let baseModelRef = null;
    let baseClipRef = null;

    if (state.mode === "ckpt" && bootstrap && bootstrap.checkpoints.length) {
      const ckptId = alloc();
      graph[ckptId] = { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: state.ckpt } };
      baseModelRef = [ckptId, 0];
      baseClipRef = [ckptId, 1];
      modelRef = baseModelRef;
      clipRef = baseClipRef;
      vaeRef = [ckptId, 2];

      for (const lora of activeLoras) {
        const lid = alloc();
        graph[lid] = {
          class_type: "LoraLoader",
          inputs: {
            model: modelRef,
            clip: clipRef,
            lora_name: lora.name,
            strength_model: Number(lora.strength),
            strength_clip: Number(lora.clipStrength ?? lora.strength),
          },
        };
        modelRef = [lid, 0];
        clipRef = [lid, 1];
      }
    } else {
      const unetId = alloc();
      graph[unetId] = { class_type: "UNETLoader", inputs: { unet_name: state.unet, weight_dtype: "default" } };
      const clipId = alloc();
      graph[clipId] = {
        class_type: "CLIPLoader",
        inputs: { clip_name: state.clip, type: state.clipType || "stable_diffusion", device: "default" },
      };
      const vaeId = alloc();
      graph[vaeId] = { class_type: "VAELoader", inputs: { vae_name: state.vae } };

      baseModelRef = [unetId, 0];
      baseClipRef = [clipId, 0];
      modelRef = baseModelRef;
      clipRef = baseClipRef;
      vaeRef = [vaeId, 0];

      const useModelOnly = bootstrap ? bootstrap.has_lora_model_only !== false : true;
      for (const lora of activeLoras) {
        const lid = alloc();
        if (useModelOnly) {
          graph[lid] = {
            class_type: "LoraLoaderModelOnly",
            inputs: { model: modelRef, lora_name: lora.name, strength_model: Number(lora.strength) },
          };
          modelRef = [lid, 0];
        } else {
          graph[lid] = {
            class_type: "LoraLoader",
            inputs: {
              model: modelRef,
              clip: clipRef,
              lora_name: lora.name,
              strength_model: Number(lora.strength),
              strength_clip: Number(lora.clipStrength ?? lora.strength),
            },
          };
          modelRef = [lid, 0];
          clipRef = [lid, 1];
        }
      }
    }

    const loraModelRef = modelRef;
    const loraClipRef = clipRef;

    const attachSnapref = (targetModelRef, targetClipRef) => {
      if (isMoss) return targetModelRef;
      const sr = state.snapref;
      const activeSrImages = (sr && sr.images ? sr.images : []).filter((x) => x.enabled !== false);
      if (sr && sr.enabled && activeSrImages.length > 0 && bootstrap && bootstrap.has_snapref) {
        const adapterName = sr.adapter || (bootstrap.snapref_adapters && bootstrap.snapref_adapters[0]) || "";
        if (adapterName) {
          const srId = alloc();
          const srInputs = {
            model: targetModelRef,
            clip: targetClipRef,
            vae: vaeRef,
            adapter: adapterName,
            reference: annotatedImageName(activeSrImages[0]),
            mode: sr.mode || "Character",
            strength: Number(activeSrImages[0].strength ?? 1.0),
            fidelity: Number(sr.fidelity ?? 1.0),
          };
          for (let i = 1; i < Math.min(activeSrImages.length, 4); i++) {
            srInputs[`reference_${i + 1}`] = annotatedImageName(activeSrImages[i]);
            srInputs[`strength_${i + 1}`] = Number(activeSrImages[i].strength ?? 1.0);
          }
          if (sr.mode === "Mix") {
            srInputs.mix_roles = activeSrImages.slice(0, 4).map((x) => x.role || "char").join(",");
          }
          graph[srId] = { class_type: "SnapRefSimple", inputs: srInputs };
          return [srId, 0];
        }
      }
      return targetModelRef;
    };

    const totalSteps = Number(state.steps) || 8;

    const posId = alloc();
    graph[posId] = { class_type: "CLIPTextEncode", inputs: { text: posClean, clip: loraClipRef } };
    const negId = alloc();
    graph[negId] = { class_type: "CLIPTextEncode", inputs: { text: cleanTags(state.negPrompt), clip: loraClipRef } };
    const latentId = alloc();
    graph[latentId] = {
      class_type: isMoss ? "EmptyFlux2LatentImage" : "EmptyLatentImage",
      inputs: {
        width: Number(state.width) || 832,
        height: Number(state.height) || 1216,
        batch_size: single?1:Number(state.batch) || 1,
      },
    };

    modelRef = attachSnapref(loraModelRef, loraClipRef);
    const samplerId = alloc();
    graph[samplerId] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [latentId, 0],
        seed: seedVal,
        steps: totalSteps,
        cfg: Number(state.cfg) || 1.0,
        sampler_name: state.sampler || "euler",
        scheduler: state.scheduler || "simple",
        denoise: 1.0,
      },
    };
    const sampleOutRef = [samplerId, 0];

    const decodeId = alloc();
    graph[decodeId] = { class_type: "VAEDecode", inputs: { samples: sampleOutRef, vae: vaeRef } };
    const saveId = alloc();
    graph[saveId] = { class_type: "SaveImage", inputs: { filename_prefix: "DesktopStudio", images: [decodeId, 0] } };
    return kj.apply(graph);
  }

  // Percentages describe sampler steps only. Decoding and saving have no step count.
  let hudPhase=0,hudStep=0,hudPercent=null,lastStepAt=0;
  function updateMetric(){
    const elapsed=(Date.now()-genStartTime)/1000;
    const parts=[];
    if(hudPercent!==null)parts.push(hudPercent+"%");
    parts.push(elapsed.toFixed(1)+"s");
    if(hudPhase===1 && hudPercent<100 && avg>elapsed)parts.push("约余 "+Math.ceil(avg-elapsed)+"s");
    $("hudMetric").textContent=parts.join(" · ");
  }
  function updateHud(label,step=0,total=0,phase="loading"){
    const rank={sampling:1,decoding:2,saving:3,done:4}[phase]||0;
    if(rank<hudPhase)return;
    const sampling=rank===1 && total>1;
    const value=sampling?Math.min(total,Math.max(0,Number(step)||0)):0;
    if(rank===1 && value<hudStep)return;
    if(sampling && value>hudStep)lastStepAt=Date.now();
    hudPhase=rank;
    hudStep=value;
    hudPercent=sampling?Math.round(100*value/total):null;
    const pct=rank>=2?100:(hudPercent??0);
    const waiting=rank<2 && hudPercent===null;
    const title=sampling?"采样生成中 "+value+"/"+total:(label||"处理中");
    $("hudStage").textContent=title;
    updateMetric();
    const fill=$("hudFill");
    fill.classList.toggle("indeterminate",waiting);
    fill.style.width=pct+"%";
    $("btnGenerate").style.setProperty("--progress",pct/100);
    setStatus("busy",sampling?hudPercent+"%":rank>=2?title:"生成中");
  }
  function setGeneratingUI(running){
    hudPhase=0;hudStep=0;hudPercent=null;lastStepAt=0;
    isGenerating=running;
    $("btnGenerate").classList.toggle("running",running);
    $("btnGenerate").style.setProperty("--progress",0);
    $("progressHud").classList.toggle("hidden", !running);
    if (!running) {
      $("hudFill").style.width = "0%";
      $("hudFill").classList.remove("indeterminate");
    }
  }

  // Each tab owns a serialized queue, including a snapshot of each graph.
  let current=null,pending=[],failed=[],paused=false,count=1,avg=0,speaker;
  function ring(){
    try {
      speaker ||= new AudioContext();
      speaker.resume();
      const o=speaker.createOscillator(),g=speaker.createGain(),t=speaker.currentTime;
      o.frequency.value=740;g.gain.setValueAtTime(.04,t);g.gain.exponentialRampToValueAtTime(.0001,t+.32);
      o.connect(g).connect(speaker.destination);o.start();o.stop(t+.33);
    } catch {}
  }
  function syncQueue(){
    try{sessionStorage.setItem(queueKey,JSON.stringify({current,pending,failed,paused,avg,queueVersion:2}));}
    catch{showToast("浏览器空间不足，刷新可能丢失等待任务");}
    $("waiting").textContent=paused?"暂停":String(pending.length);
    $("queueBtn").classList.toggle("active",paused||!!failed.length);
    $("queueBtn").title=paused?"已暂停 · 点击管理队列":failed.length?"有失败任务 · 点击重试":"生成队列";
    $("stopBtn").disabled=!current?.id||current.stopping;
    $("btnGenerate").title=current||paused?"点击将新任务加入队列":"生成图片";
    if(sheet.open&&sheet.dataset.view==="queue")openQueue();
  }
  function openQueue(){
    const scroll=sheet.scrollTop;
    const box=panel("生成队列","queue");
    box.append(row(action(paused?"继续":"暂停后续",()=>{paused=!paused;syncQueue();pump();},"active"),
      action("清空等待",()=>{pending=[];syncQueue();},"danger")));
    box.append(el("small","本标签页依次提交，刷新可恢复。关闭标签页后未提交的任务不会继续。"));
    function jobLine(job,label,buttons){
      const line=el("div",label+" · "+job.label,"job");
      if(job.err)line.append(el("div",job.err));
      line.append(row(...buttons));box.append(line);
    }
    if(current)jobLine(current,current.stopping?"停止中":"已提交",[]);
    pending.forEach((j,i)=>{
      const move=d=>{pending.splice(i,1);pending.splice(i+d,0,j);syncQueue();};
      const a=[];
      if(i)a.push(action("上移",()=>move(-1)));
      if(i<pending.length-1)a.push(action("下移",()=>move(1)));
      a.push(action("移除",()=>{pending.splice(i,1);syncQueue();}));
      jobLine(j,"等待 "+(i+1),a);
    });
    failed.forEach((j,i)=>jobLine(j,"未完成",[action("重试",()=>{
      failed.splice(i,1);pending.push({graph:j.graph,label:j.label});syncQueue();pump();
    }),action("移除",()=>{failed.splice(i,1);syncQueue();})]));
    if(!current&&!pending.length&&!failed.length)box.append(el("small","队列为空"));
    sheet.scrollTop=scroll;
  }
  function bindQueue(){
    $("queueBtn").onclick=openQueue;
    $("repeatBtn").onclick=()=>{
      const n=el("input");n.type="number";n.required=true;n.min=1;n.max=64;n.value=count;
      const set=v=>{
        if(!Number.isInteger(v)||v<1||v>64)return n.reportValidity();
        count=v;$("repeatBtn").textContent="×"+count;icon($("repeatBtn"),"layers");sheet.close();
      };
      panel("下一次连续生成").append(el("small","连续生成时每张独立随机种子，忽略批量及锁种设置，提交后恢复 ×1。"),
        row(...[1,4,8,16].map(v=>action(v+" 张",()=>set(v),count===v?"active":""))),
        field("自定义张数 · 1–64",n),action("确定",()=>set(+n.value),"primary"));
    };
    $("stopBtn").onclick=async()=>{
      const job=current;if(!job?.id||job.stopping)return;
      job.stopping=true;syncQueue();
      try{
        const res=await fetch("/studio/api/status?prompt_id="+encodeURIComponent(job.id),{cache:"no-store"});
        if(!res.ok)throw Error();
        const st=await res.json();
        if(current!==job)return;
        if(st.queue_pos===0){
          const r=await fetch("/interrupt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt_id:job.id})});
          if(!r.ok)throw Error();
        }else if(st.queue_pos>0){
          const r=await fetch("/queue",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({delete:[job.id]})});
          if(!r.ok)throw Error();
        }else if(st.prompt_done)job.stopping=false;
        else throw Error();
        if(current===job)schedule(200);
      }catch{
        if(current!==job)return;
        job.stopping=false;syncQueue();schedule(200);
        showToast("无法确认取消，正在查询当前任务状态");
      }
    };
    try{
      const saved=JSON.parse(sessionStorage.getItem(queueKey)||"null");
      if(saved){
        ({current,pending,failed,paused,avg}=saved);
        // Old versions paused on every stop, even with an empty queue.
        if(!saved.queueVersion && !pending.length && !failed.length && (!current||current.stopping))paused=false;
        if(current&&!current.id){
          current.err="提交结果未知，请先核对图库";failed.unshift(current);current=null;paused=true;
        }
      }
    }catch{current=null;pending=[];failed=[];}
    syncQueue();
    if(current)startTracking();else pump();
  }
  function triggerGenerate(){
    if(!bootstrap)return showToast("模型列表仍在加载中");
    if(mossRef.busy())return showToast("请等参考图上传完成");
    const issue=kj.problem();
    if(issue)return showToast(issue);
    const acceleration=activeSpeed()?.name;
    if(mossRef.active() && acceleration && !speedOptions("sft").includes(acceleration)){
      return showToast("当前 SFT 加速文件不可用，请重新选择加速方案");
    }
    if(pending.length+count>100)return showToast("最多等待 100 个任务");
    for(let i=0;i<count;i++){
      const graph=buildPromptGraph(count>1);
      const names=Object.values(graph).filter(n=>n.inputs.lora_name).map(n=>version(n.inputs.lora_name));
      if(mossRef.active())names.unshift("参考 ×"+mossRef.count());
      pending.push({graph,label:(names.join(" + ")||"底模")+" · "+state.width+"×"+state.height+" · "+state.posPrompt.slice(0,38)});
    }
    remember("studio3.pos",state.posPrompt);remember("studio3.neg",state.negPrompt);
    count=1;$("repeatBtn").textContent="×1";icon($("repeatBtn"),"layers");
    if(state.chime && !speaker)try{speaker=new AudioContext();}catch{}
    if(paused)showToast("队列已暂停，点击左下角队列继续");
    syncQueue();pump();
  }
  async function pump(){
    if(current||paused||!pending.length)return;
    current=pending.shift();current.started=Date.now();current.clientId=clientId;
    genStartTime=current.started;setGeneratingUI(true);syncQueue();
    updateHud("正在提交");
    try{
      const response=await fetch("/prompt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({prompt:current.graph,client_id:clientId})});
      const data=await response.json();
      if(!response.ok||!data.prompt_id)return finishGeneration([],data.error?.message||"请检查模型与参数");
      current.id=data.prompt_id;
      syncQueue();startTracking();
    }catch{finishGeneration([],"网络异常，请先核对是否已出图再重试");}
  }
  function startTracking(){
    activePromptId=current.id;genStartTime=current.started;setGeneratingUI(true);
    updateHud("等待进度");
    elapsedTimer=setInterval(updateMetric,400);
    schedule(200);
  }
  let polling=false,urgentPoll=false;
  function schedule(ms){
    clearTimeout(statusTimer);
    if(polling){urgentPoll=true;return;}
    if(current?.id)statusTimer=setTimeout(pollStatusOnce,ms);
  }
  async function pollStatusOnce(){
    if(polling||!current?.id)return;
    polling=true;
    const job=current;
    try{
      const r=await fetch("/studio/api/status?prompt_id="+encodeURIComponent(job.id),{cache:"no-store",signal:AbortSignal.timeout(10000)});
      if(!r.ok)throw Error();
      const st=await r.json();if(job!==current)return;
      if(st.prompt_done){
        const error=st.prompt_status==="error"?(st.error||"任务失败"):null;
        finishGeneration(st.prompt_images||[],error);return;
      }
      if(st.queue_pos===null){
        if(job.stopping)return finishGeneration([]);
        if((job.misses=(job.misses||0)+1)>=4)return finishGeneration([],"任务状态未知，请核对图库");
      }else{
        job.misses=0;
        if(st.queue_pos>0)updateHud("前方 "+st.queue_pos+" 个任务");
        else if(st.prompt_id===job.id)updateHud(st.stage_label,st.step,st.max_steps,st.phase);
      }
    }catch{if(current===job)setStatus("error","正在重连");}
    finally{
      polling=false;
      const urgent=urgentPoll;
      urgentPoll=false;
      const live=ws?.readyState===1 && Date.now()-lastStepAt<750;
      if(current?.id)schedule(urgent||current!==job?120:job.stopping||hudPhase>=2?350:live?950:450);
    }
  }
  // A SaveImage event carries the finished file names before the history
  // endpoint is populated. Display immediately, but wait for actual success
  // before advancing the queue. HTTP history still covers disconnects.
  const published=new WeakMap();
  function publishOutputs(job,images){
    if(!images.length || published.has(job))return;
    const loras=Object.values(job.graph).map(n=>n.inputs.lora_name).filter(Boolean);
    const mtime=Date.now()/1000;
    const items=images.map(im=>({...im,loras,mtime}));
    published.set(job,items);
    receive(items);
  }
  function finishGeneration(images,err){
    if(!current)return;
    const job=current,secs=(Date.now()-job.started)/1000;
    clearTimeout(statusTimer);clearInterval(elapsedTimer);
    current=null;activePromptId=null;setGeneratingUI(false);
    if(job.stopping&&!images.length){
      setStatus("online","已取消");showToast(paused?"已取消当前任务，队列仍暂停":"已取消当前任务");
    }else if(err){
      paused=true;failed.unshift({...job,err});failed.length=Math.min(20,failed.length);
      setStatus("error","已暂停");showToast("任务异常，请在队列中查看或重试",4000);
    }else{
      avg=avg?avg*.7+secs*.3:secs;
      setStatus("online","完成 "+secs.toFixed(1)+"s");
      pulse($("statusBadge"),"success");
      if(state.chime)ring();
      if(images.length)publishOutputs(job,images);
      else if(!published.has(job))refreshRecent(false);
    }
    syncQueue();pump();
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws?clientId=${encodeURIComponent(clientId)}`);
    ws.onopen = () => { if (!isGenerating) setStatus("online", "在线"); };
    ws.onclose = () => { setStatus("error", "重连中"); setTimeout(connectWS, 2500); };
    ws.onmessage = (ev) => {
      // The studio only displays finished images. Keep JSON progress events.
      if (typeof ev.data !== "string") return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if(!activePromptId || (msg.data?.prompt_id && msg.data.prompt_id!==activePromptId))return;
      if(current && msg.data?.prompt_id===activePromptId){
        if(msg.type==="executed" && current.graph[msg.data.node]?.class_type==="SaveImage"){
          const images=msg.data.output?.images;
          if(Array.isArray(images)){
            publishOutputs(current,images.filter(im=>im?.filename && (!im.type||im.type==="output")));
          }
        }
        if(msg.type==="execution_success" && published.has(current)){
          finishGeneration(published.get(current));
          return;
        }
      }
      if (msg.type === "progress" && msg.data && isGenerating) {
        const { value, max } = msg.data;
        if (max > 1) updateHud("采样生成中",value,max,"sampling");
      } else if (msg.type === "progress_state" && msg.data && msg.data.nodes && isGenerating) {
        for (const nd of Object.values(msg.data.nodes)) {
          if (nd && nd.state === "running" && nd.max > 1) {
            updateHud("采样生成中",nd.value,nd.max,"sampling");
            break;
          }
        }
      } else if(msg.type==="executing" && msg.data?.node!=null){
        const type=current?.graph[msg.data.node]?.class_type||"";
        const stage=/Decode/.test(type)?"解码":/Encode/.test(type)?"编码提示词":/Save/.test(type)?"保存图片":/Sampler/.test(type)?"采样":"载入模型";
        const phase=/Decode/.test(type)?"decoding":/Save/.test(type)?"saving":/Sampler/.test(type)?"sampling":"loading";
        updateHud(stage,0,phase==="sampling"?Number(current.graph[msg.data.node].inputs.steps)||0:0,phase);
      } else if(["execution_error","execution_success","execution_interrupted","executed","executing"].includes(msg.type))schedule(0);
    };
  }

  /* Autocomplete */
  const AC_CAT_META = {
    "0": { label: "通用", cls: "cat-0" },
    "1": { label: "画师", cls: "cat-1" },
    "3": { label: "作品", cls: "cat-3" },
    "4": { label: "角色", cls: "cat-4" },
    "5": { label: "元", cls: "cat-5" },
  };

  function formatAcCount(n) {
    if (!n || n >= 900000000) return "";
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k";
    return String(n);
  }

  let worker, ready=false, queryId=0, acTimer, paintFrame;
  let acEditor=null, acPending=false, queuedPick=null, blurTimer;
  const dict=new Map(), asked=new Set();
  function readList(key) {
    try {return JSON.parse(localStorage.getItem(key)||"[]");} catch {return [];}
  }
  function remember(key,value,max=32) {
    if(!value)return;
    try {localStorage.setItem(key,JSON.stringify([value,...readList(key).filter(x=>x!==value)].slice(0,max)));} catch {}
  }
  function loadAutocomplete(){
    if(!bootstrap.has_autocomplete)return;
    try {
      worker=new Worker("/studio/assets/tags.worker.js?v=3.0");
      worker.onerror=()=>{ready=false;hideAutocomplete();};
      worker.onmessage=({data:d})=>{
        if(d.ready){ready=true;paint();return;}
        if(d.info){for(const [k,v] of d.info)dict.set(k,v);paint();return;}
        if(d.id!==queryId || !d.list || !acEditor || document.activeElement!==acEditor)return;
        acPending=false;
        const pick=queuedPick;
        queuedPick=null;
        acMatches=d.list;
        acActiveIdx=0;
        if(pick && edSelectionUnchanged(pick)){
          const match=pick.tag ? acMatches.find(m=>m.tag===pick.tag) : acMatches[0];
          if(match)return applyAutocomplete(match.tag);
        }
        renderAutocomplete();
      };
    } catch {ready=false;}
  }
  const cleanTags=text=>text.replace(/(^|[,\n])[ \t]*⦸[^,\n]*(?=,|\n|$)/g,"$1").replace(/,[ \t]*(?=,|$)/gm,"").replace(/^[ \t]*,[ \t]*/gm,"").trim();
  function fullPrompt(){
    let txt=cleanTags(state.posPrompt);
    const prefix=state.prefix.trim().replace(/[,\s]+$/,""), suffix=state.suffix.trim().replace(/^[,\s]+/,"");
    if(prefix && !(txt===prefix || txt.startsWith(prefix+",")||txt.startsWith(prefix+"\n")))txt=prefix+(txt?",\n"+txt:"");
    if(suffix&&!txt.endsWith(suffix))txt=(txt?txt.replace(/[,\s]+$/,"")+",\n":"")+suffix;
    return txt;
  }
  function tagKey(t){
    return t.trim().toLowerCase().replace(/^⦸\s*/,"").replace(/^\((.+):[-+.\d]+\)$/,"$1").replaceAll("_"," ").replace(/\\([()])/g,"$1");
  }
  function colorLora(span,token){
    const match=token.match(/^(\s*<lora:)([^:<>]+)((?::[+-]?\d*\.?\d+){0,2})(>\s*)$/i);
    if(!match)return;
    span.replaceChildren(el("span",match[1],"lora-syntax"),document.createTextNode(match[2]));
    for(const value of match[3].split(":").slice(1)){
      span.append(el("span",":","lora-syntax"),el("span",value,"weight"));
    }
    span.append(el("span",match[4],"lora-syntax"));
  }
  function paint(){
    cancelAnimationFrame(paintFrame);
    paintFrame=requestAnimationFrame(()=>{
      const seen=new Set(),unknown=[];
      let dup=0,bad=0;
      const q=$("searchBox").classList.contains("hidden")?"":$("findText").value.toLowerCase();
      function paintField(ed,layer){
        const frag=document.createDocumentFragment();
        for(const token of ed.value.split(/([,，\n])/)){
          const raw=token.trim(),key=tagKey(token);
          if(!raw||raw===","||raw==="，"){frag.append(token);continue;}
          const info=dict.get(key);
          const cls=raw.startsWith("⦸")?"off":/^<lora:/i.test(raw)?"lora":/:\s*[-+.\d]+\)$/.test(raw)?"weight":
            raw.startsWith("@")||info?.cat==="1"?"artist":info?.cat==="4"?"person":key.split(/\s+/).length>6?"prose":"";
          const n=el("span",token,cls);
          n.dataset.tag=key;
          if(cls==="lora")colorLora(n,token);
          if(cls!=="off"){
            if(seen.has(key)){dup++;n.classList.add("dup");}seen.add(key);
            if(cls!=="lora"&&ready&&key.length<90&&!asked.has(key)){asked.add(key);unknown.push(key);}
            let depth=0;
            for(const c of raw.replace(/\\./g,"")){if(c==="(")depth++;if(c===")"&&--depth<0)break;}
            if(depth){bad++;n.classList.add("bad");}
          }
          if(q&&token.toLowerCase().includes(q))n.classList.add("match");
          frag.append(n);
        }
        layer.replaceChildren(frag,document.createTextNode("\u200b"));
        layer.hidden=!state.color;
        ed.classList.toggle("ink",state.color);
      }
      if(activeTab==="pos")paintField($("prefixEditor"),$("prefixPigment"));
      paintField($("promptEditor"),$("pigment"));
      if(unknown.length)worker.postMessage({tags:unknown});
      $("editorStatus").textContent=[dup?"重复 "+dup:"",bad?"括号 "+bad:""].filter(Boolean).join(" · ");
      $("pin").classList.toggle("active",!!(state.prefix||state.suffix));
    });
  }
  function bindEditor(){
    const ed=$("promptEditor"), layer=$("pigment"), tip=$("tagTip");
    $("promptScroll").addEventListener("scroll",()=>tip.classList.add("hidden"),{passive:true});
    ed.addEventListener("mousemove",e=>{
      if(!state.color||!ready||e.buttons)return;
      layer.style.pointerEvents="auto";layer.style.zIndex=2;
      const key=document.elementFromPoint(e.clientX,e.clientY)?.dataset.tag;
      layer.style.pointerEvents="";layer.style.zIndex="";
      const zh=dict.get(key)?.zh;
      tip.classList.toggle("hidden",!zh);
      if(zh){tip.textContent=zh;tip.style.left=Math.min(innerWidth-190,e.clientX+12)+"px";tip.style.top=(e.clientY+20)+"px";}
    });
    ed.addEventListener("mouseleave",()=>tip.classList.add("hidden"));
    ed.addEventListener("wheel",e=>{
      if(!e.ctrlKey||!e.deltaY)return;
      e.preventDefault();adjustWeightInEditor(e.deltaY<0 ? .1 : -.1);hideAutocomplete();
    },{passive:false});
    function replaceTag(remove){
      const b=getTagBoundsAt(ed.value,ed.selectionStart);
      if(!b)return;
      const prev=ed.value.slice(b.start,b.end);
      const next=remove?"":prev.startsWith("⦸")?prev.slice(1):"⦸"+prev;
      ed.setRangeText(next,b.start,b.end+(remove&&ed.value[b.end]===","?1:0),"end");
      saveEditorText(ed.value);hideAutocomplete();hideCtxMenu();
    }
    ed.addEventListener("click",e=>{if(e.altKey)replaceTag(false);});
    $("ctxDelete").onclick=()=>replaceTag(true);
    $("pin").onclick=()=>{
      const a=el("textarea"),b=el("textarea");a.value=state.prefix;b.value=state.suffix;
      panel("固定提示词").append(el("small","前缀显示在正文上方。LoRA 标签会集中到第一段，后缀只在生成时追加。"),
        field("前缀",a),field("后缀",b),action("保存",()=>{
          state.prefix=a.value.trim();state.suffix=b.value.trim();saveState();updateTokenCounter();sheet.close();
        },"primary"));
    };
    $("recall").onclick=()=>{
      panel("最近使用").append(el("small","恢复到当前标签页，固定词保持原样。"));
      for(const txt of readList("studio3."+activeTab)){
        const b=action(txt,()=>{ed.value=txt;saveEditorText(txt);sheet.close();ed.focus();},"saved");b.title=txt;section.append(b);
      }
    };
    const q=$("findText");
    $("findOpen").onclick=()=>{$("searchBox").classList.remove("hidden");q.focus();q.select();paint();};
    $("findClose").onclick=()=>{$("searchBox").classList.add("hidden");paint();ed.focus();};
    let lastMatch=null;
    $("findNext").onclick=()=>{
      const fields=activeTab==="pos"?[$("prefixEditor"),ed]:[ed];
      const t=q.value.toLowerCase();if(!t)return;
      const start=lastMatch?.query===t&&fields.includes(lastMatch.field)?fields.indexOf(lastMatch.field):0;
      for(let step=0;step<=fields.length;step++){
        const field=fields[(start+step)%fields.length];
        const from=step===0&&lastMatch?.query===t&&lastMatch.field===field?field.selectionEnd:0;
        const i=field.value.toLowerCase().indexOf(t,from);
        if(i<0)continue;
        lastMatch={query:t,field};
        field.focus({preventScroll:true});
        field.setSelectionRange(i,i+t.length);
        const surface=$("promptScroll"),caret=getCaretViewportCoords(field,i);
        surface.scrollTop+=caret.contentY-surface.getBoundingClientRect().top-surface.clientHeight*.45;
        return;
      }
      showToast("未找到");
    };
    q.oninput=paint;
    q.onkeydown=e=>{if(e.key==="Enter")$("findNext").click();if(e.key==="Escape")$("findClose").click();};
    document.addEventListener("keydown",e=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="f"&&!sheet.open&&!$("studioApp").classList.contains("focus")){
        e.preventDefault();$("findOpen").click();
      }
    });
  }

  function getCaretViewportCoords(textarea, pos) {
    let mirror = document.getElementById("acCaretMirror");
    if (!mirror) {
      mirror = document.createElement("div");
      mirror.id = "acCaretMirror";
      Object.assign(mirror.style, {
        position: "fixed",
        visibility: "hidden",
        pointerEvents: "none",
        top: "-9999px",
        left: "-9999px",
        whiteSpace: "pre-wrap",
        wordWrap: "break-word",
        overflowWrap: "break-word",
        overflow: "hidden",
      });
      document.body.appendChild(mirror);
    }

    const cs = window.getComputedStyle(textarea);
    const props = [
      "boxSizing", "fontFamily", "fontSize", "fontWeight", "fontStyle",
      "letterSpacing", "lineHeight", "paddingTop", "paddingRight",
      "paddingBottom", "paddingLeft", "borderTopWidth", "borderLeftWidth",
      "tabSize", "textIndent",
    ];
    for (const p of props) mirror.style[p] = cs[p];
    mirror.style.width = textarea.clientWidth + "px";

    const val = textarea.value || "";
    const idx = Math.max(0, Math.min(pos, val.length));
    mirror.textContent = val.slice(0, idx);
    const span = document.createElement("span");
    span.textContent = val.slice(idx, idx + 1) || "\u200b";
    mirror.appendChild(span);

    const rect = textarea.getBoundingClientRect();
    const lineHeight = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.55) || 21;
    const x = rect.left + span.offsetLeft - textarea.scrollLeft;
    let y = rect.top + span.offsetTop - textarea.scrollTop;
    const contentY=y;
    y = Math.max(rect.top, Math.min(y, Math.max(rect.top, rect.bottom - lineHeight)));
    return { x, y, lineHeight, rect,contentY };
  }

  function positionAutocomplete() {
    const ed = acEditor;
    const pop = $("acPopup");
    if (!ed || !pop || pop.classList.contains("hidden")) return;

    // Anchor horizontally to the beginning of the tag, not each typed character.
    const pos=ed.selectionStart || 0;
    const before=ed.value.slice(0,pos);
    const start=Math.max(before.lastIndexOf(","),before.lastIndexOf("，"),before.lastIndexOf("\n"))+1;
    const { x, y, lineHeight, rect } = getCaretViewportCoords(ed,pos);
    const bounds=$("promptScroll").getBoundingClientRect();
    if(y+lineHeight<bounds.top||y>bounds.bottom)return hideAutocomplete();
    const origin=start===pos?{x,y}:getCaretViewportCoords(ed,start);
    const popW = Math.max(340, Math.min(520, Math.round(rect.width)));
    pop.style.width = popW + "px";

    const left = Math.max(8, Math.min(origin.y===y?origin.x:rect.left, window.innerWidth - popW - 8));
    const gap = 6;
    const spaceBelow = window.innerHeight - (y + lineHeight + gap) - 8;
    const spaceAbove = y - gap - 8;

    pop.style.maxHeight = "280px";
    const needH = 280;

    let top;
    if (spaceBelow >= needH || spaceBelow >= spaceAbove) {
      pop.style.maxHeight = Math.max(120, Math.min(280, spaceBelow)) + "px";
      top = y + lineHeight + gap;
    } else {
      const maxH = Math.max(120, Math.min(280, spaceAbove));
      pop.style.maxHeight = maxH + "px";
      const actualH = Math.min(pop.scrollHeight || maxH, maxH);
      top = Math.max(8, y - actualH - gap);
    }

    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
  }

  function bindPromptInput(ed){
    ed.addEventListener("compositionstart",()=>{
      ed.classList.add("composing");
      hideAutocomplete();
    });
    ed.addEventListener("compositionend",()=>{
      ed.classList.remove("composing");
      saveEditorText(ed.value,ed);
      updateAutocomplete(ed);
    });
    ed.addEventListener("paste",hideAutocomplete);
    ed.addEventListener("input",e=>{
      if(e.isComposing||ed.classList.contains("composing")){
        if(ed===$("prefixEditor"))state.prefix=ed.value;
        fitPromptFields();
        return;
      }
      saveEditorText(ed.value,ed);
      if(/^(insertFromPaste|insertFromDrop|history|deleteByCut)/.test(e.inputType||""))hideAutocomplete();
      else updateAutocomplete(ed);
    });
    ed.addEventListener("blur",()=>{
      blurTimer=setTimeout(()=>{if(acEditor===ed)hideAutocomplete();},120);
    });
    ed.addEventListener("focus",()=>{
      clearTimeout(blurTimer);
      if(acEditor!==ed)hideAutocomplete();
      else if(acPending)updateAutocomplete(ed);
    });
    ed.addEventListener("keydown",e=>{
      if(e.isComposing||e.keyCode===229||ed.classList.contains("composing"))return;
      const ctrl=e.ctrlKey||e.metaKey;
      const arrow=e.key==="ArrowUp"||e.key==="ArrowDown";
      const visible=acEditor===ed&&acMatches.length&&!$("acPopup").classList.contains("hidden");
      if(ctrl&&arrow){
        e.preventDefault();
        hideAutocomplete();
        adjustWeightInEditor(e.key==="ArrowUp" ? .1 : -.1,false,ed);
        return;
      }
      if(e.key==="Escape"&&(visible||acPending)){
        e.preventDefault();hideAutocomplete();return;
      }
      if(visible&&arrow){
        e.preventDefault();
        acActiveIdx=(acActiveIdx+(e.key==="ArrowUp"?-1:1)+acMatches.length)%acMatches.length;
        highlightCompletion();
        return;
      }
      if(e.key==="Enter"&&e.shiftKey&&!ctrl){
        hideAutocomplete();return;
      }
      if(visible&&!ctrl&&!e.shiftKey&&(e.key==="Enter"||e.key==="Tab")){
        e.preventDefault();
        selectCompletion(acPending&&acActiveIdx!==0?acMatches[acActiveIdx].tag:null);
        return;
      }
      if(e.key==="Enter"&&(ctrl||state.enterToGen!==false)){
        e.preventDefault();
        if(e.repeat)return;
        hideAutocomplete();
        if(ed===$("prefixEditor"))commitPrefix();
        showPress($("btnGenerate"));
        triggerGenerate();
      }
    });
  }

  function edSelectionUnchanged(pick){
    return acEditor===pick.editor && acEditor.selectionStart===pick.start && acEditor.selectionEnd===pick.end;
  }

  function selectCompletion(tag){
    const ed=acEditor;
    if(!ed||document.activeElement!==ed)return hideAutocomplete();
    if(!acPending)return applyAutocomplete(tag || acMatches[acActiveIdx].tag);
    queuedPick={tag,editor:ed,start:ed.selectionStart,end:ed.selectionEnd};
  }

  function highlightCompletion(){
    const pop=$("acPopup");
    pop.querySelector(".ac-row.active")?.classList.remove("active");
    const active=pop.children[acActiveIdx];
    if(!active)return;
    active.classList.add("active");
    if(active.offsetTop<pop.scrollTop)pop.scrollTop=active.offsetTop;
    else if(active.offsetTop+active.offsetHeight>pop.scrollTop+pop.clientHeight)
      pop.scrollTop=active.offsetTop+active.offsetHeight-pop.clientHeight;
  }

  function hideAutocomplete() {
    queryId++;clearTimeout(acTimer);
    acEditor=null;acPending=false;queuedPick=null;
    $("acPopup").classList.add("hidden");
    acMatches = [];
  }

  function renderAutocomplete() {
    const pop = $("acPopup");
    if (!acMatches.length) {
      pop.classList.add("hidden");
      return;
    }
    const rows=document.createDocumentFragment();
    const used=new Set((activeTab==="pos"?fullPrompt():acEditor.value).split(/[,，\n]/).map(tagKey));
    acMatches.forEach((m, i) => {
      const row = document.createElement("div");
      row.className = "ac-row" + (i === acActiveIdx ? " active" : "");

      const left = document.createElement("div");
      left.className = "ac-left";
      const badge = document.createElement("span");
      if (m.isLora) {
        badge.className = "ac-cat cat-lora";
        badge.textContent = "LoRA";
      } else {
        const cm = AC_CAT_META[m.cat] || AC_CAT_META["0"];
        badge.className = "ac-cat " + cm.cls;
        badge.textContent = cm.label;
      }
      const t = document.createElement("span");
      t.className = "ac-tag" + (m.isLora ? " is-lora" : (m.cat ? ` tag-cat-${m.cat}` : ""));
      t.textContent = m.tag;
      if(used.has(tagKey(m.tag))){row.classList.add("used");t.textContent+=" ✓";}
      left.append(badge, t);

      const right = document.createElement("div");
      right.className = "ac-right";
      const zh = document.createElement("span");
      zh.className = "ac-zh";
      zh.textContent = m.isLora ? m.label : (m.zh || "");
      right.appendChild(zh);
      const cntTxt = formatAcCount(m.count);
      if (cntTxt) {
        const cnt = document.createElement("span");
        cnt.className = "ac-cnt";
        cnt.textContent = cntTxt;
        right.appendChild(cnt);
      }

      row.append(left, right);
      row.onmousedown = (ev) => {
        ev.preventDefault();
        selectCompletion(m.tag);
      };
      rows.appendChild(row);
    });
    pop.replaceChildren(rows);
    pop.scrollTop=0;
    pop.classList.remove("hidden");
    positionAutocomplete();
    highlightCompletion();
  }

  function updateAutocomplete(ed) {
    if(document.activeElement!==ed)return;
    if(acEditor!==ed)hideAutocomplete();
    acEditor=ed;
    clearTimeout(acTimer);const id=++queryId;
    acPending=false;queuedPick=null;
    const pos = ed.selectionStart || 0;
    const before = ed.value.slice(0, pos);
    const segRaw = before.split(/[,，\n]/).pop().trim();
    const seg = segRaw.toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();
    if (seg.length < 1) return hideAutocomplete();

    // Check <lora:... trigger
    const loraMatch = segRaw.match(/^<l(?:o(?:r(?:a(?::([^>]*))?)?)?)?$/i);
    if (loraMatch && bootstrap && bootstrap.loras && bootstrap.loras.length) {
      const kw = (loraMatch[1] || "").trim().toLowerCase();
      acMatches = bootstrap.loras
        .filter((name) => !kw || name.toLowerCase().includes(kw))
        .slice(0, 14)
        .map((name) => {
          const stem = name.replace(/\.(safetensors|ckpt|pt)$/i, "").split(/[\\/]/).pop();
          return { tag: `<lora:${stem}:0.9>`, label: name, isLora: true };
        });
      acActiveIdx = 0;
      renderAutocomplete();
      return;
    }

    if(ready){
      // Keep the previous list painted until this query is ready.
      acPending=true;
      acTimer=setTimeout(()=>worker.postMessage({query:seg,id,recent:readList("studio3.tags")}),35);
      return;
    }
    acMatches=FALLBACK_TAGS.filter(t=>t.lower.includes(seg)).slice(0,18);
    acActiveIdx=0;renderAutocomplete();
  }

  function escapeTagParens(tag) {
    if (!tag || tag.startsWith("<lora:")) return tag;
    return tag.replace(/\\([()])/g, "$1").replace(/([()])/g, "\\$1");
  }

  function applyAutocomplete(tag) {
    const ed=acEditor;
    if(!ed||document.activeElement!==ed)return hideAutocomplete();
    remember("studio3.tags",tag,80);
    tag = escapeTagParens(tag);
    const pos = ed.selectionStart;
    const before = ed.value.slice(0, pos);
    const after = ed.value.slice(ed.selectionEnd);
    const segRaw = before.split(/[,，\n]/).pop();
    const prefix = before.slice(0, before.length - segRaw.length);
    const leadSpace = prefix && !prefix.endsWith(" ") && !prefix.endsWith("\n") ? " " : "";
    // Preserve newlines (\r / \n) after cursor — only strip horizontal spaces and optional comma
    const cleanAfter = after.replace(/^[ \t]*[,，]?[ \t]*/, "");
    const moveToPrefix=ed===$("promptEditor")&&activeTab==="pos"&&/^<lora:/i.test(tag);
    const insert = moveToPrefix?tag:(cleanAfter.startsWith("\n") || cleanAfter.startsWith("\r\n") ? tag + "," : tag + ", ");
    const nextVal = prefix + leadSpace + insert + cleanAfter;
    ed.value = nextVal;
    const newCursor = (prefix + leadSpace + insert).length;
    ed.setSelectionRange(newCursor, newCursor);
    hideAutocomplete();
    saveEditorText(nextVal,ed);
    ed.focus();
  }

  /* Double-Click Full Tag Selection & Weight Adjustment */
  function getTagBoundsAt(text, pos) {
    if (!text) return null;
    let i = Math.max(0, Math.min(pos, text.length));
    // If cursor sits right on a comma/newline, step left 1 char if possible
    if (i > 0 && (i === text.length || text[i] === "," || text[i] === "\n")) {
      if (text[i - 1] !== "," && text[i - 1] !== "\n") i -= 1;
    }
    if (text[i] === "," || text[i] === "\n") return null;

    let start = i;
    while (start > 0 && text[start - 1] !== "," && text[start - 1] !== "\n") start -= 1;
    let end = i;
    while (end < text.length && text[end] !== "," && text[end] !== "\n") end += 1;

    while (start < end && (text[start] === " " || text[start] === "\t")) start += 1;
    while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
    return start < end ? { start, end } : null;
  }

  function saveEditorText(nextVal,ed=$("promptEditor")) {
    if (ed===$("prefixEditor")) state.prefix = nextVal;
    else if (activeTab === "pos") state.posPrompt = nextVal;
    else state.negPrompt = nextVal;
    saveState();
    updateTokenCounter();
  }

  function adjustWeightInEditor(delta, reset = false, ed = $("promptEditor")) {
    const val = ed.value;
    let start = ed.selectionStart || 0;
    let end = ed.selectionEnd || 0;

    if (start === end) {
      const b = getTagBoundsAt(val, start);
      if (!b) return showToast("请先点中或选中一个标签");
      start = b.start;
      end = b.end;
    } else {
      // Trim outer horizontal whitespace from manual selection
      while (start < end && (val[start] === " " || val[start] === "\t")) start += 1;
      while (end > start && (val[end - 1] === " " || val[end - 1] === "\t")) end -= 1;
      if (start === end) return;
    }

    const raw = val.slice(start, end);
    let updated = raw;

    // Case 1: <lora:name:weight>
    const loraRe = /^<lora:([^:>]+)(?::([+-]?\d*\.?\d+))?(?::([+-]?\d*\.?\d+))?>$/i;
    const lm = raw.match(loraRe);
    if (lm) {
      const oldW = lm[2] !== undefined ? parseFloat(lm[2]) : 1.0;
      let nextW = reset ? 1.0 : Math.round((oldW + delta) * 100) / 100;
      nextW = Math.max(0.1, Math.min(2.0, nextW));
      const wStr = Number.isInteger(nextW * 10) ? nextW.toFixed(1) : String(nextW);
      updated = "<lora:"+lm[1]+":"+wStr+(lm[3]===undefined?"":":"+lm[3])+">";
    } else {
      // Case 2: unescaped (inner:weight)
      const wm = raw.match(/^\((.+):([+-]?\d+(?:\.\d+)?)\)$/);
      if (wm && !raw.startsWith("\\(")) {
        const inner = wm[1];
        const oldW = parseFloat(wm[2]);
        let nextW = reset ? 1.0 : Math.round((oldW + delta) * 10) / 10;
        nextW = Math.max(0.1, Math.min(3.0, nextW));
        if (reset || Math.abs(nextW - 1.0) < 1e-6) updated = inner;
        else updated = `(${inner}:${nextW.toFixed(1)})`;
      } else if (!reset) {
        let nextW = Math.round((1.0 + delta) * 10) / 10;
        nextW = Math.max(0.1, Math.min(3.0, nextW));
        updated = `(${raw}:${nextW.toFixed(1)})`;
      }
    }

    const nextVal = val.slice(0, start) + updated + val.slice(end);
    ed.value = nextVal;
    ed.focus();
    ed.setSelectionRange(start, start + updated.length);
    saveEditorText(nextVal,ed);
  }

  function hideCtxMenu() {
    $("ctxMenu").classList.add("hidden");
  }

  function showCtxMenu(x, y) {
    const menu = $("ctxMenu");
    menu.classList.remove("hidden");
    const mw = menu.offsetWidth || 240;
    const mh = menu.offsetHeight || 78;
    const left = Math.max(8, Math.min(x, window.innerWidth - mw - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - mh - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  /* Draggable Left Pane Width */
  function initResizer() {
    const resizer = $("paneResizer");
    let dragging = false;
    resizer.addEventListener("mousedown", (e) => {
      dragging = true;
      resizer.classList.add("dragging");
      document.body.style.cursor = "col-resize";
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const w = Math.max(340, Math.min(760, e.clientX));
      state.leftWidth = w;
      document.documentElement.style.setProperty("--left-w", `${w}px`);
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove("dragging");
      document.body.style.cursor = "";
      saveState();
    });
  }

  // Share only the inference configuration, never prompt text or local UI state.
  async function sendMobileMix(event) {
    const button=event.currentTarget;
    if(!bootstrap || button.disabled)return;
    const {mode,unet,clip,clipType,vae,ckpt,width,height,steps,cfg,sampler,scheduler,batch}=state;
    const isMoss=mode!=="ckpt" && !!mossKind(unet);
    const layers=new Map();
    for(const l of state.loras){
      if(!l.name)continue;
      const enabled=l.enabled!==false && !(isMoss && /anima|hgk/i.test(l.name) && !/moss/i.test(l.name));
      layers.set(l.name,{name:l.name,strength:Number(l.strength??1),clipStrength:l.clipStrength,enabled});
    }
    const config={mode,unet,clip,clipType,vae,ckpt,width,height,steps,cfg,sampler,scheduler,batch,loras:[...layers.values()]};
    const label=isMoss?mossLabels[mossKind(unet)]:shortLoraName(mode==="ckpt"?ckpt:unet);
    const data={version:1,sentAt:Date.now(),name:(label+" · "+steps+" 步 · "+width+"×"+height).slice(0,32),config};
    button.disabled=true;
    try{
      const response=await fetch("/api/userdata/studio-mobile-v1.json?overwrite=true",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)
      });
      if(!response.ok)throw Error();
      sheet.close();
      showToast("已发送 · 手机画室 → 预设 → 电脑发来的配置",4500);
    }catch{showToast("发送失败，请检查 ComfyUI 连接或用户数据权限",4000);}
    finally{button.disabled=false;}
  }

  function bindEvents() {
    initResizer();

    $("pillSplit").onclick = () => { state.mode = "split"; saveState(); syncUIFromState(); };
    $("pillCkpt").onclick = () => { state.mode = "ckpt"; saveState(); syncUIFromState(); };

    const offsets={pos:0,neg:0};
    function switchTab(tab){
      const scroll=$("promptScroll");
      offsets[activeTab]=scroll.scrollTop;
      activeTab=tab;
      syncPromptTabUI();
      scroll.scrollTop=offsets[tab];
    }
    $("tabPos").onclick=()=>switchTab("pos");
    $("tabNeg").onclick=()=>switchTab("neg");

    const ed = $("promptEditor");
    bindPromptInput(ed);
    bindPromptInput($("prefixEditor"));
    $("promptScroll").addEventListener("scroll", () => {
      if (!$("acPopup").classList.contains("hidden")) positionAutocomplete();
    });
    window.addEventListener("resize", () => {
      if (!$("acPopup").classList.contains("hidden")) positionAutocomplete();
    });
    // Double-click selects entire tag cleanly
    ed.addEventListener("dblclick", (e) => {
      const b = getTagBoundsAt(ed.value, ed.selectionStart || 0);
      if (b) {
        e.preventDefault();
        ed.setSelectionRange(b.start, b.end);
        hideAutocomplete();
      }
    });

    // Right-click floating context toolbar
    ed.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      hideAutocomplete();
      if ((ed.selectionStart || 0) === (ed.selectionEnd || 0)) {
        const b = getTagBoundsAt(ed.value, ed.selectionStart || 0);
        if (b) ed.setSelectionRange(b.start, b.end);
      }
      showCtxMenu(e.clientX, e.clientY);
    });

    $("ctxMenu").addEventListener("mousedown", (e) => e.preventDefault());
    $("ctxCopy").onclick = async () => {
      const sel = ed.value.slice(ed.selectionStart || 0, ed.selectionEnd || 0);
      if (!sel) return showToast("没有选中的文字");
      try {
        await navigator.clipboard.writeText(sel);
        showToast("已复制选中标签");
      } catch (_) {
        document.execCommand("copy");
        showToast("已复制");
      }
      hideCtxMenu();
    };
    $("ctxCut").onclick = async () => {
      const s = ed.selectionStart || 0;
      const ePos = ed.selectionEnd || 0;
      const sel = ed.value.slice(s, ePos);
      if (!sel) return showToast("没有选中的文字");
      try { await navigator.clipboard.writeText(sel); } catch (_) { document.execCommand("copy"); }
      const nextVal = ed.value.slice(0, s) + ed.value.slice(ePos);
      ed.value = nextVal;
      ed.setSelectionRange(s, s);
      saveEditorText(nextVal);
      hideCtxMenu();
      showToast("已剪切");
    };
    $("ctxPaste").onclick = async () => {
      try {
        const rawClip = await navigator.clipboard.readText();
        const clip = rawClip ? rawClip.replace(/\r\n?/g, "\n") : "";
        if (!clip) return showToast("剪贴板为空");
        const s = ed.selectionStart || 0;
        const ePos = ed.selectionEnd || 0;
        const nextVal = ed.value.slice(0, s) + clip + ed.value.slice(ePos);
        ed.value = nextVal;
        ed.setSelectionRange(s + clip.length, s + clip.length);
        saveEditorText(nextVal);
        hideAutocomplete();
        if (activeTab === "pos") {
          updateLoraPromptHint();
          updateParamsSummary();
        }
        showToast("已粘贴");
      } catch (_) {
        showToast("浏览器未授权读取剪贴板，请用 Ctrl+V");
      }
      hideCtxMenu();
    };
    $("ctxWeightUp").onclick = () => adjustWeightInEditor(0.1, false);
    $("ctxWeightDown").onclick = () => adjustWeightInEditor(-0.1, false);
    $("ctxWeightReset").onclick = () => { adjustWeightInEditor(0, true); hideCtxMenu(); };

    document.addEventListener("mousedown", (e) => {
      if (!$("ctxMenu").contains(e.target)) hideCtxMenu();
    });
    ed.addEventListener("input", hideCtxMenu);

    $("chkEnterGen").onchange = (e) => {
      state.enterToGen = e.target.checked;
      saveState();
    };

    $("btnPastePrompt").onclick = async () => {
      try {
        const rawTxt = await navigator.clipboard.readText();
        const txt = rawTxt ? rawTxt.replace(/\r\n?/g, "\n").trim() : "";
        if (!txt) return showToast("剪贴板里是空的");
        ed.value = txt;
        if (activeTab === "pos") state.posPrompt = txt;
        else state.negPrompt = txt;
        saveState();
        updateTokenCounter();
        hideAutocomplete();
        if (activeTab === "pos") {
          updateLoraPromptHint();
          updateParamsSummary();
        }
        showToast("已粘贴填入");
      } catch (_) {
        showToast("请直接在框内 Ctrl+V 粘贴");
      }
    };

    $("btnClearPrompt").onclick = () => {
      ed.value = "";
      if (activeTab === "pos") state.posPrompt = "";
      else state.negPrompt = "";
      saveState();
      updateTokenCounter();
      hideAutocomplete();
    };

    $("btnGenerate").onclick = triggerGenerate;
    $("btnPasteGen").onclick = async () => {

      try {
        const txt = (await navigator.clipboard.readText()).trim();
        if (!txt) return showToast("剪贴板里是空的");
        state.posPrompt = txt;
        if (activeTab === "pos") $("promptEditor").value = txt;
        saveState();
        updateTokenCounter();
        triggerGenerate();
      } catch (_) {
        showToast("浏览器未授权读取剪贴板，请 Ctrl+V 后按 Ctrl+Enter");
      }
    };

    /* Bottom Dock Buttons (Pop UP / Collapse DOWN) & Section Close Headers */
    document.querySelectorAll("#paramDock .dock-btn").forEach((btn) => {
      btn.onclick = () => toggleDockPanel(btn.dataset.section);
    });
    document.querySelectorAll(".card-header[data-section]").forEach((hdr) => {
      hdr.onclick = () => {
        state.activePanel = "";
        saveState();
        syncDockUI();
      };
    });
    const dockSr = $("dockBtn-snapref");
    if (dockSr) {
      dockSr.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dockSr.classList.add("dragover");
        const impOv = $("importDropOverlay");
        if (impOv) impOv.classList.add("hidden");
      });
      dockSr.addEventListener("dragleave", () => dockSr.classList.remove("dragover"));
      dockSr.addEventListener("drop", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        dockSr.classList.remove("dragover");
        const impOv = $("importDropOverlay");
        if (impOv) impOv.classList.add("hidden");
        if (draggedStudioItem) {
          const item = draggedStudioItem;
          draggedStudioItem = null;
          try {
            const resp = await fetch(imageUrl(item));
            const blob = await resp.blob();
            const f = new File([blob], item.filename || "history.png", { type: blob.type || "image/png" });
            uploadSnaprefFiles([f]);
          } catch (err) {
            showToast("读取历史图失败: " + (err && err.message ? err.message : String(err)), 3200);
          }
          return;
        }
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          uploadSnaprefFiles(e.dataTransfer.files);
        }
      });
    }

    /* LoRA Module Controls */
    $("btnAddLora").onclick = () => {
      const name = $("loraPicker").value;
      if (!name) return showToast("当前没有可用的 LoRA 模型");
      if(handleAccelerator(name,true))return;
      const existing = state.loras.find((x) => x.name === name);
      if (existing) {
        existing.enabled = true;
        if(existing.strength===0)existing.strength=1;
        writeTag(existing);
        saveState();
        renderLoras();
        return showToast("该 LoRA 已在列表中，已为你启用");
      }
      const added={name,strength:1,enabled:true};
      state.loras.push(added);
      writeTag(added);
      state.activePanel = "lora";
      saveState();
      renderLoras();
      syncDockUI();
      showToast("已添加 LoRA: " + shortLoraName(name));
    };

    /* SnapRef Reference Controls */
    document.querySelectorAll(".card-header .ios-switch").forEach((sw) => {
      sw.onclick = (e) => e.stopPropagation();
    });
    $("snaprefEnabled").onchange = (e) => {
      state.snapref.enabled = e.target.checked;
      saveState();
      updateParamsSummary();
    };
    $("btnAddSnapref").onclick = (e) => {
      e.stopPropagation();
      $("snaprefFileInput").click();
    };
    $("btnClearSnapref").onclick = (e) => {
      e.stopPropagation();
      state.snapref.images = [];
      state.snapref.enabled = false;
      saveState();
      renderSnapref();
    };
    document.querySelectorAll("#snaprefModes .snapref-pill").forEach((b) => {
      b.onclick = () => {
        state.snapref.mode = b.dataset.mode;
        saveState();
        renderSnapref();
      };
    });
    bindStepper({
      minusBtn: $("snaprefFidelityMinus"),
      plusBtn: $("snaprefFidelityPlus"),
      numInput: $("snaprefFidelityInput"),
      min: 0.0,
      max: 1.0,
      step: 0.05,
      decimals: 2,
      onChange: (v) => {
        state.snapref.fidelity = v;
        saveState();
      },
    });
    $("snaprefAdapter").onchange = (e) => {
      state.snapref.adapter = e.target.value;
      saveState();
    };
    const dz = $("snaprefDropzone");
    dz.onclick = () => $("snaprefFileInput").click();
    $("snaprefFileInput").onchange = (e) => {
      if (e.target.files && e.target.files.length) uploadSnaprefFiles(e.target.files);
      e.target.value = "";
    };
    const srCard = $("secCard-snapref");
    srCard.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.stopPropagation();
      srCard.classList.add("dragover");
      dz.classList.add("dragover");
      const impOv = $("importDropOverlay");
      if (impOv) impOv.classList.add("hidden");
    });
    srCard.addEventListener("dragleave", (e) => {
      if (!srCard.contains(e.relatedTarget)) {
        srCard.classList.remove("dragover");
        dz.classList.remove("dragover");
      }
    });
    srCard.addEventListener("drop", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      srCard.classList.remove("dragover");
      dz.classList.remove("dragover");
      const impOv = $("importDropOverlay");
      if (impOv) impOv.classList.add("hidden");
      if (draggedStudioItem) {
        const item = draggedStudioItem;
        draggedStudioItem = null;
        try {
          const resp = await fetch(imageUrl(item));
          const blob = await resp.blob();
          const f = new File([blob], item.filename || "history.png", { type: blob.type || "image/png" });
          uploadSnaprefFiles([f]);
        } catch (err) {
          showToast("读取历史图失败: " + (err && err.message ? err.message : String(err)), 3200);
        }
        return;
      }
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        uploadSnaprefFiles(e.dataTransfer.files);
      }
    });
    window.addEventListener("paste", (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const imgFiles = [];
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length) {
        e.preventDefault();
        if(mossRef.isSft()){
          mossRef.openPanel();mossRef.upload(imgFiles);
        }else uploadSnaprefFiles(imgFiles);
      }
    });

    document.querySelectorAll("#resPresets .preset-btn").forEach((b) => {
      b.onclick = () => {
        state.width = Number(b.dataset.w);
        state.height = Number(b.dataset.h);
        saveState();
        syncUIFromState();
      };
    });
    $("btnSwapRes").onclick = (e) => {
      e.stopPropagation();
      const t = state.width;
      state.width = state.height;
      state.height = t;
      saveState();
      syncUIFromState();
    };
    bindStepper({
      minusBtn: $("widthMinus"),
      plusBtn: $("widthPlus"),
      numInput: $("widthInput"),
      min: 256,
      max: 2048,
      step: 64,
      decimals: 0,
      onChange: (v) => {
        state.width = v;
        saveState();
        syncUIFromState();
      },
    });
    bindStepper({
      minusBtn: $("heightMinus"),
      plusBtn: $("heightPlus"),
      numInput: $("heightInput"),
      min: 256,
      max: 2048,
      step: 64,
      decimals: 0,
      onChange: (v) => {
        state.height = v;
        saveState();
        syncUIFromState();
      },
    });
    const setSteps = bindStepper({
      minusBtn: $("stepsMinus"),
      plusBtn: $("stepsPlus"),
      numInput: $("stepsInput"),
      rangeInput: $("stepsRange"),
      min: 1,
      max: 50,
      step: 1,
      decimals: 0,
      onChange: (v) => {
        state.steps = v;
        syncQuickChips();
        const option=$("mossSpeed").selectedOptions[0];
        if(option)option.textContent=speedLabel(option.value)+" · "+v+" 步";
        saveState();
        updateParamsSummary();
      },
    });
    const setCfg = bindStepper({
      minusBtn: $("cfgMinus"),
      plusBtn: $("cfgPlus"),
      numInput: $("cfgInput"),
      rangeInput: $("cfgRange"),
      min: 1.0,
      max: 12.0,
      step: 0.5,
      decimals: 1,
      onChange: (v) => {
        state.cfg = v;
        syncQuickChips();
        saveState();
        updateParamsSummary();
      },
    });
    document.querySelectorAll("#stepsQuick .qchip").forEach((b) => {
      b.onclick = () => setSteps(b.dataset.val);
    });
    document.querySelectorAll("#cfgQuick .qchip").forEach((b) => {
      b.onclick = () => setCfg(b.dataset.val);
    });
    $("samplerSelect").onchange = (e) => { state.sampler = e.target.value; saveState(); };
    $("schedulerSelect").onchange = (e) => { state.scheduler = e.target.value; saveState(); };
    $("batchSelect").onchange = (e) => { state.batch = Number(e.target.value); saveState(); };
    $("seedInput").onchange = (e) => {
      state.seed = e.target.value;
      state.locked=lockSeed=!!state.seed;
      $("btnLockSeed").replaceChildren();icon($("btnLockSeed"),lockSeed?"lock":"dice");
      saveState();
    };
    $("btnLockSeed").onclick = () => {
      state.locked=lockSeed=!lockSeed;
      if(lockSeed && !state.seed){
        state.seed=String(Math.floor(Math.random()*2**32));
        $("seedInput").value=state.seed;
      }
      saveState();
      $("btnLockSeed").replaceChildren();icon($("btnLockSeed"),lockSeed?"lock":"dice");
      showToast(lockSeed ? "已锁定种子" : "已切回随机种子");
    };

    $("unetSelect").onchange = (e) => {
      if(bootstrap && mossKind(e.target.value))return selectMoss(e.target.value);
      rememberMoss();
      if(mossKind(state.unet)){
        state.loras=state.loras.filter(l=>!acceleratorKind(l.name));
        syncSpeedText();
      }
      state.unet = e.target.value;
      const uLow = (state.unet || "").toLowerCase();
      if (bootstrap && uLow.includes("moss")) {
        const mc = pickMatch(bootstrap.clips, ["qwen3.5_9b", "qwen3.5"]);
        const mv = pickMatch(bootstrap.vaes, ["flux2-vae_small", "flux2-vae"]);
        if (mc) state.clip = mc;
        if (bootstrap.clip_types && bootstrap.clip_types.includes("moss_image")) state.clipType = "moss_image";
        if (mv) state.vae = mv;
        state.steps = 25;
        state.cfg = 2.5;
        if (bootstrap.samplers && bootstrap.samplers.includes("er_sde")) state.sampler = "er_sde";
        if (bootstrap.schedulers && bootstrap.schedulers.includes("simple")) state.scheduler = "simple";
        (state.loras || []).forEach((l) => {
          if (/anima|hgk/i.test(l.name || "") && !/moss/i.test(l.name || "")) l.enabled = false;
        });
        if (state.snapref) state.snapref.enabled = false;
        saveState();
        syncUIFromState();
        showToast("已切至 MOSS-Image：自动配对 Qwen3.5 + Flux2 VAE + 25步/CFG 2.5（支持中文自然语言）", 4200);
        return;
      } else if (bootstrap && uLow.includes("anima")) {
        for(const l of state.loras)if(/moss/i.test(l.name))l.enabled=false;
        const ac = pickMatch(bootstrap.clips, ["qwen_3_06b", "qwen_3"]);
        const av = pickMatch(bootstrap.vaes, ["qwen_image_vae"]);
        if (ac) state.clip = ac;
        if (bootstrap.clip_types && bootstrap.clip_types.includes("stable_diffusion")) state.clipType = "stable_diffusion";
        if (av) state.vae = av;
        let tipExtra = "";
        if (uLow.includes("turbo")) {
          state.steps = 8;
          state.cfg = 1.0;
          if (bootstrap.samplers && bootstrap.samplers.includes("euler")) state.sampler = "euler";
          tipExtra = " + 8步/CFG 1.0";
        } else if (uLow.includes("base")) {
          state.steps = 28;
          state.cfg = 4.0;
          if (bootstrap.samplers && bootstrap.samplers.includes("er_sde")) state.sampler = "er_sde";
          tipExtra = " + 28步/CFG 4.0";
        }
        saveState();
        syncUIFromState();
        showToast("已切换 Anima：自动配对 Qwen3-0.6B + Qwen VAE" + tipExtra, 3500);
        return;
      }
      saveState();
      syncUIFromState();
    };
    $("clipSelect").onchange = (e) => { state.clip = e.target.value; saveState(); };
    $("clipTypeSelect").onchange = (e) => { state.clipType = e.target.value; saveState(); };
    $("vaeSelect").onchange = (e) => { state.vae = e.target.value; saveState(); };
    $("ckptSelect").onchange = (e) => { state.ckpt = e.target.value; saveState(); updateParamsSummary(); };

    /* Center & Right Pane Controls */
    $("btnPrevImg").onclick=()=>go(currentIndex-1);
    $("btnNextImg").onclick=()=>go(currentIndex+1);
    $("btnStarCur").onclick=()=>{if(currentItem())toggleFavorite(currentItem());};
    $("btnSaveImg").onclick = () => {
      const list = visibleImages();
      if (!list.length) return;
      const a = document.createElement("a");
      a.href = imageUrl(list[currentIndex]);
      a.download = list[currentIndex].filename;
      a.click();
    };
    bindGallery();
    bindMainImage($("mainImage"));
    $("lightbox").onclick = (e) => { if (e.target === $("lightbox")) $("lightbox").classList.add("hidden"); };
    $("btnLbClose").onclick = () => $("lightbox").classList.add("hidden");
    $("btnLbSave").onclick = () => $("btnSaveImg").click();

    $("btnFilterFav").onclick = () => {
      favOnly = !favOnly;
      $("btnFilterFav").classList.toggle("active", favOnly);
      markStar($("btnFilterFav"),favOnly);
      currentIndex = 0;
      renderViewerAndHistory();
    };
    $("btnRefreshHistory").onclick = () => refreshRecent(false);

    window.addEventListener("keydown", (e) => {
      if(sheet.open||$("crPanel").open)return;
      if(e.key==="Escape")originalRequest++;
      if (document.activeElement && ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement.tagName)) return;
      if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==="c"
         &&!e.defaultPrevented&&!e.isComposing&&!document.activeElement?.isContentEditable
         &&!window.getSelection()?.toString()&&displayedItem()){
        e.preventDefault();
        if(!e.repeat)copyOriginal(displayedItem());
        return;
      }
      if(e.key==="Tab"&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&$("lightbox").classList.contains("hidden")&&
         (document.activeElement===document.body||$("studioApp").classList.contains("focus")||$("centerPane").contains(document.activeElement))){
        e.preventDefault();$("focus").click();return;
      }
      if (e.key === "ArrowLeft") $("btnPrevImg").click();
      else if (e.key === "ArrowRight") $("btnNextImg").click();
      else if (e.key === "Escape") {
        if (!$("lightbox").classList.contains("hidden")) {
          $("lightbox").classList.add("hidden");
        } else if($("rightPane").classList.contains("wide"))$("rightPane").classList.remove("wide");
        else if($("studioApp").classList.contains("focus"))$("focus").click();
        else if (state.activePanel) {
          state.activePanel = "";
          saveState();
          syncDockUI();
        }
      }
    });

    initGlobalImageImportDrop();
  }

  // ================= Drag-and-Drop Image Metadata Import =================
  async function inflateZlibBytes(bytes) {
    if (typeof DecompressionStream === "undefined") return null;
    try {
      const ds = new DecompressionStream("deflate");
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch (_) {
      try {
        const dsRaw = new DecompressionStream("deflate-raw");
        const stream = new Blob([bytes]).stream().pipeThrough(dsRaw);
        const buf = await new Response(stream).arrayBuffer();
        return new Uint8Array(buf);
      } catch (__) {
        return null;
      }
    }
  }

  async function parsePngTextChunks(buf) {
    const u8 = new Uint8Array(buf);
    if (
      u8.length < 24 ||
      u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4e || u8[3] !== 0x47 ||
      u8[4] !== 0x0d || u8[5] !== 0x0a || u8[6] !== 0x1a || u8[7] !== 0x0a
    ) {
      return null;
    }
    const dv = new DataView(buf);
    const latin1 = new TextDecoder("latin1");
    const utf8 = new TextDecoder("utf-8", { fatal: false });
    const chunks = {};
    let imgWidth = 0;
    let imgHeight = 0;
    let offset = 8;

    while (offset + 12 <= u8.length) {
      const length = dv.getUint32(offset, false);
      const type = latin1.decode(u8.subarray(offset + 4, offset + 8));
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd > u8.length) break;
      const data = u8.subarray(dataStart, dataEnd);

      if (type === "IHDR" && length >= 8) {
        imgWidth = dv.getUint32(dataStart, false);
        imgHeight = dv.getUint32(dataStart + 4, false);
      } else if (type === "tEXt") {
        const nul = data.indexOf(0);
        if (nul > 0) {
          const key = latin1.decode(data.subarray(0, nul));
          const rawVal = data.subarray(nul + 1);
          // ComfyUI stores UTF-8 JSON inside tEXt chunks
          chunks[key] = utf8.decode(rawVal);
        }
      } else if (type === "iTXt") {
        const nul1 = data.indexOf(0);
        if (nul1 > 0 && nul1 + 3 < data.length) {
          const key = latin1.decode(data.subarray(0, nul1));
          const compFlag = data[nul1 + 1];
          let pos = nul1 + 3;
          const nul2 = data.indexOf(0, pos);
          if (nul2 >= 0) {
            pos = nul2 + 1;
            const nul3 = data.indexOf(0, pos);
            if (nul3 >= 0) {
              const payload = data.subarray(nul3 + 1);
              if (compFlag === 1) {
                const dec = await inflateZlibBytes(payload);
                if (dec) chunks[key] = utf8.decode(dec);
              } else {
                chunks[key] = utf8.decode(payload);
              }
            }
          }
        }
      } else if (type === "zTXt") {
        const nul = data.indexOf(0);
        if (nul > 0 && nul + 2 < data.length) {
          const key = latin1.decode(data.subarray(0, nul));
          const dec = await inflateZlibBytes(data.subarray(nul + 2));
          if (dec) chunks[key] = utf8.decode(dec);
        }
      } else if (type === "IEND") {
        break;
      }
      offset = dataEnd + 4;
    }
    return { chunks, imgWidth, imgHeight };
  }

  function extractJsonBalanced(str, startIdx) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = startIdx; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === "\"") inStr = false;
      } else {
        if (ch === "\"") inStr = true;
        else if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) return str.slice(startIdx, i + 1);
        }
      }
    }
    return null;
  }

  function extractMetaFromBinaryFallback(buf) {
    const u8 = new Uint8Array(buf);
    const utf8 = new TextDecoder("utf-8", { fatal: false });
    const text = utf8.decode(u8);
    const chunks = {};

    // Check ComfyUI prompt JSON embedded in WebP EXIF/XMP
    const pIdx = text.indexOf("prompt:{");
    if (pIdx >= 0) {
      const jsonStr = extractJsonBalanced(text, pIdx + 7);
      if (jsonStr) chunks.prompt = jsonStr;
    }
    if (!chunks.prompt) {
      const pIdx2 = text.indexOf("\"class_type\"");
      if (pIdx2 >= 0) {
        const brace = text.lastIndexOf("{\"", pIdx2);
        if (brace >= 0) {
          const start = text.lastIndexOf("{", brace - 1);
          const jsonStr = start >= 0 ? extractJsonBalanced(text, start) : null;
          if (jsonStr) chunks.prompt = jsonStr;
        }
      }
    }
    // Check A1111 parameters text
    const stepsIdx = text.indexOf("\nSteps: ");
    if (!chunks.prompt && stepsIdx >= 0) {
      const start = Math.max(0, text.lastIndexOf("\0", stepsIdx) + 1);
      const end = text.indexOf("\0", stepsIdx);
      const slice = text.slice(start, end > stepsIdx ? end : Math.min(text.length, stepsIdx + 2000)).trim();
      if (slice) chunks.parameters = slice;
    }
    return Object.keys(chunks).length ? { chunks, imgWidth: 0, imgHeight: 0 } : null;
  }

  function resolveFromList(list, rawName) {
    const all = list || [];
    const q = String(rawName || "").trim();
    if (!q || !all.length) return null;
    const ql = q.toLowerCase();
    let hit = all.find((x) => x.toLowerCase() === ql);
    if (hit) return hit;
    const stripExt = (s) => s.replace(/\.(safetensors|ckpt|pt|gguf|bin)$/i, "").toLowerCase();
    const baseOf = (s) => stripExt(s.split(/[\\/]/).pop());
    const qStem = baseOf(q);
    hit = all.find((x) => stripExt(x) === stripExt(q) || baseOf(x) === qStem);
    if (hit) return hit;
    return all.find((x) => x.toLowerCase().includes(qStem)) || null;
  }

  function extractComfyPromptMeta(promptObj, fallbackSize) {
    if (!promptObj || typeof promptObj !== "object") return null;
    const nodes = Object.entries(promptObj).map(([id, n]) => ({ id, ...(n || {}) }));
    if (!nodes.length) return null;

    const getNode = (ref) => {
      if (Array.isArray(ref) && ref.length >= 1) return promptObj[String(ref[0])] || null;
      return null;
    };

    const traceText = (ref, visited = new Set()) => {
      if (typeof ref === "string") return ref;
      if (!Array.isArray(ref) || !ref.length) return null;
      const nid = String(ref[0]);
      if (visited.has(nid)) return null;
      visited.add(nid);
      const n = promptObj[nid];
      if (!n || !n.inputs) return null;
      const inp = n.inputs;
      for (const k of ["text", "prompt", "string", "text_g", "text_l", "value"]) {
        if (typeof inp[k] === "string") return inp[k];
        if (Array.isArray(inp[k])) {
          const r = traceText(inp[k], visited);
          if (r !== null) return r;
        }
      }
      for (const k of ["conditioning", "conditioning_1", "conditioning_to", "positive", "negative"]) {
        if (Array.isArray(inp[k])) {
          const r = traceText(inp[k], visited);
          if (r !== null) return r;
        }
      }
      return null;
    };

    const traceLatent = (ref, visited = new Set()) => {
      if (!Array.isArray(ref) || !ref.length) return null;
      const nid = String(ref[0]);
      if (visited.has(nid)) return null;
      visited.add(nid);
      const n = promptObj[nid];
      if (!n || !n.inputs) return null;
      const inp = n.inputs;
      if (typeof inp.width === "number" && typeof inp.height === "number") {
        return { width: inp.width, height: inp.height };
      }
      for (const k of ["samples", "latent_image", "latent"]) {
        if (Array.isArray(inp[k])) {
          const r = traceLatent(inp[k], visited);
          if (r) return r;
        }
      }
      return null;
    };

    const meta = { source: "ComfyUI", loras: [], missingLoras: [] };

    // 1. Find primary sampler
    const samplerTypes = new Set([
      "KSampler", "KSamplerAdvanced", "SamplerCustom", "SamplerCustomAdvanced",
      "SharkSampler", "ClownsharKSampler_Beta",
    ]);
    const samplerNode = nodes.find((n) => samplerTypes.has(n.class_type)) ||
      nodes.find((n) => /sampler/i.test(n.class_type || "") && n.inputs && ("steps" in n.inputs || "seed" in n.inputs || "noise_seed" in n.inputs));

    if (samplerNode && samplerNode.inputs) {
      let si = samplerNode.inputs;
      const getInputs=link=>promptObj[link?.[0]]?.inputs;
      if(samplerNode.class_type==="SamplerCustomAdvanced" && promptObj[si.guider?.[0]]?.class_type==="MossCharRefGuider"){
        si={...si,...getInputs(si.guider),...getInputs(si.noise),...getInputs(si.sampler),...getInputs(si.sigmas)};
      }
      if (typeof si.seed === "number" || typeof si.seed === "string") meta.seed = String(si.seed);
      else if (typeof si.noise_seed === "number" || typeof si.noise_seed === "string") meta.seed = String(si.noise_seed);
      if (typeof si.steps === "number") meta.steps = si.steps;
      if (typeof si.cfg === "number") meta.cfg = si.cfg;
      if (typeof si.sampler_name === "string") meta.sampler = si.sampler_name;
      if (typeof si.scheduler === "string") meta.scheduler = si.scheduler;

      let posText = traceText(si.positive);
      // Re-import the original scene without repeating the automatic Picture directives.
      const guide=promptObj[si.positive?.[0]]?._meta?.studioGuide;
      if(typeof guide==="string" && posText?.startsWith(guide+"\n\n"))posText=posText.slice(guide.length+2);
      const negText = traceText(si.negative);
      if (posText !== null) meta.posPrompt = posText;
      if (negText !== null) meta.negPrompt = negText;

      const lat = traceLatent(si.latent_image);
      if (lat) {
        meta.width = lat.width;
        meta.height = lat.height;
      }
    }

    // Fallback for prompts if not linked via standard KSampler
    if (meta.posPrompt === undefined) {
      const clipTexts = nodes.filter((n) => /CLIPTextEncode/i.test(n.class_type || "") && n.inputs && typeof n.inputs.text === "string");
      if (clipTexts.length >= 1) meta.posPrompt = clipTexts[0].inputs.text;
      if (clipTexts.length >= 2 && meta.negPrompt === undefined) meta.negPrompt = clipTexts[1].inputs.text;
    }

    // Fallback for latent size
    if (!meta.width || !meta.height) {
      const latNode = nodes.find((n) => /Empty.*Latent/i.test(n.class_type || "") && n.inputs && n.inputs.width && n.inputs.height);
      if (latNode) {
        meta.width = Number(latNode.inputs.width);
        meta.height = Number(latNode.inputs.height);
      } else if (fallbackSize && fallbackSize.width && fallbackSize.height) {
        meta.width = fallbackSize.width;
        meta.height = fallbackSize.height;
      }
    }

    // 2. Models (UNET / CLIP / VAE / Checkpoint)
    const unetNode = nodes.find((n) => /UNETLoader|DiffusionModelLoader/i.test(n.class_type || "") && n.inputs && n.inputs.unet_name);
    const clipNode = nodes.find((n) => /^CLIPLoader$/i.test(n.class_type || "") && n.inputs && n.inputs.clip_name);
    const vaeNode = nodes.find((n) => /^VAELoader$/i.test(n.class_type || "") && n.inputs && n.inputs.vae_name);
    const ckptNode = nodes.find((n) => /CheckpointLoader/i.test(n.class_type || "") && n.inputs && n.inputs.ckpt_name);

    if (unetNode) {
      meta.mode = "auto";
      meta.unet = unetNode.inputs.unet_name;
      if (clipNode) {
        meta.clip = clipNode.inputs.clip_name;
        if (clipNode.inputs.type) meta.clipType = clipNode.inputs.type;
      }
      if (vaeNode) meta.vae = vaeNode.inputs.vae_name;
    } else if (ckptNode) {
      meta.mode = "ckpt";
      meta.ckpt = ckptNode.inputs.ckpt_name;
    }

    // 3. Collect LoRAs (trace from sampler model chain first for order, then scan any remaining)
    const rawLoras = [];
    const seenIds = new Set();
    const collectLoraNode = (n) => {
      if (!n || !n.inputs) return;
      const ct = n.class_type || "";
      if (/Power Lora Loader/i.test(ct)) {
        for (const [k, v] of Object.entries(n.inputs)) {
          if (k.startsWith("lora_") && v && typeof v === "object" && v.on && v.lora && v.lora !== "None") {
            rawLoras.push({ name: v.lora, strength: Number(v.strength ?? 1.0) });
          }
        }
      } else if (/LoraLoader/i.test(ct) && n.inputs.lora_name && n.inputs.lora_name !== "None") {
        const str = n.inputs.strength_model ?? n.inputs.strength ?? 1.0;
        rawLoras.push({ name: n.inputs.lora_name, strength: Number(str) });
      }
    };

    if (samplerNode && samplerNode.inputs && samplerNode.inputs.model) {
      const chain = [];
      let cur = samplerNode.inputs.model;
      while (Array.isArray(cur) && cur.length) {
        const nid = String(cur[0]);
        if (seenIds.has(nid)) break;
        seenIds.add(nid);
        const node = promptObj[nid];
        if (!node) break;
        chain.push(node);
        cur = node.inputs && node.inputs.model;
      }
      chain.reverse().forEach(collectLoraNode);
    }
    nodes.forEach((n) => {
      if (!seenIds.has(n.id)) collectLoraNode(n);
    });

    const dedup = new Map();
    rawLoras.forEach((item) => {
      if(item.name===bootstrap?.mossref?.legacy)return;
      const matched = resolveLoraName(item.name);
      if (matched) {
        dedup.set(matched, { name: matched, strength: isNaN(item.strength) ? 1.0 : item.strength, enabled: true });
      } else {
        meta.missingLoras.push(item.name);
      }
    });
    meta.loras = Array.from(dedup.values());

    if (meta.posPrompt === undefined && meta.steps === undefined && meta.seed === undefined && !meta.loras.length) {
      return null;
    }
    return meta;
  }

  function parseA1111Parameters(paramText, fallbackSize) {
    if (!paramText || typeof paramText !== "string") return null;
    const text = paramText.replace(/\r\n/g, "\n").trim();
    if (!text) return null;

    const meta = { source: "WebUI", loras: [], missingLoras: [] };
    const lines = text.split("\n");
    let paramsLineIdx = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/\bSteps:\s*\d+/i.test(lines[i])) {
        paramsLineIdx = i;
        break;
      }
    }
    const headerText = paramsLineIdx >= 0 ? lines.slice(0, paramsLineIdx).join("\n") : text;
    const paramsLine = paramsLineIdx >= 0 ? lines.slice(paramsLineIdx).join(", ") : "";

    const negMatch = headerText.match(/\nNegative prompt:\s*/i);
    if (negMatch) {
      meta.posPrompt = headerText.slice(0, negMatch.index).trim();
      meta.negPrompt = headerText.slice(negMatch.index + negMatch[0].length).trim();
    } else if (/^Negative prompt:\s*/i.test(headerText)) {
      meta.posPrompt = "";
      meta.negPrompt = headerText.replace(/^Negative prompt:\s*/i, "").trim();
    } else {
      meta.posPrompt = headerText.trim();
    }

    if (paramsLine) {
      const mSteps = paramsLine.match(/Steps:\s*(\d+)/i);
      if (mSteps) meta.steps = Number(mSteps[1]);
      const mCfg = paramsLine.match(/CFG scale:\s*([0-9.]+)/i);
      if (mCfg) meta.cfg = Number(mCfg[1]);
      const mSeed = paramsLine.match(/Seed:\s*(\d+)/i);
      if (mSeed) meta.seed = mSeed[1];
      const mSize = paramsLine.match(/Size:\s*(\d+)\s*x\s*(\d+)/i);
      if (mSize) {
        meta.width = Number(mSize[1]);
        meta.height = Number(mSize[2]);
      }
      const mSampler = paramsLine.match(/Sampler:\s*([^,]+)/i);
      if (mSampler) meta.sampler = mSampler[1].trim().toLowerCase().replace(/\s+/g, "_");
      const mSched = paramsLine.match(/Schedule type:\s*([^,]+)/i);
      if (mSched) meta.scheduler = mSched[1].trim().toLowerCase();
    }
    if ((!meta.width || !meta.height) && fallbackSize && fallbackSize.width && fallbackSize.height) {
      meta.width = fallbackSize.width;
      meta.height = fallbackSize.height;
    }
    return meta;
  }

  function parseNovelAIMeta(chunks, fallbackSize) {
    if (!chunks.Comment && !chunks.Description) return null;
    let comment = null;
    if (chunks.Comment) {
      try { comment = JSON.parse(chunks.Comment); } catch (_) {}
    }
    if (!comment && !chunks.Description) return null;
    const meta = { source: "NovelAI", loras: [], missingLoras: [] };
    if (comment && typeof comment.prompt === "string") meta.posPrompt = comment.prompt;
    else if (chunks.Description) meta.posPrompt = chunks.Description;
    if (comment && typeof comment.uc === "string") meta.negPrompt = comment.uc;
    if (comment && typeof comment.steps === "number") meta.steps = comment.steps;
    if (comment && typeof comment.scale === "number") meta.cfg = comment.scale;
    if (comment && comment.seed !== undefined) meta.seed = String(comment.seed);
    if (comment && comment.width && comment.height) {
      meta.width = Number(comment.width);
      meta.height = Number(comment.height);
    } else if (fallbackSize && fallbackSize.width && fallbackSize.height) {
      meta.width = fallbackSize.width;
      meta.height = fallbackSize.height;
    }
    return meta;
  }

  function applyImportedMeta(meta) {
    rememberMoss();
    const importedParts = [];
    const importedModel=bootstrap && meta.mode==="auto" && meta.unet && resolveFromList(bootstrap.unets,meta.unet);
    const kind=importedModel ? mossKind(importedModel) : state.mode!=="ckpt" && mossKind(state.unet);
    let importedLoras=meta.loras;
    if(bootstrap && kind && meta.mode!=="ckpt" && Array.isArray(importedLoras) && (importedModel||importedLoras.length)){
      const speed=importedLoras.find(l=>l.enabled!==false && acceleratorKind(l.name)===kind && bootstrap.loras.includes(l.name));
      const hasSpeed=importedLoras.some(l=>acceleratorKind(l.name));
      if(importedModel || hasSpeed){
        if(!applyMoss(importedModel||state.unet,speed?.name||""))return;
      }else if(activeSpeed()){
        importedLoras=[activeSpeed(),...importedLoras];
      }
      const selected=speed||(!importedModel&&!hasSpeed?activeSpeed():null);
      importedLoras=importedLoras.filter(l=>!acceleratorKind(l.name)||l===selected);
      if(hasSpeed&&!speed){
        importedParts.push("加速不匹配，使用原速");
        meta={...meta,steps:undefined,cfg:undefined,sampler:undefined,scheduler:undefined};
      }
    }

    if (meta.posPrompt !== undefined) {
      state.posPrompt = meta.posPrompt;
      importedParts.push("正面提示词");
    }
    if (meta.negPrompt !== undefined) {
      state.negPrompt = meta.negPrompt;
      importedParts.push("负面提示词");
    }
    if (meta.seed !== undefined && meta.seed !== "") {
      state.seed = String(meta.seed);
      state.locked=lockSeed=true;
      importedParts.push(`种子 ${state.seed}`);
    }
    if (typeof meta.steps === "number" && !isNaN(meta.steps)) {
      state.steps = Math.max(1, Math.min(80, Math.round(meta.steps)));
      importedParts.push(`${state.steps} 步`);
    }
    if (typeof meta.cfg === "number" && !isNaN(meta.cfg)) {
      state.cfg = Math.max(0.5, Math.min(20, Math.round(meta.cfg * 10) / 10));
      importedParts.push(`CFG ${state.cfg.toFixed(1)}`);
    }
    if (typeof meta.width === "number" && typeof meta.height === "number" && meta.width >= 256 && meta.height >= 256) {
      state.width = Math.round(meta.width / 8) * 8;
      state.height = Math.round(meta.height / 8) * 8;
      importedParts.push(`${state.width}×${state.height}`);
    }
    if (meta.sampler && bootstrap && Array.isArray(bootstrap.samplers)) {
      const hit = bootstrap.samplers.find((s) => s.toLowerCase() === meta.sampler.toLowerCase());
      if (hit) state.sampler = hit;
    }
    if (meta.scheduler && bootstrap && Array.isArray(bootstrap.schedulers)) {
      const hit = bootstrap.schedulers.find((s) => s.toLowerCase() === meta.scheduler.toLowerCase());
      if (hit) state.scheduler = hit;
    }
    if (bootstrap) {
      if (meta.mode === "auto" && meta.unet) {
        if (importedModel) {
          state.mode = "split";
          state.unet = importedModel;
        }
        if (meta.clip) {
          const cHit = resolveFromList(bootstrap.clips, meta.clip);
          if (cHit) state.clip = cHit;
        }
        if (meta.clipType && Array.isArray(bootstrap.clip_types) && bootstrap.clip_types.includes(meta.clipType)) {
          state.clipType = meta.clipType;
        }
        if (meta.vae) {
          const vHit = resolveFromList(bootstrap.vaes, meta.vae);
          if (vHit) state.vae = vHit;
        }
      } else if (meta.mode === "ckpt" && meta.ckpt) {
        const kHit = resolveFromList(bootstrap.checkpoints, meta.ckpt);
        if (kHit) {
          state.mode = "ckpt";
          state.ckpt = kHit;
        }
      }
    }
    if (Array.isArray(importedLoras) && importedLoras.length) {
      state.loras = importedLoras;
      state.lorasInit = true;
      importedParts.push(`${importedLoras.length} 个 LoRA`);
    }

    saveState();
    syncUIFromState();

    let msg = `已从 ${meta.source} 原图导入：${importedParts.join("、")}`;
    if (meta.missingLoras && meta.missingLoras.length) {
      msg += `（未找到 LoRA: ${meta.missingLoras.map(shortLoraName).join(", ")}）`;
    }
    showToast(msg, 4500);
  }

  async function importImageFileMeta(file) {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let parsed = await parsePngTextChunks(buf);
      if (!parsed || !Object.keys(parsed.chunks).length) {
        parsed = extractMetaFromBinaryFallback(buf);
      }
      if (!parsed || !Object.keys(parsed.chunks).length) {
        showToast("这张图片里没有找到生成信息（可能是截图或被聊天软件压缩过）", 3800);
        return;
      }

      const { chunks, imgWidth, imgHeight } = parsed;
      const fallbackSize = imgWidth && imgHeight ? { width: imgWidth, height: imgHeight } : null;
      let meta = null;

      if (chunks.prompt) {
        try {
          const promptObj = JSON.parse(chunks.prompt);
          meta = extractComfyPromptMeta(promptObj, fallbackSize);
        } catch (_) {}
      }
      if (!meta && chunks.parameters) {
        meta = parseA1111Parameters(chunks.parameters, fallbackSize);
      }
      if (!meta && (chunks.Comment || chunks.Description)) {
        meta = parseNovelAIMeta(chunks, fallbackSize);
      }

      if (!meta) {
        showToast("已读取到图片备注，但未能识别出标准生成参数格式", 3800);
        return;
      }
      applyImportedMeta(meta);
    } catch (err) {
      showToast("解析图片信息失败: " + (err && err.message ? err.message : String(err)), 3800);
    }
  }

  async function importStudioHistoryItem(item) {
    if (!item || !item.filename) return;
    try {
      showToast("正在读取原图生成信息…", 1800);
      const resp = await fetch(imageUrl(item), { cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const blob = await resp.blob();
      await importImageFileMeta(blob);
    } catch (err) {
      showToast("读取历史原图失败: " + (err && err.message ? err.message : String(err)), 3500);
    }
  }

  function initGlobalImageImportDrop() {
    const overlay = $("importDropOverlay");
    const srCard = $("secCard-snapref");
    if (!overlay) return;

    let dragDepth = 0;
    const isSupportedDrag = (e) => {
      if (draggedStudioItem) return true;
      const dt = e.dataTransfer;
      if (!dt || !dt.types) return false;
      const types = Array.from(dt.types);
      return types.includes("Files") || types.includes("application/x-studio-image");
    };
    const isInsideSnapref = (target) => {
      if($("crOpen").contains(target))return true;
      const dSr = $("dockBtn-snapref");
      return !!((srCard && target && srCard.contains(target)) || (dSr && target && dSr.contains(target)));
    };

    window.addEventListener("dragenter", (e) => {
      if (!isSupportedDrag(e)) return;
      e.preventDefault();
      dragDepth++;
      if (isInsideSnapref(e.target)) {
        overlay.classList.add("hidden");
      } else {
        overlay.classList.remove("hidden");
      }
    });

    window.addEventListener("dragover", (e) => {
      if (!isSupportedDrag(e)) return;
      e.preventDefault();
      if (isInsideSnapref(e.target)) {
        overlay.classList.add("hidden");
      } else {
        overlay.classList.remove("hidden");
      }
    });

    window.addEventListener("dragleave", (e) => {
      if (!isSupportedDrag(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 || !e.relatedTarget) {
        dragDepth = 0;
        overlay.classList.add("hidden");
      }
    });

    window.addEventListener("drop", (e) => {
      if (!isSupportedDrag(e)) return;
      e.preventDefault();
      dragDepth = 0;
      overlay.classList.add("hidden");
      if($("crOpen").contains(e.target)){
        const item=draggedStudioItem;
        draggedStudioItem=null;
        mossRef.openPanel();
        mossRef.upload(e.dataTransfer.files,item);
        return;
      }
      if (isInsideSnapref(e.target)) return;

      // 1. Dragged from Studio right history rail or main viewer
      let studioItem = draggedStudioItem;
      draggedStudioItem = null;
      if (!studioItem && e.dataTransfer) {
        const raw = e.dataTransfer.getData("application/x-studio-image");
        if (raw) {
          try { studioItem = JSON.parse(raw); } catch (_) {}
        }
      }
      if (studioItem) {
        const droppedCard = e.target && e.target.closest ? e.target.closest(".hist-card") : null;
        if (droppedCard && droppedCard.dataset.key === imgKey(studioItem)) return;
        importStudioHistoryItem(studioItem);
        return;
      }

      // 2. Dragged local image file from OS
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      const img = files.find((f) =>
        (f.type && f.type.startsWith("image/")) || /\.(png|webp|jpe?g)$/i.test(f.name || "")
      );
      if (!img) {
        showToast("请拖入 PNG / WebP 原图文件来导入生成信息", 3000);
        return;
      }
      importImageFileMeta(img);
    });
  }

  async function init() {
    bindEvents();bindShell();bindEditor();bindPrefix();
    connectWS();
    try {
      const res = await fetch("/studio/api/bootstrap", { cache: "no-store" });
      bootstrap = await res.json();
      mossRef.init();
      kj.sync();
      if(mossStudio){
        const title=moss4Sft?"MOSS 4 SFT":"MOSS";
        document.title=title+" · 画室";
        const brand=document.querySelector(".brand small");
        if(brand)brand.textContent=title;
        if(!bootstrap.unets.some(mossKind) || !bootstrap.clips.some(n=>/qwen3[._]5/i.test(n)) ||
           !bootstrap.vaes.some(n=>/flux2[-_]vae/i.test(n)) || !bootstrap.clip_types.includes("moss_image")){
          bootstrap=null;setStatus("error","MOSS 组件不全");
          showToast("请检查 MOSS 底模、Qwen3.5 和 Flux2 VAE 是否安装",7000);return;
        }
      }
      initDefaultsFromBootstrap();
      syncUIFromState();
      loadAutocomplete();bindQueue();
    } catch (_) {
      setStatus("error", "加载失败");
      showToast("无法读取模型列表");
    }
    await refreshRecent(true);
  }

  init();
})();
