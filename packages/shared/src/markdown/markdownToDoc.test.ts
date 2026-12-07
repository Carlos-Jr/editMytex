import { describe, expect, it } from 'vitest';
import type { ChapterContent, DocMark, DocNode } from '../types.js';
import { normalizeWhitespace } from '../check/traverse.js';
import { docToMarkdown, type MarkdownContext } from './docToMarkdown.js';
import { markdownToDoc } from './markdownToDoc.js';

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

function blocks(markdown: string): DocNode[] {
  return markdownToDoc(markdown).doc.content ?? [];
}

function first(markdown: string): DocNode {
  const content = blocks(markdown);
  expect(content.length).toBeGreaterThan(0);
  return content[0]!;
}

function text(value: string, marks?: DocMark[]): DocNode {
  return marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
}

function paragraph(...content: DocNode[]): DocNode {
  return { type: 'paragraph', content };
}

function flatText(nodes: DocNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') out += node.text ?? '';
    else if (node.type === 'hardBreak') out += '\n';
    else out += flatText(node.content ?? []);
  }
  return out;
}

function markdownContext(): MarkdownContext {
  return { images: [], labelKinds: new Map(), target: 'markdown' };
}

// ---------------------------------------------------------------------------
// Títulos
// ---------------------------------------------------------------------------

describe('markdownToDoc — títulos', () => {
  it('desloca os títulos para que o mais alto vire nível 2', () => {
    const nodes = blocks('# Capítulo\n\n## Seção\n\n### Subseção\n\n#### Detalhe');

    expect(nodes.map((node) => [node.type, node.attrs?.level])).toEqual([
      ['heading', 2],
      ['heading', 3],
      ['heading', 4],
      ['heading', 4],
    ]);
    expect(nodes.every((node) => (node.attrs?.level as number) >= 2)).toBe(true);
  });

  it('usa o nível mais alto do trecho como referência', () => {
    expect(first('## Só seção').attrs?.level).toBe(2);
    expect(first('#### Fundo').attrs?.level).toBe(2);
  });

  it('nunca deixa um título no nível 1 e mantém os relativos', () => {
    const nodes = blocks('# Um\n\n## Dois\n\n### Três');

    expect(nodes.map((node) => node.attrs?.level)).toEqual([2, 3, 4]);
  });

  it('gera rótulos sec- e evita os já usados no projeto', () => {
    const root = first('## Introdução');
    expect(root.attrs?.label).toBe('sec-introducao');

    const avoided = markdownToDoc('## Introdução', {
      existingLabels: ['sec-introducao'],
    }).doc.content?.[0];
    expect(avoided?.attrs?.label).toBe('sec-introducao-2');
  });

  it('preserva o rótulo escrito como atributo e mantém as marcas do título', () => {
    const heading = first('## A **grande** ideia {#sec-grande-ideia}');

    expect(heading.attrs).toEqual({ level: 2, label: 'sec-grande-ideia' });
    expect(heading.content).toContainEqual(text('grande', [{ type: 'bold' }]));
  });
});

// ---------------------------------------------------------------------------
// Parágrafos e marcas inline
// ---------------------------------------------------------------------------

