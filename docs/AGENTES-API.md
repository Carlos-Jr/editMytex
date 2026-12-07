# editMytex — API para agentes externos

O editMytex expõe uma API REST para agentes de IA — Claude Code, Qwen Code, Codex e
qualquer outro cliente que fale HTTP — lerem e editarem um projeto sem passar pela
interface. O acesso é feito por um **token temporário**, emitido pelo dono do projeto,
que vale para **um único projeto** e expira sozinho.

A API foi desenhada para edição cirúrgica: o agente lê o capítulo que precisa, altera
parágrafos, seções ou figuras e grava um ponto no histórico. Ele não baixa nem reenvia
o projeto inteiro, e cada escrita fica atribuída ao modelo do agente e a quem emitiu o
token.

## Visão geral

```
Dono do projeto (sessão normal)
  └─ emite token na interface de agentes do projeto
     (ou POST /api/projects/:id/agent-tokens)
        │
        │  token em claro, mostrado uma única vez
        ▼
Agente externo (Claude Code, Qwen Code, Codex…)
  └─ Authorization: Bearer <token>
        │
        ▼
  /api/agent/*  ── requireAgent ──▶ projeto do token
        │
        ├─ leitura: projeto, capítulos, imagens, bibliografia, siglas, compilação
        └─ escrita: cirurgia de documento (docSurgery) + conversores
                      └─▶ updateChapter + createCommit
                            └─▶ histórico: "<Modelo> via <Agente>", "token de <emissor>"
```

O que o agente **pode** fazer:

- consultar o projeto e o resumo dos capítulos;
- ler capítulos completos;
- exportar o projeto em Markdown, DOCX ou ZIP;
- listar imagens, referências e siglas;
- consultar a última compilação (sem iniciar uma nova);
- criar capítulos;
- inserir e substituir conteúdo por parágrafo ou seção, e inserir figuras;
- enviar imagens;
- adicionar referências e siglas;
- criar pontos nomeados no histórico.

O que o agente **não** faz por esta API: gerenciar tokens, membros ou configurações do
projeto, iniciar compilação, apagar capítulos ou imagens, alterar o título de um capítulo
existente, restaurar o histórico ou comentar. Essas ações continuam exclusivas da sessão
do usuário na interface.

## Autenticação e escopo

Todas as rotas `/api/agent/*` exigem o cabeçalho:

```http
Authorization: Bearer <token>
```

O esquema `Bearer` não diferencia maiúsculas de minúsculas. O token:

- dá acesso a **um único projeto** — o projeto vem do token, não da URL;
- por isso as rotas `/api/agent/*` **não têm `:id` de projeto**;
- é emitido apenas pelo **dono** do projeto;
- expira entre 1 e 720 horas (padrão: 24 horas);
- pode ser revogado a qualquer momento pelo dono;
- é mostrado em claro **uma única vez**, na resposta da criação; o banco guarda apenas
  o SHA-256.

Um pedido sem token, com token inválido, expirado ou revogado responde **401**:

```json
{
  "error": "unauthorized",
  "message": "Sessão não iniciada ou expirada."
}
```

O token autentica um **usuário-agente** com papel `editor` no projeto. Ele não aparece
na lista de membros nem na administração de usuários. O nome de exibição do usuário-agente
é `"<Modelo> via <Agente>"`; é esse nome que assina o histórico.

A URL base é a do servidor do editMytex. Em desenvolvimento, o padrão é
`http://localhost:3000`; em produção, a URL pública da instalação.

### Formato dos erros

Erros seguem sempre o mesmo corpo:

```json
{
  "error": "not_found",
  "message": "Seção não encontrada."
}
```

