import { describe, expect, it } from 'vitest';
import type { ChapterContent } from '@editmytex/shared';
import { compareChapters, diffWords, docToPlainText } from '../src/history/diff';
import {
  AGENT_COMMIT_LABEL,
  agentAttribution,
  commitSummary,
  formatSnapshotStamp,
  groupCommitsByDay,
  hasCollaborators,
  isAgentCommit,
  signedWords,
} from '../src/history/summary';
import { localIso, makeChange, makeCommit, textOf } from './history-fixtures';

describe('diff por palavra', () => {
  it('mantém o texto quando nada mudou', () => {
    expect(diffWords('Texto igual', 'Texto igual')).toEqual([
      { type: 'equal', text: 'Texto igual' },
    ]);
    expect(diffWords('', '')).toEqual([]);
  });

  it('reconstrói os dois textos a partir dos trechos', () => {
    const before = 'O gato subiu no telhado.';
    const after = 'O gato desceu do telhado.';
    const segments = diffWords(before, after);

    expect(textOf(segments, ['equal', 'removed'])).toBe(before);
    expect(textOf(segments, ['equal', 'added'])).toBe(after);
    expect(textOf(segments, ['removed'])).toContain('subiu');
    expect(textOf(segments, ['removed'])).toContain('no');
    expect(textOf(segments, ['added'])).toContain('desceu');
    expect(textOf(segments, ['added'])).toContain('do');
    expect(textOf(segments, ['equal'])).toContain('O gato ');
  });

  it('trata acréscimos e remoções nas pontas', () => {
    expect(diffWords('', 'novo texto')).toEqual([{ type: 'added', text: 'novo texto' }]);
    expect(diffWords('texto antigo', '')).toEqual([{ type: 'removed', text: 'texto antigo' }]);

    const added = diffWords('Introdução', 'Introdução revisada');
    expect(textOf(added, ['added']).trim()).toBe('revisada');
    expect(textOf(added, ['removed'])).toBe('');
  });

  it('agrupa trechos iguais em um único segmento', () => {
    const segments = diffWords('a b c', 'a b c');
    expect(segments).toHaveLength(1);
    expect(segments[0]?.text).toBe('a b c');
  });
});

describe('texto simples do capítulo', () => {
  it('extrai títulos, listas, figuras, citações e referências', () => {
    const content: ChapterContent = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 1 },
          content: [{ type: 'text', text: 'Introdução' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Como mostra ' },
            {
              type: 'citation',
              attrs: { keys: ['silva2024', 'souza2023'], mode: 'parenthetical' },
            },
            { type: 'text', text: ' e a ' },
            { type: 'crossRef', attrs: { target: 'fig-arquitetura', format: 'number' } },
          ],
        },
        {
          type: 'figure',
          attrs: { imageId: 'i1', caption: 'Arquitetura do sistema', label: 'fig-arquitetura' },
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Primeiro item' }] },
              ],
            },
          ],
        },
        { type: 'hint', attrs: { text: 'Dica que não vai para o PDF' } },
      ],
    };

    const text = docToPlainText(content);
    expect(text).toContain('Introdução');
    expect(text).toContain('Como mostra (silva2024; souza2023) e a [fig-arquitetura]');
    expect(text).toContain('[Figura: Arquitetura do sistema]');
    expect(text).toContain('• Primeiro item');
    expect(text).not.toContain('Dica que não vai para o PDF');
    expect(text).not.toContain('\n\n\n');
  });
});

describe('capítulos entre o ponto e o projeto atual', () => {
  it('aponta removidos e criados depois', () => {
    const comparison = compareChapters(
      [
        { id: 'c1', title: 'Introdução' },
        { id: 'c2', title: 'Metodologia' },
      ],
      [
        { id: 'c1', title: 'Introdução' },
        { id: 'c3', title: 'Resultados' },
      ],
    );

    expect([...comparison.removedIds]).toEqual(['c2']);
    expect(comparison.addedLater).toEqual([{ id: 'c3', title: 'Resultados' }]);
  });
});

