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
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      leftWidth: 440,
      paramsCollapsed: false,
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
      steps: 10,
      cfg: 1.0,
      sampler: "euler",
      scheduler: "simple",
      batch: 1,
      seed: "",
      loras: [],
    };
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

  function imgKey(item) {
    return `${item.subfolder || ""}/${item.filename}`;
  }

  function visibleImages() {
    return favOnly ? recentImages.filter((x) => favSet.has(imgKey(x))) : recentImages;
  }

  function renderViewerAndHistory() {
    const list = visibleImages();
    $("historyCount").textContent = String(list.length);
    const main = $("mainImage");
    const empty = $("emptyStage");
    const histEl = $("historyList");

    if (!list.length) {
      main.classList.remove("visible");
      empty.classList.remove("hidden");
      $("stageInfo").textContent = favOnly ? "暂无收藏图片" : "准备就绪";
      $("btnStarCur").textContent = "☆";
    } else {
      currentIndex = Math.max(0, Math.min(currentIndex, list.length - 1));
      const cur = list[currentIndex];
      main.src = imageUrl(cur);
      main.classList.add("visible");
      empty.classList.add("hidden");
      $("stageInfo").textContent = `${cur.filename} (${currentIndex + 1}/${list.length})`;
      $("btnStarCur").textContent = favSet.has(imgKey(cur)) ? "★" : "☆";
    }

    histEl.innerHTML = "";
    list.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "hist-card" + (idx === currentIndex ? " active" : "");
      card.onclick = () => {
        currentIndex = idx;
        renderViewerAndHistory();
      };

      const im = document.createElement("img");
      im.src = imageUrl(item);
      im.loading = "lazy";

      const star = document.createElement("button");
      star.type = "button";
      const isFav = favSet.has(imgKey(item));
      star.className = "hist-star" + (isFav ? " fav" : "");
      star.textContent = isFav ? "★" : "☆";
      star.onclick = (ev) => {
        ev.stopPropagation();
        const k = imgKey(item);
        if (favSet.has(k)) favSet.delete(k);
        else favSet.add(k);
        saveFavs();
        renderViewerAndHistory();
      };

      const tag = document.createElement("span");
      tag.className = "hist-tag";
      tag.textContent = `#${idx + 1}`;

      card.append(im, star, tag);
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
      state.unet = pickMatch(bootstrap.unets, ["anima-turbo", "anima", "flux"]);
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
    if (!state.loras.length && bootstrap.loras.length) {
      const hgk = pickMatch(bootstrap.loras, ["hgk_anima_v3-000018", "hgk_anima_v3", "hgk"]);
      if (hgk && hgk.toLowerCase().includes("hgk")) {
        state.loras.push({ enabled: true, name: hgk, strength: 0.9, filter: "" });
      }
    }
    saveState();
  }

  function renderLoras() {
    const container = $("loraList");
    container.innerHTML = "";
    const allLoras = (bootstrap && bootstrap.loras) || [];
    let enabledCount = 0;

    state.loras.forEach((slot, idx) => {
      if (slot.enabled && slot.name) enabledCount += 1;
      const item = document.createElement("div");
      item.className = "lora-item";

      const top = document.createElement("div");
      top.className = "lora-top";

      const chkWrap = document.createElement("label");
      chkWrap.className = "switch-label";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = !!slot.enabled;
      chk.onchange = () => {
        slot.enabled = chk.checked;
        saveState();
        $("loraCount").textContent = String(state.loras.filter((s) => s.enabled && s.name).length);
      };
      const lbl = document.createElement("span");
      lbl.textContent = `LoRA ${idx + 1}`;
      chkWrap.append(chk, lbl);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "chip-btn";
      delBtn.textContent = "移除";
      delBtn.onclick = () => {
        state.loras.splice(idx, 1);
        saveState();
        renderLoras();
      };
      top.append(chkWrap, delBtn);

      const search = document.createElement("input");
      search.type = "text";
      search.className = "text-input";
      search.placeholder = "关键词筛选 LoRA...";
      search.style.marginBottom = "5px";
      search.value = slot.filter || "";

      const sel = document.createElement("select");
      const populate = () => {
        const kw = (slot.filter || "").trim().toLowerCase();
        const filtered = kw ? allLoras.filter((x) => x.toLowerCase().includes(kw)) : allLoras;
        const list = filtered.length ? filtered : allLoras;
        fillSelect(sel, list, slot.name);
        if (list.includes(sel.value)) slot.name = sel.value;
      };
      populate();

      search.oninput = () => { slot.filter = search.value; populate(); saveState(); };
      sel.onchange = () => { slot.name = sel.value; saveState(); };

      const sliderWrap = document.createElement("div");
      sliderWrap.className = "slider-item mt8";
      const sLabel = document.createElement("div");
      sLabel.className = "slider-label";
      const sTitle = document.createElement("span");
      sTitle.textContent = "强度";
      const sVal = document.createElement("strong");
      sVal.textContent = Number(slot.strength).toFixed(2);
      sLabel.append(sTitle, sVal);
      const rng = document.createElement("input");
      rng.type = "range";
      rng.min = "0";
      rng.max = "2";
      rng.step = "0.05";
      rng.value = slot.strength;
      rng.oninput = () => {
        slot.strength = parseFloat(rng.value);
        sVal.textContent = slot.strength.toFixed(2);
        saveState();
      };
      sliderWrap.append(sLabel, rng);

      item.append(top, search, sel, sliderWrap);
      container.appendChild(item);
    });

    $("loraCount").textContent = String(enabledCount);
    updateParamsSummary();
  }

  function updateParamsSummary() {
    const enabledLoras = state.loras.filter((s) => s.enabled && s.name).length;
    const parts = [];
    if (enabledLoras > 0) parts.push(`${enabledLoras} LoRA`);
    parts.push(`${state.width}×${state.height}`);
    parts.push(`${state.steps}步`);
    parts.push(`CFG ${Number(state.cfg).toFixed(1)}`);
    $("paramsSummary").textContent = parts.join(" · ");
  }

  function syncParamsDrawer() {
    const collapsed = !!state.paramsCollapsed;
    $("paramsScroll").classList.toggle("hidden", collapsed);
    $("paramsArrow").textContent = collapsed ? "展开 ▴" : "收起 ▾";
    updateParamsSummary();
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
    const w = Math.max(320, Math.min(760, Number(state.leftWidth) || 440));
    document.documentElement.style.setProperty("--left-w", `${w}px`);

    $("chkEnterGen").checked = state.enterToGen !== false;
    syncPromptTabUI();

    $("widthInput").value = state.width;
    $("heightInput").value = state.height;
    $("resLabel").textContent = `${state.width} × ${state.height}`;
    document.querySelectorAll("#resPresets .preset-btn").forEach((b) => {
      const m = Number(b.dataset.w) === Number(state.width) && Number(b.dataset.h) === Number(state.height);
      b.classList.toggle("active", m);
    });

    $("stepsRange").value = state.steps;
    $("stepsVal").textContent = String(state.steps);
    $("cfgRange").value = state.cfg;
    $("cfgVal").textContent = Number(state.cfg).toFixed(1);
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
    $("modelModeText").textContent = isSplit ? "分体模式" : "整合包";

    renderLoras();
    syncParamsDrawer();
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

    // Merge UI LoRAs + <lora:...> from prompt (prompt LoRAs override same-name UI slots)
    const loraMap = new Map();
    state.loras
      .filter((l) => l.enabled && l.name)
      .forEach((l) => loraMap.set(l.name, { name: l.name, strength: Number(l.strength), clipStrength: Number(l.strength) }));
    promptLoras.forEach((l) => loraMap.set(l.name, l));
    const activeLoras = Array.from(loraMap.values());
    const graph = {};
    let nextId = 1;
    const alloc = () => String(nextId++);

    let modelRef = null;
    let clipRef = null;
    let vaeRef = null;

    if (state.mode === "ckpt" && bootstrap && bootstrap.checkpoints.length) {
      const ckptId = alloc();
      graph[ckptId] = { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: state.ckpt } };
      modelRef = [ckptId, 0];
      clipRef = [ckptId, 1];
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

      modelRef = [unetId, 0];
      clipRef = [clipId, 0];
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

    const posId = alloc();
    graph[posId] = { class_type: "CLIPTextEncode", inputs: { text: posClean, clip: clipRef } };
    const negId = alloc();
    graph[negId] = { class_type: "CLIPTextEncode", inputs: { text: state.negPrompt || "", clip: clipRef } };
    const latentId = alloc();
    graph[latentId] = {
      class_type: "EmptyLatentImage",
      inputs: {
        width: Number(state.width) || 832,
        height: Number(state.height) || 1216,
        batch_size: Number(state.batch) || 1,
      },
    };
    const samplerId = alloc();
    graph[samplerId] = {
      class_type: "KSampler",
      inputs: {
        model: modelRef,
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [latentId, 0],
        seed: seedVal,
        steps: Number(state.steps) || 10,
        cfg: Number(state.cfg) || 1.0,
        sampler_name: state.sampler || "euler",
        scheduler: state.scheduler || "simple",
        denoise: 1.0,
      },
    };
    const decodeId = alloc();
    graph[decodeId] = { class_type: "VAEDecode", inputs: { samples: [samplerId, 0], vae: vaeRef } };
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

  function setGeneratingUI(running) {
    isGenerating = running;
    const btn = $("btnGenerate");
    btn.classList.toggle("running", running);
    $("genIcon").textContent = running ? "⏹" : "✨";
    if (!running) $("genLabel").textContent = "生成";
    $("progressHud").classList.toggle("hidden", !running);
    if (!running) {
      $("hudFill").style.width = "0%";
      $("hudFill").classList.remove("indeterminate");
      $("livePreview").classList.add("hidden");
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
    setGeneratingUI(false);

    if (errMsg) {
      setStatus("error", "报错");
      showToast("执行出错：" + errMsg, 4000);
      return;
    }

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
  async function loadAutocomplete() {
    if (!bootstrap || !bootstrap.has_autocomplete) return;
    try {
      const res = await fetch("/pysssss/autocomplete");
      if (!res.ok) return;
      const text = await res.text();
      const parsed = text
        .split(/\r?\n/)
        .slice(0, 35000)
        .map((line) => {
          const cols = line.split(",");
          const tag = (cols[0] || "").trim();
          const label = cols[1] && !/^\d+$/.test(cols[1].trim()) ? cols[1].trim() : tag;
          return { tag, label, lower: (tag + " " + label).toLowerCase() };
        })
        .filter((x) => x.tag);
      if (parsed.length) acEntries = parsed;
    } catch (_) {}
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
      const t = document.createElement("span");
      t.className = "ac-tag" + (m.isLora ? " is-lora" : "");
      t.textContent = m.tag;
      const zh = document.createElement("span");
      zh.className = "ac-zh";
      zh.textContent = m.isLora ? m.label : (m.label !== m.tag ? m.label.replace(m.tag, "").trim() : "");
      row.append(t, zh);
      row.onmousedown = (ev) => {
        ev.preventDefault();
        applyAutocomplete(m.tag);
      };
      pop.appendChild(row);
    });
    pop.classList.remove("hidden");
  }

  function updateAutocomplete() {
    const ed = $("promptEditor");
    const pos = ed.selectionStart || 0;
    const before = ed.value.slice(0, pos);
    const segRaw = before.split(/[,\n]/).pop().trim();
    const seg = segRaw.toLowerCase();
    if (seg.length < 1) return hideAutocomplete();

    // Check <lora:... trigger
    const loraMatch = segRaw.match(/^<l(?:o(?:r(?:a(?::([^>]*))?)?)?)?$/i);
    if (loraMatch && bootstrap && bootstrap.loras && bootstrap.loras.length) {
      const kw = (loraMatch[1] || "").trim().toLowerCase();
      acMatches = bootstrap.loras
        .filter((name) => !kw || name.toLowerCase().includes(kw))
        .slice(0, 12)
        .map((name) => {
          const stem = name.replace(/\.(safetensors|ckpt|pt)$/i, "").split(/[\\/]/).pop();
          return { tag: `<lora:${stem}:0.9>`, label: name, isLora: true };
        });
      acActiveIdx = 0;
      renderAutocomplete();
      return;
    }

    const starts = [];
    const contains = [];
    for (const e of acEntries) {
      if (e.tag.toLowerCase().startsWith(seg)) starts.push(e);
      else if (e.lower.includes(seg)) contains.push(e);
      if (starts.length >= 10) break;
    }
    acMatches = starts.concat(contains).slice(0, 10);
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
    ed.oninput = () => {
      if (activeTab === "pos") state.posPrompt = ed.value;
      else state.negPrompt = ed.value;
      saveState();
      updateTokenCounter();
      updateAutocomplete();
    };
    ed.onblur = () => setTimeout(hideAutocomplete, 120);
    ed.addEventListener("keydown", (e) => {
      // Never intercept IME composition (Chinese/Japanese input method)
      if (e.isComposing || e.keyCode === 229) return;

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        hideAutocomplete();
        triggerGenerate();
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
        if (e.key === "Tab" || e.key === "Enter") {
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

    $("chkEnterGen").onchange = (e) => {
      state.enterToGen = e.target.checked;
      saveState();
    };

    $("btnPastePrompt").onclick = async () => {
      try {
        const txt = (await navigator.clipboard.readText()).trim();
        if (!txt) return showToast("剪贴板里是空的");
        ed.value = txt;
        if (activeTab === "pos") state.posPrompt = txt;
        else state.negPrompt = txt;
        saveState();
        updateTokenCounter();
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

    $("btnAddLora").onclick = () => {
      const all = (bootstrap && bootstrap.loras) || [];
      state.loras.push({ enabled: true, name: all[0] || "", strength: 0.8, filter: "" });
      saveState();
      renderLoras();
    };

    document.querySelectorAll("#resPresets .preset-btn").forEach((b) => {
      b.onclick = () => {
        state.width = Number(b.dataset.w);
        state.height = Number(b.dataset.h);
        saveState();
        syncUIFromState();
      };
    });
    $("btnSwapRes").onclick = () => {
      const t = state.width;
      state.width = state.height;
      state.height = t;
      saveState();
      syncUIFromState();
    };
    $("widthInput").onchange = (e) => { state.width = Number(e.target.value) || 832; saveState(); syncUIFromState(); };
    $("heightInput").onchange = (e) => { state.height = Number(e.target.value) || 1216; saveState(); syncUIFromState(); };
    $("stepsRange").oninput = (e) => { state.steps = Number(e.target.value); $("stepsVal").textContent = String(state.steps); saveState(); updateParamsSummary(); };
    $("cfgRange").oninput = (e) => { state.cfg = parseFloat(e.target.value); $("cfgVal").textContent = state.cfg.toFixed(1); saveState(); updateParamsSummary(); };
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

    $("btnToggleParams").onclick = () => {
      state.paramsCollapsed = !state.paramsCollapsed;
      saveState();
      syncParamsDrawer();
    };

    $("btnToggleModel").onclick = () => {
      const hidden = $("modelBody").classList.toggle("hidden");
      $("modelArrow").textContent = hidden ? "展开 ▾" : "收起 ▴";
    };
    $("unetSelect").onchange = (e) => { state.unet = e.target.value; saveState(); };
    $("clipSelect").onchange = (e) => { state.clip = e.target.value; saveState(); };
    $("clipTypeSelect").onchange = (e) => { state.clipType = e.target.value; saveState(); };
    $("vaeSelect").onchange = (e) => { state.vae = e.target.value; saveState(); };
    $("ckptSelect").onchange = (e) => { state.ckpt = e.target.value; saveState(); };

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
      $("lightboxImg").src = imageUrl(list[currentIndex]);
      $("lightbox").classList.remove("hidden");
    };
    $("mainImage").onclick = () => $("btnFullscreen").click();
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
      else if (e.key === "Escape") $("lightbox").classList.add("hidden");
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
