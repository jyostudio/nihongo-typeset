import type {
  AssetInfo,
  AssetMap,
  FontSpec,
  MeasureText,
  Scene,
} from "./types";
import { paintScene2D, cssFontString } from "./render/paint2d";
import { sceneToSvgString, sceneToSvg, type SvgRenderOptions } from "./render/svg";

export { sceneToSvgString, sceneToSvg };
export type { SvgRenderOptions };

export type BrowserBackend = "canvas2d" | "webgl" | "webgpu";

/* -------------------------------------------------------------------------- */
/* 字体就绪                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 等待当前文档的 CSS / 系统字体全部就绪，使 Canvas 度量与最终渲染使用一致的字体。
 *
 * @returns 在文档字体全部就绪后完成的 Promise。
 */
export async function ensureWebFontsReady(): Promise<void> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }
}

/* -------------------------------------------------------------------------- */
/* 测量与资源                                                                 */
/* -------------------------------------------------------------------------- */

let sharedMeasureContext: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;

/**
 * 创建基于 Canvas2D 度量信息的文本测量函数。
 *
 * @returns 接收文本与字体规格、返回测量宽度的测量函数。
 * @throws 当返回的测量函数在没有 Canvas2D 支持的环境中调用时抛出错误。
 */
export function createBrowserMeasure(): MeasureText {
  /**
   * 获取共享的 Canvas2D 测量上下文；优先使用 OffscreenCanvas，其次使用普通画布。
   *
   * @returns 可用的 Canvas2D 或 OffscreenCanvas 2D 上下文。
   * @throws 当当前环境既无可用 OffscreenCanvas 也无可用 Canvas2D 上下文时抛出错误。
   */
  const getContext = (): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D => {
    if (sharedMeasureContext) return sharedMeasureContext;
    if (typeof OffscreenCanvas !== "undefined") {
      const offscreen = new OffscreenCanvas(8, 8);
      const ctx = offscreen.getContext("2d");
      if (ctx) {
        sharedMeasureContext = ctx;
        return ctx;
      }
    }
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 8;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        sharedMeasureContext = ctx;
        return ctx;
      }
    }
    throw new Error("当前环境不支持 Canvas2D 文本测量。");
  };
  return (text: string, font: FontSpec): number => {
    const ctx = getContext();
    ctx.font = cssFontString(font);
    if ("letterSpacing" in ctx) {
      try {
        (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px";
      } catch {
        // 即使该属性只读，测量也不计入字间距。
      }
    }
    return ctx.measureText(text).width;
  };
}

/**
 * 在浏览器中创建 Image 对象并异步加载图片。
 *
 * @param src 图片地址。
 * @param crossOrigin 可选的跨域属性（例如 `anonymous`）；未指定时不设置。
 * @returns 加载成功的 HTMLImageElement。
 * @throws 当图片加载失败时 Promise 以错误拒绝。
 */
function loadBrowserImage(src: string, crossOrigin?: string | null): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin !== undefined && crossOrigin !== null) image.crossOrigin = crossOrigin;
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`无法加载图片：${src}`));
    image.src = src;
  });
}

export interface LoadBrowserAssetsOptions {
  crossOrigin?: string | null;
  /** 遇到第一张加载失败的图片时抛出错误。默认为 false。 */
  strict?: boolean;
}

/**
 * 在浏览器中预加载图片，使布局能够保留真实的宽高比。
 *
 * @param sources 待加载的图片地址集合。
 * @param options 资源加载选项，可指定跨域策略与严格模式。
 * @returns 以原始图片地址为键的已加载资源映射。
 * @throws 当当前环境不支持 Image，或 `options.strict` 为 `true` 且任一图片加载失败时抛出错误。
 */
