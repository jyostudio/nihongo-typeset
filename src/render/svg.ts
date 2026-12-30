import type { Hitbox, Scene, ScenePrimitive } from "../types";

/**
 * 对 XML/SVG 特殊字符进行转义，防止文本或属性值破坏标记结构。
 *
 * @param value 待转义的值；`null` 或 `undefined` 按空字符串处理。
 * @returns 转义后的字符串。
 */
export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * 校验并规范化图片的 `href`；拒绝 `javascript:` 与 `vbscript:` 等危险协议。
 *
 * @param src 原始图片地址。
 * @returns 去除首尾空白后的安全地址；地址为空或不安全时返回空字符串。
 */
function safeHref(src: string | undefined): string {
  if (!src) return "";
  const trimmed = src.trim();
  // 绝不允许导出的 SVG 中出现携带脚本或其他出人意料的协议方案。
  if (/^(?:javascript|vbscript):/i.test(trimmed)) return "";
  return trimmed;
}

/**
 * 将数值格式化为最多三位小数且去除多余尾零的 SVG 数值字符串。
 *
 * @param value 待格式化的数值。
 * @returns 格式化后的数值字符串；非有限数返回 `"0"`。
 */
function num(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Number(value.toFixed(3)).toString();
}

/**
 * 生成 SVG 的 `opacity` 属性文本。
 *
 * @param opacity 可选的透明度值。
 * @returns 透明度未定义或不小于 1 时返回空字符串，否则返回 `opacity="..."` 属性。
 */
function opacityAttr(opacity: number | undefined): string {
  return opacity === undefined || opacity >= 1 ? "" : ` opacity="${num(Math.max(0, opacity))}"`;
}

/**
 * 将单个场景图元序列化为对应的 SVG 元素字符串。
 *
 * @param p 待序列化的场景图元。
 * @returns 对应的 SVG 元素字符串；未知图元或危险图片地址返回空字符串。
 */
function primitiveToSvg(p: ScenePrimitive): string {
  switch (p.type) {
    case "rect": {
      const radius = p.r ? ` rx="${num(p.r)}" ry="${num(p.r)}"` : "";
      const fill = p.fill ? ` fill="${escapeXml(p.fill)}"` : ' fill="none"';
      const stroke = p.stroke
        ? ` stroke="${escapeXml(p.stroke)}" stroke-width="${num(p.strokeWidth ?? 1)}"`
        : "";
      const dash = p.dash?.length ? ` stroke-dasharray="${p.dash.map(num).join(" ")}"` : "";
      return `<rect x="${num(p.x)}" y="${num(p.y)}" width="${num(Math.max(0, p.w))}" height="${num(Math.max(0, p.h))}"${radius}${fill}${stroke}${dash}${opacityAttr(p.opacity)}/>`;
    }
    case "circle": {
      const fill = p.fill ? ` fill="${escapeXml(p.fill)}"` : ' fill="none"';
      const stroke = p.stroke
        ? ` stroke="${escapeXml(p.stroke)}" stroke-width="${num(p.strokeWidth ?? 1)}"`
        : "";
      return `<circle cx="${num(p.cx)}" cy="${num(p.cy)}" r="${num(Math.max(0, p.r))}"${fill}${stroke}${opacityAttr(p.opacity)}/>`;
    }
    case "line": {
      const dash = p.dash?.length ? ` stroke-dasharray="${p.dash.map(num).join(" ")}"` : "";
      return `<line x1="${num(p.x1)}" y1="${num(p.y1)}" x2="${num(p.x2)}" y2="${num(p.y2)}" stroke="${escapeXml(p.color)}" stroke-width="${num(p.width ?? 1)}" stroke-linecap="round"${dash}${opacityAttr(p.opacity)}/>`;
    }
    case "polyline": {
      const points = p.points.map(([x, y]) => `${num(x)},${num(y)}`).join(" ");
      const fill = p.fill ? ` fill="${escapeXml(p.fill)}"` : ' fill="none"';
      return `<polyline points="${points}"${fill} stroke="${escapeXml(p.color)}" stroke-width="${num(p.width ?? 1)}" stroke-linejoin="round" stroke-linecap="round"${opacityAttr(p.opacity)}/>`;
    }
    case "text": {
      const anchor = p.align === "center" ? "middle" : p.align === "right" ? "end" : "start";
      const spacing = p.letterSpacing ? ` letter-spacing="${num(p.letterSpacing)}"` : "";
      const style = p.style === "italic" ? ' font-style="italic"' : "";
      const centerX =
        p.align === "center" ? p.x : p.align === "right" ? p.x - p.size * 0.5 : p.x + p.size * 0.5;
      const centerY = p.y - p.size * 0.38;
      const rotate = p.rotate
        ? ` transform="rotate(${num(p.rotate)} ${num(centerX)} ${num(centerY)})"`
        : "";
      return `<text x="${num(p.x)}" y="${num(p.y)}" font-family="${escapeXml(p.family)}" font-size="${num(p.size)}" font-weight="${escapeXml(p.weight ?? 400)}"${style} fill="${escapeXml(p.color)}" text-anchor="${anchor}"${spacing}${rotate}${opacityAttr(p.opacity)} xml:space="preserve">${escapeXml(p.text)}</text>`;
    }
    case "image": {
      const href = safeHref(p.src);
      if (!href) return "";
      const fit = p.fit ?? "contain";
      const preserve = fit === "cover" ? "xMidYMid slice" : fit === "fill" ? "none" : "xMidYMid meet";
      return `<image x="${num(p.x)}" y="${num(p.y)}" width="${num(Math.max(0, p.w))}" height="${num(Math.max(0, p.h))}" href="${escapeXml(href)}" preserveAspectRatio="${preserve}"${opacityAttr(p.opacity)}/>`;
    }
    default:
      return "";
  }
}

