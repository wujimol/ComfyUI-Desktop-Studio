import asyncio
import io
import json
from functools import lru_cache
from PIL import Image, ImageOps
import os
import time
from pathlib import Path
from aiohttp import web

import folder_paths
import nodes
import comfy.samplers
from server import PromptServer

from .kj_moss import MossRefWeight

NODE_CLASS_MAPPINGS = {"StudioMossRefWeight": MossRefWeight}
NODE_DISPLAY_NAME_MAPPINGS = {"StudioMossRefWeight": "MossRef + KJ Weight (studio)"}
WEB_DIRECTORY = "./web"

PLUGIN_DIR = Path(__file__).resolve().parent
STUDIO_DIR = (PLUGIN_DIR / "web" / "studio").resolve()
ALLOWED_ASSET_EXTS = {".css", ".js", ".svg", ".png", ".json"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}

_LIVE_STATE = {
    "running": False,
    "prompt_id": None,
    "phase": "idle",
    "stage_label": "就绪",
    "step": 0,
    "max_steps": 0,
    "percent": 0,
    "started_at": 0.0,
    "error": None,
}


def _safe_list(folder_name: str) -> list[str]:
    try:
        return list(folder_paths.get_filename_list(folder_name))
    except Exception:
        return []


def _merged_lists(*names: str) -> list[str]:
    seen = set()
    out = []
    for name in names:
        for item in _safe_list(name):
            if item not in seen:
                seen.add(item)
                out.append(item)
    return sorted(out, key=str.lower)


def _get_clip_types() -> list[str]:
    try:
        cls = nodes.NODE_CLASS_MAPPINGS.get("CLIPLoader")
        if cls:
            req = cls.INPUT_TYPES().get("required", {})
            tp = req.get("type")
            if isinstance(tp, (tuple, list)) and isinstance(tp[0], (list, tuple)):
                return list(tp[0])
    except Exception:
        pass
    return ["stable_diffusion", "qwen_image", "flux", "sd3"]


def _has_route(path_prefix: str) -> bool:
    try:
        for route in PromptServer.instance.app.router.routes():
            info = getattr(route, "resource", None)
            canonical = getattr(info, "canonical", "") if info else ""
            if canonical.startswith(path_prefix):
                return True
    except Exception:
        pass
    return False


def _node_stage_from_queue(node_id: str) -> tuple[str, str]:
    try:
        q_running, _ = PromptServer.instance.prompt_queue.get_current_queue()
        if q_running and len(q_running[0]) >= 3:
            prompt_dict = q_running[0][2]
            if isinstance(prompt_dict, dict) and str(node_id) in prompt_dict:
                ctype = str(prompt_dict[str(node_id)].get("class_type", ""))
                low = ctype.lower()
                if "snapref" in low:
                    return "encoding", "编码参考图"
                if any(k in low for k in ("loader", "unet", "clip", "vae", "checkpoint")) and "encode" not in low and "decode" not in low:
                    return "loading", "加载模型中"
                if "textencodemossimageedit" in low or "mosscharref" in low or "mossrefapply" in low:
                    return "encoding", "编码角色参考"
                if "cliptextencode" in low:
                    return "encoding", "编码提示词"
                if "sampler" in low:
                    return "sampling", "采样生成中"
                if "decode" in low:
                    return "decoding", "解码出图中"
                if "saveimage" in low or "preview" in low:
                    return "saving", "保存图片中"
    except Exception:
        pass
    return "running", "生成处理中"


