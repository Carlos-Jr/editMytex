/**
 * Conversão de Markdown (dialeto do Pandoc, subconjunto do editMytex) para o JSON
 * do editor (ChapterContent).
 *
 * Espelha o subconjunto que `docToMarkdown` emite: títulos (# a ####), parágrafos,
 * negrito/itálico/código inline, listas ordenadas/não ordenadas, citações
 * (blockquote), blocos de código cercados, matemática inline ($…$) e blocos
 * ($$…$$), imagens por referência (![legenda](images/arquivo)) e linhas
 * horizontais.
 *
 * O conversor é puro (sem DOM, sem I/O) e nunca lança exceção: uma entrada
 * malformada degrada para parágrafos de texto simples.
 */
import { normalizeCodeLanguage } from '../code/languages.js';
import { slugLabel } from '../labels.js';
import type { ChapterContent, DocMark, DocNode } from '../types.js';

export interface MarkdownToDocOptions {
  /** Rótulos (`sec-…`, `fig-…`) já usados no projeto, para não repetir nenhum. */
  existingLabels?: Iterable<string>;
}

export interface MarkdownToDocResult {
  /** Documento pronto para `insertContent` (sempre `{ type: 'doc', content }`). */
  doc: ChapterContent;
}

/** O nível 1 é o título do capítulo do editMytex; o trecho colado começa no 2. */
const PASTED_HEADING_MIN = 2;
const PASTED_HEADING_MAX = 4;

interface ParseContext {
  usedLabels: Set<string>;
}

// ---------------------------------------------------------------------------
// Rótulos
// ---------------------------------------------------------------------------

/** Slug de seção (`sec-…`), que não existe em `labels.ts` (lá são só fig/tab/eq). */
function sectionLabel(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `sec-${slug || 'secao'}`;
}

/** Devolve `base` ou `base-2`, `base-3`… sem repetir nenhum rótulo já usado. */
function uniqueLabel(base: string, used: Set<string>): string {
  const clean = base || 'sec-secao';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let suffix = 2;
  while (used.has(`${clean}-${suffix}`)) suffix += 1;
  const label = `${clean}-${suffix}`;
  used.add(label);
  return label;
}

// ---------------------------------------------------------------------------
// Texto e utilidades
// ---------------------------------------------------------------------------

function normalizeSource(input: string): string {
  return input.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
}

