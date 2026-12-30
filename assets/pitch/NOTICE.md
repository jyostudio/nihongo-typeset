# 内置音调与现代词补充数据来源与许可

`src/language/pitch-data.js`（构建后为 `dist/pitch-data.js`）保存音调映射与助动词音调结合规则；`src/language/extra-lexicon.ts` 保存现代词与网络词的读音、词性与音调。两者由以下开源数据提取、过滤与合并；词典来源未覆盖的音调由 tdmelodic 预测补齐。数据不含原件的例句或释义。

## UniDic

- 来源：国语研短单位自动解析用词典「现代书写语 UniDic」CWJ 3.1.1，国立国语研究所公开档案：
  <https://clrd.ninjal.ac.jp/unidic_archive/cwj/3.1.1/unidic-cwj-3.1.1/>
- 使用文件：`lex_3_1.csv`
- 版权：Copyright (c) 2011-2021, The UniDic Consortium；Copyright (c) 2022, Teruaki Oka
- 许可：GPL / LGPL / 修改 BSD 三选一；本项目按修改 BSD 使用，完整条文见 [UNIDIC-BSD.txt](UNIDIC-BSD.txt) 与 [UNIDIC-COPYING.txt](UNIDIC-COPYING.txt)。
- 修改：抽取 `aType`、`aConType`、`aModType`，先匹配 IPADIC 已有的现代表层词与读音，再为少量可唯一确定的文语或异体条目补充音调；另有个别补充词的读音与音调取自本词表。统一读音写法并压缩。

## Kanjium

- 来源：<https://github.com/mifunetoshiro/kanjium>，文件 `data/source_files/raw/accents.txt`
- 许可：Creative Commons Attribution-ShareAlike 4.0 International；完整条文见 [KANJIUM-LICENSE.txt](KANJIUM-LICENSE.txt)。
- 致谢：Kanjium 的音调记号、助词数据等由 Uros O. 通过其免费数据库提供；Kanjium 同时致谢 EDRDG（EDICT / KANJIDIC / KRADFILE）、Tatoeba 及其他上游项目。完整说明见 Kanjium 仓库的 `README.md` 与 `LICENSE.txt`。
- 修改：仅在 UniDic 没有对应音调的 IPADIC 词条上补充主音调型；统一读音写法、过滤词条并压缩。

## NAIST-jdic

- 来源：<https://github.com/jpreprocess/naist-jdic>（Open JTalk 的 NAIST 日语词典整理版），版本 v0.1.3（commit `394af50de2da4a9c73b1bd04fab43e85bb6f03ff`），使用文件 `naist-jdic.csv` 与同仓库附带的 `unidic-csj.csv`（UniDic CSJ）。
- 校验：`naist-jdic.csv` 的 SHA-256 为 `140e0b8189732fa1e65d22079f399b895cb5d7e6ba8b1b1afed656d3fb10b84e`；`unidic-csj.csv` 为 `79b937d04de948e3163f2c644e43393fd6147e0a743d17e576a61597b33ecd56`。
- 版权：Copyright (c) 2009, Nara Institute of Science and Technology, Japan；Copyright (c) 2011-2017, The UniDic Consortium；Copyright (c) 2008-2016, Nagoya Institute of Technology Department of Computer Science。版权与免责声明详见 [NAIST-JDIC-COPYING.txt](NAIST-JDIC-COPYING.txt)。
- 许可：BSD-3-Clause；完整条文见 [NAIST-JDIC-COPYING.txt](NAIST-JDIC-COPYING.txt)。
- 修改：仅抽取带音调的词条，以 IPADIC 已有的表层词与读音键匹配，只补充音调唯一的缺失键；现代补充词的读音、词性与音调也取自这两个文件。未纳入多音调候选无法唯一确定的条目；统一读音写法并压缩。

## Wiktionary

