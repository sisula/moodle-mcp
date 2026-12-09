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

/* ---------- Minimal Zero-Dependency PDF Text Extractor (FlateDecode + ToUnicode + TJ/Tj) ---------- */

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i++;
    } else if (/[0-7]/.test(next)) {
      let oct = next;
      if (/[0-7]/.test(raw[i + 1] ?? '')) oct += raw[++i];
      if (/[0-7]/.test(raw[i + 1] ?? '')) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHexToUnicode(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  // UTF-16BE BOM or 2-byte BMP glyph string
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  if (bytes.length % 2 === 0 && bytes.length >= 2 && bytes[0] === 0x00) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(i));
    }
    return out;
  }
  return bytes.toString('latin1');
}

function parseToUnicodeCMap(text: string, cmap: Map<string, string>): void {
  // beginbfchar ... endbfchar
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      cmap.set(pair[1].toUpperCase(), decodeHexToUnicode(pair[2]));
    }
  }
  // beginbfrange ... endbfrange
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(range[1], 16);
      const end = parseInt(range[2], 16);
      let dst = parseInt(range[3], 16);
      const width = range[1].length;
      if (end - start <= 512) {
        for (let c = start; c <= end; c++, dst++) {
          cmap.set(c.toString(16).toUpperCase().padStart(width, '0'), String.fromCodePoint(dst));
        }
      }
    }
  }
}

function decodeHexWithCMap(hex: string, cmap: Map<string, string>): string {
  const clean = hex.replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  if (cmap.size > 0) {
    let mapped = '';
    let matched = 0;
    let i = 0;
    while (i < clean.length) {
      const k4 = clean.slice(i, i + 4);
      const k2 = clean.slice(i, i + 2);
      if (k4.length === 4 && cmap.has(k4)) {
        mapped += cmap.get(k4)!;
        matched++;
        i += 4;
      } else if (k2.length === 2 && cmap.has(k2)) {
        mapped += cmap.get(k2)!;
        matched++;
        i += 2;
      } else {
        i += 2;
      }
    }
    if (matched > 0) return mapped;
  }
  return decodeHexToUnicode(clean);
}

function extractPdfText(buf: Buffer): string {
  const latin = buf.toString('latin1');
  const streams: string[] = [];
  const cmap = new Map<string, string>();

  // Extract and inflate all PDF streams
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin)) !== null) {
    const dict = match[1];
    const body = match[2];
    const rawBytes = Buffer.from(body, 'latin1');

    let decoded = body;
    if (/\/FlateDecode\b/.test(dict)) {
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        try {
          decoded = zlib.inflateRawSync(rawBytes).toString('latin1');
        } catch {
          continue;
        }
      }
    }

    if (decoded.includes('begincmap') || decoded.includes('beginbfchar') || decoded.includes('beginbfrange')) {
      parseToUnicodeCMap(decoded, cmap);
    } else if (decoded.includes('BT') && (decoded.includes('Tj') || decoded.includes('TJ'))) {
      streams.push(decoded);
    }
  }

  // Fallback for uncompressed inline content
  if (streams.length === 0 && latin.includes('BT')) {
    streams.push(latin);
  }

  const lines: string[] = [];
  for (const stream of streams) {
    for (const block of stream.matchAll(/BT([\s\S]*?)ET/g)) {
      const body = block[1];
      let current = '';

      // Parse Tj, TJ, and literal/hex strings in sequence
      const opRegex = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^)\\]|\\.)*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")|(T\*|TD|Td)/g;
      let op: RegExpExecArray | null;
      while ((op = opRegex.exec(body)) !== null) {
        if (op[1] !== undefined) {
          // TJ array
          const arr = op[1];
          const itemRe = /\(((?:[^)\\]|\\.)*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
          let it: RegExpExecArray | null;
          while ((it = itemRe.exec(arr)) !== null) {
            if (it[1] !== undefined) current += decodePdfLiteralString(it[1]);
            else if (it[2] !== undefined) current += decodeHexWithCMap(it[2], cmap);
            else if (it[3] !== undefined && Number(it[3]) < -140) current += ' ';
          }
        } else if (op[2] !== undefined) {
          current += decodePdfLiteralString(op[2]);
        } else if (op[3] !== undefined) {
          current += decodeHexWithCMap(op[3], cmap);
        } else if (op[4] !== undefined && current.trim()) {
          lines.push(current.trim());
          current = '';
        }
      }

      if (current.trim()) lines.push(current.trim());
    }
  }

  return lines
    .join('\n')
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
