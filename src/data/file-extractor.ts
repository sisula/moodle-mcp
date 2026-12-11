import zlib from 'zlib';

export interface ExtractedFileResult {
  filename: string;
  content_type: string;
  format: 'pdf' | 'pptx' | 'docx' | 'xlsx' | 'html' | 'text' | 'unsupported';
  size_bytes: number;
  char_count: number;
  truncated: boolean;
  text: string;
  note?: string;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITY_MAP[code.toLowerCase()] ?? m;
  });
}

export function stripHtmlToText(html: string): string {
  return decodeXmlEntities(
    html
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
  ).trim();
}

/* ---------- Minimal Zero-Dependency ZIP Reader (for DOCX / PPTX / XLSX) ---------- */

function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries && cdOffset + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(cdOffset + 10);
    const compressedSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);

    const name = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) continue;

    const raw = buf.subarray(dataStart, dataEnd);
    try {
      if (compressionMethod === 0) {
        entries.set(name, raw);
      } else if (compressionMethod === 8) {
        entries.set(name, zlib.inflateRawSync(raw));
      }
    } catch {
      /* skip corrupt entry */
    }
  }
  return entries;
}

function extractDocxText(buf: Buffer): string {
  const entries = readZipEntries(buf);
  const xml = entries.get('word/document.xml')?.toString('utf8');
  if (!xml) return '';
  return decodeXmlEntities(
    xml
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
  ).trim();
}

function extractPptxText(buf: Buffer): string {
  const entries = readZipEntries(buf);
  const slides = Array.from(entries.keys())
    .map((k) => {
      const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(k);
      return m ? { key: k, num: Number(m[1]) } : null;
    })
    .filter((x): x is { key: string; num: number } => x !== null)
    .sort((a, b) => a.num - b.num);

  const chunks: string[] = [];
  for (const slide of slides) {
    const xml = entries.get(slide.key)?.toString('utf8') ?? '';
    const runs = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter(Boolean);
    if (runs.length > 0) {
      chunks.push(`--- Slide ${slide.num} ---\n${runs.join('\n')}`);
    }
  }
  return chunks.join('\n\n').trim();
}

function extractXlsxText(buf: Buffer): string {
  const entries = readZipEntries(buf);
  const xml = entries.get('xl/sharedStrings.xml')?.toString('utf8');
  if (!xml) return '';
  return Array.from(xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g))
    .map((m) => decodeXmlEntities(m[1]).trim())
    .filter(Boolean)
    .join('\n');
}

/* ---------- Minimal Zero-Dependency PDF Text Extractor (FlateDecode + Per-Font ToUnicode CMap + TJ/Tj) ---------- */

interface PdfCMap {
  map: Map<string, string>;
  has2Byte: boolean;
  has1Byte: boolean;
}

interface PdfObjectEntry {
  body: string;
  dict: string;
  streamRaw?: Buffer;
  streamDecoded?: string;
}

function decodePdfLiteralBytes(raw: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === 'n') bytes.push(0x0a);
    else if (next === 'r') bytes.push(0x0d);
    else if (next === 't') bytes.push(0x09);
    else if (next === 'b') bytes.push(0x08);
    else if (next === 'f') bytes.push(0x0c);
    else if (next === '(' || next === ')' || next === '\\') bytes.push(next.charCodeAt(0));
    else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i++;
    } else if (/[0-7]/.test(next)) {
      let oct = next;
      if (/[0-7]/.test(raw[i + 1] ?? '')) oct += raw[++i];
      if (/[0-7]/.test(raw[i + 1] ?? '')) oct += raw[++i];
      bytes.push(parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(next.charCodeAt(0) & 0xff);
    }
  }
  return bytes;
}

function decodeHexToUnicode(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  // UTF-16BE with BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  // Standard ToUnicode UTF-16BE (2+ even bytes, e.g. <0047>, <2013>, or ligatures <00660069>)
  if (bytes.length >= 2 && bytes.length % 2 === 0) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  return bytes.toString('latin1');
}

