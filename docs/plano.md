# Lida: plano de desenvolvimento

Dez 17, 2026

## Objetivo e escopo do MVP

A Lida é um backlog pessoal local que guia o dia de trabalho com um agente de IA de código (Claude Code, Codex, Gemini CLI, Cursor ou qualquer outro com acesso a shell). Ela puxa tarefas de fontes como Azure DevOps e Trello, cria uma branch por tarefa nos repos certos e devolve status e comentários à origem.

É agnóstica de agente: todo o estado vive em arquivos e numa CLI, e o agente só orquestra a partir de rotinas escritas em texto. As fontes são skills (ou executáveis) do próprio usuário, que ficam fora do repo e só precisam devolver as tarefas num formato fixo. Trocar de agente não muda nada nos dados nem na CLI.

**Dentro do MVP**

- Backlog local com uma tarefa por arquivo, associada a um ou mais repos e com branch própria
- Fontes configuráveis (Azure DevOps, Trello, manual), cada uma ligada a uma skill ou executável que devolve o formato padrão
- Rotina diária: `/bom-dia`, `/pegar`, `/concluir`, `/fim-do-dia`, `/nova`
- Branch e worktree por tarefa em cada repo associado
- Atualização da origem ao iniciar e concluir, sempre com confirmação

**Fora do MVP**

- Interface web ou TUI (a CLI e o chat com o agente bastam)
- Abertura automática de PR
- Sincronização em tempo real ou por webhook
- Uso por mais de uma pessoa

## Arquitetura

*Diagrama: o agente orquestra; só a CLI muda o estado (3 camadas)*

O sistema tem três camadas:

1. **Rotinas:** arquivos de instrução que o agente segue (`/bom-dia`, `/pegar`...). Decidem o que fazer e conversam com você.
2. **Fontes:** skills ou executáveis do usuário, um por origem (Azure, Trello), que falam com a origem e devolvem as tarefas no formato do contrato. Ficam fora do repo da Lida e podem conter o que for preciso (org, board, credenciais, regras do cliente), porque a Lida só enxerga a saída.
3. **CLI `lida`:** a única que grava estado ou mexe no git. As tarefas da fonte entram no backlog pelo `lida import`, que valida o formato.

O ponto de acoplamento é só o formato dos dados. A CLI é um programa comum, então qualquer agente com shell consegue usar, e uma fonte escrita como executável roda até sem agente, à mão ou num cron.

## Modelo de dados

Tudo fica num repo git `~/lida`, em markdown com frontmatter YAML. Assim dá para ler e editar à mão, ver o diff de cada mudança e usar com qualquer agente.

```
~/lida/
  config.yaml          # fontes, repos, perfis
  tasks/
    LD-0042.md         # uma tarefa por arquivo
  days/
    2026-12-17.md      # plano e fechamento do dia
  archive/2026/        # tarefas concluídas há mais de 30 dias
```

**Tarefa (`tasks/LD-0042.md`)**

```yaml
---
id: LD-0042
title: Corrigir arredondamento no extrato
source: azure-trabalho        # id da fonte no config, ou "manual"
external_id: "1234"
external_url: https://dev.azure.com/...
status: doing                 # backlog | today | doing | blocked | done | dropped
priority: 2                   # 1 alta .. 4 baixa
repos: [api, web]
branch: feat/LD-0042-corrigir-arredondamento-no-extrato
parent: null                  # LD-xxxx quando nasce de outra tarefa
created: 2026-12-17
updated: 2026-12-17T14:02:00-03:00
synced_at: 2026-12-17T09:01:00-03:00
---
## Context
(descrição trazida da origem)

## Notes

## Log
- 2026-12-17 09:10 started, source moved to Active
```

O conteúdo gerado pela CLI (seções e linhas do log) é em inglês, como o resto do código.

**Dia (`days/2026-12-17.md`)**

O arquivo do dia guarda as tarefas escolhidas no `/bom-dia`, o que foi concluído, o que ficou para amanhã e os bloqueios, com um resumo curto escrito no `/fim-do-dia`. As listas ficam no frontmatter e o corpo é gerado a partir delas. O `day close` registra as pendentes no próprio dia, e o próximo `day open` traz como "carried over" o que ainda está em `today` ou `doing`, sem precisar saber qual é o próximo dia útil.

**Config (`config.yaml`)**

