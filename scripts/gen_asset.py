#!/usr/bin/env python3
"""Unified asset generator + post-processor for 《少年精灵王 · 重逢版》.

Modes:
  bg     -> 1280x746 (exact 960:560 aspect) crisp JPG background (default provider: mox)
  sprite -> 440x440 bottom-anchored true-RGBA transparent PNG (default provider: cpa)
  npc    -> 320x320 bottom-anchored true-RGBA transparent PNG (default provider: cpa)
  raw    -> Keep full 16:9 PNG (for H3 video first-frame input!)
"""
import argparse, json, os, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image
import numpy as np

SKILL_DIR = Path.home() / ".agents/skills/generate-image"
OUT_TMP = Path("/tmp/snjlw_gen")
OUT_TMP.mkdir(parents=True, exist_ok=True)


def run_gen(prompt: str, provider: str, ratio: str, ref: str | None, transparent: bool, model: str | None = None) -> Path:
    cmd = ["uv", "run", "generate-image", prompt, "-p", provider, "-r", ratio, "-o", str(OUT_TMP), "--json", "--no-metadata"]
    if ref:
        cmd += ["--ref", str(Path(ref).resolve())]
    if transparent:
        cmd += ["--background", "transparent"]
    if model:
        cmd += ["-m", model]
    proc = subprocess.run(cmd, cwd=str(SKILL_DIR), capture_output=True, text=True, timeout=240)
    if proc.returncode != 0:
        raise RuntimeError(f"generate-image failed (rc={proc.returncode}):\nSTDOUT:{proc.stdout}\nSTDERR:{proc.stderr}")
    # Parse last JSON object from stdout
    text = proc.stdout.strip()
    start = text.rfind("{")
    data = json.loads(text[start:])
    if not data.get("ok"):
        raise RuntimeError(f"generate-image error json: {data}")
    return Path(data["path"])


def key_out_border_bg(im: Image.Image, tol: int = 38) -> Image.Image:
    """Flood-fill corner-connected solid/near-solid background to alpha=0 as fallback if model returns opaque RGB."""
    arr = np.array(im.convert("RGBA"))
    h, w, _ = arr.shape
    # Sample 4 corners
    corners = np.array([arr[2, 2, :3], arr[2, w - 3, :3], arr[h - 3, 2, :3], arr[h - 3, w - 3, :3]], dtype=np.float32)
    bg = np.median(corners, axis=0)
    diff = np.linalg.norm(arr[:, :, :3].astype(np.float32) - bg, axis=2)
    candidate = diff < tol
    # Flood fill from edges
    visited = np.zeros((h, w), dtype=bool)
    stack = []
    for x in range(w):
        if candidate[0, x]:
            stack.append((0, x)); visited[0, x] = True
        if candidate[h - 1, x]:
            stack.append((h - 1, x)); visited[h - 1, x] = True
    for y in range(h):
        if candidate[y, 0] and not visited[y, 0]:
            stack.append((y, 0)); visited[y, 0] = True
        if candidate[y, w - 1] and not visited[y, w - 1]:
            stack.append((y, w - 1)); visited[y, w - 1] = True
    while stack:
        cy, cx = stack.pop()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and candidate[ny, nx]:
                visited[ny, nx] = True
                stack.append((ny, nx))
    arr[visited, 3] = 0
    # Soft feather 1px fringe
    return Image.fromarray(arr, "RGBA")


def clean_alpha_rgba(im: Image.Image, out_path: Path, max_dim: int, anchor_bottom: bool = True) -> dict:
    im = im.convert("RGBA")
    arr = np.array(im)
    alpha = arr[:, :, 3]
    zero_pct = float(np.mean(alpha < 16)) * 100.0
    used_fallback = False
    if zero_pct < 12.0:
        im = key_out_border_bg(im, tol=42)
        arr = np.array(im)
        alpha = arr[:, :, 3]
        zero_pct = float(np.mean(alpha < 16)) * 100.0
        used_fallback = True
    # Remove tiny faint noise alpha <= 10
    arr[arr[:, :, 3] <= 10, 3] = 0
    # Boost alpha 250..254 -> 255 (cpa flare returns max 254)
    arr[arr[:, :, 3] >= 250, 3] = 255
    im = Image.fromarray(arr, "RGBA")
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    w, h = im.size
    side = max(w, h)
    pad = max(8, int(side * 0.06))
    canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (0, 0, 0, 0))
    x = (canvas.width - w) // 2
    y = (canvas.height - pad - h) if anchor_bottom else (canvas.height - h) // 2
    canvas.paste(im, (x, y), im)
    canvas = canvas.resize((max_dim, max_dim), Image.Resampling.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, "PNG", optimize=True)
    final_arr = np.array(canvas)
    final_zero = float(np.mean(final_arr[:, :, 3] < 16)) * 100.0
    return {
        "ok": True,
        "path": str(out_path),
        "size": [max_dim, max_dim],
        "bytes": out_path.stat().st_size,
        "alpha_zero_pct": round(final_zero, 1),
        "fallback_keyout": used_fallback,
    }