/** Desfaz os escapes de Markdown de um texto usado como legenda/atributo. */
function unescapeText(value: string): string {
  return value.replace(/\\([\\`*_\[\]{}()#+\-.!$@<~^])/g, '$1');
}

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

function indentWidth(line: string): number {
  const prefix = /^[ \t]*/.exec(line)?.[0] ?? '';
  let width = 0;
  for (const char of prefix) width += char === '\t' ? 4 : 1;
  return width;
}

interface ListMarker {
  ordered: boolean;
  number: number;
  text: string;
}

function listMarker(line: string): ListMarker | null {
  const match = /^([ \t]*)([-*+]|(\d+)[.)])[ \t]+(.*)$/.exec(line);
  if (!match) return null;
  const token = match[2] ?? '';
  const ordered = /^\d/.test(token);
  const number = ordered ? Number.parseInt(token, 10) : 1;
  return {
    ordered,
    number: Number.isFinite(number) ? number : 1,
    text: match[4] ?? '',
  };
}

const HORIZONTAL_RULE =
  /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

const IMAGE_LINE =
  /^[ \t]*!\[([^\]]*)\]\([^)\s]*(?:[ \t]+"[^"]*")?\)[ \t]*(?:\{([^}]*)\})?[ \t]*$/;

interface FenceStart {
  char: string;
  length: number;
  info: string;
}

function fenceStart(line: string): FenceStart | null {
  const match = FENCE.exec(line);
  if (!match) return null;
  const fence = match[1] ?? '';
  return { char: fence.charAt(0), length: fence.length, info: match[2] ?? '' };
}

function isFenceEnd(line: string, fence: FenceStart): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return false;
  const token = match[1] ?? '';
  return token.charAt(0) === fence.char && token.length >= fence.length;
}

/** `{.python .numberLines}`, `{.cpp}` ou `python` → id do contrato (ou null). */
function codeLanguage(info: string): string | null {
  const tokens = info
    .replace(/[{}]/g, ' ')
    .split(/[ \t]+/)
    .map((token) => token.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const language = normalizeCodeLanguage(token);
    if (language) return language;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Conteúdo inline
// ---------------------------------------------------------------------------

interface MarkState {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

function marksToArray(marks: MarkState): DocMark[] {
  const out: DocMark[] = [];
  if (marks.bold) out.push({ type: 'bold' });
  if (marks.italic) out.push({ type: 'italic' });
  if (marks.code) out.push({ type: 'code' });
  return out;
}

function sameMarks(left: DocMark[] | undefined, right: DocMark[] | undefined): boolean {
  return JSON.stringify(left ?? []) === JSON.stringify(right ?? []);
}

function mergeTextNodes(nodes: DocNode[]): DocNode[] {
  const out: DocNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === 'text' && last?.type === 'text' && sameMarks(last.marks, node.marks)) {
      last.text = `${last.text ?? ''}${node.text ?? ''}`;
      continue;
    }
    out.push({ ...node });
  }
  return out;
}

function findClosingDelimiter(source: string, start: number, delimiter: string): number {
  let index = start;
  while (index <= source.length - delimiter.length) {
    if (source.charAt(index) === '\\') {
      index += 2;
      continue;
    }
    if (source.startsWith(delimiter, index)) {
      const before = source.charAt(index - 1);
      if (before && !/\s/.test(before)) return index;
    }
    index += 1;
  }
  return -1;
}

function findClosingDollar(source: string, start: number): number {
  for (let index = start; index < source.length; index += 1) {
    const char = source.charAt(index);
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '$') return index;
  }
  return -1;
}

function findClosingBackticks(source: string, start: number, length: number): number {
  let index = start;
  while (index < source.length) {
    if (source.charAt(index) !== '`') {
      index += 1;
      continue;
    }
    let run = 0;
    while (source.charAt(index + run) === '`') run += 1;
    if (run === length) return index;
    index += run;
  }
  return -1;
}

function emphasisMarks(length: number): DocMark[] {
  if (length >= 3) return [{ type: 'bold' }, { type: 'italic' }];
  if (length === 2) return [{ type: 'bold' }];
  return [{ type: 'italic' }];
}

function parseInline(source: string, marks: MarkState = {}): DocNode[] {
  const out: DocNode[] = [];
  let buffer = '';
  let index = 0;

  const flush = (): void => {
    if (!buffer) return;
    const array = marksToArray(marks);
    out.push(array.length > 0 ? { type: 'text', text: buffer, marks: array } : { type: 'text', text: buffer });
    buffer = '';
  };

  while (index < source.length) {
    const char = source.charAt(index);

    if (char === '\\') {
      const next = source.charAt(index + 1);
      if (!next) {
        buffer += '\\';
        index += 1;
        continue;
      }
      if (!/[A-Za-z0-9]/.test(next)) {
        buffer += next;
        index += 2;
        continue;
      }
      buffer += '\\';
      index += 1;
      continue;
    }

    if (char === '\n') {
      flush();
      out.push({ type: 'hardBreak' });
      index += 1;
      continue;
    }

    if (char === '`') {
      let run = 1;
      while (source.charAt(index + run) === '`') run += 1;
      const close = findClosingBackticks(source, index + run, run);
      if (close < 0) {
        buffer += '`'.repeat(run);
        index += run;
        continue;
      }
      let raw = source.slice(index + run, close);
      if (raw.length >= 2 && raw.startsWith(' ') && raw.endsWith(' ') && raw.trim()) {
        raw = raw.slice(1, -1);
      }
      flush();
      out.push({ type: 'text', text: raw, marks: marksToArray({ ...marks, code: true }) });
      index = close + run;
      continue;
    }

    if (char === '$') {
      if (source.startsWith('$$', index)) {
        const close = source.indexOf('$$', index + 2);
        const latex = close < 0 ? '' : source.slice(index + 2, close).trim();
        if (close >= 0 && latex) {
          flush();
          out.push({ type: 'mathInline', attrs: { latex } });
          index = close + 2;
          continue;
        }
        buffer += '$';
        index += 1;
        continue;
      }

      const close = findClosingDollar(source, index + 1);
      const latex = close < 0 ? '' : source.slice(index + 1, close).trim();
      if (close >= 0 && latex) {
        flush();
        out.push({ type: 'mathInline', attrs: { latex } });
        index = close + 1;
        continue;
      }
      buffer += '$';
      index += 1;
      continue;
    }

    if (char === '*' || char === '_') {
      let run = 1;
      while (run < 3 && source.charAt(index + run) === char) run += 1;
      const delimiter = char.repeat(run);
      const close = findClosingDelimiter(source, index + run, delimiter);
      const inner = close > index + run ? source.slice(index + run, close) : '';

      // No Markdown, `_` não abre nem fecha ênfase dentro de uma palavra
      // (`snake_case_name` fica literal).
      const before = source.charAt(index - 1);
      const after = close >= 0 ? source.charAt(close + run) : '';
      const intraword = char === '_' && (
        (before && /[\p{L}\p{N}_]/u.test(before)) ||
        (after && /[\p{L}\p{N}_]/u.test(after))
      );

      if (!intraword && inner && !/^\s/.test(inner) && !/\s$/.test(inner)) {
        flush();
        const nested: MarkState = { ...marks };
        for (const mark of emphasisMarks(run)) {
          if (mark.type === 'bold') nested.bold = true;
          else if (mark.type === 'italic') nested.italic = true;
        }
        out.push(...parseInline(inner, nested));
        index = close + run;
        continue;
      }
      buffer += delimiter;
      index += run;
      continue;
    }

    buffer += char;
    index += 1;
  }

  flush();
  return mergeTextNodes(out);
}

// ---------------------------------------------------------------------------
// Blocos
// ---------------------------------------------------------------------------

function parseHeading(line: string, ctx: ParseContext): DocNode {
  const match = HEADING.exec(line);
  const hashes = match?.[1] ?? '#';
  let title = match?.[2] ?? '';
  title = title.replace(/[ \t]+#+[ \t]*$/, '').trim();

  let rawLabel = '';
  const attribute = /[ \t]*\{#([^}]+)\}[ \t]*$/.exec(title);
  if (attribute) {
    rawLabel = (attribute[1] ?? '').trim();
    title = title.slice(0, attribute.index).trim();
  }

  const content = parseInline(title);
  const label = rawLabel
    ? uniqueLabel(rawLabel, ctx.usedLabels)
    : title
      ? uniqueLabel(sectionLabel(title), ctx.usedLabels)
      : null;

  return {
    type: 'heading',
    attrs: { level: hashes.length, label },
    ...(content.length > 0 ? { content } : {}),
  };
}

function paragraphFromLines(lines: string[]): DocNode | null {
  let source = '';

  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index] ?? '';
    if (index === lines.length - 1) {
      source += line;
      continue;
    }

    const hardBySpaces = / {2,}$/.test(line);
    let hardByBackslash = false;
    if (!hardBySpaces) {
      const trailing = /(\\+)$/.exec(line);
      hardByBackslash = Boolean(trailing && (trailing[1] ?? '').length % 2 === 1);
    }

    if (hardBySpaces) line = line.replace(/ {2,}$/, '');
    else if (hardByBackslash) line = line.slice(0, -1);

    source += line;
    source += hardBySpaces || hardByBackslash ? '\n' : ' ';
  }

  const content = parseInline(source);
  const hasText = content.some((node) => node.type !== 'text' || (node.text ?? '').trim().length > 0);
  if (!hasText) return null;
  return { type: 'paragraph', content };
}

function parseList(
  lines: string[],
  start: number,
  baseIndent: number,
  ctx: ParseContext,
): { node: DocNode; next: number } {
  const first = listMarker(lines[start] ?? '');
  const ordered = first?.ordered ?? false;
  const startNumber = first?.number ?? 1;
  const items: DocNode[] = [];
  let index = start;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (isBlank(line)) break;

    const marker = listMarker(line);
    if (!marker) break;

    const indent = indentWidth(line);
    if (indent < baseIndent) break;

    if (indent > baseIndent) {
      const previous = items[items.length - 1];
      if (!previous) break;
      const nested = parseList(lines, index, indent, ctx);
      previous.content = [...(previous.content ?? []), nested.node];
      index = nested.next;
      continue;
    }

    if (marker.ordered !== ordered) break;

    const content = parseInline(marker.text);
    items.push({
      type: 'listItem',
      content: [content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }],
    });
    index += 1;
  }

  return {
    node: {
      type: ordered ? 'orderedList' : 'bulletList',
      ...(ordered && startNumber !== 1 ? { attrs: { start: startNumber } } : {}),
      content: items,
    },
    next: index,
  };
}

