# Monitoramento local da Bambu Lab P2S e A1 Mini

O ERP acompanha a impressão pela rede local e mantém o uso normal do Bambu Handy e do Bambu Studio. O conector lê relatórios MQTT e o projeto atual via FTPS. Não envia arquivos, não inicia, pausa ou cancela impressões e não muda temperaturas.

## Bambu Cloud (opcional)

1. Entre no ERP como administrador pelo computador do servidor em `localhost` ou por HTTPS. Abra **Impressoras → Monitoramento Bambu Lab → Conectar Bambu Cloud**.
2. Use o e-mail da conta global da Bambu que recebe as impressões. Escolha o envio de código por e-mail ou a entrada com senha. Se solicitado, informe o código do autenticador no próprio ERP.
3. Durante uma impressão enviada pela nuvem, confira a prévia e, quando informado, o peso estimado em **Impressoras**. O ERP consulta as tarefas recentes da conta e exige que o número de série e o identificador da tarefa correspondam ao relatório local. Quando a mesa é informada, o ERP confere esse número também. A capa é uma imagem estática. Os sensores e o progresso continuam usando a rede local.
4. **Histórico** mostra até 20 prévias recebidas por empresa, inclusive para os demais usuários da empresa. Não há importação em massa dos trabalhos antigos. Trocar ou desconectar a conta apaga a sessão e as prévias da nuvem do banco ativo. Os backups anteriores podem conter esses dados.

