import { describe, expect, it } from 'vitest';
import type { ChapterContent, DocNode } from './types.js';
import {
  appendBlocks,
  findParagraphIndex,
  findSectionRange,
  insertAfterIndex,
  replaceBlockAt,
  replaceSectionBody,
} from './docSurgery.js';

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function doc(...content: DocNode[]): ChapterContent {
  return { type: 'doc', content };
}

function text(value: string): DocNode {
  return { type: 'text', text: value };
}

function paragraph(value: string): DocNode {
  return { type: 'paragraph', content: [text(value)] };
}

function heading(level: number, title: string, label?: string): DocNode {
  return {
    type: 'heading',
    attrs: { level, ...(label ? { label } : {}) },
    content: [text(title)],
  };
}

const fixture = doc(
  paragraph('Antes da primeira seção.'), // 0
  heading(2, 'Introdução', 'sec-introducao'), // 1
  paragraph('Primeiro parágrafo.'), // 2
  heading(3, 'Contexto', 'sec-contexto'), // 3
  paragraph('Corpo do contexto.'), // 4
  heading(2, 'Métodos', 'sec-metodos'), // 5
  paragraph('Texto dos métodos.'), // 6
);

// ---------------------------------------------------------------------------
// findSectionRange
// ---------------------------------------------------------------------------