- 来源：英文维基词典的 [エモい](https://en.wiktionary.org/wiki/%E3%82%A8%E3%83%A2%E3%81%84)、[バズる](https://en.wiktionary.org/wiki/%E3%83%90%E3%82%BA%E3%82%8B)、[ぴえん](https://en.wiktionary.org/wiki/%E3%81%B4%E3%81%88%E3%82%93)、[フォロバ](https://en.wiktionary.org/wiki/%E3%83%95%E3%82%A9%E3%83%AD%E3%83%90)、[ソシャゲ](https://en.wiktionary.org/wiki/%E3%82%BD%E3%82%B7%E3%83%A3%E3%82%B2)、[エゴサ](https://en.wiktionary.org/wiki/%E3%82%A8%E3%82%B4%E3%82%B5)、[ステマ](https://en.wiktionary.org/wiki/%E3%82%B9%E3%83%86%E3%83%9E)、[ネトゲ](https://en.wiktionary.org/wiki/%E3%83%8D%E3%83%88%E3%82%B2)、[鍵垢](https://en.wiktionary.org/wiki/%E9%8D%B5%E5%9E%A2)，以及日文维基词典的 [鍵垢](https://ja.wiktionary.org/wiki/%E9%8D%B5%E5%9E%A2) 条目（访问日期 2026-12-30）。
- 许可：Creative Commons Attribution-ShareAlike 4.0 International；完整条文见 [KANJIUM-LICENSE.txt](KANJIUM-LICENSE.txt)。
- 使用：核对 `エモい` 的东京式音调 2，以及 `ぴえん`、`フォロバ`、`ソシャゲ`、`エゴサ`、`ステマ`、`ネトゲ`、`鍵垢`、`バズる` 的读音与写法。`ディスる` 的音调采用 UniDic 条目 2。

## 现代词与网络词补充表

- 文件：`src/language/extra-lexicon.ts`（编译进入口模块），共 50 个 IPADIC 之外的词条，全部带假名读音与音调。
- 42 个词条的音调取自词典或 Wiktionary：23 个取自 NAIST-jdic，17 个取自 UniDic CSJ，1 个取自 UniDic CWJ（`ディスる`），1 个取自 Wiktionary（`エモい`）。
- 8 个极新网络词 `ぴえん`、`フォロバ`、`ソシャゲ`、`エゴサ`、`ステマ`、`ネトゲ`、`鍵垢`、`バズる` 的读音来自 Wiktionary 对应条目，音调由 tdmelodic 预测。

## tdmelodic（预测补齐）

- 用途：为 1,885 个没有可靠词典来源的 IPADIC 音调键与 8 个极新网络词生成音调。另有一个空白记号（U+3000）以空键和 0 占位，不参与实词查询；它不是预测结果。
- 来源：PKSHA Technology 的 [tdmelodic](https://github.com/PKSHATechnology-Research/tdmelodic) 项目与 PyPI 上的 [tdmelodic-torch 2.0.0](https://pypi.org/project/tdmelodic-torch/2.0.0/)；模型资源为 `net_it_2500000`。版权：Copyright (c) 2019-, PKSHA Technology Inc.；许可：BSD-3-Clause，完整条文见 [TDMELODIC-LICENSE.txt](TDMELODIC-LICENSE.txt)。
- 推理：使用 `Converter.sy2a(surface, yomi)`，上下文 UniDic 2.1.2 特征由 unidic-lite 1.0.8 提供（仅生成时使用，不是运行时依赖）。多个下降点时取最后一个下降点；无下降点时记为 0。
- 论文：H. Tachibana and Y. Katayama, “Accent Estimation of Japanese Words from Their Surfaces and Romanizations for Building Large Vocabulary Accent Dictionaries,” ICASSP 2020, <https://arxiv.org/abs/2009.09679>。
- 预测值不同于词典来源的音调，未经过逐条人工复核，可靠性较低。全部预测条目（surface、reading、accent、模型输出）见 [PREDICTED.tsv](PREDICTED.tsv)。

## 数据许可说明

由于音调数据中混有 Kanjium 的衍生内容，补充词表中混有 Wiktionary 的衍生内容，`pitch-data.js` 与 `extra-lexicon.ts` 中的相关数据（包括音调压缩载荷）按 CC BY-SA 4.0 提供；其中源自 UniDic、NAIST-jdic 与 UniDic CSJ 的部分同时保留上述 BSD 声明，由 tdmelodic 生成的预测音调保留其 BSD-3-Clause 来源声明。项目的程序代码仍按 [MIT License](../../LICENSE) 发布。
