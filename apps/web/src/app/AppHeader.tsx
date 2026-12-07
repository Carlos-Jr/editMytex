import {
  Component,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { useParams } from 'react-router';
import type { ProjectRole } from '@editmytex/shared';
import {
  AlertCircle,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  Clock,
  Download,
  Eye,
  FileArchive,
  FileCode,
  FileDown,
  FileText,
  Loader2,
  Menu as MenuIcon,
  MoreHorizontal,
  Pencil,
  PencilLine,
  Settings,
  Share2,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { bibExportUrl, errorMessage, exportUrl, pdfUrl } from '../api/client';
import { useProject, useUpdateProject } from '../api/hooks';
import type { SaveState } from '../editor/useChapterAutosave';
import { useHistory } from '../history/context';
import { formatRelativeDate } from '../lib/format';
import { useLastPdf } from '../pdf/lastPdfStore';
import { Button, IconButton, Menu, MenuItem, MenuSeparator, Popover } from '../ui';
import { Logo } from './Logo';
import { UserMenu } from './UserMenu';
import { t } from '@editmytex/shared';

export type { SaveState };

/**
 * Isola o indicador de histórico: fora de um `HistoryProvider` (por exemplo
 * em uma tela sem projeto) ele mostra apenas o estado do salvamento.
 */
class SilentErrorBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode },
  { failed: boolean }
> {
  constructor(props: { children: ReactNode; fallback?: ReactNode }) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // O indicador é opcional; nenhuma ação é necessária.
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}

export interface AppHeaderProps {
  saveState?: SaveState;
  onRetrySave?: () => void;
  onOpenSettings?: () => void;
  /** Abre a gestão dos tokens de agente (somente o dono). */
  onOpenAgentTokens?: () => void;
  onGeneratePdf?: () => void;
  /** "PDF rápido (rascunho)": mesmo diálogo, sem capa nem pré-textuais. */
  onGeneratePdfDraft?: () => void;
  generatingPdf?: boolean;
  breadcrumb?: ReactNode;
  /** Exibe o botão de menu que abre a gaveta da barra lateral. */
  onToggleSidebar?: () => void;
  sidebarOpen?: boolean;
  /** Avatares de quem mais está no projeto (aparecem antes do indicador de salvamento). */
  presence?: ReactNode;
  /** Projeto exibido; por padrão vem da rota `/projeto/:id`. */
  projectId?: string;
  /** Título já carregado pela página (evita uma consulta extra). */
  projectTitle?: string;
  /** Sobrescreve o papel do usuário no projeto. */
  role?: ProjectRole;
  /** Renomeia pelo chamador; sem ele, o cabeçalho usa a API do projeto. */
  onRenameProject?: (title: string) => void;
}

/** Indicador simples, usado quando o histórico ainda não está disponível. */
function SaveIndicator({ state, onRetry }: { state: SaveState; onRetry?: () => void }) {
  if (state === 'pending') {
    return (
      <span
        className="save-indicator save-indicator--pending"
        role="status"
        aria-label={t('Alterações ainda não salvas')}
        title={t('Alterações serão salvas após uma pausa na digitação')}
      >
        <PencilLine size={16} aria-hidden="true" />
        <span className="save-indicator__text">{t('Editando')}</span>
      </span>
    );
  }
  if (state === 'saving') {
    return (
      <span
        className="save-indicator save-indicator--saving"
        role="status"
        aria-label={t('Salvando')}
        title={t('Salvando…')}
      >
        <Loader2 size={16} className="spin" aria-hidden="true" />
        <span className="save-indicator__text">{t('Salvando…')}</span>
      </span>
    );
  }
  if (state === 'error') {
    return (
      <button
        type="button"
        className="save-indicator save-indicator--error"
        role="status"
        aria-label={t('Erro ao salvar')}
        onClick={onRetry}
        title={t('Tentar salvar novamente')}
      >
        <AlertCircle size={16} aria-hidden="true" />
        <span className="save-indicator__text">{t('Erro ao salvar')}</span>
      </button>
    );
  }
  return (
    <span className="save-indicator" role="status" aria-label={t('Salvo')} title={t('Salvo')}>
      <Check size={17} aria-hidden="true" />
      <span className="save-indicator__text">{t('Salvo')}</span>
    </span>
  );
}

const STATUS_REFRESH_MS = 30_000;

/**
 * Indicador único do cabeçalho: une o estado do salvamento do capítulo ao
 * último ponto do histórico — "Salvo · ponto há 2 min" — e abre a linha do
 * tempo ao clicar. Precisa estar dentro de `HistoryProvider`.
 */
function HistorySaveIndicator({ state, onRetry }: { state: SaveState; onRetry?: () => void }) {
  const { lastCommit, saving, saveFailed, openTimeline } = useHistory();
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), STATUS_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  if (state === 'saving' || saving) {
    return (
      <span
        className="save-indicator save-indicator--saving"
        role="status"
        aria-label={t('Salvando')}
        title={t('Salvando…')}
      >
        <Loader2 size={16} className="spin" aria-hidden="true" />
        <span className="save-indicator__text">{t('Salvando…')}</span>
      </span>
    );
  }

  if (state === 'error') {
    return (
      <button
        type="button"
        className="save-indicator save-indicator--error"
        role="status"
        aria-label={t('Erro ao salvar')}
        onClick={onRetry}
        title={t('Tentar salvar novamente')}
      >
        <AlertCircle size={16} aria-hidden="true" />
        <span className="save-indicator__text">{t('Erro ao salvar')}</span>
      </button>
    );
  }

  if (state === 'pending') {
    return (
      <span
        className="save-indicator save-indicator--pending"
        role="status"
        aria-label={t('Alterações ainda não salvas')}
        title={t('Alterações serão salvas após uma pausa na digitação')}
      >
        <PencilLine size={16} aria-hidden="true" />
        <span className="save-indicator__text">{t('Editando')}</span>
      </span>
    );
  }

  if (saveFailed) {
    return (
      <button
        type="button"
        className="save-indicator save-indicator--error"
        role="status"
        aria-label={t('Histórico do projeto: não foi possível salvar o ponto')}
        onClick={openTimeline}
        title={t('Ver histórico do projeto')}
      >
        <AlertCircle size={16} aria-hidden="true" />
        <span className="save-indicator__text">{t('Ponto não salvo')}</span>
      </button>
    );
  }

  if (!lastCommit) {
    return (
      <span className="save-indicator" role="status" aria-label={t('Salvo')} title={t('Salvo')}>
        <Check size={17} aria-hidden="true" />
        <span className="save-indicator__text">{t('Salvo')}</span>
      </span>
    );
  }

  const relative = formatRelativeDate(lastCommit.createdAt);
  return (
    <button
      type="button"
      className="save-indicator save-indicator--link"
      aria-label={t('Salvo · ponto {relative}', { relative })}
      title={t('Ver histórico do projeto (Ctrl+Alt+H)')}
      onClick={openTimeline}
    >
      <Check size={17} aria-hidden="true" />
      <span className="save-indicator__text">{t('Salvo')}</span>
      <span className="save-indicator__detail">{t('· ponto')} {relative}</span>
    </button>
  );
}