Os códigos mais comuns estão na seção [Concorrência e erros](#concorrência-e-erros).

## Gestão de tokens (pelo dono)

Estas rotas usam a **sessão normal** do usuário (cookie `editmytex_session`), não o
Bearer do agente. Apenas o dono do projeto pode emitir, listar ou revogar tokens.

| Método | Rota | Efeito |
|---|---|---|
| `POST` | `/api/projects/:id/agent-tokens` | Emite um token e devolve o valor em claro uma vez |
| `GET` | `/api/projects/:id/agent-tokens` | Lista os tokens do projeto, sem o valor em claro |
| `DELETE` | `/api/projects/:id/agent-tokens/:tokenId` | Revoga o token (resposta 204) |

### `POST /api/projects/:id/agent-tokens`

Corpo:

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `agentName` | string | sim | Nome do agente, 1–200 caracteres (ex.: `"Claude Code"`) |
| `model` | string | sim | Modelo usado, 1–200 caracteres (ex.: `"Claude Sonnet 4.5"`) |
| `expiresInHours` | número inteiro | não | 1–720; padrão 24 |

Resposta **201**:

```json
{
  "token": "vJ9m3xK2pQ7sR4tU6wY8zA1bC5dE0fG3hI7jK9lM2n",
  "agentToken": {
    "id": "3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11",
    "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
    "agentName": "Claude Code",
    "model": "Claude Sonnet 4.5",
    "agentUserId": "3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11",
    "createdAt": "2026-12-07T14:00:00.000Z",
    "expiresAt": "2026-12-08T14:00:00.000Z",
    "revokedAt": null,
    "issuerName": "Maria Silva"
  }
}
```

O campo `token` **não é recuperável depois**. Se ele se perder, revogue o token e emita
outro.

### `GET /api/projects/:id/agent-tokens`

Resposta **200**:

```json
{
  "agentTokens": [
    {
      "id": "3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11",
      "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
      "agentName": "Claude Code",
      "model": "Claude Sonnet 4.5",
      "agentUserId": "3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11",
      "createdAt": "2026-12-07T14:00:00.000Z",
      "expiresAt": "2026-12-08T14:00:00.000Z",
      "revokedAt": null,
      "issuerName": "Maria Silva"
    }
  ]
}
```

A lista vem da mais recente para a mais antiga. Tokens revogados continuam listados com
`revokedAt` preenchido; tokens expirados continuam listados com `expiresAt` no passado.

### `DELETE /api/projects/:id/agent-tokens/:tokenId`

Resposta **204** sem corpo. A revogação é imediata: o próximo pedido com aquele token
recebe **401**. Token inexistente no projeto responde **404**.

### Exemplo completo (dono)

```bash
export BASE="http://localhost:3000"
export PROJECT_ID="b1e2d3c4-1111-4222-8333-444455556666"

# Sessão normal do dono (cookie)
curl -sS -c cookies.txt -X POST "$BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"maria","password":"sua-senha"}'

# Emite o token; guarde o valor de .token
curl -sS -b cookies.txt -X POST "$BASE/api/projects/$PROJECT_ID/agent-tokens" \
  -H "Content-Type: application/json" \
  -d '{"agentName":"Claude Code","model":"Claude Sonnet 4.5","expiresInHours":8}'

# Lista e revoga
curl -sS -b cookies.txt "$BASE/api/projects/$PROJECT_ID/agent-tokens"

curl -sS -b cookies.txt -X DELETE \
  "$BASE/api/projects/$PROJECT_ID/agent-tokens/3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11"
```

Erros de gestão: **401** sem sessão; **403** para quem é membro mas não é dono; **404**
para projeto inacessível ou token inexistente; **400** para corpo inválido.

## Endpoints do agente

Todas as rotas abaixo usam `Authorization: Bearer <token>` e o projeto do token.

Convenções:

- Corpo JSON usa `Content-Type: application/json`, exceto o upload de imagem, que usa
  `multipart/form-data`.
- Operações de edição respondem **200** com `{ "chapter": …, "commit": … }`.
- Criações respondem **201**.
- `commit` pode ser `null` quando a árvore do projeto não mudou e o ponto não foi
  forçado; toda edição que altera texto gera um ponto.
- O capítulo devolvido já vem no formato do editor (`ChapterContent`), com o conteúdo
  atualizado.

### Leitura

| Método | Rota | Devolve |
|---|---|---|
| `GET` | `/api/agent` | Projeto e resumo dos capítulos |
| `GET` | `/api/agent/chapters` | Todos os capítulos, com conteúdo |
| `GET` | `/api/agent/chapters/:cid` | Um capítulo, com conteúdo |
| `GET` | `/api/agent/export?format=zip\|md\|docx` | Arquivo para download |
| `GET` | `/api/agent/images` | Imagens do projeto (metadados) |
| `GET` | `/api/agent/bibliography` | Referências bibliográficas |
| `GET` | `/api/agent/acronyms` | Siglas |
| `GET` | `/api/agent/compile` | Última compilação e, se falhou, o erro |

#### `GET /api/agent`

Devolve o projeto completo (configurações incluídas) e o resumo dos capítulos, sem o
conteúdo de cada um. É o primeiro pedido recomendado: dá o título, o modelo do documento,
as configurações e a estrutura.

```json
{
  "project": {
    "id": "b1e2d3c4-1111-4222-8333-444455556666",
    "title": "Dissertação",
    "template": "dissertacao",
    "role": "editor",
    "ownerName": "Maria Silva",
    "settings": { "...": "..." },
    "createdAt": "2026-11-01T10:00:00.000Z",
    "updatedAt": "2026-12-07T13:40:00.000Z"
  },
  "chapters": [
    {
      "id": "8a7b6c5d-2222-4333-8444-555566667777",
      "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
      "title": "Introdução",
      "kind": "chapter",
      "position": 0,
      "included": true,
      "wordGoal": null,
      "notes": "",
      "updatedAt": "2026-12-07T13:40:00.000Z"
    }
  ]
}
```

#### `GET /api/agent/chapters`

Devolve `{ "chapters": Chapter[] }`, cada capítulo com `content` (o JSON do editor).
Use quando precisar de mais de um capítulo; para editar um só, prefira a rota seguinte.

#### `GET /api/agent/chapters/:cid`

Devolve `{ "chapter": Chapter }`. O `content` é um documento TipTap:

```json
{
  "chapter": {
    "id": "8a7b6c5d-2222-4333-8444-555566667777",
    "title": "Introdução",
    "kind": "chapter",
    "position": 0,
    "included": true,
    "content": {
      "type": "doc",
      "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "Texto…" }] }
      ]
    }
  }
}
```

Capítulo inexistente no projeto: **404**.

#### `GET /api/agent/export?format=zip|md|docx`

O parâmetro `format` é obrigatório; outro valor responde **400**.

| Formato | Conteúdo | `Content-Type` |
|---|---|---|
| `md` | Um único arquivo Markdown com o título, os capítulos incluídos, as citações já formatadas pelo CSL e as referências no fim | `text/markdown; charset=utf-8` |
| `docx` | Documento Word | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| `zip` | Pacote com `chapters/*.md`, `refs.bib`, `metadata.yaml` e `images/` | `application/zip` |

A resposta vem como anexo (`Content-Disposition: attachment`) com nome derivado do
título do projeto (ex.: `dissertacao.zip`) e `Cache-Control: no-store`. Só entram os
capítulos com `included: true`. Falha na geração responde **500 `export_failed`**.

#### `GET /api/agent/images`

Devolve `{ "images": ImageAsset[] }` com as imagens ativas:

```json
{
  "images": [
    {
      "id": "d4e5f6a7-3333-4444-8555-666677778888",
      "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
      "filename": "arquitetura.png",
      "mimeType": "image/png",
      "defaultLabel": "fig-arquitetura",
      "defaultCaption": "Arquitetura",
      "size": 48213,
      "createdAt": "2026-12-07T13:30:00.000Z"
    }
  ]
}
```

A rota devolve metadados, não os bytes. Para usar uma imagem numa figura, envie o
arquivo por `POST /api/agent/images` e use o `id` em `POST /api/agent/chapters/:cid/figure`.

#### `GET /api/agent/bibliography`

Devolve `{ "bib": BibEntry[] }`:

```json
{
  "bib": [
    {
      "id": "a1b2c3d4-4444-4555-8666-777788889999",
      "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
      "key": "vaswani2017",
      "type": "inproceedings",
      "fields": {
        "author": "Vaswani, Ashish and others",
        "title": "Attention is all you need",
        "year": "2017"
      },
      "attachment": null,
      "createdAt": "2026-12-07T12:00:00.000Z"
    }
  ]
}
```

`attachment` traz os metadados do PDF anexado (ou `null`).

#### `GET /api/agent/acronyms`

Devolve `{ "acronyms": Acronym[] }`:

```json
{
  "acronyms": [
    {
      "id": "e5f6a7b8-5555-4666-8777-888899990000",
      "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
      "key": "LLM",
      "long": "Large Language Model",
      "createdAt": "2026-12-07T12:10:00.000Z"
    }
  ]
}
```

#### `GET /api/agent/compile`

Lê a **última** compilação do projeto; não inicia uma nova. Sem compilação:

```json
{ "compile": null }
```

Com compilação:

```json
{
  "compile": {
    "id": "c0ffee00-6666-4777-8888-999900001111",
    "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
    "status": "error",
    "mode": "full",
    "message": "Não foi possível gerar o PDF…",
    "createdAt": "2026-12-07T13:00:00.000Z",
    "finishedAt": "2026-12-07T13:00:20.000Z",
    "details": { "...": "..." },
    "logAvailable": true
  },
  "error": {
    "situacao": "erro",
    "modo": "completo",
    "quando": "2026-12-07T13:00:20.000Z",
    "mensagem": "Não foi possível gerar o PDF…",
    "local": {
      "parte": "capítulo",
      "capitulo": "Introdução",
      "capituloId": "8a7b6c5d-2222-4333-8444-555566667777",
      "secao": "Resultados",
      "trecho": "…texto em volta do erro…"
    },
    "caractere": null,
    "ocorrencias": [],
    "erroLatex": null,
    "registro": "…final do registro da compilação…"
  }
}
```

O campo `error` só aparece quando `compile.status` é `error`. `situacao` pode ser
`sem_compilacao`, `em_andamento`, `sucesso` ou `erro`.

### Escrita — capítulos

Todas as rotas desta seção exigem o papel de `editor` (o usuário-agente já o tem) e
respeitam o bloqueio de presença: se um humano estiver editando o capítulo, a resposta é
**423**.

#### `POST /api/agent/chapters`

Cria um capítulo no fim do projeto.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `title` | string | sim | 1–300 caracteres |
| `content` | string | sim | Corpo no formato indicado por `format` |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `kind` | string | não | `chapter` (padrão), `appendix` ou `annex` |

Resposta **201**:

```json
{
  "chapter": { "id": "…", "title": "…", "position": 3, "included": true, "content": { "type": "doc", "content": [] } },
  "commit": { "id": "…", "authorName": "Claude Sonnet 4.5 via Claude Code", "issuedByName": "Maria Silva", "trigger": "manual" }
}
```

#### `POST /api/agent/chapters/:cid/append`

Acrescenta blocos ao **fim do capítulo**.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `content` | string | sim | Um ou mais blocos no formato indicado |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `baseContentHash` | string | não | 6–32 caracteres hexadecimais minúsculos |

Resposta **200** `{ "chapter": …, "commit": … }`. Capítulo inexistente: **404**. Hash
desatualizado: **409**. Capítulo bloqueado: **423**.

#### `POST /api/agent/chapters/:cid/paragraphs`

Insere blocos **depois de um parágrafo** ou no **fim de uma seção**.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `content` | string | sim | Um ou mais blocos |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `section` | objeto | não | `{ "heading": "…" }` ou `{ "label": "sec-…" }` |
| `after` | string | não | Trecho do parágrafo de referência; até 5 000 caracteres |
| `baseContentHash` | string | não | Hash da versão de origem |

Sem `after` (ou com `after: "end"`), insere no fim da seção — ou no fim do capítulo,
quando não há `section`. Com `after`, procura o primeiro bloco de topo cujo texto
contenha o trecho e insere logo depois dele. Seção ou âncora inexistente: **404**.

#### `PATCH /api/agent/chapters/:cid/paragraphs`

**Substitui** um parágrafo inteiro pelo conteúdo enviado.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `find` | string | sim | Trecho do parágrafo a substituir; até 5 000 caracteres |
| `content` | string | sim | Novo conteúdo do bloco |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `section` | objeto | não | Restringe a busca a uma seção |
| `baseContentHash` | string | não | Hash da versão de origem |

Procura o primeiro bloco de topo cujo texto contenha `find` (dentro da seção, se
informada) e o troca por um ou mais blocos. É a operação recomendada para reescrever um
parágrafo sem tocar no resto do capítulo. Âncora ou seção inexistente: **404**.

#### `POST /api/agent/chapters/:cid/sections/body`

Substitui **o corpo de uma seção**, mantendo o título.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `section` | objeto | sim | `{ "heading": "…" }` ou `{ "label": "sec-…" }` |
| `content` | string | sim | Novo corpo da seção |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `baseContentHash` | string | não | Hash da versão de origem |

O corpo vai do bloco seguinte ao título até o próximo título de nível igual ou superior.
Subseções dentro desse intervalo também são substituídas. Seção inexistente: **404**.

#### `POST /api/agent/chapters/:cid/figure`

Insere uma figura já enviada.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `imageId` | string | sim | `id` de uma imagem do projeto |
| `caption` | string | não | Até 500 caracteres; padrão: legenda da imagem |
| `label` | string | não | Até 200 caracteres; padrão: rótulo da imagem |
| `section` | objeto | não | Seção onde inserir |
| `after` | string | não | Parágrafo de referência |
| `baseContentHash` | string | não | Hash da versão de origem |

A figura é criada com `width: 100` e `source: ""`. A imagem precisa existir no projeto
(envie antes por `POST /api/agent/images`); imagem, seção ou âncora inexistente: **404**.

#### `PUT /api/agent/chapters/:cid/content`

Substitui **o capítulo inteiro**.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `content` | string | sim | Novo conteúdo completo |
| `format` | string | sim | `latex`, `markdown` ou `doc` |
| `baseContentHash` | string | **sim** | Hash da versão de origem |

Diferente das edições cirúrgicas, aqui o hash é obrigatório. Use somente quando o
capítulo for realmente reescrito; para mudanças pontuais, prefira `PATCH …/paragraphs`
ou `POST …/sections/body`. Hash desatualizado: **409**. Capítulo inexistente: **404**.

### Escrita — imagens, bibliografia, siglas e pontos

#### `POST /api/agent/images`

Envia uma imagem para o projeto. Corpo `multipart/form-data` com o arquivo no campo
**`file`**.

- Tipos aceitos: PNG, JPEG, SVG e PDF (detectados pelo conteúdo, não pela extensão).
- Tamanho máximo: **15 MB**.
- Resposta **201**:

```json
{
  "image": {
    "id": "d4e5f6a7-3333-4444-8555-666677778888",
    "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
    "filename": "arquitetura.png",
    "mimeType": "image/png",
    "defaultLabel": "fig-arquitetura",
    "defaultCaption": "Arquitetura",
    "size": 48213,
    "createdAt": "2026-12-07T13:30:00.000Z"
  },
  "commit": { "id": "…", "trigger": "manual" }
}
```

O upload **força** um ponto no histórico, mesmo que o arquivo não altere a árvore de
texto. Arquivo vazio ou campo errado: **400**. Arquivo grande demais: **413
`file_too_large`**. Tipo não suportado: **400 `invalid_file_type`**.

#### `POST /api/agent/bibliography`

Adiciona uma referência por DOI **ou** por dados completos. Informe exatamente um dos
dois: `doi` ou `dados`.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `doi` | string | um dos dois | DOI a consultar no Crossref/doi.org |
| `dados` | objeto | um dos dois | Referência já estruturada |
| `dados.type` | string | sim (com `dados`) | `article`, `book`, `inbook`, `incollection`, `inproceedings`, `mastersthesis`, `phdthesis`, `techreport`, `misc`, `online` ou `unpublished` |
| `dados.fields` | objeto string→string | sim (com `dados`) | Campos BibTeX |
| `dados.key` | string | não | Chave desejada; sem ela, o servidor sugere uma |

Com `dados`, a validação exige `fields.title`, um autor/instituição
(`author`, `editor`, `institution` ou `organization`) e `fields.year` com quatro dígitos.

Resposta **201**:

```json
{
  "entry": {
    "chave": "vaswani2017",
    "tipo": "inproceedings",
    "campos": {
      "author": "Vaswani, Ashish and others",
      "title": "Attention is all you need",
      "year": "2017"
    }
  },
  "criada": true,
  "commit": { "id": "…", "bibChanged": true }
}
```

`criada` é `false` quando já existe uma referência com o mesmo DOI; nesse caso nada é
duplicado e o `commit` pode ser `null`. DOI inexistente: **404**. Falha ao consultar as
fontes: **502 `lookup_failed`**. Nenhum dos dois campos, ou os dois: **400**.

#### `POST /api/agent/acronyms`

Adiciona uma sigla.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `sigla` | string | sim | 1–40 caracteres; única no projeto |
| `significado` | string | sim | 1–300 caracteres |

Resposta **201** `{ "acronym": { "id": "…", "key": "LLM", "long": "Large Language Model", … }, "commit": … }`.
Sigla já existente: **409 `duplicate_key`**.

#### `POST /api/agent/commits`

Cria um ponto nomeado no histórico, sem alterar o texto.

| Campo | Tipo | Obrigatório | Regra |
|---|---|---|---|
| `label` | string | não | 1–200 caracteres |

Resposta **201** `{ "commit": ProjectCommit }`. O ponto é **forçado**: é criado mesmo
sem mudança de árvore. Use para marcar um marco, por exemplo `"Revisão do agente —
capítulo 3"`.

## Formatos de conteúdo

O campo `content` é **sempre uma string**. O que muda é como o servidor a interpreta:

| `format` | `content` contém | Conversão no servidor |
|---|---|---|
| `markdown` | Markdown no subconjunto do editMytex | `markdownToDoc` |
| `latex` | Trecho de LaTeX | `latexToDoc` |
| `doc` | JSON do `ChapterContent` **como string** | `JSON.parse` + validação de `type: "doc"` |

O resultado é sempre o documento do editor (`ChapterContent`). O agente pode escolher o
formato que lhe for mais natural; o editor nunca vê Markdown ou LaTeX crus.

### Markdown suportado

O conversor aceita o seguinte subconjunto do dialeto Pandoc:

| Construção | Exemplo | Resultado |
|---|---|---|
| Títulos | `#` a `######` | Títulos deslocados: o mais alto do trecho vira nível 2, o máximo é 4; **nenhum vira nível 1** |
| Parágrafos | Texto separado por linha em branco | Um bloco por parágrafo |
| Negrito/itálico | `**forte**`, `*ênfase*`, `***os dois***` | Marcas de texto |
| Código em linha | `` `código` `` | Texto com marca de código |
| Listas | `- item`, `* item`, `1. item`, indentação | Listas não ordenadas/ordenadas, com aninhamento |
| Citações | `> texto` | Bloco de citação |
| Blocos de código | ` ```python … ``` ` ou `~~~` | Bloco de código com a linguagem, quando reconhecida |
| Matemática em linha | `$E = mc^2$` | Fórmula em linha |
| Matemática em destaque | `$$ … $$` | Fórmula em bloco (sem rótulo) |
| Imagens | `![Legenda](images/arquivo.png){#fig-label}` | Figura **sem imagem anexada** (`imageId` vazio) |
| Linhas horizontais | `---`, `***`, `___` | Separador |

O subconjunto **não** cobre: links `[texto](url)`, tabelas em pipe, notas de rodapé,
sublinhado, tachado, sobrescrito/subscrito e HTML cru. Para tabelas, prefira `latex` ou
`doc`; para associar uma imagem de verdade, envie o arquivo e use a rota de figura.

Uma imagem em Markdown cria apenas o nó `figure` com legenda e rótulo; o `imageId` fica
vazio. O servidor não busca o arquivo pelo caminho. O fluxo correto é:

1. `POST /api/agent/images` com o arquivo;
2. `POST /api/agent/chapters/:cid/figure` com o `id` devolvido e a legenda.

Os títulos recebem rótulos `sec-…` derivados do texto (ou o rótulo explícito `{#…}`);
figuras recebem `fig-…`. Esses rótulos são os valores aceitos em `section.label`.

### LaTeX suportado

O conversor reconhece os comandos mais comuns de um texto acadêmico:

- títulos `\chapter`, `\section`, `\subsection`, `\subsubsection` (também com `*`);
- `itemize`, `enumerate`, `description`, `quote`, `quotation`;
- `verbatim`, `lstlisting`, `minted` (com linguagem e numeração de linhas);
- `figure` + `includegraphics` (vira figura **sem imagem**, com legenda, rótulo e largura);
- `table`, `tabular`, `tabularx`, `longtable`;
- `equation`, `align`, `gather`, `multline`, `eqnarray` (com `\label`);
- `\cite`, `\citep`, `\citet`, `\ref`, `\eqref`, `\label`;
- `\textbf`, `\textit`, `\emph`, `\texttt`, `\textsc`, `\underline`, `\uline`,
  `\textsuperscript`, `\textsubscript`;
- `\url`, `\href`, `\footnote`.

Como no Markdown, nenhum título vira nível 1: o nível mais alto do trecho vira 2 e os
demais descem na proporção, até 4. Entradas malformadas degradam para texto simples; o
conversor nunca lança exceção.

### `doc`

`format: "doc"` espera a serialização JSON do documento do editor:

```json
{
  "content": "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"Olá.\"}]}]}",
  "format": "doc"
}
```

O servidor exige JSON válido e `type: "doc"`. Fora disso, responde **400** com
`"O conteúdo \"doc\" deve ser um JSON válido."` ou
`"O conteúdo enviado não é um documento válido."`. A estrutura interna não é validada
campo a campo: use o formato que o editor devolve em `GET /api/agent/chapters/:cid`.

## Edição por partes

O modelo é simples: o documento é uma lista de **blocos de topo** (parágrafos, títulos,
listas, figuras, tabelas, equações…). As rotas de edição operam nesses blocos inteiros,
não em trechos de texto dentro de um parágrafo.

### Seção

Uma seção é identificada por:

- `heading`: o texto exato do título (espaços normalizados; diferencia maiúsculas de
  minúsculas); ou
- `label`: o rótulo estável do título, como `sec-resultados`.

O intervalo da seção começa no título e termina antes do próximo título de nível igual
ou superior. `POST …/sections/body` mantém o título e troca tudo o que vem depois dele
até esse limite.

### Âncora

`after` e `find` são **trechos de texto de um parágrafo** (até 5 000 caracteres). O
servidor normaliza os espaços e procura o primeiro bloco de topo cujo texto contenha o
trecho. A comparação diferencia maiúsculas de minúsculas; não é regex nem busca
aproximada.

- Em `POST …/paragraphs`, `after` indica **depois de qual bloco** inserir. O valor
  especial `"end"` (ou a ausência de `after`) insere no fim da seção/capítulo.
- Em `PATCH …/paragraphs`, `find` indica **qual bloco substituir**.

Exemplo — inserir um parágrafo depois de um trecho conhecido, dentro da seção
`Resultados`:

```json
{
  "section": { "heading": "Resultados" },
  "after": "Os experimentos foram executados em três etapas.",
  "content": "Os resultados mostram uma melhora consistente.",
  "format": "markdown"
}
```

Exemplo — substituir o parágrafo que contém a frase:

```json
{
  "find": "Os resultados mostram uma melhora consistente.",
  "content": "Os resultados mostram uma melhora de 12% em relação à linha de base.",
  "format": "markdown"
}
```

Se a seção ou a âncora não existirem, a resposta é **404** e **nada é gravado**. Se o
texto enviado contiver vários parágrafos, todos entram como blocos consecutivos.

### Por que não reescrever o capítulo inteiro

- A edição cirúrgica não depende de o agente ter lido o capítulo inteiro na mesma
  sessão; basta conhecer a âncora.
- O histórico mostra exatamente o que mudou, em vez de um capítulo inteiro substituído.
- O bloqueio de presença e o hash protegem o trabalho de quem está editando.
- O agente não precisa baixar nem reenviar o projeto completo.

Use `PUT …/content` apenas quando o capítulo for realmente novo ou reescrito por
completo — e lembre que ele exige `baseContentHash`.

## Commits e atribuição

Toda escrita bem-sucedida tenta gravar um ponto no histórico com `trigger: "manual"`.
O ponto registra:

- `authorId` / `authorName`: o usuário-agente, com o nome de exibição
  `"<Modelo> via <Agente>"`;
- `issuedByName`: o nome do usuário humano que emitiu o token;
- `label`: o nome do ponto, quando informado;
- `changes`, `totalWords`, `bibChanged`, `settingsChanged`: o diff em relação ao ponto
  anterior.

Na interface, o histórico apresenta esses campos como **"editado por `<Modelo>` via
`<Agente>`"** e **"token de `<emissor>`"**. Assim fica claro o que foi o modelo, o que foi
o agente e quem autorizou o acesso.

Casos especiais:

- **Upload de imagem** (`POST /api/agent/images`): o ponto é forçado (`force: true`),
  porque o arquivo não altera a árvore de texto.
- **Ponto nomeado** (`POST /api/agent/commits`): também é forçado e pode ser criado sem
  mudança alguma, para marcar um marco.
- **Nada mudou**: quando a árvore do projeto é idêntica à anterior e o ponto não foi
  forçado, a resposta traz `"commit": null`. Isso pode acontecer, por exemplo, ao
  adicionar uma referência que já existia.

Formato de um ponto:

```json
{
  "id": "9b8a7c6d-7777-4888-8999-000011112222",
  "projectId": "b1e2d3c4-1111-4222-8333-444455556666",
  "authorId": "3f0c2c1e-6a4b-4b8e-9b7a-2d5c1f0e8a11",
  "authorName": "Claude Sonnet 4.5 via Claude Code",
  "issuedByName": "Maria Silva",
  "trigger": "manual",
  "label": null,
  "createdAt": "2026-12-07T14:05:00.000Z",
  "totalWords": 5321,
  "changes": [
    {
      "chapterId": "8a7b6c5d-2222-4333-8444-555566667777",
      "title": "Introdução",
      "change": "modified",
      "wordsAdded": 12,
      "wordsRemoved": 3
    }
  ],
  "settingsChanged": false,
  "bibChanged": false
}
```

## Concorrência e erros

### `baseContentHash` → 409

O `baseContentHash` é o hash curto do conteúdo do capítulo (o mesmo usado pelo editor;
14 caracteres hexadecimais, aceito entre 6 e 32). Ele protege contra sobrescrever uma
alteração feita em outro lugar.

- Se o hash enviado for diferente do hash atual, a resposta é **409**:

```json
{
  "error": "conflict",
  "message": "Este capítulo foi alterado em outro lugar. Carregamos a versão mais recente; suas últimas alterações continuam no histórico.",
  "chapter": { "id": "…", "content": { "type": "doc", "content": [] } }
}
```

O corpo traz o **capítulo atual**. Refaça a edição sobre ele e reenvie.

- Nas edições cirúrgicas (`append`, `paragraphs`, `sections/body`, `figure`), o hash é
  **opcional**. Omiti-lo significa "aplique sobre a versão atual".
- Em `PUT …/content`, o hash é **obrigatório**.
- O `GET /api/agent/chapters/:cid` devolve o conteúdo, mas **não** um campo com o hash.
  Quem não calcula o hash localmente (a função `contentHash` de
  `packages/shared/src/contentSignature.ts`) deve omiti-lo nas edições cirúrgicas; sem o
  hash, prefira `PATCH …/paragraphs` ou `POST …/sections/body` a `PUT …/content`.

### Bloqueio de presença → 423

Se uma sessão humana detém o bloqueio de escrita do capítulo, a edição responde **423**:

```json
{
  "error": "locked",
  "message": "Maria Silva está editando este capítulo."
}
```

O agente nunca mantém uma sessão de presença e, portanto, nunca "possui" o bloqueio.
Espere alguns segundos e tente de novo, ou peça ao dono para concluir a edição. Leitura
(`GET`) não é bloqueada.

### Âncora ou seção ausente → 404

`PATCH …/paragraphs` sem âncora, `POST …/sections/body` sem seção e `POST …/figure` com
imagem inexistente respondem **404**. A ordem importa: capítulo e conflito são
verificados antes da cirurgia, e a cirurgia roda antes de qualquer escrita. Um 404 não
deixa alteração parcial.

### Tabela de erros

| Status | `error` | Quando |
|---|---|---|
| 400 | `validation` | Corpo inválido, formato desconhecido, JSON de `doc` inválido |
| 400 | `invalid_file_type` | Upload que não é PNG, JPEG, SVG ou PDF |
| 401 | `unauthorized` | Sem Bearer, token inválido, expirado ou revogado |
| 403 | `forbidden` | Sessão sem o papel exigido (ex.: gestão de token por não-dono) |
| 404 | `not_found` | Projeto, capítulo, seção, âncora, imagem ou token inexistente |
| 409 | `conflict` | `baseContentHash` desatualizado |
| 409 | `duplicate_key` | Sigla já existente |
| 413 | `file_too_large` | Imagem acima de 15 MB |
| 423 | `locked` | Capítulo em edição por uma sessão humana |
| 500 | `export_failed` | Falha ao gerar o arquivo de exportação |
| 500 | `internal` | Erro inesperado no servidor |
| 502 | `lookup_failed` | Crossref/doi.org inacessíveis ao resolver um DOI |

### Receita de retentativa

1. Em **409**, use o `chapter` devolvido como nova base; recalcule a âncora e reenvie
   uma vez. Se o conflito persistir, pare e avise o usuário.
2. Em **423**, espere de 5 a 30 segundos (a presença humana expira em 30 s sem
   heartbeat) e tente de novo; não insista em laço apertado.
3. Em **404** de âncora/seção, releia o capítulo, confirme o texto exato e ajuste.
4. Em **401**, o token expirou ou foi revogado: peça outro ao dono.

## Exemplos `curl`

Defina as variáveis:

```bash
export BASE="http://localhost:3000"
export TOKEN="cole-o-token-aqui"
```

### Ler o projeto e os capítulos

```bash
# Visão geral: projeto + resumo dos capítulos
curl -sS -H "Authorization: Bearer $TOKEN" "$BASE/api/agent"

# Lista completa (com conteúdo)
curl -sS -H "Authorization: Bearer $TOKEN" "$BASE/api/agent/chapters"

# Um capítulo
curl -sS -H "Authorization: Bearer $TOKEN" \
  "$BASE/api/agent/chapters/8a7b6c5d-2222-4333-8444-555566667777"
```

### Substituir um parágrafo

```bash
curl -sS -X PATCH \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "$BASE/api/agent/chapters/8a7b6c5d-2222-4333-8444-555566667777/paragraphs" \
  -d '{
    "find": "Os resultados mostram uma melhora consistente.",
    "content": "Os resultados mostram uma melhora de 12% em relação à linha de base.",
    "format": "markdown"
  }'
```

### Inserir uma figura

```bash
# 1. Envia a imagem e captura o id
IMAGE_ID=$(curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@figura.png" \
  "$BASE/api/agent/images" | jq -r .image.id)

# 2. Insere a figura no fim da seção "Resultados"
curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "$BASE/api/agent/chapters/8a7b6c5d-2222-4333-8444-555566667777/figure" \
  -d "{
    \"imageId\": \"$IMAGE_ID\",
    \"caption\": \"Arquitetura proposta\",
    \"label\": \"fig-arquitetura\",
    \"section\": { \"heading\": \"Resultados\" }
  }"
```

### Baixar o projeto em ZIP

```bash
curl -sS -L \
  -H "Authorization: Bearer $TOKEN" \
  "$BASE/api/agent/export?format=zip" \
  -o projeto.zip
```

### Criar um capítulo e marcar um ponto

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "$BASE/api/agent/chapters" \
  -d '{
    "title": "Considerações finais",
    "kind": "chapter",
    "format": "markdown",
    "content": "## Síntese\n\nO trabalho apresentou…"
  }'

curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "$BASE/api/agent/commits" \
  -d '{ "label": "Revisão do agente — considerações finais" }'
```

### Adicionar uma referência por DOI

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "$BASE/api/agent/bibliography" \
  -d '{ "doi": "10.1038/nature14539" }'
```

## Uso por agente

O contrato é o mesmo para qualquer agente: URL base, token no cabeçalho e as rotas
acima. O que muda é onde cada ferramenta lê as instruções permanentes. Guarde o token
em variável de ambiente; nunca o escreva no arquivo de instruções nem no repositório.

### Claude Code

Instruções no `CLAUDE.md` do projeto:

```md
## editMytex

A API do projeto está em `$EDITMYTEX_URL`; autentique com
`Authorization: Bearer $EDITMYTEX_TOKEN`.

Fluxo obrigatório:
1. Leia `GET /api/agent` e `GET /api/agent/chapters/:cid` antes de editar.
2. Edite por partes: `PATCH /api/agent/chapters/:cid/paragraphs` com `find`
   (trecho exato do parágrafo) ou `POST …/sections/body`.
3. Não use `PUT …/content` para mudanças pontuais.
4. Para figuras, envie a imagem em `POST /api/agent/images` e use o `id` em
   `POST /api/agent/chapters/:cid/figure`.
5. Em 409, reaplique sobre o `chapter` devolvido; em 423, espere e tente de novo.
```

