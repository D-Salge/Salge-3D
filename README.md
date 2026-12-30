# Salge 3D ERP

ERP local para a operação da Salge 3D, construído com Next.js e SQLite.

## Módulos

- Dashboard com faturamento, lucro, margem, pendências e alertas de estoque.
- Busca global por pedido, cliente, produto, filamento e insumo pelo botão no cabeçalho.
- Orçamentos com validade, PDF, aprovação e conversão para produção.
- Orçamentos com cálculo tradicional ou composição técnica por várias plates do fatiador.
- Produção em Kanban, planejamento por impressora, produção antecipada e estoque de produtos acabados.
- Prioridade e ordem manual da fila, com distribuição automática dos pedidos sem impressora.
- Planejamento que respeita bloqueios de máquina e intervalos de preparação entre impressões.
- Custos estimados e consumo real de filamentos e insumos.
- Histórico de movimentações com baixa e estorno automáticos.
- Clientes, filamentos, insumos e equipamentos.
- Contas a receber, pagamentos parciais, despesas e fluxo de capital.
- Detalhe do pedido com arquivos reais de produção, versionamento e histórico de alterações.
- Checklists reutilizáveis de produção e qualidade por produto.
- Comparação automática entre custos, tempo e materiais previstos e realizados.
- Perfil versionado de impressão por produto, com impressora, bico, camada e capacidade por placa.
- Versão técnica fixada no pedido, com histórico restaurável sem alterar vendas antigas.
- Geração automática de lotes/placas e indicadores reais de desempenho do produto.
- Portal do cliente limitado a dados comerciais e logísticos, sem expor gramagem ou insumos internos.
- PDF comercial separado da ordem interna de produção com materiais, arquivos e checklist.
- Backup SQLite e exportação CSV.
- Parcelas com vencimentos individuais, caixa versus competência e despesas pendentes.
- Controle de rolos/lotes de filamento, perdas e consumo FIFO por pedido.
- Monitoramento local Bambu (P2S): estado, progresso, temperaturas e vínculo explícito por plate, mantendo a conferência e as baixas manuais do ERP. [Configuração e limites](docs/monitoramento-bambu.md).
- Restauração validada de backup e trilha de auditoria.
- Importação validada da planilha Salge 3D, com prévia, backup e reconciliação de saldos.

O fluxo de fabricação antecipada, custo real, reservas e venda de produtos prontos está documentado em [docs/producao-estoque.md](docs/producao-estoque.md).
- Controle fiscal do MEI com vendas, serviços, receitas externas, DAS, relatório mensal e DASN.
- WhatsApp Cloud API opcional com templates aprovados, webhook assinado e estados de entrega/leitura.
- Backup externo opcional para pasta sincronizada, com conferência SHA-256.
- Diagnóstico de segurança e prontidão para uma implantação em rede.
- Sessão renovada durante o uso e exportações isoladas pela empresa autenticada.

## Primeiros passos no painel

Em **Visão Geral**, abra **Primeiros passos**. Depois de concluir as etapas, os mesmos atalhos ficam disponíveis em **Materiais, precificação e peças**. Todos os planos têm acesso, conforme as permissões do usuário.

1. **Materiais**. Descreva a compra, de preferência com um filamento por linha. Por exemplo, “2 rolos de PLA preto da 3DFila, de 1 kg cada, a R$ 90 por rolo”. Confira as sugestões, desmarque o que quiser ignorar e confirme. Material, marca, cor e peso por rolo identificam um cadastro existente. A quantidade soma ao saldo e o preço informado passa a ser o preço de referência. Para preencher custos sem dar entrada em estoque, use zero rolos no cadastro existente. A entrada não gera lançamento financeiro.
2. **Precificação**. O administrador confere energia, potência, custo da máquina e hora de trabalho. O resumo calcula o custo de uma hora de máquina com energia. As demais opções continuam em Configurações.
3. **Peças**. Escolha até 30 arquivos G-code ou 3MF fatiados (até 96 MB por 3MF). O leitor busca tempo e gramas por filamento nos comentários do G-code ou no resumo de fatiamento do Bambu Studio. Projetos sem esses dados precisam ser fatiados e exportados novamente. Confira os materiais de cada cor. Cada arquivo gera uma ficha com os totais de todas as placas, sem consumir estoque. O arquivo original permanece no dispositivo. O preço base fica em zero até ser definido.

Para usar **Preencher com IA**, o servidor do ERP precisa do Ollama em `127.0.0.1:11434` com o modelo local `qwen2.5:7b`. A variável de ambiente `SALGE_OLLAMA_MODEL` permite escolher outro modelo local com saída JSON estruturada. Só o texto digitado é enviado ao Ollama. O preenchimento manual funciona sem o serviço.

