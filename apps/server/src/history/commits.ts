import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CommitChapterChange,
  CommitTrigger,
  ProjectCommit,
} from '@editmytex/shared';

import { currentDate, type HistoryOptions } from './options.js';
import { pruneHistory } from './retention.js';
import {
  buildTree,
  readChapterContent,
  readCurrentState,
  readTree,
  storeTree,
  type CurrentState,
  type HistoryTree,
} from './tree.js';
import {
  countDocumentTokens,
  diffWords,
  documentWordTokens,
} from './words.js';

interface CommitRow {
  id: string;
  project_id: string;
  author_id: string;
  trigger: string;
  label: string | null;
  created_at: string;
  tree_hash: string;
  parent_id: string | null;
  total_words: number;
  changes_json: string;
  settings_changed: number;
  bib_changed: number;
  author_name: string | null;
  issued_by_user_id: string | null;
  issued_by_name: string | null;
}

const COMMIT_COLUMNS = `
  c.id, c.project_id, c.author_id, c.trigger, c.label, c.created_at, c.tree_hash,
  c.parent_id, c.total_words, c.changes_json, c.settings_changed, c.bib_changed,
  c.issued_by_user_id, u.display_name AS author_name, i.display_name AS issued_by_name`;

const TRIGGERS: CommitTrigger[] = [
  'idle',
  'switch',
  'leave',
  'compile',
  'manual',
  'restore',
  'auto',
];

const CHANGES: CommitChapterChange['change'][] = [
  'added',
  'removed',
  'modified',
  'renamed',
  'moved',
];

function toTrigger(value: string): CommitTrigger {
  return TRIGGERS.includes(value as CommitTrigger) ? (value as CommitTrigger) : 'auto';
}

function parseChanges(raw: string): CommitChapterChange[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const changes: CommitChapterChange[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const change = item as Partial<CommitChapterChange>;
    if (typeof change.chapterId !== 'string' || typeof change.title !== 'string') continue;
    if (!CHANGES.includes(change.change as CommitChapterChange['change'])) continue;
    changes.push({
      chapterId: change.chapterId,
      title: change.title,
      change: change.change as CommitChapterChange['change'],
      wordsAdded: Number(change.wordsAdded) || 0,
      wordsRemoved: Number(change.wordsRemoved) || 0,
    });
  }
  return changes;
}

function toCommit(row: CommitRow): ProjectCommit {
  return {
    id: row.id,
    projectId: row.project_id,
    authorId: row.author_id,
    authorName: row.author_name ?? '',
    issuedByName: row.issued_by_name ?? null,
    trigger: toTrigger(row.trigger),
    label: row.label,
    createdAt: row.created_at,
    totalWords: Number(row.total_words),
    changes: parseChanges(row.changes_json),
    settingsChanged: Boolean(row.settings_changed),
    bibChanged: Boolean(row.bib_changed),
  };
}

function queryCommits(
  db: DatabaseSync,
  where: string,
  params: Array<string | number | null>,
  limit?: number,
): CommitRow[] {
  const statement = db.prepare(
    `SELECT ${COMMIT_COLUMNS}
       FROM commits c
       JOIN users u ON u.id = c.author_id
       LEFT JOIN users i ON i.id = c.issued_by_user_id
      WHERE ${where}
      ORDER BY c.created_at DESC, c.rowid DESC${limit === undefined ? '' : ' LIMIT ?'}`,
  );
  return statement.all(...params, ...(limit === undefined ? [] : [limit])) as unknown as CommitRow[];
}

/** Ponto mais recente do projeto (linha crua, para uso interno). */
function latestCommitRow(db: DatabaseSync, projectId: string): CommitRow | null {
  const rows = queryCommits(db, 'c.project_id = ?', [projectId], 1);
  return rows[0] ?? null;
}

export function findCommit(
  db: DatabaseSync,
  projectId: string,
  commitId: string,
): ProjectCommit | null {
  const row = db
    .prepare(
      `SELECT ${COMMIT_COLUMNS}
         FROM commits c
         JOIN users u ON u.id = c.author_id
         LEFT JOIN users i ON i.id = c.issued_by_user_id
        WHERE c.project_id = ? AND c.id = ?`,
    )
    .get(projectId, commitId) as CommitRow | undefined;
  return row ? toCommit(row) : null;
}

export function latestCommit(
  db: DatabaseSync,
  projectId: string,
): ProjectCommit | null {
  const row = latestCommitRow(db, projectId);
  return row ? toCommit(row) : null;
}

/** Árvore de um ponto (uso interno do histórico). */
export function findCommitTree(
  db: DatabaseSync,
  projectId: string,
  commitId: string,
): HistoryTree | null {
  const row = db
    .prepare('SELECT tree_hash FROM commits WHERE project_id = ? AND id = ?')
    .get(projectId, commitId) as { tree_hash: string } | undefined;
  return row ? readTree(db, row.tree_hash) : null;
}

export interface ListCommitsQuery {
  /** Só pontos anteriores a esta data ISO 8601 (paginação). */
  before?: string;
  limit?: number;
}

export const DEFAULT_COMMIT_PAGE_SIZE = 50;
export const MAX_COMMIT_PAGE_SIZE = 200;

export function listCommits(
  db: DatabaseSync,
  projectId: string,
  query: ListCommitsQuery = {},
): ProjectCommit[] {
  const limit = Math.min(
    Math.max(1, Math.trunc(query.limit ?? DEFAULT_COMMIT_PAGE_SIZE)),
    MAX_COMMIT_PAGE_SIZE,
  );
  const rows = query.before
    ? queryCommits(db, 'c.project_id = ? AND c.created_at < ?', [projectId, query.before], limit)
    : queryCommits(db, 'c.project_id = ?', [projectId], limit);
  return rows.map(toCommit);
}

