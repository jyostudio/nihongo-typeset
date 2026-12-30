import test from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import DynamicDictionaries from "@sglkc/kuromoji/src/dict/DynamicDictionaries.js";
import { ipadicData } from "../dist/ipadic-data.js";
import { pitchData } from "../dist/pitch-data.js";

/**
 * 将内嵌 Base64 gzip 数据解码为原始字节。
 *
 * @param encoded Base64 编码的 gzip 文本。
 * @returns 解压后的字节。
 */
function decodeEmbedded(encoded) {
  return gunzipSync(Buffer.from(encoded, "base64"));
}

/**
 * 与运行时一致地规范化表层词。
 *
 * @param value 原始表层词。
 * @returns NFKC 规范化并去除首尾空白后的文本。
 */
function normalizeText(value) {
  return (value ?? "").normalize("NFKC").trim();
}

/**
 * 与运行时一致地规范化读音。
 *
 * @param value 原始读音。
 * @returns 转为平假名并去除首尾空白后的读音。
 */
function normalizeReading(value) {
  const normalized = normalizeText(value);
  let out = "";
  for (const char of normalized) {
    const code = char.codePointAt(0);
    out += code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : char;
  }
  return out.trim();
}

test("内嵌音调表覆盖全部 IPADIC 表层词与读音键", () => {
  const dictionaries = new DynamicDictionaries();
  dictionaries.loadTokenInfoDictionaries(
    new Uint8Array(decodeEmbedded(ipadicData["tid.dat.gz"])),
    new Uint8Array(decodeEmbedded(ipadicData["tid_pos.dat.gz"])),
    new Uint8Array(decodeEmbedded(ipadicData["tid_map.dat.gz"])),
  );
  const ids = new Set();
  for (const values of Object.values(dictionaries.token_info_dictionary.target_map)) {
    for (const id of values) ids.add(id);
  }
  const ipadicKeys = new Set();
  for (const id of ids) {
    const features = dictionaries.token_info_dictionary.getFeatures(String(id)).split(",");
    if (features.length < 10) continue;
    ipadicKeys.add(`${normalizeText(features[0])}\t${normalizeReading(features[8])}`);
  }
  const payload = decodeEmbedded(pitchData).toString("utf8");
  const pitchKeys = new Set();
  for (const line of payload.split("\n")) {
    if (!line || line === "#aux") break;
    if (line === "#pitch-1") continue;
    const first = line.indexOf("\t");
    const second = line.indexOf("\t", first + 1);
    if (first < 0 || second < 0) continue;
    pitchKeys.add(line.slice(0, second));
  }
  assert.equal(ipadicKeys.size, 341840, "IPADIC 表层词/读音键总数");
  const missing = [...ipadicKeys].filter((key) => !pitchKeys.has(key));
  assert.equal(missing.length, 0, `仍缺音调：${missing.slice(0, 5).join(" / ")}`);
  assert.ok(pitchKeys.has("\t"), "IPADIC 的空白记号以空键 0 占位");
});
