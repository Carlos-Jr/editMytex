import { z } from 'zod';

import {
  t,
  CODE_THEMES,
  type ChangePasswordRequest,
  type CreateProjectRequest,
  type CreateUserRequest,
  type LoginRequest,
  type UpdateChapterRequest,
  type UpdateUserRequest,
} from '@editmytex/shared';

export const TEMPLATE_IDS = ['artigo', 'tcc', 'dissertacao', 'tese'] as const;
export const DOCUMENT_LANGUAGES = ['pt-BR', 'en'] as const;
export const CHAPTER_KINDS = ['chapter', 'appendix', 'annex'] as const;
export const MEMBER_ROLES = ['editor', 'reviewer'] as const;
export const BIB_ENTRY_TYPES = [
  'article',
  'book',
  'inbook',
  'incollection',
  'inproceedings',
  'mastersthesis',
  'phdthesis',
  'techreport',
  'misc',
  'online',
  'unpublished',
] as const;

const usernameSchema = z
  .string()
  .trim()
  .min(1, t('Informe o nome de usuário.'))
  .max(64, t('O nome de usuário deve ter no máximo 64 caracteres.'));

const passwordSchema = z
  .string()
  .min(6, t('A senha deve ter pelo menos 6 caracteres.'))
  .max(200, t('A senha deve ter no máximo 200 caracteres.'));

export const loginSchema = z.object({
  username: z.string().trim().min(1, t('Informe o nome de usuário.')),
  password: z.string().min(1, t('Informe a senha.')),
}) satisfies z.ZodType<LoginRequest>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, t('Informe a senha atual.')),
  newPassword: passwordSchema,
}) satisfies z.ZodType<ChangePasswordRequest>;

export const createUserSchema = z.object({
  username: usernameSchema,
  displayName: z
    .string()
    .trim()
    .min(1, t('Informe o nome de exibição.'))
    .max(120, t('O nome de exibição deve ter no máximo 120 caracteres.')),
  password: passwordSchema,
  role: z.enum(['admin', 'user']),
}) satisfies z.ZodType<CreateUserRequest>;

export const updateUserSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1, t('Informe o nome de exibição.'))
      .max(120, t('O nome de exibição deve ter no máximo 120 caracteres.'))
      .optional(),
    password: passwordSchema.optional(),
    role: z.enum(['admin', 'user']).optional(),
  }) satisfies z.ZodType<UpdateUserRequest>;

export const createProjectSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, t('Informe o título do projeto.'))
    .max(300, t('O título deve ter no máximo 300 caracteres.')),
  template: z.enum(TEMPLATE_IDS),
  language: z.enum(DOCUMENT_LANGUAGES).optional(),
}) satisfies z.ZodType<CreateProjectRequest>;


export const updateProjectSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, t('Informe o título do projeto.'))
      .max(300, t('O título deve ter no máximo 300 caracteres.'))
      .optional(),
  });

const authorDetailSchema = z.object({
  name: z.string(),
  affiliation: z.string(),
  email: z.string(),
});

const academicInfoSchema = z.object({
  title: z.string(),
  subtitle: z.string(),
  authors: z.array(z.string()),
  authorDetails: z.array(authorDetailSchema),
  advisor: z.string(),
  coAdvisor: z.string(),
  advisorInstitution: z.string(),
  coAdvisorInstitution: z.string(),
  institution: z.string(),
  logoImageId: z.string().min(1).nullable(),
  faculty: z.string(),
  program: z.string(),
  city: z.string(),
  year: z.string(),
  preamble: z.string(),
  abstractPt: z.string(),
  keywordsPt: z.array(z.string()),
  abstractEn: z.string(),
  keywordsEn: z.array(z.string()),
});

const documentElementsSchema = z.object({
  cover: z.boolean(),
  titlePage: z.boolean(),
  abstract: z.boolean(),
  toc: z.boolean(),
  listOfFigures: z.boolean(),
  listOfTables: z.boolean(),
  listOfCharts: z.boolean(),
  advisorsOnCover: z.boolean(),
  listOfAcronyms: z.boolean(),
  bibliography: z.boolean(),
});

const pretextualSchema = z.object({
  dedication: z.string(),
  acknowledgments: z.string(),
  epigraph: z.string(),
  epigraphAuthor: z.string(),
});

