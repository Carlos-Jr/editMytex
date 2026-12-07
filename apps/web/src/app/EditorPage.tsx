import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { FileText } from 'lucide-react';
import type { CompileMode } from '@editmytex/shared';
import type { Editor } from '@tiptap/core';
import { ApiError } from '../api/client';
import {
  useBibliography,
  useChapter,
  useChapters,
  useImages,
  useProject,
} from '../api/hooks';
import { useComments } from '../api/comments';
import { useAuth } from './AuthContext';
import { AgentTokensDialog } from '../dialogs/AgentTokensDialog';
import { GeneratePdfDialog } from '../dialogs/GeneratePdfDialog';
import { SettingsDialog } from '../dialogs/SettingsDialog';
import { ShareDialog } from '../dialogs/ShareDialog';
import { ChapterEditor, type ChapterEditorHandle } from '../editor/ChapterEditor';
import { useEditorMenu } from '../editor/menus/editorMenuStore';
import { ProjectIndexSync } from '../editor/ProjectIndexSync';
import type { SaveState } from '../editor/useChapterAutosave';
import { useProjectData } from '../editor/projectStore';
import { normalizeCodeTheme } from '../lib/codeThemes';
import { HistoryProvider, HistorySnapshot, useHistory } from '../history';
import {
  PresenceAvatars,
  usePresence,
  usePresenceStore,
} from '../presence';
import { Sidebar } from '../sidebar/Sidebar';
import {
  FOCUS_MODE_EVENT,
  OPEN_READER_EVENT,
  OPEN_SHARE_EVENT,
  openHistory,
  requestScrollTo,
} from '../sidebar/events';
import { FocusBar } from '../sidebar/FocusBar';
import { ReferenceReader } from '../sidebar/ReferenceReader';
import { useProjectContents, useProjectUsage } from '../sidebar/projectUsage';
import { getUiState, useUiStore } from '../sidebar/uiStore';
import { Button } from '../ui';
import type { CommandContext } from '../commands/types';
import { CommandContextProvider } from '../commands/registry';
import { AppHeader } from './AppHeader';
import { EditorCommandBridge } from './EditorCommandBridge';
import { LoadingScreen } from './LoadingScreen';
import { t } from '@editmytex/shared';

/** Ação fixa do atalho de recolher/expandir o painel (Ctrl+\). */
function isTogglePanelShortcut(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && (event.key === '\\' || event.code === 'Backslash');
}

function isFocusShortcut(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f';
}

/**
 * Área central: o capítulo aberto ou, quando um ponto do histórico está
 * selecionado, o documento daquele momento em modo somente leitura. A lista de
 * pontos continua na barra lateral.
 */
function EditorMain({ children }: { children: ReactNode }) {
  const { selectedCommitId } = useHistory();
  return (
    <main className="editor-main">
      {selectedCommitId ? <HistorySnapshot /> : children}
    </main>
  );
}

