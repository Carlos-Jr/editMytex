/**
 * Modelo de dados do editMytex.
 *
 * O conteúdo de cada capítulo é armazenado como um documento ProseMirror/TipTap
 * (JSON). O usuário nunca vê Markdown nem LaTeX: o Markdown (dialeto Pandoc) é
 * gerado apenas no momento da compilação do PDF.
 */

// ---------------------------------------------------------------------------
// Usuários
// ---------------------------------------------------------------------------

export type UserRole = 'admin' | 'user';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: string; // ISO 8601
  /** Usuário-agente (token de API): não aparece em membros/admin, só no histórico. */
  isAgent?: boolean;
}

// ---------------------------------------------------------------------------
// Conteúdo do editor (subconjunto do JSON do TipTap usado pelo editMytex)
// ---------------------------------------------------------------------------

export interface DocMark {
  /** 'pending': trecho marcado pelo autor como pendente de revisão (não altera o PDF; aparece na verificação) */
  type: 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'link' | 'highlight' | 'textStyle' | 'subscript' | 'superscript' | 'pending';
  attrs?: Record<string, unknown>;
}

export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: DocMark[];
  text?: string;
}

/**
 * Nós personalizados (atributos obrigatórios):
 *
 * - `figure`        (bloco)  { imageId: string; caption: string; label: string; width: number /* % da largura, 10-100 *\/; source: string /* "Fonte:" ABNT; vazio = "Elaborado pelo autor" *\/ }
 * - `mathBlock`     (bloco)  { latex: string; label: string | null }
 * - `mathInline`    (inline) { latex: string }
 * - `citation`      (inline) { keys: string[]; mode: 'parenthetical' | 'narrative'; locator: string | null }
 * - `crossRef`      (inline) { target: string; format: 'number' | 'number-title' }
 *                     target = label de figura (fig-), tabela (tab-), equação (eq-) ou seção (sec-).
 *                     Seção: 'number' → "Seção 3.2"; 'number-title' → "Seção 3.2 – Título". Apêndice/anexo: "Apêndice A".
 *                     format é ignorado para figura/tabela/equação (sempre número).
 * - `footnote`      (inline) { text: string }   // nota de rodapé (texto simples)
 * - `hint`          (bloco)  { text: string }   // dica de escrita da estrutura guiada; NUNCA vai para o PDF/exportação
 * - `codeBlock`     (bloco)  { language: string | null; lineNumbers: boolean }
 *                     language = id de CODE_LANGUAGES (null = texto simples, sem realce); lineNumbers = numerar linhas no editor e no PDF.
 *                     Conteúdo: só texto. No PDF sai com realce de sintaxe do Pandoc no tema settings.codeTheme.
 * - `acronym`       (inline) { key: string }    // sigla do projeto (Acronym.key); 1ª ocorrência no documento expande "Forma longa (SIGLA)"
 * - `table`         (bloco)  nó padrão do TipTap; atributos extras { caption: string; label: string | null; source: string;
 *                     variant: 'table' | 'chart' } — 'chart' é um QUADRO (ABNT): numeração e lista próprias, bordas fechadas;
 *                     labels de quadro usam o prefixo "qua-"
 *
 * Nós padrão: doc, paragraph, heading{level 1-4}, text, bulletList, orderedList,
 * listItem, blockquote, codeBlock, hardBreak, horizontalRule, tableRow,
 * tableHeader, tableCell. O nível 1 de heading é o título do capítulo.
 * `heading` tem attrs { level: 1-4; label: string | null } — label estável "sec-<slug>" atribuído automaticamente
 * pelo editor na criação (único no projeto) e que NÃO muda ao renomear o título; usado por crossRef.
 * Numeração de seções: capítulos (kind 'chapter') incluídos numerados 1, 2, 3…; subseções 3.1, 3.1.1…;
 * apêndices "Apêndice A", anexos "Anexo A". A mesma regra vale no editor e no PDF.
 */
export type ChapterContent = DocNode; // sempre { type: 'doc', content: [...] }

export const EMPTY_DOC: ChapterContent = { type: 'doc', content: [{ type: 'paragraph' }] };

// ---------------------------------------------------------------------------
// Projeto
// ---------------------------------------------------------------------------

