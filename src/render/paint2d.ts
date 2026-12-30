import type {
  CirclePrimitive,
  FontSpec,
  ImagePrimitive,
  LinePrimitive,
  PolylinePrimitive,
  RectPrimitive,
  Scene,
  ScenePrimitive,
  TextPrimitive,
} from "../types";

type AnyContext2D = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "arc"
  | "arcTo"
  | "closePath"
  | "fill"
  | "stroke"
  | "rect"
  | "clip"
  | "fillText"
  | "measureText"
  | "drawImage"
  | "setLineDash"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "lineCap"
  | "lineJoin"
  | "globalAlpha"
  | "font"
  | "textAlign"
  | "textBaseline"
  | "translate"
  | "rotate"
  | "imageSmoothingEnabled"
  | "imageSmoothingQuality"
>;

/**
 * 根据 FontSpec 构建 CSS/Canvas 字体简写。
 *
 * @param font 字体规格（字号、字体族、字重与样式）。
 * @returns CSS 字体简写字符串。
 */
export function cssFontString(font: FontSpec): string {
  const style = font.style === "italic" ? "italic " : "";
  const weight = font.weight ?? 400;
  return `${style}${weight} ${font.size}px ${font.family}`;
}

/**
 * 在上下文中构造圆角矩形或普通矩形路径（不填充也不描边）。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param x 矩形左上角横坐标。
 * @param y 矩形左上角纵坐标。
 * @param w 矩形宽度。
 * @param h 矩形高度。
 * @param r 期望的圆角半径，会自动限制为不超过短边的一半。
 */
function roundedRectPath(ctx: AnyContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (radius <= 0.001) {
    ctx.rect(x, y, w, h);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
  }
  ctx.closePath();
}

/**
 * 设置上下文全局透明度；未指定时恢复为完全不透明，并限制在 0–1 范围内。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param opacity 可选的透明度值。
 */
function setAlpha(ctx: AnyContext2D, opacity: number | undefined): void {
  ctx.globalAlpha = opacity === undefined ? 1 : Math.max(0, Math.min(1, opacity));
}

/**
 * 绘制矩形图元，支持圆角、填充、描边与虚线。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 矩形图元。
 */