function parseBlockquote(
  lines: string[],
  start: number,
  ctx: ParseContext,
): { node: DocNode; next: number } {
  const inner: string[] = [];
  let index = start;

  while (index < lines.length) {
    const match = /^ {0,3}> ?(.*)$/.exec(lines[index] ?? '');
    if (!match) break;
    inner.push(match[1] ?? '');
    index += 1;
  }

  const content = parseBlocks(inner.join('\n'), ctx);
  return {
    node: {
      type: 'blockquote',
      content: content.length > 0 ? content : [{ type: 'paragraph' }],
    },
    next: index,
  };
}

function parseMathBlock(lines: string[], start: number): { node: DocNode | null; next: number } {
  const opening = /^ {0,3}\$\$(.*)$/.exec(lines[start] ?? '');
  const afterOpening = opening?.[1] ?? '';
  const sameLine = afterOpening.indexOf('$$');

  if (sameLine >= 0) {
    const latex = afterOpening.slice(0, sameLine).trim();
    return {
      node: latex ? { type: 'mathBlock', attrs: { latex, label: null } } : null,
      next: start + 1,
    };
  }

  const parts: string[] = [];
  if (afterOpening.trim()) parts.push(afterOpening);
  let index = start + 1;
  let closed = false;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    const close = line.indexOf('$$');
    if (close >= 0) {
      parts.push(line.slice(0, close));
      index += 1;
      closed = true;
      break;
    }
    parts.push(line);
    index += 1;
  }

  const latex = parts.join('\n').trim();
  return {
    node: latex ? { type: 'mathBlock', attrs: { latex, label: null } } : null,
    next: closed ? index : lines.length,
  };
}

