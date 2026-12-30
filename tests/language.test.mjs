import test from "node:test";
import assert from "node:assert/strict";
import {
  accentFromPattern,
  accentGlyph,
  analyze,
  countMoras,
  formatSoundTime,
  getDefaultDictionary,
  isKanaText,
  joinChunksRomaji,
  kanaToRomaji,
  lookupSentence,
  lookupWord,
  parsePitch,
  parseSoundTime,
  parseSoundTimeline,
  pitchFromAccent,
  pitchToTone,
  splitMoras,
  toHiragana,
  toKatakana,
} from "../dist/index.js";

test("核心入口导入后可直接分析，且不暴露手动初始化接口", async () => {
  const api = await import("../dist/index.js");
  assert.equal("initJapaneseDictionary" in api, false);
  const result = api.analyze("今日はいい天気ですね。");
  assert.equal(result.kana, "きょうはいいてんきですね。");
  assert.deepEqual(result.unknownKanji, []);
});

test("kana helpers: script conversion, kana detection and mora splitting", () => {
  assert.equal(toHiragana("コーヒー・ヴァイオリン"), "こーひー・ゔぁいおりん");
  assert.equal(toKatakana("こんにちは"), "コンニチハ");
  assert.equal(isKanaText("きょう"), true);
  assert.equal(isKanaText("今日"), false);
  assert.equal(isKanaText(""), false);
  assert.deepEqual(splitMoras("きょう"), ["きょ", "う"]);
  assert.deepEqual(splitMoras("コーヒー"), ["コ", "ー", "ヒ", "ー"]);
  assert.deepEqual(splitMoras("がっこう"), ["が", "っ", "こ", "う"]);
  assert.equal(countMoras("かたつむり"), 5);
  assert.equal(countMoras("ちょっと"), 3);
});

test("Hepburn romaji: yoon, sokuon, hatsuon, long vowels and loanwords", () => {
  const cases = [
    ["きょう", "kyō"],
    ["がっこう", "gakkō"],
    ["しんよう", "shin'yō"],
    ["コーヒー", "kōhī"],
    ["パーティー", "pātī"],
    ["まっちゃ", "matcha"],
    ["いっしょ", "issho"],
    ["ちょっと", "chotto"],
    ["おはようございます", "ohayōgozaimasu"],
    ["でんしゃ", "densha"],
    ["フォーク", "fōku"],
    ["ファイル", "fairu"],
    ["ティー", "tī"],
    ["ヴァイオリン", "vaiorin"],
    ["とうきょう", "tōkyō"],
    ["まいにち", "mainichi"],
  ];
  for (const [kana, expected] of cases) {
    assert.equal(kanaToRomaji(kana), expected, kana);
  }
  assert.equal(kanaToRomaji("コーヒー", { longVowels: false }), "koohii");
});

test("pitch contour from accent nucleus covers heiban, atamadaka, nakadaka and odaka", () => {
  assert.deepEqual(pitchFromAccent(0, 4), { moras: [0, 1, 1, 1], particle: 1, accent: 0 });
  assert.deepEqual(pitchFromAccent(1, 4), { moras: [1, 0, 0, 0], particle: 0, accent: 1 });
  assert.deepEqual(pitchFromAccent(2, 4), { moras: [0, 1, 0, 0], particle: 0, accent: 2 });
  assert.deepEqual(pitchFromAccent(3, 4), { moras: [0, 1, 1, 0], particle: 0, accent: 3 });
  assert.deepEqual(pitchFromAccent(4, 4), { moras: [0, 1, 1, 1], particle: 0, accent: 4 });
  assert.deepEqual(pitchFromAccent(0, 1), { moras: [0], particle: 1, accent: 0 });
  assert.deepEqual(pitchFromAccent(1, 1), { moras: [1], particle: 0, accent: 1 });
});

