#!/usr/bin/env python3
"""
Offline optical alignment scanner for 《少年精灵王》 V2 asset pipeline (Phase 0.2).

Scans all transparent PNGs under `public/assets/sprites/` and `public/assets/npcs/`
to compute mathematically grounded, visually verified optical anchors:
  - `bbox`: solid pixel bounding box (ignoring isolated 1-2px halo dust)
  - `opticalCenter`: density-weighted core centroid (biases onto torso/head, resists long tails/wings)
  - `feetAnchor`: lowest solid ground plane + horizontal centroid of bottom 16% contact band
  - `groundContactWidth`: normalized width of feet/contact band for proportional shadow sizing
  - `visibleHeightRatio` & `visibleWidthRatio`: for consistent visual scale normalization

Outputs:
  - `src/v2/data/spriteAnchors.json`
  - Optional QA contact sheet (`--qa-sheet <path>`) showing 20 diverse sprites with overlaid
    bbox (cyan), feetAnchor + contact width (lime), and opticalCenter crosshair (gold/red).
"""

import argparse
import json
import math
import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ALPHA_SOLID = 40
CORE_BLUR_RADIUS = 10


def analyze_png(path: Path) -> dict:
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    alpha = im.getchannel("A")

    # Binary solid mask (ignore very faint antialias halo < ALPHA_SOLID)
    solid_mask = alpha.point(lambda a: 255 if a >= ALPHA_SOLID else 0)
    # Remove isolated 1-pixel alpha noise via 3x3 median/min-max if non-empty
    clean_mask = solid_mask.filter(ImageFilter.MedianFilter(size=3))
    bbox = clean_mask.getbbox() or solid_mask.getbbox()
    if not bbox:
        return {
            "width": w,
            "height": h,
            "bbox": {"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0},
            "opticalCenter": {"x": 0.5, "y": 0.5},
            "feetAnchor": {"x": 0.5, "y": 0.92},
            "headAnchor": {"x": 0.5, "y": 0.05},
            "groundContactWidth": 0.4,
            "visibleHeightRatio": 1.0,
            "visibleWidthRatio": 1.0,
        }

    x0, y0, x1, y1 = bbox
    bw = max(1, x1 - x0)
    bh = max(1, y1 - y0)

    # Local density map: blur the solid mask so thick torso/head pixels get much higher weight
    # than thin wisps, flames, tails, antennae, or wingtips!
    radius = max(4, min(24, int(round(min(bw, bh) * 0.075))))
    density = clean_mask.filter(ImageFilter.BoxBlur(radius))

    # Downsample to <= 128px grid for fast, exact, noise-free moment calculation
    sample_w = min(w, 128)
    sample_h = max(1, int(round(h * (sample_w / w))))
    m_small = clean_mask.resize((sample_w, sample_h), Image.Resampling.BILINEAR)
    d_small = density.resize((sample_w, sample_h), Image.Resampling.BILINEAR)
    m_px = m_small.load()
    d_px = d_small.load()

    sum_w = 0.0
    sum_wx = 0.0
    sum_wy = 0.0
    for sy in range(sample_h):
        for sx in range(sample_w):
            mv = m_px[sx, sy]
            if mv < 96:
                continue
            # Cubic density weight strongly concentrates optical center on the torso core
            dv = d_px[sx, sy] / 255.0
            weight = (mv / 255.0) * (0.08 + dv * dv * dv)
            sum_w += weight
            sum_wx += weight * ((sx + 0.5) / sample_w)
            sum_wy += weight * ((sy + 0.5) / sample_h)

    if sum_w > 0:
        opt_x = sum_wx / sum_w
        opt_y = sum_wy / sum_w
    else:
        opt_x = (x0 + x1) / (2.0 * w)
        opt_y = (y0 + y1) / (2.0 * h)

    # Feet contact band: bottom 12% of visible bbox height (tight sole band trims drooping tails)
    band_top_px = max(y0, int(math.floor(y1 - bh * 0.12)))
    band_crop = clean_mask.crop((x0, band_top_px, x1, y1))
    band_dens = density.crop((x0, band_top_px, x1, y1))
    b_w, b_h = band_crop.size
    b_px = band_crop.load()
    bd_px = band_dens.load()

    feet_xs = []
    feet_sum_w = 0.0
    feet_sum_x = 0.0
    col_weights = [0.0] * b_w
    for by in range(b_h):
        row_w = 0.4 + 0.6 * ((by + 1) / max(1, b_h))
        for bx in range(b_w):
            if b_px[bx, by] >= 128:
                # Local thickness weight suppresses thin tail/feather tips touching the bottom line
                dw = bd_px[bx, by] / 255.0
                pw = row_w * (0.15 + dw * dw)
                feet_sum_w += pw
                feet_sum_x += pw * (x0 + bx + 0.5)
                col_weights[bx] += pw
                feet_xs.append(x0 + bx + 0.5)

    # Compute trimmed horizontal span (8th..92nd percentile of density-weighted foot columns)
    if feet_sum_w > 0:
        raw_feet_x = (feet_sum_x / feet_sum_w) / w
        cum = 0.0
        p_lo = x0
        p_hi = x1
        lo_found = False
        for bx, cw in enumerate(col_weights):
            cum += cw
            if not lo_found and cum >= feet_sum_w * 0.08:
                p_lo = x0 + bx
                lo_found = True
            if cum >= feet_sum_w * 0.92:
                p_hi = x0 + bx
                break
        contact_w = max(0.14, (p_hi - p_lo + 1) / w)

        # Flying / tail-dipper detector: if dense contact area is sparse or far offset from torso core,
        # blend feet_x smoothly under optical torso X (fixes flying dragons like xialulu whose tail dips lower than body)
        band_area = max(1.0, bw * max(1, b_h))
        fill_density = len(feet_xs) / band_area
        offset_from_core = abs(raw_feet_x - opt_x)
        if fill_density < 0.16 or (offset_from_core > 0.09 and fill_density < 0.30):
            # Sparse tail-tip / flying claw contact: anchor shadow beneath torso core
            trust = max(0.18, min(0.55, fill_density / 0.32))
            feet_x = trust * raw_feet_x + (1.0 - trust) * opt_x
            contact_w = max(contact_w, (bw / w) * 0.38)
        else:
            feet_x = 0.78 * raw_feet_x + 0.22 * opt_x
    else:
        feet_x = opt_x
        contact_w = max(0.18, (bw / w) * 0.5)

    feet_y = y1 / h

    # Head optical anchor: density-weighted horizontal centroid of top 38% of visible bbox height
    # Cubic density weight locks tightly onto skull/face mass and resists side ponytails, ears or raised arms!
    head_bot_px = min(y1, max(y0 + 1, int(math.ceil(y0 + bh * 0.38))))
    head_crop = clean_mask.crop((x0, y0, x1, head_bot_px))
    head_dens = density.crop((x0, y0, x1, head_bot_px))
    hw, hh = head_crop.size
    h_px = head_crop.load()
    hd_px = head_dens.load()
    head_sum_w = 0.0
    head_sum_x = 0.0
    for hy in range(hh):
        for hx in range(hw):
            if h_px[hx, hy] >= 128:
                dw = hd_px[hx, hy] / 255.0
                pw = 0.05 + dw * dw * dw
                head_sum_w += pw
                head_sum_x += pw * (x0 + hx + 0.5)
    head_x = (head_sum_x / head_sum_w) / w if head_sum_w > 0 else opt_x
    head_top_y = y0 / h

    return {
        "width": w,
        "height": h,
        "bbox": {
            "x": round(x0 / w, 4),
            "y": round(y0 / h, 4),
            "w": round(bw / w, 4),
            "h": round(bh / h, 4),
        },
        "opticalCenter": {
            "x": round(opt_x, 4),
            "y": round(opt_y, 4),
        },
        "feetAnchor": {
            "x": round(feet_x, 4),
            "y": round(feet_y, 4),
        },
        "headAnchor": {
            "x": round(head_x, 4),
            "y": round(head_top_y, 4),
        },
        "groundContactWidth": round(min(0.92, contact_w), 4),
        "visibleHeightRatio": round(bh / h, 4),
        "visibleWidthRatio": round(bw / w, 4),
    }


def render_qa_sheet(root: Path, anchors: dict, out_path: Path) -> None:
    preferred = [
        "./assets/sprites/huoxintu.png",
        "./assets/sprites/huobaotu.png",
        "./assets/sprites/huobaotu_shiny.png",
        "./assets/sprites/yanjingtu.png",
        "./assets/sprites/youyalu.png",
        "./assets/sprites/huaguanlu.png",
        "./assets/sprites/caojingshou.png",
        "./assets/sprites/boboxiong.png",
        "./assets/sprites/shuijingxiong.png",
        "./assets/sprites/xialulu.png",
        "./assets/sprites/mianmianqiu.png",
        "./assets/sprites/bobo.png",
        "./assets/sprites/nuanyingwu.png",
        "./assets/sprites/feifeiwang.png",
        "./assets/sprites/mandouxiongmao.png",
        "./assets/sprites/zhenyagusi.png",
        "./assets/sprites/ailuosi.png",
        "./assets/sprites/xiaoshun.png",
        "./assets/npcs/xiaowu.png",
        "./assets/npcs/costumes/boy_knight.png",
    ]
    picks = [p for p in preferred if p in anchors]
    if len(picks) < 20:
        for k in sorted(anchors.keys()):
            if k not in picks:
                picks.append(k)
            if len(picks) >= 20:
                break

    cols, rows = 5, 4
    cell_w, cell_h = 240, 240
    header_h = 42
    sheet = Image.new("RGBA", (cols * cell_w, rows * cell_h + header_h), (18, 22, 32, 255))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle([0, 0, sheet.width, header_h], fill=(28, 34, 48, 255))
    draw.text(
        (14, 13),
        "V2 Optical Anchor QA (20 Diverse Sprites)  |  Cyan: BBox   Gold/Red: OpticalCenter   Lime: FeetAnchor & Ground Shadow",
        fill=(242, 236, 218, 255),
    )

    for idx, key in enumerate(picks[:20]):
        col = idx % cols
        row = idx // cols
        cx0 = col * cell_w
        cy0 = header_h + row * cell_h
        draw.rectangle([cx0 + 4, cy0 + 4, cx0 + cell_w - 4, cy0 + cell_h - 4], fill=(28, 34, 46, 255), outline=(66, 78, 102, 255), width=1)

        rel = key.lstrip("./")
        im_path = root / "public" / rel
        meta = anchors[key]
        im = Image.open(im_path).convert("RGBA")

        pad = 22
        max_side = cell_w - pad * 2
        scale = min(max_side / im.width, (cell_h - 46) / im.height)
        dw = max(1, int(round(im.width * scale)))
        dh = max(1, int(round(im.height * scale)))
        resized = im.resize((dw, dh), Image.Resampling.LANCZOS)

        ox = cx0 + (cell_w - dw) // 2
        oy = cy0 + 28 + ((cell_h - 46) - dh) // 2

        # Draw ground shadow ellipse at feetAnchor
        fx = ox + meta["feetAnchor"]["x"] * dw
        fy = oy + meta["feetAnchor"]["y"] * dh
        rx = max(12, meta["groundContactWidth"] * dw * 0.55)
        ry = max(5, rx * 0.24)
        draw.ellipse([fx - rx, fy - ry, fx + rx, fy + ry], fill=(10, 14, 22, 165), outline=(74, 222, 128, 220), width=2)

        # Paste sprite
        sheet.alpha_composite(resized, (ox, oy))

        # Overlay bbox (cyan)
        bx0 = ox + meta["bbox"]["x"] * dw
        by0 = oy + meta["bbox"]["y"] * dh
        bx1 = bx0 + meta["bbox"]["w"] * dw
        by1 = by0 + meta["bbox"]["h"] * dh
        draw.rectangle([bx0, by0, bx1, by1], outline=(56, 189, 248, 180), width=1)

        # Overlay feetAnchor dot (lime)
        draw.ellipse([fx - 4, fy - 4, fx + 4, fy + 4], fill=(74, 222, 128, 255), outline=(10, 20, 12, 255), width=1)

        # Overlay opticalCenter crosshair (red/gold)
        px = ox + meta["opticalCenter"]["x"] * dw
        py = oy + meta["opticalCenter"]["y"] * dh
        draw.line([px - 10, py, px + 10, py], fill=(250, 204, 21, 255), width=2)
        draw.line([px, py - 10, px, py + 10], fill=(250, 204, 21, 255), width=2)
        draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=(239, 68, 68, 255), outline=(255, 255, 255, 255), width=1)

        # Label
        stem = Path(rel).name
        draw.text((cx0 + 10, cy0 + 8), f"{stem}  f=({meta['feetAnchor']['x']:.2f},{meta['feetAnchor']['y']:.2f})", fill=(224, 232, 248, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(out_path, quality=92)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=".", help="Repo root directory")
    parser.add_argument("--out", default="src/v2/data/spriteAnchors.json")
    parser.add_argument("--qa-sheet", default="")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    targets = []
    for sub in ("public/assets/sprites", "public/assets/npcs", "public/assets/v2/overworld"):
        base = root / sub
        if not base.exists():
            continue
        for p in sorted(base.rglob("*.png")):
            if p.name.startswith("._"):
                continue
            if sub == "public/assets/v2/overworld" and not (
                p.name.startswith("hero_") or p.name.startswith("npc_")
            ):
                continue
            rel = "./" + p.relative_to(root / "public").as_posix()
            targets.append((rel, p))

    anchors = {}
    for rel, p in targets:
        anchors[rel] = analyze_png(p)

    out_file = root / args.out
    out_file.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": 1,
        "count": len(anchors),
        "anchors": anchors,
    }
    out_file.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"GENERATED {len(anchors)} optical anchors -> {out_file}")

    if args.qa_sheet:
        qa_path = Path(args.qa_sheet).resolve()
        render_qa_sheet(root, anchors, qa_path)
        print(f"RENDERED QA contact sheet -> {qa_path}")


if __name__ == "__main__":
    main()