export interface ProjectSummary {
  id: string;
  title: string;
  template: TemplateId;
  updatedAt: string;
  /** Papel do usuário atual neste projeto */
  role: ProjectRole;
  ownerName: string;
}

/** Tipo de seção: capítulo numerado, apêndice (elaborado pelo autor) ou anexo (de terceiros). */
export type ChapterKind = 'chapter' | 'appendix' | 'annex';

export interface Chapter {
  id: string;
  projectId: string;
  title: string;
  kind: ChapterKind;
  position: number;
  /** Incluir este capítulo no PDF. */
  included: boolean;
  /** Meta de palavras definida pelo usuário (null = sem meta) */
  wordGoal: number | null;
  /** Notas privadas do autor sobre o capítulo (texto simples; não vão para o PDF) */
  notes: string;
  content: ChapterContent;
  updatedAt: string;
}

export type ChapterSummary = Omit<Chapter, 'content'>;

export interface ImageAsset {
  id: string;
  projectId: string;
  /** Nome original do arquivo, ex.: arquitetura.png */
  filename: string;
  mimeType: string;
  /** Label padrão sugerido ao inserir a figura, ex.: fig-arquitetura */
  defaultLabel: string;
  /** Legenda padrão sugerida ao inserir a figura */
  defaultCaption: string;
  size: number;
  createdAt: string;
}

export type BibEntryType =
  | 'article' | 'book' | 'inbook' | 'incollection' | 'inproceedings'
  | 'mastersthesis' | 'phdthesis' | 'techreport' | 'misc' | 'online' | 'unpublished';

export interface BibAttachment {
  filename: string;
  size: number;
  uploadedAt: string;
}

export interface BibEntryInput {
  key: string;
  type: BibEntryType;
  fields: Record<string, string>;
  /**
   * Metadados do PDF anexado. Faz parte dos pontos do histórico: o arquivo é
   * mantido enquanto um ponto retido referenciar a entrada, para que restaurar
   * ou derivar um projeto traga o anexo de volta.
   */
  attachment?: BibAttachment | null;
}

