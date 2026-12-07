/**
 * Textos e agrupamentos do histórico do projeto (linha do tempo).
 */
import type { CommitChapterChange, CommitTrigger, ProjectCommit } from '@editmytex/shared';
import { intlLocale, t } from '@editmytex/shared';

export const TRIGGER_LABELS: Record<CommitTrigger, string> = {
  idle: t('Pausa na escrita'),
  switch: t('Troca de capítulo'),
  leave: t('Saída da página'),
  compile: t('Antes de gerar o PDF'),
  manual: t('Ponto manual'),
  restore: t('Restauração'),
  auto: t('Salvamento automático'),
};

const timeFormatter = new Intl.DateTimeFormat(intlLocale(), {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dayFormatter = new Intl.DateTimeFormat(intlLocale(), {
  day: '2-digit',
  month: 'long',
  year: 'numeric',
});

const shortDateFormatter = new Intl.DateTimeFormat(intlLocale(), {
  day: '2-digit',
  month: '2-digit',
});

function toDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatCommitTime(iso: string): string {
  const date = toDate(iso);
  return date ? timeFormatter.format(date) : '';
}

/** "12/03 às 14:32", usado na faixa do modo somente leitura. */
export function formatSnapshotStamp(iso: string): string {
  const date = toDate(iso);
  if (!date) return '';
  return t('{0} às {1}', { 0: shortDateFormatter.format(date), 1: timeFormatter.format(date) });
}

function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(date: Date, now: Date): string {
  const key = dayKey(date);
  if (key === dayKey(now)) return t('Hoje');
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === dayKey(yesterday)) return t('Ontem');
  return dayFormatter.format(date);
}

export interface CommitDayGroup {
  key: string;
  label: string;
  commits: ProjectCommit[];
}

/** Agrupa pontos por dia, preservando a ordem recebida (mais recente primeiro). */
export function groupCommitsByDay(
  commits: ProjectCommit[],
  now: Date = new Date(),
): CommitDayGroup[] {
  const groups: CommitDayGroup[] = [];
  for (const commit of commits) {
    const date = toDate(commit.createdAt);
    if (!date) continue;
    const key = dayKey(date);
    const label = dayLabel(date, now);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.commits.push(commit);
    } else {
      groups.push({ key, label, commits: [commit] });
    }
  }
  return groups;
}

/** Número de palavras com sinal tipográfico: +120, −30. */
export function signedWords(value: number): string {
  if (value === 0) return '±0';
  return value > 0 ? `+${value}` : `−${Math.abs(value)}`;
}

export function chapterChangeText(change: CommitChapterChange): string {
  switch (change.change) {
    case 'added':
      return t('{title} (novo)', { title: change.title });
    case 'removed':
      return `${change.title} (removido)`;
    case 'renamed':
      return `${change.title} (renomeado)`;
    case 'moved':
      return `${change.title} (movido)`;
    default: {
      const net = change.wordsAdded - change.wordsRemoved;
      return net === 0 ? `${change.title} ajustado` : `${change.title} ${signedWords(net)}`;
    }
  }
}

const MAX_SUMMARY_PARTS = 4;

/** Resumo legível de um ponto: "Introdução +120 · Metodologia −30". */
export function commitSummary(commit: ProjectCommit): string {
  const parts = commit.changes.map(chapterChangeText);
  if (commit.settingsChanged) parts.push(t('Configurações alteradas'));
  if (commit.bibChanged) parts.push(t('Bibliografia alterada'));

  if (parts.length === 0) {
    if (commit.trigger === 'restore') return t('Estado anterior à restauração');
    if (commit.trigger === 'compile') return t('Antes de gerar o PDF');
    return t('Sem alterações de texto');
  }

  if (parts.length <= MAX_SUMMARY_PARTS) return parts.join(' · ');
  const shown = parts.slice(0, MAX_SUMMARY_PARTS - 1).join(' · ');
  const remaining = parts.length - (MAX_SUMMARY_PARTS - 1);
  return t('{shown} · e mais {remaining} {0}', { shown, remaining, 0: remaining === 1 ? t('alteração') : t('alterações') });
}

/** Só mostra o autor quando o projeto tem mais de um colaborador no histórico. */
export function hasCollaborators(commits: ProjectCommit[]): boolean {
  return new Set(commits.map((commit) => commit.authorId)).size > 1;
}

/** Rótulo do ponto editado por um agente externo. */
export const AGENT_COMMIT_LABEL = t('Editado por agente');

/** Commits de agente são os que trazem o emissor do token. */
export function isAgentCommit(commit: ProjectCommit): boolean {
  return commit.issuedByName !== null;
}

/** Atribuição do ponto de agente: quem escreveu e quem emitiu o token. */
export function agentAttribution(commit: ProjectCommit): string {
  return t('editado por {authorName} · token de {issuedByName}', {
    authorName: commit.authorName,
    issuedByName: commit.issuedByName ?? '',
  });
}

export function formatTotalWords(words: number): string {
  const label = words === 1 ? t('palavra') : t('palavras');
  return `${words.toLocaleString(intlLocale())} ${label}`;
}