export function AppHeader({
  saveState,
  onRetrySave,
  onOpenSettings,
  onOpenAgentTokens,
  onGeneratePdf,
  onGeneratePdfDraft,
  generatingPdf = false,
  breadcrumb,
  onToggleSidebar,
  sidebarOpen = false,
  presence,
  projectId,
  projectTitle,
  role: roleProp,
  onRenameProject,
}: AppHeaderProps) {
  const params = useParams<{ id?: string }>();
  const routeProjectId = projectId ?? params.id;
  const projectQuery = useProject(routeProjectId);
  const updateProject = useUpdateProject(routeProjectId ?? '');

  const project = projectQuery.data;
  const title = projectTitle ?? project?.title;
  const role = roleProp ?? project?.role;

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [renameError, setRenameError] = useState('');
  const committingRef = useRef(false);
  const lastPdf = useLastPdf(routeProjectId);

  const openHistory = () => {
    window.dispatchEvent(
      new CustomEvent('editmytex:open-history', { detail: { projectId: routeProjectId } }),
    );
  };

  const openShare = () => {
    window.dispatchEvent(
      new CustomEvent('editmytex:open-share', { detail: { projectId: routeProjectId } }),
    );
  };

  const openReview = () => {
    window.dispatchEvent(
      new CustomEvent('editmytex:open-review', { detail: { projectId: routeProjectId } }),
    );
  };

  const startRename = () => {
    if (!title || !routeProjectId) return;
    committingRef.current = false;
    setTitleDraft(title);
    setRenameError('');
    setEditingTitle(true);
  };

  const cancelRename = () => {
    committingRef.current = false;
    setEditingTitle(false);
    setRenameError('');
  };

  const commitRename = () => {
    if (!editingTitle || committingRef.current) return;
    const next = titleDraft.trim();
    if (!next) {
      setRenameError(t('Dê um nome ao projeto.'));
      return;
    }
    if (next === title) {
      cancelRename();
      return;
    }
    if (onRenameProject) {
      onRenameProject(next);
      cancelRename();
      return;
    }
    if (!routeProjectId) {
      cancelRename();
      return;
    }
    committingRef.current = true;
    updateProject.mutate(
      { title: next },
      {
        onSuccess: () => {
          committingRef.current = false;
          setEditingTitle(false);
        },
        onError: (error) => {
          committingRef.current = false;
          setRenameError(errorMessage(error, t('Não foi possível renomear o projeto.')));
        },
      },
    );
  };

  return (
    <header className="app-header">
      <div className="app-header__left">
        {onToggleSidebar ? (
          <IconButton
            label={sidebarOpen ? t('Fechar menu') : t('Abrir menu')}
            className="app-header__menu"
            aria-expanded={sidebarOpen}
            onClick={onToggleSidebar}
          >
            <MenuIcon size={20} />
          </IconButton>
        ) : null}
        <Logo />
        {editingTitle ? (
          <form
            className="app-header__rename"
            onSubmit={(event) => {
              event.preventDefault();
              commitRename();
            }}
          >
            <input
              className="app-header__rename-input"
              aria-label={t('Nome do projeto')}
              value={titleDraft}
              autoFocus
              onChange={(event) => {
                setTitleDraft(event.target.value);
                setRenameError('');
              }}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelRename();
                }
              }}
            />
            {renameError ? (
              <span className="app-header__rename-error" role="alert">
                {renameError}
              </span>
            ) : null}
          </form>
        ) : title && routeProjectId ? (
          <button
            type="button"
            className="app-header__project app-header__project--editable"
            aria-label={t('Renomear projeto: {title}', { title })}
            title={t('{title} — clique para renomear', { title })}
            onClick={startRename}
          >
            <span className="app-header__project-name">{title}</span>
            <Pencil size={13} className="app-header__project-icon" aria-hidden="true" />
          </button>
        ) : breadcrumb ? (
          <div className="app-header__breadcrumb">{breadcrumb}</div>
        ) : null}
      </div>

      <div className="app-header__actions">
        {presence ?? null}
        {saveState ? (
          <>
            <SilentErrorBoundary fallback={<SaveIndicator state={saveState} onRetry={onRetrySave} />}>
              <HistorySaveIndicator state={saveState} onRetry={onRetrySave} />
            </SilentErrorBoundary>
            <span className="app-header__divider" aria-hidden="true" />
          </>
        ) : null}

        {role === 'reviewer' ? (
          <span
            className="app-header__role"
            title={t('Você pode ler e comentar, mas não editar o conteúdo.')}
          >
            <Eye size={13} aria-hidden="true" />
            {t('Modo revisão')}
          </span>
        ) : null}

        {onOpenSettings ? (
          <Button
            variant="outline"
            size="sm"
            className="app-header__action app-header__settings"
            aria-label={t('Configurações do documento')}
            title={t('Configurações do documento')}
            iconLeft={<Settings size={16} aria-hidden="true" />}
            onClick={onOpenSettings}
          >
            {t('Configurações do documento')}
          </Button>
        ) : null}

        {routeProjectId ? (
          <Popover
            align="end"
            ariaLabel={t('Mais ações')}
            trigger={(props) => (
              <Button
                variant="outline"
                size="sm"
                className="app-header__action app-header__more"
                aria-label={t('Mais ações')}
                title={t('Mais ações')}
                iconLeft={<MoreHorizontal size={18} aria-hidden="true" />}
                {...props}
              />
            )}
          >
            {(close) => (
              <Menu label={t('Mais ações')}>
                <MenuItem
                  icon={<ShieldCheck size={16} />}
                  onSelect={() => {
                    close();
                    openReview();
                  }}
                >
                  {t('Verificar documento')}
                </MenuItem>
                <MenuItem
                  icon={<Clock size={16} />}
                  onSelect={() => {
                    close();
                    openHistory();
                  }}
                >
                  {t('Histórico')}
                </MenuItem>
                {role === 'owner' ? (
                  <MenuItem
                    icon={<Share2 size={16} />}
                    onSelect={() => {
                      close();
                      openShare();
                    }}
                  >
                    {t('Compartilhar')}
                  </MenuItem>
                ) : null}
                {role === 'owner' && onOpenAgentTokens ? (
                  <MenuItem
                    icon={<Bot size={16} />}
                    onSelect={() => {
                      close();
                      onOpenAgentTokens();
                    }}
                  >
                    {t('Agentes e tokens')}
                  </MenuItem>
                ) : null}
              </Menu>
            )}
          </Popover>
        ) : null}

        {onGeneratePdf ? (
          <div className="split-button">
            <Button
              variant="primary"
              size="sm"
              className="app-header__action split-button__main"
              aria-label={t('Gerar PDF')}
              title={t('Gerar PDF')}
              iconLeft={<Download size={17} aria-hidden="true" />}
              onClick={onGeneratePdf}
              loading={generatingPdf}
            >
              {t('Gerar PDF')}
            </Button>
            <Popover
              align="end"
              ariaLabel={t('PDF e exportação')}
              className="split-button__popover"
              trigger={(props) => (
                <button
                  type="button"
                  className="split-button__toggle"
                  aria-label={t('PDF e exportação')}
                  title={t('PDF e exportação')}
                  {...props}
                >
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              )}
            >
              {(close) => (
                <Menu label={t('PDF e exportação')}>
                  <MenuItem
                    icon={<FileDown size={16} />}
                    disabled={generatingPdf}
                    onSelect={() => {
                      close();
                      onGeneratePdf();
                    }}
                  >
                    {t('Gerar PDF')}
                  </MenuItem>
                  {onGeneratePdfDraft ? (
                    <MenuItem
                      icon={<Zap size={16} />}
                      disabled={generatingPdf}
                      onSelect={() => {
                        close();
                        onGeneratePdfDraft();
                      }}
                    >
                      {t('PDF rápido (rascunho)')}
                    </MenuItem>
                  ) : null}
                  {routeProjectId && lastPdf ? (
                    <a
                      className="menu__item"
                      role="menuitem"
                      href={pdfUrl(routeProjectId, lastPdf.jobId, true)}
                      download
                      onClick={close}
                    >
                      <span className="menu__icon">
                        <Download size={16} />
                      </span>
                      <span className="menu__label">{t('Baixar último PDF')}</span>
                    </a>
                  ) : null}
                  {routeProjectId ? (
                    <>
                      <MenuSeparator />
                      <a
                        className="menu__item"
                        role="menuitem"
                        href={exportUrl(routeProjectId, 'docx')}
                        download
                        onClick={close}
                      >
                        <span className="menu__icon">
                          <FileText size={16} />
                        </span>
                        <span className="menu__label">{t('Exportar Word (.docx)')}</span>
                      </a>
                      <a
                        className="menu__item"
                        role="menuitem"
                        href={exportUrl(routeProjectId, 'md')}
                        download
                        onClick={close}
                      >
                        <span className="menu__icon">
                          <FileCode size={16} />
                        </span>
                        <span className="menu__label">{t('Exportar Markdown (.md)')}</span>
                      </a>
                      <a
                        className="menu__item"
                        role="menuitem"
                        href={exportUrl(routeProjectId, 'zip')}
                        download
                        onClick={close}
                      >
                        <span className="menu__icon">
                          <FileArchive size={16} />
                        </span>
                        <span className="menu__label">{t('Exportar pacote (.zip)')}</span>
                      </a>
                      <a
                        className="menu__item"
                        role="menuitem"
                        href={bibExportUrl(routeProjectId)}
                        download
                        onClick={close}
                      >
                        <span className="menu__icon">
                          <BookOpen size={16} />
                        </span>
                        <span className="menu__label">{t('Exportar referências (.bib)')}</span>
                      </a>
                    </>
                  ) : null}
                </Menu>
              )}
            </Popover>
          </div>
        ) : null}
        <UserMenu />
      </div>
    </header>
  );
}
