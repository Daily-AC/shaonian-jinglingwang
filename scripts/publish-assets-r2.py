#!/usr/bin/env python3
"""
Publish the strict-lossless static media bundle (`.shots/assets-bundle`)
to a Cloudflare R2 bucket via the official Cloudflare REST API using a single
Bearer API token (no separate S3 keys required).

NEVER publishes executable JS/CSS/HTML — static media files only!

Required env:
  CF_R2_API_TOKEN    Cloudflare API Token with `Workers R2 Storage: Edit`
                     (plus `Zone: Read` + `DNS: Edit` on the target zone if binding R2_CUSTOM_DOMAIN)
  CF_ACCOUNT_ID      32-char Cloudflare account ID
Optional env:
  R2_BUCKET          Bucket name (default: snjlw-assets)
  R2_PREFIX          Key prefix, e.g. v0.3.4 (default: version from manifest.json)
  R2_CUSTOM_DOMAIN   Optional custom domain to attach, e.g. snjlw-r2.example.com
  CF_ZONE_ID         Cloudflare zone ID (required when attaching R2_CUSTOM_DOMAIN)
  R2_LOCATION_HINT   Optional location hint on bucket creation (default: apac)
  BUNDLE_DIR         Source bundle dir (default: .shots/assets-bundle)
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

API_BASE = "https://api.cloudflare.com/client/v4"
FORBIDDEN_EXTS = {".js", ".mjs", ".cjs", ".css", ".html", ".htm", ".sh", ".py", ".ts", ".tsx"}
SKIP_NAMES = {"_headers", ".nojekyll", "CNAME", "README.md"}

CONTENT_TYPES = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
    ".json": "application/json; charset=utf-8",
    ".woff2": "font/woff2",
}


def api_json(
    method: str,
    url: str,
    token: str,
    payload: dict[str, Any] | None = None,
    timeout: int = 30,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Authorization": f"Bearer {token}"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, json.loads(raw) if raw.strip() else {"success": True}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            body = json.loads(raw)
        except Exception:
            body = {"success": False, "errors": [{"message": raw[:300]}]}
        return e.code, body


def ensure_bucket(acct: str, bucket: str, token: str, location_hint: str) -> None:
    st, body = api_json("GET", f"{API_BASE}/accounts/{acct}/r2/buckets/{urllib.parse.quote(bucket)}", token)
    if st == 200 and body.get("success"):
        print(f"Bucket exists: {bucket}")
        return
    print(f"Creating R2 bucket '{bucket}' (locationHint={location_hint}) ...")
    st2, body2 = api_json(
        "POST",
        f"{API_BASE}/accounts/{acct}/r2/buckets",
        token,
        {"name": bucket, "locationHint": location_hint},
    )
    if st2 not in (200, 201) or not body2.get("success"):
        errs = [e.get("message") for e in (body2.get("errors") or [])]
        raise RuntimeError(f"Failed to create bucket '{bucket}' (HTTP {st2}): {errs}")
    print(f"Bucket created: {bucket}")


def ensure_cors(acct: str, bucket: str, token: str) -> None:
    cors_payload = {
        "rules": [
            {
                "allowed": {
                    "origins": ["*"],
                    "methods": ["GET", "HEAD"],
                    "headers": ["Range", "If-None-Match", "If-Modified-Since", "Origin"],
                },
                "exposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
                "maxAgeSeconds": 86400,
            }
        ]
    }
    st, body = api_json(
        "PUT",
        f"{API_BASE}/accounts/{acct}/r2/buckets/{urllib.parse.quote(bucket)}/cors",
        token,
        cors_payload,
    )
    if st in (200, 204) and body.get("success", True):
        print("CORS policy configured (origins: *, GET/HEAD + Range).")
    else:
        errs = [e.get("message") for e in (body.get("errors") or [])]
        print(f"WARN: CORS update returned HTTP {st}: {errs}", file=sys.stderr)


def ensure_custom_domain(acct: str, bucket: str, domain: str, zone_id: str, token: str) -> None:
    st, body = api_json(
        "GET",
        f"{API_BASE}/accounts/{acct}/r2/buckets/{urllib.parse.quote(bucket)}/domains/custom",
        token,
    )
    existing = ((body.get("result") or {}).get("domains") or []) if isinstance(body.get("result"), dict) else []
    for d in existing:
        if d.get("domain") == domain:
            status = (d.get("status") or {})
            print(f"Custom domain already attached: {domain} (ssl={status.get('ssl')}, ownership={status.get('ownership')})")
            return
    if not zone_id:
        raise RuntimeError("CF_ZONE_ID is required to attach R2_CUSTOM_DOMAIN.")
    print(f"Attaching custom domain '{domain}' to bucket '{bucket}' ...")
    st2, body2 = api_json(
        "POST",
        f"{API_BASE}/accounts/{acct}/r2/buckets/{urllib.parse.quote(bucket)}/domains/custom",
        token,
        {"domain": domain, "zoneId": zone_id, "enabled": True},
    )
    if st2 not in (200, 201) or not body2.get("success"):
        errs = [e.get("message") for e in (body2.get("errors") or [])]
        raise RuntimeError(f"Failed to attach custom domain '{domain}' (HTTP {st2}): {errs}")
    print(f"Custom domain attached: https://{domain}")


def put_object(
    acct: str,
    bucket: str,
    key: str,
    file_path: Path,
    token: str,
    is_probe: bool,
) -> tuple[str, int]:
    ext = file_path.suffix.lower()
    ctype = CONTENT_TYPES.get(ext) or mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    cache_ctrl = "no-store" if is_probe else "public, max-age=31536000, immutable"
    encoded_key = "/".join(urllib.parse.quote(seg, safe="") for seg in key.split("/"))
    url = f"{API_BASE}/accounts/{acct}/r2/buckets/{urllib.parse.quote(bucket)}/objects/{encoded_key}"
    data = file_path.read_bytes()

    last_err: Exception | None = None
    for attempt in range(4):
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": ctype,
                "Cache-Control": cache_ctrl,
            },
            method="PUT",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status in (200, 201):
                    return key, len(data)
                last_err = RuntimeError(f"HTTP {resp.status}")
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:200]
            last_err = RuntimeError(f"HTTP {e.code}: {msg}")
            if e.code in (401, 403):
                raise last_err from e
        except Exception as e:
            last_err = e
        time.sleep(0.4 * (attempt + 1))
    raise RuntimeError(f"Upload failed for {key}: {last_err}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Upload strict-lossless static media bundle to Cloudflare R2.")
    parser.add_argument("--bundle-dir", default=os.environ.get("BUNDLE_DIR", ".shots/assets-bundle"))
    parser.add_argument("--bucket", default=os.environ.get("R2_BUCKET", "snjlw-assets"))
    parser.add_argument("--prefix", default=os.environ.get("R2_PREFIX", ""))
    parser.add_argument("--custom-domain", default=os.environ.get("R2_CUSTOM_DOMAIN", ""))
    parser.add_argument("--location-hint", default=os.environ.get("R2_LOCATION_HINT", "apac"))
    parser.add_argument("--workers", type=int, default=12)
    args = parser.parse_args()

    token = os.environ.get("CF_R2_API_TOKEN", "").strip()
    acct = os.environ.get("CF_ACCOUNT_ID", "").strip()
    zone_id = os.environ.get("CF_ZONE_ID", "").strip()
    if not token or not acct:
        print("Error: set CF_R2_API_TOKEN and CF_ACCOUNT_ID environment variables first.", file=sys.stderr)
        return 1

    bundle_dir = Path(args.bundle_dir).resolve()
    manifest_path = bundle_dir / "manifest.json"
    if not manifest_path.is_file():
        print(f"Error: bundle manifest not found at {manifest_path}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    prefix = (args.prefix or str(manifest.get("version") or "v1")).strip("/")

    files: list[tuple[Path, str]] = []
    for p in sorted(bundle_dir.rglob("*")):
        if not p.is_file() or p.name.startswith(".") or p.name in SKIP_NAMES:
            continue
        if p.suffix.lower() in FORBIDDEN_EXTS:
            print(f"Refusing to upload forbidden code file: {p}", file=sys.stderr)
            return 1
        rel = p.relative_to(bundle_dir).as_posix()
        files.append((p, rel))

    total_bytes = sum(p.stat().st_size for p, _ in files)
    print(f"Bundle: {bundle_dir} ({len(files)} files, {total_bytes / 1048576:.2f} MB) -> r2://{args.bucket}/{prefix}/")

    ensure_bucket(acct, args.bucket, token, args.location_hint)
    ensure_cors(acct, args.bucket, token)

    t0 = time.time()
    uploaded = 0
    uploaded_bytes = 0

    def _job(item: tuple[Path, str]) -> tuple[str, int]:
        p, rel = item
        key = f"{prefix}/{rel}" if prefix else rel
        return put_object(acct, args.bucket, key, p, token, is_probe=rel.startswith("probe."))

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        for key, sz in ex.map(_job, files):
            uploaded += 1
            uploaded_bytes += sz
            if uploaded % 80 == 0 or uploaded == len(files):
                print(f"  Uploaded {uploaded}/{len(files)} ({uploaded_bytes / 1048576:.2f} MB) — {key}")

    elapsed = time.time() - t0
    print(f"Upload complete: {uploaded} objects ({uploaded_bytes / 1048576:.2f} MB) in {elapsed:.1f}s.")

    if args.custom_domain:
        ensure_custom_domain(acct, args.bucket, args.custom_domain.strip(), zone_id, token)
        base_url = f"https://{args.custom_domain.strip()}/{prefix}" if prefix else f"https://{args.custom_domain.strip()}"
        print(f"R2_BASE_URL={base_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
