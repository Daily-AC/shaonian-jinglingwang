#!/usr/bin/env python3
"""
Reusable Rig2D Asset Packer, Optical Pivot Solver & 4-Panel QA Generator (`scripts/rig2d-pack.py`).

Usage:
  python3 scripts/rig2d-pack.py --spec path/to/rig_spec.json

Spec JSON format:
{
  "id": "hero_girl",
  "locomotion": "biped_human",
  "master": "/abs/path/to/girl_master_512.png",
  "outDir": "public/assets/v2/rigs/hero_girl",
  "qaOut": "/abs/path/to/girl_rig_qa.png",
  "stridePose": { "torso": 0.08, "leg_front": 0.36, "leg_back": -0.36, "arm_front": -0.36, "arm_back": 0.36 },
  "parts": [
    {
      "id": "head",
      "source": "/abs/path/to/girl_part_head.png",
      "parent": "torso",
      "zIndex": 6,
      "region": [0, 0, 512, 512],
      "pivotRule": { "axis": "y", "from": "torso", "band": [0.04, 0.16], "offset": [0, 2] },
      "spring": { "stiffness": 120, "damping": 13, "inertiaWeight": 0.14, "bounceWeight": 0.10, "maxRad": 0.14 }
    }
  ]
}
"""
import argparse
import json
import math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw


def verify_native_rgba(fp: Path) -> Image.Image:
    im = Image.open(fp)
    if im.mode != "RGBA":
        raise ValueError(f"{fp} must be native RGBA PNG, got {im.mode}")
    arr = np.asarray(im)
    zero_pct = float((arr[:, :, 3] == 0).mean() * 100.0)
    if zero_pct < 50.0:
        raise ValueError(f"{fp} lacks transparent exterior (alpha==0 only {zero_pct:.1f}%)")
    if im.size != (1024, 1024):
        im = im.resize((1024, 1024), Image.Resampling.LANCZOS)
    return im


def mask_region_1024(im: Image.Image, region: list[int]) -> Image.Image:
    x0, y0, x1, y1 = region
    arr = np.asarray(im).copy()
    mask = np.zeros((1024, 1024), dtype=bool)
    mask[max(0, y0 * 2) : min(1024, y1 * 2), max(0, x0 * 2) : min(1024, x1 * 2)] = True
    arr[~mask, 3] = 0
    return Image.fromarray(arr, mode="RGBA")