## Vários modelos no mesmo pedido

Em **Novo orçamento**, marque **Vender como kit** e deixe **Quantidade de kits** em 1 para uma única encomenda. Em **Preço por peça**, digite o primeiro modelo e use **Adicionar peça** para os demais. Também é possível colar uma lista de nomes no primeiro campo, um por linha. O ERP soma os subtotais e aplica desconto e frete uma vez ao pedido. Para combinar um único valor sem mostrar preços individuais, selecione **Preço fechado**.

Com **Preço por peça** e impressão **Por peça**, o ERP sugere o valor de cada modelo conforme o tempo de máquina, a energia, os filamentos, as perdas e a parcela dos custos comuns. A sugestão do kit já inclui o fator de venda, as taxas e o mínimo B2B quando aplicável. O ERP distribui os centavos entre os modelos. Quando há várias unidades iguais, o arredondamento unitário pode elevar um pouco a soma.

Digite um preço para fixá-lo só naquela linha. Apague o valor ou clique em **Usar automático** para recalcular. O orçamento guarda os valores aplicados ao salvar. Ao reabrir ou duplicar, os preços ficam fixos até você escolher recalculá-los. Nos modos de impressão conjunta ou por placas, informe os preços individuais ou use **Preço fechado** para calcular o conjunto.

Para oito charms diferentes, use oito linhas de uma peça cada. Em **Tempo e filamentos**, escolha como vai imprimir a encomenda.

- **Por peça** — informe horas, minutos e gramas de uma unidade de cada modelo. Use **Outra cor** para incluir mais filamentos. O ERP multiplica pela quantidade do modelo e pelo número de kits. A estimativa por peça divide custos comuns, frete e desconto igualmente entre as peças. O lucro individual aparece quando há preço por peça.
- **Todos juntos** — em **Impressão conjunta**, informe o tempo da mesa e os gramas totais de cada filamento para o pedido inteiro. Se mudar o número de kits, confira os novos totais no fatiador.
- **Cálculo por plates** — detalhe várias placas do fatiador com suas respectivas repetições ou capacidades.

Só a opção selecionada entra no cálculo e é salva. A ordem interna mostra os dados de produção. O portal e o PDF da cliente mostram apenas os dados comerciais. A lista de modelos não reserva produtos individuais do estoque.

**Importação de 3MF no orçamento.** Você pode preencher os campos à mão, importar até 30 arquivos de uma vez ou ajustar os valores após a leitura. Para trazer tempo e gramas, use arquivos fatiados. Projetos sem fatiamento podem fornecer nomes e imagens.

- **Cálculo tradicional** — use **Importar 3MF** em **Materiais e cores**. Selecione os arquivos da produção completa. Confira cada placa e ajuste os totais de tempo e filamento. A quantidade comercial atual não multiplica esses valores na importação. Ao abrir **Cálculo por plates** pela primeira vez, o ERP separa as placas se os totais ainda estiverem intactos.
- **Por peça** — com **Uma linha por placa** marcada, cada placa de um 3MF fatiado entra como um modelo com quantidade 1, imagem, duração e consumo próprios. O consumo inclui todos os objetos da placa. Mantenha a quantidade em 1 para contabilizar uma impressão da placa inteira. Desmarque a opção para somar as placas em um único modelo. Se já houver uma linha agrupada com o nome do arquivo, o ERP pede confirmação antes de substituí-la pelas placas.
- **Todos juntos** — use **Importar 3MF da mesa** para preencher os totais do pedido inteiro. Se já montou a lista de modelos, ela é preservada. Para importar apenas os nomes e as imagens do kit, use **Importar vários 3MF** na lista de modelos.
- **Cálculo por plates** — use **Importar 3MF das plates** para preencher as referências ou o botão de cada plate para atualizar apenas uma. Confira o número de peças físicas. O modo manual começa com uma repetição por placa. No automático, a capacidade comercial inicial é a quantidade do pedido. Para importar a parcial real, use uma placa fatiada com os mesmos filamentos da cheia.
- **Atender com estoque** — use **Importar 3MF para referência** para consultar o arquivo sem alterar o produto selecionado ou contabilizar a impressão novamente.

O leitor aceita 3MF fatiado de até 96 MB e G-code. Na separação por placa, mostra a duração original do fatiador e distribui o arredondamento em minutos entre as placas para preservar o total do arquivo, com mínimo de um minuto por linha. Confira os filamentos sugeridos e selecione os que ficaram em aberto.