def _update_live_state(event: str, data) -> None:
    if not isinstance(data, dict):
        return
    try:
        if event == "execution_start":
            _LIVE_STATE.update({
                "running": True,
                "prompt_id": data.get("prompt_id"),
                "phase": "loading",
                "stage_label": "准备模型中",
                "step": 0,
                "max_steps": 0,
                "percent": 0,
                "started_at": time.time(),
                "error": None,
            })
        elif event == "executing":
            node = data.get("node")
            pid = data.get("prompt_id")
            if node is None:
                _LIVE_STATE.update({
                    "running": False,
                    "phase": "done",
                    "stage_label": "出图完成",
                    "percent": 100,
                })
                if pid:
                    _LIVE_STATE["prompt_id"] = pid
            else:
                phase, label = _node_stage_from_queue(str(node))
                _LIVE_STATE["running"] = True
                if pid:
                    _LIVE_STATE["prompt_id"] = pid
                if not _LIVE_STATE.get("started_at"):
                    _LIVE_STATE["started_at"] = time.time()
                _LIVE_STATE["phase"] = phase
                _LIVE_STATE["stage_label"] = label
                if phase in ("decoding", "saving"):
                    _LIVE_STATE["percent"] = 100
        elif event == "progress":
            val = int(data.get("value", 0) or 0)
            mx = int(data.get("max", 0) or 0)
            # Skip 1-step VAE decode ticks so sampling 100% doesn't flash back to 0%
            if mx > 1 or _LIVE_STATE.get("phase") == "sampling":
                if mx == 1 and _LIVE_STATE.get("max_steps", 0) > 1:
                    return
                pct = int(round((val / mx) * 100)) if mx > 0 else 0
                _LIVE_STATE.update({
                    "running": True,
                    "phase": "sampling",
                    "stage_label": "采样生成中",
                    "step": val,
                    "max_steps": mx,
                    "percent": max(0, min(100, pct)),
                })
        elif event == "progress_state":
            nodes_map = data.get("nodes") or {}
            for nd in nodes_map.values():
                if isinstance(nd, dict) and nd.get("state") == "running" and (nd.get("max") or 0) > 1:
                    val = int(nd.get("value", 0) or 0)
                    mx = int(nd.get("max", 0) or 0)
                    pct = int(round((val / mx) * 100)) if mx > 0 else 0
                    _LIVE_STATE.update({
                        "running": True,
                        "phase": "sampling",
                        "stage_label": "采样生成中",
                        "step": val,
                        "max_steps": mx,
                        "percent": max(0, min(100, pct)),
                    })
                    break
        elif event in ("execution_success", "execution_interrupted"):
            _LIVE_STATE.update({
                "running": False,
                "phase": "done" if event == "execution_success" else "interrupted",
                "stage_label": "出图完成" if event == "execution_success" else "已停止",
                "percent": 100 if event == "execution_success" else _LIVE_STATE.get("percent", 0),
            })
        elif event == "execution_error":
            _LIVE_STATE.update({
                "running": False,
                "phase": "error",
                "stage_label": "执行报错",
                "error": str(data.get("exception_message") or "Execution error"),
            })
    except Exception:
        pass


def _install_send_sync_hook() -> None:
    srv = PromptServer.instance
    if getattr(srv, "_cds_hooked", False):
        return
    orig_send_sync = srv.send_sync

    def wrapped_send_sync(event, data, sid=None):
        _update_live_state(event, data)
        return orig_send_sync(event, data, sid=sid)

    srv.send_sync = wrapped_send_sync
    srv._cds_hooked = True


async def handle_studio_index(request: web.Request) -> web.Response:
    index_path = STUDIO_DIR / "index.html"
    if not index_path.exists():
        return web.Response(status=404, text="Desktop Studio UI not found")
    return web.Response(
        text=index_path.read_text(encoding="utf-8"),
        content_type="text/html",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )


async def handle_studio_asset(request: web.Request) -> web.StreamResponse:
    filename = request.match_info.get("filename", "")
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        return web.Response(status=400, text="Invalid asset name")
    target = (STUDIO_DIR / filename).resolve()
    if target.parent != STUDIO_DIR or target.suffix.lower() not in ALLOWED_ASSET_EXTS or not target.is_file():
        return web.Response(status=404, text="Asset not found")
    return web.FileResponse(target, headers={"Cache-Control": "no-cache, no-store, must-revalidate"})


def _mossref_config(unets, clips, vaes, loras):
    """MossRef uses ordinary SFT and its own reference adapter, outside the style list."""
    def find(items, *names):
        for name in names:
            for item in items:
                if item.replace("\\", "/").rsplit("/", 1)[-1].lower() == name + ".safetensors":
                    return item
        return ""

    standard = find(unets, "moss_image_sft_bf16", "moss_image_sft_int8_convrot",
                    "moss-image-sft-dit-int8-convrot", "moss_image_sft_fp8")
    turbo = find(unets, "moss_image_sft_turbo_int8_convrot", "moss_image_sft_turbo_bf16")
    clip = find(clips, "qwen3.5_9b_int8_convrot", "qwen3.5_9b_bf16", "moss-image-sft-qwen35-int8-convrot")
    vae = find(vaes, "flux2-vae", "flux2-vae_small", "moss-image-sft-vae")
    legacy = find(loras, "moss_image_edit_charref_v2")
    adapter = "anime_textref_v2_bf16.safetensors"
    root = Path(folder_paths.models_dir) / "moss_ref"
    missing = [name for name in ("MossRefApply", "TextEncodeMOSSImageEdit",
                                 "LoraLoaderModelOnly", "EmptyFlux2LatentImage")
               if name not in nodes.NODE_CLASS_MAPPINGS]
    for label, value in (("SFT", standard), ("Qwen3.5", clip), ("Flux2 VAE", vae),
                         ("MossRef v2", (root / adapter).is_file()),
                         ("Moss-Image-Edit", all((root / "Moss-Image-Edit" / fn).is_file()
                          for fn in ("adapter_config.json", "adapter_model.safetensors")))):
        if not value:
            missing.append(label)
    return dict(standard=standard, turbo=turbo, clip=clip, vae=vae, adapter=adapter,
                legacy=legacy, ready=not missing, missing=missing)