function parseToUnicodeCMap(text: string): PdfCMap {
  const map = new Map<string, string>();
  let has1Byte = false;
  let has2Byte = false;

  const setKey = (hexKey: string, val: string) => {
    const k = hexKey.toUpperCase();
    map.set(k, val);
    if (k.length === 4) has2Byte = true;
    else if (k.length === 2) has1Byte = true;
  };

  // beginbfchar ... endbfchar
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      setKey(pair[1], decodeHexToUnicode(pair[2]));
    }
  }

  // beginbfrange ... endbfrange (both <start> <end> <dst> and <start> <end> [<dst1> <dst2> ...])
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1];
    // Array form: <start> <end> [<hex> ...]
    for (const range of body.matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g
    )) {
      const start = parseInt(range[1], 16);
      const end = parseInt(range[2], 16);
      const width = range[1].length;
      const targets = Array.from(range[3].matchAll(/<([0-9a-fA-F]+)>/g)).map((m) => m[1]);
      const count = Math.min(end - start + 1, targets.length, 512);
      for (let i = 0; i < count; i++) {
        setKey((start + i).toString(16).padStart(width, '0'), decodeHexToUnicode(targets[i]));
      }
    }
    // Sequential form: <start> <end> <dst>
    for (const range of body.matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g
    )) {
      const start = parseInt(range[1], 16);
      const end = parseInt(range[2], 16);
      const width = range[1].length;
      const dstClean = range[3].replace(/\s+/g, '');
      const baseText = decodeHexToUnicode(dstClean);
      if (end - start <= 512 && baseText.length > 0) {
        if (baseText.length === 1) {
          const baseCp = baseText.codePointAt(0)!;
          for (let c = start, offset = 0; c <= end; c++, offset++) {
            setKey(c.toString(16).padStart(width, '0'), String.fromCodePoint(baseCp + offset));
          }
        } else {
          // Multi-code-unit string: increment final code unit per PDF spec
          const prefix = baseText.slice(0, -1);
          const lastCode = baseText.charCodeAt(baseText.length - 1);
          for (let c = start, offset = 0; c <= end; c++, offset++) {
            setKey(
              c.toString(16).padStart(width, '0'),
              prefix + String.fromCharCode(lastCode + offset)
            );
          }
        }
      }
    }
  }

  return { map, has2Byte, has1Byte };
}

function decodeBytesWithCMap(bytes: number[], cmap: PdfCMap | undefined, isMacRoman = false): string {
  if (bytes.length === 0) return '';
  if (cmap && cmap.map.size > 0) {
    let out = '';
    let matched = 0;
    let i = 0;
    while (i < bytes.length) {
      if (cmap.has2Byte && i + 1 < bytes.length) {
        const k4 =
          bytes[i].toString(16).toUpperCase().padStart(2, '0') +
          bytes[i + 1].toString(16).toUpperCase().padStart(2, '0');
        const hit4 = cmap.map.get(k4);
        if (hit4 !== undefined) {
          out += hit4;
          matched++;
          i += 2;
          continue;
        }
      }
      if (cmap.has1Byte) {
        const k2 = bytes[i].toString(16).toUpperCase().padStart(2, '0');
        const hit2 = cmap.map.get(k2);
        if (hit2 !== undefined) {
          out += hit2;
          matched++;
          i += 1;
          continue;
        }
      }
      // Unmapped byte: advance by 2 if strictly 2-byte cmap, otherwise keep readable ASCII or skip
      if (cmap.has2Byte && !cmap.has1Byte && i + 1 < bytes.length) {
        i += 2;
      } else {
        const b = bytes[i];
        if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
        i += 1;
      }
    }
    if (matched > 0) return out;
  }

  // Fallback for standard single-byte encodings (WinAnsi / MacRoman / Latin1)
  let out = '';
  for (const b of bytes) {
    if (isMacRoman && b === 0xa5) out += '•';
    else if (b === 0x95) out += '•';
    else if (b === 0x96) out += '–';
    else if (b === 0x97) out += '—';
    else if (b === 0x91 || b === 0x92) out += "'";
    else if (b === 0x93 || b === 0x94) out += '"';
    else out += String.fromCharCode(b);
  }
  return out;
}

function hexStringToBytes(hex: string): number[] {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return [];
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes: number[] = [];
  for (let i = 0; i + 1 < padded.length; i += 2) {
    bytes.push(parseInt(padded.slice(i, i + 2), 16));
  }
  return bytes;
}

function inflatePdfStream(raw: Buffer, dict: string): string | null {
  if (/\/FlateDecode\b/.test(dict)) {
    try {
      return zlib.inflateSync(raw).toString('latin1');
    } catch {
      try {
        return zlib.inflateRawSync(raw).toString('latin1');
      } catch {
        return null;
      }
    }
  }
  if (/\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dict)) {
    return null;
  }
  return raw.toString('latin1');
}

