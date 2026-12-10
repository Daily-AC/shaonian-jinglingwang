#!/usr/bin/env python3
"""
PSD-to-Code Asset & Coordinate Manifest Extractor for 《少年精灵王》 Splash Screen.

Reads either:
  - A multi-layer `.psd` file (requires `psd-tools`), OR
  - A directory of pixel-aligned layer PNGs (`layer_01_background.png` .. `layer_06_bottom_ui.png`).

Outputs:
  1. Tight-bbox optimized media assets under `public/assets/ui/splash_2013/`
  2. Exact coordinate manifest `src/data/splashPsdManifest.ts` (pixel bbox + CSS % rect)
  3. Clean separation of `L6_Bottom_UI` into:
     - `l6_dock_base.png` (unbroken bronze mechanical bar + hexagonal pedestal + electric halo + notice bar)
     - 5 independent interactive RGBA sprites (`l6_btn_start`, `l6_btn_fav`, `l6_btn_desktop`,
       `l6_btn_register`, `l6_btn_parents`) with mathematically unmixed glass bubbles over the bar.
"""

from __future__ import annotations

import argparse
import os
from collections import deque
from pathlib import Path
from typing import Dict, Tuple

import numpy as np
from PIL import Image, ImageDraw


LAYER_FILES = {
    "l1_background": ("L1_Background", "layer_01_background.png"),
    "l2_side_elves": ("L2_Side_Elves", "layer_02_side_elves.png"),
    "l3_hero_cast": ("L3_Hero_Cast", "layer_03_hero_cast.png"),
    "l4_game_logo": ("L4_Game_Logo", "layer_04_game_logo.png"),
    "l5_promo_title": ("L5_Promo_Title", "layer_05_promo_title.png"),
    "l6_bottom_ui": ("L6_Bottom_UI", "layer_06_bottom_ui.png"),
}


def load_layers(layers_dir: Path | None, psd_path: Path | None) -> Dict[str, Image.Image]:
    if psd_path is not None:
        from psd_tools import PSDImage  # type: ignore

        psd = PSDImage.open(str(psd_path))
        by_name: Dict[str, Image.Image] = {}
        w, h = psd.size
        for layer in psd:
            canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            comp = layer.composite()
            if comp is not None:
                canvas.alpha_composite(comp.convert("RGBA"), (layer.left, layer.top))
            by_name[layer.name] = canvas
        result: Dict[str, Image.Image] = {}
        for key, (psd_name, _) in LAYER_FILES.items():
            if psd_name not in by_name:
                raise KeyError(f"Missing PSD layer: {psd_name}")
            result[key] = by_name[psd_name]
        return result

    assert layers_dir is not None
    result = {}
    for key, (_, filename) in LAYER_FILES.items():
        p = layers_dir / filename
        if not p.exists():
            raise FileNotFoundError(f"Missing layer PNG: {p}")
        result[key] = Image.open(p).convert("RGBA")
    return result


def crop_tight(img: Image.Image, alpha_threshold: int = 2) -> Tuple[Image.Image, Tuple[int, int, int, int]]:
    arr = np.array(img)
    mask = arr[:, :, 3] > alpha_threshold
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return img, (0, 0, img.width, img.height)
    x0, y0 = int(xs.min()), int(ys.min())
    x1, y1 = int(xs.max()) + 1, int(ys.max()) + 1
    return img.crop((x0, y0, x1, y1)), (x0, y0, x1, y1)


