/**
 * Cirurgia de documento: localizar e substituir/inserir blocos de topo
 * (parágrafos) em um ChapterContent, por seção e por âncora de texto.
 *
 * Reaproveita `chapterSections`/`sectionContent` (./sections.js) e `nodeText`
 * (./check/traverse.js). As funções são puras e devolvem um NOVO ChapterContent
 * (não mutam a entrada).
 */
import { headingLevel, nodeText, normalizeWhitespace } from './check/traverse.js';
import { chapterSections } from './sections.js';
import type { ChapterContent, DocNode } from './types.js';

/** Alvo de seção: título (texto do heading) ou rótulo estável (sec-…). */
export interface SectionTarget {
  heading?: string;
  label?: string;
}

/** Intervalo [start, end) dos blocos de topo de uma seção dentro de doc.content. */
export interface SectionRange {
  start: number;
  end: number;
}

/** Nível de seção considerado pelo `chapterSections` (1 a 4). */
function sectionLevel(node: DocNode): number | null {
  if (node.type !== 'heading') return null;
  const level = Number(node.attrs?.level ?? 0);
  return Number.isInteger(level) && level >= 1 && level <= 4 ? level : null;
}

function labelOf(node: DocNode): string {
  const value = node.attrs?.label;
  return typeof value === 'string' ? value.trim() : '';
}

/** Índice em doc.content do heading que ocupa a posição `ordinal` entre as seções. */
function headingIndexAt(doc: ChapterContent, ordinal: number): number {
  const blocks = doc.content ?? [];
  let seen = -1;
  for (let index = 0; index < blocks.length; index += 1) {
    const node = blocks[index];
    if (!node || sectionLevel(node) === null) continue;
    seen += 1;
    if (seen === ordinal) return index;
  }
  return -1;
}

/** Devolve o intervalo da seção (inclui o heading em `start`); null se não achar. */
export function findSectionRange(doc: ChapterContent, target: SectionTarget): SectionRange | null {
  const blocks = doc.content ?? [];
  const wantedHeading = target.heading !== undefined && target.heading !== null
    ? normalizeWhitespace(target.heading)
    : '';
  const wantedLabel = target.label !== undefined && target.label !== null ? target.label.trim() : '';

  let start = -1;
  let level: number | null = null;

  if (wantedHeading) {
    const section = chapterSections(doc).find(
      (candidate) => normalizeWhitespace(candidate.title) === wantedHeading,
    );
    if (section) {
      level = section.level;
      start = headingIndexAt(doc, section.index);
    }
  }

  if (start < 0 && wantedLabel) {
    for (let index = 0; index < blocks.length; index += 1) {
      const node = blocks[index];
      if (!node || node.type !== 'heading' || labelOf(node) !== wantedLabel) continue;
      start = index;
      level = sectionLevel(node) ?? headingLevel(node);
      break;
    }
  }

  if (start < 0 || level === null) return null;

  let end = blocks.length;
  for (let index = start + 1; index < blocks.length; index += 1) {
    const node = blocks[index];
    if (!node || node.type !== 'heading') continue;
    if (headingLevel(node) <= level) {
      end = index;
      break;
    }
  }

  return { start, end };
}

/** Índice do bloco de topo cujo texto contém `anchor` (dentro do intervalo, se dado). */
export function findParagraphIndex(
  doc: ChapterContent,
  anchor: string,
  range?: SectionRange,
): number | null {
  const blocks = doc.content ?? [];
  const wanted = normalizeWhitespace(typeof anchor === 'string' ? anchor : '');
  if (!wanted) return null;

  const start = Math.max(0, range?.start ?? 0);
  const end = Math.min(blocks.length, range?.end ?? blocks.length);

  for (let index = start; index < end; index += 1) {
    const node = blocks[index];
    if (!node) continue;
    if (normalizeWhitespace(nodeText(node)).includes(wanted)) return index;
  }

  return null;
}

/** Substitui o bloco em `index` pelos novos blocos; devolve novo doc. */
export function replaceBlockAt(
  doc: ChapterContent,
  index: number,
  newBlocks: DocNode[],
): ChapterContent {
  const blocks = doc.content ?? [];
  if (!Number.isInteger(index) || index < 0 || index >= blocks.length) return doc;

  return {
    ...doc,
    content: [...blocks.slice(0, index), ...newBlocks, ...blocks.slice(index + 1)],
  };
}

/** Insere `newBlocks` após o bloco em `index` (ou no fim se index < 0); devolve novo doc. */
export function insertAfterIndex(
  doc: ChapterContent,
  index: number,
  newBlocks: DocNode[],
): ChapterContent {
  const blocks = doc.content ?? [];
  const position = index < 0 ? blocks.length : Math.min(blocks.length, index + 1);

  return {
    ...doc,
    content: [...blocks.slice(0, position), ...newBlocks, ...blocks.slice(position)],
  };
}

/** Substitui o corpo da seção (mantém o heading) por `newBlocks`; null se a seção não existe. */
export function replaceSectionBody(
  doc: ChapterContent,
  target: SectionTarget,
  newBlocks: DocNode[],
): ChapterContent | null {
  const range = findSectionRange(doc, target);
  if (!range) return null;

  const blocks = doc.content ?? [];
  return {
    ...doc,
    content: [
      ...blocks.slice(0, range.start + 1),
      ...newBlocks,
      ...blocks.slice(range.end),
    ],
  };
}

/** Anexa `newBlocks` ao fim do capítulo. */
export function appendBlocks(doc: ChapterContent, newBlocks: DocNode[]): ChapterContent {
  return { type: 'doc', content: [...(doc.content ?? []), ...newBlocks] };
}