```yaml
repos:
  api: ~/code/api
  web: ~/code/web
worktrees_dir: ~/code/.worktrees
branch_pattern: "feat/{id}-{slug}"
profiles:
  trabalho: [azure-trabalho, trello-time]
  pessoal:  [trello-pessoal, manual]
sources:
  - id: azure-trabalho
    skill: minha-skill-azure      # skill do usuário, executada pelo agente
    query: { assigned_to: me, states: [New, Active] }
    on_start: { status: Active }
    on_done:  { status: Resolved, comment: true }
    repos_by_area: { "Projeto\\Web": [web], "Projeto\\API": [api] }
  - id: trello-time
    adapter: ~/bin/trello-tasks   # ou um executável, que roda até sem agente
    query: { board: Dev, lists: [To Do, Doing], member: me }
    on_start: { move_to: Doing }
    on_done:  { move_to: Done, comment: true }
```

Os estados (`New`, `Active`, `Resolved`...) dependem do processo de cada projeto no Azure, por isso ficam no config e não no código.

O `id` local (`LD-0042`) é sequencial e estável. A chave de deduplicação com a origem é `source + external_id`.

## CLI `lida`

A CLI é a única que altera arquivos e o git. O agente nunca edita o frontmatter direto, sempre passa pela CLI. Todo comando aceita `--json` para o agente ler a saída.

| Comando | O que faz |
| --- | --- |
| `lida init` | Cria `~/lida`, o `config.yaml` de exemplo e faz o `git init` |
| `lida add "título" [--repos a,b] [--parent LD-x] [--priority n]` | Cria uma tarefa manual |
| `lida import <arquivo.json \| ->` | Recebe tarefas normalizadas de uma fonte, cria ou atualiza por `source + external_id` e devolve um resumo do que foi novo, mudou ou sumiu |
| `lida list [--status s] [--source s] [--repo r]` | Lista tarefas |
| `lida list --stale [--days n]` | Lista as concluídas com worktree ainda no disco e as em andamento paradas há n dias (7 por padrão) |
| `lida show <id>` | Mostra uma tarefa |
| `lida plan <id...>` | Marca as tarefas escolhidas como `today` e grava no arquivo do dia |
| `lida start <id>` | Cria branch e worktree em cada repo e muda o status para `doing` |
| `lida switch <id>` | Mostra o contexto e o caminho das worktrees e grava "resumed HH:MM" no log: a troca rápida entre tarefas em paralelo |
| `lida status <id> <status>` | Muda o status (`blocked`, `dropped`...) |
| `lida note <id> "texto"` | Acrescenta uma linha ao log |
| `lida done <id>` | Marca como `done` e verifica se há alterações não commitadas nas worktrees |
| `lida link <id> --repos a,b` | Associa mais repos e cria a branch neles |
| `lida day open \| close` | Abre ou fecha o arquivo do dia e leva o que não foi concluído para amanhã |
| `lida clean <id>` | Remove as worktrees de uma tarefa concluída, sem apagar a branch |
| `lida archive [--days n]` | Move as concluídas e descartadas há mais de n dias (30 por padrão) para `archive/<ano>/` (decisão [0003](decisions/0003-archive-is-a-command.md)) |
| `lida stats [--weeks n]` | Conta as tarefas concluídas por semana |
| `lida sources [--profile p]` | Lista as fontes do config (todas ou as de um perfil), para as rotinas montarem o pedido ao adapter |
| `lida schema` | Imprime o JSON Schema do formato de importação |

Cada comando que muda estado faz um commit automático em `~/lida` (`lida: start LD-0042`). O histórico do git vira a trilha de auditoria.

## Contrato das fontes

A Lida não traz integrações prontas. Cada fonte no config aponta para algo do próprio usuário, de um destes dois jeitos:

- **`skill: <nome>`:** uma skill (ou prompt, ou comando) do agente. A rotina pede ao agente para executá-la, e a skill tem que devolver o JSON do contrato, que vai para o `lida import`. É o caminho natural para reaproveitar skills que já existem: basta acrescentar a elas um modo que devolve esse formato.
- **`adapter: <executável>`:** um programa que lê a entrada em JSON pelo stdin e escreve JSON no stdout. Pode ser escrito em qualquer linguagem e roda sem agente.

Em qualquer dos dois, a skill ou o executável fica fora do repo da Lida e pode conter detalhes sensíveis (org, projeto, board, onde está a credencial, regras do cliente). A Lida só enxerga a saída.

