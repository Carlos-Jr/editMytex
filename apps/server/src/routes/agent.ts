/**
 * API REST para agentes externos (`/api/agent/*`).
 *
 * O projeto vem do token Bearer — a rota nunca recebe o id de um projeto. O
 * agente assina o histórico (`request.user`) e o usuário humano que emitiu o
 * token aparece como emissor (`issuedByUserId`). Toda escrita grava um ponto.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  t,
  appendBlocks,
  findParagraphIndex,
  findSectionRange,
  insertAfterIndex,
  replaceBlockAt,
  replaceSectionBody,
  type ChapterContent,
  type DocNode,
  type ProjectRole,
} from '@editmytex/shared';

import { projectDataDir, projectImagesDir, type Config } from '../config.js';
import type { Guards } from '../auth/guard.js';
import { findAcronymByKey, insertAcronym, listAcronyms } from '../db/acronyms.js';
import { listBibEntries } from '../db/bib.js';
import {
  findChapter,
  insertChapter,
  listChapterSummaries,
  listChapters,
  nextChapterPosition,
} from '../db/chapters.js';
import { findLatestCompileJob, toCompileJob } from '../db/compile-jobs.js';
import { findImage, insertImage, listImages, toImageAsset } from '../db/images.js';
import { withTransaction } from '../db/index.js';
import { touchProject } from '../db/projects.js';
import { createCommit } from '../history/commits.js';
import { HttpError, conflictError, notFoundError, validationError } from '../http/errors.js';
import {
  agentAcronymSchema,
  agentBibliographySchema,
  agentChapterCreateSchema,
  agentFigureInsertSchema,
  agentParagraphInsertSchema,
  agentParagraphReplaceSchema,
  agentSectionBodySchema,
  agentWholeContentSchema,
  agentAppendSchema,
  commitLabelSchema,
} from '../http/schemas.js';
import { parseInput } from '../http/validation.js';
import type { PresenceRegistry } from '../presence/index.js';
import { exportDocx, exportMarkdown, exportZip } from '../compiler/export.js';
import type { CompileInput, CompilerConfig } from '../compiler/types.js';
import { readLatestCompileError } from '../assistant/tools/compile.js';
import {
  addReferenceByDoi,
  addReferenceFromData,
  referenceDataProblem,
  type AddedReference,
} from '../assistant/tools/references.js';
import {
  captionFromFilename,
  detectImageType,
  imageFilePath,
  labelFromFilename,
  sanitizeFilename,
} from '../storage/image-files.js';
import { MAX_IMAGE_BYTES } from './images.js';
import { exportFilename } from './export.js';
import { currentUser, loadProjectForUser } from './helpers.js';
import {
  AgentEditConflictError,
  applyAgentChapterEdit,
  contentBlocks,
  convertContent,
  type ApplyAgentChapterEditResult,
} from './agent-edits.js';

export type AgentExportFormat = 'docx' | 'zip' | 'md';

const EXPORT_CONTENT_TYPES: Record<AgentExportFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  zip: 'application/zip',
  md: 'text/markdown; charset=utf-8',
};

function compilerConfig(config: Config): CompilerConfig {
  return {
    pandocBin: config.pandocBin,
    pdfEngine: config.pdfEngine,
    tectonicBin: config.tectonicBin,
    templatesDir: config.templatesDir,
    timeoutMs: config.compileTimeoutMs,
  };
}

/** Normaliza o retorno dos exportadores (buffer, caminho ou status). */
async function readExportOutput(output: unknown): Promise<Buffer> {
  if (Buffer.isBuffer(output)) return output;
  if (output instanceof Uint8Array) return Buffer.from(output);
  if (typeof output === 'string') return readFile(output);

  if (typeof output === 'object' && output !== null) {
    const result = output as {
      ok?: unknown;
      message?: unknown;
      path?: unknown;
      filePath?: unknown;
      buffer?: unknown;
      data?: unknown;
    };

    if (result.ok === false) {
      throw new HttpError(
        500,
        'export_failed',
        typeof result.message === 'string' && result.message
          ? result.message
          : t('Não foi possível gerar o arquivo de exportação.'),
      );
    }
    if (Buffer.isBuffer(result.buffer)) return result.buffer;
    if (result.buffer instanceof Uint8Array) return Buffer.from(result.buffer);
    if (Buffer.isBuffer(result.data)) return result.data;
    if (result.data instanceof Uint8Array) return Buffer.from(result.data);
    if (typeof result.filePath === 'string') return readFile(result.filePath);
    if (typeof result.path === 'string') return readFile(result.path);
  }

  throw new HttpError(
    500,
    'export_failed',
    t('Não foi possível gerar o arquivo de exportação.'),
  );
}