O servidor guarda o token cifrado com a chave local da integração Bambu. Não grava senhas, códigos ou links temporários. Reconecte a conta quando a sessão expirar. O conector usa uma interface não oficial da Bambu Cloud que pode mudar ou recusar acessos. Referência de compatibilidade [ha-bambulab](https://github.com/greghesp/ha-bambulab/blob/main/custom_components/bambu_lab/pybambu/bambu_cloud.py).

## Prévia automática pela rede local

Com a impressora cadastrada e uma impressão ativa, abra **Visão geral**, **Produção** ou **Impressoras**. A prévia funciona sem pedido, lote ou anexo. O servidor tenta ler o 3MF correspondente ao nome informado pela impressora na raiz, em `/cache` ou em `/model` pelo FTPS local na porta 990. O código de acesso é o mesmo do monitor. A leitura depende de o firmware permitir FTPS com certificado válido, canal de dados protegido e acesso ao arquivo.

O ERP procura a imagem da mesa indicada em `Metadata/plate_N.gcode`. Se o número não vier no relatório, só usa a imagem quando houver uma única mesa com prévia. Uma mesa escolhida manualmente em **Vincular plate** tem prioridade. Para voltar ao modo automático, selecione **Usar prévia automática**.

O limite para a transferência automática é de 96 MiB por projeto, com até duas leituras simultâneas. O servidor processa o 3MF em memória e guarda só a miniatura para a execução atual. A imagem fica indisponível se faltar uma leitura recente, se a impressão encerrar ou quando mudar a execução. Também é possível anexar um projeto manualmente se o arquivo não estiver disponível na impressora.

Referências de compatibilidade do [cliente Bambu do Home Assistant](https://github.com/greghesp/ha-bambulab/blob/main/custom_components/bambu_lab/pybambu/bambu_client.py) e da [identificação do projeto em impressão](https://github.com/greghesp/ha-bambulab/blob/main/custom_components/bambu_lab/pybambu/models.py).

## Configurar no computador do ERP

1. Atualize o ERP, execute `npm ci`, `npm run build` e inicie com `npm start -- -p 3002`.
2. Mantenha o PC e a P2S na mesma rede, com acesso entre os dispositivos. Redes de convidados podem bloquear essa comunicação.
3. Consulte o **IPv4 local**, o **número de série** e o **código de acesso local de 8 caracteres** nas configurações da P2S/Bambu Studio. O número de série não é o nome `3DP-...`. Não use a senha da conta Bambu.
4. Entre como administrador no ERP e abra **Impressoras → Conectar impressora**. Selecione o cadastro da P2S e preencha os três dados. O mesmo painel aparece em Produção.
5. Salve. “Configuração salva” confirma somente o cadastro. Aguarde **Ao vivo** e confira o progresso e as temperaturas com a tela da impressora. Esse é o teste da conexão real.

Não ative LAN Only ou modo desenvolvedor para tentar contornar um erro. A opção LAN Only interrompe o Bambu Handy. O acesso de leitura depende do firmware e das permissões que a P2S disponibiliza; se houver recusa, registre a mensagem do painel e a versão do firmware para diagnosticar mantendo a conexão atual. Não faça downgrade para esta integração.

O conector usa MQTT/TLS na porta 8883 com autenticação local, validação dos certificados públicos Bambu e identidade do número de série. O TLS está limitado à versão 1.2 para compatibilidade com a P2S. Não há opção para ignorar a validação de certificado nem necessidade de abrir portas do roteador para a internet.

## Dados e atualização

- Estado da impressão, progresso, tempo restante, camada, arquivo e temperaturas do bico, mesa e câmara, quando informados pelo firmware.
- Campos não recebidos aparecem como `—`; zeros enviados pela máquina são preservados.
- O navegador consulta o ERP a cada 5 segundos enquanto a página está visível. O servidor mantém a assinatura MQTT e tenta reconectar a cada 15 segundos em falhas de rede.
- Após 90 segundos sem relatório novo, os dados deixam de ser identificados como atuais. Mensagens MQTT retidas não são usadas como prova de uma impressão atual.
- Sem acesso ao painel por dois minutos, a conexão pode ser encerrada para economizar recursos e é aberta novamente ao retornar. O PC e o servidor do ERP precisam estar ligados.
- Sem uma conta Bambu conectada, o ERP usa apenas a rede local. Se a nuvem não fornecer a imagem, ele tenta o 3MF da impressora. Na P2S, habilite **Store Sent Files on External Storage** em **Print Options** para os próximos envios e mantenha o pendrive conectado. Nenhuma das integrações envia comandos de controle.

## Vincular ao pedido e à plate

1. Em **Produção → Lotes e plates**, organize o pedido por plate/lote. Para dividir um pedido entre P2S e A1 mini, use lotes separados.
2. Com dados atuais e uma impressão ativa, clique em **Vincular plate** no monitoramento.
3. Selecione um lote ativo atribuído à mesma impressora (ou ainda sem máquina) e identifique a plate/execução, por exemplo `Tampas · Plate 2 · Execução 1`.

O vínculo é explícito. Cada nova impressão exige confirmação. Após reconexão ou reinício do servidor, o ERP retoma o acompanhamento se a impressora ainda informar o mesmo identificador de tarefa da nuvem. Sem esse identificador, confirme o vínculo de novo.

### Imagem e progresso no Kanban

Em **Produção → Pedidos**, atribua a impressora ao pedido aprovado e coloque-o em **Imprimindo**. Quando houver uma execução ao vivo sem vínculo, clique em **Vincular impressão** no cartão. Confira o nome do arquivo e confirme. O botão dispensa a criação de lote. O vínculo por plate também alimenta o cartão. A porcentagem e o tempo restante aparecem enquanto houver leitura atual da execução vinculada.

A migração 39 preserva os vínculos existentes e permite guardar a miniatura PNG no pedido. Mantenha o painel aberto até a imagem aparecer. O ERP guarda a cópia na primeira leitura com prévia disponível ou ao confirmar uma plate manual. A imagem mais recente do pedido permanece em Acabamento e Finalizado, inclusive após a limpeza do histórico da nuvem ou a exclusão do arquivo original. Na ausência de imagem própria, o cartão tenta o 3MF cadastrado e depois a última capa da mesma empresa, produto e versão. Sem cadastro de produto, a imagem fica restrita ao pedido.

Terminar uma plate não conclui o pedido. A conclusão, as peças aprovadas, os consumos reais, os custos e o estoque continuam pelo fluxo de conferência existente. O monitor não incrementa quantidades nem executa baixas.

## Foto do produto montado

Em **Pedido → Arquivos de produção**, envie uma imagem PNG, JPG ou WebP de até 25 MB e 48 megapixels. Use um nome diferente do projeto 3MF, como `Capa do suporte montado`, para manter os dois arquivos ativos. Clique em **Usar como capa** ao lado da imagem.

A foto tem prioridade sobre as prévias automáticas nos detalhes, na lista de pedidos e no Kanban. Ela preserva as cores e a transparência mesmo quando o pedido usa vários filamentos. A escolha vale apenas para esse pedido e para a versão selecionada da imagem.

Administradores e operadores podem escolher outra imagem ou clicar em **Voltar à prévia automática** sem excluir o arquivo. Excluir a imagem também restaura a prévia automática de todos os pedidos que a utilizavam. As mesas do 3MF continuam disponíveis e o monitor da impressora não muda.

## Cor da prévia no pedido

O pedido simula a cor do filamento com a mesma paleta do estoque. Para especificar um tom, inclua o código hexadecimal no campo **Cor** do filamento, por exemplo `Azul #2463EB`. Sem uma cor reconhecida, o ERP mantém a prévia original.

Se houver várias cores disponíveis, o pedido e o cartão em **Produção** exibem a de maior peso previsto. O cartão aplica a mesma cor à prévia do 3MF e às capas salvas pela impressora. A simulação aplica uma cor por vez à imagem inteira e preserva a transparência.

Em **Cor da prévia**, escolha outra cor ou **Original do projeto** para comparar dentro do pedido. Essa escolha temporária não altera o cartão de Produção, o arquivo nem a imagem no monitor da impressora.

## Escolher uma imagem manualmente (opcional)

1. Em **Pedido → Arquivos de produção**, a versão atual de cada `.3mf` mostra automaticamente a primeira mesa disponível. Se houver várias, use **Plate do arquivo** para ver as outras. Para versões antigas, abra **Ver prévia desta versão**.
2. Ao usar **Vincular plate**, selecione o lote e o arquivo. O ERP oferece os projetos ativos desse pedido ou da mesma versão técnica do produto.
3. Confira a imagem antes de salvar. Quando a impressora informa um caminho como `Metadata/plate_2.gcode`, o ERP sugere a plate de mesmo número. Se não informar o número e houver várias miniaturas, escolha a plate manualmente. É possível manter o vínculo sem imagem.
4. O monitor em **Visão geral**, **Produção** e **Impressoras** mostra a prévia enquanto o vínculo e a leitura estão atuais. Para corrigir a escolha, use **Vincular plate** novamente. Enviar uma versão nova não substitui a imagem em uso. Excluir o arquivo remove a prévia.

A imagem é uma miniatura estática do projeto. O progresso e as temperaturas continuam vindo da impressora. O vínculo de uma mesa usa apenas `Metadata/plate_N.png` ou `Metadata/plate_N_small.png` do arquivo anexado.

Se o arquivo não tiver miniaturas de mesas, o ERP usa `Metadata/thumbnail.png` como capa ou gera uma vista em laranja a partir das malhas locais de `3D/3dmodel.model`. Essa cor é ilustrativa. A capa geral não identifica a mesa em impressão. Cada imagem ou modelo lido para a prévia pode ter até 4 MiB descompactados e a imagem final tem até 600 × 600 px. Modelos complexos ou com peças externas podem ficar sem prévia. O arquivo continua disponível para download.

A migração 37 guarda no vínculo o ID da versão do arquivo e o número da plate, ambos opcionais. Vínculos antigos continuam sem prévia até serem confirmados novamente.

## Credenciais e restauração

Somente administradores configuram/desativam conexões. Administradores e operadores vinculam plates; visualizadores acompanham os dados. Todas as consultas e alterações do conector usam a empresa da sessão autenticada.

O código de acesso é cifrado no SQLite com AES-256-GCM e uma chave aleatória mantida em `segredos-locais/bambu.key`, ao lado do banco configurado. A chave não é enviada ao navegador nem versionada. A auditoria não inclui código, senha ou payload MQTT. Ao editar a conexão, o campo do código fica vazio; deixá-lo vazio mantém o código anterior se o número de série for o mesmo.

O backup SQLite não contém a chave local. Ao restaurar em outro computador sem essa pasta, informe novamente o código de acesso no painel. Pedidos e estoque não dependem dessa chave. A migração 34 usa o mecanismo existente de snapshot e validação de backup antes de modificar um banco já existente.

## Referências de compatibilidade

- Bambu Lab: [operações de monitoramento e autorização](https://blog.bambulab.com/firmware-update-introducing-new-authorization-control-system-2/).
- Bambu Lab: [rede local e Bambu Handy](https://cdn1.bambulab.com/trust-center/file/bambulab-security-whitepaper-en.pdf).
- Projeto ha-bambulab: [configuração local e campos necessários](https://github.com/greghesp/ha-bambulab/blob/main/docs/setup.mdx).
- Campos do relatório P2S e certificados públicos conferidos com os artefatos de referência do [ha-bambulab](https://github.com/greghesp/ha-bambulab/tree/main/custom_components/bambu_lab/pybambu). O conector do ERP é independente e somente de leitura.

Os testes automatizados usam transporte simulado e bancos descartáveis. A confirmação em cada impressora depende do firmware e da rede local.
