/**
 * Painel Histórico da barra lateral: pontos salvos agrupados por dia, filtro
 * de nomeados, criação de ponto manual e ações do ponto selecionado.
 *
 * O ponto escolhido abre na área central (`HistorySnapshot`), em modo somente
 * leitura; a lista continua aqui, ao lado do texto.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  Bot,
  Clock3,
  FileDown,
  LogOut,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { CommitTrigger } from '@editmytex/shared';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Spinner } from '../ui/Spinner';
import { TextField } from '../ui/TextField';
import { useHistory } from './context';
import { SnapshotActions } from './SnapshotActions';
import {
  AGENT_COMMIT_LABEL,
  TRIGGER_LABELS,
  agentAttribution,
  commitSummary,
  formatCommitTime,
  formatTotalWords,
  groupCommitsByDay,
  hasCollaborators,
  isAgentCommit,
} from './summary';
import { t } from '@editmytex/shared';

const TRIGGER_ICONS: Record<CommitTrigger, typeof Clock3> = {
  idle: Clock3,
  switch: ArrowLeftRight,
  leave: LogOut,
  compile: FileDown,
  manual: Bookmark,
  restore: RotateCcw,
  auto: Sparkles,
};

export function HistoryPanel() {
  const {
    commits,
    commitsLoading,
    commitsError,
    reloadCommits,
    hasNextPage,
    loadingMore,
    loadMore,
    selectedCommitId,
    selectCommit,
    canEdit,
    savePoint,
    saving,
    timelineOpen,
  } = useHistory();
  const [onlyNamed, setOnlyNamed] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [label, setLabel] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const closeSaveDialog = useCallback(() => setSaveOpen(false), []);

  const visible = onlyNamed ? commits.filter((commit) => Boolean(commit.label)) : commits;
  const groups = useMemo(() => groupCommitsByDay(visible), [visible]);
  const showAuthor = useMemo(() => hasCollaborators(commits), [commits]);
  const namedCount = useMemo(
    () => commits.filter((commit) => Boolean(commit.label)).length,
    [commits],
  );

  // Rolagem infinita: o próximo bloco de pontos é pedido ao chegar perto do fim.
  useEffect(() => {
    if (!hasNextPage || loadingMore) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: listRef.current, rootMargin: '160px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, loadingMore, loadMore]);

  const submitSave = () => {
    savePoint(label.trim() || undefined);
    setLabel('');
    setSaveOpen(false);
  };

  // O painel só existe enquanto o histórico está aberto na barra lateral.
  if (!timelineOpen) return null;

  return (
    <div className="history-panel" role="group" aria-label={t('Histórico do projeto')}>
      <div className="history-panel__toolbar">
        {canEdit ? (
          <Button
            variant="primary"
            size="sm"
            iconLeft={<Bookmark size={15} />}
            onClick={() => setSaveOpen(true)}
            disabled={saving}
          >
            {t('Salvar ponto agora')}
          </Button>
        ) : null}
        <label className="history-filter">
          <input
            type="checkbox"
            checked={onlyNamed}
            onChange={(event) => setOnlyNamed(event.target.checked)}
          />
          <span>{t('Somente nomeados')}</span>
          {onlyNamed ? <span className="history-filter__count">{namedCount}</span> : null}
        </label>
      </div>

      {selectedCommitId ? <SnapshotActions /> : null}

      <div className="history-panel__list" ref={listRef}>
        {commitsLoading ? (
          <div className="history-panel__state" role="status">
            <Spinner size="sm" />
            <span>{t('Carregando histórico…')}</span>
          </div>
        ) : commitsError ? (
          <div className="history-panel__state">
            <p>{t('Não foi possível carregar o histórico.')}</p>
            <Button variant="outline" size="sm" onClick={reloadCommits}>
              {t('Tentar novamente')}
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="history-panel__state">
            <Bookmark size={22} aria-hidden="true" />
            <p>
              {onlyNamed
                ? t('Nenhum ponto nomeado ainda. Ao salvar, dê um nome para encontrá-lo aqui.')
                : t('Nenhum ponto ainda. Eles são criados automaticamente enquanto você escreve.')}
            </p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.key} className="history-day" aria-label={group.label}>
              <h3 className="history-day__label">{group.label}</h3>
              <ul className="history-day__list">
                {group.commits.map((commit) => {
                  const agent = isAgentCommit(commit);
                  const Icon = agent ? Bot : TRIGGER_ICONS[commit.trigger];
                  const triggerLabel = agent
                    ? AGENT_COMMIT_LABEL
                    : TRIGGER_LABELS[commit.trigger];
                  const selected = commit.id === selectedCommitId;
                  return (
                    <li key={commit.id}>
                      <button
                        type="button"
                        className={['history-item', selected ? 'history-item--selected' : '']
                          .filter(Boolean)
                          .join(' ')}
                        onClick={() => selectCommit(commit.id)}
                        aria-current={selected || undefined}
                        aria-label={t('Ver projeto em {0}: {1}', { 0: formatCommitTime(commit.createdAt), 1: commitSummary(commit) })}
                      >
                        <span className="history-item__time">
                          {formatCommitTime(commit.createdAt)}
                        </span>
                        <span
                          className="history-item__trigger"
                          role="img"
                          title={triggerLabel}
                          aria-label={triggerLabel}
                        >
                          <Icon size={14} aria-hidden="true" />
                        </span>
                        <span className="history-item__body">
                          <span className="history-item__summary">{commitSummary(commit)}</span>
                          <span className="history-item__meta">
                            {agent
                              ? `${agentAttribution(commit)} · `
                              : showAuthor
                                ? `${commit.authorName} · `
                                : ''}
                            {formatTotalWords(commit.totalWords)}
                          </span>
                          {commit.label ? (
                            <span className="history-badge" title={commit.label}>
                              <Bookmark size={11} aria-hidden="true" />
                              {commit.label}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}

        {hasNextPage && !commitsLoading ? (
          <div className="history-panel__more" ref={sentinelRef}>
            <Button variant="ghost" size="sm" loading={loadingMore} onClick={loadMore}>
              {t('Carregar pontos anteriores')}
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog
        open={saveOpen}
        onClose={closeSaveDialog}
        title={t('Salvar ponto agora')}
        info={t('Pontos nomeados nunca são removidos automaticamente.')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={closeSaveDialog}>
              {t('Cancelar')}
            </Button>
            <Button variant="primary" onClick={submitSave} loading={saving}>
              {t('Salvar ponto')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('Nome do ponto (opcional)')}
          placeholder={t('Versão enviada ao orientador')}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!saving) submitSave();
          }}
          maxLength={80}
          autoFocus
        />
      </Dialog>
    </div>
  );
}