function sectionTarget(section: { heading?: string; label?: string } | undefined) {
  return section ?? {};
}

/** Insere blocos numa seção (ou no fim) depois de uma âncora opcional. */
function insertBlocks(
  doc: ChapterContent,
  target: { section?: { heading?: string; label?: string }; after?: string },
  blocks: DocNode[],
): ChapterContent {
  let range: ReturnType<typeof findSectionRange> = null;
  if (target.section) {
    range = findSectionRange(doc, sectionTarget(target.section));
    if (!range) throw notFoundError(t('Seção não encontrada.'));
  }

  const after = target.after?.trim();
  if (after && after !== 'end') {
    const index = findParagraphIndex(doc, after, range ?? undefined);
    if (index === null) throw notFoundError(t('Trecho de referência não encontrado.'));
    return insertAfterIndex(doc, index, blocks);
  }

  return insertAfterIndex(doc, range ? range.end - 1 : -1, blocks);
}

export interface AgentRoutesDeps {
  db: DatabaseSync;
  config: Config;
  guards: Guards;
  presence: PresenceRegistry;
}

export function registerAgentRoutes(app: FastifyInstance, deps: AgentRoutesDeps): void {
  const { db, config, guards, presence } = deps;
  const agentOnly = { preHandler: guards.requireAgent };

  /** Contexto do pedido: projeto do token + usuário-agente revalidado. */
  function contextFor(request: FastifyRequest, minRole: ProjectRole = 'editor') {
    const at = request.agentToken!;
    const user = currentUser(request);
    // Defesa em profundidade: o vínculo é revalidado a cada pedido.
    const { project } = loadProjectForUser(db, at.projectId, user, minRole);
    return { at, user, project };
  }

  function editOrConflict(
    reply: FastifyReply,
    run: () => ApplyAgentChapterEditResult,
  ): ApplyAgentChapterEditResult | FastifyReply {
    try {
      return run();
    } catch (error) {
      if (error instanceof AgentEditConflictError) {
        return reply.status(409).send({
          error: 'conflict',
          message: error.message,
          chapter: error.chapter,
        });
      }
      throw error;
    }
  }

  function createAgentCommit(
    projectId: string,
    userId: string,
    issuedByUserId: string,
    options: { label?: string | null; force?: boolean } = {},
  ) {
    return createCommit(
      db,
      {
        projectId,
        userId,
        trigger: 'manual',
        force: options.force ?? false,
        label: options.label,
        issuedByUserId,
      },
      { config },
    );
  }

  // -------------------------------------------------------------------------
  // Leitura
  // -------------------------------------------------------------------------

  app.get('/api/agent', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    return { project, chapters: listChapterSummaries(db, project.id) };
  });

  app.get('/api/agent/chapters', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    return { chapters: listChapters(db, project.id) };
  });

  app.get('/api/agent/chapters/:cid', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    const { cid } = request.params as { cid: string };
    const chapter = findChapter(db, project.id, cid);
    if (!chapter) throw notFoundError(t('Capítulo não encontrado.'));
    return { chapter };
  });

  app.get('/api/agent/images', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    return { images: listImages(db, project.id).map(toImageAsset) };
  });

  app.get('/api/agent/bibliography', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    return { bib: listBibEntries(db, project.id) };
  });

  app.get('/api/agent/acronyms', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    return { acronyms: listAcronyms(db, project.id) };
  });

  app.get('/api/agent/compile', agentOnly, async (request) => {
    const { project } = contextFor(request, 'reviewer');
    const job = findLatestCompileJob(db, project.id);
    if (!job) return { compile: null };
    return {
      compile: toCompileJob(job),
      ...(job.status === 'error'
        ? { error: await readLatestCompileError(db, project.id) }
        : {}),
    };
  });

  app.get('/api/agent/export', agentOnly, async (request, reply) => {
    const { project } = contextFor(request, 'reviewer');
    const query = (request.query ?? {}) as { format?: unknown };
    const format = query.format;
    if (format !== 'docx' && format !== 'zip' && format !== 'md') {
      throw validationError(t('Formato de exportação inválido. Use "docx", "zip" ou "md".'));
    }

    const chapters = listChapters(db, project.id).filter((chapter) => chapter.included);
    const images = listImages(db, project.id).map((image) => ({
      ...toImageAsset(image),
      path: imageFilePath(config, project.id, image.storedName),
    }));
    const workDir = path.join(projectDataDir(config, project.id), 'exports', randomUUID());
    await mkdir(workDir, { recursive: true });

    const exporter =
      format === 'docx' ? exportDocx : format === 'md' ? exportMarkdown : exportZip;

    try {
      let output: unknown;
      try {
        output = await exporter({
          project,
          chapters,
          images,
          bib: listBibEntries(db, project.id),
          acronyms: listAcronyms(db, project.id),
          config: compilerConfig(config),
          workDir,
        } satisfies CompileInput);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(
          500,
          'export_failed',
          t('Não foi possível gerar o arquivo de exportação.'),
        );
      }

      let buffer: Buffer;
      try {
        buffer = await readExportOutput(output);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(
          500,
          'export_failed',
          t('Não foi possível gerar o arquivo de exportação.'),
        );
      }

      const filename = exportFilename(project.title, format);
      reply
        .header('Content-Type', EXPORT_CONTENT_TYPES[format])
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Content-Length', String(buffer.length))
        .header('Cache-Control', 'no-store');
      return reply.send(buffer);
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  // -------------------------------------------------------------------------
  // Escrita — capítulos
  // -------------------------------------------------------------------------

  app.post('/api/agent/chapters', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const body = parseInput(
      agentChapterCreateSchema,
      request.body,
      t('Dados do capítulo inválidos.'),
    );

    const content = convertContent(body.format, body.content);

    const result = withTransaction(db, () => {
      const chapter = insertChapter(db, {
        projectId: project.id,
        title: body.title,
        position: nextChapterPosition(db, project.id),
        kind: body.kind ?? 'chapter',
        content,
        included: true,
      });
      touchProject(db, project.id);
      const commit = createAgentCommit(project.id, user.id, at.issuerUserId);
      return { chapter, commit };
    });

    return reply.status(201).send(result);
  });

  app.post('/api/agent/chapters/:cid/append', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentAppendSchema,
      request.body,
      t('Dados da edição inválidos.'),
    );
    const blocks = contentBlocks(body.format, body.content);

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        ...(body.baseContentHash === undefined
          ? {}
          : { baseContentHash: body.baseContentHash }),
        build: (current) => appendBlocks(current, blocks),
      }),
    );
  });

  app.post('/api/agent/chapters/:cid/paragraphs', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentParagraphInsertSchema,
      request.body,
      t('Dados do parágrafo inválidos.'),
    );
    const blocks = contentBlocks(body.format, body.content);

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        ...(body.baseContentHash === undefined
          ? {}
          : { baseContentHash: body.baseContentHash }),
        build: (current) =>
          insertBlocks(
            current,
            {
              ...(body.section === undefined ? {} : { section: body.section }),
              ...(body.after === undefined ? {} : { after: body.after }),
            },
            blocks,
          ),
      }),
    );
  });

  app.patch('/api/agent/chapters/:cid/paragraphs', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentParagraphReplaceSchema,
      request.body,
      t('Dados do parágrafo inválidos.'),
    );
    const blocks = contentBlocks(body.format, body.content);

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        ...(body.baseContentHash === undefined
          ? {}
          : { baseContentHash: body.baseContentHash }),
        build: (current) => {
          const range = body.section
            ? findSectionRange(current, body.section)
            : null;
          if (body.section && !range) throw notFoundError(t('Seção não encontrada.'));

          const index = findParagraphIndex(current, body.find, range ?? undefined);
          if (index === null) throw notFoundError(t('Trecho de referência não encontrado.'));
          return replaceBlockAt(current, index, blocks);
        },
      }),
    );
  });

  app.post('/api/agent/chapters/:cid/sections/body', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentSectionBodySchema,
      request.body,
      t('Dados da seção inválidos.'),
    );
    const blocks = contentBlocks(body.format, body.content);

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        ...(body.baseContentHash === undefined
          ? {}
          : { baseContentHash: body.baseContentHash }),
        build: (current) => {
          const next = replaceSectionBody(current, body.section, blocks);
          if (!next) throw notFoundError(t('Seção não encontrada.'));
          return next;
        },
      }),
    );
  });

  app.post('/api/agent/chapters/:cid/figure', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentFigureInsertSchema,
      request.body,
      t('Dados da figura inválidos.'),
    );

    const image = findImage(db, project.id, body.imageId);
    if (!image) throw notFoundError(t('Imagem não encontrada.'));

    const figure: DocNode = {
      type: 'figure',
      attrs: {
        imageId: image.id,
        caption: body.caption ?? image.defaultCaption,
        label: body.label ?? image.defaultLabel,
        width: 100,
        source: '',
      },
    };

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        ...(body.baseContentHash === undefined
          ? {}
          : { baseContentHash: body.baseContentHash }),
        build: (current) =>
          insertBlocks(
            current,
            {
              ...(body.section === undefined ? {} : { section: body.section }),
              ...(body.after === undefined ? {} : { after: body.after }),
            },
            [figure],
          ),
      }),
    );
  });

  app.put('/api/agent/chapters/:cid/content', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const { cid } = request.params as { cid: string };
    const body = parseInput(
      agentWholeContentSchema,
      request.body,
      t('Dados do conteúdo inválidos.'),
    );
    const next = convertContent(body.format, body.content);

    return editOrConflict(reply, () =>
      applyAgentChapterEdit(db, {
        config,
        projectId: project.id,
        chapterId: cid,
        userId: user.id,
        issuedByUserId: at.issuerUserId,
        presence,
        baseContentHash: body.baseContentHash,
        build: () => next,
      }),
    );
  });

  // -------------------------------------------------------------------------
  // Escrita — imagens, bibliografia, siglas e pontos
  // -------------------------------------------------------------------------

  app.post('/api/agent/images', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');

    const upload = await request.file();
    if (!upload) throw validationError(t('Envie um arquivo no campo "file".'));
    if (upload.fieldname !== 'file') {
      throw validationError(t('Envie o arquivo no campo "file".'));
    }

    const buffer = await upload.toBuffer();
    if (buffer.length === 0) throw validationError(t('O arquivo enviado está vazio.'));
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new HttpError(413, 'file_too_large', t('O arquivo excede o limite de 15 MB.'));
    }

    const detected = detectImageType(buffer);
    if (!detected) {
      throw new HttpError(
        400,
        'invalid_file_type',
        t('Envie um arquivo PNG, JPEG, SVG ou PDF.'),
      );
    }

    const filename = sanitizeFilename(upload.filename || 'arquivo');
    const imageId = randomUUID();
    const storedName = `${imageId}${detected.extension}`;
    const imagesDir = projectImagesDir(config, project.id);
    const filePath = path.join(imagesDir, storedName);

    await mkdir(imagesDir, { recursive: true });
    await writeFile(filePath, buffer);

    try {
      const result = withTransaction(db, () => {
        const image = insertImage(db, {
          id: imageId,
          projectId: project.id,
          filename,
          storedName,
          mimeType: detected.mimeType,
          defaultLabel: labelFromFilename(filename),
          defaultCaption: captionFromFilename(filename),
          size: buffer.length,
        });
        // O upload não muda a árvore do histórico; `force` garante o ponto.
        const commit = createAgentCommit(project.id, user.id, at.issuerUserId, {
          force: true,
        });
        return { image: toImageAsset(image), commit };
      });
      return reply.status(201).send(result);
    } catch (error) {
      await rm(filePath, { force: true }).catch(() => undefined);
      throw error;
    }
  });

  app.post('/api/agent/bibliography', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const body = parseInput(
      agentBibliographySchema,
      request.body,
      t('Dados da referência inválidos.'),
    );

    const doi = body.doi?.trim() ?? '';
    if (doi && body.dados) {
      throw validationError(t('Informe o DOI ou os dados da referência, não os dois.'));
    }
    if (!doi && !body.dados) {
      throw validationError(t('Informe o DOI (doi) ou os dados da referência (dados).'));
    }

    let added: AddedReference;
    if (doi) {
      added = await addReferenceByDoi(db, project.id, doi);
    } else {
      const problem = referenceDataProblem(body.dados!);
      if (problem) throw validationError(problem);
      added = addReferenceFromData(db, project.id, body.dados!);
    }

    const commit = withTransaction(db, () =>
      createAgentCommit(project.id, user.id, at.issuerUserId),
    );

    return reply.status(201).send({
      entry: {
        chave: added.entry.key,
        tipo: added.entry.type,
        campos: added.entry.fields,
      },
      criada: added.created,
      commit,
    });
  });

  app.post('/api/agent/acronyms', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const body = parseInput(
      agentAcronymSchema,
      request.body,
      t('Dados da sigla inválidos.'),
    );

    if (findAcronymByKey(db, project.id, body.sigla)) {
      throw conflictError('duplicate_key', t('Já existe uma sigla com essa chave.'));
    }

    const result = withTransaction(db, () => {
      const acronym = insertAcronym(db, {
        projectId: project.id,
        key: body.sigla,
        long: body.significado,
      });
      touchProject(db, project.id);
      const commit = createAgentCommit(project.id, user.id, at.issuerUserId);
      return { acronym, commit };
    });

    return reply.status(201).send(result);
  });

  app.post('/api/agent/commits', agentOnly, async (request, reply) => {
    const { project, at, user } = contextFor(request, 'editor');
    const body = parseInput(commitLabelSchema, request.body, t('Dados do ponto inválidos.'));

    const commit = createAgentCommit(project.id, user.id, at.issuerUserId, {
      force: true,
      label: body.label,
    });

    return reply.status(201).send({ commit });
  });
}