function paintRect(ctx: AnyContext2D, p: RectPrimitive): void {
  ctx.save();
  setAlpha(ctx, p.opacity);
  roundedRectPath(ctx, p.x, p.y, p.w, p.h, p.r ?? 0);
  if (p.fill) {
    ctx.fillStyle = p.fill;
    ctx.fill();
  }
  if (p.stroke) {
    ctx.strokeStyle = p.stroke;
    ctx.lineWidth = p.strokeWidth ?? 1;
    ctx.setLineDash(p.dash ?? []);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 绘制圆形图元，支持填充与描边。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 圆形图元。
 */
function paintCircle(ctx: AnyContext2D, p: CirclePrimitive): void {
  ctx.save();
  setAlpha(ctx, p.opacity);
  ctx.beginPath();
  ctx.arc(p.cx, p.cy, Math.max(0, p.r), 0, Math.PI * 2);
  if (p.fill) {
    ctx.fillStyle = p.fill;
    ctx.fill();
  }
  if (p.stroke) {
    ctx.strokeStyle = p.stroke;
    ctx.lineWidth = p.strokeWidth ?? 1;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 绘制线段图元，支持线宽、虚线、透明度与圆头端点。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 线段图元。
 */
function paintLine(ctx: AnyContext2D, p: LinePrimitive): void {
  ctx.save();
  setAlpha(ctx, p.opacity);
  ctx.strokeStyle = p.color;
  ctx.lineWidth = p.width ?? 1;
  ctx.lineCap = "round";
  ctx.setLineDash(p.dash ?? []);
  ctx.beginPath();
  ctx.moveTo(p.x1, p.y1);
  ctx.lineTo(p.x2, p.y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * 绘制折线图元；闭合折线还可带填充，顶点不足两个时直接跳过。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 折线图元。
 */
function paintPolyline(ctx: AnyContext2D, p: PolylinePrimitive): void {
  if (p.points.length < 2) return;
  ctx.save();
  setAlpha(ctx, p.opacity);
  ctx.strokeStyle = p.color;
  ctx.lineWidth = p.width ?? 1;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(p.points[0]![0], p.points[0]![1]);
  for (let index = 1; index < p.points.length; index++) {
    ctx.lineTo(p.points[index]![0], p.points[index]![1]);
  }
  if (p.closed) {
    ctx.closePath();
    if (p.fill) {
      ctx.fillStyle = p.fill;
      ctx.fill();
    }
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * 绘制文本图元，支持对齐、字间距与透明度；不支持字间距属性时逐字符手动排版。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 文本图元。
 */
function paintText(ctx: AnyContext2D, p: TextPrimitive): void {
  if (!p.text) return;
  ctx.save();
  setAlpha(ctx, p.opacity);
  ctx.font = cssFontString({ size: p.size, family: p.family, weight: p.weight, style: p.style });
  ctx.fillStyle = p.color;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = p.align === "center" ? "center" : p.align === "right" ? "right" : "left";
  if (p.rotate) {
    // 以字形近似中心为旋转轴，避免竖排括号和长音符从基线处甩出字框。
    const centerX =
      p.align === "center" ? p.x : p.align === "right" ? p.x - p.size * 0.5 : p.x + p.size * 0.5;
    const centerY = p.y - p.size * 0.38;
    ctx.translate(centerX, centerY);
    ctx.rotate((p.rotate * Math.PI) / 180);
    ctx.translate(-centerX, -centerY);
  }
  const spacing = p.letterSpacing ?? 0;
  const supportsLetterSpacing = "letterSpacing" in ctx;
  if (supportsLetterSpacing) {
    try {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = `${spacing}px`;
    } catch {
      // 旧版引擎可能将该属性暴露为只读；此时会落到下方
      // 的逐字符手动绘制逻辑。
    }
  }
  if (spacing === 0 || supportsLetterSpacing) {
    ctx.fillText(p.text, p.x, p.y);
  } else {
    const chars = Array.from(p.text);
    const widths = chars.map((char) => ctx.measureText(char).width);
    const total = widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, chars.length - 1);
    let cursor = p.align === "center" ? p.x - total / 2 : p.align === "right" ? p.x - total : p.x;
    const previousAlign = ctx.textAlign;
    ctx.textAlign = "left";
    chars.forEach((char, index) => {
      ctx.fillText(char, cursor, p.y);
      cursor += widths[index]! + spacing;
    });
    ctx.textAlign = previousAlign;
  }
  ctx.restore();
}

/**
 * 绘制图片图元，支持 `contain`、`cover` 与 `fill` 三种适配方式及透明度。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param p 图片图元。
 */
function paintImage(ctx: AnyContext2D, p: ImagePrimitive): void {
  const image = p.image as (CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }) | undefined;
  if (!image) return;
  ctx.save();
  setAlpha(ctx, p.opacity);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const fit = p.fit ?? "contain";
  const naturalW = Number(image.naturalWidth ?? image.width ?? p.w);
  const naturalH = Number(image.naturalHeight ?? image.height ?? p.h);
  if (!naturalW || !naturalH) {
    ctx.restore();
    return;
  }
  if (fit === "fill") {
    ctx.drawImage(image as CanvasImageSource, p.x, p.y, p.w, p.h);
  } else {
    const scale =
      fit === "cover"
        ? Math.max(p.w / naturalW, p.h / naturalH)
        : Math.min(p.w / naturalW, p.h / naturalH);
    const drawW = naturalW * scale;
    const drawH = naturalH * scale;
    const drawX = p.x + (p.w - drawW) / 2;
    const drawY = p.y + (p.h - drawH) / 2;
    if (fit === "cover") {
      ctx.beginPath();
      ctx.rect(p.x, p.y, p.w, p.h);
      ctx.clip();
    }
    ctx.drawImage(image as CanvasImageSource, drawX, drawY, drawW, drawH);
  }
  ctx.restore();
}

/**
 * 根据图元类型分派到对应的绘制函数；未知类型会被忽略。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param primitive 待绘制的场景图元。
 */
function paintPrimitive(ctx: AnyContext2D, primitive: ScenePrimitive): void {
  switch (primitive.type) {
    case "rect":
      paintRect(ctx, primitive);
      break;
    case "circle":
      paintCircle(ctx, primitive);
      break;
    case "line":
      paintLine(ctx, primitive);
      break;
    case "polyline":
      paintPolyline(ctx, primitive);
      break;
    case "text":
      paintText(ctx, primitive);
      break;
    case "image":
      paintImage(ctx, primitive);
      break;
    default:
      break;
  }
}

/**
 * 将场景绘制到任意兼容 Canvas2D 的上下文中。像素缩放由调用方负责：
 * 请先应用 `ctx.setTransform(scale, 0, 0, scale, 0, 0)`。
 *
 * @param ctx 兼容 Canvas2D 的绘图上下文。
 * @param scene 待绘制的场景。
 */
export function paintScene2D(ctx: AnyContext2D, scene: Scene): void {
  for (const primitive of scene.primitives) {
    paintPrimitive(ctx, primitive);
  }
}