export async function loadBrowserAssets(
  sources: Iterable<string>,
  options: LoadBrowserAssetsOptions = {},
): Promise<AssetMap> {
  if (typeof Image === "undefined") {
    throw new Error("loadBrowserAssets 需要支持 Image 的浏览器环境。");
  }
  const map: AssetMap = {};
  for (const src of new Set(sources)) {
    try {
      const crossOrigin =
        options.crossOrigin !== undefined
          ? options.crossOrigin
          : /^https?:/i.test(src)
            ? "anonymous"
            : null;
      const image = await loadBrowserImage(src, crossOrigin);
      const info: AssetInfo = {
        src,
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
        image,
      };
      map[src] = info;
    } catch (error) {
      if (options.strict) throw error;
    }
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/* Canvas2D                                                                   */
/* -------------------------------------------------------------------------- */

export interface BrowserRenderOptions {
  /** 像素密度倍数。默认为限制在 1–2 之间的设备像素比。 */
  scale?: number;
}

export interface BrowserRenderInfo {
  width: number;
  height: number;
  scale: number;
  backend: BrowserBackend;
}

/**
 * 解析浏览器渲染缩放比例；未指定时取限制在 1–2 之间的设备像素比。
 *
 * @param scale 可选的显式缩放比例。
 * @returns 大于 0 的有限缩放比例。
 * @throws 当显式传入的缩放比例不是大于 0 的有限数时抛出错误。
 */
function resolveScale(scale?: number): number {
  if (scale !== undefined) {
    if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`无效的渲染缩放比例：${scale}`);
    return scale;
  }
  const dpr = typeof globalThis !== "undefined" && typeof (globalThis as { devicePixelRatio?: number }).devicePixelRatio === "number"
    ? (globalThis as { devicePixelRatio: number }).devicePixelRatio
    : 1;
  return Math.max(1, Math.min(2, dpr || 1));
}

/**
 * 将场景绘制到 Canvas2D 元素并设置其后备存储尺寸。CSS 尺寸有意
 * 交由调用方决定（例如 width:100%; height:auto）。
 *
 * @param canvas 目标画布元素。
 * @param scene 待绘制的场景。
 * @param options 浏览器渲染选项，可指定缩放比例。
 * @returns 包含画布像素宽高、缩放比例与后端名称的渲染信息。
 * @throws 当缩放比例无效或无法获取 Canvas2D 上下文时抛出错误。
 */
export function renderCanvas2D(
  canvas: HTMLCanvasElement,
  scene: Scene,
  options: BrowserRenderOptions = {},
): BrowserRenderInfo {
  const scale = resolveScale(options.scale);
  const width = Math.max(1, Math.round(scene.width * scale));
  const height = Math.max(1, Math.round(scene.height * scale));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas2D 上下文不可用。");
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  paintScene2D(context, scene);
  return { width, height, scale, backend: "canvas2d" };
}

/**
 * 创建离屏画布并将场景光栅化到该画布。
 *
 * @param scene 待光栅化的场景。
 * @param scale 光栅缩放比例。
 * @returns 包含画布元素与像素宽高的对象。
 * @throws 当缩放比例无效或 Canvas2D 渲染失败时抛出错误。
 */
function createRasterCanvas(scene: Scene, scale: number): { canvas: HTMLCanvasElement; width: number; height: number } {
  const canvas = document.createElement("canvas");
  const info = renderCanvas2D(canvas, scene, { scale });
  return { canvas, width: info.width, height: info.height };
}

/* -------------------------------------------------------------------------- */
/* WebGL                                                                      */
/* -------------------------------------------------------------------------- */

const GL_VERTEX_SHADER = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const GL_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
}
`;

/**
 * 通过 WebGL（WebGL2 或 WebGL1）合成场景。共享的 Canvas2D
 * 光栅化器提供纹理，再由真实的着色器通道绘制到目标画布。这样，
 * 自定义字体、文本整形和布局与 Canvas2D 后端保持一致，而最终帧则
 * 经由 WebGL 输出。
 *
 * @param canvas 目标画布元素。
 * @param scene 待渲染的场景。
 * @param options 浏览器渲染选项，可指定缩放比例。
 * @returns 包含画布像素宽高、缩放比例与后端名称的渲染信息。
 * @throws 当缩放比例无效、浏览器不支持 WebGL，或着色器/程序创建失败时抛出错误。
 */
export function renderWebGL(
  canvas: HTMLCanvasElement,
  scene: Scene,
  options: BrowserRenderOptions = {},
): BrowserRenderInfo {
  const scale = resolveScale(options.scale);
  const gl =
    (canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | WebGLRenderingContext | null) ??
    (canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    }) as WebGLRenderingContext | null);
  if (!gl) throw new Error("当前浏览器或画布不支持 WebGL。");
  const raster = createRasterCanvas(scene, scale);
  canvas.width = raster.width;
  canvas.height = raster.height;

  /**
   * 编译指定类型的 WebGL 着色器。
   *
   * @param type 着色器类型（`gl.VERTEX_SHADER` 或 `gl.FRAGMENT_SHADER`）。
   * @param source 着色器源代码。
   * @returns 编译成功的 WebGL 着色器。
   * @throws 当着色器无法创建或编译失败时抛出错误。
   */
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("无法创建 WebGL 着色器。");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? "未知着色器错误";
      gl.deleteShader(shader);
      throw new Error(`WebGL 着色器编译失败：${log}`);
    }
    return shader;
  };
  const vertexShader = compile(gl.VERTEX_SHADER, GL_VERTEX_SHADER);
  const fragmentShader = compile(gl.FRAGMENT_SHADER, GL_FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error("无法创建 WebGL 程序。");
  let buffer: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;
  try {
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.bindAttribLocation(program, 1, "aUv");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`WebGL 程序链接失败：${gl.getProgramInfoLog(program) ?? "未知错误"}`);
    }
    gl.useProgram(program);
    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
       1,  1, 1, 0,
      -1, -1, 0, 1,
       1,  1, 1, 0,
      -1,  1, 0, 0,
    ]);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, raster.canvas);
    gl.uniform1i(gl.getUniformLocation(program, "uTex"), 0);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.flush();
  } finally {
    if (texture) gl.deleteTexture(texture);
    if (buffer) gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
  }
  return { width: canvas.width, height: canvas.height, scale, backend: "webgl" };
}

/* -------------------------------------------------------------------------- */
/* WebGPU                                                                     */
/* -------------------------------------------------------------------------- */

const WGSL_SHADER = `
struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) index: u32) -> VertexOut {
  var positions = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  let p = positions[index];
  var out: VertexOut;
  out.position = vec4f(p, 0.0, 1.0);
  out.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

@group(0) @binding(0) var texSampler: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;

@fragment
fn fs(input: VertexOut) -> @location(0) vec4f {
  return textureSample(tex, texSampler, input.uv);
}
`;

const GPU_TEXTURE_USAGE = { COPY_DST: 0x02, TEXTURE_BINDING: 0x04 } as const;

interface BrowserGpuState {
  device: GPUDevice;
  format: GPUTextureFormat;
}

let browserGpuState: Promise<BrowserGpuState> | null = null;

/**
 * 惰性初始化并缓存浏览器 WebGPU 设备与首选画布格式；失败时会清除缓存以便重试。
 *
 * @returns 包含 GPUDevice 与首选画布纹理格式的缓存状态。
 * @throws 当 `navigator.gpu` 不存在、未获取到适配器或设备请求失败时抛出错误。
 */
async function getBrowserGpu(): Promise<BrowserGpuState> {
  if (!browserGpuState) {
    browserGpuState = (async () => {
      const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
      if (!gpu) {
        throw new Error("当前浏览器不支持 WebGPU（navigator.gpu 未定义）。");
      }
      const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) throw new Error("WebGPU 不可用：未返回适配器。");
      const device = await adapter.requestDevice();
      return { device, format: gpu.getPreferredCanvasFormat() };
    })();
  }
  try {
    return await browserGpuState;
  } catch (error) {
    browserGpuState = null;
    throw error;
  }
}

/**
 * 报告是否能获取可用的 WebGPU 适配器（供界面功能开关使用）。
 *
 * @returns 能成功获取 WebGPU 设备时为 `true`，否则为 `false`。
 */
export async function isWebGPUAvailable(): Promise<boolean> {
  try {
    await getBrowserGpu();
    return true;
  } catch {
    return false;
  }
}

/**
 * 通过 WebGPU 渲染场景。场景先由共享的 2D 绘制器光栅化，再上传到
 * rgba8unorm 纹理，由 WGSL 全屏三角形管线采样，最后呈现到画布
 * 上下文。
 *
 * @param canvas 目标画布元素。
 * @param scene 待渲染的场景。
 * @param options 浏览器渲染选项，可指定缩放比例。
 * @returns 包含画布像素宽高、缩放比例与后端名称的渲染信息。
 * @throws 当缩放比例无效、WebGPU 不可用、画布上下文缺失或渲染提交失败时抛出错误。
 */
export async function renderWebGPU(
  canvas: HTMLCanvasElement,
  scene: Scene,
  options: BrowserRenderOptions = {},
): Promise<BrowserRenderInfo> {
  const scale = resolveScale(options.scale);
  const { device, format } = await getBrowserGpu();
  const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
  if (!context) throw new Error("WebGPU 画布上下文不可用。");
  const raster = createRasterCanvas(scene, scale);
  const width = raster.width;
  const height = raster.height;
  canvas.width = width;
  canvas.height = height;
  context.configure({ device, format, alphaMode: "premultiplied" });

  const sourceData = raster.canvas
    .getContext("2d")!
    .getImageData(0, 0, width, height).data;
  const sourceRowBytes = width * 4;
  const bytesPerRow = Math.ceil(sourceRowBytes / 256) * 256;
  let upload: Uint8Array;
  if (bytesPerRow === sourceRowBytes) {
    upload = new Uint8Array(sourceData.buffer, sourceData.byteOffset, sourceData.byteLength);
  } else {
    upload = new Uint8Array(bytesPerRow * height);
    const source = new Uint8Array(sourceData.buffer, sourceData.byteOffset, sourceData.byteLength);
    for (let y = 0; y < height; y++) {
      upload.set(source.subarray(y * sourceRowBytes, (y + 1) * sourceRowBytes), y * bytesPerRow);
    }
  }

  let sourceTexture: GPUTexture | null = null;
  try {
    sourceTexture = device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: "rgba8unorm",
      usage: GPU_TEXTURE_USAGE.COPY_DST | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    device.queue.writeTexture(
      { texture: sourceTexture },
      upload as unknown as GPUAllowSharedBufferSource,
      { offset: 0, bytesPerRow, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 },
    );
    const sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });
    const shaderModule = device.createShaderModule({ code: WGSL_SHADER });
    const pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: shaderModule, entryPoint: "vs" },
      fragment: { module: shaderModule, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: sourceTexture.createView() },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone?.();
  } finally {
    sourceTexture?.destroy();
  }
  return { width, height, scale, backend: "webgpu" };
}

/**
 * 在目标画布上使用任意浏览器 GPU/Canvas 后端渲染场景。
 *
 * @param backend 浏览器渲染后端名称。
 * @param canvas 目标画布元素。
 * @param scene 待渲染的场景。
 * @param options 浏览器渲染选项，可指定缩放比例。
 * @returns 包含画布像素宽高、缩放比例与实际后端名称的渲染信息。
 * @throws 当后端名称未知或对应后端的渲染过程失败时抛出错误。
 */
export async function renderBrowserScene(
  backend: BrowserBackend,
  canvas: HTMLCanvasElement,
  scene: Scene,
  options: BrowserRenderOptions = {},
): Promise<BrowserRenderInfo> {
  if (backend === "canvas2d") return renderCanvas2D(canvas, scene, options);
  if (backend === "webgl") return renderWebGL(canvas, scene, options);
  if (backend === "webgpu") return renderWebGPU(canvas, scene, options);
  throw new Error(`未知的浏览器渲染后端：${String(backend)}`);
}