test("parsePitch accepts digit tone strings with a particle bit and accent shorthand", () => {
  const atamadaka = parsePitch({ tone: "100" }, 2);
  assert.deepEqual(atamadaka, { moras: [1, 0], particle: 0, accent: 1, rawTone: "100" });
  const heiban = parsePitch({ tone: "0111" }, 3);
  assert.equal(heiban.accent, 0);
  assert.deepEqual(heiban.moras, [0, 1, 1]);
  assert.equal(heiban.particle, 1);
  const nakadaka = parsePitch({ tone: "0100" }, 3);
  assert.equal(nakadaka.accent, 2);
  assert.equal(nakadaka.particle, 0);
  const odaka = parsePitch({ tone: "0110" }, 3);
  assert.equal(odaka.accent, 3);
  assert.equal(odaka.particle, 0);
  assert.equal(parsePitch({ accent: 3 }, 4).accent, 3);
  assert.equal(pitchToTone(parsePitch({ accent: 1 }, 4)), "10000");
  assert.equal(parsePitch({ tone: "010" }, 3).accent, 2);
  assert.deepEqual(parsePitch({ tone: "bad", accent: 2 }, 3).moras, [0, 1, 0]);
  assert.equal(parsePitch({ tone: "bad" }, 3), undefined);
  assert.equal(parsePitch(undefined, 3), undefined);
  assert.equal(accentFromPattern([0, 1, 1], 1), 0);
  assert.equal(accentFromPattern([0, 1, 1], 0), 3);
  assert.equal(accentFromPattern([1, 0, 0], 0), 1);
  assert.equal(accentGlyph(0), "⓪");
  assert.equal(accentGlyph(1), "①");
  assert.equal(accentGlyph(20), "⑳");
  assert.equal(accentGlyph(21), "21");
});

test("默认词典为空，调用方仍可通过自定义词典提供词条、句子与声调", () => {
  const fallback = getDefaultDictionary();
  assert.equal(fallback.words.length, 0);
  assert.equal(fallback.sentences.length, 0);
  assert.equal(lookupWord("今日"), undefined);
  assert.equal(lookupSentence("今日はいい天気ですね。"), undefined);

  const text = "今日はいい天気ですね。";
  const dictionary = {
    version: 1,
    title: "测试用自定义词典",
    source: "ja",
    target: "zh",
    words: [
      {
        surface: "今日",
        kana: "きょう",
        romaji: "kyō",
        accent: 1,
        ruby: "distributed",
      },
      {
        surface: "天気",
        kana: "てんき",
        accent: 2,
        chinese: "天气",
      },
      {
        surface: "いい",
        kana: "いい",
        chinese: "好",
      },
    ],
    sentences: [
      {
        surface: text,
        kana: "きょうはいいてんきですね。",
        romaji: "kyō wa ii tenki desu ne.",
      },
    ],
  };
  assert.equal(lookupWord("今日", dictionary)?.kana, "きょう");
  assert.equal(lookupSentence(text, dictionary)?.romaji, "kyō wa ii tenki desu ne.");
  const result = analyze(text, dictionary);
  assert.equal(result.source, "sentence");
  assert.equal(result.kana, "きょうはいいてんきですね。");
  assert.equal(result.romaji, "kyō wa ī tenki desu ne.");
  const today = result.chunks[0];
  assert.equal(today.pitch.accent, 1);
  assert.equal(today.pitchDerived, undefined, "声调来自自定义词典，不是自动猜测");
  const wa = result.chunks[1];
  assert.equal(wa.pitchDerived, true, "后续助词可延续自定义词条的声调");
  assert.equal(wa.pitchGroupEnd, true);
  const weather = result.chunks.find((chunk) => chunk.base === "天気");
  assert.equal(weather?.pitch?.accent, 2, "自定义词条音调覆盖内置音调");
  assert.equal(weather?.pitchDerived, undefined);
  assert.equal(weather?.chinese, "天气");
  const ii = result.chunks.find((chunk) => chunk.base === "いい");
  assert.equal(ii?.pitch?.accent, 1, "未显式提供音调的自定义词条回退内置音调");
  assert.equal(ii?.chinese, "好");
});

test("IPADIC analysis returns readings, romaji and built-in pitch", () => {
  const result = analyze("北京大学の留学生と一緒に歌舞伎町へ行きました。");
  assert.ok(result.kana.includes("ぺきんだいがく"));
  assert.ok(result.romaji.includes("kabukichō"));
  assert.deepEqual(result.unknownKanji, []);
  assert.equal(result.chunks.find((chunk) => chunk.base === "北京")?.pitch?.accent, 1);
  assert.equal(result.chunks.find((chunk) => chunk.base === "行きました")?.pitch?.accent, 3);
  assert.ok(result.chunks.every((chunk) => chunk.romaji.length > 0));
  assert.ok(result.chunks.every((chunk) => chunk.chinese === undefined), "默认分析不附带中文释义");
});

