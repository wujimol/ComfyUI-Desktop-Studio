(() => {
  const STORAGE_KEY = "comfy_desktop_studio_v1";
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

  const clientId = "cds-" + Math.random().toString(36).slice(2, 10);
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
  let hidePreviewFallbackTimer = null;
  let draggedStudioItem = null;

  const state = loadState();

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
      leftWidth: 440,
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
    const merged = parsed ? { ...base, ...parsed } : base;
    merged.snapref = { ...base.snapref, ...(merged.snapref || {}) };
    if (typeof merged.activePanel !== "string") merged.activePanel = "";
    if (!Array.isArray(merged.snapref.images)) merged.snapref.images = [];
    if (!Array.isArray(merged.loras)) merged.loras = [];
    return merged;
  }

  function saveState() {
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

  function previewUrl(item, quality = 88) {
    return `${imageUrl(item)}&preview=webp;${quality}`;
  }

  function thumbUrl(item) {
    return previewUrl(item, 60);
  }

  function imgKey(item) {
    return `${item.subfolder || ""}/${item.filename}`;
  }

  function visibleImages() {
    return favOnly ? recentImages.filter((x) => favSet.has(imgKey(x))) : recentImages;
  }

  function hideLivePreview() {
    if (hidePreviewFallbackTimer) {
      clearTimeout(hidePreviewFallbackTimer);
      hidePreviewFallbackTimer = null;
    }
    $("livePreview").classList.add("hidden");
  }

  function renderViewerAndHistory() {
    const list = visibleImages();
    $("historyCount").textContent = String(list.length);
    const main = $("mainImage");
    const empty = $("emptyStage");
    const histEl = $("historyList");

    if (!list.length) {
      renderedMainUrl = "";
      main.removeAttribute("src");
      main.classList.remove("visible");
      empty.classList.remove("hidden");
      hideLivePreview();
      $("stageInfo").textContent = favOnly ? "暂无收藏图片" : "准备就绪";
      $("btnStarCur").textContent = "☆";
    } else {
      currentIndex = Math.max(0, Math.min(currentIndex, list.length - 1));
      const cur = list[currentIndex];
      const nextUrl = previewUrl(cur, 88);
      if (renderedMainUrl !== nextUrl) {
        renderedMainUrl = nextUrl;
        main.src = nextUrl;
      } else {
        hideLivePreview();
      }
      main.classList.add("visible");
      empty.classList.add("hidden");
      $("stageInfo").textContent = `${cur.filename} (${currentIndex + 1}/${list.length})`;
      $("btnStarCur").textContent = favSet.has(imgKey(cur)) ? "★" : "☆";
    }

    const existing = new Map();
    histEl.querySelectorAll(".hist-card").forEach((el) => {
      if (el.dataset.key) existing.set(el.dataset.key, el);
    });
    const keepKeys = new Set(list.map((item) => imgKey(item)));
    existing.forEach((el, k) => {
      if (!keepKeys.has(k)) el.remove();
    });

    list.forEach((item, idx) => {
      const k = imgKey(item);
      const isFav = favSet.has(k);
      let card = existing.get(k);
      let star;
      let tag;

      if (!card) {
        card = document.createElement("div");
        card.className = "hist-card";
        card.dataset.key = k;
        card.draggable = true;

        const im = document.createElement("img");
        im.loading = "lazy";
        im.decoding = "async";
        im.draggable = false;
        im.src = thumbUrl(item);

        star = document.createElement("button");
        star.type = "button";

        tag = document.createElement("span");
        tag.className = "hist-tag";

        card.append(im, star, tag);
      } else {
        star = card.querySelector(".hist-star");
        tag = card.querySelector(".hist-tag");
      }

      card.ondragstart = (ev) => {
        draggedStudioItem = item;
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = "copy";
          try {
            ev.dataTransfer.setData("application/x-studio-image", JSON.stringify(item));
            ev.dataTransfer.setData("text/plain", item.filename || "");
          } catch (_) {}
        }
      };
      card.ondragend = () => {
        draggedStudioItem = null;
        const impOv = $("importDropOverlay");
        if (impOv) impOv.classList.add("hidden");
      };

      card.classList.toggle("active", idx === currentIndex);
      star.className = "hist-star" + (isFav ? " fav" : "");
      star.textContent = isFav ? "★" : "☆";
      tag.textContent = `#${idx + 1}`;

      card.onclick = () => {
        currentIndex = idx;
        renderViewerAndHistory();
      };
      star.onclick = (ev) => {
        ev.stopPropagation();
        if (favSet.has(k)) favSet.delete(k);
        else favSet.add(k);
        saveFavs();
        renderViewerAndHistory();
      };

      histEl.appendChild(card);
    });
  }

  async function refreshRecent(selectFirst = false) {
    try {
      const res = await fetch("/studio/api/recent?limit=60", { cache: "no-store" });
      const data = await res.json();
      recentImages = data.images || [];
      if (selectFirst) currentIndex = 0;
      renderViewerAndHistory();
    } catch (_) {
      showToast("刷新历史记录失败");
    }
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

  function initDefaultsFromBootstrap() {
    if (!bootstrap) return;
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
      state.unet = pickMatch(bootstrap.unets, ["anima-turbo-v1.2.", "anima-turbo", "anima", "flux"]);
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
    // Default SnapRef adapter
    const adapters = bootstrap.snapref_adapters || [];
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
    if (minusBtn) minusBtn.onclick = () => apply((parseFloat(numInput.value) || min) - step);
    if (plusBtn) plusBtn.onclick = () => apply((parseFloat(numInput.value) || min) + step);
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
    const allLoras = (bootstrap && bootstrap.loras) || [];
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
        item.enabled = chk.checked;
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
      rng.min = "0.05";
      rng.max = "2.0";
      rng.step = "0.05";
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
      nInp.min = "0.05";
      nInp.max = "2.0";
      nInp.step = "0.05";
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
        min: 0.05,
        max: 2.0,
        step: 0.05,
        decimals: 2,
        onChange: (v) => {
          item.strength = v;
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
    const { found, missing } = extractPromptLoras(state.posPrompt || "");
    const hint = $("loraPromptHint");
    if (!found.length && !missing.length) {
      hint.classList.add("hidden");
      hint.textContent = "";
      return;
    }
    const parts = [];
    if (found.length) parts.push("提示词内已含: " + found.map((x) => `${shortLoraName(x.name)}(${x.strength})`).join(", "));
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
    const enabledLoras = (state.loras || []).filter((x) => x.enabled !== false);
    const { found: promptLoras } = extractPromptLoras(state.posPrompt || "");
    const loraMap = new Map();
    enabledLoras.forEach((x) => loraMap.set(x.name, x));
    promptLoras.forEach((x) => loraMap.set(x.name, x));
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
    $("dockVal-lora").textContent = activeLoraCount > 0 ? `${activeLoraCount} 个` : "关";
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
    if (/moss/i.test(modelShort)) dockModel = "MOSS";
    else if (/turbo/i.test(modelShort)) dockModel = "Turbo";
    else if (/base/i.test(modelShort)) dockModel = "Base";
    else if (/anima/i.test(modelShort)) dockModel = "Anima";
    else if (modelShort) dockModel = modelShort.slice(0, 8);
    $("dockVal-model").textContent = dockModel;
  }

  function updateTokenCounter() {
    const text = $("promptEditor").value || "";
    const words = text.trim() ? text.trim().split(/[\s,]+/).length : 0;
    const approxTok = Math.round(words * 1.3);
    const pct = Math.min(100, Math.round((approxTok / 512) * 100));
    $("tokFill").style.width = `${pct}%`;
    $("tokCount").textContent = `~${approxTok} / 512 tok`;
  }

  function syncPromptTabUI() {
    const isPos = activeTab === "pos";
    $("tabPos").classList.toggle("active", isPos);
    $("tabNeg").classList.toggle("active", !isPos);
    $("promptEditor").value = isPos ? (state.posPrompt || "") : (state.negPrompt || "");
    $("promptEditor").placeholder = isPos
      ? "输入或粘贴正面提示词，例如 @hgkstyle, 1girl, solo..."
      : "输入负面提示词（CFG=1.0 时通常影响极小）...";
    updateTokenCounter();
    hideAutocomplete();
  }

  function syncUIFromState() {
    const w = Math.max(340, Math.min(760, Number(state.leftWidth) || 440));
    document.documentElement.style.setProperty("--left-w", `${w}px`);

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
    hit = all.find((x) => stripExt(x) === stripExt(q) || baseOf(x) === qStem);
    if (hit) return hit;
    // 3. Substring match
    return all.find((x) => x.toLowerCase().includes(ql)) || null;
  }

  function extractPromptLoras(text) {
    const found = [];
    const missing = [];
    const re = /<lora:([^:>]+)(?::([+-]?\d*\.?\d+))?(?::([+-]?\d*\.?\d+))?>/gi;
    const cleanedRaw = (text || "").replace(re, (_, rawName, w1, w2) => {
      const matched = resolveLoraName(rawName);
      const strength = w1 !== undefined ? parseFloat(w1) : 1.0;
      const clipStr = w2 !== undefined ? parseFloat(w2) : strength;
      if (matched) {
        if (!isNaN(strength) && strength !== 0) {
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
    return { cleaned, found, missing };
  }

  function buildPromptGraph() {
    const seedVal =
      lockSeed && state.seed !== "" && !isNaN(Number(state.seed))
        ? Number(state.seed)
        : Math.floor(Math.random() * 2 ** 32);

    if (!lockSeed) {
      state.seed = String(seedVal);
      $("seedInput").value = state.seed;
      saveState();
    }

    const { cleaned: posClean, found: promptLoras, missing: missingLoras } = extractPromptLoras(state.posPrompt || "");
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
        clipStrength: Number(l.strength ?? 1.0),
      });
    });
    if (missingPanel.length) {
      showToast("以下面板 LoRA 在当前服务器未找到，已跳过: " + missingPanel.join(", "), 3500);
    } else if (skippedIncompat.length) {
      showToast("当前为 MOSS 模型，已自动跳过不兼容的 Anima LoRA: " + skippedIncompat.join(", "), 3200);
    }
    promptLoras.forEach((l) => loraMap.set(l.name, l));
    const activeLoras = Array.from(loraMap.values());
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
            strength_clip: Number(lora.strength),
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
    graph[negId] = { class_type: "CLIPTextEncode", inputs: { text: state.negPrompt || "", clip: loraClipRef } };
    const latentId = alloc();
    graph[latentId] = {
      class_type: isMoss ? "EmptyFlux2LatentImage" : "EmptyLatentImage",
      inputs: {
        width: Number(state.width) || 832,
        height: Number(state.height) || 1216,
        batch_size: Number(state.batch) || 1,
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
    return graph;
  }

  function updateHud(stageLabel, step, maxSteps, percent, indeterminate = false) {
    const elapsed = genStartTime ? ((Date.now() - genStartTime) / 1000).toFixed(1) : "0.0";
    const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
    const stepText = maxSteps > 1 ? ` ${step}/${maxSteps}` : "";
    $("hudStage").textContent = `${stageLabel || "处理中"}${stepText}`;
    $("hudMetric").textContent = `${pct}% · ${elapsed}s`;
    const fill = $("hudFill");
    if (indeterminate && pct === 0) {
      fill.classList.add("indeterminate");
      fill.style.width = "38%";
    } else {
      fill.classList.remove("indeterminate");
      fill.style.width = `${pct}%`;
    }
    setStatus("busy", `${stageLabel}${stepText} (${pct}%)`);
    $("genLabel").textContent = `停止 (${pct}%)`;
  }

  function setGeneratingUI(running, keepPreview = false) {
    isGenerating = running;
    const btn = $("btnGenerate");
    btn.classList.toggle("running", running);
    $("genIcon").textContent = running ? "⏹" : "✨";
    if (!running) $("genLabel").textContent = "生成";
    $("progressHud").classList.toggle("hidden", !running);
    if (!running) {
      $("hudFill").style.width = "0%";
      $("hudFill").classList.remove("indeterminate");
      if (!keepPreview) hideLivePreview();
    }
  }

  function stopPolling() {
    clearInterval(statusTimer);
    clearInterval(elapsedTimer);
    statusTimer = null;
    elapsedTimer = null;
  }

  function finishGeneration(newImages, errMsg = null) {
    if (!isGenerating && !activePromptId) return;
    stopPolling();
    const totalSec = genStartTime ? ((Date.now() - genStartTime) / 1000).toFixed(1) : "";
    activePromptId = null;

    if (errMsg) {
      setGeneratingUI(false, false);
      setStatus("error", "报错");
      showToast("执行出错：" + errMsg, 4000);
      return;
    }

    setGeneratingUI(false, true);
    if (hidePreviewFallbackTimer) clearTimeout(hidePreviewFallbackTimer);
    hidePreviewFallbackTimer = setTimeout(hideLivePreview, 12000);

    setStatus("online", totalSec ? `完成 ${totalSec}s` : "完成");
    if (newImages && newImages.length) {
      recentImages = newImages.concat(
        recentImages.filter((x) => !newImages.some((n) => n.filename === x.filename && (n.subfolder || "") === (x.subfolder || "")))
      );
      currentIndex = 0;
      renderViewerAndHistory();
      showToast(`生成完成！耗时 ${totalSec || "-"}s`);
    } else {
      refreshRecent(true);
    }
  }

  async function pollStatusOnce() {
    if (!isGenerating) return;
    try {
      const qs = activePromptId ? `?prompt_id=${encodeURIComponent(activePromptId)}` : "";
      const res = await fetch("/studio/api/status" + qs, { cache: "no-store" });
      if (!res.ok) return;
      const st = await res.json();
      if (activePromptId && st.prompt_done) {
        if (st.prompt_status === "error") finishGeneration(null, st.error || "后端执行报错");
        else finishGeneration(st.prompt_images || []);
        return;
      }
      if (!st.running && st.queue_running === 0 && st.queue_pending === 0 && genStartTime && (Date.now() - genStartTime) > 1500) {
        await refreshRecent(true);
        finishGeneration(null);
        return;
      }
      if (st.queue_pos && st.queue_pos > 0) {
        updateHud(`排队中 (前有 ${st.queue_pos} 个)`, 0, 0, 0, true);
      } else {
        const indet = st.phase === "loading" || st.phase === "encoding" || (st.max_steps === 0 && st.percent === 0);
        updateHud(st.stage_label || "处理中", st.step || 0, st.max_steps || 0, st.percent || 0, indet);
      }
    } catch (_) {}
  }

  function startPolling() {
    stopPolling();
    statusTimer = setInterval(pollStatusOnce, 450);
    elapsedTimer = setInterval(() => {
      if (!isGenerating || !genStartTime) return;
      const pctPart = $("hudMetric").textContent.split("·")[0].trim();
      const elapsed = ((Date.now() - genStartTime) / 1000).toFixed(1);
      $("hudMetric").textContent = `${pctPart} · ${elapsed}s`;
    }, 200);
  }

  async function triggerGenerate() {
    if (isGenerating) {
      try {
        await fetch("/interrupt", { method: "POST" });
        showToast("已发送停止信号");
      } catch (_) {}
      return;
    }
    if (!bootstrap) return showToast("模型列表仍在加载中");

    const promptGraph = buildPromptGraph();
    activePromptId = null;
    genStartTime = Date.now();
    setGeneratingUI(true);
    updateHud("提交任务中", 0, 0, 0, true);

    try {
      const res = await fetch("/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: promptGraph, client_id: clientId }),
      });
      const data = await res.json();
      if (!res.ok || data.error || (data.node_errors && Object.keys(data.node_errors).length)) {
        stopPolling();
        setGeneratingUI(false);
        setStatus("error", "参数有误");
        showToast("提交失败：" + (data.error?.message || "请检查底模或 LoRA 设置"), 3500);
        return;
      }
      activePromptId = data.prompt_id || null;
      updateHud("准备模型中", 0, 0, 0, true);
      startPolling();
      setTimeout(pollStatusOnce, 250);
    } catch (_) {
      stopPolling();
      setGeneratingUI(false);
      setStatus("error", "网络失败");
      showToast("提交网络异常");
    }
  }

  function connectWS() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${proto}//${location.host}/ws?client_id=${encodeURIComponent(clientId)}`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => { if (!isGenerating) setStatus("online", "在线"); };
    ws.onclose = () => { setStatus("error", "重连中"); setTimeout(connectWS, 2500); };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== "string") {
        if (ev.data.byteLength > 8 && isGenerating) {
          const view = new DataView(ev.data);
          const tp = view.getUint32(0);
          if (tp === 1 || tp === 2) {
            const fmt = view.getUint32(4) === 2 ? "image/png" : "image/jpeg";
            const url = URL.createObjectURL(new Blob([ev.data.slice(8)], { type: fmt }));
            const lp = $("livePreview");
            if (lp._oldUrl) URL.revokeObjectURL(lp._oldUrl);
            lp._oldUrl = url;
            lp.src = url;
            lp.classList.remove("hidden");
          }
        }
        return;
      }
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg.type === "progress" && msg.data && isGenerating) {
        const { value, max } = msg.data;
        if (max > 1) updateHud("采样生成中", value, max, Math.round((value / max) * 100), false);
      } else if (msg.type === "progress_state" && msg.data && msg.data.nodes && isGenerating) {
        for (const nd of Object.values(msg.data.nodes)) {
          if (nd && nd.state === "running" && nd.max > 1) {
            updateHud("采样生成中", nd.value, nd.max, Math.round((nd.value / nd.max) * 100), false);
            break;
          }
        }
      } else if (msg.type === "executing" && msg.data && msg.data.node === null && isGenerating) {
        finishGeneration(null);
      } else if (msg.type === "executed" && msg.data && msg.data.output && msg.data.output.images) {
        if (msg.data.output.images.length) finishGeneration(msg.data.output.images);
      } else if (msg.type === "execution_success" && isGenerating) {
        finishGeneration(null);
      } else if (msg.type === "execution_interrupted" && isGenerating) {
        stopPolling();
        activePromptId = null;
        setGeneratingUI(false);
        setStatus("online", "已停止");
      } else if (msg.type === "execution_error") {
        finishGeneration(null, msg.data?.exception_message || "执行报错");
      }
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

  async function loadAutocomplete() {
    if (!bootstrap || !bootstrap.has_autocomplete) return;
    try {
      const res = await fetch("/pysssss/autocomplete");
      if (!res.ok) return;
      const text = await res.text();
      const lines = text.split(/\r?\n/);
      const parsed = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = line.split(",");
        const tag = (cols[0] || "").trim();
        if (!tag) continue;
        const rawLabel = cols[1] && !/^\d+$/.test(cols[1].trim()) ? cols[1].trim() : "";
        let zh = "";
        if (rawLabel) {
          const m = rawLabel.match(/\[([^\]]+)\]\s*$/);
          zh = m ? m[1].trim() : (rawLabel !== tag ? rawLabel : "");
        }
        const count = cols[2] ? (parseInt(cols[2], 10) || 0) : 0;
        const cat = cols[3] ? cols[3].trim() : "0";
        const aliases = cols.length > 4 ? cols.slice(4).join(",").trim() : "";
        const tagLower = tag.toLowerCase();
        const zhLower = zh.toLowerCase();
        const alLower = aliases ? aliases.toLowerCase() : "";
        parsed.push({
          tag,
          tagLower,
          zh,
          zhLower,
          count,
          cat,
          alLower,
          search: alLower ? `${tagLower} ${zhLower} ${alLower}` : (zhLower ? `${tagLower} ${zhLower}` : tagLower),
        });
      }
      if (parsed.length) acEntries = parsed;
    } catch (_) {}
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
    y = Math.max(rect.top, Math.min(y, Math.max(rect.top, rect.bottom - lineHeight)));
    return { x, y, lineHeight, rect };
  }

  function positionAutocomplete() {
    const ed = $("promptEditor");
    const pop = $("acPopup");
    if (!ed || !pop || pop.classList.contains("hidden")) return;

    const { x, y, lineHeight, rect } = getCaretViewportCoords(ed, ed.selectionStart || 0);
    const popW = Math.max(340, Math.min(520, Math.round(rect.width)));
    pop.style.width = popW + "px";

    const left = Math.max(8, Math.min(x, window.innerWidth - popW - 8));
    const gap = 6;
    const spaceBelow = window.innerHeight - (y + lineHeight + gap) - 8;
    const spaceAbove = y - gap - 8;

    pop.style.maxHeight = "280px";
    const needH = Math.min(pop.scrollHeight || 260, 280);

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

  function hideAutocomplete() {
    $("acPopup").classList.add("hidden");
    acMatches = [];
  }

  function renderAutocomplete() {
    const pop = $("acPopup");
    if (!acMatches.length) {
      pop.classList.add("hidden");
      return;
    }
    pop.innerHTML = "";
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
        applyAutocomplete(m.tag);
      };
      pop.appendChild(row);
    });
    pop.classList.remove("hidden");
    positionAutocomplete();
    const activeEl = pop.querySelector(".ac-row.active");
    if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
  }

  function updateAutocomplete() {
    const ed = $("promptEditor");
    const pos = ed.selectionStart || 0;
    const before = ed.value.slice(0, pos);
    const segRaw = before.split(/[,\n]/).pop().trim();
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

    const LIMIT = 18;
    const tier1 = [];
    const tier2 = [];
    const tier3 = [];
    const tokens = seg.includes(" ") ? seg.split(" ") : null;

    for (let i = 0; i < acEntries.length; i++) {
      const e = acEntries[i];
      const tl = e.tagLower || e.tag.toLowerCase();
      const zl = e.zhLower || "";
      const al = e.alLower || "";
      const srch = e.search || e.lower || tl;

      if (!tokens) {
        if (tl.startsWith(seg) || zl === seg || (zl && zl.startsWith(seg))) {
          tier1.push(e);
          if (tier1.length >= LIMIT) break;
        } else if (
          tier2.length < LIMIT &&
          (tl.includes(" " + seg) ||
            tl.includes("(" + seg) ||
            (al && (al === seg || al.startsWith(seg + "|") || al.includes("|" + seg + "|") || al.endsWith("|" + seg))))
        ) {
          tier2.push(e);
        } else if (tier3.length < LIMIT && srch.includes(seg)) {
          tier3.push(e);
        }
      } else {
        let ok = true;
        for (let k = 0; k < tokens.length; k++) {
          if (!srch.includes(tokens[k])) {
            ok = false;
            break;
          }
        }
        if (ok) {
          if (tl.startsWith(seg) || (zl && zl.startsWith(seg))) {
            tier1.push(e);
            if (tier1.length >= LIMIT) break;
          } else if (tier2.length < LIMIT && tl.includes(tokens[0])) {
            tier2.push(e);
          } else if (tier3.length < LIMIT) {
            tier3.push(e);
          }
        }
      }
    }

    acMatches = tier1.concat(tier2, tier3).slice(0, LIMIT);
    acActiveIdx = 0;
    renderAutocomplete();
  }

  function escapeTagParens(tag) {
    if (!tag || tag.startsWith("<lora:")) return tag;
    return tag.replace(/\\([()])/g, "$1").replace(/([()])/g, "\\$1");
  }

  function applyAutocomplete(tag) {
    tag = escapeTagParens(tag);
    const ed = $("promptEditor");
    const pos = ed.selectionStart || ed.value.length;
    const before = ed.value.slice(0, pos);
    const after = ed.value.slice(pos);
    const segRaw = before.split(/[,\n]/).pop();
    const prefix = before.slice(0, before.length - segRaw.length);
    const leadSpace = prefix && !prefix.endsWith(" ") && !prefix.endsWith("\n") ? " " : "";
    // Preserve newlines (\r / \n) after cursor — only strip horizontal spaces and optional comma
    const cleanAfter = after.replace(/^[ \t]*,?[ \t]*/, "");
    const insert = cleanAfter.startsWith("\n") || cleanAfter.startsWith("\r\n") ? tag + "," : tag + ", ";
    const nextVal = prefix + leadSpace + insert + cleanAfter;
    ed.value = nextVal;
    const newCursor = (prefix + leadSpace + insert).length;
    ed.setSelectionRange(newCursor, newCursor);
    if (activeTab === "pos") state.posPrompt = nextVal;
    else state.negPrompt = nextVal;
    saveState();
    updateTokenCounter();
    hideAutocomplete();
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

  function saveEditorText(nextVal) {
    if (activeTab === "pos") state.posPrompt = nextVal;
    else state.negPrompt = nextVal;
    saveState();
    updateTokenCounter();
  }

  function adjustWeightInEditor(delta, reset = false) {
    const ed = $("promptEditor");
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
      updated = `<lora:${lm[1]}:${wStr}>`;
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
    saveEditorText(nextVal);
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
      const w = Math.max(320, Math.min(760, e.clientX));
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

  function bindEvents() {
    initResizer();

    $("pillSplit").onclick = () => { state.mode = "split"; saveState(); syncUIFromState(); };
    $("pillCkpt").onclick = () => { state.mode = "ckpt"; saveState(); syncUIFromState(); };

    $("tabPos").onclick = () => { activeTab = "pos"; syncPromptTabUI(); };
    $("tabNeg").onclick = () => { activeTab = "neg"; syncPromptTabUI(); };

    const ed = $("promptEditor");
    ed.addEventListener("paste", () => hideAutocomplete());
    ed.oninput = (ev) => {
      if (activeTab === "pos") state.posPrompt = ed.value;
      else state.negPrompt = ed.value;
      saveState();
      updateTokenCounter();
      const itype = (ev && ev.inputType) || "";
      const suppressAc =
        itype.startsWith("insertFromPaste") ||
        itype.startsWith("insertFromDrop") ||
        itype.startsWith("history") ||
        itype.startsWith("deleteByCut");
      if (suppressAc) hideAutocomplete();
      else updateAutocomplete();
      if (activeTab === "pos") {
        updateLoraPromptHint();
        updateParamsSummary();
      }
    };
    ed.onblur = () => setTimeout(hideAutocomplete, 120);
    ed.addEventListener("scroll", () => {
      if (!$("acPopup").classList.contains("hidden")) positionAutocomplete();
    });
    window.addEventListener("resize", () => {
      if (!$("acPopup").classList.contains("hidden")) positionAutocomplete();
    });
    ed.addEventListener("keydown", (e) => {
      // Never intercept IME composition (Chinese/Japanese input method)
      if (e.isComposing || e.keyCode === 229) return;

      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
        e.preventDefault();
        adjustWeightInEditor(0.1, false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown") {
        e.preventDefault();
        adjustWeightInEditor(-0.1, false);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        hideAutocomplete();
        triggerGenerate();
        return;
      }

      if (e.key === "Enter" && e.shiftKey) {
        hideAutocomplete();
        return;
      }

      const acVisible = acMatches.length > 0 && !$("acPopup").classList.contains("hidden");
      if (acVisible) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          acActiveIdx = (acActiveIdx + 1) % acMatches.length;
          renderAutocomplete();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          acActiveIdx = (acActiveIdx - 1 + acMatches.length) % acMatches.length;
          renderAutocomplete();
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          applyAutocomplete(acMatches[acActiveIdx].tag);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          hideAutocomplete();
          return;
        }
      }

      if (e.key === "Enter" && !e.shiftKey && state.enterToGen !== false) {
        e.preventDefault();
        triggerGenerate();
      }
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
      if (isGenerating) return showToast("正在生成中");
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
      const existing = state.loras.find((x) => x.name === name);
      if (existing) {
        existing.enabled = true;
        saveState();
        renderLoras();
        return showToast("该 LoRA 已在列表中，已为你启用");
      }
      state.loras.push({ name, strength: 1.0, enabled: true });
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
        uploadSnaprefFiles(imgFiles);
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
      lockSeed = !!state.seed;
      $("btnLockSeed").textContent = lockSeed ? "🔒" : "🎲";
      saveState();
    };
    $("btnLockSeed").onclick = () => {
      lockSeed = !lockSeed;
      $("btnLockSeed").textContent = lockSeed ? "🔒" : "🎲";
      showToast(lockSeed ? "已锁定种子" : "已切回随机种子");
    };

    $("unetSelect").onchange = (e) => {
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
      updateParamsSummary();
    };
    $("clipSelect").onchange = (e) => { state.clip = e.target.value; saveState(); };
    $("clipTypeSelect").onchange = (e) => { state.clipType = e.target.value; saveState(); };
    $("vaeSelect").onchange = (e) => { state.vae = e.target.value; saveState(); };
    $("ckptSelect").onchange = (e) => { state.ckpt = e.target.value; saveState(); updateParamsSummary(); };

    /* Center & Right Pane Controls */
    $("btnPrevImg").onclick = () => { if (currentIndex > 0) { currentIndex--; renderViewerAndHistory(); } };
    $("btnNextImg").onclick = () => {
      const list = visibleImages();
      if (currentIndex < list.length - 1) { currentIndex++; renderViewerAndHistory(); }
    };
    $("btnStarCur").onclick = () => {
      const list = visibleImages();
      if (!list.length) return;
      const k = imgKey(list[currentIndex]);
      if (favSet.has(k)) favSet.delete(k);
      else favSet.add(k);
      saveFavs();
      renderViewerAndHistory();
    };
    $("btnSaveImg").onclick = () => {
      const list = visibleImages();
      if (!list.length) return;
      const a = document.createElement("a");
      a.href = imageUrl(list[currentIndex]);
      a.download = list[currentIndex].filename;
      a.click();
    };
    $("btnFullscreen").onclick = () => {
      const list = visibleImages();
      if (!list.length) return;
      $("lightboxImg").src = previewUrl(list[currentIndex], 88);
      $("lightbox").classList.remove("hidden");
    };
    $("mainImage").addEventListener("load", hideLivePreview);
    $("mainImage").addEventListener("error", hideLivePreview);
    $("mainImage").onclick = () => $("btnFullscreen").click();
    $("mainImage").draggable = true;
    $("mainImage").ondragstart = (ev) => {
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
    $("mainImage").ondragend = () => {
      draggedStudioItem = null;
      const impOv = $("importDropOverlay");
      if (impOv) impOv.classList.add("hidden");
    };
    $("lightbox").onclick = (e) => { if (e.target === $("lightbox")) $("lightbox").classList.add("hidden"); };
    $("btnLbClose").onclick = () => $("lightbox").classList.add("hidden");
    $("btnLbSave").onclick = () => $("btnSaveImg").click();

    $("btnFilterFav").onclick = () => {
      favOnly = !favOnly;
      $("btnFilterFav").classList.toggle("active", favOnly);
      $("btnFilterFav").textContent = favOnly ? "★" : "☆";
      currentIndex = 0;
      renderViewerAndHistory();
    };
    $("btnRefreshHistory").onclick = () => refreshRecent(true);

    window.addEventListener("keydown", (e) => {
      if (document.activeElement && ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement.tagName)) return;
      if (e.key === "ArrowLeft") $("btnPrevImg").click();
      else if (e.key === "ArrowRight") $("btnNextImg").click();
      else if (e.key === "Escape") {
        if (!$("lightbox").classList.contains("hidden")) {
          $("lightbox").classList.add("hidden");
        } else if (state.activePanel) {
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
      const si = samplerNode.inputs;
      if (typeof si.seed === "number" || typeof si.seed === "string") meta.seed = String(si.seed);
      else if (typeof si.noise_seed === "number" || typeof si.noise_seed === "string") meta.seed = String(si.noise_seed);
      if (typeof si.steps === "number") meta.steps = si.steps;
      if (typeof si.cfg === "number") meta.cfg = si.cfg;
      if (typeof si.sampler_name === "string") meta.sampler = si.sampler_name;
      if (typeof si.scheduler === "string") meta.scheduler = si.scheduler;

      const posText = traceText(si.positive);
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
    const importedParts = [];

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
        const uHit = resolveFromList(bootstrap.unets, meta.unet);
        if (uHit) {
          state.mode = "auto";
          state.unet = uHit;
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
    if (Array.isArray(meta.loras) && meta.loras.length) {
      state.loras = meta.loras;
      state.lorasInit = true;
      importedParts.push(`${meta.loras.length} 个 LoRA`);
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
    bindEvents();
    connectWS();
    try {
      const res = await fetch("/studio/api/bootstrap", { cache: "no-store" });
      bootstrap = await res.json();
      initDefaultsFromBootstrap();
      syncUIFromState();
      loadAutocomplete();
    } catch (_) {
      setStatus("error", "加载失败");
      showToast("无法读取模型列表");
    }
    await refreshRecent(true);
  }

  init();
})();
