declare module "pngjs" {
  export class PNG {
    constructor(options?: { width?: number; height?: number; colorType?: number });
    width: number;
    height: number;
    data: Buffer;
    static sync: {
      write(png: PNG, options?: { colorType?: number }): Buffer;
      read(buffer: Buffer): PNG;
    };
  }
}

declare module "@sglkc/kuromoji/src/Tokenizer.js" {
  /** kuromoji 分词器实现类；词典由库内部的嵌入式加载器提供。 */
  const Tokenizer: any;
  export default Tokenizer;
}

declare module "@sglkc/kuromoji/src/dict/DynamicDictionaries.js" {
  /** kuromoji 动态词典容器，可按原始词典缓冲区逐项装配。 */
  const DynamicDictionaries: any;
  export default DynamicDictionaries;
}