def split_bottom_ui(im6: Image.Image) -> Tuple[Image.Image, Dict[str, Tuple[Image.Image, Tuple[int, int, int, int]]]]:
    """
    Separate `L6_Bottom_UI` into an unbroken dock base + 5 interactive RGBA sprites.
    - 4 side soap-bubble buttons have their semi-transparent white glass bubble cleanly
      unmixed from the uniform horizontal bronze dock bar profile, so hovering/lifting
      a button never drags horizontal bar pixels with it.
    - Center '开始 START' Pokéball orb is cleanly cut along its outer dark bevel rim,
      while the dock base retains the glowing hexagonal socket & electric halo behind it.
    """
    arr = np.array(im6).astype(np.float32)
    h, w, _ = arr.shape

    bar_l = np.median(arr[:, 286:312, :], axis=1)
    bar_r = np.median(arr[:, 1042:1068, :], axis=1)

    # 1. Fit exact Start Orb outer circular rim
    cx_init, cy_init = 672.0, 567.0
    rim_pts = []
    for deg in range(0, 360, 5):
        rad = np.deg2rad(deg)
        best_r = None
        for dist in np.arange(110.0, 124.0, 0.25):
            x = int(round(cx_init + np.cos(rad) * dist))
            y = int(round(cy_init + np.sin(rad) * dist))
            r, g, b, a = arr[y, x]
            lum = 0.299 * r + 0.587 * g + 0.114 * b
            if lum < 120 and a > 220:
                best_r = dist
            elif best_r is not None and lum > 155:
                break
        if best_r is not None and 113.0 <= best_r <= 122.0:
            rim_pts.append((cx_init + np.cos(rad) * best_r, cy_init + np.sin(rad) * best_r))

    rim_arr = np.array(rim_pts)
    mat_a = np.column_stack([2 * rim_arr[:, 0], 2 * rim_arr[:, 1], np.ones(len(rim_arr))])
    vec_b = rim_arr[:, 0] ** 2 + rim_arr[:, 1] ** 2
    sol, *_ = np.linalg.lstsq(mat_a, vec_b, rcond=None)
    cx, cy = float(sol[0]), float(sol[1])
    dists = np.sqrt((rim_arr[:, 0] - cx) ** 2 + (rim_arr[:, 1] - cy) ** 2)
    r_orb = float(np.percentile(dists, 95)) + 1.2

    sx0, sy0, sx1, sy1 = 544, 438, 800, 696
    orb_sub = arr[sy0:sy1, sx0:sx1, :].copy()
    oy, ox = np.mgrid[sy0:sy1, sx0:sx1]
    dist_orb = np.sqrt((ox - cx) ** 2 + (oy - cy) ** 2)
    orb_mask = np.clip((r_orb - dist_orb) / 1.5, 0.0, 1.0)
    orb_rgba = orb_sub.copy()
    orb_rgba[:, :, 3] = orb_sub[:, :, 3] * orb_mask
    orb_full = Image.fromarray(np.clip(orb_rgba, 0, 255).astype(np.uint8), "RGBA")
    orb_tight, (ox0, oy0, ox1, oy1) = crop_tight(orb_full)
    widgets: Dict[str, Tuple[Image.Image, Tuple[int, int, int, int]]] = {
        "start": (orb_tight, (sx0 + ox0, sy0 + oy0, sx0 + ox1, sy0 + oy1)),
    }

    # 2. Extract 4 soap-bubble buttons + restore clean bronze dock bar
    btn_specs = [
        ("fav", 115, 285, 554, 720, bar_l, 199.0, 622.0),
        ("desktop", 310, 480, 554, 720, bar_l, 394.5, 622.0),
        ("register", 872, 1042, 554, 720, bar_r, 956.5, 622.0),
        ("parents", 1068, 1238, 554, 720, bar_r, 1152.5, 622.0),
    ]

    dock_base = arr.copy()
    w_col = np.array([255.0, 255.0, 248.0], dtype=np.float32)

    for name, x0, x1, y0, y1, bar, bcx, bcy in btn_specs:
        bw, bh = x1 - x0, y1 - y0
        sub = arr[y0:y1, x0:x1, :].copy()
        bg = np.repeat(bar[y0:y1, None, :], bw, axis=1)
        dock_base[y0:y1, x0:x1, :] = bg

        yy, xx = np.mgrid[y0:y1, x0:x1]

        # (A) Plaque hexagonal mask (4x supersampled AA)
        plaque_core = (yy >= 670) & (yy <= 716) & (sub[:, :, 0] > 125) & (sub[:, :, 0] > sub[:, :, 2] + 45)
        valid_rows = np.where(plaque_core.sum(axis=1) >= 90)[0]
        py_min, py_max = int(valid_rows[0]), int(valid_rows[-1])
        mid_y = (py_min + py_max) // 2
        top_xs = np.where(plaque_core[py_min])[0]
        mid_xs = np.where(plaque_core[mid_y])[0]
        bot_xs = np.where(plaque_core[py_max])[0]
        pad = 2.4
        poly = [
            (float(top_xs[0]) - pad, float(py_min) - pad),
            (float(top_xs[-1]) + pad, float(py_min) - pad),
            (float(mid_xs[-1]) + pad + 1.0, float(mid_y)),
            (float(bot_xs[-1]) + pad, float(py_max) + pad),
            (float(bot_xs[0]) - pad, float(py_max) + pad),
            (float(mid_xs[0]) - pad - 1.0, float(mid_y)),
        ]
        ss = 4
        pm = Image.new("L", (bw * ss, bh * ss), 0)
        ImageDraw.Draw(pm).polygon([(p[0] * ss, p[1] * ss) for p in poly], fill=255)
        plaque_alpha = np.array(pm.resize((bw, bh), Image.Resampling.LANCZOS)).astype(np.float32) / 255.0

        # (B) Bright-core icon BFS + interior hole fill + tight 2px dark outline rim
        sub_a = sub[:, :, 3] / 255.0
        bg_a = bg[:, :, 3] / 255.0
        denom = np.maximum(25.0, w_col - bg[:, :, :3])
        a_ch = (sub[:, :, :3] - bg[:, :, :3]) / denom
        diff_norm = np.linalg.norm(sub[:, :, :3] - bg[:, :, :3], axis=2)
        a_white = np.clip(np.median(a_ch, axis=2), 0.0, 1.0)
        c_pred = a_white[:, :, None] * w_col + (1.0 - a_white[:, :, None]) * bg[:, :, :3]
        white_resid = np.linalg.norm(sub[:, :, :3] - c_pred, axis=2)
        lum_sub = 0.299 * sub[:, :, 0] + 0.587 * sub[:, :, 1] + 0.114 * sub[:, :, 2]
        dist_center = np.abs(xx - bcx)
        dist_bubble = np.sqrt((xx - bcx) ** 2 + (yy - bcy) ** 2)

        # Solid bright/white/colored icon interior (explicitly includes solid white/gray console chassis
        # where a_white > 0.62 inside dist_bubble < 46, while excluding the faint semi-transparent glass bubble!)
        solid_non_glass = (white_resid > 26) | ((a_white > 0.58) & (dist_bubble < 46.0))
        bright_body = np.zeros((bh, bw), dtype=bool)
        bright_body |= (yy >= 634) & (yy <= 653) & (dist_center <= 43) & (sub[:, :, 3] >= 250) & (lum_sub > 78)
        bright_body |= (
            (yy >= 659)
            & (yy <= 669)
            & (dist_center <= 42)
            & (lum_sub > 88)
            & (diff_norm > 68)
            & solid_non_glass
        )
        bright_body |= (
            (yy >= 654)
            & (yy <= 658)
            & (dist_center <= 42)
            & (lum_sub > 80)
            & (diff_norm > 60)
            & ((white_resid > 32) | ((a_white > 0.72) & (dist_bubble < 44.0)))
        )
        for x_l in range(bw):
            if abs((x0 + x_l) - bcx) <= 41:
                has_above = bright_body[649 - y0 : 654 - y0, x_l].any()
                has_below = bright_body[659 - y0 : 664 - y0, x_l].any()
                if has_above and has_below:
                    bright_body[654 - y0 : 659 - y0, x_l] = True

        # BFS connected component strictly seeded from icon core at y=636..645
        icon_core = np.zeros((bh, bw), dtype=bool)
        q: deque[Tuple[int, int]] = deque()
        for y_abs in range(636, 646):
            yl = y_abs - y0
            for xl in range(bw):
                if bright_body[yl, xl]:
                    icon_core[yl, xl] = True
                    q.append((yl, xl))
        while q:
            cy_l, cx_l = q.popleft()
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy_l + dy, cx_l + dx
                if 0 <= ny < bh and 0 <= nx < bw and not icon_core[ny, nx] and bright_body[ny, nx]:
                    icon_core[ny, nx] = True
                    q.append((ny, nx))

        # Tight 2px dark outline rim grown strictly from bright icon_core pixels
        icon_mask = icon_core.copy()
        for _ in range(2):
            nxt = icon_mask.copy()
            nxt[1:, :] |= icon_mask[:-1, :]
            nxt[:-1, :] |= icon_mask[1:, :]
            nxt[:, 1:] |= icon_mask[:, :-1]
            nxt[:, :-1] |= icon_mask[:, 1:]
            cand_rim = (
                nxt
                & (~icon_mask)
                & (yy >= 646)
                & (yy <= 670)
                & (dist_center <= 43)
                & (lum_sub < 68)
                & (sub[:, :, 3] > 235)
            )
            icon_mask |= cand_rim

        # Fill any enclosed interior holes inside icon_mask (e.g. dark recess / bottom button on console)
        ext = np.zeros((bh, bw), dtype=bool)
        hq: deque[Tuple[int, int]] = deque()
        for yl in range(bh):
            for xl in (0, bw - 1):
                if not icon_mask[yl, xl] and not ext[yl, xl]:
                    ext[yl, xl] = True
                    hq.append((yl, xl))
        for xl in range(bw):
            for yl in (0, bh - 1):
                if not icon_mask[yl, xl] and not ext[yl, xl]:
                    ext[yl, xl] = True
                    hq.append((yl, xl))
        while hq:
            cy_l, cx_l = hq.popleft()
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = cy_l + dy, cx_l + dx
                if 0 <= ny < bh and 0 <= nx < bw and not ext[ny, nx] and not icon_mask[ny, nx]:
                    ext[ny, nx] = True
                    hq.append((ny, nx))
        icon_mask |= ~ext

        # Also close tiny bottom horizontal dents <= 8px where icon outline runs horizontally (e.g. console bottom edge)
        for yl in range(646 - y0, 670 - y0):
            xs = np.where(icon_mask[yl])[0]
            if len(xs) >= 2:
                for i in range(len(xs) - 1):
                    if xs[i + 1] - xs[i] <= 10:
                        icon_mask[yl, xs[i] : xs[i + 1] + 1] = True

        icon_below = icon_mask & (yy >= 646)

        # (C) Mathematically unmix semi-transparent white glass bubble highlight over bar
        in_bar_trans = (yy >= 646) & (yy <= 676)
        in_bubble_ring = in_bar_trans & (dist_bubble <= 65.0) & (~icon_below) & (plaque_alpha < 0.5)

        glass_a = np.zeros((bh, bw), dtype=np.float32)
        op_bar = in_bubble_ring & (bg_a > 0.95)
        a_blue = np.clip((sub[:, :, 2] - bg[:, :, 2]) / np.maximum(30.0, w_col[2] - bg[:, :, 2]), 0.0, 1.0)
        is_gold_row = bg[:, :, 0] > 130
        a_glass_op = np.where(is_gold_row, a_blue, a_white)
        a_glass_op = np.where((a_glass_op < 0.07) | (white_resid > 48), 0.0, a_glass_op)
        glass_a[op_bar] = a_glass_op[op_bar]

        sh_bar = in_bubble_ring & (bg_a <= 0.95)
        lum_bg = 0.299 * bg[:, :, 0] + 0.587 * bg[:, :, 1] + 0.114 * bg[:, :, 2]
        a_glass_sh = np.clip((sub_a * lum_sub - bg_a * lum_bg) / 248.0, 0.0, 1.0)
        a_glass_sh = np.where(a_glass_sh < 0.04, 0.0, a_glass_sh)
        glass_a[sh_bar] = a_glass_sh[sh_bar]

        # (D) Composite clean button RGBA
        btn = np.zeros_like(sub)
        above_bar = yy < 646
        below_bar = ~above_bar
        btn[above_bar] = sub[above_bar]

        btn_r = np.where(below_bar, w_col[0], btn[:, :, 0])
        btn_g = np.where(below_bar, w_col[1], btn[:, :, 1])
        btn_b = np.where(below_bar, w_col[2], btn[:, :, 2])
        btn_a = np.where(below_bar, glass_a * 255.0, btn[:, :, 3])

        m_ic = icon_below
        btn_r = np.where(m_ic, sub[:, :, 0], btn_r)
        btn_g = np.where(m_ic, sub[:, :, 1], btn_g)
        btn_b = np.where(m_ic, sub[:, :, 2], btn_b)
        btn_a = np.where(m_ic, 255.0, btn_a)

        m_pl = below_bar & (plaque_alpha > 0.01)
        pa = plaque_alpha
        ba = btn_a / 255.0
        out_a = pa + ba * (1.0 - pa)
        safe_out_a = np.maximum(out_a, 1e-5)
        btn_r = np.where(m_pl, (sub[:, :, 0] * pa + btn_r * ba * (1.0 - pa)) / safe_out_a, btn_r)
        btn_g = np.where(m_pl, (sub[:, :, 1] * pa + btn_g * ba * (1.0 - pa)) / safe_out_a, btn_g)
        btn_b = np.where(m_pl, (sub[:, :, 2] * pa + btn_b * ba * (1.0 - pa)) / safe_out_a, btn_b)
        btn_a = np.where(m_pl, out_a * 255.0, btn_a)

        btn_full = Image.fromarray(np.clip(np.stack([btn_r, btn_g, btn_b, btn_a], axis=2), 0, 255).astype(np.uint8), "RGBA")
        btn_tight, (bx0, by0, bx1, by1) = crop_tight(btn_full)
        widgets[name] = (btn_tight, (x0 + bx0, y0 + by0, x0 + bx1, y0 + by1))

    # 3. Strip frozen static electric lightning halo above/inside hexagonal pedestal
    #    so live 60fps crackling lightning & cross-stars animate cleanly with zero ghosting!
    yy_all, xx_all = np.mgrid[0:h, 0:w]
    dist_all = np.sqrt((xx_all - cx) ** 2 + (yy_all - cy) ** 2)
    in_orb = dist_all < (r_orb + 0.5)

    # Mask off frozen electric spikes protruding above the bronze dock & hexagonal pedestal bevel
    y_top = np.full((h, w), 645.0, dtype=np.float32)
    m_l = (xx_all >= 508) & (xx_all < 556)
    m_c = (xx_all >= 556) & (xx_all <= 790)
    m_r = (xx_all > 790) & (xx_all <= 838)
    y_top = np.where(m_l, 650.0 - 1.22 * (xx_all - 508.0), y_top)
    y_top = np.where(m_c, 608.0, y_top)
    y_top = np.where(m_r, 650.0 - 1.22 * (838.0 - xx_all), y_top)
    keep_alpha = np.clip((yy_all - (y_top - 3.0)) / 2.5, 0.0, 1.0)
    in_center_x = (xx_all >= 505) & (xx_all <= 842)
    dock_base[:, :, 3] = np.where(in_center_x, dock_base[:, :, 3] * keep_alpha, dock_base[:, :, 3])

    # Smoothly restore inner hexagonal bronze face (removing baked white zigzag scratches)
    inner_poly = [
        (560, 610),
        (786, 610),
        (823, 655),
        (773, 706),
        (573, 706),
        (523, 655),
    ]
    ss = 4
    pm_hex = Image.new("L", (w * ss, h * ss), 0)
    ImageDraw.Draw(pm_hex).polygon([(p[0] * ss, p[1] * ss) for p in inner_poly], fill=255)
    inner_hex_mask = np.array(pm_hex.resize((w, h), Image.Resampling.LANCZOS)).astype(np.float32) / 255.0

    t_v = np.clip((yy_all - 608.0) / 98.0, 0.0, 1.0)
    ped_r = 78.0 + 70.0 * t_v + 95.0 * (t_v ** 2.6)
    ped_g = 24.0 + 26.0 * t_v + 78.0 * (t_v ** 2.8)
    ped_b = 6.0 + 6.0 * t_v + 12.0 * (t_v ** 3.0)
    r_glow = np.exp(-(((xx_all - 672.0) / 115.0) ** 2 + ((yy_all - 688.0) / 48.0) ** 2))
    ped_r = np.clip(ped_r + 48.0 * r_glow, 0, 255)
    ped_g = np.clip(ped_g + 42.0 * r_glow, 0, 255)
    ped_b = np.clip(ped_b + 10.0 * r_glow, 0, 255)

    for c, val in enumerate([ped_r, ped_g, ped_b]):
        dock_base[:, :, c] = dock_base[:, :, c] * (1.0 - inner_hex_mask) + val * inner_hex_mask
    dock_base[:, :, 3] = np.maximum(dock_base[:, :, 3], inner_hex_mask * 255.0)
    # Keep upper sky behind orb transparent (above y=610) so hero cast shows cleanly on active press
    dock_base[:, :, 3] = np.where(in_orb & (yy_all < 610), 0.0, dock_base[:, :, 3])

    dock_full = Image.fromarray(np.clip(dock_base, 0, 255).astype(np.uint8), "RGBA")
    return dock_full, widgets


