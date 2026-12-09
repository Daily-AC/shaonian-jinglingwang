/**
 * Safe cross-browser Canvas2D rounded rectangle subpath helper.
 * Never depends on CanvasRenderingContext2D.prototype.roundRect (missing on older
 * iOS Safari < 15.4 and legacy QQ / WeChat / Android WebViews).
 */
export interface CanvasPath2DLike {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  closePath(): void;
}

export function roundedRectPath(
  ctx: CanvasPath2DLike,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number | [number, number, number, number] = 0,
): void {
  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;
  if (rw < 0) {
    rx += rw;
    rw = -rw;
  }
  if (rh < 0) {
    ry += rh;
    rh = -rh;
  }

  let tl: number;
  let tr: number;
  let br: number;
  let bl: number;
  if (Array.isArray(radius)) {
    [tl, tr, br, bl] = radius.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  } else {
    const r = Number.isFinite(radius) && radius > 0 ? radius : 0;
    tl = r;
    tr = r;
    br = r;
    bl = r;
  }

  const maxR = Math.min(rw, rh) / 2;
  tl = Math.min(tl, maxR);
  tr = Math.min(tr, maxR);
  br = Math.min(br, maxR);
  bl = Math.min(bl, maxR);

  ctx.moveTo(rx + tl, ry);
  ctx.lineTo(rx + rw - tr, ry);
  if (tr > 0) ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + tr);
  ctx.lineTo(rx + rw, ry + rh - br);
  if (br > 0) ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - br, ry + rh);
  ctx.lineTo(rx + bl, ry + rh);
  if (bl > 0) ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - bl);
  ctx.lineTo(rx, ry + tl);
  if (tl > 0) ctx.quadraticCurveTo(rx, ry, rx + tl, ry);
  ctx.closePath();
}