function extractBalancedDict(source: string, startIndex: number): string {
  if (source[startIndex] !== '<' || source[startIndex + 1] !== '<') return '';
  let depth = 0;
  for (let i = startIndex; i < source.length - 1; i++) {
    if (source[i] === '<' && source[i + 1] === '<') {
      depth++;
      i++;
    } else if (source[i] === '>' && source[i + 1] === '>') {
      depth--;
      i++;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  return source.slice(startIndex);
}

function parsePdfObjects(latin: string): Map<number, PdfObjectEntry> {
  const objects = new Map<number, PdfObjectEntry>();
  const objRe = /(?:^|[\r\n])(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let m: RegExpExecArray | null;

  while ((m = objRe.exec(latin)) !== null) {
    const num = parseInt(m[1], 10);
    const body = m[2];
    const dictStart = body.indexOf('<<');
    const dict = dictStart >= 0 ? extractBalancedDict(body, dictStart) : '';

    let streamRaw: Buffer | undefined;
    let streamDecoded: string | undefined;
    const streamKeyword = /\bstream\r?\n/.exec(body);
    if (streamKeyword) {
      const start = streamKeyword.index + streamKeyword[0].length;
      const end = body.lastIndexOf('endstream');
      if (end > start) {
        let sliceEnd = end;
        if (sliceEnd > start && body[sliceEnd - 1] === '\n') sliceEnd--;
        if (sliceEnd > start && body[sliceEnd - 1] === '\r') sliceEnd--;
        streamRaw = Buffer.from(body.slice(start, sliceEnd), 'latin1');
        const dec = inflatePdfStream(streamRaw, dict);
        if (dec !== null) streamDecoded = dec;
      }
    }

    objects.set(num, { body, dict, streamRaw, streamDecoded });
  }

  // Also unpack PDF 1.5+ compressed object streams (/Type /ObjStm)
  for (const entry of Array.from(objects.values())) {
    if (!/\/Type\s*\/ObjStm\b/.test(entry.dict) || !entry.streamDecoded) continue;
    const nMatch = /\/N\s+(\d+)/.exec(entry.dict);
    const firstMatch = /\/First\s+(\d+)/.exec(entry.dict);
    if (!nMatch || !firstMatch) continue;
    const count = parseInt(nMatch[1], 10);
    const first = parseInt(firstMatch[1], 10);
    const header = entry.streamDecoded.slice(0, first).trim().split(/\s+/);
    const pairs: Array<{ objNum: number; offset: number }> = [];
    for (let i = 0; i < count && i * 2 + 1 < header.length; i++) {
      pairs.push({
        objNum: parseInt(header[i * 2], 10),
        offset: parseInt(header[i * 2 + 1], 10),
      });
    }
    for (let i = 0; i < pairs.length; i++) {
      const { objNum, offset } = pairs[i];
      if (objects.has(objNum)) continue;
      const start = first + offset;
      const end = i + 1 < pairs.length ? first + pairs[i + 1].offset : entry.streamDecoded.length;
      const subBody = entry.streamDecoded.slice(start, end);
      const dictStart = subBody.indexOf('<<');
      const dict = dictStart >= 0 ? extractBalancedDict(subBody, dictStart) : '';
      objects.set(objNum, { body: subBody, dict });
    }
  }

  return objects;
}

interface FontInfo {
  cmap?: PdfCMap;
  isMacRoman: boolean;
}

function buildFontTableFromDict(
  fontDictStr: string,
  objects: Map<number, PdfObjectEntry>,
  cmapCache: Map<number, PdfCMap>
): Map<string, FontInfo> {
  const table = new Map<string, FontInfo>();
  for (const fm of fontDictStr.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const fontName = fm[1];
    const fontObjNum = parseInt(fm[2], 10);
    const fontObj = objects.get(fontObjNum);
    if (!fontObj) continue;

    let cmap: PdfCMap | undefined;
    const toUniMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(fontObj.dict || fontObj.body);
    if (toUniMatch) {
      const uNum = parseInt(toUniMatch[1], 10);
      cmap = cmapCache.get(uNum);
      if (!cmap) {
        const uObj = objects.get(uNum);
        if (uObj?.streamDecoded) {
          cmap = parseToUnicodeCMap(uObj.streamDecoded);
          cmapCache.set(uNum, cmap);
        }
      }
    }

    const isMacRoman = /\/Encoding\s*\/MacRomanEncoding\b/.test(fontObj.dict || fontObj.body);
    table.set(fontName, { cmap, isMacRoman });
  }
  return table;
}

function resolveResourceFonts(
  dictOrBody: string,
  objects: Map<number, PdfObjectEntry>,
  cmapCache: Map<number, PdfCMap>
): Map<string, FontInfo> {
  // Resolve /Resources (inline dict or indirect reference)
  let resDict = dictOrBody;
  const resRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(dictOrBody);
  if (resRef) {
    const resObj = objects.get(parseInt(resRef[1], 10));
    if (resObj) resDict = resObj.dict || resObj.body;
  } else {
    const resInline = /\/Resources\s*<</.exec(dictOrBody);
    if (resInline) {
      resDict = extractBalancedDict(dictOrBody, resInline.index + resInline[0].length - 2);
    }
  }

  // Resolve /Font (inline dict or indirect reference)
  const fontRef = /\/Font\s+(\d+)\s+\d+\s+R/.exec(resDict);
  if (fontRef) {
    const fObj = objects.get(parseInt(fontRef[1], 10));
    if (fObj) return buildFontTableFromDict(fObj.dict || fObj.body, objects, cmapCache);
  }
  const fontInline = /\/Font\s*<</.exec(resDict);
  if (fontInline) {
    const fDict = extractBalancedDict(resDict, fontInline.index + fontInline[0].length - 2);
    return buildFontTableFromDict(fDict, objects, cmapCache);
  }
  return new Map();
}

function readPdfLiteralAt(s: string, startParen: number): { raw: string; endIndex: number } {
  let depth = 0;
  let i = startParen;
  let raw = '';
  for (; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      raw += ch;
      if (i + 1 < s.length) raw += s[++i];
      continue;
    }
    if (ch === '(') {
      if (depth > 0) raw += ch;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return { raw, endIndex: i + 1 };
      raw += ch;
    } else {
      raw += ch;
    }
  }
  return { raw, endIndex: s.length };
}

function extractTextFromContentStream(
  stream: string,
  fontTable: Map<string, FontInfo>,
  fallbackCMap?: PdfCMap
): string {
  const lines: string[] = [];
  let currentLine = '';
  let currentFont: FontInfo | undefined;
  let lastY: number | null = null;

  const flushLine = () => {
    const trimmed = currentLine.trim();
    if (trimmed) lines.push(trimmed);
    currentLine = '';
  };

  const decodeLiteral = (raw: string): string => {
    const bytes = decodePdfLiteralBytes(raw);
    return decodeBytesWithCMap(bytes, currentFont?.cmap, currentFont?.isMacRoman);
  };

  const decodeHex = (hex: string): string => {
    const bytes = hexStringToBytes(hex);
    const cmap = currentFont?.cmap ?? fallbackCMap;
    if (cmap && cmap.map.size > 0) {
      return decodeBytesWithCMap(bytes, cmap, currentFont?.isMacRoman);
    }
    return decodeHexToUnicode(hex);
  };

  // Tokenize content stream safely (handles nested parens, hex strings, arrays, names, numbers, operators)
  const operands: Array<{ type: 'literal' | 'hex' | 'array' | 'name' | 'num'; value: any }> = [];
  let i = 0;
  const len = stream.length;

  while (i < len) {
    const ch = stream[i];

    // Skip whitespace
    if (ch <= ' ') {
      i++;
      continue;
    }

    // Skip PDF comments
    if (ch === '%') {
      while (i < len && stream[i] !== '\n' && stream[i] !== '\r') i++;
      continue;
    }

    // Literal string (...)
    if (ch === '(') {
      const { raw, endIndex } = readPdfLiteralAt(stream, i);
      operands.push({ type: 'literal', value: raw });
      i = endIndex;
      continue;
    }

    // Dict <<...>> or hex string <...>
    if (ch === '<') {
      if (stream[i + 1] === '<') {
        const dict = extractBalancedDict(stream, i);
        i += Math.max(dict.length, 2);
        continue;
      }
      const close = stream.indexOf('>', i + 1);
      if (close === -1) break;
      operands.push({ type: 'hex', value: stream.slice(i + 1, close) });
      i = close + 1;
      continue;
    }

    // Array [...] (used by TJ)
    if (ch === '[') {
      const items: Array<{ type: 'literal' | 'hex' | 'num'; value: any }> = [];
      i++;
      while (i < len && stream[i] !== ']') {
        const c = stream[i];
        if (c <= ' ') {
          i++;
        } else if (c === '(') {
          const { raw, endIndex } = readPdfLiteralAt(stream, i);
          items.push({ type: 'literal', value: raw });
          i = endIndex;
        } else if (c === '<') {
          const close = stream.indexOf('>', i + 1);
          if (close === -1) break;
          items.push({ type: 'hex', value: stream.slice(i + 1, close) });
          i = close + 1;
        } else if (c === '-' || c === '+' || c === '.' || (c >= '0' && c <= '9')) {
          const start = i;
          i++;
          while (i < len && (stream[i] === '.' || (stream[i] >= '0' && stream[i] <= '9'))) i++;
          items.push({ type: 'num', value: parseFloat(stream.slice(start, i)) });
        } else {
          i++;
        }
      }
      if (i < len && stream[i] === ']') i++;
      operands.push({ type: 'array', value: items });
      continue;
    }

    // Name /Foo
    if (ch === '/') {
      const start = ++i;
      while (i < len && stream[i] > ' ' && !'()<>[]{}/%'.includes(stream[i])) i++;
      operands.push({ type: 'name', value: stream.slice(start, i) });
      continue;
    }

    // Number
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) {
      const start = i;
      i++;
      while (i < len && (stream[i] === '.' || (stream[i] >= '0' && stream[i] <= '9'))) i++;
      operands.push({ type: 'num', value: parseFloat(stream.slice(start, i)) });
      continue;
    }

    // Operator keyword
    const start = i;
    while (i < len && stream[i] > ' ' && !'()<>[]{}/%'.includes(stream[i])) i++;
    const op = stream.slice(start, i);

    if (op === 'Tf') {
      // /FontName size Tf
      const nameOp = [...operands].reverse().find((o) => o.type === 'name');
      if (nameOp) {
        currentFont = fontTable.get(String(nameOp.value));
      }
    } else if (op === 'Tm') {
      // a b c d e f Tm — f is Y coordinate
      const nums = operands.filter((o) => o.type === 'num').map((o) => Number(o.value));
      if (nums.length >= 6) {
        const y = nums[nums.length - 1];
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          flushLine();
        }
        lastY = y;
      }
    } else if (op === 'Td' || op === 'TD') {
      const nums = operands.filter((o) => o.type === 'num').map((o) => Number(o.value));
      if (nums.length >= 2) {
        const ty = nums[nums.length - 1];
        if (Math.abs(ty) > 2) {
          flushLine();
        }
        if (lastY !== null) lastY += ty;
      }
    } else if (op === 'T*') {
      flushLine();
    } else if (op === 'Tj' || op === "'" || op === '"') {
      if (op === "'" || op === '"') flushLine();
      const strOp = [...operands].reverse().find((o) => o.type === 'literal' || o.type === 'hex');
      if (strOp) {
        currentLine +=
          strOp.type === 'literal' ? decodeLiteral(strOp.value) : decodeHex(strOp.value);
      }
    } else if (op === 'TJ') {
      const arrOp = [...operands].reverse().find((o) => o.type === 'array');
      if (arrOp) {
        for (const item of arrOp.value as Array<{ type: string; value: any }>) {
          if (item.type === 'literal') currentLine += decodeLiteral(item.value);
          else if (item.type === 'hex') currentLine += decodeHex(item.value);
          else if (item.type === 'num' && item.value < -140) currentLine += ' ';
        }
      }
    }

    operands.length = 0;
  }

  flushLine();
  return lines.join('\n');
}