test("内置音调覆盖常用词、活用形与助动词组合", () => {
  const plain = analyze("今日はいい天気ですね。");
  for (const surface of ["今日", "いい", "天気"]) {
    assert.equal(plain.chunks.find((chunk) => chunk.base === surface)?.pitch?.accent, 1, surface);
  }
  assert.equal(plain.chunks.find((chunk) => chunk.base === "は")?.pitchDerived, true);

  const expected = new Map([
    ["行きました", 3],
    ["食べました", 3],
    ["高かったです", 2],
    ["行かなかった", 3],
    ["食べなかった", 2],
    ["赤かったです", 2],
    ["美しかったです", 4],
  ]);
  for (const [text, accent] of expected) {
    const chunk = analyze(text).chunks.find((item) => item.base === text);
    assert.equal(chunk?.pitch?.accent, accent, `${text} 的音调型`);
  }

  const library = analyze("図書館へ行きました。");
  assert.equal(library.chunks.find((chunk) => chunk.base === "図書館")?.pitch?.accent, 2);
  assert.equal(library.chunks.find((chunk) => chunk.base === "行きました")?.pitch?.accent, 3);

  const unknown = analyze("龘");
  assert.equal(unknown.chunks[0]?.pitch, undefined, "未收录词不会凭空生成音调");
});

test("内置音调补充专名与地名等 IPADIC 词条", () => {
  const expected = new Map([
    ["田中", 0],
    ["鈴木", 0],
    ["高木", 0],
    ["佐藤", 1],
    ["東京", 0],
    ["大阪", 0],
    ["京都", 1],
  ]);
  for (const [surface, accent] of expected) {
    const chunk = analyze(surface).chunks.find((item) => item.base === surface);
    assert.equal(chunk?.pitch?.accent, accent, `${surface} 的音调型`);
  }
  const sentence = analyze("田中さんと鈴木さんは東京へ行きました。");
  assert.equal(sentence.chunks.find((chunk) => chunk.base === "田中")?.pitch?.accent, 0);
  assert.equal(sentence.chunks.find((chunk) => chunk.base === "鈴木")?.pitch?.accent, 0);
  assert.equal(sentence.chunks.find((chunk) => chunk.base === "東京")?.pitch?.accent, 0);
});

test("内置现代词与网络词补充读音和音调", () => {
  const sentence = analyze("アプリでSNSのツイートを見て、フォロワーとコラボする。");
  const expected = new Map([
    ["アプリ", ["あぷり", 1]],
    ["SNS", ["えすえぬえす", 5]],
    ["ツイート", ["ついーと", 2]],
    ["フォロワー", ["ふぉろわー", 0]],
    ["コラボ", ["こらぼ", 1]],
  ]);
  for (const [surface, [kana, accent]] of expected) {
    const chunk = sentence.chunks.find((item) => item.base === surface);
    assert.equal(chunk?.kana, kana, `${surface} 的读音`);
    assert.equal(chunk?.pitch?.accent, accent, `${surface} 的音调`);
  }
  assert.ok(
    sentence.chunks.some((chunk) => chunk.base === "の" && chunk.pitchDerived),
    "ASCII 词条后的助词延续同一重音短语",
  );

  const casual = analyze("今日はエモい曲を聴いて、うざい広告をミュートする。");
  assert.equal(casual.chunks.find((chunk) => chunk.base === "エモい")?.kana, "えもい");
  assert.equal(casual.chunks.find((chunk) => chunk.base === "エモい")?.pitch?.accent, 2);
  assert.equal(casual.chunks.find((chunk) => chunk.base === "うざい")?.pitch?.accent, 2);
  assert.equal(casual.chunks.find((chunk) => chunk.base === "ミュート")?.pitch?.accent, 1);

  const slang = analyze("鍵垢でディスるのはステマになる。");
  const privateAccount = slang.chunks.find((chunk) => chunk.base === "鍵垢");
  assert.equal(privateAccount?.kana, "かぎあか");
  assert.equal(privateAccount?.pos, "名词");
  assert.equal(privateAccount?.pitch?.accent, 0, "极新网络词使用模型预测音调");
  const diss = slang.chunks.find((chunk) => chunk.base === "ディスる");
  assert.equal(diss?.kana, "でぃする");
  assert.equal(diss?.pitch?.accent, 2);
  const stealthMarketing = slang.chunks.find((chunk) => chunk.base === "ステマ");
  assert.equal(stealthMarketing?.kana, "すてま");
  assert.equal(stealthMarketing?.pitch?.accent, 1);

  const pien = analyze("これはぴえんです。");
  assert.ok(
    pien.chunks.some((chunk) => chunk.base === "ぴえん" && chunk.pos === "感叹词" && chunk.pitch?.accent === 0),
  );
  const buzz = analyze("バズる");
  assert.equal(buzz.chunks.find((chunk) => chunk.base === "バズる")?.kana, "ばずる");
  assert.equal(buzz.chunks.find((chunk) => chunk.base === "バズる")?.pitch?.accent, 1);
});