export function EditorPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const projectQuery = useProject(projectId);
  const chaptersQuery = useChapters(projectId);
  const imagesQuery = useImages(projectId);
  const bibliographyQuery = useBibliography(projectId);
  const { user } = useAuth();

  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('modelo');
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfMode, setPdfMode] = useState<CompileMode>('full');
  const [preparingPdf, setPreparingPdf] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [agentTokensOpen, setAgentTokensOpen] = useState(false);
  const [readerBibId, setReaderBibId] = useState<string | null>(null);
  const [pendingTarget, setPendingTarget] = useState<{
    chapterId: string;
    target: string | null;
    /** Texto a procurar com o Localizar quando o capítulo abrir. */
    find?: string | null;
  } | null>(null);
  const chapterRef = useRef<ChapterEditorHandle | null>(null);

  const openSettings = useCallback((tab = 'modelo') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const focusMode = useUiStore((state) => state.focusMode);
  const typewriter = useUiStore((state) => state.typewriter);
  const setFocusMode = useUiStore((state) => state.setFocusMode);
  const toggleFocusMode = useUiStore((state) => state.toggleFocusMode);
  const toggleCollapsed = useUiStore((state) => state.toggleCollapsed);
  const openPanel = useUiStore((state) => state.openPanel);

  const chapters = chaptersQuery.data ?? [];
  const chapterQuery = useChapter(projectId, activeChapterId);
  const commentsQuery = useComments(projectId);

  const documents = useProjectContents(projectId, chapters);
  const usage = useProjectUsage(chapters, documents);

  // Presença: quem mais está no projeto/capítulo e quem detém o bloqueio de escrita.
  const presenceOthers = usePresenceStore((state) => state.others);
  const presenceLocks = usePresenceStore((state) => state.locks);
  const reloadLatestChapter = useCallback(async () => {
    await chapterRef.current?.reload();
  }, []);
  const presence = usePresence(projectId ?? null, activeChapterId, editor, {
    canWrite: (projectQuery.data?.role ?? 'reviewer') !== 'reviewer',
    currentUserId: user?.id ?? null,
    reloadLatest: reloadLatestChapter,
  });
  const findChapterTitle = useCallback(
    (chapterId: string | null): string | null =>
      chapterId
        ? (chapters.find((chapter) => chapter.id === chapterId)?.title ?? null)
        : null,
    [chapters],
  );

  const setProject = useProjectData((state) => state.setProject);
  const setImages = useProjectData((state) => state.setImages);
  const setBibliography = useProjectData((state) => state.setBibliography);
  const setCitationStyle = useProjectData((state) => state.setCitationStyle);
  const setCodeTheme = useProjectData((state) => state.setCodeTheme);
  const clearProjectData = useProjectData((state) => state.clear);

  useEffect(() => {
    if (projectId) setProject(projectId);
  }, [projectId, setProject]);

  useEffect(() => {
    setImages(imagesQuery.data ?? []);
  }, [imagesQuery.data, setImages]);

  useEffect(() => {
    setBibliography(bibliographyQuery.data ?? []);
  }, [bibliographyQuery.data, setBibliography]);

  useEffect(() => {
    if (projectQuery.data) setCitationStyle(projectQuery.data.settings.citationStyle);
  }, [projectQuery.data, setCitationStyle]);

  // Tema dos blocos de código: vale para todos os capítulos abertos.
  useEffect(() => {
    setCodeTheme(normalizeCodeTheme(projectQuery.data?.settings.codeTheme));
  }, [projectQuery.data, setCodeTheme]);

  useEffect(() => () => clearProjectData(), [clearProjectData]);

  // O editor lê o modo foco e a linha centralizada pela classe no <body>.
  useEffect(() => {
    document.body.classList.toggle('focus-mode', focusMode);
  }, [focusMode]);

  useEffect(() => {
    document.body.classList.toggle('typewriter', typewriter);
  }, [typewriter]);

  useEffect(
    () => () => {
      document.body.classList.remove('focus-mode');
      document.body.classList.remove('typewriter');
    },
    [],
  );

  useEffect(() => {
    if (!chaptersQuery.data) return;
    const list = chaptersQuery.data;
    setActiveChapterId((current) => {
      if (current && list.some((chapter) => chapter.id === current)) return current;
      return list[0]?.id ?? null;
    });
  }, [chaptersQuery.data]);

  // Atalhos: Ctrl+\ recolhe/expande o painel; Ctrl+Shift+F alterna o modo foco; Esc sai dele.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTogglePanelShortcut(event)) {
        event.preventDefault();
        toggleCollapsed();
        return;
      }
      if (isFocusShortcut(event)) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (event.key === 'Escape' && getUiState().focusMode) {
        event.preventDefault();
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setFocusMode, toggleCollapsed, toggleFocusMode]);

  // Eventos disparados por outros módulos (cabeçalho, comando /foco, editor).
  useEffect(() => {
    const onFocusMode = (event: Event) => {
      const detail = (event as CustomEvent<{ on?: boolean }>).detail;
      setFocusMode(Boolean(detail?.on));
    };
    const onOpenReader = (event: Event) => {
      const detail = (event as CustomEvent<{ bibId?: string }>).detail;
      if (detail?.bibId) setReaderBibId(detail.bibId);
    };
    const onOpenShare = () => setShareOpen(true);

    window.addEventListener(FOCUS_MODE_EVENT, onFocusMode);
    window.addEventListener(OPEN_READER_EVENT, onOpenReader);
    window.addEventListener(OPEN_SHARE_EVENT, onOpenShare);
    return () => {
      window.removeEventListener(FOCUS_MODE_EVENT, onFocusMode);
      window.removeEventListener(OPEN_READER_EVENT, onOpenReader);
      window.removeEventListener(OPEN_SHARE_EVENT, onOpenShare);
    };
  }, [setFocusMode]);

  const handleSelectChapter = useCallback(
    async (chapterId: string) => {
      if (chapterId === activeChapterId) return;
      setSaveState('saved');
      // O salvamento pendente termina antes da troca: o histórico cria o ponto
      // 'switch' já com o conteúdo novo gravado.
      await chapterRef.current?.flush();
      setActiveChapterId(chapterId);
    },
    [activeChapterId],
  );

  // Pedidos de navegação da verificação: abre o capítulo e destaca o ponto.
  useEffect(() => {
    const onNavigate = (event: Event) => {
      const detail = (
        event as CustomEvent<{ chapterId?: string; target?: string | null; find?: string | null }>
      ).detail;
      if (!detail?.chapterId) return;
      const chapterId = detail.chapterId;
      setPendingTarget({ chapterId, target: detail.target ?? null, find: detail.find ?? null });
      void handleSelectChapter(chapterId);
    };
    const onOpenSettings = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string }>).detail;
      openSettings(detail?.tab ?? 'modelo');
    };
    // "Verificar documento" abre o painel da barra lateral, não um diálogo.
    const onOpenReview = () => openPanel('review');

    window.addEventListener('editmytex:navigate', onNavigate);
    window.addEventListener('editmytex:open-settings', onOpenSettings);
    window.addEventListener('editmytex:open-review', onOpenReview);
    return () => {
      window.removeEventListener('editmytex:navigate', onNavigate);
      window.removeEventListener('editmytex:open-settings', onOpenSettings);
      window.removeEventListener('editmytex:open-review', onOpenReview);
    };
  }, [handleSelectChapter, openSettings, openPanel]);

  // O alvo só pode ser procurado quando o capítulo pedido já está aberto e o
  // editor correspondente montou seus ouvintes de rolagem.
  useEffect(() => {
    if (!pendingTarget || !editor) return;
    if (activeChapterId !== pendingTarget.chapterId) return;
    if (chapterQuery.data?.id !== pendingTarget.chapterId) return;

    const target = pendingTarget.target;
    const find = pendingTarget.find;
    const timer = window.setTimeout(() => {
      if (target) requestScrollTo({ label: target });
      if (find) {
        // Abre o Localizar já com o texto e vai à primeira ocorrência.
        useEditorMenu.getState().setFindMode('find');
        editor.commands.setFindQuery({ query: find });
        editor.commands.findNext();
      }
      setPendingTarget(null);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pendingTarget, activeChapterId, chapterQuery.data, editor]);

  const handleEditorReady = useCallback((instance: Editor | null) => {
    setEditor(instance);
  }, []);

  // Há texto selecionado? Os comandos que agem sobre o trecho só aparecem assim.
  useEffect(() => {
    if (!editor) {
      setHasSelection(false);
      return;
    }
    const update = () => setHasSelection(!editor.state.selection.empty);
    update();
    editor.on('selectionUpdate', update);
    return () => {
      editor.off('selectionUpdate', update);
    };
  }, [editor]);


  // Contexto publicado para a paleta e para os menus de comando.
  const commandContext = useMemo<CommandContext>(
    () => ({
      projectId: projectId ?? null,
      chapterId: activeChapterId,
      editor,
      role: projectQuery.data?.role ?? null,
      language: projectQuery.data?.settings.language ?? 'pt-BR',
      hasSelection,
      navigate,
    }),
    [
      projectId,
      activeChapterId,
      editor,
      projectQuery.data?.role,
      projectQuery.data?.settings.language,
      hasSelection,
      navigate,
    ],
  );

  const handleGeneratePdf = async (mode: CompileMode = 'full') => {
    setPreparingPdf(true);
    try {
      await chapterRef.current?.flush();
    } finally {
      setPreparingPdf(false);
      setPdfMode(mode);
      setPdfOpen(true);
    }
  };

  if (!projectId) return <LoadingScreen />;

  if (projectQuery.isLoading || chaptersQuery.isLoading) {
    return <LoadingScreen label={t('Abrindo o projeto…')} />;
  }

  if (projectQuery.isError) {
    const notFound =
      projectQuery.error instanceof ApiError && projectQuery.error.status === 404;
    return (
      <div className="empty-state empty-state--page">
        <FileText size={30} aria-hidden="true" />
        <h1>{notFound ? t('Projeto não encontrado') : t('Não foi possível abrir o projeto')}</h1>
        <p>
          {notFound
            ? t('Ele pode ter sido excluído ou pertence a outra conta.')
            : t('Tente novamente em instantes.')}
        </p>
        <Button variant="primary" onClick={() => window.location.assign('/')}>
          {t('Voltar aos projetos')}
        </Button>
      </div>
    );
  }

  const project = projectQuery.data;
  if (!project) return <LoadingScreen label={t('Abrindo o projeto…')} />;

  const canWrite = project.role !== 'reviewer';
  const canModerate = project.role === 'owner';
  const bibliography = bibliographyQuery.data ?? [];
  const readerEntry =
    readerBibId !== null ? bibliography.find((entry) => entry.id === readerBibId) ?? null : null;
  const activeChapter = chapterQuery.data ?? null;
  const words = activeChapterId ? (usage.words.get(activeChapterId) ?? 0) : 0;

  const page = (
    <div className={['editor-page', focusMode ? 'editor-page--focus' : ''].filter(Boolean).join(' ')}>
      <AppHeader
        saveState={saveState}
        onRetrySave={() => void chapterRef.current?.flush()}
        onOpenSettings={() => openSettings('modelo')}
        onOpenAgentTokens={() => setAgentTokensOpen(true)}
        onGeneratePdf={() => void handleGeneratePdf('full')}
        onGeneratePdfDraft={() => void handleGeneratePdf('draft')}
        generatingPdf={preparingPdf}
        presence={
          <PresenceAvatars others={presenceOthers} chapterTitle={findChapterTitle} />
        }
        breadcrumb={<span className="app-header__project">{project.title}</span>}
      />

      <div className="editor-layout">
        <Sidebar
          projectId={project.id}
          projectTitle={project.title}
          chapters={chapters}
          activeChapterId={activeChapterId}
          activeContent={activeChapter?.content ?? null}
          onSelectChapter={(chapterId) => void handleSelectChapter(chapterId)}
          images={imagesQuery.data ?? []}
          bibliography={bibliography}
          usage={usage}
          citationStyle={project.settings.citationStyle}
          comments={commentsQuery.data ?? []}
          currentUserId={user?.id ?? null}
          canWrite={canWrite}
          canModerate={canModerate}
          onOpenHistory={openHistory}
          presence={presenceOthers}
          locks={presenceLocks}
        />

        <EditorMain>
          <div className="editor-card">
            {chapters.length === 0 ? (
              <div className="editor-empty">
                <FileText size={28} aria-hidden="true" />
                <h2>{t('Nenhum documento ainda')}</h2>
                <p>{t('Use o botão + no painel Documentos para criar o primeiro capítulo.')}</p>
              </div>
            ) : !activeChapterId || chapterQuery.isLoading ? (
              <div className="editor-loading">
                <span className="spinner" role="status" aria-label={t('Carregando documento')} />
              </div>
            ) : chapterQuery.isError || !chapterQuery.data ? (
              <div className="editor-empty">
                <p>{t('Não foi possível carregar este documento.')}</p>
                <Button variant="outline" onClick={() => void chapterQuery.refetch()}>
                  {t('Tentar novamente')}
                </Button>
              </div>
            ) : (
              <ChapterEditor
                key={chapterQuery.data.id}
                ref={chapterRef}
                projectId={project.id}
                chapter={chapterQuery.data}
                onStateChange={setSaveState}
                onEditorReady={handleEditorReady}
                presence={presence}
                onLockLost={presence.refresh}
              />
            )}
          </div>
        </EditorMain>

        {readerEntry ? (
          <ReferenceReader
            key={readerEntry.id}
            projectId={project.id}
            entry={readerEntry}
            onClose={() => setReaderBibId(null)}
          />
        ) : null}
      </div>

      <FocusBar
        chapterId={activeChapterId}
        words={words}
        onExit={() => setFocusMode(false)}
      />

      <ProjectIndexSync projectId={project.id} chapters={chapters} />

      <EditorCommandBridge
        projectId={project.id}
        chapters={chapters}
        onGeneratePdf={(mode) => void handleGeneratePdf(mode)}
      />

      <SettingsDialog
        open={settingsOpen}
        project={project}
        chapters={chapters}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
      />

      <ShareDialog
        open={shareOpen}
        projectId={project.id}
        canManage={canModerate}
        onClose={() => setShareOpen(false)}
      />

      <AgentTokensDialog
        open={agentTokensOpen}
        projectId={project.id}
        onClose={() => setAgentTokensOpen(false)}
      />

      <GeneratePdfDialog
        open={pdfOpen}
        projectId={project.id}
        project={project}
        mode={pdfMode}
        canWrite={canWrite}
        onPreencherAgora={() => {
          setPdfOpen(false);
          openSettings('informacoes');
        }}
        onClose={() => setPdfOpen(false)}
      />
    </div>
  );

  return (
    <HistoryProvider projectId={project.id} activeChapterId={activeChapterId}>
      <CommandContextProvider value={commandContext} userId={user?.id ?? null}>
        {page}
      </CommandContextProvider>
    </HistoryProvider>
  );
}
