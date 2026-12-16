// Desktop LoRA library. Accelerators are controlled separately by the sampler.
(() => {
  if (!document.getElementById("rackBar")) return;
  window.createStyleRack = ({mobile, read, apply, catalog, short, scope, openLibrary, notify, onClassify}) => {
    const $ = id => document.getElementById(id);
    const bar=$("rackBar"), library=$("rackLibrary"), modal=$("rackEdit");
    const key="studio.styleLibrary.v1";
    const load=()=>{
      try {
        const data=JSON.parse(localStorage.getItem(key));
        if(data && Array.isArray(data.entries) && Array.isArray(data.sets))return data;
      }catch{}
      return {entries:[],sets:[]};
    };
    let data=load(), info=new Map(data.entries), filter="all", group="", query="";
    let known=new Set(), signature="", family="", transient=null, editing=false, lastEdit=null;
    const history=[];
    const store=()=>{
      data.entries=[...info];
      try { localStorage.setItem(key,JSON.stringify(data)); }
      catch { notify("浏览器空间不足，LoRA 设置仅在本页生效"); }
    };
    const meta=n=>info.get(n)||{};
    const kinds={style:"普通",character:"角色"};
    let kind="style";
    // Explicit choices win over inferred folder / file prefixes. Do not
    // classify a style by a person's name or an arbitrary substring.
    const typeOf=name=>meta(name).kind || (
      /(?:^|[\\/])(?:characters?|char|角色|人物)(?:[\\/_. -]|$)/i.test(name)
      || /^(角色|人物|characters?)$/i.test(meta(name).group||"") ? "character" : "style");
    const isCharacter=name=>typeOf(name)==="character";
    const inKind=r=>typeOf(r.name)===kind;
    const label=n=>meta(n).alias||short(n);
    const number=v=>Math.max(-10,Math.min(10,Math.round(v*100)/100));
    const value=v=>Number(v).toFixed(2);
    const serialize=rows=>JSON.stringify(rows);
    const snapshot=()=>read().map(({name,enabled,strength,clipStrength})=>({
      name,enabled:enabled!==false,strength:Number(strength??1),
      ...(clipStrength==null?{}:{clipStrength})
    }));
    const element=(tag,cls,text)=>{
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      if(text!=null)el.textContent=text;
      return el;
    };
    function button(name,cls,fn,title=name) {
      const b=element("button",cls,name);
      b.type="button";b.title=title;b.setAttribute("aria-label",title);b.onclick=fn;
      return b;
    }
    const pressed=(b,on)=>b.setAttribute("aria-pressed",String(!!on));
    const glyphs={
      layers:"M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
      character:"M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2",
      star:"m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z",
      undo:"M9 4 3 10l6 6M4 10h11a6 6 0 0 1 0 12h-3",
      power:"M12 2v10M6 5a9 9 0 1 0 12 0",
      add:"M12 5v14M5 12h14",
      edit:"M5 12h.1M12 12h.1M19 12h.1"
    };
    function icon(which,title,fn,cls="") {
      const b=button("","rkIcon "+cls,fn,title);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      const path=document.createElementNS(svg.namespaceURI,"path");
      svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
      path.setAttribute("d",glyphs[which]);svg.append(path);b.append(svg);
      return b;
    }
    const find=name=>snapshot().find(x=>x.name===name);
    const remembered=name=>meta(name).strength??1;
    const setMeta=(name,patch)=>info.set(name,{...meta(name),...patch});
    function remember(rows,old) {
      const prior=new Map(old.map(s=>[s.name,s]));
      let changed=false;
      for(const r of rows) {
        const was=prior.get(r.name);
        if(was?.strength===r.strength && was.enabled===r.enabled)continue;
        const recent=r.enabled && (!was?.enabled || !meta(r.name).recent);
        if(recent || meta(r.name).strength!==r.strength) {
          setMeta(r.name,{strength:r.strength,...(recent?{recent:Date.now()}:{})});
          changed=true;
        }
      }
      if(changed)store();
    }
    function commit(rows,mode=null,mergeKey="",undo=false) {
      const before=snapshot();
      const missing=rows.find(r=>r.enabled&&!known.has(r.name)&&!before.some(b=>b.enabled&&b.name===r.name));
      if(missing){notice("当前底模下不可用 · "+label(missing.name));return false;}
      const now=Date.now();
      if(!undo) {
        if(!mergeKey || lastEdit?.key!==mergeKey || now-lastEdit.at>480) {
          history.push({rows:before,mode:transient});
          if(history.length>30)history.shift();
        }
        lastEdit={key:mergeKey,at:now};
      } else lastEdit=null;
      transient=mode;
      editing=true;
      try { apply(rows); } finally { editing=false; }
      remember(snapshot(),before);
      signature=serialize(snapshot());
      if(mergeKey && filter!=="on" && filter!=="recent" && before.find(r=>r.name===mergeKey)?.enabled===rows.find(r=>r.name===mergeKey)?.enabled) {
        const rows=snapshot();
        renderBar(rows);
        cards.get(mergeKey)?.update(rows.find(r=>r.name===mergeKey));
      } else render();
      return true;
    }
    function undo() {
      const prev=history.pop();
      if(prev && !commit(prev.rows,prev.mode,"",true))history.push(prev);
    }
    function toggle(name) {
      const rows=snapshot();
      const row=rows.find(x=>x.name===name);
      if(row) {
        row.enabled=!row.enabled;
        if(row.enabled&&!row.strength)row.strength=remembered(name)||1;
      } else rows.push({name,enabled:true,strength:remembered(name)||1});
      commit(rows);
    }
    function adjust(name,amount) {
      if(!Number.isFinite(amount))return;
      const rows=snapshot(), row=rows.find(x=>x.name===name);
      if(!row)return;
      const strength=number(amount);
      if(row.strength===strength)return;
      row.strength=strength;
      if(!strength)row.enabled=false;
      commit(rows,null,name);
    }
    function isolate(name) {
      if(transient && transient.name===name)return commit(transient.rows);
      const original=transient?.rows||snapshot();
      const rows=original.map(x=>name && typeOf(x.name)!==typeOf(name)
        ? {...x} : {...x,enabled:x.name===name});
      if(name) {
        const row=rows.find(x=>x.name===name);
        if(!row)rows.push({name,enabled:true,strength:remembered(name)||1});
        else if(!row.strength)row.strength=remembered(name)||1;
      }
      commit(rows,{name,rows:original});
    }
    function power() {
      if(transient)commit(transient.rows);
      else if(snapshot().some(r=>r.enabled))isolate(null);
    }
    function favorite(name) {
      setMeta(name,{fav:!meta(name).fav});store();render();
    }
    function notice(text) {
      if(!modal.open)return notify(text);
      $("rackNote").textContent=text;
    }
    function dialog(title) {
      modal.replaceChildren();
      const head=element("div","rkLine");
      head.append(element("strong","",title),button("×","rkClose",()=>modal.close(),"关闭"));
      const note=element("small","rkNote");note.id="rackNote";
      modal.append(head,note);
      if(!modal.open)modal.showModal();
    }
    modal.onkeydown=e=>e.stopPropagation();
    modal.onpaste=e=>e.stopPropagation();
    modal.onclick=e=>{
      if(e.target!==modal)return;
      const r=modal.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close();
    };
    function field(title,val,placeholder="") {
      const line=element("label","rkField",title);
      const input=element("input");input.value=val;input.placeholder=placeholder;input.maxLength=48;
      input.autocomplete="off";line.append(input);modal.append(line);
      return input;
    }
    function manage(name,numeric=false) {
      const row=find(name), m=meta(name);
      dialog(label(name));
      modal.append(element("small","rkPath",name));
      const amount=field("强度",value(row?.strength??remembered(name)));
      amount.type="number";amount.step=".01";amount.min="-10";amount.max="10";amount.required=true;
      const owner=element("label","rkField","所属分区");
      const picker=element("select","rkPicker");
      for(const [id,text] of Object.entries(kinds))picker.append(new Option(text+" LoRA",id));
      picker.value=typeOf(name);
      owner.append(picker);modal.append(owner);
      const alias=field("显示名称",m.alias||"",short(name));
      const category=field("分类",m.group||"","例如 光影、画风、细节");
      const categories=element("datalist");categories.id="rackGroups";
      for(const g of groups())categories.append(new Option(g,g));
      category.setAttribute("list",categories.id);modal.append(categories);
      const tools=element("div","rkLine");
      const fav=button(m.fav?"★ 已收藏":"☆ 收藏","",()=>{
        favorite(name);fav.textContent=meta(name).fav?"★ 已收藏":"☆ 收藏";pressed(fav,meta(name).fav);
      });
      pressed(fav,m.fav);
      const solo=button(transient?.name===name?"恢复组合":"独奏","",()=>{
        modal.close();isolate(name);
      });
      solo.disabled=!known.has(name);
      tools.append(fav,solo);
      if(row)tools.append(button("移除","rkDanger",()=>{
        modal.close();commit(snapshot().filter(r=>r.name!==name));
      },"从快捷栏移除，保留模型文件"));
      modal.append(tools);
      const save=()=>{
        if(!amount.reportValidity())return;
        const strength=number(amount.valueAsNumber);
        const moved=typeOf(name)!==picker.value;
        setMeta(name,{kind:picker.value,alias:alias.value.trim(),group:category.value.trim(),strength});
        store();modal.close();
        if(row && strength!==row.strength)adjust(name,strength);
        if(moved){
          transient=null;
          notice("已移入"+kinds[picker.value]+" LoRA");
          onClassify();
        }
        render();
      };
      modal.append(button("保存","rkSave",save));
      for(const el of [alias,category,amount])el.onkeydown=e=>{
        if(e.key==="Enter"&&!e.isComposing){e.preventDefault();save();}
      };
      if(numeric){amount.focus();amount.select();}
      else if(!mobile)alias.focus();
    }
    function saveSet(existing) {
      const rows=snapshot().filter(inKind);
      dialog((existing?"管理":"保存")+kinds[kind]+"组合");
      const input=field("组合名称",existing?.name||"","例如 暖调人像");
      modal.append(element("small","rkPath","仅保存本分区的开关和强度，切换时保留其他 LoRA。"));
      const save=replace=>{
        const name=input.value.trim();
        if(!name)return notice("请输入组合名称");
        if(data.sets.some(s=>s!==existing&&s.name===name&&s.family===family&&(s.kind||"style")===kind))return notice("当前已有同名组合");
        if(replace&&!rows.length)return notice("请先添加"+kinds[kind]+" LoRA");
        if(existing){existing.name=name;if(replace)existing.rows=rows;}
        else data.sets.push({name,family,kind,rows});
        store();modal.close();render();
      };
      if(existing) {
        const actions=element("div","rkLine");
        actions.append(button("改名","",()=>save(false)),button("删除","rkDanger",e=>{
          if(!e.currentTarget.dataset.armed){
            e.currentTarget.dataset.armed="1";e.currentTarget.textContent="确认删除";return;
          }
          data.sets=data.sets.filter(x=>x!==existing);store();modal.close();render();
        }));modal.append(actions);
      }
      modal.append(button(existing?"用当前分区覆盖":"保存当前组合","rkSave",()=>save(true)));
      input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)save(!existing);};
      input.focus();input.select();
    }
    function applySet(s) {
      // Reclassified entries in a legacy preset must never replace the other lane.
      const incoming=s.rows.filter(inKind);
      if(!incoming.length)return notice("组合里的 LoRA 已移到其他分区");
      const missing=incoming.filter(r=>r.enabled&&!known.has(r.name));
      if(missing.length)return notice("未切换，缺少或不兼容 · "+missing.map(r=>label(r.name)).join("、"));
      const next=snapshot(), remaining=incoming.map(r=>({...r}));
      const merged=[];
      for(const r of next){
        if(!inKind(r))merged.push(r);
        else if(remaining.length)merged.push(remaining.shift());
      }
      if(commit(merged.concat(remaining))&&modal.open)modal.close();
    }
    const sets=()=>data.sets.filter(s=>s.family===family && (s.kind||"style")===kind);
    function showSets() {
      dialog(kinds[kind]+"组合");
      if(!sets().length)modal.append(element("small","rkPath","只切换这一组，其他分区保持不变。"));
      const current=serialize(snapshot().filter(inKind));
      for(const s of sets()){
        const row=element("div","rkLine");
        const members=s.rows.filter(inKind);
        const use=button(s.name+" · "+members.filter(x=>x.enabled).length+" 个启用","rkPreset",()=>applySet(s));
        pressed(use,serialize(members)===current);
        row.append(use,icon("edit","管理 "+s.name,()=>saveSet(s)));modal.append(row);
      }
      modal.append(button("＋ 保存当前组合","rkSave",()=>saveSet()));
    }
    function hold(el,fn) {
      let timer,x,y,skip=false;
      const cancel=()=>clearTimeout(timer);
      el.addEventListener("pointerdown",e=>{
        skip=false;
        if(e.pointerType==="mouse"||e.button!==0||e.target.closest(".rkDial"))return;
        x=e.clientX;y=e.clientY;
        timer=setTimeout(()=>{skip=true;fn();},480);
      });
      el.addEventListener("pointermove",e=>{if(Math.hypot(e.clientX-x,e.clientY-y)>7)cancel();});
      for(const type of ["pointerup","pointerleave","pointercancel"])el.addEventListener(type,cancel);
      el.addEventListener("click",e=>{if(skip){e.preventDefault();e.stopImmediatePropagation();skip=false;}},true);
      el.oncontextmenu=e=>{e.preventDefault();cancel();if(!skip)fn();};
    }
    function wheel(el,name) {
      el.addEventListener("wheel",e=>{
        if(!e.deltaY || e.ctrlKey)return;
        const r=find(name);if(!r)return;
        e.preventDefault();e.stopPropagation();
        adjust(name,r.strength-Math.sign(e.deltaY)*(e.shiftKey ? .01 : .05));
      },{passive:false});
    }
    // Drag locally; update the tag once on release so editing never loses pointer capture.
    function dial(name) {
      const b=button("","rkDial",null,"左右拖动调整强度，双击输入数值");
      let drag=null, moved=false;
      b.onpointerdown=e=>{
        if(e.button!==0||drag)return;
        const r=find(name);if(!r)return;
        moved=false;b.setPointerCapture(e.pointerId);
        drag={id:e.pointerId,x:e.clientX,value:r.strength,next:r.strength};
      };
      b.onpointermove=e=>{
        if(!drag||drag.id!==e.pointerId)return;
        const dx=e.clientX-drag.x;
        if(!moved&&Math.abs(dx)<4)return;
        moved=true;drag.next=number(drag.value+Math.round(dx/(e.pointerType==="mouse"?3:2))*(e.shiftKey ? .002 : .01));
        b.textContent=value(drag.next);b.classList.add("rkMoving");
      };
      b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{
        if(!drag||e.pointerId!==drag.id)return;
        const d=drag;drag=null;b.classList.remove("rkMoving");
        b.textContent=value(d.value);
        if(moved&&e.type==="pointerup")adjust(name,d.next);
      };
      b.onclick=e=>{if(!moved&&(mobile||e.detail===0||e.detail===2))manage(name,true);};
      b.onkeydown=e=>{
        if(["ArrowUp","ArrowRight","ArrowDown","ArrowLeft"].includes(e.key)){
          e.preventDefault();e.stopPropagation();
          const r=find(name);
          if(r)adjust(name,r.strength+(/Up|Right/.test(e.key)?1:-1)*(e.shiftKey ? .01 : .05));
        }
      };
      return b;
    }

    const powerBtn=icon("power","暂停所有普通和角色 LoRA",power);
    const undoBtn=icon("undo","撤销上一次 LoRA 调整",undo);
    const browse=icon("add","选择普通或角色 LoRA",openLibrary,"rkBrowse");
    browse.append("LoRA");
    $("rackActions").append(browse,powerBtn,undoBtn);

    function showKind(id){
      kind=id;filter="all";group=query=search.value="";
      list.scrollTop=0;renderLibrary();
    }
    function makeLane(id,title){
      const line=element("div","rkBarLine"),strip=element("div","rkStrip");
      const add=icon("add","添加"+title+" LoRA",()=>{showKind(id);openLibrary();},"rkBrowse");
      add.prepend(title);
      line.dataset.kind=id;
      line.setAttribute("role","group");
      line.setAttribute("aria-label",title+" LoRA");
      strip.id="rackChips-"+id;
      const key="studio.desktop.rackExpanded";
      const lane={line,strip,title,expanded:false,inactive:false,revealed:false};
      try { lane.expanded=(localStorage.getItem(key+"."+id)??localStorage.getItem(key))==="1"; } catch {}
      const fold=button("展开","rkFold",()=>{
        if(lane.inactive){
          // Looking at disabled adapters must not change the normal fold preference.
          lane.revealed=!lane.revealed;
          syncInactive(lane);
        } else {
          lane.expanded=!lane.expanded;
          try { localStorage.setItem(key+"."+id,lane.expanded?"1":"0"); } catch {}
        }
        strip.scrollTop=0;
        scheduleLayout();
      });
      fold.hidden=true;
      fold.setAttribute("aria-controls",strip.id);
      line.append(add,strip,fold);
      bar.append(line);
      lane.fold=fold;
      return lane;
    }
    const lanes={character:makeLane("character","角色"),style:makeLane("style","画风")};
    function syncInactive({line,strip,fold,title,inactive,revealed}){
      const compact=inactive&&!revealed;
      line.classList.toggle("rkCompact",compact);
      if(!compact)return;
      line.classList.remove("rkExpanded");
      fold.hidden=false;
      fold.textContent=title+" "+strip.childElementCount;
      fold.title="展开 "+strip.childElementCount+" 个已关闭的"+title+" LoRA";
      fold.setAttribute("aria-label",fold.title);
      fold.setAttribute("aria-expanded","false");
    }
    function layoutLane({line,strip,fold,expanded,title,inactive}){
      if(line.hidden||!strip.clientWidth)return;
      const items=Array.from(strip.children);
      const gap=parseFloat(getComputedStyle(strip).columnGap)||0;
      // Reserve the fold control only if the entire row cannot fit.
      const free=strip.getBoundingClientRect().width+(fold.hidden?0:
        fold.getBoundingClientRect().width+(parseFloat(getComputedStyle(line).columnGap)||0));
      const needed=items.reduce((sum,item)=>sum+item.getBoundingClientRect().width,0)
        +Math.max(0,items.length-1)*gap;
      fold.hidden=!inactive&&(items.length<2||needed<=free+.01);
      const open=inactive||(expanded&&!fold.hidden);
      line.classList.toggle("rkExpanded",open);
      fold.setAttribute("aria-expanded",String(open));
      if(!open)strip.scrollTop=0;
      const top=strip.getBoundingClientRect().top;
      const hidden=items.map(item=>!open&&!fold.hidden&&item.getBoundingClientRect().top>top+2);
      items.forEach((item,i)=>{item.inert=hidden[i];});
      const more=hidden.filter(Boolean).length;
      fold.textContent=open?"收起":"+"+more;
      fold.title=open?"收起"+title+" LoRA":"展开其余 "+more+" 个"+title+" LoRA";
      fold.setAttribute("aria-label",fold.title);
    }
    let layoutFrame;
    function scheduleLayout(){
      cancelAnimationFrame(layoutFrame);
      layoutFrame=requestAnimationFrame(()=>Object.values(lanes).forEach(layoutLane));
    }
    const observer=new ResizeObserver(scheduleLayout);
    for(const lane of Object.values(lanes))observer.observe(lane.line);
    document.fonts?.ready.then(scheduleLayout);

    const controls=element("div","rkLine rkControls");
    const kindsBar=element("div","rkKinds");
    kindsBar.setAttribute("role","group");
    kindsBar.setAttribute("aria-label","LoRA 分区");
    const search=element("input","rkSearch");
    search.type="search";search.autocomplete="off";
    const list=element("div","rkList");
    const filters=element("select","rkFilter");
    filters.setAttribute("aria-label","筛选当前分区");
    for(const [id,text] of [["all","全部"],["on","已启用"],["fav","收藏"],["recent","最近"]]){
      filters.append(new Option(text,id));
    }
    const groups=()=>[...new Set([...known].map(n=>meta(n).group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh"));
    const categoryOptions=element("optgroup");
    categoryOptions.label="分类";
    const setsButton=button("组合","rkSets",showSets,"保存或切换本分区的组合");
    const mute=button("停用本组","rkMute",()=>{
      commit(snapshot().map(r=>inKind(r)?{...r,enabled:false}:r));
    },"仅关闭当前分区，撤销可恢复");
    const actions=element("div","rkActions");
    const help=element("small","rkHelp","拖动数字调强度 · 点 … 归类");
    actions.append(help,mute,setsButton);
    controls.append(kindsBar,search,filters);
    library.append(controls,list,actions);
    for(const [id,text] of Object.entries(kinds)){
      const b=icon(id==="character"?"character":"layers",text+" LoRA",()=>{
        if(kind!==id)showKind(id);
      },"rkKind");
      b.dataset.kind=id;
      b.append(text,element("span","rkCount"));
      kindsBar.append(b);
    }
    filters.onchange=()=>{
      const id=filters.value;
      group=id.startsWith("group:")?id.slice(6):"";
      filter=group?"all":id;
      list.scrollTop=0;renderLibrary();
    };
    search.oninput=()=>{query=search.value.trim().toLowerCase();list.scrollTop=0;renderLibrary();};
    const chips=new Map();
    function renderBar(rows) {
      bar.hidden=!rows.length;
      const canOff=rows.some(x=>x.enabled);
      powerBtn.disabled=!transient&&!canOff;
      powerBtn.title=transient?"恢复之前的组合":"暂停所有普通和角色 LoRA";
      powerBtn.setAttribute("aria-label",powerBtn.title);
      pressed(powerBtn,transient);
      undoBtn.disabled=!history.length;
      const present=new Set(rows.map(x=>x.name));
      for(const [name,chip] of chips)if(!present.has(name)){chip.remove();chips.delete(name);}
      // Separate the two groups visually without reordering the model stack.
      for(const [id,lane] of Object.entries(lanes)){
        const {strip,line}=lane;
        const entries=rows.filter(row=>typeOf(row.name)===id);
        line.hidden=!entries.length;
        lane.inactive=entries.length>0&&!entries.some(row=>row.enabled);
        if(!lane.inactive)lane.revealed=false;
        entries.forEach(({name,enabled,strength},index)=>{
          let chip=chips.get(name);
          if(!chip){
            chip=element("div","rkChip");
            const key=button("","rkLabel",e=>e.altKey?isolate(name):toggle(name));
            chip.append(key,dial(name));
            hold(chip,()=>manage(name));wheel(chip,name);
            chips.set(name,chip);
          }
          const key=chip.firstElementChild, num=chip.lastElementChild;
          key.textContent=label(name);
          chip.classList.toggle("rkCharacter",isCharacter(name));
          key.title=kinds[typeOf(name)]+" · "+label(name)+" · "+name+(known.has(name)?"":" · 不可用");
          key.setAttribute("aria-label",key.title);pressed(key,enabled);
          key.disabled=!known.has(name)&&!enabled;
          chip.classList.toggle("rkOn",enabled);chip.classList.toggle("rkSolo",transient?.name===name);
          if(!num.classList.contains("rkMoving"))num.textContent=value(strength);
          if(strip.children[index]!==chip)strip.insertBefore(chip,strip.children[index]||null);
        });
        syncInactive(lane);
      }
      scheduleLayout();
    }
    function card(name) {
      const root=element("div","rkCard");
      const star=icon("star","收藏或取消收藏",()=>favorite(name),"rkStar");
      const nameKey=button("","rkName",e=>e.altKey?isolate(name):toggle(name));
      const nameLabel=element("span","rkText"), sub=element("small");
      nameKey.append(nameLabel,sub);
      const sw=button("","rkSwitch",()=>toggle(name),"开启或关闭");
      const more=icon("edit","管理 LoRA",()=>manage(name));
      more.title="分区、别名与强度";
      const num=dial(name);
      const initial=button("","rkInitial",()=>manage(name,true),"设置启用时的强度");
      root.append(star,nameKey,num,initial,sw,more);
      hold(nameKey,()=>manage(name));wheel(num,name);
      root.oncontextmenu=e=>{
        if(e.defaultPrevented)return;
        e.preventDefault();manage(name);
      };
      return {root,update(row) {
        const m=meta(name), enabled=!!row?.enabled, amount=row?.strength??remembered(name);
        const installed=known.has(name);
        pressed(star,m.fav);
        nameLabel.textContent=label(name);
        nameKey.title=name;nameKey.setAttribute("aria-label",label(name));pressed(nameKey,enabled);
        sub.textContent=[!installed?"不可用":m.group,transient?.name===name?"独奏":"",m.alias?short(name):name.includes("/")||name.includes("\\")?name:""].filter(Boolean).join(" · ");
        sw.setAttribute("aria-label","切换 "+label(name));pressed(sw,enabled);
        nameKey.disabled=sw.disabled=!installed&&!enabled;
        more.setAttribute("aria-label","管理 "+label(name));
        root.classList.toggle("rkOn",enabled);
        num.hidden=!row;initial.hidden=!!row;
        initial.textContent=value(amount);
        num.setAttribute("aria-label",label(name)+" 强度 "+value(amount));
        if(!num.classList.contains("rkMoving"))num.textContent=value(amount);
      }};
    }
    const cards=new Map();
    function renderLibrary(rows=snapshot()) {
      const byName=new Map(rows.map(r=>[r.name,r]));
      const all=[...new Set([...byName.keys(),...known])];
      library.dataset.kind=kind;
      for(const b of kindsBar.children){
        pressed(b,b.dataset.kind===kind);
        b.lastElementChild.textContent=all.filter(n=>typeOf(n)===b.dataset.kind).length;
      }
      search.placeholder="搜索"+kinds[kind]+" LoRA";
      search.setAttribute("aria-label",search.placeholder);
      list.setAttribute("aria-label",kinds[kind]+" LoRA 列表");
      mute.disabled=!rows.some(r=>inKind(r)&&r.enabled);
      const categories=groups().filter(g=>all.some(n=>typeOf(n)===kind&&meta(n).group===g));
      if(!categories.includes(group))group="";
      categoryOptions.replaceChildren(...categories.map(g=>new Option(g,"group:"+g)));
      if(categories.length)filters.append(categoryOptions);else categoryOptions.remove();
      filters.value=group?"group:"+group:filter;
      const names=all.filter(n=>{
        if(typeOf(n)!==kind)return false;
        const m=meta(n);
        if(group&&m.group!==group)return false;
        if(query&&![n,m.alias,m.group].some(t=>t?.toLowerCase().includes(query)))return false;
        if(filter==="on")return byName.get(n)?.enabled;
        if(filter==="fav")return m.fav;
        if(filter==="recent")return m.recent;
        return true;
      });
      if(filter==="recent")names.sort((a,b)=>meta(b).recent-meta(a).recent);
      const oldY=list.scrollTop, showing=new Set(names);
      for(const [n,c] of cards)if(!showing.has(n)){c.root.remove();cards.delete(n);}
      list.querySelector(".rkEmpty")?.remove();
      names.forEach((name,i)=>{
        if(!cards.has(name))cards.set(name,card(name));
        const c=cards.get(name);c.update(byName.get(name));
        if(list.children[i]!==c.root)list.insertBefore(c.root,list.children[i]||null);
      });
      if(!names.length){
        const empty=query||filter!=="all"||group?"没有符合条件的 LoRA"
          :kind==="character"?"在普通列表点 …，将「所属分区」改为角色。":"当前底模下没有普通 LoRA";
        list.append(element("div","rkEmpty",empty));
      }
      list.scrollTop=oldY;
    }
    function render() {
      const rows=snapshot();
      renderBar(rows);renderLibrary(rows);
    }
    function sync() {
      if(editing)return;
      const domain=scope(), rows=snapshot(), next=serialize(rows);
      known=new Set(catalog());
      if(domain!==family||signature!==next) {
        const old=signature?JSON.parse(signature):[];
        if(domain!==family){filter="all";group=query=search.value="";}
        transient=null;history.length=0;lastEdit=null;
        remember(rows,old);
        family=domain;signature=next;
      }
      render();
    }
    window.addEventListener("storage",e=>{
      if(e.key!==key || modal.open)return;
      data=load();info=new Map(data.entries);render();onClassify();
    });
    return {sync,isCharacter};
  };
})();