test("模型预测补齐剩余 IPADIC 音调", () => {
  const expected = new Map([
    ["延々と", ["えんえんと", 0]],
    ["ありとあらゆる", [undefined, 6]],
    ["やさかろ", [undefined, 0]],
  ]);
  for (const [surface, [kana, accent]] of expected) {
    const chunk = analyze(surface).chunks.find((item) => item.base === surface);
    if (kana) assert.equal(chunk?.kana, kana);
    assert.equal(chunk?.pitch?.accent, accent, `${surface} 的预测音调`);
  }
});

test("自定义词典优先于内置现代词，缺失音调时回退内置音调", () => {
  const builtIn = analyze("アプリ").chunks.find((chunk) => chunk.base === "アプリ");
  assert.equal(builtIn?.pitch?.accent, 1);

  const explicit = analyze("アプリ", {
    version: 1,
    words: [{ surface: "アプリ", kana: "あぷり", accent: 0 }],
    sentences: [],
  }).chunks.find((chunk) => chunk.base === "アプリ");
  assert.equal(explicit?.pitch?.accent, 0, "显式自定义音调优先");

  const fallback = analyze("アプリ", {
    version: 1,
    words: [{ surface: "アプリ", kana: "あぷり" }],
    sentences: [],
  }).chunks.find((chunk) => chunk.base === "アプリ");
  assert.equal(fallback?.pitch?.accent, 1, "自定义词条未写音调时回退内置补充词音调");

  const raw = analyze("アプリ", { useDictionary: false });
  assert.equal(raw.chunks.some((chunk) => chunk.base === "アプリ"), false, "关闭词典时停用内置补充词");
});

test("raw kana runs are regrouped before romanisation; unknown kanji is reported", () => {
  const raw = analyze("きょうはいいです。", { useDictionary: false });
  assert.equal(raw.kana, "きょうはいいです。");
  assert.ok(raw.romaji.includes("kyō") && raw.romaji.includes("desu"));
  assert.equal(raw.source, "raw");
  assert.ok(raw.chunks.some((chunk) => chunk.source === "kana"));
  const unknown = analyze("今日は龘です。");
  assert.deepEqual(unknown.unknownKanji, ["龘"]);
  assert.equal(unknown.chunks.find((chunk) => chunk.base === "龘").unknown, true);
  assert.ok(analyze("今日は龘です。", { useDictionary: false }).chunks.some((chunk) => chunk.unknown));
});

test("joinChunksRomaji handles spaces and punctuation", () => {
  const chunks = [
    { base: "今日", kana: "きょう", romaji: "kyō", joinRomaji: "space", dictionary: true, source: "word" },
    { base: " ", romaji: "", joinRomaji: "none", dictionary: false, source: "space" },
    { base: "は", romaji: "wa", joinRomaji: "space", dictionary: true, source: "word" },
    { base: "。", romaji: ".", joinRomaji: "none", dictionary: false, source: "punctuation" },
  ];
  assert.equal(joinChunksRomaji(chunks), "kyō wa.");
});

test("storyboard cue parser reads timeline files", () => {
  assert.equal(parseSoundTime("0:02.701"), 2.701);
  assert.equal(parseSoundTime("1:21.000"), 81);
  assert.ok(Number.isNaN(parseSoundTime("not-a-time")));
  assert.equal(formatSoundTime(81.721), "1:21.721");
  assert.equal(formatSoundTime(2.7), "0:02.700");
  const cue = ["# 中国人", "0:01.000", "0:02.000", "", "# 日本人", "0:02.701", "0:03.601"].join("\n");
  const entries = parseSoundTimeline(cue);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], { label: "中国人", start: 1, end: 2, duration: 1 });
  assert.equal(entries[1].label, "日本人");
  assert.ok(Math.abs(entries[1].duration - 0.9) < 1e-9);
});
