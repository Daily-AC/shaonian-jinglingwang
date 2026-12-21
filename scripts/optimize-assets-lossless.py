#!/usr/bin/env python3
"""
Strict LOSSLESS media optimizer & multi-CDN asset bundle builder for 《少年精灵王》.

Guarantees ZERO visual/audio quality loss on every single file:
  - PNG (in-place):  oxipng -o 4 --strip safe  + PIL full RGBA byte-equality check
  - PNG (bundle):    cwebp -lossless -z 9 -exact + PIL full RGBA byte-equality check
  - JPEG:            jpegtran -copy none -optimize -progressive + PIL decoded RGB check
  - MP4:             ffmpeg -c copy -movflags +faststart (zero re-encoding) + framemd5 check
  - MP3:             ffmpeg -c copy (zero re-encoding, strip unused tags only if smaller) + framemd5 check

Usage:
  python3 scripts/optimize-assets-lossless.py --in-place
  python3 scripts/optimize-assets-lossless.py --build-bundle .shots/assets-bundle --version v0.3.4
  python3 scripts/optimize-assets-lossless.py --in-place --build-bundle .shots/assets-bundle --version v0.3.4
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image

CATEGORIES = ("maps", "sprites", "npcs", "items", "ui", "audio", "video", "v2", "v3-scenes")
# Tiny 1x1 transparent lossless WebP + PNG used by the client mirror latency probe
PROBE_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def png_color_type(path: Path) -> int | None:
    with path.open("rb") as f:
        hdr = f.read(26)
    if len(hdr) < 26 or hdr[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return hdr[25]


def classify_bundle_pack(rel: str) -> str:
    lower = rel.lower()
    if lower.startswith("video/"):
        return "video"
    if lower.startswith("ui/") or lower.startswith("items/") or lower.startswith("npcs/"):
        return "boot"
    if lower.startswith("v3-scenes/"):
        return "ondemand"
    if lower.startswith("v2/"):
        return "v2"
    return "multiplayer"


def rgba_sha256(path: Path) -> tuple[tuple[int, int], str]:
    with Image.open(path) as im:
        rgba = im.convert("RGBA")
        return rgba.size, hashlib.sha256(rgba.tobytes()).hexdigest()


def rgb_sha256(path: Path) -> tuple[tuple[int, int], str]:
    with Image.open(path) as im:
        rgb = im.convert("RGB")
        return rgb.size, hashlib.sha256(rgb.tobytes()).hexdigest()


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def stream_framemd5(path: Path, map_spec: str | None = None) -> str:
    cmd = ["ffmpeg", "-v", "error", "-i", str(path)]
    if map_spec:
        cmd += ["-map", map_spec]
    cmd += ["-f", "framemd5", "-"]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    # Strip comment header lines so muxer version metadata does not affect comparison
    lines = [ln for ln in res.stdout.splitlines() if ln and not ln.startswith("#")]
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()


def mp4_has_faststart(path: Path) -> bool:
    """Return True if 'moov' atom appears before 'mdat' atom."""
    moov_pos = -1
    mdat_pos = -1
    pos = 0
    size = path.stat().st_size
    with path.open("rb") as f:
        while pos + 8 <= size:
            f.seek(pos)
            hdr = f.read(8)
            if len(hdr) < 8:
                break
            box_size = int.from_bytes(hdr[:4], "big")
            box_type = hdr[4:8]
            if box_size == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    break
                box_size = int.from_bytes(ext, "big")
            elif box_size == 0:
                box_size = size - pos
            if box_size < 8:
                break
            if box_type == b"moov" and moov_pos == -1:
                moov_pos = pos
            elif box_type == b"mdat" and mdat_pos == -1:
                mdat_pos = pos
            if moov_pos != -1 and mdat_pos != -1:
                break
            pos += box_size
    return moov_pos != -1 and (mdat_pos == -1 or moov_pos < mdat_pos)


def optimize_one_inplace(task: tuple[Path, str, bool]) -> dict[str, Any]:
    path, rel, oxipng_zopfli = task
    orig_size = path.stat().st_size
    ext = path.suffix.lower()

    with tempfile.TemporaryDirectory(prefix="snjlw-opt-") as td:
        tmp = Path(td) / path.name

        if ext == ".png":
            orig_sig = rgba_sha256(path)
            orig_ct = png_color_type(path)
            preserve_rgba_header = rel.startswith("v2/") and orig_ct in (4, 6)
            shutil.copy2(path, tmp)
            cmd = ["oxipng", "-q", "-o", "max" if oxipng_zopfli else "4", "--strip", "safe"]
            if oxipng_zopfli:
                cmd.insert(2, "--zopfli")
            if preserve_rgba_header:
                # Preserve IHDR colorType (RGBA / GrayAlpha) required by verify-v2-art-discipline.mjs
                cmd.append("--nc")
            cmd.append(str(tmp))
            subprocess.run(cmd, check=True)
            new_size = tmp.stat().st_size
            if new_size < orig_size:
                if preserve_rgba_header and png_color_type(tmp) not in (4, 6):
                    raise RuntimeError(f"RGBA HEADER CHECK FAILED (colorType dropped): {rel}")
                new_sig = rgba_sha256(tmp)
                if new_sig != orig_sig:
                    raise RuntimeError(f"LOSSLESS CHECK FAILED (PNG RGBA mismatch): {rel}")
                shutil.move(str(tmp), str(path))
                return {"rel": rel, "ext": ext, "orig": orig_size, "after": new_size, "changed": True, "verified": "rgba_sha256"}
            return {"rel": rel, "ext": ext, "orig": orig_size, "after": orig_size, "changed": False, "verified": "kept_orig"}

        if ext in (".jpg", ".jpeg"):
            orig_sig = rgb_sha256(path)
            with tmp.open("wb") as out:
                subprocess.run(
                    ["jpegtran", "-copy", "none", "-optimize", "-progressive", str(path)],
                    stdout=out,
                    check=True,
                )
            new_size = tmp.stat().st_size
            # Also try baseline optimize in case smaller than progressive
            tmp_base = Path(td) / f"base_{path.name}"
            with tmp_base.open("wb") as out:
                subprocess.run(
                    ["jpegtran", "-copy", "none", "-optimize", str(path)],
                    stdout=out,
                    check=True,
                )
            base_size = tmp_base.stat().st_size
            cand = tmp if new_size <= base_size else tmp_base
            cand_size = min(new_size, base_size)
            if cand_size < orig_size:
                new_sig = rgb_sha256(cand)
                if new_sig != orig_sig:
                    raise RuntimeError(f"LOSSLESS CHECK FAILED (JPEG RGB mismatch): {rel}")
                shutil.move(str(cand), str(path))
                return {"rel": rel, "ext": ext, "orig": orig_size, "after": cand_size, "changed": True, "verified": "rgb_sha256"}
            return {"rel": rel, "ext": ext, "orig": orig_size, "after": orig_size, "changed": False, "verified": "kept_orig"}

        if ext == ".mp4":
            already_fast = mp4_has_faststart(path)
            orig_md5 = stream_framemd5(path)
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-i", str(path),
                    "-c", "copy",
                    "-map_metadata", "-1",
                    "-movflags", "+faststart",
                    str(tmp),
                ],
                check=True,
            )
            new_size = tmp.stat().st_size
            should_replace = (not already_fast and mp4_has_faststart(tmp)) or (new_size < orig_size)
            if should_replace:
                new_md5 = stream_framemd5(tmp)
                if new_md5 != orig_md5:
                    raise RuntimeError(f"LOSSLESS CHECK FAILED (MP4 framemd5 mismatch): {rel}")
                shutil.move(str(tmp), str(path))
                return {
                    "rel": rel,
                    "ext": ext,
                    "orig": orig_size,
                    "after": new_size,
                    "changed": True,
                    "verified": f"framemd5(faststart:{already_fast}->True)",
                }
            return {"rel": rel, "ext": ext, "orig": orig_size, "after": orig_size, "changed": False, "verified": "faststart_ok"}

        if ext == ".mp3":
            orig_md5 = stream_framemd5(path, "0:a:0")
            subprocess.run(
                [
                    "ffmpeg", "-v", "error", "-y",
                    "-i", str(path),
                    "-map", "0:a:0",
                    "-c:a", "copy",
                    "-map_metadata", "-1",
                    "-id3v2_version", "0",
                    str(tmp),
                ],
                check=True,
            )
            new_size = tmp.stat().st_size
            if new_size < orig_size:
                new_md5 = stream_framemd5(tmp, "0:a:0")
                if new_md5 != orig_md5:
                    raise RuntimeError(f"LOSSLESS CHECK FAILED (MP3 framemd5 mismatch): {rel}")
                shutil.move(str(tmp), str(path))
                return {"rel": rel, "ext": ext, "orig": orig_size, "after": new_size, "changed": True, "verified": "audio_framemd5"}
            return {"rel": rel, "ext": ext, "orig": orig_size, "after": orig_size, "changed": False, "verified": "kept_orig"}

    return {"rel": rel, "ext": ext, "orig": orig_size, "after": orig_size, "changed": False, "verified": "passthrough"}


def build_bundle_one(task: tuple[Path, str, Path, bool]) -> dict[str, Any]:
    src, rel, out_dir, include_png_copy = task
    orig_size = src.stat().st_size
    ext = src.suffix.lower()
    dst = out_dir / rel
    dst.parent.mkdir(parents=True, exist_ok=True)

    if ext == ".png":
        orig_sig = rgba_sha256(src)
        webp_dst = dst.with_suffix(".webp")
        subprocess.run(
            ["cwebp", "-quiet", "-lossless", "-z", "9", "-exact", str(src), "-o", str(webp_dst)],
            check=True,
        )
        webp_sig = rgba_sha256(webp_dst)
        if webp_sig != orig_sig:
            webp_dst.unlink(missing_ok=True)
            raise RuntimeError(f"LOSSLESS CHECK FAILED (WebP exact RGBA mismatch): {rel}")
        webp_size = webp_dst.stat().st_size
        kept_webp_smaller = webp_size < orig_size
        if not kept_webp_smaller:
            # Keep lossless PNG fallback copy alongside if WebP isn't smaller, OR drop larger WebP
            webp_dst.unlink(missing_ok=True)
            shutil.copy2(src, dst)
            return {
                "rel": rel,
                "out": rel,
                "orig": orig_size,
                "bundleSize": orig_size,
                "webpUsed": False,
                "webpSize": webp_size,
            }
        if include_png_copy:
            shutil.copy2(src, dst)
        return {
            "rel": rel,
            "out": Path(rel).with_suffix(".webp").as_posix(),
            "orig": orig_size,
            "bundleSize": webp_size,
            "webpUsed": True,
            "webpSize": webp_size,
        }

    shutil.copy2(src, dst)
    return {
        "rel": rel,
        "out": rel,
        "orig": orig_size,
        "bundleSize": orig_size,
        "webpUsed": False,
        "webpSize": None,
    }


def collect_assets(assets_dir: Path, categories: tuple[str, ...] = CATEGORIES) -> list[tuple[Path, str]]:
    files: list[tuple[Path, str]] = []
    for cat in categories:
        cdir = assets_dir / cat
        if not cdir.exists():
            continue
        for p in sorted(cdir.rglob("*")):
            if not p.is_file():
                continue
            rel_parts = p.relative_to(assets_dir).parts
            if any(part.startswith(".") for part in rel_parts):
                continue
            files.append((p, Path(*rel_parts).as_posix()))
    return files


def fmt_mb(n: int) -> str:
    return f"{n / (1024 * 1024):.2f} MB"


def main() -> int:
    parser = argparse.ArgumentParser(description="Strict lossless media optimizer & multi-CDN bundle builder.")
    parser.add_argument("--assets-dir", default="public/assets", help="Source assets directory (default: public/assets)")
    parser.add_argument(
        "--categories",
        default="",
        help=f"Comma-separated subset of categories to process (default: all of {','.join(CATEGORIES)})",
    )
    parser.add_argument("--in-place", action="store_true", help="Losslessly optimize files inside public/assets/")
    parser.add_argument("--zopfli", action="store_true", help="Use slower oxipng --zopfli --o max for PNGs")
    parser.add_argument("--build-bundle", default="", help="Output directory for multi-CDN lossless bundle")
    parser.add_argument("--include-png-copy", action="store_true", help="Also include .png alongside .webp in bundle")
    parser.add_argument("--webp-overlay", default="", help="Write ONLY verified smaller .webp files mirroring assets-dir (for dist/ overlay)")
    parser.add_argument("--version", default="v1", help="Bundle version label written into manifest.json")
    parser.add_argument("--workers", type=int, default=min(12, os.cpu_count() or 4), help="Parallel worker count")
    args = parser.parse_args()

    if not args.in_place and not args.build_bundle and not args.webp_overlay:
        parser.error("Specify at least one of --in-place, --build-bundle, or --webp-overlay.")

    if args.categories.strip():
        selected = tuple(c.strip() for c in args.categories.split(",") if c.strip())
        invalid = [c for c in selected if c not in CATEGORIES]
        if invalid:
            parser.error(f"Unknown categories: {', '.join(invalid)}. Allowed: {', '.join(CATEGORIES)}")
        active_categories = selected
    else:
        active_categories = CATEGORIES

    assets_dir = Path(args.assets_dir).resolve()
    files = collect_assets(assets_dir, active_categories)
    if not files:
        print(f"No asset files found in {assets_dir}", file=sys.stderr)
        return 1

    for tool in ("oxipng", "jpegtran", "ffmpeg"):
        if args.in_place and not shutil.which(tool):
            print(f"Missing required tool: {tool}", file=sys.stderr)
            return 1
    if (args.build_bundle or args.webp_overlay) and not shutil.which("cwebp"):
        print("Missing required tool: cwebp", file=sys.stderr)
        return 1

    print(f"Assets dir: {assets_dir} ({len(files)} files, workers={args.workers})")

    if args.in_place:
        before_total = sum(p.stat().st_size for p, _ in files)
        tasks = [(p, rel, args.zopfli) for p, rel in files]
        results: list[dict[str, Any]] = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            for res in ex.map(optimize_one_inplace, tasks):
                results.append(res)
        after_total = sum(r["after"] for r in results)
        changed = sum(1 for r in results if r["changed"])
        saved = before_total - after_total
        pct = (saved / before_total * 100.0) if before_total else 0.0
        print(f"\n=== IN-PLACE STRICT LOSSLESS SUMMARY ===")
        print(f"  Verified files: {len(results)} (modified: {changed})")
        print(f"  Before: {fmt_mb(before_total)} ({before_total:,} B)")
        print(f"  After:  {fmt_mb(after_total)} ({after_total:,} B)")
        print(f"  Saved:  {fmt_mb(saved)} (-{pct:.2f}%)  [0 pixel/frame diffs]")
        by_ext: dict[str, list[int]] = {}
        for r in results:
            e = r["ext"]
            by_ext.setdefault(e, [0, 0, 0])
            by_ext[e][0] += r["orig"]
            by_ext[e][1] += r["after"]
            by_ext[e][2] += 1 if r["changed"] else 0
        for e, (b, a, c) in sorted(by_ext.items()):
            sp = ((b - a) / b * 100.0) if b else 0.0
            print(f"    {e:<5} {fmt_mb(b):>9} -> {fmt_mb(a):>9} (-{sp:5.2f}%, {c} updated)")

    if args.build_bundle:
        out_dir = Path(args.build_bundle).resolve()
        if out_dir.exists():
            shutil.rmtree(out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        tasks_b = [(p, rel, out_dir, args.include_png_copy) for p, rel in files]
        b_results: list[dict[str, Any]] = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            for res in ex.map(build_bundle_one, tasks_b):
                b_results.append(res)

        # Tiny 1x1 transparent probe images for client-side multi-mirror race
        probe_png = out_dir / "probe.png"
        probe_png.write_bytes(PROBE_PNG_BYTES)
        probe_webp = out_dir / "probe.webp"
        subprocess.run(
            ["cwebp", "-quiet", "-lossless", "-z", "9", "-exact", str(probe_png), "-o", str(probe_webp)],
            check=True,
        )

        # Cloudflare Pages / static host headers (CORS + 1-year immutable cache)
        (out_dir / "_headers").write_text(
            "/*\n"
            "  Access-Control-Allow-Origin: *\n"
            "  Access-Control-Allow-Methods: GET, HEAD, OPTIONS\n"
            "  Cache-Control: public, max-age=31536000, immutable\n"
            "  X-Content-Type-Options: nosniff\n"
            "\n"
            "/probe.*\n"
            "  Cache-Control: no-store\n"
            "  Access-Control-Allow-Origin: *\n",
            encoding="utf-8",
        )
        # Prevent GitHub Pages Jekyll from skipping anything
        (out_dir / ".nojekyll").write_text("", encoding="utf-8")

        non_webp_pngs = sorted(r["rel"] for r in b_results if r["rel"].endswith(".png") and not r["webpUsed"])
        orig_sum = sum(r["orig"] for r in b_results)
        bundle_sum = sum(r["bundleSize"] for r in b_results)
        disk_sum = sum(p.stat().st_size for p in out_dir.rglob("*") if p.is_file())
        saved = orig_sum - bundle_sum
        pct = (saved / orig_sum * 100.0) if orig_sum else 0.0
        png_count = sum(1 for r in b_results if r["rel"].endswith(".png"))
        webp_count = sum(1 for r in b_results if r["webpUsed"])

        manifest = {
            "version": args.version,
            "lossless": True,
            "rgbaExactVerified": True,
            "totalSourceFiles": len(b_results),
            "sourceBytes": orig_sum,
            "bundlePrimaryBytes": bundle_sum,
            "savedBytes": saved,
            "savedPct": round(pct, 2),
            "pngTotal": png_count,
            "webpConverted": webp_count,
            "nonWebpPngs": non_webp_pngs,
            "files": {
                r["rel"]: {
                    "out": r["out"],
                    "bytes": r["bundleSize"],
                    "pack": classify_bundle_pack(r["rel"]),
                    "sha256": file_sha256(out_dir / r["out"])[:16],
                }
                for r in b_results
            },
        }
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        print(f"\n=== MULTI-CDN LOSSLESS BUNDLE SUMMARY ({out_dir}) ===")
        print(f"  PNG -> exact lossless WebP: {webp_count}/{png_count} smaller (kept PNG: {len(non_webp_pngs)})")
        if non_webp_pngs:
            print(f"  Kept PNG (smaller than WebP): {non_webp_pngs}")
        print(f"  Source total:  {fmt_mb(orig_sum)} ({orig_sum:,} B)")
        print(f"  Bundle total:  {fmt_mb(bundle_sum)} ({bundle_sum:,} B)  [on disk: {fmt_mb(disk_sum)}]")
        print(f"  Total saved:   {fmt_mb(saved)} (-{pct:.2f}%)  [100% RGBA EXACT_0_DIFF]")
        print(f"  jsDelivr 50MB: {'UNDER LIMIT OK' if disk_sum < 49 * 1024 * 1024 else 'OVER LIMIT!'}")

    if args.webp_overlay:
        ov_dir = Path(args.webp_overlay).resolve()
        ov_dir.mkdir(parents=True, exist_ok=True)
        pngs = [(p, rel) for p, rel in files if p.suffix.lower() == ".png"]
        def _conv(item: tuple[Path, str]) -> tuple[str, bool, int, int]:
            src, rel = item
            orig_s = src.stat().st_size
            orig_sig = rgba_sha256(src)
            dst = (ov_dir / rel).with_suffix(".webp")
            dst.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                ["cwebp", "-quiet", "-lossless", "-z", "9", "-exact", str(src), "-o", str(dst)],
                check=True,
            )
            if rgba_sha256(dst) != orig_sig:
                dst.unlink(missing_ok=True)
                raise RuntimeError(f"WebP overlay RGBA mismatch: {rel}")
            ws = dst.stat().st_size
            if ws >= orig_s:
                dst.unlink(missing_ok=True)
                return rel, False, orig_s, ws
            return rel, True, orig_s, ws
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            ov_res = list(ex.map(_conv, pngs))
        probe_png = ov_dir / "probe.png"
        probe_png.write_bytes(PROBE_PNG_BYTES)
        subprocess.run(
            ["cwebp", "-quiet", "-lossless", "-z", "9", "-exact", str(probe_png), "-o", str(ov_dir / "probe.webp")],
            check=True,
        )
        ok_n = sum(1 for _, ok, _, _ in ov_res if ok)
        saved_ov = sum(o - w for _, ok, o, w in ov_res if ok)
        print(f"\n=== WEBP OVERLAY ({ov_dir}) ===")
        print(f"  Emitted {ok_n}/{len(pngs)} exact-lossless .webp files (saves {fmt_mb(saved_ov)})")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