**O contrato é um JSON Schema** publicado no repo (`schema/`). O `lida import` valida toda entrada contra ele e rejeita o que não bater, com uma mensagem dizendo qual item e qual campo estão errados. O `lida schema` imprime o schema, para servir de referência a quem escreve uma skill. O schema também limita o que entra no `~/lida`: só os campos do contrato, nada além.

Cada fonte responde a três operações, mais uma opcional:

| Operação | Entrada | Saída |
| --- | --- | --- |
| `list` | o `query` da fonte no config | JSON com uma lista de tarefas normalizadas |
| `start` | `external_id` + `on_start` | ok ou erro |
| `done` | `external_id` + `on_done` + texto do comentário | ok ou erro |
| `comment` (opcional) | `external_id` + texto | ok ou erro, sem mudar o estado; usada no comentário de progresso do `/fim-do-dia` |

No adapter, o pedido vai pelo stdin como `{"op": "list", "source": {...}}`, em que `source` é o bloco da fonte no config (como o `lida sources --json` imprime), mais `external_id` e `comment` quando for o caso. Em caso de falha, o adapter sai com código diferente de zero e a mensagem no stderr. (Adicionado em 2026-12-18.)

**Formato normalizado de `list`**

```json
[
  {
    "source": "azure-trabalho",
    "external_id": "1234",
    "title": "Corrigir arredondamento no extrato",
    "url": "https://dev.azure.com/...",
    "status": "New",
    "priority": 2,
    "description": "...",
    "repos_hint": ["api"],
    "blocked_reason": null
  }
]
```

- `blocked_reason` é opcional: uma tarefa nova com ele já entra como `blocked` (caso da aprovação do PO).
- O `lida import` rejeita o lote inteiro se um item não bater, apontando o item e o campo. Com `--source`, a lista vale como completa para aquela fonte e as tarefas abertas que sumiram aparecem como `gone`. A origem manda em título, link, prioridade, estado na origem (`source_status`) e Context; status local, notas e log nunca são sobrescritos.
- O validador é próprio (cerca de 70 linhas) e lê o arquivo do `schema/`, então o schema publicado e o que o `import` aceita não divergem. Evita uma dependência a mais.

- De preferência a fonte monta o JSON a partir da API da origem (REST, JSON), e não interpretando texto, que muda com o tempo.
- `priority` é mapeada para a escala de 1 a 4 dentro de cada fonte.
- `description` é um resumo curto. A fonte não deve mandar dados pessoais (nome, e-mail de quem abriu o ticket): o que entra aqui vai parar no `~/lida`.
- `repos_hint` é opcional: vem de tag, área ou label, usando um mapa no config (`repos_by_area`).
- As credenciais de cada fonte ficam num arquivo próprio fora do repo (`~/.config/<fonte>/env`, permissão 600), lido pela skill ou pelo executável. Nunca no `config.yaml` e nunca no chat com o agente.
- Adicionar uma fonte nova significa escrever (ou adaptar) uma skill ou executável e incluir um bloco no config, sem mexer nas rotinas nem na CLI.
- O repo pode trazer uma fonte de exemplo genérica, como modelo, mas não as integrações reais de ninguém.
- Uma fonte que falhar não derruba o `/bom-dia`: ela aparece como “indisponível” e as outras seguem.

## Rotinas do agente

As rotinas são arquivos de instrução em texto, versionados no repo da Lida (`routines/`) e instalados em cada agente no formato dele: skills ou slash commands no Claude Code, prompts ou `AGENTS.md` em outros. Elas usam só a CLI e as fontes do config e não conhecem Azure nem Trello diretamente.

**`/bom-dia [perfil]`**

1. `lida day open`, que também traz o que ficou pendente ontem.
2. Mostra primeiro o painel do que está aberto (`lida list --status doing`).
3. Para cada fonte do perfil, executa o `list` da skill ou do executável e passa o resultado para `lida import`. Se a validação falhar, mostra o erro e segue com as outras fontes.
4. Mostra a lista agrupada: pendentes de ontem, novas, alteradas na origem e o restante do backlog, cada grupo ordenado por prioridade.
5. Você escolhe. O agente roda `lida plan <ids>` e pergunta os repos das tarefas que ainda não têm nenhum.

**`/pegar <id>`**

1. `lida start <id>` cria as branches e worktrees. As outras tarefas em andamento continuam em `doing`.
2. Chama o `start` da fonte para mover o item na origem. Não pede confirmação, porque a mudança é previsível e fácil de desfazer.
3. Abre o contexto da tarefa e o caminho das worktrees para você começar.

