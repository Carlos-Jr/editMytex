# editMytex — Arquitetura

Editor web de documentos acadêmicos. O usuário escreve em um editor visual (sem
Markdown ou LaTeX aparentes); o PDF final é produzido por Pandoc + LaTeX
(abnTeX2) de forma totalmente automática.

## Visão geral

```
apps/web        Frontend (React 19 + Vite + TipTap 3 + MathLive + KaTeX)
apps/server     API HTTP (Fastify 5 + node:sqlite) e compilação de PDF
packages/shared Tipos, contrato da API e conversores puros (sem I/O)
templates/      Template LaTeX do Pandoc e estilos CSL de citação
e2e/            Testes end-to-end (Playwright)
```

Fluxo de dados:

```
Editor (JSON TipTap) ──PATCH──▶ API ──▶ SQLite (capítulos, bibliografia, configurações)
                                   └──▶ DATA_DIR/projects/<id>/images (arquivos)
"Gerar PDF" ──POST /compile {mode}──▶ Compilador:
   1. JSON de cada capítulo incluído ──docToMarkdown──▶ Markdown (dialeto Pandoc)
   2. Bibliografia ──toBibtex──▶ refs.bib
   3. Configurações ──buildMetadata──▶ metadata.yaml
   4. pandoc --template academic.latex --citeproc --csl <estilo> --pdf-engine <motor>
   5. PDF salvo em DATA_DIR/projects/<id>/builds/<jobId>.pdf

mode 'draft' ("PDF rápido (rascunho)") usa o mesmo caminho, com o template
rascunho.latex e sem os elementos pré-textuais.
"Exportar Markdown" ──GET /export?format=md──▶ pandoc --citeproc -t markdown ──▶ "<título>.md"
Agente externo ──Bearer /api/agent/*──▶ guard requireAgent ──▶ projeto do token
   leitura/escrita por partes ──docSurgery──▶ updateChapter + createCommit (agente + emissor)
```

## packages/shared

Código puro, testável sem servidor ou navegador.

| Arquivo | Responsabilidade |
|---|---|
| `types.ts` | Modelo de dados (usuários, projetos, capítulos, imagens, bibliografia, configurações) |
| `api.ts` | Contrato de rotas HTTP e corpos de requisição/resposta |
| `defaults.ts` | Configurações padrão e capítulos iniciais por modelo |
| `markdown/docToMarkdown.ts` | JSON TipTap → Markdown Pandoc |
| `bibtex/parse.ts`, `bibtex/serialize.ts` | Importação e exportação BibTeX |
| `bibtex/format.ts` | Rótulo curto de citação para o editor, ex. "Vaswani et al. (2017)" |
| `labels.ts` | Normalização e validação de labels (`fig-`, `tab-`, `eq-`) |
| `latex/latexToDoc.ts` | Detecção de LaTeX colado e conversão para os nós do editor (títulos, listas, tabelas, equações, figuras, citações, referências e blocos de código). Nenhum título colado fica no nível 1 (o nível 1 é o título do capítulo): os níveis são deslocados para o mais alto do trecho virar 2, até 4. `\begin{figure}…\end{figure}` vira um nó `figure` **sem imagem**, com legenda, rótulo `fig-…` e largura (`width=0.6\linewidth` → 60; padrão 80), para o usuário enviar o arquivo no próprio cartão. `verbatim`, `lstlisting` e `minted` viram `codeBlock`: a linguagem (`language=Python`, `\begin{minted}{c++}`) é traduzida para o id de `CODE_LANGUAGES` e `numbers=left`/`linenos` liga `lineNumbers` |
| `markdown/markdownToDoc.ts` | Markdown (subconjunto do dialeto Pandoc) → JSON do editor; usado pelas edições de agentes externos. Títulos são deslocados para o mais alto virar 2 (até 4), como na colagem de LaTeX |
| `docSurgery.ts` | Cirurgia de documento: localizar seção (título ou rótulo) e parágrafo (âncora de texto) e inserir/substituir blocos de topo; base das rotas de edição por partes |
| `code/languages.ts` | Tradução de nomes de sintaxe (`Python`, `C++`, `sh`…) para os ids de `CODE_LANGUAGES`, reconhecimento de ids e rótulo do seletor |
| `i18n/index.ts`, `i18n/locales/en.json` | Tradução da interface (veja abaixo) |

### Tradução da interface (i18n)

A interface existe em português do Brasil e em inglês. Todos os textos ficam num arquivo só por
idioma, `packages/shared/src/i18n/locales/en.json`, em que a chave é o próprio texto em português:

```ts
t('Gerar PDF')                                // "Generate PDF" em inglês
t('Capítulo {0}', { 0: numero })              // variáveis entre chaves
```

- Em português, `t` devolve o texto como está; nos outros idiomas, procura no catálogo e, sem
  tradução, cai no português.