**Miniaturas dos modelos.** Na separação, cada linha usa a prévia do número de placa correspondente. No modo agrupado, o ERP usa a primeira placa ou a capa disponível. Clique na imagem para ampliar. O ícone de imagem ao lado do nome permite extrair só a miniatura de um 3MF, inclusive sem fatiamento, sem alterar os demais dados. O navegador lê o arquivo localmente. Apenas as miniaturas associadas aos modelos do kit ficam salvas no pedido interno. As demais prévias servem para conferência durante a edição.

## Instalação

```bash
npm install
npm run db:init
npm run db:seed # opcional: dados de demonstração
npm run dev
```

Abra `http://localhost:3000`.

## Permanecer logado

Na tela de login, a opção **Permanecer logado neste dispositivo (30 dias)** vem marcada
por padrão. Quando ativada, a sessão usa um cookie `HttpOnly` persistente,
válido por 30 dias e renovado enquanto o ERP é utilizado. Assim, parar e
iniciar novamente o servidor com `make start` não exige novo login enquanto
o cookie e o registro da sessão ainda forem válidos no mesmo navegador e endereço.

Se a opção for desmarcada, a sessão mantém a duração original de 12 horas,
renovada durante o uso. **Sair** revoga a sessão no servidor e limpa os cookies
de autenticação. Em computadores compartilhados, desmarque a opção. Limpar
cookies, usar um perfil anônimo, mudar entre `localhost` e outro domínio,
ou trocar/restaurar o banco de dados pode exigir novo login. Não é necessário
alterar o Makefile nem executar migrações de banco para ativar esta opção.

## Atalhos com Makefile

O `Makefile` da raiz reúne atalhos para os scripts de `package.json`. Por exemplo,
`make dev` executa `npm run dev -- --port 3002`. Cada nome, como `dev` ou `build`,
é um alvo; as linhas abaixo dele são os comandos executados. Essas linhas devem
começar com uma tabulação (TAB), não com espaços. Os comandos npm continuam
disponíveis e são a fonte de verdade dos atalhos.

Em `prod: build`, o alvo `build` é uma dependência: precisa terminar antes da
receita de `prod`. A declaração `.PHONY` informa que esses nomes são tarefas,
para que um arquivo chamado `build`, por exemplo, não impeça sua execução.

Use Node.js `22.20.0`, npm e GNU Make. Dentro da pasta do projeto, execute
`make` ou `make help` para ver a ajuda:

| Comando | O que faz |
| --- | --- |
| `make install` | Instala as dependências do lockfile com `npm ci`. |
| `make dev` | Abre o servidor de desenvolvimento em `http://localhost:3002`. |
| `make build` | Gera o build de produção. |
| `make start` | Inicia o build existente em `http://localhost:3002`. |
| `make prod` | Executa o build e só inicia o servidor se ele terminar com sucesso. |
| `make test` | Executa `npm test`. |
| `make lint` | Executa `npm run lint`. |
| `make typecheck` | Executa `npm run typecheck`. |
| `make ci` | Executa toda a verificação de CI com banco descartável. |

Exemplo de uso depois de baixar uma atualização com `git pull`:

```bash
make install
make prod
```

Para trabalhar no código, use `make dev` no lugar de `make prod`. Escolha uma
porta diferente com `make dev PORT=3000` ou `make prod PORT=3000`. Encerre o
servidor com `Ctrl+C` antes de executar novamente instalação, build ou CI.
`make ci`, assim como `npm run ci`, remove `.next` ao terminar; use `make prod`
para gerar o build novamente e abrir o ERP depois da verificação.

No Windows, o Makefile usa `npm.cmd` automaticamente para funcionar também
quando o PowerShell bloqueia `npm.ps1`. A instalação do GNU Make é separada da
instalação do Node.js. Depois de instalar, abra um novo terminal e confira
`make --version`. Também é possível escolher o executável explicitamente, por
exemplo `make dev NPM=npm.cmd`.