```bash
export EDITMYTEX_URL="https://editmytex.exemplo.org"
export EDITMYTEX_TOKEN="cole-o-token-aqui"

curl -sS -H "Authorization: Bearer $EDITMYTEX_TOKEN" "$EDITMYTEX_URL/api/agent"
```

### Qwen Code

Instruções no `QWEN.md` (ou no arquivo de contexto equivalente):

```md
## editMytex

Use a API REST em `$EDITMYTEX_URL` com o cabeçalho
`Authorization: Bearer $EDITMYTEX_TOKEN`.

Leia primeiro `GET /api/agent` e o capítulo alvo. Edite apenas o parágrafo ou a
seção necessários, usando `find`/`after` com um trecho exato do texto. Cada
escrita vira um ponto do histórico atribuído a "<Modelo> via <Agente>" e ao
emissor do token. Não tente apagar capítulos, mudar configurações nem iniciar
compilação: essas rotas não existem para agentes.
```

```bash
export EDITMYTEX_URL="https://editmytex.exemplo.org"
export EDITMYTEX_TOKEN="cole-o-token-aqui"

curl -sS -H "Authorization: Bearer $EDITMYTEX_TOKEN" \
  "$EDITMYTEX_URL/api/agent/chapters"
```

### Codex

Instruções no `AGENTS.md`:

