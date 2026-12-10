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
import hashlib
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


def split_bottom_ui(
    im6: Image.Image,
) -> Tuple[
    Image.Image,
    Tuple[Image.Image, Tuple[int, int, int, int]],
    Dict[str, Dict[str, Tuple[Image.Image, Tuple[int, int, int, int]]]],
]:
    """
    Separate `L6_Bottom_UI` into:
    - Unbroken bronze dock base with frozen static lightning stripped AND recessed notice-slot
      interior smoothly cleaned so real DOM text renders razor-sharp with zero AI-upscale artifacts.
    - Central '开始 START' Pokéball orb cleanly cut along its outer dark bevel rim.
    - 4 side buttons each split cleanly into:
        * `bubble`: translucent white glass bubble + icon (seamlessly interpolated across the gold dock bevel)
        * `plaque`: crisp orange hexagonal nameplate firmly anchored on the bronze dock
      plus their union bounding box so hover/hit targets cover the full widget.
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
    orb_tight, orb_bbox_local = crop_tight(orb_full)
    start_widget = (
        orb_tight,
        (sx0 + orb_bbox_local[0], sy0 + orb_bbox_local[1], sx0 + orb_bbox_local[2], sy0 + orb_bbox_local[3]),
    )
    side_widgets: Dict[str, Dict[str, Tuple[Image.Image, Tuple[int, int, int, int]]]] = {}

    # 2. Extract 4 soap-bubble buttons (split cleanly into floating `bubble` + anchored `plaque`)
    #    and restore clean horizontal bronze dock bar behind them.
    btn_specs = [
        ("fav", 115, 285, 554, 720, bar_l, 198.0, 632.5),
        ("desktop", 310, 480, 554, 720, bar_l, 394.5, 632.5),
        ("register", 872, 1042, 554, 720, bar_r, 956.0, 632.5),
        ("parents", 1068, 1238, 554, 720, bar_r, 1152.0, 632.5),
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

        # (B) Exact 4x-supersampled icon silhouette mask below y=636 (eliminates both
        #     horizontal tears through dark screens/borders and dark-dock debris at bottom)
        icon_polys = {
            "fav": [
                (160.0, 634.0),
                (164.0, 649.0),
                (170.0, 657.0),
                (174.0, 667.5),
                (185.0, 668.5),
                (199.0, 662.0),
                (214.0, 668.5),
                (225.5, 667.5),
                (229.0, 656.5),
                (235.5, 647.5),
                (238.0, 634.0),
            ],
            "desktop": [
                (352.0, 634.0),
                (352.0, 654.5),
                (356.0, 659.5),
                (361.5, 662.0),
                (427.5, 662.0),
                (433.5, 659.5),
                (437.0, 654.5),
                (437.0, 634.0),
            ],
            "register": [
                (915.0, 634.0),
                (924.0, 645.0),
                (935.0, 655.0),
                (949.0, 665.5),
                (960.5, 670.5),
                (967.5, 669.0),
                (976.0, 659.0),
                (984.5, 647.5),
                (994.0, 634.0),
            ],
            "parents": [
                (1111.0, 634.0),
                (1112.5, 651.5),
                (1122.0, 657.5),
                (1148.0, 667.0),
                (1163.0, 668.5),
                (1172.0, 664.5),
                (1181.5, 651.5),
                (1193.0, 634.0),
            ],
        }
        pm_ic = Image.new("L", (bw * ss, bh * ss), 0)
        ImageDraw.Draw(pm_ic).polygon(
            [((px - x0) * ss, (py - y0) * ss) for px, py in icon_polys[name]],
            fill=255,
        )
        icon_poly_alpha = np.array(pm_ic.resize((bw, bh), Image.Resampling.LANCZOS)).astype(np.float32) / 255.0

        dist_bubble = np.sqrt((xx - bcx) ** 2 + (yy - bcy) ** 2)
        angle_bubble = np.arctan2(yy - bcy, xx - bcx)

        # (C) Pure translucent white glass bubble shell below y=639:
        #     exact circle match to PSD upper bubble (cx, cy=632.5, r=62.5, edge alpha ~0.23)
        #     + exact pure-white lower-right specular crescent arc.
        r_norm = np.clip(dist_bubble / 62.5, 0.0, 1.0)
        sphere_alpha = np.where(
            dist_bubble <= 62.8,
            np.clip((62.8 - dist_bubble) / 1.8, 0.0, 1.0) * (0.07 + 0.16 * (r_norm ** 2.2)),
            0.0,
        )
        # Detect pure-white lower-right specular highlight crescent from original PSD pixels
        lum_sub = 0.299 * sub[:, :, 0] + 0.587 * sub[:, :, 1] + 0.114 * sub[:, :, 2]
        sat_sub = np.maximum(np.maximum(sub[:, :, 0], sub[:, :, 1]), sub[:, :, 2]) - np.minimum(
            np.minimum(sub[:, :, 0], sub[:, :, 1]), sub[:, :, 2]
        )
        in_crescent_zone = (
            (dist_bubble >= 40.0)
            & (dist_bubble <= 61.0)
            & (angle_bubble >= -0.05)
            & (angle_bubble <= 1.48)
            & (icon_poly_alpha < 0.05)
        )
        spec_alpha = np.where(
            in_crescent_zone & (sat_sub < 52.0),
            np.clip((lum_sub - 145.0) / 95.0, 0.0, 1.0),
            0.0,
        )
        glass_a = np.maximum(sphere_alpha, spec_alpha)
        glass_a = np.where(yy <= 673, glass_a, 0.0)

        # Smooth transition zone y=637..642 between original upper PSD pixels and clean lower glass+icon
        blend_t = np.clip((yy - 637.0) / 5.0, 0.0, 1.0)

        # Clean lower layer: pure white glass shell composited under solid icon silhouette
        ic_a = icon_poly_alpha
        # Premultiplied over: icon OVER glass
        low_a = ic_a + glass_a * (1.0 - ic_a)
        safe_low_a = np.maximum(low_a, 1e-5)
        low_r = (sub[:, :, 0] * ic_a + w_col[0] * glass_a * (1.0 - ic_a)) / safe_low_a
        low_g = (sub[:, :, 1] * ic_a + w_col[1] * glass_a * (1.0 - ic_a)) / safe_low_a
        low_b = (sub[:, :, 2] * ic_a + w_col[2] * glass_a * (1.0 - ic_a)) / safe_low_a

        # Blend seamlessly from original PSD upper bubble (y <= 639) to clean lower bubble+icon (y >= 644)
        up_a = sub[:, :, 3] / 255.0
        bub_a = (up_a * (1.0 - blend_t) + low_a * blend_t) * 255.0
        # Avoid yellow dock bounce right in the blend band outside icon
        up_r = np.where((yy >= 639) & (ic_a < 0.1) & ((sub[:, :, 0] - sub[:, :, 2]) > 25), w_col[0], sub[:, :, 0])
        up_g = np.where((yy >= 639) & (ic_a < 0.1) & ((sub[:, :, 0] - sub[:, :, 2]) > 25), w_col[1], sub[:, :, 1])
        up_b = np.where((yy >= 639) & (ic_a < 0.1) & ((sub[:, :, 0] - sub[:, :, 2]) > 25), w_col[2], sub[:, :, 2])
        bub_r = up_r * (1.0 - blend_t) + low_r * blend_t
        bub_g = up_g * (1.0 - blend_t) + low_g * blend_t
        bub_b = up_b * (1.0 - blend_t) + low_b * blend_t

        # Clip bubble cleanly above plaque edge so bubble floats freely without dragging plaque
        bub_a = np.where(plaque_alpha > 0.02, bub_a * (1.0 - plaque_alpha), bub_a)
        bub_full = Image.fromarray(
            np.clip(np.stack([bub_r, bub_g, bub_b, bub_a], axis=2), 0, 255).astype(np.uint8),
            "RGBA",
        )
        bub_tight, (bx0, by0, bx1, by1) = crop_tight(bub_full)

        # (E) Build rock-solid anchored PLAQUE RGBA (only hexagonal nameplate!)
        plq = np.zeros_like(sub)
        plq[:, :, :3] = sub[:, :, :3]
        plq[:, :, 3] = sub[:, :, 3] * plaque_alpha
        plq_full = Image.fromarray(np.clip(plq, 0, 255).astype(np.uint8), "RGBA")
        plq_tight, (px0, py0, px1, py1) = crop_tight(plq_full)

        side_widgets[name] = {
            "bubble": (bub_tight, (x0 + bx0, y0 + by0, x0 + bx1, y0 + by1)),
            "plaque": (plq_tight, (x0 + px0, y0 + py0, x0 + px1, y0 + py1)),
        }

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

    # 4. Clean the recessed health-notice pill interior (x=78..1266, y=731..755)
    #    keeping the authentic chamfered golden metallic frame intact so real DOM text renders razor-sharp!
    notice_y0, notice_y1 = 731, 755
    notice_x0, notice_x1 = 79, 1265
    ny = np.arange(notice_y0, notice_y1, dtype=np.float32)
    nt = (ny - notice_y0) / float(notice_y1 - 1 - notice_y0)
    # Exact sampled vertical mahogany-amber interior gradient from original 2013 dock
    nr = 96.0 - 22.0 * np.sin(nt * np.pi * 0.72) + 56.0 * (nt ** 2.6)
    ng = 20.0 - 8.0 * np.sin(nt * np.pi * 0.72) + 34.0 * (nt ** 2.8)
    nb = 2.0 + 11.0 * (nt ** 3.2)
    dock_base[notice_y0:notice_y1, notice_x0:notice_x1, 0] = nr[:, None]
    dock_base[notice_y0:notice_y1, notice_x0:notice_x1, 1] = ng[:, None]
    dock_base[notice_y0:notice_y1, notice_x0:notice_x1, 2] = nb[:, None]
    dock_base[notice_y0:notice_y1, notice_x0:notice_x1, 3] = 255.0

    dock_full = Image.fromarray(np.clip(dock_base, 0, 255).astype(np.uint8), "RGBA")
    return dock_full, start_widget, side_widgets


def save_hashed_asset(
    img: Image.Image,
    assets_dir: Path,
    stem: str,
    ext: str,
    save_kwargs: dict,
) -> str:
    """Save image to a content-hashed filename `<stem>.<sha8>.<ext>` so immutable HTTP caches never go stale."""
    tmp_path = assets_dir / f".tmp_{stem}.{ext}"
    img.save(tmp_path, **save_kwargs)
    digest = hashlib.sha256(tmp_path.read_bytes()).hexdigest()[:8]
    final_name = f"{stem}.{digest}.{ext}"
    final_path = assets_dir / final_name
    tmp_path.replace(final_path)
    return f"./assets/ui/splash_2013/{final_name}"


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


def fmt_subrect_ts(sub: Tuple[int, int, int, int], parent: Tuple[int, int, int, int]) -> str:
    px0, py0, px1, py1 = parent
    pw, ph = max(1, px1 - px0), max(1, py1 - py0)
    sx0, sy0, sx1, sy1 = sub
    return (
        f"bbox: [{sx0}, {sy0}, {sx1}, {sy1}], "
        f"leftPct: {(sx0 - px0) / pw * 100:.4f}, "
        f"topPct: {(sy0 - py0) / ph * 100:.4f}, "
        f"widthPct: {(sx1 - sx0) / pw * 100:.4f}, "
        f"heightPct: {(sy1 - sy0) / ph * 100:.4f}"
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
    # Remove any previous unhashed or stale hashed assets so dist/ stays lean
    for stale in assets_dir.iterdir():
        if stale.is_file() and stale.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
            stale.unlink()

    # Save L1 opaque background as crisp 4:4:4 JPEG with content-hashed filename
    l1_rel = save_hashed_asset(
        layers["l1_background"].convert("RGB"),
        assets_dir,
        "l1_background",
        "jpg",
        {"format": "JPEG", "quality": 93, "subsampling": 0, "optimize": True},
    )

    layer_bboxes: Dict[str, Tuple[str, Tuple[int, int, int, int]]] = {
        "background": (l1_rel, (0, 0, canvas_w, canvas_h)),
    }

    for ts_key, layer_key, stem in [
        ("sideElves", "l2_side_elves", "l2_side_elves"),
        ("heroCast", "l3_hero_cast", "l3_hero_cast"),
        ("gameLogo", "l4_game_logo", "l4_game_logo"),
        ("promoTitle", "l5_promo_title", "l5_promo_title"),
    ]:
        cropped, bbox = crop_tight(layers[layer_key])
        rel = save_hashed_asset(cropped, assets_dir, stem, "png", {"format": "PNG", "optimize": True})
        layer_bboxes[ts_key] = (rel, bbox)

    dock_full, start_widget, side_widgets = split_bottom_ui(layers["l6_bottom_ui"])
    dock_tight, dock_bbox = crop_tight(dock_full)
    dock_rel = save_hashed_asset(dock_tight, assets_dir, "l6_dock_base", "png", {"format": "PNG", "optimize": True})
    layer_bboxes["dockBase"] = (dock_rel, dock_bbox)

    start_img, start_bbox = start_widget
    start_rel = save_hashed_asset(start_img, assets_dir, "l6_btn_start", "png", {"format": "PNG", "optimize": True})

    side_manifest: Dict[str, Tuple[Tuple[int, int, int, int], Tuple[str, Tuple[int, int, int, int]], Tuple[str, Tuple[int, int, int, int]]]] = {}
    for w_key in ("fav", "desktop", "register", "parents"):
        bub_img, bub_bbox = side_widgets[w_key]["bubble"]
        plq_img, plq_bbox = side_widgets[w_key]["plaque"]
        bub_rel = save_hashed_asset(bub_img, assets_dir, f"l6_btn_{w_key}_bubble", "png", {"format": "PNG", "optimize": True})
        plq_rel = save_hashed_asset(plq_img, assets_dir, f"l6_btn_{w_key}_plaque", "png", {"format": "PNG", "optimize": True})
        union_bbox = (
            min(bub_bbox[0], plq_bbox[0]),
            min(bub_bbox[1], plq_bbox[1]),
            max(bub_bbox[2], plq_bbox[2]),
            max(bub_bbox[3], plq_bbox[3]),
        )
        side_manifest[w_key] = (union_bbox, (bub_rel, bub_bbox), (plq_rel, plq_bbox))

    # Measure full-scene recomposition accuracy against L1..L6 alpha_composite (excluding cleaned notice & stripped static lightning)
    orig_comp = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 255))
    for k in ("l1_background", "l2_side_elves", "l3_hero_cast", "l4_game_logo", "l5_promo_title", "l6_bottom_ui"):
        orig_comp.alpha_composite(layers[k])

    rebuilt = Image.open(args.repo_root / "public" / l1_rel.lstrip("./")).convert("RGBA")
    for ts_key in ("sideElves", "heroCast", "gameLogo", "promoTitle", "dockBase"):
        rel, bbox = layer_bboxes[ts_key]
        img = Image.open(args.repo_root / "public" / rel.lstrip("./")).convert("RGBA")
        rebuilt.alpha_composite(img, (bbox[0], bbox[1]))
    for w_key in ("fav", "desktop", "register", "parents"):
        _, (bub_rel, bub_bbox), (plq_rel, plq_bbox) = side_manifest[w_key]
        rebuilt.alpha_composite(Image.open(args.repo_root / "public" / bub_rel.lstrip("./")).convert("RGBA"), (bub_bbox[0], bub_bbox[1]))
        rebuilt.alpha_composite(Image.open(args.repo_root / "public" / plq_rel.lstrip("./")).convert("RGBA"), (plq_bbox[0], plq_bbox[1]))
    rebuilt.alpha_composite(Image.open(args.repo_root / "public" / start_rel.lstrip("./")).convert("RGBA"), (start_bbox[0], start_bbox[1]))

    mae = float(np.abs(np.array(orig_comp.convert("RGB"), dtype=np.float32) - np.array(rebuilt.convert("RGB"), dtype=np.float32)).mean())
    print(f"Full recomposite RGB MAE vs 6-layer PSD composite: {mae:.3f} / 255 ({mae/255*100:.3f}%)")

    notice_slot_bbox = (79, 730, 1265, 755)

    # Emit TypeScript manifest
    manifest_path = args.repo_root / "src" / "data" / "splashPsdManifest.ts"
    lines = [
        "/**",
        " * Auto-generated from `shaonian_jinglingwang_6layers.psd` by `scripts/extract-splash-psd.py`.",
        " * Every layer and interactive widget keeps exact pixel-locked PSD coordinates (1344×756 = 16:9)",
        " * with content-hashed filenames so `Cache-Control: immutable` never serves stale bitmaps.",
        " */",
        "",
        "export interface SplashPsdRect {",
        "  readonly bbox: readonly [number, number, number, number];",
        "  readonly leftPct: number;",
        "  readonly topPct: number;",
        "  readonly widthPct: number;",
        "  readonly heightPct: number;",
        "}",
        "",
        "export interface SplashPsdLayerBox extends SplashPsdRect {",
        "  readonly src: string;",
        "}",
        "",
        "export interface SplashSideWidgetBox extends SplashPsdRect {",
        "  /** Relative `%` rect of floating bubble+icon layer inside this button box */",
        "  readonly bubble: SplashPsdLayerBox;",
        "  /** Relative `%` rect of anchored hexagonal nameplate inside this button box */",
        "  readonly plaque: SplashPsdLayerBox;",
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
        "export const SPLASH_PSD_NOTICE_SLOT: SplashPsdRect = {",
        f"  {fmt_rect_ts(notice_slot_bbox, canvas_w, canvas_h)},",
        "};",
        "",
        "export const SPLASH_PSD_START_WIDGET: SplashPsdLayerBox = {",
        f"  src: '{start_rel}',",
        f"  {fmt_rect_ts(start_bbox, canvas_w, canvas_h)},",
        "};",
        "",
        "export type SplashSideWidgetKey = 'fav' | 'desktop' | 'register' | 'parents';",
        "",
        "export const SPLASH_PSD_SIDE_WIDGETS: Record<SplashSideWidgetKey, SplashSideWidgetBox> = {",
    ])
    for w_key in ("fav", "desktop", "register", "parents"):
        union_bbox, (bub_rel, bub_bbox), (plq_rel, plq_bbox) = side_manifest[w_key]
        lines.append(f"  {w_key}: {{")
        lines.append(f"    {fmt_rect_ts(union_bbox, canvas_w, canvas_h)},")
        lines.append(f"    bubble: {{ src: '{bub_rel}', {fmt_subrect_ts(bub_bbox, union_bbox)} }},")
        lines.append(f"    plaque: {{ src: '{plq_rel}', {fmt_subrect_ts(plq_bbox, union_bbox)} }},")
        lines.append("  },")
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
            print(f"  {p.name:36s} {sz / 1024:7.1f} KB")
    print(f"Total splash_2013 asset size: {total_bytes / 1024:.1f} KB")
    print(f"Manifest written to: {manifest_path}")


if __name__ == "__main__":
    main()