const footerPositionSchema = z.enum(['left', 'center', 'right'], {
  message: t('Posição do rodapé inválida.'),
});

/** Item do rodapé: o interruptor e a posição podem vir separados no PUT. */
const footerItemSchema = z.object({
  enabled: z.boolean({ message: t('O interruptor do rodapé deve ser verdadeiro ou falso.') }).optional(),
  position: footerPositionSchema.optional(),
});

export const footerSettingsSchema = z.object({
  pageNumber: footerItemSchema.optional(),
  documentTitle: footerItemSchema.optional(),
  sectionName: footerItemSchema.optional(),
});

/** Tema dos blocos de código: preto e branco, tons de cinza ou um dos coloridos. */
const codeThemeSchema = z.enum(CODE_THEMES, {
  message: t('Tema dos blocos de código inválido. Escolha preto e branco, tons de cinza ou um dos temas coloridos.'),
});

/**
 * Configurações do documento aceitas no PUT. Todos os campos são opcionais: os
 * ausentes herdam as configurações atuais e, por fim, os padrões do modelo
 * (projetos antigos continuam válidos).
 */
export const documentSettingsSchema = z.object({
  template: z.enum(TEMPLATE_IDS).optional(),
  language: z.enum(DOCUMENT_LANGUAGES).optional(),
  articleLayout: z.enum(['abnt', 'sbc', 'ieee']).optional(),
  info: academicInfoSchema.partial().optional(),
  elements: documentElementsSchema.partial().optional(),
  pretextual: pretextualSchema.partial().optional(),
  footer: footerSettingsSchema.optional(),
  codeTheme: codeThemeSchema.optional(),
  citationStyle: z.enum(['abnt', 'abnt-numeric', 'apa', 'ieee']).optional(),
  fontSize: z.union([z.literal(10), z.literal(11), z.literal(12)]).optional(),
  lineSpacing: z.union([z.literal(1), z.literal(1.5), z.literal(2)]).optional(),
  paper: z.enum(['a4', 'letter']).optional(),
});


/** O conteúdo do capítulo é validado apenas no nível superior: doc do TipTap. */
export const chapterContentSchema = z
  .object({ type: z.literal('doc', { message: t('O conteúdo do capítulo deve ser um documento.') }) })
  .catchall(z.unknown());

export const createChapterSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, t('Informe o título do capítulo.'))
    .max(300, t('O título deve ter no máximo 300 caracteres.')),
  kind: z.enum(CHAPTER_KINDS).optional(),
});

export const updateChapterSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, t('Informe o título do capítulo.'))
      .max(300, t('O título deve ter no máximo 300 caracteres.'))
      .optional(),
    content: chapterContentSchema.optional(),
    included: z.boolean().optional(),
    kind: z.enum(CHAPTER_KINDS).optional(),
    wordGoal: z
      .number()
      .int(t('A meta deve ser um número inteiro de palavras.'))
      .min(0, t('A meta não pode ser negativa.'))
      .max(1_000_000, t('A meta deve ter no máximo 1.000.000 de palavras.'))
      .nullable()
      .optional(),
    notes: z
      .string()
      .max(20_000, t('As notas devem ter no máximo 20.000 caracteres.'))
      .optional(),
    baseUpdatedAt: z
      .string()
      .trim()
      .min(1, t('A versão de origem do capítulo é inválida.'))
      .max(64, t('A versão de origem do capítulo é inválida.'))
      .optional(),
    baseContentHash: z
      .string()
      .regex(/^[0-9a-f]{6,32}$/, t('A versão de origem do capítulo é inválida.'))
      .optional(),
  }) satisfies z.ZodType<UpdateChapterRequest>;


export const acronymInputSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, t('Informe a sigla.'))
    .max(40, t('A sigla deve ter no máximo 40 caracteres.')),
  long: z
    .string()
    .trim()
    .min(1, t('Informe a forma por extenso.'))
    .max(300, t('A forma por extenso deve ter no máximo 300 caracteres.')),
});

export const acronymUpdateSchema = acronymInputSchema.partial();

export const addMemberSchema = z.object({
  username: z.string().trim().min(1, t('Informe o nome de usuário.')),
  role: z.enum(MEMBER_ROLES),
});

