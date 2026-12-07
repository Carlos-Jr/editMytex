import type {
  Chapter,
  ChapterContent,
  CommitChapterChange,
  Project,
  ProjectCommit,
  ProjectRole,
  ProjectSnapshot,
  SnapshotChapter,
} from '@editmytex/shared';
import { defaultSettings } from '@editmytex/shared';
import type { DiffSegment } from '../src/history/diff';

export const PROJECT_ID = 'p1';
export const ISO = '2026-03-12T12:00:00.000Z';

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Data local (fuso do navegador), convertida para ISO. */
export function localIso(
  year: number,
  monthIndex: number,
  day: number,
  hour = 12,
  minute = 0,
): string {
  return new Date(year, monthIndex, day, hour, minute, 0, 0).toISOString();
}

export function makeProject(role: ProjectRole = 'owner', title = 'Dissertação'): Project {
  return {
    id: PROJECT_ID,
    title,
    template: 'dissertacao',
    updatedAt: ISO,
    role,
    ownerName: 'Ana Souza',
    createdAt: ISO,
    settings: defaultSettings('dissertacao', title),
  };
}

export function makeCommit(overrides: Partial<ProjectCommit> = {}): ProjectCommit {
  return {
    id: 'k1',
    projectId: PROJECT_ID,
    authorId: 'u1',
    authorName: 'Ana Souza',
    issuedByName: null,
    trigger: 'auto',
    label: null,
    createdAt: ISO,
    totalWords: 1500,
    changes: [],
    settingsChanged: false,
    bibChanged: false,
    ...overrides,
  };
}

export function makeChange(overrides: Partial<CommitChapterChange> = {}): CommitChapterChange {
  return {
    chapterId: 'c1',
    title: 'Introdução',
    change: 'modified',
    wordsAdded: 120,
    wordsRemoved: 0,
    ...overrides,
  };
}

export function doc(...paragraphs: string[]): ChapterContent {
  return {
    type: 'doc',
    content: paragraphs.map((text) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })),
  };
}

export function makeChapter(overrides: Partial<Chapter> = {}): Chapter {
  return {
    id: 'c1',
    projectId: PROJECT_ID,
    title: 'Introdução',
    kind: 'chapter',
    position: 0,
    included: true,
    wordGoal: null,
    notes: '',
    content: doc('Texto atual do capítulo.'),
    updatedAt: ISO,
    ...overrides,
  };
}

export function makeSnapshotChapter(overrides: Partial<SnapshotChapter> = {}): SnapshotChapter {
  return {
    id: 'c1',
    title: 'Introdução',
    kind: 'chapter',
    position: 0,
    included: true,
    ...overrides,
  };
}

export function makeSnapshot(
  commit: ProjectCommit,
  chapters: SnapshotChapter[],
  overrides: Partial<ProjectSnapshot> = {},
): ProjectSnapshot {
  return {
    commit,
    title: 'Dissertação',
    settings: defaultSettings('dissertacao', 'Dissertação'),
    chapters,
    bib: [],
    acronyms: [],
    ...overrides,
  };
}

export function textOf(segments: DiffSegment[], types: DiffSegment['type'][]): string {
  return segments
    .filter((segment) => types.includes(segment.type))
    .map((segment) => segment.text)
    .join('');
}