describe('markdownToDoc — parágrafos e marcas', () => {
  it('separa parágrafos por linha em branco', () => {
    const nodes = blocks('Primeiro parágrafo.\n\nSegundo parágrafo.');
    expect(nodes.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    expect(nodes.map((node) => flatText(node.content ?? []))).toEqual([
      'Primeiro parágrafo.',
      'Segundo parágrafo.',
    ]);
  });

  it('converte negrito, itálico, ênfase com _ e código inline', () => {
    const node = first('Texto **negrito**, *itálico*, _ênfase_ e `código`.');
    const content = node.content ?? [];

    expect(content).toContainEqual(text('negrito', [{ type: 'bold' }]));
    expect(content).toContainEqual(text('itálico', [{ type: 'italic' }]));
    expect(content).toContainEqual(text('ênfase', [{ type: 'italic' }]));
    expect(content).toContainEqual(text('código', [{ type: 'code' }]));
    expect(flatText(content)).toBe('Texto negrito, itálico, ênfase e código.');
  });

  it('não trata underscores dentro de palavras como ênfase', () => {
    expect(flatText(blocks('nome_arquivo_final'))).toBe('nome_arquivo_final');
  });

  it('converte quebra de linha forçada por dois espaços ou barra invertida', () => {
    const spaces = first('Linha 1  \nLinha 2');
    expect(spaces.content).toEqual([text('Linha 1'), { type: 'hardBreak' }, text('Linha 2')]);

    const backslash = first('Linha 1\\\nLinha 2');
    expect(backslash.content).toEqual([text('Linha 1'), { type: 'hardBreak' }, text('Linha 2')]);
  });

  it('desfaz os escapes do Markdown sem reinterpretá-los', () => {
    expect(flatText(blocks('\\# início \\*literal\\* \\[x\\] \\$5'))).toBe(
      '# início *literal* [x] $5',
    );
  });
});

// ---------------------------------------------------------------------------
// Listas
// ---------------------------------------------------------------------------

describe('markdownToDoc — listas', () => {
  it('converte lista não ordenada com aninhamento', () => {
    const list = first('- Item\n  - Subitem\n  - Outro\n- Segundo');

    expect(list.type).toBe('bulletList');
    expect(list.content).toHaveLength(2);
    expect(list.content?.[1]?.content?.[0]).toEqual(paragraph(text('Segundo')));

    const nested = list.content?.[0]?.content?.[1];
    expect(nested?.type).toBe('bulletList');
    expect(nested?.content).toHaveLength(2);
    expect(flatText(nested?.content ?? [])).toBe('SubitemOutro');
  });

  it('converte lista ordenada e respeita o número inicial', () => {
    const list = first('3. Terceiro\n4. Quarto');

    expect(list.type).toBe('orderedList');
    expect(list.attrs).toEqual({ start: 3 });
    expect(list.content).toHaveLength(2);
  });

  it('aninha lista ordenada em item não ordenado', () => {
    const list = first('- Primeiro\n  1. Um\n  2. Dois\n- Segundo');
    const nested = list.content?.[0]?.content?.[1];

    expect(list.type).toBe('bulletList');
    expect(nested?.type).toBe('orderedList');
    expect(nested?.content).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Blocos
// ---------------------------------------------------------------------------

describe('markdownToDoc — blocos', () => {
  it('converte citação em blockquote com os parágrafos internos', () => {
    const quote = first('> Primeira linha\n>\n> Segunda linha');

    expect(quote.type).toBe('blockquote');
    expect(quote.content?.map((node) => node.type)).toEqual(['paragraph', 'paragraph']);
    expect(flatText(quote.content ?? [])).toBe('Primeira linhaSegunda linha');
  });

  it('converte bloco de código com linguagem', () => {
    const node = first('```python\nprint("olá")\n```');

    expect(node.type).toBe('codeBlock');
    expect(node.attrs).toEqual({ language: 'python', lineNumbers: false });
    expect(node.content).toEqual([text('print("olá")')]);
  });

  it('converte bloco de código sem linguagem', () => {
    const node = first('```\nsaída do programa\n```');

    expect(node.type).toBe('codeBlock');
    expect(node.attrs).toEqual({ language: null, lineNumbers: false });
    expect(node.content).toEqual([text('saída do programa')]);
  });

  it('aceita a forma do Pandoc com classes e traduz o nome da linguagem', () => {
    const node = first('```{.cpp .numberLines}\nint main() {}\n```');

    expect(node.type).toBe('codeBlock');
    expect(node.attrs).toEqual({ language: 'cpp', lineNumbers: false });
  });

  it('preserva as quebras de linha do bloco de código', () => {
    const node = first('```\num\n\ndois\n```');
    expect(node.content).toEqual([text('um\n\ndois')]);
  });

  it('converte linha horizontal', () => {
    expect(first('---').type).toBe('horizontalRule');
    expect(first('***').type).toBe('horizontalRule');
    expect(first('_ _ _').type).toBe('horizontalRule');
  });

  it('converte imagem em figura', () => {
    const node = first('![Arquitetura do sistema](images/arquitetura.png)');

    expect(node.type).toBe('figure');
    expect(node.attrs).toEqual({
      imageId: '',
      caption: 'Arquitetura do sistema',
      label: 'fig-arquitetura-do-sistema',
      width: 100,
      source: '',
    });
  });

  it('evita rótulos de figura repetidos', () => {
    const nodes = blocks('![Foto](images/a.png)\n\n![Foto](images/b.png)');
    expect(nodes.map((node) => node.attrs?.label)).toEqual(['fig-foto', 'fig-foto-2']);
  });
});

// ---------------------------------------------------------------------------
// Matemática
// ---------------------------------------------------------------------------

describe('markdownToDoc — matemática', () => {
  it('converte matemática inline em mathInline', () => {
    const node = first('A energia é $E = mc^2$ no total.');
    const math = node.content?.find((child) => child.type === 'mathInline');

    expect(math?.attrs).toEqual({ latex: 'E = mc^2' });
    expect(flatText(node.content ?? [])).toBe('A energia é  no total.');
  });

  it('mantém um $ sem fechamento como texto', () => {
    expect(flatText(blocks('Custa $ 100'))).toBe('Custa $ 100');
  });

  it('converte matemática em bloco em mathBlock sem rótulo', () => {
    const node = first('$$E = mc^2$$');
    expect(node.type).toBe('mathBlock');
    expect(node.attrs).toEqual({ latex: 'E = mc^2', label: null });
  });

  it('converte matemática em bloco com várias linhas', () => {
    const node = first('$$\na^2 + b^2 = c^2\n$$');
    expect(node.type).toBe('mathBlock');
    expect(node.attrs).toEqual({ latex: 'a^2 + b^2 = c^2', label: null });
  });
});

// ---------------------------------------------------------------------------
// Round-trip com docToMarkdown
// ---------------------------------------------------------------------------

describe('markdownToDoc — round-trip', () => {
  it('reproduz o Markdown emitido por docToMarkdown no subconjunto', () => {
    const original: ChapterContent = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2, label: 'sec-introducao' },
          content: [text('Introdução')],
        },
        paragraph(
          text('Texto '),
          text('negrito', [{ type: 'bold' }]),
          text(' e '),
          text('itálico', [{ type: 'italic' }]),
          text(' e '),
          text('código', [{ type: 'code' }]),
          text('.'),
        ),
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                paragraph(text('Item')),
                {
                  type: 'bulletList',
                  content: [
                    { type: 'listItem', content: [paragraph(text('Subitem'))] },
                  ],
                },
              ],
            },
            { type: 'listItem', content: [paragraph(text('Segundo'))] },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [
            { type: 'listItem', content: [paragraph(text('Terceiro'))] },
            { type: 'listItem', content: [paragraph(text('Quarto'))] },
          ],
        },
        {
          type: 'blockquote',
          content: [paragraph(text('Uma frase citada.'))],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'python', lineNumbers: false },
          content: [text('print(1)\nprint(2)')],
        },
        paragraph(text('Energia '), { type: 'mathInline', attrs: { latex: 'E = mc^2' } }),
        { type: 'mathBlock', attrs: { latex: 'a^2 + b^2 = c^2', label: null } },
        paragraph(text('Linha 1'), { type: 'hardBreak' }, text('Linha 2')),
        { type: 'horizontalRule' },
      ],
    };

    const ctx = markdownContext();
    const markdown = docToMarkdown(original, ctx);
    const parsed = markdownToDoc(markdown).doc;
    const reproduced = docToMarkdown(parsed, ctx);

    expect(normalizeWhitespace(reproduced)).toBe(normalizeWhitespace(markdown));
  });
});

// ---------------------------------------------------------------------------
// Entrada malformada
// ---------------------------------------------------------------------------

describe('markdownToDoc — entrada malformada', () => {
  it('nunca lança exceção', () => {
    expect(() => markdownToDoc('**negrito *itálico sem fechar')).not.toThrow();
    expect(() => markdownToDoc('```python\nprint(1)')).not.toThrow();
    expect(() => markdownToDoc('[_imagem_](sem fechar')).not.toThrow();
    expect(() => markdownToDoc('$$x')).not.toThrow();
  });

  it('degrada delimitadores sem fechamento para texto simples', () => {
    const doc = markdownToDoc('**negrito sem fechar').doc;

    expect(doc.type).toBe('doc');
    expect(doc.content?.length).toBeGreaterThan(0);
    expect(flatText(doc.content ?? [])).toContain('negrito sem fechar');
  });

  it('devolve ao menos um parágrafo para entrada vazia', () => {
    expect(markdownToDoc('').doc).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });
    expect(markdownToDoc('   \n\n').doc.content).toEqual([{ type: 'paragraph' }]);
  });
});