async def handle_bootstrap(request: web.Request) -> web.Response:
    all_loras = _merged_lists("loras")
    snapref_adapters = sorted(
        [x for x in all_loras if "snapref" in x.lower()],
        key=lambda n: ("fp8" in n.lower(), n.lower()),
    )
    normal_loras = [x for x in all_loras if "snapref" not in x.lower()]
    data = {
        "unets": _merged_lists("diffusion_models", "unet"),
        "clips": _merged_lists("text_encoders", "clip"),
        "vaes": _merged_lists("vae"),
        "checkpoints": _merged_lists("checkpoints"),
        "loras": normal_loras,
        "snapref_adapters": snapref_adapters,
        "has_snapref": "SnapRefSimple" in nodes.NODE_CLASS_MAPPINGS,
        "samplers": list(getattr(comfy.samplers.KSampler, "SAMPLERS", ["euler", "dpmpp_2m"])),
        "schedulers": list(getattr(comfy.samplers.KSampler, "SCHEDULERS", ["simple", "normal", "karras"])),
        "clip_types": _get_clip_types(),
        "has_sd3_latent": "EmptySD3LatentImage" in nodes.NODE_CLASS_MAPPINGS,
        "has_lora_model_only": "LoraLoaderModelOnly" in nodes.NODE_CLASS_MAPPINGS,
        "has_autocomplete": _has_route("/pysssss/autocomplete"),
    }
    cr = _mossref_config(data["unets"], data["clips"], data["vaes"], data["loras"])
    data["mossref"] = cr
    data["kj"] = {k: k in nodes.NODE_CLASS_MAPPINGS for k in (
        "MossImagePromptWeight", "MossImagePromptBuilderKJ", "ColorMatchV2"
    )}
    if cr["legacy"]:
        data["loras"].remove(cr["legacy"])
    # Keep the standalone Turbo checkpoint out of ordinary SFT+accelerator recipes.
    if cr["turbo"] and cr["standard"]:
        data["unets"].remove(cr["turbo"])
    return web.json_response(data, headers={"Cache-Control": "no-store"})



@lru_cache(maxsize=384)
def _image_info(path, stamp):
    try:
        with Image.open(path) as img:
            graph = json.loads(img.info.get("prompt") or "{}")
            models = [n["inputs"]["lora_name"] for n in graph.values()
                      if isinstance(n, dict) and isinstance(n.get("inputs"), dict)
                      and isinstance(n["inputs"].get("lora_name"), str)]
            return {"width": img.width, "height": img.height, "loras": models}
    except Exception:
        return {}


def _resize(path, edge):
    with Image.open(path) as img:
        img.thumbnail((edge, edge), Image.Resampling.LANCZOS, reducing_gap=2.0)
        thumb = ImageOps.exif_transpose(img)
        buf = io.BytesIO()
        thumb.save(buf, "WEBP", quality=78 if edge == 256 else 92, method=2)
        return buf.getvalue()


_thumb = lru_cache(maxsize=128)(lambda p, t: _resize(p, 256))
_preview = lru_cache(maxsize=8)(lambda p, t: _resize(p, 1280))
_image_slots = asyncio.Semaphore(3)


async def handle_preview(request):
    root = Path(folder_paths.get_output_directory()).resolve()
    filename = request.query.get("filename", "")
    if not filename or Path(filename).name != filename:
        raise web.HTTPBadRequest()
    try:
        path = (root / request.query.get("subfolder", "") / filename).resolve(strict=True)
        if not path.is_relative_to(root) or path.suffix.lower() not in IMAGE_EXTS or not path.is_file():
            raise web.HTTPNotFound()
        size = request.query.get("size", "256")
        if size not in ("256", "1280"):
            raise web.HTTPBadRequest()
        stamp = path.stat().st_mtime_ns
        async with _image_slots:
            data = await asyncio.to_thread(_thumb if size == "256" else _preview, path, stamp)
        return web.Response(body=data, content_type="image/webp",
                            headers={"Cache-Control": "private, max-age=3600"})
    except (OSError, ValueError, RuntimeError):
        raise web.HTTPNotFound()