def crop_exact_bg(im: Image.Image, out_path: Path, target_w: int = 1280, target_h: int = 746, keep_png: bool = False) -> dict:
    im = im.convert("RGB")
    w, h = im.size
    target_ratio = target_w / target_h
    cur_ratio = w / h
    if cur_ratio > target_ratio:
        nw = int(h * target_ratio)
        left = (w - nw) // 2
        im = im.crop((left, 0, left + nw, h))
    else:
        nh = int(w / target_ratio)
        top = (h - nh) // 2
        im = im.crop((0, top, w, top + nh))
    im = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if keep_png or out_path.suffix.lower() == ".png":
        im.save(out_path, "PNG", optimize=True)
    else:
        im.save(out_path, "JPEG", quality=90, optimize=True)
    return {"ok": True, "path": str(out_path), "size": [target_w, target_h], "bytes": out_path.stat().st_size}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["bg", "sprite", "npc", "raw"])
    ap.add_argument("out", help="Output file path")
    ap.add_argument("prompt", help="Prompt text")
    ap.add_argument("--ref", default=None)
    ap.add_argument("--provider", default=None)
    ap.add_argument("--model", default=None)
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--flip", action="store_true", help="Flip horizontally so sprite faces right")
    args = ap.parse_args()

    out_path = Path(args.out)
    if args.skip_existing and out_path.exists() and out_path.stat().st_size > 2000:
        print(json.dumps({"ok": True, "skipped": True, "path": str(out_path)}))
        return

    if args.mode in ("bg", "raw"):
        prov = args.provider or "mox"
        model = args.model or ("gpt-image-2.6-flare" if prov in ("mox", "cpa") else None)
        raw_path = run_gen(args.prompt, prov, "16:9", args.ref, transparent=False, model=model)
        im = Image.open(raw_path)
        if args.mode == "raw":
            res = crop_exact_bg(im, out_path, 1344, 768, keep_png=True)
        else:
            res = crop_exact_bg(im, out_path, 1280, 746, keep_png=False)
    else:
        prov = args.provider or "cpa"
        model = args.model or ("gpt-image-2.6-flare" if prov in ("mox", "cpa") else None)
        # Pad non-square ref to square so cpa returns 1:1
        ref_to_use = args.ref
        tmp_ref = None
        if ref_to_use:
            rim = Image.open(ref_to_use)
            if rim.width != rim.height:
                side = max(rim.width, rim.height)
                sq = Image.new("RGB", (side, side), rim.convert("RGB").getpixel((2, 2)))
                sq.paste(rim.convert("RGB"), ((side - rim.width)//2, (side - rim.height)//2))
                tmp_ref = OUT_TMP / f"pad_{Path(ref_to_use).stem}_{os.getpid()}.png"
                sq.save(tmp_ref)
                ref_to_use = str(tmp_ref)
        try:
            raw_path = run_gen(args.prompt, prov, "1:1", ref_to_use, transparent=(prov == "cpa"), model=model)
        except Exception as e:
            # Fallback to mox with pure white/chroma background if cpa transiently fails
            if prov == "cpa":
                print(f"[warn] cpa failed ({e}), falling back to mox solid bg", file=sys.stderr)
                fb_prompt = args.prompt + " Isolated on a completely plain solid pure bright magenta background (#FF00FF), zero gradients, zero ground shadow."
                raw_path = run_gen(fb_prompt, "mox", "1:1", ref_to_use, transparent=False, model="gpt-image-2.6-flare")
            else:
                raise
        finally:
            if tmp_ref and tmp_ref.exists():
                tmp_ref.unlink(missing_ok=True)
        im = Image.open(raw_path)
        if args.flip:
            im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        dim = 440 if args.mode == "sprite" else 320
        res = clean_alpha_rgba(im, out_path, dim, anchor_bottom=True)
    # Remove temp raw file to save space
    try:
        raw_path.unlink(missing_ok=True)
    except Exception:
        pass
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