function parseFigure(line: string, ctx: ParseContext): DocNode | null {
  const match = IMAGE_LINE.exec(line);
  if (!match) return null;

  const caption = unescapeText(match[1] ?? '').replace(/\s*\n\s*/g, ' ').trim();
  const attributes = match[2] ?? '';
  const explicit = /#([^\s}]+)/.exec(attributes)?.[1]?.trim() ?? '';
  const label = explicit
    ? uniqueLabel(explicit, ctx.usedLabels)
    : uniqueLabel(slugLabel('fig', caption), ctx.usedLabels);

  return {
    type: 'figure',
    attrs: {
      imageId: '',
      caption,
      label,
      width: 100,
      source: '',
    },
  };
}

function parseCodeBlock(
  lines: string[],
  start: number,
  fence: FenceStart,
): { node: DocNode; next: number } {
  const body: string[] = [];
  let index = start + 1;
  let closed = false;

  while (index < lines.length) {
    if (isFenceEnd(lines[index] ?? '', fence)) {
      index += 1;
      closed = true;
      break;
    }
    body.push(lines[index] ?? '');
    index += 1;
  }

  const text = body.join('\n');
  return {
    node: {
      type: 'codeBlock',
      attrs: { language: codeLanguage(fence.info), lineNumbers: false },
      ...(text.length > 0 ? { content: [{ type: 'text', text }] } : {}),
    },
    next: closed ? index : lines.length,
  };
}

function startsBlock(line: string): boolean {
  if (isBlank(line)) return true;
  if (HORIZONTAL_RULE.test(line)) return true;
  if (HEADING.test(line)) return true;
  if (FENCE.test(line)) return true;
  if (listMarker(line)) return true;
  if (/^ {0,3}>/.test(line)) return true;
  if (/^ {0,3}\$\$/.test(line)) return true;
  if (IMAGE_LINE.test(line)) return true;
  return false;
}