- Quem decide o idioma é o ambiente, por `setLocaleResolver`:
  - no navegador, `apps/web/src/i18n/locale.ts` (importado antes de tudo em `main.tsx`) lê a
    escolha salva (`localStorage` `editmytex-idioma`) ou, na primeira visita, os idiomas do
    navegador. Ele grava o cookie `editmytex_lang`. Trocar o idioma recarrega a página, porque
    há textos montados no carregamento dos módulos;
  - no servidor, `apps/server/src/i18n.ts` guarda o idioma de cada pedido num `AsyncLocalStorage`
    (cabeçalho `x-editmytex-lang`, senão o cookie). Pedidos simultâneos em idiomas diferentes
    não se misturam.
- Mensagens montadas em português antes de se saber o idioma (validações no carregamento do
  módulo) passam por `translateMessage` no tratamento de erros. Ele aceita o texto exato ou um
  texto do catálogo com variáveis, do mais específico para o mais genérico.
- Datas e números usam `intlLocale()` no `Intl`.
- O idioma do **documento** (o que sai no PDF, as regras de estilo e o banco de frases) é outra
  coisa: é uma configuração do projeto e não depende da interface.
- O Assistente conversa no idioma da interface e escreve o texto acadêmico no idioma do documento.
- Não passam por `t`: os textos do documento (capítulos iniciais, modelos), LaTeX, Markdown,
  BibTeX, os prompts do Assistente e as frases do banco de frases.

`pnpm i18n sync` atualiza os catálogos com os textos encontrados no código (os novos entram
vazios). `pnpm i18n check` lista os que faltam traduzir, e o teste `i18n.test.ts` do shared falha
se algum ficar sem tradução ou perder uma variável.

### Colagem de LaTeX

- `latexToDoc` reconhece um trecho de LaTeX colado no editor (comandos de seção, listas,
  tabelas, equações, figuras, citações e referências cruzadas) e o converte para os nós do
  TipTap, sem deixar comandos aparentes. Texto comum continua entrando como texto comum.
- Os níveis dos títulos são deslocados: nenhum título colado fica no nível 1, porque o nível 1
  é o título do capítulo. O nível mais alto do trecho vira 2 e os demais descem na mesma
  proporção, até o limite de 4.
- `\begin{figure}…\end{figure}` vira um nó `figure` **sem imagem**, com legenda, rótulo
  `fig-…` e largura (`width=0.6\linewidth` → 60; padrão 80). O arquivo não vem no texto colado:
  o cartão da figura mostra a área para enviar a imagem e o `imageId` é preenchido pelo mesmo
  endpoint do painel Imagens, numa transação desfazível. Enquanto isso, a verificação acusa
  "Figura N sem imagem" e a compilação recusa com mensagem amigável, em vez de gerar um PDF
  com referência a arquivo inexistente.
- Tabelas coladas viram tabela com legenda e rótulo; equações com `\label` viram `mathBlock`
  numerado; citações e `\ref` viram os nós `citation` e `crossRef`, que continuam atualizando
  número e chave sozinhos.

### Conversão para Markdown (regras)