Uma opção de instalação no PowerShell, usando o pacote do
[catálogo oficial do WinGet](https://github.com/microsoft/winget-pkgs/tree/master/manifests/e/ezwinports/make):

```powershell
winget install --id ezwinports.make --exact --source winget
```

## Atualização de uma instalação existente

As migrações também são aplicadas automaticamente quando o ERP abre, mas é recomendado executá-las explicitamente após atualizar o código:

```bash
npm install
npm run db:migrate
npm test
npm run lint
npm run typecheck
npm run build
```

Antes de alterar um banco existente com migrações pendentes, tanto a aplicação
quanto `db:init`, `db:migrate` e `db:restore` criam um snapshot SQLite consistente.
O snapshot inclui dados confirmados que ainda estejam no WAL, é aberto novamente
e passa por `integrity_check` antes que a primeira migração seja executada. O
caminho validado é exibido no terminal. Se o backup ou sua validação falhar, a
migração é cancelada sem alterações de esquema ou dados.

Os backups pré-migração ficam na pasta `backups` ao lado do banco efetivamente
configurado, com nomes como
`antes-migracao-v27-para-v28-<data>.sqlite`. Bancos novos e bancos já atualizados
não geram esse backup. Processos concorrentes são serializados pelo lock de
escrita do próprio SQLite e revalidam as pendências antes de criar a cópia.

O comando `db:migrate` preserva os registros existentes e respeita
`SALGE_DB_PATH`. Não use `db:reset` em um banco com dados reais.

## Integrações e hospedagem

Abra **Configurações → Integrações e hospedagem** para verificar cada requisito. Os segredos ficam somente em `.env.local` ou nas variáveis protegidas do servidor.

```dotenv
APP_URL=https://seu-dominio.com
AUTH_COOKIE_SECURE=true
BACKUP_EXTERNAL_DIR=D:\OneDrive\Salge3D\Backups

WHATSAPP_GRAPH_VERSION=vXX.X
WHATSAPP_TEST_MODE=true
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_VERIFY_TOKEN=
META_APP_SECRET=
WHATSAPP_TEMPLATE_LANGUAGE=pt_BR
WHATSAPP_TEMPLATE_ORCAMENTO=salge_orcamento
WHATSAPP_TEMPLATE_FOLLOWUP=salge_followup
WHATSAPP_TEMPLATE_COBRANCA=salge_cobranca
WHATSAPP_TEMPLATE_PRODUCAO=salge_producao
WHATSAPP_TEMPLATE_PRONTO=salge_pronto
WHATSAPP_TEMPLATE_POS_VENDA=salge_pos_venda
```

Cada template do WhatsApp deve ser aprovado na Meta e conter uma variável de corpo (`{{1}}`), preenchida com a mensagem revisada no ERP. Configure o webhook público em `https://seu-dominio.com/api/webhooks/whatsapp`.

Durante a homologação com o número de teste da Meta, mantenha `WHATSAPP_TEST_MODE=true`. Nesse modo o ERP envia o template padrão `hello_world` em `en_US`, sem o texto editado. Depois de cadastrar o número real e aprovar os seis templates, remova a variável (ou use `false`) para liberar as mensagens personalizadas.

O SQLite atende vários usuários conectados à mesma instância do Salge 3D, mas a hospedagem deve manter **uma única instância do servidor** e um **disco persistente**. Antes de escalar horizontalmente, migre o banco para PostgreSQL.

## Fiscal e MEI

Abra **Financeiro → Fiscal e MEI**. Os recebimentos registrados no ERP entram automaticamente no relatório; receitas do mesmo CNPJ que ocorrerem fora do ERP, como trabalho PJ, devem ser lançadas em **Receita fora do ERP**. A tela separa vendas de serviços, acompanha o limite anual configurável e exporta CSV.

O módulo é gerencial: pagamento do DAS, emissão de notas e entrega da DASN-SIMEI continuam nos portais oficiais.

## Banco de dados

O arquivo local fica em `database/salge3d.sqlite` e não deve ser versionado. Antes de atualizações importantes, use **Configurações → Backup completo**.

Comandos disponíveis:

```bash
npm run db:init      # cria o banco se necessário
npm run db:migrate   # aplica migrações pendentes
npm run db:seed      # insere dados de demonstração sem duplicar cadastros
npm run db:clear     # limpa dados operacionais conforme o script
npm run db:reset     # apaga e recria o banco (destrutivo)
npm run db:restore -- "C:\\caminho\\backup.sqlite" # restaura com validação e cópia de segurança
```

Para restaurar, pare o `npm run dev`. O comando valida a integridade do arquivo,
preserva automaticamente o banco atual na pasta `backups` ao lado do banco
configurado e aplica as migrações pendentes. Para recuperar o estado anterior a
uma migração problemática, pare todos os processos do ERP, volte para uma versão
do código compatível com a versão indicada no nome do backup e execute:

```bash
npm run db:restore -- "caminho/para/antes-migracao-vX-para-vY-data.sqlite"
```

Quando a instalação usa um caminho personalizado, mantenha o mesmo
`SALGE_DB_PATH` também na restauração. Backups pré-migração são locais, não entram
na retenção automática nem são enviados ao destino externo; copie ou remova esses
arquivos conforme a política da instalação depois de validar a atualização.

## Orçamentos por plates

Na calculadora de orçamento, escolha **Cálculo por plates** quando o produto
comercial for composto por várias execuções físicas. Cada plate guarda nome,
quantidade de peças naquela plate, repetições, tempo por execução e consumo de
um ou mais filamentos. A quantidade comercial continua sendo informada à parte:
um kit de pote e tampa com 23 unidades comerciais pode ter uma plate de 23 potes
e outra de 23 tampas sem virar 46 produtos.

O ERP soma tempo e gramagem de cada plate multiplicados apenas pelas respectivas
repetições, agrupa o mesmo filamento e entrega esses totais à fórmula e ao fluxo
de estoque já existentes. Ao mudar a quantidade comercial nesse modo, os dados
do fatiador são preservados e o orçamento só pode ser salvo depois da confirmação
explícita de que as plates foram revisadas. Na composição manual, plates parciais
devem receber seus tempos e consumos reais; o sistema não presume proporcionalidade.

Como alternativa explícita, **Automático por quantidade** trata cada plate como
uma referência cheia: peças físicas, capacidade em unidades comerciais, tempo e
filamentos por execução. A partir da quantidade comercial, o ERP calcula as
execuções cheias e, somente quando há restante, uma plate parcial. Essa parcial é
identificada como estimativa proporcional e pode ser substituída pelos valores
reais do fatiador sem alterar a referência cheia. Se quantidade ou referência
mudarem de forma incompatível, a substituição é removida e a estimativa é
recalculada com aviso no formulário.

A troca do dimensionamento automático para o manual exige confirmação e reabre
a revisão das repetições, porque uma referência cheia não representa sozinha a
produção total. A alternância preserva as referências e os valores reais das
parciais. Durante a edição de uma parcial real, campos vazios ou zerados exibem
a validação sem fechar o editor; o salvamento fica bloqueado e a opção de voltar
à estimativa permanece disponível.

O tempo proporcional é calculado a partir da referência em segundos, arredondado
uma única vez ao segundo mais próximo e limitado a pelo menos um segundo quando
positivo. Gramagens proporcionais não sofrem arredondamento intermediário; a
interface apenas limita a quantidade de casas exibidas. Insumos usam a quantidade
em que foram informados como referência, evitando escalonamento acumulado em
alterações sucessivas.

O detalhamento aparece somente nas telas internas. O portal e os documentos
comerciais continuam sem gramagens e custos. Nesta versão, plates não criam
automaticamente componentes, unidades produzidas, entregas ou lotes de produção.

## Importar a planilha

Abra **Configurações → Importar planilha**, selecione o arquivo `.xlsx`, revise a prévia e confirme. O ERP:

- valida abas, cabeçalhos, IDs, referências, datas, valores e saldos;
- bloqueia o mesmo arquivo e IDs externos já importados;
- exige confirmação para mesclar com uma base que já contém dados;
- cria um backup automático e grava tudo em uma única transação;
- preserva o XLSX original e vincula cada linha ao registro criado.

O mapeamento completo e as regras de reconciliação estão em [`docs/importacao-planilha.md`](docs/importacao-planilha.md).

## Validação

O projeto usa Node.js `22.20.0`, fixado em `.nvmrc`. Essa versão atende ao
requisito do `better-sqlite3` (`>=22`), ao Next.js 16 e corresponde ao ambiente
em que o ERP é validado.

Para reproduzir localmente a mesma sequência da CI:

```bash
nvm use
npm ci
npm run ci
```

O comando `npm run ci` cria um diretório temporário exclusivo e, dentro dele, um
SQLite descartável. O verificador ignora qualquer `SALGE_DB_PATH` herdado e passa
explicitamente o caminho seguro aos processos filhos. Ele inicializa a base antes
do build, executa `npm test`, lint, typecheck e build em sequência e depois roda o
teste HTTP do portal e das ações de orçamento com outro banco e outro build. Os
processos e os recursos
temporários criados pela execução são encerrados ou removidos mesmo em caso de
falha. Nenhum banco da instalação é utilizado ou removido.

`npm run ci` também remove os artefatos `.next` antes, entre e depois dos builds.
Ele é um comando de verificação, não de atualização de uma instalação em uso. Para
iniciar o ERP com `npm start` depois dessa verificação, gere novamente o build com
`npm run build` usando a configuração apropriada da instalação.