```md
## editMytex

API REST em `$EDITMYTEX_URL`, autenticada por `Authorization: Bearer
$EDITMYTEX_TOKEN`. O token vale para um único projeto.

Antes de escrever, leia o capítulo. Prefira `PATCH /api/agent/chapters/:cid/paragraphs`
com `find` e `POST /api/agent/chapters/:cid/sections/body`. Use Markdown, LaTeX
ou o JSON do editor no campo `content` (sempre string). Figuras: upload em
`POST /api/agent/images` e inserção em `POST /api/agent/chapters/:cid/figure`.
Ao terminar um marco, crie um ponto nomeado em `POST /api/agent/commits`.
```

```bash
export EDITMYTEX_URL="https://editmytex.exemplo.org"
export EDITMYTEX_TOKEN="cole-o-token-aqui"

curl -sS -H "Authorization: Bearer $EDITMYTEX_TOKEN" "$EDITMYTEX_URL/api/agent"
```

### Regras comuns recomendadas

- Leia antes de escrever; use a menor rota possível.
- Prefira âncoras exatas e curtas; se a âncora não existir, releia o capítulo.
- Não reescreva o capítulo inteiro para mudar um parágrafo.
- Uma imagem só entra numa figura depois de enviada; o caminho em Markdown não anexa o
  arquivo.