describe('findSectionRange', () => {
  it('encontra a seção pelo título, ignorando espaços extras', () => {
    expect(findSectionRange(fixture, { heading: '  Introdução  ' })).toEqual({
      start: 1,
      end: 5,
    });
  });

  it('inclui as subseções até o próximo título de mesmo nível ou superior', () => {
    expect(findSectionRange(fixture, { heading: 'Contexto' })).toEqual({ start: 3, end: 5 });
    expect(findSectionRange(fixture, { heading: 'Métodos' })).toEqual({ start: 5, end: 7 });
  });

  it('encontra a seção pelo rótulo estável', () => {
    expect(findSectionRange(fixture, { label: 'sec-contexto' })).toEqual({ start: 3, end: 5 });
    expect(findSectionRange(fixture, { label: 'sec-introducao' })).toEqual({ start: 1, end: 5 });
  });

  it('devolve null quando a seção não existe', () => {
    expect(findSectionRange(fixture, { heading: 'Discussão' })).toBeNull();
    expect(findSectionRange(fixture, { label: 'sec-inexistente' })).toBeNull();
    expect(findSectionRange(doc(paragraph('Sem títulos')), { heading: 'Introdução' })).toBeNull();
    expect(findSectionRange(fixture, {})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// findParagraphIndex
// ---------------------------------------------------------------------------

describe('findParagraphIndex', () => {
  it('encontra o bloco pela âncora, normalizando os espaços', () => {
    expect(findParagraphIndex(fixture, 'Corpo')).toBe(4);
    expect(findParagraphIndex(fixture, '  Corpo   do ')).toBe(4);
  });

  it('procura apenas dentro do intervalo informado', () => {
    expect(findParagraphIndex(fixture, 'Primeiro', { start: 0, end: 3 })).toBe(2);
    expect(findParagraphIndex(fixture, 'Corpo', { start: 0, end: 4 })).toBeNull();
  });

  it('devolve null quando a âncora não existe', () => {
    expect(findParagraphIndex(fixture, 'inexistente')).toBeNull();
    expect(findParagraphIndex(fixture, '')).toBeNull();
    expect(findParagraphIndex(fixture, 'Corpo', { start: 20, end: 30 })).toBeNull();
  });

  it('considera o texto de blocos formatados, não só parágrafos', () => {
    expect(findParagraphIndex(fixture, 'Introdução')).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// replaceBlockAt
// ---------------------------------------------------------------------------

describe('replaceBlockAt', () => {
  it('troca o bloco indicado pelos novos blocos', () => {
    const replacement = paragraph('Novo parágrafo.');
    const result = replaceBlockAt(fixture, 2, [replacement]);

    expect(result.content).toHaveLength(7);
    expect(result.content?.[2]).toEqual(replacement);
    expect(result.content?.[1]).toEqual(fixture.content?.[1]);
    expect(result.content?.[3]).toEqual(fixture.content?.[3]);
  });

  it('espalha vários blocos no lugar de um', () => {
    const result = replaceBlockAt(fixture, 2, [paragraph('A'), paragraph('B')]);

    expect(result.content?.map((node) => node.text ?? node.type)).toEqual([
      'paragraph',
      'heading',
      'paragraph',
      'paragraph',
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ]);
    expect(result.content?.[2]).toEqual(paragraph('A'));
    expect(result.content?.[3]).toEqual(paragraph('B'));
  });

  it('devolve o documento inalterado fora do intervalo', () => {
    expect(replaceBlockAt(fixture, -1, [paragraph('X')])).toBe(fixture);
    expect(replaceBlockAt(fixture, 99, [paragraph('X')])).toBe(fixture);
    expect(replaceBlockAt(fixture, 1.5, [paragraph('X')])).toBe(fixture);
  });
});

// ---------------------------------------------------------------------------
// insertAfterIndex
// ---------------------------------------------------------------------------

describe('insertAfterIndex', () => {
  it('insere logo após o bloco indicado', () => {
    const result = insertAfterIndex(fixture, 0, [paragraph('Inserido')]);

    expect(result.content).toHaveLength(8);
    expect(result.content?.[1]).toEqual(paragraph('Inserido'));
    expect(result.content?.[2]).toEqual(fixture.content?.[1]);
  });

  it('anexa ao fim quando o índice é negativo', () => {
    const result = insertAfterIndex(fixture, -1, [paragraph('Fim')]);

    expect(result.content).toHaveLength(8);
    expect(result.content?.[7]).toEqual(paragraph('Fim'));
  });

  it('anexa ao fim quando o índice passa do último bloco', () => {
    const result = insertAfterIndex(fixture, 99, [paragraph('Fim')]);

    expect(result.content?.[result.content.length - 1]).toEqual(paragraph('Fim'));
  });
});

// ---------------------------------------------------------------------------
// replaceSectionBody
// ---------------------------------------------------------------------------

describe('replaceSectionBody', () => {
  it('mantém o heading e troca só o corpo da seção', () => {
    const result = replaceSectionBody(fixture, { heading: 'Contexto' }, [
      paragraph('Novo corpo.'),
    ]);

    expect(result).not.toBeNull();
    expect(result?.content).toHaveLength(7);
    expect(result?.content?.[3]).toEqual(heading(3, 'Contexto', 'sec-contexto'));
    expect(result?.content?.[4]).toEqual(paragraph('Novo corpo.'));
    expect(result?.content?.[5]).toEqual(heading(2, 'Métodos', 'sec-metodos'));
  });

  it('aceita o alvo por rótulo e substitui o corpo da última seção', () => {
    const result = replaceSectionBody(fixture, { label: 'sec-metodos' }, [
      paragraph('Conclusão.'),
    ]);

    expect(result?.content).toHaveLength(7);
    expect(result?.content?.[5]).toEqual(heading(2, 'Métodos', 'sec-metodos'));
    expect(result?.content?.[6]).toEqual(paragraph('Conclusão.'));
  });

  it('remove o corpo quando a lista de novos blocos é vazia', () => {
    const result = replaceSectionBody(fixture, { heading: 'Contexto' }, []);

    expect(result?.content).toHaveLength(6);
    expect(result?.content?.[4]).toEqual(heading(2, 'Métodos', 'sec-metodos'));
  });

  it('devolve null quando a seção não existe', () => {
    expect(replaceSectionBody(fixture, { heading: 'Discussão' }, [paragraph('X')])).toBeNull();
    expect(replaceSectionBody(fixture, { label: 'sec-inexistente' }, [])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// appendBlocks e imutabilidade
// ---------------------------------------------------------------------------

describe('appendBlocks', () => {
  it('anexa os novos blocos ao fim', () => {
    const result = appendBlocks(fixture, [paragraph('A'), paragraph('B')]);

    expect(result.content).toHaveLength(9);
    expect(result.content?.[7]).toEqual(paragraph('A'));
    expect(result.content?.[8]).toEqual(paragraph('B'));
    expect(result.content?.[0]).toEqual(fixture.content?.[0]);
  });
});

describe('docSurgery — imutabilidade', () => {
  it('não altera o documento de entrada', () => {
    const before = JSON.stringify(fixture);

    findSectionRange(fixture, { heading: 'Introdução' });
    findParagraphIndex(fixture, 'Corpo');
    replaceBlockAt(fixture, 2, [paragraph('Outro')]);
    insertAfterIndex(fixture, 0, [paragraph('Outro')]);
    replaceSectionBody(fixture, { heading: 'Contexto' }, [paragraph('Outro')]);
    appendBlocks(fixture, [paragraph('Outro')]);

    expect(JSON.stringify(fixture)).toBe(before);
  });

  it('devolve um novo array de conteúdo nas operações de troca e inserção', () => {
    const replaced = replaceBlockAt(fixture, 2, [paragraph('Novo')]);
    const inserted = insertAfterIndex(fixture, 0, [paragraph('Novo')]);
    const section = replaceSectionBody(fixture, { heading: 'Contexto' }, [paragraph('Novo')]);
    const appended = appendBlocks(fixture, [paragraph('Novo')]);

    expect(replaced.content).not.toBe(fixture.content);
    expect(inserted.content).not.toBe(fixture.content);
    expect(section?.content).not.toBe(fixture.content);
    expect(appended.content).not.toBe(fixture.content);
  });
});
