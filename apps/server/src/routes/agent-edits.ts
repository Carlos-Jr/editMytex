/**
 * Edição de capítulos feita por agentes externos.
 *
 * O agente envia o conteúdo em LaTeX, Markdown ou JSON do editor; o servidor
 * converte para o documento do TipTap, aplica a cirurgia pedida e grava o
 * capítulo junto de um ponto do histórico. O autor do ponto é o usuário-agente;
 * o emissor do token aparece em `issuedByUserId`.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  t,
  contentHash,
  latexToDoc,
  markdownToDoc,
  type AgentContentFormat,
  type Chapter,
  type ChapterContent,
  type ProjectCommit,
} from '@editmytex/shared';

import type { Config } from '../config.js';
import { findChapter, updateChapter } from '../db/chapters.js';
import { withTransaction } from '../db/index.js';
import { touchProject } from '../db/projects.js';
import { createCommit } from '../history/commits.js';
import { HttpError, lockedError, notFoundError, validationError } from '../http/errors.js';
import type { PresenceRegistry } from '../presence/index.js';

/** 409 com o capítulo atual, para o cliente reenviar a edição sobre ele. */
export class AgentEditConflictError extends HttpError {
  readonly chapter: Chapter;

  constructor(message: string, chapter: Chapter) {
    super(409, 'conflict', message);
    this.name = 'AgentEditConflictError';
    this.chapter = chapter;
  }
}

function documentOrThrow(value: unknown): ChapterContent {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'doc') {
    throw validationError(t('O conteúdo enviado não é um documento válido.'));
  }
  return value as ChapterContent;
}

/** Converte o conteúdo do agente para o documento do editor. */
export function convertContent(
  format: AgentContentFormat,
  content: string,
): ChapterContent {
  if (format === 'latex') {
    return documentOrThrow(latexToDoc(content).doc);
  }
  if (format === 'markdown') {
    return documentOrThrow(markdownToDoc(content).doc);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw validationError(t('O conteúdo "doc" deve ser um JSON válido.'));
  }
  return documentOrThrow(parsed);
}

/** Blocos de topo do conteúdo convertido (para inserir/anexar). */
export function contentBlocks(format: AgentContentFormat, content: string) {
  return convertContent(format, content).content ?? [];
}

export interface ApplyAgentChapterEditInput {
  config: Config;
  projectId: string;
  chapterId: string;
  /** Usuário-agente que assina o ponto do histórico. */
  userId: string;
  /** Usuário humano que emitiu o token. */
  issuedByUserId: string;
  /** Recebe o conteúdo atual e devolve o novo (lança 404 quando não acha a âncora). */
  build: (current: ChapterContent) => ChapterContent;
  /** Hash do texto em que a edição se baseou (controle otimista). */
  baseContentHash?: string;
  /** Bloqueio de escrita por capítulo; o agente nunca tem sessão de presença. */
  presence?: PresenceRegistry;
}

export interface ApplyAgentChapterEditResult {
  chapter: Chapter;
  commit: ProjectCommit | null;
}

const CONFLICT_MESSAGE =
  'Este capítulo foi alterado em outro lugar. Carregamos a versão mais recente; ' +
  'suas últimas alterações continuam no histórico.';

/**
 * Aplica uma edição de capítulo e grava o ponto correspondente.
 *
 * A ordem importa: capítulo inexistente e conflito de versão são resolvidos
 * antes de qualquer escrita; a cirurgia só roda depois, e uma âncora ausente
 * lança 404 sem ter gravado nada.
 */
export function applyAgentChapterEdit(
  db: DatabaseSync,
  input: ApplyAgentChapterEditInput,
): ApplyAgentChapterEditResult {
  const existing = findChapter(db, input.projectId, input.chapterId);
  if (!existing) throw notFoundError(t('Capítulo não encontrado.'));

  if (input.baseContentHash && input.baseContentHash !== contentHash(existing.content)) {
    throw new AgentEditConflictError(t(CONFLICT_MESSAGE), existing);
  }

  if (input.presence) {
    const lock = input.presence.lockForChapter(input.projectId, input.chapterId);
    if (lock) {
      throw lockedError(
        t('{displayName} está editando este capítulo.', { displayName: lock.displayName }),
      );
    }
  }

  const next = input.build(existing.content);

  return withTransaction(db, () => {
    const updated = updateChapter(db, input.projectId, input.chapterId, { content: next });
    if (!updated) throw notFoundError(t('Capítulo não encontrado.'));

    touchProject(db, input.projectId);
    const commit = createCommit(
      db,
      {
        projectId: input.projectId,
        userId: input.userId,
        trigger: 'manual',
        issuedByUserId: input.issuedByUserId,
      },
      { config: input.config },
    );

    return { chapter: updated, commit };
  });
}