export const updateMemberSchema = z.object({
  role: z.enum(MEMBER_ROLES),
});

const anchorTextSchema = z
  .string()
  .max(64, t('O trecho de contexto do comentário é muito longo.'))
  .default('');

export const textAnchorSchema = z.object({
  quote: z
    .string()
    .trim()
    .min(1, t('Selecione o trecho que receberá o comentário.'))
    .max(5000, t('O trecho comentado é muito longo.')),
  prefix: anchorTextSchema,
  suffix: anchorTextSchema,
});

export const createCommentSchema = z.object({
  chapterId: z.string().min(1, t('Informe o capítulo do comentário.')),
  anchor: textAnchorSchema,
  body: z
    .string()
    .trim()
    .min(1, t('Escreva o comentário.'))
    .max(5000, t('O comentário deve ter no máximo 5.000 caracteres.')),
});

export const createReplySchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, t('Escreva a resposta.'))
    .max(5000, t('A resposta deve ter no máximo 5.000 caracteres.')),
});

export const updateCommentSchema = z
  .object({
    resolved: z.boolean().optional(),
    body: z
      .string()
      .trim()
      .min(1, t('Escreva o comentário.'))
      .max(5000, t('O comentário deve ter no máximo 5.000 caracteres.'))
      .optional(),
  })
  .refine(
    (value) => value.resolved !== undefined || value.body !== undefined,
    t('Informe o que deve ser alterado no comentário.'),
  );

export const writingGoalSchema = z.object({
  dailyGoal: z
    .number()
    .int(t('A meta diária deve ser um número inteiro de palavras.'))
    .min(0, t('A meta diária não pode ser negativa.'))
    .max(1_000_000, t('A meta diária deve ter no máximo 1.000.000 de palavras.'))
    .nullable(),
});


export const chapterOrderSchema = z.object({
  ids: z
    .array(z.string().min(1))
    .min(1, t('Informe a ordem dos capítulos.'))
    .refine((ids) => new Set(ids).size === ids.length, t('A ordem contém capítulos repetidos.')),
});

export const imageUpdateSchema = z
  .object({
    defaultLabel: z
      .string()
      .trim()
      .min(1, t('Informe o rótulo da figura.'))
      .max(200, t('O rótulo deve ter no máximo 200 caracteres.'))
      .optional(),
    defaultCaption: z
      .string()
      .trim()
      .max(500, t('A legenda deve ter no máximo 500 caracteres.'))
      .optional(),
    filename: z
      .string()
      .trim()
      .min(1, t('Informe o nome do arquivo.'))
      .max(255, t('O nome do arquivo deve ter no máximo 255 caracteres.'))
      .optional(),
  });

export const bibEntryInputSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, t('Informe a chave de citação.'))
    .max(200, t('A chave deve ter no máximo 200 caracteres.')),
  type: z.enum(BIB_ENTRY_TYPES),
  fields: z.record(z.string(), z.string()),
});

export const bibEntryUpdateSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1, t('Informe a chave de citação.'))
      .max(200, t('A chave deve ter no máximo 200 caracteres.'))
      .optional(),
    type: z.enum(BIB_ENTRY_TYPES).optional(),
    fields: z.record(z.string(), z.string()).optional(),
  });

export const bibImportSchema = z.object({
  bibtex: z.string().min(1, t('Cole o conteúdo BibTeX para importar.')),
});

// ---------------------------------------------------------------------------
// Agentes externos (tokens de API com escopo de projeto)
// ---------------------------------------------------------------------------

export const AGENT_CONTENT_FORMATS = ['latex', 'markdown', 'doc'] as const;

const agentFormatSchema = z.enum(AGENT_CONTENT_FORMATS, {
  message: t('Formato de conteúdo inválido. Use "latex", "markdown" ou "doc".'),
});

const agentContentSchema = z.string({
  message: t('O conteúdo deve ser um texto.'),
});

/** Alvo de seção: título do heading ou rótulo estável (sec-…). */
export const agentSectionSchema = z.object({
  heading: z.string().trim().max(500, t('O título da seção é longo demais.')).optional(),
  label: z.string().trim().max(200, t('O rótulo da seção é longo demais.')).optional(),
});