**`/concluir <id>`**

1. Confere se há alterações pendentes nas worktrees e avisa se houver.
2. Rascunha o comentário para a origem a partir do log, das notas e do `git log` da branch.
3. Mostra o rascunho e a mudança de status. Só envia com o seu ok.
4. `lida done <id>` e `lida note` com o link do comentário.

**`/nova "título"`**

Cria uma tarefa manual ou derivada de outra (`--parent`). Por padrão fica só local, e o agente pergunta se deve criar o item também na origem.

**`/fim-do-dia`**

1. Mostra o que foi concluído, o que está em andamento e o que está bloqueado.
2. Para cada tarefa em andamento, pergunta se ela segue amanhã e se deve receber um comentário de progresso na origem.
3. `lida day close` escreve o resumo e prepara o arquivo do dia seguinte com as pendentes.
4. Com o `lida list --stale`, sugere `lida clean` para as concluídas com PR já mergeado e aponta as tarefas paradas.
5. `lida archive` arquiva as concluídas há mais de 30 dias, sem pedir confirmação.

## Branches e worktrees multi-repo

Uma tarefa usa o mesmo nome de branch em todos os repos associados, cada um com a sua worktree. Assim os PRs ficam fáceis de amarrar, o checkout principal de cada repo nunca é tocado e várias tarefas andam em paralelo sem conflito.

- Caminho: uma pasta por tarefa, `{worktrees_dir}/{id}/{repo}`, por exemplo `~/code/.worktrees/LD-0042/api`. Assim a pasta `~/code/.worktrees/LD-0042` junta todos os repos da tarefa e é onde se abre o agente. (Mudado em 2026-12-18: o layout `{repo}/{id}` não dava uma pasta única para tarefas com mais de um repo.)
- Base: `origin/<default branch>` depois de um `git fetch`. Se quiser outra base, use `--base` no `lida start`.
- Se a branch já existir localmente ou no remoto, a CLI reaproveita a branch e não recria.
- O `lida start` copia os arquivos ignorados que a worktree precisa (`.env`, configurações locais do agente) conforme um padrão configurável por repo.
- No WSL, os repos e as worktrees ficam no sistema de arquivos do Linux (`~/code`), não em `/mnt/c`, porque o git fica muito lento no disco do Windows.
- Para trabalhar na tarefa, você abre o seu agente na pasta da tarefa (`task_dir` no `--json` do `start`, `switch` e `show`). O `lida clean` remove a pasta quando ela fica vazia.

## Fases de implementação

São cinco fases, e cada uma já é usável quando termina. A fase 2 já cobre o dia a dia com tarefas manuais, antes de qualquer integração.