- Use `POST /api/agent/commits` para marcos nomeados.
- Ao terminar, revogue o token ou deixe-o expirar; tokens são temporários por desenho.
- Em 401, 409, 423 ou 404, siga a receita de retentativa em vez de insistir.

## Limites e boas práticas

- **Um token, um projeto.** Para outro projeto, o dono emite outro token.
- **Validade curta.** O padrão é 24 h; para uma tarefa pontual, use 1–8 h.
- **Sem sessão de presença.** O agente não aparece como editor online e não bloqueia
  ninguém; em compensação, respeita o bloqueio de quem estiver editando.
- **Sem compilação.** `GET /api/agent/compile` só lê o último job; gerar PDF continua
  sendo uma ação da interface.
- **Sem exclusões.** Não há rotas de agente para apagar capítulos, imagens, referências
  ou siglas.
- **Histórico completo.** Toda escrita deixa rastro; nada é sobrescrito em silêncio.
- **Token é credencial.** Trate-o como senha: variável de ambiente, nunca em log,
  histórico de shell compartilhado ou arquivo versionado.

## Arquivos de referência

| Arquivo | Papel |
|---|---|
| `apps/server/src/routes/agent.ts` | Rotas `/api/agent/*` |
| `apps/server/src/routes/agent-tokens.ts` | Gestão de tokens pelo dono |
| `apps/server/src/auth/agent-token.ts` | Emissão, hash SHA-256, resolução e expiração |
| `apps/server/src/auth/guard.ts` | Guard `requireAgent` (Bearer) |
| `apps/server/src/routes/agent-edits.ts` | Conversão e aplicação das edições |
| `packages/shared/src/docSurgery.ts` | Cirurgia de seção/parágrafo |
| `packages/shared/src/markdown/markdownToDoc.ts` | Markdown → documento do editor |
| `packages/shared/src/latex/latexToDoc.ts` | LaTeX → documento do editor |
| `packages/shared/src/types.ts` | `AgentToken`, `AgentContentFormat`, `ProjectCommit.issuedByName` |
| `apps/server/src/history/commits.ts` | Criação dos pontos e atribuição |