def fmt_rect_ts(bbox: Tuple[int, int, int, int], canvas_w: int, canvas_h: int) -> str:
    x0, y0, x1, y1 = bbox
    w, h = x1 - x0, y1 - y0
    return (
        f"bbox: [{x0}, {y0}, {x1}, {y1}], "
        f"leftPct: {x0 / canvas_w * 100:.4f}, "
        f"topPct: {y0 / canvas_h * 100:.4f}, "
        f"widthPct: {w / canvas_w * 100:.4f}, "
        f"heightPct: {h / canvas_h * 100:.4f}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract 《少年精灵王》 6-layer splash PSD into web assets & TS manifest.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--layers-dir", type=Path, help="Directory with layer_01..layer_06 RGBA PNGs")
    group.add_argument("--psd", type=Path, help="Source .psd file (requires psd-tools)")
    parser.add_argument("--l1-override", type=Path, default=None, help="Optional high-fidelity L1 background override image")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args()

    layers = load_layers(args.layers_dir, args.psd)
    canvas_w, canvas_h = layers["l1_background"].size
    if args.l1_override is not None:
        override_im = Image.open(args.l1_override).convert("RGBA")
        if override_im.size != (canvas_w, canvas_h):
            override_im = override_im.resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
        layers["l1_background"] = override_im

    assets_dir = args.repo_root / "public" / "assets" / "ui" / "splash_2013"
    assets_dir.mkdir(parents=True, exist_ok=True)

    # Save L1 opaque background as crisp 4:4:4 JPEG (~180KB instead of 1.13MB PNG)
    l1_path = assets_dir / "l1_background.jpg"
    layers["l1_background"].convert("RGB").save(l1_path, "JPEG", quality=93, subsampling=0, optimize=True)

    layer_bboxes: Dict[str, Tuple[str, Tuple[int, int, int, int]]] = {
        "background": ("./assets/ui/splash_2013/l1_background.jpg", (0, 0, canvas_w, canvas_h)),
    }

    for ts_key, layer_key, out_name in [
        ("sideElves", "l2_side_elves", "l2_side_elves.png"),
        ("heroCast", "l3_hero_cast", "l3_hero_cast.png"),
        ("gameLogo", "l4_game_logo", "l4_game_logo.png"),
        ("promoTitle", "l5_promo_title", "l5_promo_title.png"),
    ]:
        cropped, bbox = crop_tight(layers[layer_key])
        cropped.save(assets_dir / out_name, "PNG", optimize=True)
        layer_bboxes[ts_key] = (f"./assets/ui/splash_2013/{out_name}", bbox)

    dock_full, widgets = split_bottom_ui(layers["l6_bottom_ui"])
    dock_tight, dock_bbox = crop_tight(dock_full)
    dock_tight.save(assets_dir / "l6_dock_base.png", "PNG", optimize=True)
    layer_bboxes["dockBase"] = ("./assets/ui/splash_2013/l6_dock_base.png", dock_bbox)

    widget_bboxes: Dict[str, Tuple[str, Tuple[int, int, int, int]]] = {}
    for w_key, (w_img, w_bbox) in widgets.items():
        fname = f"l6_btn_{w_key}.png"
        w_img.save(assets_dir / fname, "PNG", optimize=True)
        widget_bboxes[w_key] = (f"./assets/ui/splash_2013/{fname}", w_bbox)

    # Measure full-scene recomposition accuracy against L1..L6 alpha_composite
    orig_comp = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 255))
    for k in ("l1_background", "l2_side_elves", "l3_hero_cast", "l4_game_logo", "l5_promo_title", "l6_bottom_ui"):
        orig_comp.alpha_composite(layers[k])

    rebuilt = Image.open(l1_path).convert("RGBA")
    for ts_key in ("sideElves", "heroCast", "gameLogo", "promoTitle", "dockBase"):
        rel, bbox = layer_bboxes[ts_key]
        img = Image.open(args.repo_root / "public" / rel.lstrip("./")).convert("RGBA")
        rebuilt.alpha_composite(img, (bbox[0], bbox[1]))
    for w_key in ("fav", "desktop", "register", "parents", "start"):
        rel, bbox = widget_bboxes[w_key]
        img = Image.open(args.repo_root / "public" / rel.lstrip("./")).convert("RGBA")
        rebuilt.alpha_composite(img, (bbox[0], bbox[1]))

    mae = float(np.abs(np.array(orig_comp.convert("RGB"), dtype=np.float32) - np.array(rebuilt.convert("RGB"), dtype=np.float32)).mean())
    print(f"Full 11-piece recomposite RGB MAE vs 6-layer PSD composite: {mae:.3f} / 255 ({mae/255*100:.3f}%)")

    # Emit TypeScript manifest
    manifest_path = args.repo_root / "src" / "data" / "splashPsdManifest.ts"
    lines = [
        "/**",
        " * Auto-generated from `shaonian_jinglingwang_6layers.psd` by `scripts/extract-splash-psd.py`.",
        " * Every layer and interactive widget keeps exact pixel-locked PSD coordinates (1344×756 = 16:9),",
        " * mapping 1:1 onto the 1280×720 HD game stage with zero aspect distortion.",
        " */",
        "",
        "export interface SplashPsdLayerBox {",
        "  readonly src: string;",
        "  readonly bbox: readonly [number, number, number, number];",
        "  readonly leftPct: number;",
        "  readonly topPct: number;",
        "  readonly widthPct: number;",
        "  readonly heightPct: number;",
        "}",
        "",
        "export const SPLASH_PSD_CANVAS = {",
        f"  width: {canvas_w},",
        f"  height: {canvas_h},",
        "} as const;",
        "",
        "export const SPLASH_PSD_LAYERS = {",
    ]
    for ts_key in ("background", "sideElves", "heroCast", "gameLogo", "promoTitle", "dockBase"):
        rel, bbox = layer_bboxes[ts_key]
        lines.append(f"  {ts_key}: {{ src: '{rel}', {fmt_rect_ts(bbox, canvas_w, canvas_h)} }},")
    lines.extend([
        "} as const satisfies Record<string, SplashPsdLayerBox>;",
        "",
        "export type SplashDockWidgetKey = 'fav' | 'desktop' | 'start' | 'register' | 'parents';",
        "",
        "export const SPLASH_PSD_WIDGETS: Record<SplashDockWidgetKey, SplashPsdLayerBox> = {",
    ])
    for w_key in ("fav", "desktop", "start", "register", "parents"):
        rel, bbox = widget_bboxes[w_key]
        lines.append(f"  {w_key}: {{ src: '{rel}', {fmt_rect_ts(bbox, canvas_w, canvas_h)} }},")
    lines.extend([
        "};",
        "",
    ])
    manifest_path.write_text("\n".join(lines), encoding="utf-8")

    # Print bundle size summary
    total_bytes = 0
    for p in sorted(assets_dir.iterdir()):
        if p.is_file():
            sz = p.stat().st_size
            total_bytes += sz
            print(f"  {p.name:22s} {sz / 1024:7.1f} KB")
    print(f"Total splash_2013 asset size: {total_bytes / 1024:.1f} KB")
    print(f"Manifest written to: {manifest_path}")


if __name__ == "__main__":
    main()