const agentAnchorSchema = z
  .string()
  .trim()
  .max(5_000, t('O trecho de referência é longo demais.'));

const agentBaseContentHashSchema = z
  .string()
  .regex(/^[0-9a-f]{6,32}$/, t('A versão de origem do capítulo é inválida.'));

export const agentTokenCreateSchema = z.object({
  agentName: z
    .string()
    .trim()
    .min(1, t('Informe o nome do agente.'))
    .max(200, t('O nome do agente deve ter no máximo 200 caracteres.')),
  model: z
    .string()
    .trim()
    .min(1, t('Informe o modelo do agente.'))
    .max(200, t('O nome do modelo deve ter no máximo 200 caracteres.')),
  expiresInHours: z
    .number()
    .int(t('A validade deve ser um número inteiro de horas.'))
    .min(1, t('A validade deve ser de pelo menos 1 hora.'))
    .max(720, t('A validade deve ser de no máximo 720 horas.'))
    .optional(),
});

export const agentChapterCreateSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, t('Informe o título do capítulo.'))
    .max(300, t('O título deve ter no máximo 300 caracteres.')),
  content: agentContentSchema,
  format: agentFormatSchema,
  kind: z.enum(CHAPTER_KINDS).optional(),
});

export const agentAppendSchema = z.object({
  content: agentContentSchema,
  format: agentFormatSchema,
  baseContentHash: agentBaseContentHashSchema.optional(),
});

export const agentParagraphInsertSchema = z.object({
  content: agentContentSchema,
  format: agentFormatSchema,
  section: agentSectionSchema.optional(),
  after: agentAnchorSchema.optional(),
  baseContentHash: agentBaseContentHashSchema.optional(),
});

export const agentParagraphReplaceSchema = z.object({
  find: agentAnchorSchema,
  content: agentContentSchema,
  format: agentFormatSchema,
  section: agentSectionSchema.optional(),
  baseContentHash: agentBaseContentHashSchema.optional(),
});

export const agentSectionBodySchema = z.object({
  section: agentSectionSchema,
  content: agentContentSchema,
  format: agentFormatSchema,
  baseContentHash: agentBaseContentHashSchema.optional(),
});

export const agentFigureInsertSchema = z.object({
  imageId: z
    .string()
    .trim()
    .min(1, t('Informe a imagem da figura.'))
    .max(200, t('O identificador da imagem é inválido.')),
  caption: z.string().trim().max(500, t('A legenda deve ter no máximo 500 caracteres.')).optional(),
  label: z.string().trim().max(200, t('O rótulo deve ter no máximo 200 caracteres.')).optional(),
  section: agentSectionSchema.optional(),
  after: agentAnchorSchema.optional(),
  baseContentHash: agentBaseContentHashSchema.optional(),
});

export const agentWholeContentSchema = z.object({
  content: agentContentSchema,
  format: agentFormatSchema,
  baseContentHash: agentBaseContentHashSchema,
});

const agentReferenceDataSchema = z.object(
  {
    key: z.string().trim().max(200, t('A chave deve ter no máximo 200 caracteres.')).optional(),
    type: z.enum(BIB_ENTRY_TYPES, {
      message: t('Informe o tipo da referência (type): article, book, inproceedings…'),
    }),
    fields: z.record(z.string(), z.string({ message: t('Os campos devem ser textos.') }), {
      message: t('Informe os campos da referência (fields).'),
    }),
  },
  { message: t('Os dados da referência (dados) devem ser um objeto.') },
);

export const agentBibliographySchema = z.object({
  doi: z.string().trim().max(500, t('O DOI é longo demais.')).optional(),
  dados: agentReferenceDataSchema.optional(),
});

export const agentAcronymSchema = z.object({
  sigla: z
    .string()
    .trim()
    .min(1, t('Informe a sigla.'))
    .max(40, t('A sigla deve ter no máximo 40 caracteres.')),
  significado: z
    .string()
    .trim()
    .min(1, t('Informe a forma por extenso.'))
    .max(300, t('A forma por extenso deve ter no máximo 300 caracteres.')),
});

export const commitLabelSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1, t('Informe o nome do ponto.'))
    .max(200, t('O nome do ponto deve ter no máximo 200 caracteres.'))
    .optional(),
});