def crop_part_with_rect(im_1024: Image.Image, pad_512: int = 2) -> tuple[Image.Image, dict]:
    arr = np.asarray(im_1024)
    ys, xs = np.where(arr[:, :, 3] > 12)
    if len(xs) < 20:
        raise ValueError("Part region produced empty image")
    pad = pad_512 * 2
    x0 = (max(0, int(xs.min()) - pad) // 2) * 2
    y0 = (max(0, int(ys.min()) - pad) // 2) * 2
    x1 = min(1024, ((min(1024, int(xs.max()) + 1 + pad) + 1) // 2) * 2)
    y1 = min(1024, ((min(1024, int(ys.max()) + 1 + pad) + 1) // 2) * 2)
    cropped = im_1024.crop((x0, y0, x1, y1))
    rect = {"x": x0 // 2, "y": y0 // 2, "w": (x1 - x0) // 2, "h": (y1 - y0) // 2}
    return cropped, rect


def band_centroid(im_1024: Image.Image, axis: str, lo: float, hi: float) -> tuple[float, float]:
    arr = np.asarray(im_1024)
    ys, xs = np.where(arr[:, :, 3] > 24)
    if axis == "x":
        mn, mx = int(xs.min()), int(xs.max())
        span = max(1, mx - mn)
        sel = (xs >= mn + span * lo) & (xs <= mn + span * hi)
    else:
        mn, mx = int(ys.min()), int(ys.max())
        span = max(1, mx - mn)
        sel = (ys >= mn + span * lo) & (ys <= mn + span * hi)
    if sel.sum() < 5:
        return float(xs.mean()) / 2.0, float(ys.mean()) / 2.0
    return float(xs[sel].mean()) / 2.0, float(ys[sel].mean()) / 2.0


def render_preview(
    items: list[tuple[dict, Image.Image]],
    bg: tuple[int, int, int],
    angles: dict[str, float] | None = None,
    draw_bones: bool = False,
) -> Image.Image:
    canvas = Image.new("RGBA", (512, 512), (*bg, 255))
    pose = angles or {}
    by_id = {sp["id"]: sp for sp, _ in items}
    wpos: dict[str, tuple[float, float]] = {}
    wrot: dict[str, float] = {}
    done: set[str] = set()

    def solve(pid: str) -> None:
        if pid in done:
            return
        sp = by_id[pid]
        parent = sp["parent"]
        if parent and parent in by_id:
            solve(parent)
            px, py = wpos[parent]
            pr = wrot[parent]
            dx = sp["pivot"]["x"] - by_id[parent]["pivot"]["x"]
            dy = sp["pivot"]["y"] - by_id[parent]["pivot"]["y"]
            c, s = math.cos(pr), math.sin(pr)
            wpos[pid] = (px + dx * c - dy * s, py + dx * s + dy * c)
            wrot[pid] = pr + pose.get(pid, 0.0)
        else:
            wpos[pid] = (sp["pivot"]["x"], sp["pivot"]["y"])
            wrot[pid] = pose.get(pid, 0.0)
        done.add(pid)

    for sp, _ in items:
        solve(sp["id"])

    for sp, img1024 in sorted(items, key=lambda x: x[0]["zIndex"]):
        pid = sp["id"]
        r = sp["rect"]
        part512 = img1024.resize((r["w"], r["h"]), Image.Resampling.LANCZOS)
        wx, wy = wpos[pid]
        layer = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
        layer.paste(part512, (int(round(wx - (sp["pivot"]["x"] - r["x"]))), int(round(wy - (sp["pivot"]["y"] - r["y"])))), part512)
        deg = -math.degrees(wrot[pid])
        if abs(deg) > 0.01:
            layer = layer.rotate(deg, resample=Image.Resampling.BICUBIC, center=(wx, wy))
        canvas = Image.alpha_composite(canvas, layer)

    if draw_bones:
        draw = ImageDraw.Draw(canvas)
        for sp, _ in items:
            wx, wy = wpos[sp["id"]]
            parent = sp["parent"]
            if parent and parent in wpos:
                draw.line([wpos[parent], (wx, wy)], fill=(80, 240, 255, 220), width=2)
            draw.ellipse([wx - 5, wy - 5, wx + 5, wy + 5], fill=(255, 230, 60, 255), outline=(20, 30, 50, 255), width=2)

    return canvas.convert("RGB")


def main() -> None:
    parser = argparse.ArgumentParser(description="Pack Nano Banana 3 native-RGBA Rig2D assets & QA sheet.")
    parser.add_argument("--spec", required=True, help="Path to rig_spec.json")
    args = parser.parse_args()

    spec_path = Path(args.spec).resolve()
    cfg = json.loads(spec_path.read_text(encoding="utf-8"))
    rig_id = cfg["id"]
    out_dir = Path(cfg["outDir"])
    if not out_dir.is_absolute():
        out_dir = Path.cwd() / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    master = Image.open(cfg["master"]).convert("RGBA")
    source_cache: dict[str, Image.Image] = {}
    masked_by_id: dict[str, Image.Image] = {}

    for p in cfg["parts"]:
        src_key = p["source"]
        if src_key not in source_cache:
            source_cache[src_key] = verify_native_rgba(Path(src_key))
        region = p.get("region", [0, 0, 512, 512])
        masked_by_id[p["id"]] = mask_region_1024(source_cache[src_key], region)

    part_specs = []
    preview_items = []
    for p in cfg["parts"]:
        pid = p["id"]
        im_part = masked_by_id[pid]
        cropped, rect = crop_part_with_rect(im_part, pad_512=2)
        cropped.save(out_dir / f"{pid}.png", optimize=True)

        if "pivot" in p:
            px, py = float(p["pivot"]["x"]), float(p["pivot"]["y"])
        else:
            rule = p.get("pivotRule", {"axis": "y", "band": [0.05, 0.18]})
            ref_im = masked_by_id[rule["from"]] if "from" in rule else im_part
            px, py = band_centroid(ref_im, rule.get("axis", "y"), rule["band"][0], rule["band"][1])
            off = rule.get("offset", [0, 0])
            px += off[0]
            py += off[1]

        entry = {
            "id": pid,
            "path": f"./assets/v2/rigs/{rig_id}/{pid}.png",
            "parent": p.get("parent"),
            "zIndex": p["zIndex"],
            "rect": rect,
            "pivot": {"x": round(px, 1), "y": round(py, 1)},
        }
        if "meshWave" in p:
            entry["meshWave"] = p["meshWave"]
        if "spring" in p:
            entry["spring"] = p["spring"]
        part_specs.append(entry)
        preview_items.append((entry, cropped))
        print(f"{rig_id}/{pid:12s}: img={cropped.size} rect={rect} pivot=({px:.1f},{py:.1f})")

    ma = np.asarray(master)
    ys, xs = np.where(ma[:, :, 3] > 24)
    y_bot = int(ys.max())
    f_xs = xs[ys >= y_bot - 18]
    manifest = {
        "id": rig_id,
        "masterSize": 512,
        "feet": {"x": round(float(np.median(f_xs)), 1), "y": float(y_bot + 1)},
        "visibleHeight": int(y_bot - int(ys.min()) + 1),
        "groundContactWidth": round(float(int(f_xs.max()) - int(f_xs.min()) + 1) / 512.0, 4),
        "locomotion": cfg.get("locomotion", "biped_human"),
        "parts": part_specs,
    }
    (out_dir / "rig.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_dir / 'rig.json'}")

    if "qaOut" in cfg:
        bg = (40, 58, 90)
        qa = Image.new("RGB", (512 * 4 + 40, 512 + 44), (18, 28, 48))
        draw = ImageDraw.Draw(qa)
        panels = [
            ("Original Master", Image.alpha_composite(Image.new("RGBA", (512, 512), (*bg, 255)), master).convert("RGB")),
            ("Rig2D Neutral", render_preview(preview_items, bg, None, False)),
            ("FK Skeleton & Pivots", render_preview(preview_items, bg, None, True)),
            ("Mid-Stride Check", render_preview(preview_items, bg, cfg.get("stridePose"), False)),
        ]
        for idx, (title, im) in enumerate(panels):
            x0 = 8 + idx * 520
            qa.paste(im, (x0, 32))
            draw.text((x0 + 8, 10), f"{rig_id} · {title}", fill=(255, 240, 170))
        qa.save(cfg["qaOut"])
        print(f"Saved QA sheet: {cfg['qaOut']}")


if __name__ == "__main__":
    main()