/**
 * 将点击区域序列化为可聚焦的透明 SVG 点击目标。
 *
 * @param hitbox 点击区域信息。
 * @param index 点击区域索引，用于生成 `data-ng-hit` 属性。
 * @returns 带点击索引、无障碍标签与键盘焦点的 SVG 矩形字符串。
 */
function hitboxToSvg(hitbox: Hitbox, index: number): string {
  const radius = hitbox.radius ? ` rx="${num(hitbox.radius)}"` : "";
  return `<rect class="ng-hit" data-ng-hit="${index}" x="${num(hitbox.x)}" y="${num(hitbox.y)}" width="${num(Math.max(0, hitbox.w))}" height="${num(Math.max(0, hitbox.h))}"${radius} fill="rgba(0,0,0,0)" role="button" tabindex="0" aria-label="${escapeXml(hitbox.label ?? hitbox.action.type)}"/>`;
}

export interface SvgRenderOptions {
  /** 包含带 `data-ng-hit` 索引的透明点击目标。 */
  interactive?: boolean;
  /** 根 svg 上的额外 class。 */
  className?: string;
  /** 可选的无障碍标题；默认为 scene.meta.title。 */
  title?: string;
  /** 响应式尺寸属性（width="100%" height="auto" 无法在 SVG 属性中通过 CSS 实现，使用默认数值尺寸）。 */
  responsive?: boolean;
}

/**
 * 将场景序列化为独立且防 XSS 的 SVG 文档片段。
 *
 * @param scene 待序列化的场景。
 * @param options SVG 渲染选项。
 * @returns 完整的 SVG 文档字符串。
 */
export function sceneToSvgString(scene: Scene, options: SvgRenderOptions = {}): string {
  const title = options.title ?? scene.meta.title ?? "Nihongo Typeset";
  const className = options.className ? ` class="${escapeXml(options.className)}"` : "";
  const sizeAttrs = options.responsive
    ? ` width="100%" style="height:auto;display:block"`
    : ` width="${num(scene.width)}" height="${num(scene.height)}"`;
  const body = scene.primitives.map(primitiveToSvg).join("");
  const hits = options.interactive
    ? scene.hitboxes
        .map((hitbox, index) =>
          hitbox.action.type === "noop"
            ? `<rect class="ng-block" x="${num(hitbox.x)}" y="${num(hitbox.y)}" width="${num(Math.max(0, hitbox.w))}" height="${num(Math.max(0, hitbox.h))}" fill="rgba(0,0,0,0)"/>`
            : hitboxToSvg(hitbox, index),
        )
        .join("")
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(scene.width)} ${num(scene.height)}"${sizeAttrs}${className} role="${options.interactive ? "group" : "img"}" aria-label="${escapeXml(title)}"><title>${escapeXml(title)}</title>${body}${hits}</svg>`;
}

/**
 * 将场景序列化为 SVG 文档字符串；与 `sceneToSvgString` 等价。
 *
 * @param scene 待序列化的场景。
 * @param options SVG 渲染选项。
 * @returns 完整的 SVG 文档字符串。
 */
export function sceneToSvg(scene: Scene, options: SvgRenderOptions = {}): string {
  return sceneToSvgString(scene, options);
}