| Nó | Saída Pandoc |
|---|---|
| `heading` nível 1 | `# Título` (capítulo); níveis 2–4 → `##`…`####` |
| marcas | `**negrito**`, `*itálico*`, `[sublinhado]{.underline}`, `~~tachado~~`, `^sup^`, `~sub~`, `[texto](url)`; realce → `[texto]{.mark}` |
| `figure` | `![Legenda](images/<arquivo>){#fig-label width=80%}` em parágrafo próprio; **figura sem imagem** (recém-colada do LaTeX ou com a imagem apagada) vira só a legenda — bloco LaTeX `figure`+`\caption`+`\label` no PDF e um quadro com a legenda na exportação, nunca uma referência a arquivo inexistente |
| `mathInline` | `$latex$` |
| `mathBlock` com label | bloco LaTeX bruto: `` ```{=latex} `` com `\begin{equation}\label{eq-label} … \end{equation}` |
| `mathBlock` sem label | também `\begin{equation} … \end{equation}` (toda equação em destaque é numerada, ABNT; o rótulo só a torna citável). Linhas em branco dentro da fórmula são removidas. Na exportação Markdown continua `$$latex$$` |
| `acronym` | primeira ocorrência "Forma longa (SIGLA)", depois só "SIGLA"; se o autor já escreveu a forma longa em volta (sigla logo após "(" ou forma longa no mesmo parágrafo, regra `acronymDefinedInContext`), sai só "SIGLA" — o editor usa a mesma regra na prévia |
| `codeBlock` | bloco cercado do Pandoc com a classe da linguagem (`.python`, `.sql`…) e `.numberLines` quando o bloco numera as linhas: ` ```{.python .numberLines} `. A cerca é mais longa que qualquer sequência de crases do conteúdo, e o código entra literal (sem escapes); linguagem fora de `CODE_LANGUAGES` (ou bloco sem linguagem) recebe a classe neutra `.editmytex-plain`, que o Pandoc não colore mas mantém no ambiente `Shaded`/`Highlighting` (mesmo fundo, fonte e quebra de linha dos demais blocos) |
| `citation` parentética | `[@k1; @k2, p. 10]` |
| `citation` narrativa | `@k1` |
| `crossRef` | `` `\ref{label}`{=latex} `` precedido do nome do tipo ("Figura", "Tabela", "Equação") |
| `table` | pipe table + `: Legenda {#tab-label}` |
| texto comum | escapar caracteres especiais do Markdown (`*`, `_`, `` ` ``, `#` no início, `[`, `]`, `$`, `@`, `\`, `<`) |

Labels usam o prefixo do tipo e apenas `[a-z0-9-]` (ex.: `fig-arquitetura`).

## apps/server

| Módulo | Responsabilidade |
|---|---|
| `config.ts` | Variáveis de ambiente (`PORT`, `DATA_DIR`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `PDF_ENGINE`, `PANDOC_BIN`, `TECTONIC_BIN`) |
| `db/` | Conexão `node:sqlite`, migrações versionadas, repositórios por entidade |
| `auth/` | Hash de senha (`crypto.scrypt`), sessões no banco, cookie httpOnly `editmytex_session`, guarda `requireUser`/`requireAdmin` e `requireAgent` (Bearer de agente externo) |
| `routes/` | Uma rota por recurso: `auth`, `users`, `projects`, `chapters`, `images`, `bib`, `compile`, `export`, `presence`, `agent` e `agent-tokens` |
| `presence/` | Presença e bloqueio de escrita por capítulo (em memória, sem persistência) |
| `storage/` | Arquivos de imagem e PDFs em `DATA_DIR` |
| `compiler/` | Monta o diretório de build, chama o Pandoc (PDF completo, rascunho, DOCX, ZIP e Markdown), traduz erros do LaTeX em mensagens amigáveis; fila com 1 compilação simultânea por projeto |
| `app.ts` | `buildApp(config)` monta o Fastify (usado pelos testes com `app.inject`) |
| `main.ts` | Inicializa banco, cria o admin inicial e sobe o servidor; em produção serve `apps/web/dist` |

### Usuários

- Não existe auto-registro.
- Na primeira inicialização, se não houver nenhum usuário, cria o admin a partir de
  `ADMIN_USERNAME`/`ADMIN_PASSWORD`.
- Apenas administradores criam, editam e removem usuários (`/admin/usuarios` no frontend).
- Cada usuário acessa somente os próprios projetos; o acesso a projeto de outro usuário retorna 404.

### Compartilhamento e escrita simultânea

- Projetos são compartilhados com papéis `owner`, `editor` e `reviewer`; `reviewer` só
  lê e comenta (403 em qualquer escrita).
- Presença e bloqueio de escrita por capítulo ficam **em memória** no servidor (processo
  único), sem banco de dados. O estado some quando o processo encerra e não é sincronizado
  entre réplicas; a implantação atual usa uma instância.
- Cada aba do editor é uma sessão (`sessionKey` em `sessionStorage`). O navegador envia
  `POST /api/projects/:id/presence` a cada ~4 s (10 s com a aba oculta — nunca pausa, para
  não perder o bloqueio), imediatamente ao trocar de capítulo, começar a digitar e mudar de
  bloco. A presença expira 30 s depois do último heartbeat.
- O estado **pendente** é o intervalo silencioso entre abrir o capítulo e a primeira resposta
  do servidor: o editor continua liberado (a menos que outra pessoa já detenha o bloqueio) e
  nenhuma faixa aparece — abrir um capítulo livre não pisca em modo leitura. A faixa verde
  "Agora você pode editar" só aparece depois que o bloqueio é concedido e apenas quando a
  leitura anterior era por bloqueio de outra pessoa (ou por um salvamento recusado com 423);
  ela some sozinha em alguns segundos.
- O bloqueio de escrita de um capítulo é concedido a uma sessão que o peça quando ninguém o
  detém, quando o dono expirou (30 s) ou quando o dono está ocioso (sem `typing` há 10 min).
  O revisor nunca recebe bloqueio. Duas abas do mesmo usuário são sessões distintas: só a
  que pediu antes mantém o bloqueio.
- Aba fechada de repente (o `sendBeacon` nem sempre chega) deixa o bloqueio com a sessão que
  sumiu. O heartbeat com `takeOver: true` ("Editar aqui") transfere para esta sessão o
  bloqueio de OUTRA sessão do MESMO usuário — outra aba, outro dispositivo ou a aba que
  fechou — recarrega o texto do servidor e libera a edição; a sessão que perdeu o bloqueio
  entra em modo leitura no heartbeat seguinte. O bloqueio de outra pessoa nunca é tomado: o
  pedido é ignorado e a resposta traz `lockGranted: false`.
- `PATCH /api/projects/:id/chapters/:cid` com `content` de uma sessão que não detém o
  bloqueio, enquanto outra detém um bloqueio válido, responde **423 `locked`**. O cabeçalho
  `X-Presence-Session` identifica a sessão; cliente sem presença (testes, integrações) pode
  omiti-lo, mas continua sujeito ao 423 quando alguém detém o bloqueio. Alterações só de
  título, notas, meta, tipo ou inclusão no PDF nunca bloqueiam.
- Restaurar um ponto do histórico é uma ação explícita: ela **ignora** o bloqueio de
  escrita dos capítulos restaurados. Quem estava editando recebe `editmytex:restored`,
  recarrega o conteúdo e mantém o bloqueio; o próximo PATCH automático com hash antigo
  responde 409 e o editor recarrega — nada é sobrescrito em silêncio.
- A limpeza periódica do estado (sessões expiradas e bloqueios ociosos) roda a cada 5 s com
  timer `unref`; os testes não iniciam o timer.

### Compilação

- Template principal `templates/academic.latex` com classe `abntex2` para `tcc`, `dissertacao` e `tese`,
  e `article` (com `abntex2` em modo `article`) para `artigo`. As variáveis do Pandoc vêm das
  configurações: capa, folha de rosto, resumo, sumário, listas, referências.
- Artigos com leiaute próprio usam `templates/artigo-sbc.latex` ou `templates/artigo-ieee.latex`.
- **PDF rápido (rascunho)** (`POST /compile` com `mode: 'draft'`): o mesmo `docToMarkdown`
  (alvo LaTeX) e o mesmo `--citeproc`/CSL do projeto, mas com `templates/rascunho.latex` —
  classe `article`, margens de 2,5 cm, fonte do projeto, título, autores e data no topo e
  nenhum elemento pré-textual (capa, folha de rosto, resumo, sumário ou listas). Figuras,
  tabelas, quadros e equações mantêm a numeração e as referências cruzadas (o filtro Lua da
  fonte continua valendo); os blocos de código usam o tema `settings.codeTheme`; o rodapé traz
  o número da página e a marca "Rascunho" discreta. A bibliografia é anexada pelo citeproc ao
  fim. Fica na mesma fila (1 compilação por projeto) e passa pelas mesmas rotas de status e
  download; `CompileJob.mode` registra o tipo e jobs antigos são completos. Erros de LaTeX
  recebem o mesmo tratamento amigável (o `.tex` intermediário, que no caminho rápido não é
  gerado, é produzido na hora da falha para localizar o capítulo e a linha). Sem `abntex2`,
  sem o pré-textual e com uma única passagem do Pandoc no sucesso, o rascunho compila bem mais
  rápido que o PDF completo e funciona com pdflatex e Tectonic.
- **Exportar Markdown** (`GET /export?format=md`): um único arquivo UTF-8 `"<título>.md"`
  (Content-Disposition attachment), com o título no topo, os capítulos incluídos na ordem,
  as citações já formatadas como texto pelo CSL do projeto (`pandoc --citeproc -t markdown`,
  sem sintaxe `@chave`), as referências no fim, imagens como `images/<arquivo>`, equações em
  `$…$`/`$$…$$` e nenhum LaTeX cru de `\ref`/`\label` (as referências cruzadas saem com o
  número já resolvido, ex.: "Figura 2").
- Os templates são independentes do motor: `\usepackage{iftex}` escolhe o preâmbulo do
  pdflatex (`fontenc` T1, `inputenc` UTF-8, `lmodern`, `textcomp`) ou das fontes OpenType
  (`fontspec`/`unicode-math`) para XeLaTeX e LuaTeX. Mesmo esquema do template do Pandoc.
- No pdflatex, caracteres Unicode comuns em texto acadêmico são mapeados com
  `\DeclareUnicodeCharacter`: aspas curvas, travessões, reticências, ≤ ≥ ≠ ± × ° µ → ← ∞,
  letras gregas, sobrescritos e subscritos (min⁻¹, H₂O) e afins. Um caractere sem
  representação vira uma mensagem amigável, nunca o erro cru do LaTeX.
- Erros de compilação (`compiler/errors.ts`): além da mensagem, o job com erro guarda
  `details` (coluna JSON): capítulo e seção, trecho do texto em volta do erro, o caractere
  problemático com todas as ocorrências e o trecho do erro do LaTeX. O ponto do erro é achado
  pelo texto do contexto `l.NNN` (ou pelo próprio caractere) no `.tex`, porque a numeração do
  TeX pode diferir em algumas linhas do `.tex` salvo. `GET /compile/:jobId/log` devolve o
  registro completo, com os caminhos internos encurtados. No diálogo do PDF: "Mostrar no
  texto" (abre o capítulo com o Localizar no trecho), erro do LaTeX, registro completo,
  "Copiar erro" e "Pedir ajuda ao Assistente".
- Motor: `pdflatex` na imagem Docker (TeX Live do apt), também o padrão em produção quando
  `PDF_ENGINE` não é definido; `tectonic` no desenvolvimento local; `xelatex` continua aceito
  e usa o mesmo TeX Live.
- Citações via `--citeproc` com o CSL do estilo escolhido (`templates/csl`).
- Blocos de código: `--highlight-style` conforme `DocumentSettings.codeTheme` — `monochrome`
  (padrão, preto e branco), `pygments`, `tango`, `kate` e `haddock` são estilos do Pandoc e `gray`
  é o tema próprio do editMytex (`templates/code-gray.theme`, tons de cinza puros: palavras-chave em
  negrito preto, comentários em cinza itálico, strings em cinza escuro, números em cinza). Se o
  arquivo do tema não existir na instalação, a compilação usa `monochrome` em vez de falhar.
  Os três templates incluem `$highlighting-macros$` e o fundo `shadecolor` cinza bem claro
  (`RGB 248`), `fancyvrb` e `framed` (exigidos pelo Pandoc) e, com o `fvextra` do TeX Live,
  `breaklines`/`breakanywhere` com fonte `\small`, para as linhas longas não estourarem a margem
  (inclusive na coluna única do IEEE de duas colunas). Os números de linha (`numbers=left`, vindos
  de `.numberLines`) saem pequenos e em monoespaçada à esquerda; blocos sem linguagem recebem a
  classe neutra `.editmytex-plain` e saem no mesmo `Shaded`/`Highlighting`, com o mesmo fundo, fonte
  e quebra (nada de `verbatim` sem fundo). O `Highlighting` mantém acentos,
  aspas e barras invertidas, e os caracteres Unicode comuns em código (espaço fixo, hífen
  tipográfico, aspas angulares, acento solto) têm mapeamento para o pdflatex.
- Rodapé configurável (`DocumentSettings.footer`, desligado por padrão, de modo que o PDF não muda
  para quem não mexer): número da página, título do documento e nome do capítulo, cada um com
  interruptor e posição (esquerda, centro ou direita). O `metadata.yaml` leva os itens já
  distribuídos por posição (`footerLeft`, `footerCenter`, `footerRight`, com `page`, `mark` e `text`);
  o template cria o estilo de página `editmytexfooter` com `\makepagestyle`/`\makeevenfoot`/`\makeoddfoot`
  do memoir e o aplica somente antes do corpo do texto, inclusive à abertura de capítulo
  (`\aliaspagestyle{chapter}`). Fonte pequena (`\footnotesize`) e itens que dividem a mesma posição
  separados por " · ". Quando o número vai para o rodapé (`footerPageInFooter`), o cabeçalho do estilo
  fica sem ele; quando não vai, o número continua no canto superior direito. Capa,
  folha de rosto, resumo, listas e sumário continuam sem rodapé. Nome do capítulo: `\leftmark` marcado
  como "1 Introdução" (sem "Capítulo" em caixa alta). Os leiautes SBC e IEEE ignoram as opções, pois
  seguem o padrão da publicação; projetos antigos sem o campo são completados por `normalizeFooter`
  (`packages/shared/src/defaults.ts`) ao ler.
- Tema dos blocos de código (`DocumentSettings.codeTheme`, padrão `monochrome`): o PUT
  `/api/projects/:id/settings` recusa um tema fora de `CODE_THEMES` com 400 e mensagem em português;
  projetos antigos sem o campo são completados por `normalizeCodeTheme` ao ler.
- Paginação ABNT (NBR 14724): o template abre `\pretextual` no início, chama `\textual` antes do
  corpo do texto e emite `\postextual` antes de referências, apêndices e anexos. Todas as folhas a
  partir da folha de rosto são contadas, mas o número só é impresso na parte textual e nos
  pós-textuais, no canto superior direito — inclusive nas páginas de abertura de capítulo
  (`abntchapfirst`). A capa não entra na contagem: ela usa `titlingpage`, que devolve o contador para
  1 no fim, e a folha de rosto usa `titlingpage*`, que o preserva. Assim o sumário e as listas
  apontam para a página que aparece impressa (a Figura 1 da introdução, por exemplo, não é a terceira
  folha do PDF). No artigo genérico o título e o resumo não são contados: a primeira página do texto é
  a página 1, com o número no rodapé central, como no padrão da classe.
- Erros do LaTeX nunca são exibidos crus ao usuário; o log fica salvo no build.

### Assistente (API DeepSeek no servidor)

- A chave da API fica criptografada no banco (`app_settings`) e nunca vai ao navegador; o administrador
  configura chave, modelo, URL base e limite por hora em `/api/admin/settings`.
- `POST /api/projects/:id/assistant` gera sugestões de texto, continuação, legenda e fórmula em
  streaming (SSE), validando marcadores `⟦n⟧` e LaTeX antes de devolver a sugestão.
- `POST /api/projects/:id/assistant/chat` conversa com function calling. O protocolo é sem estado: o
  navegador guarda a conversa e a reenvia inteira em cada pedido. O servidor roda no máximo 8 rodadas
  de ferramentas por pedido.
- Ferramentas de SERVIDOR executadas no laço: `buscar_referencias` (Crossref, timeout de 10 s, sem
  dados do usuário), `adicionar_referencia` (DOI pela mesma consulta da rota `/bib/doi`; DOI já
  existente devolve a entrada, sem duplicar), `listar_referencias`, `listar_siglas`,
  `adicionar_sigla` (mesma validação/unicidade da rota REST), `listar_capitulos`, `ler_capitulo`
  (texto simples do JSON TipTap, até 20 000 caracteres) e `ver_erro_compilacao` (última geração do
  PDF com os detalhes do erro e o final do registro). Argumentos inválidos voltam ao modelo como
  resultado `ok: false`, nunca como erro HTTP.
- O prompt do chat traz sempre as regras de formatação do editMytex (fórmula em linha como `$…$`,
  expoentes de unidades em fórmula, nada de LaTeX ou Markdown cru no texto). Na proposta, cada
  `$…$` novo vira nó `mathInline` ao aplicar (`extractInlineMath` em `assistant/tokens.ts`).
- "Enviar junto" no painel: o usuário escolhe o que vai com cada pedido em `context.attach` —
  nada (padrão), o documento inteiro (até 250 000 caracteres; o capítulo do erro tem
  prioridade), um capítulo ou uma seção com as subseções (`chapterSections`/`sectionContent`
  em `packages/shared/src/sections.ts`, identificada pela posição e conferida pelo título).
  `context.attachCompileError` anexa à parte o último erro de compilação. Uma seção que não
  existe mais responde 404 antes de contar no limite por hora. "Pedir ajuda ao Assistente" no
  erro do PDF escolhe o capítulo do erro e o próprio erro.
- Ferramentas de CLIENTE (`inserir_citacao`, `marcar_sigla`, `propor_texto`, `verificar_documento`)
  agem no capítulo aberto; ao primeiro lote com uma delas o servidor encerra o stream com
  `clientTools` + `messages`, e o navegador executa e reenvia a conversa. `inserir_citacao` e
  `marcar_sigla` são aplicadas direto no capítulo aberto, em uma transação do ProseMirror que
  Ctrl+Z desfaz inteira; só `propor_texto` monta o cartão de proposta e espera o aceite do
  usuário antes de alterar o texto. `verificar_documento` apenas lê e devolve o resumo.
- Limites do chat: 60 mensagens e 60 000 caracteres somados (400 `validation`); cada pedido conta 1
  no limite por hora (429); reviewer recebe 403; Assistente desativado responde 503. Nenhum texto do
  documento ou da conversa é registrado em log, e a desconexão do navegador aborta a chamada ao modelo.

### Painel do Assistente (`apps/web/src/assistant/chat`)

- Uma conversa por projeto: o estado fica em memória no navegador, indexado pelo `projectId`.
  Fechar e reabrir o painel ou trocar de capítulo não perde as mensagens; recarregar a página
  ou sair da conta começa uma conversa nova. Nada da conversa é persistido no servidor.
- O protocolo é sem estado e o navegador reenvia a conversa inteira a cada pedido. Como o painel
  nunca reinicia a conversa, `limitChatMessages` envia apenas a parte final que cabe nos limites
  do servidor: corta por grupos (mensagem `assistant` com chamadas de ferramenta + as mensagens
  `tool` correspondentes), nunca separa uma chamada do resultado nem começa por uma mensagem
  `tool`. A conversa exibida continua inteira.
- Cada rodada de ferramentas de cliente tem executor próprio e no máximo 4 rodadas por pedido;
  `propor_texto` pausa o laço até a decisão do usuário. As ações de escrita usam o mesmo
  capítulo aberto do pedido e são desfazíveis com Ctrl+Z.

### Agentes externos (API REST)

- O dono do projeto emite um token temporário em `POST /api/projects/:id/agent-tokens`
  (`routes/agent-tokens.ts`). O valor em claro aparece uma única vez; o banco guarda só o
  SHA-256 (`auth/agent-token.ts`, `db/agent-tokens.ts`). A validade é de 1 a 720 horas
  (padrão 24) e a revogação é imediata.
- O token tem **escopo de um projeto**: as rotas `/api/agent/*` não recebem `:id` de projeto.
  O guard `requireAgent` (`auth/guard.ts`) resolve o Bearer para o usuário-agente e o projeto
  e preenche `request.agentToken`; sem token, expirado ou revogado, responde 401.
- Leitura (`routes/agent.ts`): projeto e capítulos, capítulo completo, exportação
  Markdown/DOCX/ZIP, imagens, bibliografia, siglas e a última compilação. Não há rota de
  agente para iniciar compilação, alterar configurações, excluir conteúdo ou gerenciar
  membros e tokens.
- Escrita: o agente envia `latex`, `markdown` ou o JSON do editor (`doc`); o servidor
  converte com `latexToDoc`/`markdownToDoc` e aplica a cirurgia de `docSurgery.ts`
  (seção por título/rótulo, âncora por texto de parágrafo) em `updateChapter`
  (`routes/agent-edits.ts`, `db/chapters.ts`). O capítulo inteiro só é trocado por
  `PUT …/content`, que exige `baseContentHash`.
- Cada escrita grava um ponto com `trigger: 'manual'`; o autor é o usuário-agente
  (`"<Modelo> via <Agente>"`) e `issuedByName` guarda o emissor do token
  (`history/commits.ts`). O upload de imagem força o ponto.
- Concorrência: `baseContentHash` divergente responde 409 com o capítulo atual; bloqueio de
  presença de uma sessão humana responde 423; âncora/seção ausente responde 404 sem gravar.
- Referência completa da API: `docs/AGENTES-API.md`.

## apps/web

| Pasta | Responsabilidade |
|---|---|
| `src/api/` | Cliente HTTP tipado (a partir de `@editmytex/shared`) e hooks React Query |
| `src/app/` | Rotas (`/login`, `/`, `/projeto/:id`, `/admin/usuarios`), layout, guarda de autenticação |
| `src/editor/` | TipTap: extensões personalizadas (`figure`, `mathBlock`, `mathInline`, `citation`, `crossRef`, tabela com legenda), barra de ferramentas, salvamento automático |
| `src/sidebar/` | Painéis Documentos, Estrutura, Recursos (Imagens · Referências · Siglas), Comentários, Assistente, Verificar documento e Escrita (Notas · Frases · Estatísticas) |
| `src/presence/` | Presença: heartbeat, bloqueio do capítulo, avatares, marcadores na margem |
| `src/review/` | Verificação do documento (dados, agrupamento e painel) reaproveitada pelo Assistente |
| `src/dialogs/` | Equação (MathLive + pré-visualização KaTeX), Figura, Citação, Referência cruzada, Importar BibTeX, Configurações do documento (inclusive a aba Rodapé), Gerar PDF |
| `src/ui/` | Componentes reutilizáveis (Button, IconButton, Dialog, Popover, Select, Toggle, TextField, Menu) |
| `src/styles/` | Tokens de design e estilos globais |

### Diretrizes de interface

- Referência visual: `docs/referencia-ui.png`. Estilo minimalista, fundo claro, cor de
  destaque roxa (`#5b4bdb`), cantos arredondados, ícones de traço fino (lucide).
- Cabeçalho compacto (~52 px de altura): logotipo "editMytex" pequeno, avatares de quem mais
  está no projeto (até 3 + "+N", com nome e capítulo na dica), indicador
  "Salvo"/"Salvando…" · último ponto do histórico, botão "Configurações do documento" e o
  botão dividido "Gerar PDF". O menu do botão dividido traz, nesta ordem: Gerar PDF ·
  PDF rápido (rascunho) · Baixar último PDF (só quando houve um PDF completo nesta sessão) ·
  separador · Exportar Word (.docx) · Exportar Markdown (.md) · Exportar pacote (.zip) ·
  Exportar referências (.bib). "PDF rápido" abre o mesmo diálogo com o título "PDF rápido
  (rascunho)", passos próprios ("Preparando texto"…) e sem o aviso de capa incompleta; o
  último PDF guardado é sempre o completo (o rascunho tem os próprios botões no diálogo).
  A paleta oferece "Gerar PDF rápido (rascunho)" e "Exportar Markdown".
- Trilho lateral esquerdo com cinco assuntos: Documentos, Estrutura, Recursos (Imagens ·
  Referências · Siglas), Comentários e Escrita (Notas · Frases · Estatísticas); embaixo,
  Histórico e Modo foco. Cada painel tem botão `+` e menu `⋯` por item quando aplicável.
- Área central com barra de ferramentas (estilo de parágrafo, formatação, listas, alinhamento,
  atalhos de Figura, Tabela, Quadro e Equação, menu "+" com os demais elementos acadêmicos e
  "Buscar comando… Ctrl+K") e o texto do capítulo.
- Equações, figuras, citações e referências aparecem renderizadas; ao clicar, ficam editáveis.
- Toda equação em destaque recebe número (com ou sem rótulo), no editor e no PDF.
- Imagens são exibidas por `GET /api/projects/:id/images/:iid/preview`: PNG/JPEG/SVG saem como
  estão; PDF sai como PNG da primeira página (`pdftoppm`, cache em `projects/<id>/previews`),
  porque `<img>` não exibe PDF. A compilação continua usando o arquivo original (`/file`).
- O seletor de referência cruzada mostra, para cada alvo, a miniatura da figura, a legenda (ou a
  fórmula da equação) e o rótulo; a busca também procura na legenda e na fórmula.
- Citação cuja chave não existe na bibliografia fica em vermelho, com a dica "Referência não encontrada
  na bibliografia: chave"; ao importar/adicionar a referência o chip volta ao normal sozinho.
- Figura sem imagem (colada do LaTeX ou com a imagem apagada) mostra uma área tracejada com o botão
  "Enviar imagem"; o arquivo pode ser escolhido ou arrastado para a área e entra pelo mesmo endpoint do
  painel Imagens, preenchendo o `imageId` do nó numa transação desfazível.
- Escrita simultânea: quando outra pessoa está com o capítulo, o texto abre em leitura com
  um aviso no topo ("Maria está editando este capítulo…") e a lista de Documentos mostra
  avatares por capítulo e um cadeado no bloqueado; a margem esquerda do bloco em que cada
  pessoa está recebe uma barra vertical fina na cor dela e um avatar circular de 18 px com
  as iniciais no topo da barra (decoração do ProseMirror); o nome completo fica no tooltip
  do avatar, sem texto rotacionado na margem. Ao receber o bloqueio, o editor recarrega do
  servidor antes de liberar a digitação e avisa "Agora você pode editar". Um salvamento
  recusado com 423 guarda o texto local e oferece "Copiar minhas alterações".
- Nada de Markdown, comandos LaTeX ou opções técnicas fora de "Configurações do documento".
- O Banco de frases insere a frase no cursor como texto comum: se o caractere anterior não for
  espaço nem início de parágrafo, entra um espaço antes; se o seguinte não for espaço,
  pontuação nem fim de parágrafo, entra um espaço depois — nunca espaço duplo nem palavras
  grudadas ("relevantes.A crescente…").

## Testes

| Nível | Ferramenta | Onde |
|---|---|---|
| Unitário | Vitest | `packages/shared/src/**/*.test.ts`, `apps/server/test`, `apps/web/test` |
| Integração | Vitest + `app.inject` | `apps/server/test` (API + banco em diretório temporário + compilação real) |
| End-to-end | Playwright (Chromium) | `e2e/` |

Fluxos críticos cobertos pelo E2E: login e gestão de usuários; criação de projeto; edição e
persistência de capítulos; inserção de imagem com legenda; referência cruzada; importação BibTeX e
citação; edição de equação; configuração de modelo; geração e download do PDF.

## Implantação

`Dockerfile` multi-estágio (build do frontend + runtime com Node 24, Pandoc e TeX Live com abnTeX2)
e `docker-compose.yml` com volume persistente para `DATA_DIR`.

A imagem gera os PDFs com `pdflatex` (`PDF_ENGINE`), usando o TeX Live do apt. Além dos pacotes
de LaTeX das classes e templates (`texlive-publishers`, `texlive-latex-extra`), a imagem inclui
`texlive-plain-generic`, que fornece o `soul` (`\hl`, `\ul`, `\st` do Pandoc). Ainda no build, a
etapa `docker/smoke` compila documentos de exemplo (dissertação ABNT, dissertação ABNT com o rodapé
ligado, artigo SBC, artigo IEEE, documento em inglês, uma amostra de blocos de código com os temas
`tango` e `gray` e uma amostra do PDF rápido (rascunho)) com os mesmos templates e o `pdflatex` da
imagem; o build falha se algum PDF não for gerado, e os artefatos são apagados em seguida.

### Implantação por Git

O servidor de produção tem um repositório Git (`/docker/acadoc.git`) cujo gancho
`post-receive` (versionado em `docker/deploy/post-receive`) implanta cada push no branch `main`:

1. backup do volume de dados e do código atual em `/docker/acadoc-backups/git-<data>` (mantém os 5
   mais recentes);
2. extrai a versão recebida em `/docker/acadoc`, preservando o `.env` de produção;
3. `docker compose build` com o container antigo ainda no ar — se o build falhar, nada muda em
   produção;
4. recria o container e espera ficar saudável; se não ficar, volta ao código anterior.

O commit implantado fica em `/docker/acadoc/.deploy-commit`. O gancho também grava
`build-info.json` com o commit (a imagem não recebe o `.git`); o build do frontend o embute junto com
o número da versão (`apps/web/package.json`) e a data/hora do build, exibidos em Administração →
Configurações → "Sobre o editMytex" e no `version.json`.

Uso: `git push producao main` (a saída da implantação aparece no terminal). Configuração inicial
numa máquina nova: acesso SSH ao servidor por chave com o apelido `acadoc-prod` em `~/.ssh/config` e
`docker/deploy/instalar.sh`, que cria o repositório no servidor, instala o gancho e adiciona o remoto
`producao`. Rode o mesmo script de novo depois de alterar `docker/deploy/post-receive`.