function parseBlocks(source: string, ctx: ParseContext): DocNode[] {
  const lines = source.split('\n');
  const blocks: DocNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (isBlank(line)) {
      index += 1;
      continue;
    }

    const fence = fenceStart(line);
    if (fence) {
      const parsed = parseCodeBlock(lines, index, fence);
      blocks.push(parsed.node);
      index = parsed.next;
      continue;
    }

    if (HORIZONTAL_RULE.test(line)) {
      blocks.push({ type: 'horizontalRule' });
      index += 1;
      continue;
    }

    if (HEADING.test(line)) {
      blocks.push(parseHeading(line, ctx));
      index += 1;
      continue;
    }

    if (listMarker(line)) {
      const parsed = parseList(lines, index, indentWidth(line), ctx);
      blocks.push(parsed.node);
      index = parsed.next;
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      const parsed = parseBlockquote(lines, index, ctx);
      blocks.push(parsed.node);
      index = parsed.next;
      continue;
    }

    if (/^ {0,3}\$\$/.test(line)) {
      const parsed = parseMathBlock(lines, index);
      if (parsed.node) blocks.push(parsed.node);
      index = parsed.next;
      continue;
    }

    const figure = parseFigure(line, ctx);
    if (figure) {
      blocks.push(figure);
      index += 1;
      continue;
    }

    const start = index;
    index += 1;
    while (index < lines.length && !startsBlock(lines[index] ?? '')) index += 1;
    const paragraph = paragraphFromLines(lines.slice(start, index));
    if (paragraph) blocks.push(paragraph);
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// Níveis de título
// ---------------------------------------------------------------------------

function headingLevelOf(node: DocNode): number {
  const raw = node.attrs?.level;
  const level = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(level) ? Math.trunc(level) : 1;
}

/**
 * Desloca os títulos do trecho para que o mais alto vire nível 2.
 *
 * Assim `#` + `##` viram 2 + 3, um trecho só com `##` fica em 2 e os níveis
 * mais profundos param em 4 — nenhum título colado ocupa o lugar do título do
 * capítulo.
 */
function shiftPastedHeadings(nodes: DocNode[]): DocNode[] {
  const levels: number[] = [];
  const collect = (list: DocNode[]): void => {
    for (const node of list) {
      if (node.type === 'heading') levels.push(headingLevelOf(node));
      if (node.content) collect(node.content);
    }
  };
  collect(nodes);
  if (levels.length === 0) return nodes;

  const shift = PASTED_HEADING_MIN - Math.min(...levels);
  const apply = (list: DocNode[]): DocNode[] =>
    list.map((node) => {
      const next: DocNode = { ...node };
      if (node.type === 'heading') {
        const level = headingLevelOf(node) + shift;
        next.attrs = {
          ...(node.attrs ?? {}),
          level: Math.min(PASTED_HEADING_MAX, Math.max(PASTED_HEADING_MIN, level)),
        };
      }
      if (node.content) next.content = apply(node.content);
      return next;
    });

  return apply(nodes);
}

// ---------------------------------------------------------------------------
// Entrada principal
// ---------------------------------------------------------------------------

function degradeToParagraphs(input: unknown): DocNode[] {
  const text = typeof input === 'string' ? normalizeSource(input) : '';
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ type: 'paragraph', content: [{ type: 'text', text: part }] }));
}

/**
 * Converte um trecho de Markdown no documento do editor.
 *
 * Nunca lança exceção: delimitadores sem fechamento, cercas truncadas e
 * construções desconhecidas degradam para parágrafos de texto simples.
 */
export function markdownToDoc(input: string, options: MarkdownToDocOptions = {}): MarkdownToDocResult {
  const ctx: ParseContext = {
    usedLabels: new Set(options.existingLabels ?? []),
  };

  let content: DocNode[] = [];
  try {
    const source = normalizeSource(typeof input === 'string' ? input : '');
    content = shiftPastedHeadings(parseBlocks(source, ctx));
  } catch {
    content = degradeToParagraphs(input);
  }

  if (content.length === 0) content.push({ type: 'paragraph' });

  return { doc: { type: 'doc', content } };
}