function extractPdfText(buf: Buffer): string {
  const latin = buf.toString('latin1');
  const objects = parsePdfObjects(latin);
  const cmapCache = new Map<number, PdfCMap>();

  // Build global fallback font table from any /Font dict in the document
  const globalFonts = new Map<string, FontInfo>();
  for (const obj of objects.values()) {
    const fonts = resolveResourceFonts(obj.dict || obj.body, objects, cmapCache);
    for (const [k, v] of fonts) {
      if (!globalFonts.has(k)) globalFonts.set(k, v);
    }
  }

  // Extract text page-by-page using each page's own /Resources /Font mapping
  const pageTexts: string[] = [];
  const usedContentObjs = new Set<number>();

  for (const obj of objects.values()) {
    if (!/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) continue;

    const pageFonts = new Map<string, FontInfo>(globalFonts);
    const localFonts = resolveResourceFonts(obj.dict, objects, cmapCache);
    for (const [k, v] of localFonts) pageFonts.set(k, v);

    // Resolve /Contents (single ref `N 0 R` or array `[ N 0 R M 0 R ]`)
    const contentRefs: number[] = [];
    const arrMatch = /\/Contents\s*\[([\s\S]*?)\]/.exec(obj.dict);
    if (arrMatch) {
      for (const r of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
        contentRefs.push(parseInt(r[1], 10));
      }
    } else {
      const singleMatch = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(obj.dict);
      if (singleMatch) contentRefs.push(parseInt(singleMatch[1], 10));
    }

    const combinedStreams: string[] = [];
    for (const refNum of contentRefs) {
      usedContentObjs.add(refNum);
      const cObj = objects.get(refNum);
      if (cObj?.streamDecoded) combinedStreams.push(cObj.streamDecoded);
    }

    if (combinedStreams.length > 0) {
      const text = extractTextFromContentStream(combinedStreams.join('\n'), pageFonts);
      if (text) pageTexts.push(text);
    }
  }

  // Fallback for minimal / headerless / non-standard PDFs without /Type /Page dictionaries
  if (pageTexts.length === 0) {
    let fallbackCMap: PdfCMap | undefined;
    for (const obj of objects.values()) {
      if (
        obj.streamDecoded &&
        (obj.streamDecoded.includes('begincmap') ||
          obj.streamDecoded.includes('beginbfchar') ||
          obj.streamDecoded.includes('beginbfrange'))
      ) {
        fallbackCMap = parseToUnicodeCMap(obj.streamDecoded);
        break;
      }
    }
    for (const [objNum, obj] of objects.entries()) {
      if (usedContentObjs.has(objNum) || !obj.streamDecoded) continue;
      if (
        obj.streamDecoded.includes('BT') &&
        (obj.streamDecoded.includes('Tj') || obj.streamDecoded.includes('TJ'))
      ) {
        const text = extractTextFromContentStream(obj.streamDecoded, globalFonts, fallbackCMap);
        if (text) pageTexts.push(text);
      }
    }
    if (pageTexts.length === 0 && latin.includes('BT')) {
      const text = extractTextFromContentStream(latin, globalFonts, fallbackCMap);
      if (text) pageTexts.push(text);
    }
  }

  return pageTexts
    .join('\n\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\uFFFF]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------- Public Entrypoint ---------- */

export function extractTextFromFile(
  buffer: Buffer,
  filename: string,
  contentType: string,
  maxChars = 24_000
): ExtractedFileResult {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();

  let format: ExtractedFileResult['format'] = 'unsupported';
  let text = '';
  let note: string | undefined;

  if (ext === 'pdf' || mime === 'application/pdf') {
    format = 'pdf';
    text = extractPdfText(buffer);
    if (!text) {
      note =
        'No selectable text was found in this PDF (it may be a scanned image PDF or use custom embedded font encoding).';
    }
  } else if (
    ext === 'pptx' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    format = 'pptx';
    text = extractPptxText(buffer);
  } else if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    format = 'docx';
    text = extractDocxText(buffer);
  } else if (
    ext === 'xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    format = 'xlsx';
    text = extractXlsxText(buffer);
  } else if (ext === 'html' || ext === 'htm' || mime === 'text/html') {
    format = 'html';
    text = stripHtmlToText(buffer.toString('utf8'));
  } else if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    ['txt', 'md', 'csv', 'json', 'xml', 'sql', 'py', 'java', 'js', 'ts', 'c', 'cpp', 'h', 'css', 'sh', 'yaml', 'yml'].includes(ext)
  ) {
    format = 'text';
    text = buffer.toString('utf8').trim();
  } else {
    note = `Binary format '${ext || mime || 'unknown'}' cannot be converted to plain text. Supported formats: PDF, PPTX, DOCX, XLSX, HTML, TXT, Markdown, CSV, JSON, and source code files.`;
  }

  const truncated = text.length > maxChars;
  const sliced = truncated ? text.slice(0, maxChars) : text;

  return {
    filename,
    content_type: mime || 'application/octet-stream',
    format,
    size_bytes: buffer.length,
    char_count: sliced.length,
    truncated,
    text: sliced,
    ...(note ? { note } : {}),
  };
}