Desde 2026-12-23, o trabalho pendente vive nas [issues do GitHub](https://github.com/r3ch1/lida/issues), com um milestone por fase e labels de prioridade. Este plano guarda o porquê e os critérios de cada fase; cada critério aberto aponta para a sua issue, e o checkbox é marcado quando ela fecha.

### Fase 1: núcleo da CLI

`lida init`, `add`, `list`, `show`, `status`, `note`, `done`, leitura do config e commit automático.

- [x] `lida add` cria `tasks/LD-0001.md` com frontmatter válido e faz o commit
- [x] `lida list --json` devolve um array parseável
- [x] Testes unitários de leitura e escrita do frontmatter

### Fase 2: git e rotina manual

`lida start`, `switch`, `link`, `clean`, `day open/close`, `plan`, mais as rotinas `/bom-dia` (só com a fonte manual), `/pegar`, `/concluir` e `/fim-do-dia`.

- [x] `lida start` em uma tarefa com 2 repos cria 2 worktrees com a mesma branch
- [x] Rodar `lida start` duas vezes não quebra nada
- [x] Duas tarefas em `doing` ao mesmo tempo, com `lida switch` entre elas
- [x] Um dia completo com tarefas manuais, do `/bom-dia` ao `/fim-do-dia`, sem editar arquivo à mão (validado no Claude Code em 2026-12-18)
- [ ] As rotinas funcionam em pelo menos dois agentes diferentes (Claude Code validado; falta o segundo, por exemplo o Codex: [#1](https://github.com/r3ch1/lida/issues/1))

### Fase 3: importação e primeira fonte

JSON Schema do contrato, `lida schema`, `lida import` com validação e deduplicação, e a primeira fonte real: uma skill de Azure já existente ganhando o modo que devolve o formato.

- [x] Uma entrada fora do schema é rejeitada com mensagem que aponta o item e o campo
- [x] Importar duas vezes a mesma lista não duplica tarefas (conferido também com o Azure real em 2026-12-18)
- [ ] Item alterado na origem aparece como “alterado” no `/bom-dia` (o `import` já devolve o diff por campo; falta ver no uso real: [#2](https://github.com/r3ch1/lida/issues/2))
- [ ] `/pegar` move o item para o estado de início e `/concluir` comenta e muda o estado final, com confirmação (`/pegar` validado em uso real em 2026-12-23; foi ele que mostrou o problema da decisão [0001](decisions/0001-check-blocked-tasks-every-morning.md). O `/concluir` foi validado no GitHub em 2026-12-23, em três issues: prévia, comentário aprovado, fechamento e link no log. Falta no Azure e no Trello: [#3](https://github.com/r3ch1/lida/issues/3))

### Fase 4: segunda fonte e perfis

Fonte do Trello e `/bom-dia <perfil>`.

- [x] Trello entra só pelo config e pela skill ou executável, sem mudar a CLI nem as rotinas (2026-12-23: Trello e GitHub Issues entraram só com um adapter cada e um bloco no config)
- [ ] Uma fonte fora do ar não impede o `/bom-dia` de mostrar as outras (a rotina já confere o código de saída do adapter antes de importar; falta validar com uma fonte fora do ar: [#4](https://github.com/r3ch1/lida/issues/4))

### Fase 5: acabamento

Arquivamento, estatística simples, worktrees esquecidas e documentação no README. Ainda abertos e opcionais: binário com Bun ([#9](https://github.com/r3ch1/lida/issues/9)) e tradução deste plano ([#10](https://github.com/r3ch1/lida/issues/10)).

- [x] `lida archive` tira do caminho as concluídas há mais de 30 dias, sem que o `import` as recrie ([#5](https://github.com/r3ch1/lida/issues/5), decisão [0003](decisions/0003-archive-is-a-command.md))
- [x] `lida stats` conta as concluídas por semana ([#6](https://github.com/r3ch1/lida/issues/6))
- [x] `lida list --stale` mostra as worktrees esquecidas e as tarefas paradas ([#8](https://github.com/r3ch1/lida/issues/8))
- [ ] Uma semana de uso real sem precisar corrigir arquivo à mão ([#7](https://github.com/r3ch1/lida/issues/7))

## Decisões

| Decisão | Escolha | Alternativa |
| --- | --- | --- |
| Linguagem da CLI | **Decidido: TypeScript com Node.** Ver "Por que Node" abaixo | Go ou Rust (binário único); shell descartado |
| Armazenamento | Markdown com frontmatter em git | SQLite, se as consultas ficarem pesadas |
| Agente | **Qualquer um com shell.** Nada no código depende de um agente específico | — |
| Como o agente chama a CLI | Shell direto com `--json` | Um servidor MCP sobre a CLI, para clientes sem shell |
| Fontes de tarefas | Skills ou executáveis do usuário, fora do repo, referenciados no config. O contrato é um JSON Schema validado pelo `lida import` | Integrações prontas dentro do repo (descartado: exporia detalhes internos e amarraria a Lida a cada origem) |
| Onde ficam as rotinas | Versionadas em `routines/` no repo da Lida e instaladas em cada agente | Escritas direto na pasta de um agente |
| Repos de uma tarefa importada | Mapa no config (área ou board para repos); o `/bom-dia` pergunta o que faltar | Sempre perguntar |
| Comentário de progresso no fim do dia | Opcional, perguntado tarefa a tarefa | Sempre ou nunca |
| Idioma | Código, CLI, README e repo em inglês; este plano em português por enquanto | — |
| Licença | MIT | — |

Questões respondidas (2026-12-17):

- **Formato das integrações existentes.** As skills que o autor já usa para ler Azure e Trello devolvem texto para leitura humana, mas as APIs por trás devolvem JSON. Em vez de a Lida interpretar esse texto, as skills ganham um modo que devolve o JSON do contrato. No Trello, a prioridade pode vir em texto livre dentro da descrição e precisa ser mapeada pela skill.
- **Tarefas em paralelo.** Várias tarefas podem estar em `doing` ao mesmo tempo, e esse é o objetivo da Lida. O `/pegar` não pausa as outras. Entra o `lida switch <id>`, e o `lida list --status doing` passa a ser o painel do `/bom-dia` e do `/fim-do-dia`. De quebra, o log de início e retomada com horário pode alimentar um fechamento de horas.

Achados que mudam o plano:

- **Os estados variam por projeto.** Cada processo do Azure tem os seus (`Active`/`Resolved` em um, `In Progress`/`Ready For Testing` em outro). Ficam no `on_start` e `on_done` do config.
- **A prioridade do Azure já vai de 1 a 4**, sem conversão. No Trello, mapear `HIGH/MEDIUM/LOW` ou labels.
- **Escrita na origem precisa de permissão própria.** Ferramentas de leitura costumam usar tokens só de leitura. O `start` e o `done` precisam de um token com escrita, guardado à parte.
- **Dados de cliente no `~/lida`.** Itens de trabalho podem trazer dados de clientes e dados pessoais de quem abriu o ticket. Regra: o `~/lida` é um git só local, sem remote, e o `lida import` guarda título, link e um resumo, sem copiar dados pessoais da descrição.
- **Aprovação antes de codar.** Em algumas fontes, um item que é mudança de produto precisa de aprovação do PO antes de começar. A fonte pode marcar a tarefa como `blocked` com o motivo "aguardando aprovação".

## Por que Node (decidido em 2026-12-17)

A CLI fica em TypeScript rodando no Node 22.18+, que executa `.ts` direto, sem etapa de build. Alternativas avaliadas:

- **Shell:** descartado para a CLI. Editar frontmatter YAML com `sed`, gerar JSON com `jq`, deduplicar no `import` e orquestrar worktrees em vários repos quebra em silêncio com um título contendo `:` ou aspas, e é difícil de testar. Serve bem para fontes escritas como executável, que são finas (um `curl` e um formato). Nos projetos semelhantes, só o gerenciador de worktree (`gtr`) é em shell; nenhum que guarda estado de tarefa é.
- **Rust:** binário único, tipos fortes e bom para aprender. Mas é mais lento de escrever justo enquanto o formato ainda muda, e o YAML em Rust está sem dono (o `serde_yaml` foi descontinuado). A velocidade não pesa: a CLI em Node leva cerca de 70 ms por chamada.
- **Go:** é a melhor opção se um dia o projeto for compilado. Gera binário único, compila rápido, tem YAML maduro e a curva de aprendizado é menor que a do Rust. É a escolha mais comum entre os rastreadores de tarefas em git (dstask, beads, claude-squad).

Por que o Node vence aqui:

1. **O Node já está no fluxo.** Os scripts de integração com as fontes que o autor já usa são em Node. Trocar a CLI de linguagem não tira o Node da máquina.
2. **Outros projetos do autor já rodam em Node.** Fica um runtime só para manter e o mesmo jeito de trabalhar.
3. **É mais rápido de iterar** enquanto o formato muda.
4. **A troca fica barata.** As rotinas só enxergam o contrato da CLI (comandos mais `--json`), e os testes servem de especificação para reescrever em outra linguagem se for preciso.

Fragilidades conhecidas e como resolver:

- **Exige Node 22.18 ou mais**, por causa da execução direta de `.ts`. Num Node 20 a CLI não sobe. Resolver fixando a versão do Node (por exemplo no Nix) ou com o build abaixo.
- **Depende do `npm install`** para a biblioteca `yaml`.
- **Saída para as duas, se incomodar: compilar com Bun.** O `bun build --compile` gera um executável único por plataforma, com o runtime embutido, sem precisar de Node nem de `node_modules` na máquina. É o que o Backlog.md faz: o `package.json` dele aponta um pacote por plataforma (`backlog.md-linux-x64`, `-darwin-arm64`, `-windows-x64`...) e o `scripts/build.ts` gera cada binário com o Bun. Para a Lida seria um script `build` e, no máximo, cuidar das APIs do Node que o Bun ainda não cobre (a Lida só usa `fs`, `child_process` e `util.parseArgs`). O código não muda. ([#9](https://github.com/r3ch1/lida/issues/9))

## Projetos semelhantes (referência)

A Lida é própria de propósito: o núcleo é simples, e é mais fácil fazer algo do jeito que o autor trabalha do que se adaptar ao fluxo de outra pessoa. Nenhum dos projetos abaixo junta multi-repo, uma worktree por tarefa, fontes plugáveis por contrato e independência de agente. Ficam como fonte de ideias. Linguagens conferidas na API do GitHub em 2026-12-17.

| Projeto | Linguagem | O que é | O que vale olhar |
| --- | --- | --- | --- |
| [Backlog.md](https://github.com/MrLesk/Backlog.md) | TypeScript 97% | Tarefas em markdown num repo git, CLI, kanban no terminal e na web, MCP para agentes. O mais parecido com a Lida | Build com Bun em binário por plataforma; formato dos arquivos de tarefa; como instrui vários agentes a usar a CLI (MCP e arquivos de instrução) |
| [claude-task-master](https://github.com/eyaltoledano/claude-task-master) | JavaScript 52%, TypeScript 44% | Gerenciador de tarefas para agentes, quebra um PRD em tarefas | Quebra de tarefa em subtarefas e dependências (útil para o `--parent`) |
| [dstask](https://github.com/naggie/dstask) | Go 94% | Tarefas pessoais no terminal, guardadas em git, nota markdown por tarefa | Sync, undo e resolução de conflito via git; uso pessoal, uma pessoa só, como a Lida |
| [beads](https://github.com/gastownhall/beads) (`bd`, antes `steveyegge/beads`) | Go | Rastreador de tarefas em git para agentes, "memória" entre sessões | Comando de "trabalho pronto para pegar" (sem bloqueio); instrução no arquivo do agente (`CLAUDE.md`, `AGENTS.md`) para ele usar a CLI. **Alerta:** começou leve e virou plataforma (hoje só usa Dolt), exatamente o risco de escopo deste plano |
| [claude-squad](https://github.com/smtg-ai/claude-squad) | Go 90% | Vários agentes de código em paralelo (Claude Code, Codex, OpenCode, Amp), cada um no seu espaço | Como organiza sessões paralelas de agentes diferentes (útil para o `lida switch`) |
| [Worktrunk](https://github.com/ofek/worktrunk) | Rust 100% | Gerenciador de worktrees para rodar agentes em paralelo (`wt switch -c -x claude`) | Criar worktree e já abrir o agente nela num comando só |
| [Vibe Kanban](https://github.com/BloopAI/vibe-kanban) | Rust 51%, TypeScript 45% | Kanban web para orquestrar agentes. Um fork diz que o projeto está sendo descontinuado (não confirmado) | O que **não** fazer no MVP: interface web |
| [gtr](https://github.com/coderabbitai/git-worktree-runner) | Shell 99% | Gerenciador de worktrees da CodeRabbit, com hooks de ciclo de vida e `.gtrconfig` | Hooks ao criar worktree (copiar `.env`, instalar dependências), parecido com a cópia de arquivos ignorados do `lida start` |
| [git-worktree-manager](https://docs.rs/crate/git-worktree-manager/0.1.3/source/README.md) (`gw`) | Rust | Slash command `/gw` no Claude Code que manda uma tarefa para uma worktree e sessão novas | Integração por slash command, como as rotinas |

O padrão geral: quem prioriza iterar rápido e integrar com agentes usa TypeScript; quem prioriza distribuir binário usa Go; o Rust aparece mais nas ferramentas de worktree e nas que têm interface.

## Riscos

| Risco | Mitigação |
| --- | --- |
| A saída de uma fonte (principalmente skill, que passa por um modelo) varia de um dia para outro | Contrato JSON validado por schema dentro do `lida import`, que rejeita o que não bater e diz o porquê |
| Dado sensível vazando da fonte para o `~/lida` | O schema só aceita os campos do contrato; a skill manda um resumo, não a descrição inteira |
| Status local e status na origem se desencontram | A origem manda no status. O `/bom-dia` mostra a divergência e pergunta qual vale |
| Comentário enviado errado para o cliente | Toda escrita na origem, exceto o `start`, passa por confirmação com o texto visível |
| Rotinas presas a um agente | Rotinas em texto simples, versionadas no repo, que só usam a CLI e as fontes do config. Testar em pelo menos dois agentes |
| Worktrees esquecidas ocupando disco | `/fim-do-dia` sugere `lida clean` e o `lida list --stale` mostra as antigas ([#8](https://github.com/r3ch1/lida/issues/8)) |
| Escopo crescer até virar uma plataforma | Nada de interface fora do MVP. Cada fase precisa estar em uso antes de começar a seguinte |