describe('resumo do ponto', () => {
  it('mostra o saldo de palavras por capítulo', () => {
    const commit = makeCommit({
      changes: [
        makeChange({ title: 'Introdução', wordsAdded: 120, wordsRemoved: 0 }),
        makeChange({ chapterId: 'c2', title: 'Metodologia', wordsAdded: 0, wordsRemoved: 30 }),
      ],
    });
    expect(commitSummary(commit)).toBe('Introdução +120 · Metodologia −30');
  });

  it('resume mudanças de configurações e bibliografia', () => {
    expect(commitSummary(makeCommit({ settingsChanged: true }))).toBe('Configurações alteradas');
    expect(commitSummary(makeCommit({ bibChanged: true }))).toBe('Bibliografia alterada');
    expect(
      commitSummary(makeCommit({ settingsChanged: true, bibChanged: true })),
    ).toBe('Configurações alteradas · Bibliografia alterada');
  });

  it('descreve capítulos novos, removidos e renomeados', () => {
    expect(
      commitSummary(
        makeCommit({
          changes: [
            makeChange({ title: 'Referencial', change: 'added', wordsAdded: 300, wordsRemoved: 0 }),
            makeChange({ title: 'Apêndice A', change: 'removed', wordsAdded: 0, wordsRemoved: 200 }),
            makeChange({ title: 'Conclusão', change: 'renamed', wordsAdded: 0, wordsRemoved: 0 }),
          ],
        }),
      ),
    ).toBe('Referencial (novo) · Apêndice A (removido) · Conclusão (renomeado)');
  });

  it('tem texto próprio quando nada mudou', () => {
    expect(commitSummary(makeCommit({ trigger: 'compile' }))).toBe('Antes de gerar o PDF');
    expect(commitSummary(makeCommit())).toBe('Sem alterações de texto');
  });
});

describe('linha do tempo', () => {
  const now = new Date(2026, 2, 12, 18, 0);

  it('agrupa por dia com Hoje, Ontem e a data', () => {
    const commits = [
      makeCommit({ id: 'k1', createdAt: localIso(2026, 2, 12, 15, 0) }),
      makeCommit({ id: 'k2', createdAt: localIso(2026, 2, 12, 9, 30) }),
      makeCommit({ id: 'k3', createdAt: localIso(2026, 2, 11, 20, 0) }),
      makeCommit({ id: 'k4', createdAt: localIso(2026, 2, 10, 10, 0) }),
    ];

    const groups = groupCommitsByDay(commits, now);
    expect(groups.map((group) => group.label)).toEqual([
      'Hoje',
      'Ontem',
      '10 de março de 2026',
    ]);
    expect(groups[0]?.commits.map((commit) => commit.id)).toEqual(['k1', 'k2']);
    expect(groups[1]?.commits).toHaveLength(1);
  });

  it('formata a data do ponto e o saldo de palavras', () => {
    expect(formatSnapshotStamp(localIso(2026, 2, 12, 14, 32))).toBe('12/03 às 14:32');
    expect(signedWords(120)).toBe('+120');
    expect(signedWords(-30)).toBe('−30');
    expect(signedWords(0)).toBe('±0');
  });

  it('só mostra autor quando há mais de um colaborador', () => {
    expect(hasCollaborators([makeCommit(), makeCommit({ id: 'k2' })])).toBe(false);
    expect(
      hasCollaborators([makeCommit(), makeCommit({ id: 'k2', authorId: 'u2' })]),
    ).toBe(true);
  });
});

describe('atribuição de agente', () => {
  it('reconhece commits emitidos por token de agente', () => {
    expect(isAgentCommit(makeCommit())).toBe(false);
    expect(isAgentCommit(makeCommit({ issuedByName: 'Ana Souza' }))).toBe(true);
  });

  it('mostra o autor do texto e o emissor do token', () => {
    expect(
      agentAttribution(makeCommit({ authorName: 'Qwen Code', issuedByName: 'Ana Souza' })),
    ).toBe('editado por Qwen Code · token de Ana Souza');
  });

  it('rotula o ponto de agente', () => {
    expect(AGENT_COMMIT_LABEL).toBe('Editado por agente');
  });
});