export interface CreateCommitInput {
  projectId: string;
  userId: string;
  trigger: CommitTrigger;
  /** Nome dado pelo usuário; pontos nomeados nunca são podados. */
  label?: string | null;
  /** Cria o ponto mesmo quando a árvore não mudou (usado pela restauração). */
  force?: boolean;
  /** Usuário humano que emitiu o token do agente; null nos pontos comuns. */
  issuedByUserId?: string | null;
}

function chapterContent(
  state: CurrentState,
  chapterId: string,
): CurrentState['chapters'][number] | null {
  return state.chapters.find((chapter) => chapter.id === chapterId) ?? null;
}

function buildChanges(
  db: DatabaseSync,
  previous: HistoryTree | null,
  current: CurrentState,
  tree: HistoryTree,
): CommitChapterChange[] {
  if (!previous) {
    return tree.chapters.map((chapter) => {
      const content = chapterContent(current, chapter.id);
      return {
        chapterId: chapter.id,
        title: chapter.title,
        change: 'added' as const,
        wordsAdded: content ? countDocumentTokens(content.content) : 0,
        wordsRemoved: 0,
      };
    });
  }

  const previousById = new Map(previous.chapters.map((chapter) => [chapter.id, chapter]));
  const currentIds = new Set(tree.chapters.map((chapter) => chapter.id));
  const changes: CommitChapterChange[] = [];

  for (const chapter of tree.chapters) {
    const before = previousById.get(chapter.id);
    const content = chapterContent(current, chapter.id);

    if (!before) {
      changes.push({
        chapterId: chapter.id,
        title: chapter.title,
        change: 'added',
        wordsAdded: content ? countDocumentTokens(content.content) : 0,
        wordsRemoved: 0,
      });
      continue;
    }

    if (before.contentHash !== chapter.contentHash) {
      const beforeContent = readChapterContent(db, before.contentHash);
      const diff =
        beforeContent && content
          ? diffWords(documentWordTokens(beforeContent), documentWordTokens(content.content))
          : { wordsAdded: 0, wordsRemoved: 0 };
      changes.push({
        chapterId: chapter.id,
        title: chapter.title,
        change: 'modified',
        ...diff,
      });
      continue;
    }

    if (before.title !== chapter.title) {
      changes.push({
        chapterId: chapter.id,
        title: chapter.title,
        change: 'renamed',
        wordsAdded: 0,
        wordsRemoved: 0,
      });
      continue;
    }

    if (
      before.position !== chapter.position ||
      before.kind !== chapter.kind ||
      before.included !== chapter.included
    ) {
      changes.push({
        chapterId: chapter.id,
        title: chapter.title,
        change: 'moved',
        wordsAdded: 0,
        wordsRemoved: 0,
      });
    }
  }

  for (const chapter of previous.chapters) {
    if (currentIds.has(chapter.id)) continue;
    const content = readChapterContent(db, chapter.contentHash);
    changes.push({
      chapterId: chapter.id,
      title: chapter.title,
      change: 'removed',
      wordsAdded: 0,
      wordsRemoved: content ? countDocumentTokens(content) : 0,
    });
  }

  return changes;
}

/**
 * Cria um ponto do histórico com o estado atual do projeto.
 *
 * Devolve `null` quando a árvore é idêntica à do ponto anterior e o ponto não
 * tem nome (nada mudou). A gravação é endereçada por conteúdo: só os objetos
 * novos entram no banco.
 *
 * Não abre transação própria: o chamador decide (as rotas usam uma transação
 * para salvar o capítulo e o ponto juntos).
 */
export function createCommit(
  db: DatabaseSync,
  input: CreateCommitInput,
  options: HistoryOptions = {},
): ProjectCommit | null {
  const state = readCurrentState(db, input.projectId);
  if (!state) return null;

  const built = buildTree(state);
  const previousRow = latestCommitRow(db, input.projectId);
  const label = input.label?.trim() ? input.label.trim() : null;

  if (!input.force && previousRow && previousRow.tree_hash === built.hash && !label) {
    return null;
  }

  const previousTree = previousRow ? readTree(db, previousRow.tree_hash) : null;
  const changes = buildChanges(db, previousTree, state, built.tree);
  const createdAt = currentDate(options).toISOString();
  const treeHash = storeTree(db, built, createdAt);

  const totalWords = state.chapters
    .filter((chapter) => chapter.included)
    .reduce((total, chapter) => total + countDocumentTokens(chapter.content), 0);

  const id = randomUUID();
  db.prepare(
    `INSERT INTO commits
       (id, project_id, author_id, trigger, label, created_at, tree_hash, parent_id,
        total_words, changes_json, settings_changed, bib_changed, issued_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.userId,
    input.trigger,
    label,
    createdAt,
    treeHash,
    previousRow?.id ?? null,
    totalWords,
    JSON.stringify(changes),
    previousTree && previousTree.settingsHash !== built.tree.settingsHash ? 1 : 0,
    previousTree && previousTree.bibHash !== built.tree.bibHash ? 1 : 0,
    input.issuedByUserId ?? null,
  );

  pruneHistory(db, options);

  return findCommit(db, input.projectId, id);
}

/** Nomeia (ou remove o nome de) um ponto; nomes nunca são podados. */
export function renameCommit(
  db: DatabaseSync,
  projectId: string,
  commitId: string,
  label: string | null,
): ProjectCommit | null {
  const result = db
    .prepare('UPDATE commits SET label = ? WHERE project_id = ? AND id = ?')
    .run(label, projectId, commitId);
  if (Number(result.changes) === 0) return null;
  return findCommit(db, projectId, commitId);
}