def _recent(limit):
    out_dir = Path(folder_paths.get_output_directory())
    items = []
    if out_dir.exists():
        for root, dirs, files in os.walk(out_dir):
            rel = Path(root).relative_to(out_dir)
            if len(rel.parts) >= 2:
                dirs[:] = []
            subfolder = "" if rel == Path(".") else rel.as_posix()
            for fname in files:
                if Path(fname).suffix.lower() not in IMAGE_EXTS:
                    continue
                fpath = Path(root) / fname
                try:
                    mtime = fpath.stat().st_mtime
                except OSError:
                    continue
                items.append({
                    "filename": fname,
                    "subfolder": subfolder,
                    "type": "output",
                    "mtime": mtime,
                })

    items.sort(key=lambda x: x["mtime"], reverse=True)
    recent = items[:limit]
    for item in recent:
        path = out_dir / item["subfolder"] / item["filename"]
        if not path.is_symlink():
            item.update(_image_info(path, item["mtime"]))
    return recent


async def handle_recent(request: web.Request) -> web.Response:
    try:
        limit = max(1, min(int(request.query.get("limit", "60")), 300))
    except ValueError:
        limit = 60
    items = await asyncio.to_thread(_recent, limit)
    return web.json_response({"images": items}, headers={"Cache-Control": "no-store"})


async def handle_status(request: web.Request) -> web.Response:
    target_pid = request.query.get("prompt_id", "").strip()
    pq = PromptServer.instance.prompt_queue
    q_running, q_pending = pq.get_current_queue()

    queue_pos = None
    if target_pid:
        for item in q_running:
            if len(item) >= 2 and item[1] == target_pid:
                queue_pos = 0
                break
        if queue_pos is None:
            for idx, item in enumerate(q_pending, start=1):
                if len(item) >= 2 and item[1] == target_pid:
                    queue_pos = idx
                    break

    prompt_done = False
    prompt_status = None
    prompt_images = []
    if target_pid:
        try:
            hist = pq.get_history(prompt_id=target_pid)
            if target_pid in hist:
                prompt_done = True
                entry = hist[target_pid]
                st = entry.get("status") or {}
                prompt_status = st.get("status_str") or ("success" if st.get("completed") else "done")
                outputs = entry.get("outputs") or {}
                for node_out in outputs.values():
                    if isinstance(node_out, dict) and node_out.get("images"):
                        for im in node_out["images"]:
                            prompt_images.append({
                                "filename": im.get("filename"),
                                "subfolder": im.get("subfolder", ""),
                                "type": im.get("type", "output"),
                            })
        except Exception:
            pass

    is_running = bool(_LIVE_STATE["running"] or len(q_running) > 0)
    elapsed_sec = round(time.time() - _LIVE_STATE["started_at"], 1) if (is_running and _LIVE_STATE["started_at"]) else 0.0

    resp = {
        "running": is_running,
        "queue_running": len(q_running),
        "queue_pending": len(q_pending),
        "prompt_id": _LIVE_STATE["prompt_id"],
        "phase": _LIVE_STATE["phase"],
        "stage_label": _LIVE_STATE["stage_label"],
        "step": _LIVE_STATE["step"],
        "max_steps": _LIVE_STATE["max_steps"],
        "percent": _LIVE_STATE["percent"],
        "elapsed_sec": elapsed_sec,
        "error": _LIVE_STATE["error"],
        "prompt_done": prompt_done,
        "prompt_status": prompt_status,
        "prompt_images": prompt_images,
        "queue_pos": queue_pos,
    }
    return web.json_response(resp, headers={"Cache-Control": "no-store"})


def _register_routes() -> None:
    _install_send_sync_hook()
    app = PromptServer.instance.app
    app.router.add_get("/studio", handle_studio_index)
    app.router.add_get("/studio/", handle_studio_index)
    app.router.add_get("/studio/assets/{filename}", handle_studio_asset)
    app.router.add_get("/studio/api/bootstrap", handle_bootstrap)
    app.router.add_get("/studio/api/preview", handle_preview)
    app.router.add_get("/studio/api/recent", handle_recent)
    app.router.add_get("/studio/api/status", handle_status)


_register_routes()
print("[ComfyUI-Desktop-Studio] Registered desktop studio routes at /studio")