export interface BibEntry {
  id: string;
  projectId: string;
  /** PDF do trabalho anexado pelo usuário para leitura ao lado do editor */
  attachment: BibAttachment | null;
  /** Chave de citação BibTeX única no projeto, ex.: vaswani2017 */
  key: string;
  type: BibEntryType;
  /** Campos BibTeX (author, title, year, journal, booktitle, publisher, url, doi, pages, volume, number...) */
  fields: Record<string, string>;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Configurações do documento
// ---------------------------------------------------------------------------

export type TemplateId = 'artigo' | 'tcc' | 'dissertacao' | 'tese';

export interface AuthorDetail {
  name: string;
  affiliation: string; // ex.: "Instituto de Computação – Universidade X"
  email: string;
}

export interface AcademicInfo {
  title: string;
  subtitle: string;
  /** Nomes dos autores; mantido em sincronia com authorDetails[].name */
  authors: string[];
  /** Detalhes por autor (usados principalmente em artigos) */
  authorDetails: AuthorDetail[];
  advisor: string;
  coAdvisor: string;
  /** Instituição do orientador e do coorientador (impressas junto do nome, quando preenchidas) */
  advisorInstitution: string;
  coAdvisorInstitution: string;
  institution: string;
  /** Imagem do projeto usada como logotipo da instituição no topo da capa (null = sem logotipo) */
  logoImageId: string | null;
  faculty: string;
  program: string; // curso / programa de pós-graduação
  city: string;
  year: string;
  /** Texto de natureza do trabalho na folha de rosto (gerado pelo modelo se vazio) */
  preamble: string;
  abstractPt: string;
  keywordsPt: string[];
  abstractEn: string;
  keywordsEn: string[];
}

export interface DocumentElements {
  cover: boolean;          // capa
  titlePage: boolean;      // folha de rosto
  abstract: boolean;       // resumo / abstract
  toc: boolean;            // sumário
  listOfFigures: boolean;  // lista de figuras
  listOfTables: boolean;   // lista de tabelas
  listOfCharts: boolean;   // lista de quadros (ABNT separa quadro de tabela)
  advisorsOnCover: boolean; // orientador e coorientador também na capa
  listOfAcronyms: boolean; // lista de abreviaturas e siglas
  bibliography: boolean;   // referências
}

/** Elementos pré-textuais opcionais; entram no PDF quando preenchidos. */
export interface PretextualElements {
  dedication: string;      // dedicatória
  acknowledgments: string; // agradecimentos
  epigraph: string;        // epígrafe
  epigraphAuthor: string;
}

/** abnt: autor-data (Silva, 2024); abnt-numeric: sistema numérico da NBR 10520 [1]; ieee: [1] em inglês. */
export type CitationStyle = 'abnt' | 'abnt-numeric' | 'apa' | 'ieee';

/** Layout do artigo (só vale para template 'artigo') */
export type ArticleLayout = 'abnt' | 'sbc' | 'ieee';

/** Idioma do texto do documento (a interface do editMytex é sempre em português) */
export type DocumentLanguage = 'pt-BR' | 'en';

export interface DocumentSettings {
  template: TemplateId;
  language: DocumentLanguage;
  articleLayout: ArticleLayout;
  info: AcademicInfo;
  elements: DocumentElements;
  pretextual: PretextualElements;
  citationStyle: CitationStyle;
  fontSize: 10 | 11 | 12;
  lineSpacing: 1 | 1.5 | 2;
  paper: 'a4' | 'letter';
  /** Rodapé das páginas textuais. Configurações antigas sem o campo usam defaultSettings (tudo desligado). */
  footer: FooterSettings;
  /** Tema dos blocos de código (editor e PDF). Configurações antigas sem o campo usam 'monochrome'. */
  codeTheme: CodeTheme;
}

/**
 * Temas de realce dos blocos de código, todos para fundo claro.
 * - 'monochrome' (padrão): preto e branco, sem cores (estilo `monochrome` do Pandoc).
 * - 'gray': tons de cinza (tema próprio do editMytex, arquivo .theme do Pandoc em templates/).
 * - 'pygments' | 'tango' | 'kate' | 'haddock': coloridos, estilos de mesmo nome do Pandoc.
 */
export type CodeTheme = 'monochrome' | 'gray' | 'pygments' | 'tango' | 'kate' | 'haddock';

/**
 * Linguagens oferecidas no seletor do bloco de código. `id` é a classe enviada ao Pandoc
 * (nome de sintaxe do skylighting) e também o nome usado no realce do editor.
 */
export const CODE_LANGUAGES = [
  { id: 'python', label: 'Python' },
  { id: 'r', label: 'R' },
  { id: 'matlab', label: 'MATLAB' },
  { id: 'julia', label: 'Julia' },
  { id: 'c', label: 'C' },
  { id: 'cpp', label: 'C++' },
  { id: 'java', label: 'Java' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'sql', label: 'SQL' },
  { id: 'bash', label: 'Shell (Bash)' },
  { id: 'fortran', label: 'Fortran' },
  { id: 'latex', label: 'LaTeX' },
  { id: 'json', label: 'JSON' },
  { id: 'xml', label: 'XML/HTML' },
  { id: 'yaml', label: 'YAML' },
] as const;
export type CodeLanguageId = (typeof CODE_LANGUAGES)[number]['id'];

export type FooterPosition = 'left' | 'center' | 'right';

/**
 * Rodapé configurável (tudo opcional). Vale para os modelos abnTeX2 (tcc, dissertação, tese) e artigo genérico;
 * os leiautes SBC e IEEE seguem o padrão da publicação e ignoram estas opções.
 * Quando `pageNumber` está ativo, o número sai do cabeçalho (padrão ABNT no canto superior direito) e vai para o
 * rodapé, para não aparecer duas vezes. Páginas pré-textuais (capa, folha de rosto, resumo, sumário) ficam sem rodapé.
 */
export interface FooterSettings {
  pageNumber: { enabled: boolean; position: FooterPosition };
  /** Título do documento (settings.info.title ou título do projeto). */
  documentTitle: { enabled: boolean; position: FooterPosition };
  /** Nome do capítulo/seção atual (marca do LaTeX). */
  sectionName: { enabled: boolean; position: FooterPosition };
}

export interface Project extends ProjectSummary {
  settings: DocumentSettings;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Compilação
// ---------------------------------------------------------------------------

export type CompileStatus = 'queued' | 'running' | 'success' | 'error';

export type CompileMode = 'full' | 'draft';

export interface CompileJob {
  id: string;
  projectId: string;
  status: CompileStatus;
  /** Tipo de PDF; jobs antigos sem o campo são 'full'. */
  mode: CompileMode;
  /** Mensagem amigável ao usuário (nunca o log bruto do LaTeX) */
  message: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** Onde e por que a compilação falhou; só em jobs com erro (e nem sempre). */
  details?: CompileErrorDetails | null;
  /** Há registro da compilação para consultar em `/compile/:jobId/log`. */
  logAvailable?: boolean;
}

/** Parte do documento onde um erro de compilação foi encontrado. */
export type CompileErrorArea = 'chapter' | 'front' | 'references';

/** Onde um erro de compilação aconteceu no documento. */
export interface CompileErrorLocation {
  /**
   * `chapter`: dentro de um capítulo; `front`: antes do primeiro capítulo
   * (capa, resumo e demais informações do documento); `references`: na lista
   * de referências.
   */
  area: CompileErrorArea;
  /** Título do capítulo (no artigo e no rascunho, a seção de primeiro nível). */
  chapter: string | null;
  /** Id do capítulo no projeto, quando o título corresponde a um capítulo. */
  chapterId: string | null;
  /** Seção mais próxima dentro do capítulo, quando houver. */
  section: string | null;
  /** Trecho do texto em volta do erro, em texto simples. */
  excerpt: string;
  /** Texto para localizar no editor: o próprio caractere ou as palavras antes do erro. */
  search: string | null;
}

/** Caractere que o motor do PDF não conseguiu representar. */
export interface CompileErrorCharacter {
  char: string;
  /** Ex.: `U+207B`. */
  codePoint: string;
  /** Nome em português, quando conhecido. */
  name: string | null;
  /** Caractere que não aparece na tela (espaço de largura zero, controle…). */
  invisible: boolean;
}

/** Detalhes de uma compilação que falhou, para a interface e o Assistente. */
export interface CompileErrorDetails {
  location: CompileErrorLocation | null;
  character: CompileErrorCharacter | null;
  /** Todas as ocorrências do caractere no documento (limitadas), quando for esse o erro. */
  occurrences: CompileErrorLocation[];
  /** O erro como o LaTeX/Pandoc relatou: o trecho do registro, sem os comandos. */
  latexError: string | null;
}

// ---------------------------------------------------------------------------
// Histórico do projeto
// ---------------------------------------------------------------------------

/** idle: pausa na escrita; switch: troca de capítulo; leave: saída da página; compile: antes de gerar PDF;
 *  manual: salvo pelo usuário; restore: estado anterior a uma restauração; auto: criado pelo servidor */
export type CommitTrigger = 'idle' | 'switch' | 'leave' | 'compile' | 'manual' | 'restore' | 'auto';

export interface CommitChapterChange {
  chapterId: string;
  title: string;
  change: 'added' | 'removed' | 'modified' | 'renamed' | 'moved';
  wordsAdded: number;
  wordsRemoved: number;
}

export interface ProjectCommit {
  id: string;
  projectId: string;
  authorId: string;
  authorName: string;
  /** Para commits de agente: usuário que emitiu o token (null nos demais). */
  issuedByName: string | null;
  trigger: CommitTrigger;
  /** Nome dado pelo usuário ("Versão enviada ao orientador"); nomeados nunca são podados */
  label: string | null;
  createdAt: string;
  totalWords: number;
  /** Mudanças em relação ao ponto anterior */
  changes: CommitChapterChange[];
  settingsChanged: boolean;
  bibChanged: boolean;
}

export interface SnapshotChapter {
  id: string;
  title: string;
  kind: ChapterKind;
  position: number;
  included: boolean;
  content?: ChapterContent; // presente só na rota de capítulo
}

/**
 * Entrada da bibliografia como aparece num ponto do histórico: os campos da
 * referência mais o identificador da entrada (o PDF anexado é guardado por ele).
 */
export interface SnapshotBibEntry extends BibEntryInput {
  id?: string;
}

export interface ProjectSnapshot {
  commit: ProjectCommit;
  title: string;
  settings: DocumentSettings;
  chapters: SnapshotChapter[];
  /** Bibliografia do ponto, com os metadados do PDF anexado (`attachment`). */
  bib: SnapshotBibEntry[];
  acronyms: { key: string; long: string }[];
}

// ---------------------------------------------------------------------------
// Siglas
// ---------------------------------------------------------------------------

export interface Acronym {
  id: string;
  projectId: string;
  /** Sigla, única no projeto, ex.: LLM */
  key: string;
  /** Forma por extenso, ex.: Large Language Model */
  long: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Compartilhamento e comentários (revisão do orientador)
// ---------------------------------------------------------------------------

/** owner: dono; editor: edita conteúdo; reviewer: lê e comenta, não edita */
export type ProjectRole = 'owner' | 'editor' | 'reviewer';

export interface ProjectMember {
  userId: string;
  username: string;
  displayName: string;
  role: ProjectRole;
}

/** Âncora por citação de texto (independe de alterar o conteúdo do capítulo) */
export interface TextAnchor {
  quote: string;   // trecho exato comentado
  prefix: string;  // até 32 caracteres antes
  suffix: string;  // até 32 caracteres depois
}

export interface CommentReply {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface Comment {
  id: string;
  projectId: string;
  chapterId: string;
  authorId: string;
  authorName: string;
  anchor: TextAnchor;
  body: string;
  resolved: boolean;
  replies: CommentReply[];
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Verificação do documento
// ---------------------------------------------------------------------------

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface DocumentIssue {
  /** Código estável, ex.: 'broken_crossref', 'missing_bib_entry', 'figure_without_source', 'abstract_length' */
  code: string;
  severity: IssueSeverity;
  message: string;        // em português, acionável
  chapterId: string | null;
  /** label, chave de citação ou sigla relacionada, para navegar até o ponto */
  target: string | null;
  /** Aba de configurações que resolve o problema, quando aplicável */
  settingsTab: 'modelo' | 'informacoes' | 'elementos' | 'pretextuais' | 'arquivos' | 'formatacao' | null;
}

// ---------------------------------------------------------------------------
// Estatísticas de escrita
// ---------------------------------------------------------------------------

export interface WritingDay {
  date: string;   // AAAA-MM-DD (fuso do servidor)
  words: number;  // saldo líquido de palavras escritas no dia (pode ser negativo)
}

export interface WritingStats {
  totalWords: number;      // palavras atuais de todos os capítulos incluídos
  days: WritingDay[];      // últimos 90 dias com atividade
  streak: number;          // dias consecutivos (até hoje ou ontem) com saldo > 0
  dailyGoal: number | null;
}

// ---------------------------------------------------------------------------
// Agentes externos (tokens de API com escopo de projeto)
// ---------------------------------------------------------------------------

/** Token temporário que dá a um agente de IA acesso a um único projeto. */
export interface AgentToken {
  id: string;
  projectId: string;
  /** Nome do agente, ex.: "Qwen Code". */
  agentName: string;
  /** Modelo usado pelo agente, ex.: "Qwen 4.8Max". */
  model: string;
  /** Identificador do usuário-agente (linha em users com isAgent = true). */
  agentUserId: string;
  createdAt: string;
  expiresAt: string;
  /** Revogação; null enquanto ativo. */
  revokedAt: string | null;
  /** Nome de exibição do usuário que emitiu o token. */
  issuerName: string;
}

/** Dados para criar um token. */
export interface AgentTokenCreate {
  agentName: string;
  model: string;
  /** Validade em horas (padrão 24, máximo 720). */
  expiresInHours?: number;
}

/** Token recém-criado: o token em claro aparece UMA ÚNICA vez aqui. */
export interface AgentTokenCreated {
  /** Token em claro para repassar ao agente (Bearer). Não é armazenado. */
  token: string;
  agentToken: AgentToken;
}

/** Formato do conteúdo enviado pelo agente para edição. */
export type AgentContentFormat = 'latex' | 'markdown' | 'doc';
