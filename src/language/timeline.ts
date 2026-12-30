/**
 * 音轨提示点（cue）文件的解析器：
 *
 *   # 中国人
 *   0:01.000
 *   0:02.000
 *
 * 每个提示点包含一个标签（通常是中文释义）以及开始/结束时间戳。
 */

export interface SoundTimelineEntry {
  label: string;
  /** 距片段音频起点的秒数。 */
  start: number;
  /** 距片段音频起点的秒数。 */
  end: number;
  duration: number;
}

const TIME_RE = /^(\d+):(\d{1,2})(?:\.(\d{1,3}))?$/;

/**
 * 将 "m:ss.mmm" 格式的时间字符串解析为秒数。
 *
 * @param value 要解析的时间字符串，格式为 `m:ss` 或 `m:ss.mmm`，允许首尾空白。
 * @returns 解析得到的秒数；格式无效时返回 `NaN`。
 */
export function parseSoundTime(value: string): number {
  const match = TIME_RE.exec(value.trim());
  if (!match) return Number.NaN;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
  return minutes * 60 + seconds + fraction;
}

/**
 * 将秒数格式化为 "m:ss.mmm" 的时间字符串。
 *
 * 负数以及 `NaN`、无穷等非有限值按 0 处理；毫秒会四舍五入并限制在 999 以内。
 *
 * @param seconds 要格式化的秒数。
 * @returns 格式化后的时间字符串。
 */
export function formatSoundTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const whole = Math.floor(rest);
  const millis = Math.round((rest - whole) * 1000);
  return `${minutes}:${String(whole).padStart(2, "0")}.${String(Math.min(999, millis)).padStart(3, "0")}`;
}

/**
 * 将提示点文件解析为有序条目。每个标签下的时间会成对作为开始和结束时间；
 * 开始与结束相同的提示点保持零时长，需要可听时长的调用方可自行设置最小值。
 * 空行和非时间文本会被忽略，新标签会清除尚未配对的起始时间。
 *
 * @param text 提示点文件的文本内容。
 * @returns 按文件中出现顺序排列的提示点条目数组。
 */
export function parseSoundTimeline(text: string): SoundTimelineEntry[] {
  const entries: SoundTimelineEntry[] = [];
  let label = "";
  let pendingStart: number | null = null;

  for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      // 若在存在待配对起始提示点时遇到新标题，说明前一个提示点没有结束时间；
      // 此时应重置，而不是将不相关的时间戳配对。
      label = line.replace(/^#+\s*/, "").trim();
      pendingStart = null;
      continue;
    }
    const time = parseSoundTime(line);
    if (!Number.isFinite(time)) continue;
    if (pendingStart === null) {
      pendingStart = time;
      continue;
    }
    const start = pendingStart;
    pendingStart = null;
    const end = Math.max(time, start);
    entries.push({ label, start, end, duration: end - start });
  }
  return entries;
}
