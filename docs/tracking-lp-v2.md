# Tracking da LP Lucri — entrega local

Revisão em 15/12/2026. Sem commit, push, deploy, alterações de GTM/GA4 ou
ativação de coletores. Nenhum contato foi cadastrado em serviço real.

## Arquivos

- `index.html`: respostas confirmadas, classificação anônima e recibo de lead.
- `obrigado.html`: consome o recibo antes do GTM e enriquece o evento `lead`
  existente. Não cria uma segunda conversão.
- `tests/tracking-v2.browser.mjs`: navegador com documentos, serviços e GTM
  simulados. O simulador representa a configuração proposta abaixo.
- `tests/tracking-v2-contract.py`: executa o coletor e agregador reais sobre
  os eventos anônimos capturados, sem acessar APIs ou gravar D1.
- `docs/trafego-quiz-step-answer.patch`: adaptação mínima do coletor,
  ainda não aplicada. Inclui a atualização da expectativa do teste existente.

Os demais arquivos rastreados foram preservados, incluindo `nao-lead.html`.
Os seis arquivos já modificados no início tinham diferenças de finais de
linha. Essas diferenças não foram revertidas nem incluídas em outro pacote.
Nos HTMLs editados foi mantido o CRLF existente. Para revisão, use:

```sh
git diff --ignore-space-at-eol -- index.html obrigado.html
git -c core.whitespace=cr-at-eol diff --check -- index.html obrigado.html
```

## Contrato exato

Todos os eventos novos usam somente os oito parâmetros abaixo. `null` significa
campo ainda não aplicável, e limpa o estado anterior do GTM. Não converter
`null` nas strings `null`, `undefined` ou `(not set)`.

| Parâmetro | Valores |
| --- | --- |
| `form_id` | `lucri_lp` |
| `form_version` | string `2` |
| `step_number` | inteiro de 1 a 6 |
| `step_name` | `nome`, `whatsapp`, `empresa`, `desafio`, `faturamento`, `investimento` |
| `revenue_band` | `null`, `ate_30_mil`, `30_a_100_mil`, `100_a_300_mil`, `acima_300_mil` |
| `investment_answer` | `null`, `sim`, `nao`, `nao_aplicavel` |
| `lead_status` | `null`, `lead`, `nao_lead` |
| `qualification_reason` | `null`, `revenue_above_30k`, `investment_accepted`, `investment_declined` |

Nome, WhatsApp, empresa e a resposta textual sobre o desafio nunca são
adicionados ao tracking. Esses dados continuam somente nos payloads das
integrações comerciais já existentes. UTMs legados não foram modificados.

| Evento | Disparo | Tratamento |
| --- | --- | --- |
| `quiz_step_view` | Abertura/reabertura e avanços existentes | Preservado; visualização, não resposta |
| `quiz_step_answer` | Próximo/Enviar de uma pergunta validada | Novo evento GA4, sem conversão |
| `quiz_submit` | Após as integrações no ramo lead | Existente, enriquecido; não criar outra tag de conversão |
| `lead` | Script existente de `/obrigado` | Existente, enriquecido; não adicionar acionador de conversão |
| `generate_lead` | Tag GA4 existente em `/obrigado` | Preservar o único disparo e acrescentar parâmetros |
| `lp_nao_lead` | Confirmação de Não na pergunta 6, antes de navegar | GA4 de não lead; não é conversão |

No `quiz_step_view`, os quatro campos de qualificação são sempre `null`.
Nas respostas de 1 a 4 também são `null`, mesmo ao voltar de outra pergunta.
Não se coleta o conteúdo pessoal dessas respostas, apenas sua conclusão.

Na pergunta 5, selecionar a opção não dispara resposta. Ao confirmar:

- Até R$ 30 mil: `revenue_band=ate_30_mil`; os outros três campos continuam
  `null`. A pergunta 6 será exibida pela lógica comercial existente.
- Demais faixas: respectivo `revenue_band`, `investment_answer=nao_aplicavel`,
  `lead_status=lead`, `qualification_reason=revenue_above_30k`.

Na pergunta 6, confirmar registra `step_number=6`, `step_name=investimento`:

- Sim: `ate_30_mil`, `sim`, `lead`, `investment_accepted`.
- Não: `ate_30_mil`, `nao`, `nao_lead`, `investment_declined`.

O mesmo avanço confirmado não é contado novamente sem mudança do payload.
Uma resposta financeira alterada e confirmada é outro evento. Portanto os
números são contagens de eventos, não pessoas, envios únicos ou abandono.
As contagens de resposta e desfecho são independentes, como no contrato V2.

## Passagem para obrigado

Antes de navegar, o ramo lead grava `lucri_lp_qualification_v2` no
`sessionStorage`, contendo somente timestamp e os oito parâmetros fechados.
O obrigado consome o recibo uma vez, valida a classificação, o tempo máximo
de dez minutos e copia apenas a whitelist. A mensagem sem `event` entra no
dataLayer antes de `gtm.js`; assim a tag de conversão atual pode ler os campos.
O evento `lead` do rodapé continua existindo e recebe os mesmos parâmetros.

Não há parâmetros em URL, dados pessoais no recibo ou evento extra de lead.
Visita direta, recarregamento após consumo, recibo expirado, futuro ou
incompatível não recebem classificação V2. As conversões legadas baseadas
na página continuam com seu comportamento anterior, mas sem os filtros V2
esses acessos não podem alimentar o funil de respostas comprovadas.

Se o storage falhar, as integrações e o redirecionamento continuam. O desfecho
V2 ficará indisponível nesse caso; não se inventa uma classificação alternativa.

## Configuração completa necessária no GTM

Foi lido somente o contêiner público `GTM-WXTMJP2L`, versão publicada `12`,
na data da revisão. O destino GA4 existente é `G-6R3DCT436G`.
Os IDs abaixo são IDs internos das tags, não seus nomes na interface.
Reconciliar qualquer versão ou workspace posterior antes de publicar.

1. **Reutilizar o contêiner, a Google tag e a propriedade atuais.** Não criar
   outra configuração GA4, Pixel ou contêiner. Não alterar consentimento,
   Conversion Linker, OpenBridge, Google Ads, Meta ou Typeform.
2. **Variáveis de camada de dados, versão 2:** criar ou reutilizar uma para
   cada um dos oito parâmetros da tabela. O nome da variável deve ler
   exatamente a chave correspondente. Não usar valor padrão, variável DOM,
   campo de contato, user property ou configuração global compartilhada.
   O contêiner público já possui variáveis para as oito chaves.
3. **Visualização existente:** preservar tag `31`, evento `quiz_step_view`,
   seu acionador e seus parâmetros atuais de etapa. Não renomeá-la para
   resposta nem somá-la às respostas no coletor V2.
4. **Nova resposta GA4:** criar uma tag de evento no destino atual com nome
   exato `quiz_step_answer`. Acionador de Evento personalizado exato
   `quiz_step_answer`, sem regex ampla, com filtros `Page Hostname` igual a
   `lp.lucrifinancas.com.br`, `form_id=lucri_lp` e `form_version=2`.
   Adicionar os oito parâmetros da tabela, cada um lendo sua variável de
   camada de dados. Disparar uma vez por evento. Não marcar como evento
   principal, importar para Google Ads ou associar a tag de conversão Meta.
5. **Lead GA4 existente:** editar somente a tabela de parâmetros da tag
   `17`, evento `generate_lead`, acrescentando as mesmas oito associações.
   Preservar o acionador atual: carregamento, host da LP, caminho `/obrigado`.
   Não adicionar acionadores `lead`, `quiz_submit`, `quiz_step_answer` ou
   `lead_status=lead` isolado. Não criar outra tag `generate_lead`.
   As tags de conversão Google Ads `14` e Meta `11` ficam como estão.
6. **Não lead existente:** reutilizar a tag `49`, evento `lp_nao_lead`.
   Remover somente dela o acionador de carregamento de `/nao-lead`.
   Substituir por Evento personalizado exato `lp_nao_lead`, com host da LP,
   `form_id=lucri_lp`, `form_version=2` e `lead_status=nao_lead`.
   Adicionar os oito parâmetros da tabela e disparar uma vez por evento.
   Não criar uma segunda tag com esse nome. Não torná-lo conversão, evento
   principal ou origem de conversões Google Ads/Meta. Não mudar outros
   consumidores de um acionador compartilhado sem revisar suas referências.
7. **GA4 Admin:** conferir dimensões personalizadas no escopo Evento para
   cada chave da tabela. Reutilizar as existentes; criar somente as ausentes.
   O coletor consulta `customEvent:step_name`, `form_id`, `form_version`,
   `revenue_band`, `investment_answer`, `lead_status`, `qualification_reason`.
   `step_number` deve ser enviado e pode ser registrado para inspeção.
   Não mudar os eventos principais/conversões de lead já existentes.
8. **Privacidade e disparos:** parâmetros financeiros e de qualificação
   pertencem somente a essas tags GA4. Não adicioná-los a configurações
   compartilhadas de anúncios, Pixel, remarketing ou CAPI. Verificar que
   nenhum acionador genérico de conversão captura os novos eventos.
9. **Preview/DebugView, antes da publicação:** percorrer os três caminhos e
   conferir os parâmetros na requisição real, incluindo os eventos finais
   antes da navegação. Acesso direto a `/nao-lead` deve mostrar apenas a visita,
   sem `lp_nao_lead`, resposta ou conversão. No obrigado, conferir que a tag
   existente dispara uma única vez e lê a classificação do recibo.

O evento customizado de não lead ocorre na página do formulário, não no
destino. Seu `pagePath` poderá ser `/`; o coletor não exige caminho para ele.
Para `generate_lead` o coletor continua exigindo `/obrigado`. Se o hosting
mantiver `.html` na URL, confirmar a regra de URL limpa já usada pelas tags;
não ampliar o filtro do coletor sem uma decisão explícita.

## Coletor e dashboard

O `trafego/scripts/forms_v2.py` atual **não reconhece** o evento novo:
`FORMS['lucri_lp']['step']` ainda é `quiz_step_view`.
O patch entregue troca apenas a família de respostas da LP para
`quiz_step_answer`, atualiza o comentário e a expectativa do teste.
Typeform, `generate_lead` em `/obrigado`, `lp_nao_lead`, schema e persistência
continuam iguais. Não há novo banco ou coluna.

```sh
# Conferência somente; executado nesta entrega, sem aplicar alterações.
patch --dry-run -p1 -d ../trafego < docs/trafego-quiz-step-answer.patch
```

Após revisão e autorização, aplicar o patch no projeto/runtime de coletores
que a dashboard efetivamente usa. O botão da dashboard chama
`lucri_ga4_forms_v2_sync.py --form lucri_lp`; conferir o caminho instalado,
sem presumir que editar uma cópia atualiza o aplicativo instalado.

O agregador real `lucri-dashboard/app/form-metrics.mjs` aceitou os registros
produzidos no teste, com 5 conclusões, 4 leads e 1 não lead. Porém ele ainda
retorna `stepSemantics='unverified'` e `steps[].answered=null` para a LP.
`form-funnel.mjs` também mantém a nota de que a LP mede exibição.

Alteração mínima posterior na dashboard: após validar o novo corte de coleta,
reconhecer respostas para os registros da LP a partir desse corte e atualizar
a nota para `quiz_step_answer`. Não rotular históricos ou todo o legado V2
como resposta. Os contadores, API e layout atuais não precisam mudar.
Nenhum arquivo da dashboard foi alterado nesta entrega.

Definir `LP_V2_DESDE` somente para o primeiro dia completo após LP, obrigado,
GTM e coletor estarem validados juntos, no fuso da propriedade GA4. Não definir
uma data retroativa. A Data API pode demorar a disponibilizar as dimensões;
DebugView não comprova sozinho disponibilidade no relatório do coletor.
Datas anteriores permanecem sem coleta e não devem ser reconstruídas.

## Testes e reprodução

Os testes usam Chrome local, contatos fictícios e interceptação de todos os
serviços. O GTM é um modelo da configuração proposta; não comprova sozinho
que uma configuração ainda não publicada está correta no Tag Assistant.

```sh
test_tools="${TMPDIR:-/tmp}/lucri-lp-tests"
npm install --prefix "$test_tools" playwright-core
PLAYWRIGHT_MODULE="$test_tools/node_modules/playwright-core/index.mjs" \
  node tests/tracking-v2.browser.mjs
python3 tests/tracking-v2-contract.py
```

`CHROME_PATH` permite usar outro executável Chrome. `TRACKING_EVENTS` permite
mudar o caminho do JSON anônimo de fixtures, cujo padrão fica em `/tmp`.
O teste de contrato exige os projetos irmãos `trafego` e `lucri-dashboard`.

Cobertura: quatro faixas, Sim/Não condicionais, seleção sem confirmação,
reabertura, voltar e mudar faixa, limpeza de investimento anterior, schema e
ausência de dados pessoais, consumo do recibo antes do GTM, reload, acessos
diretos, TTL, recibo incompatível, whitelist, falha de storage, falhas simuladas
das integrações, ausência de conversões novas, filtros reais do coletor,
histórico indisponível e consumo do registro pelo agregador real da dashboard.
Também foi comparado o HTML fora dos scripts: textos, estrutura e estilos
não foram alterados.

## Publicação mínima e rollback

1. Conferir novamente versão remota da LP, do GTM e do coletor, e reconciliar
   mudanças de outros desenvolvedores. A revisão pública do GTM não comprova
   ausência de alterações pendentes em workspaces privados.
2. Guardar o pacote remoto atual e exportar a versão atual do GTM. Separar
   somente `index.html` e `obrigado.html` para o hosting; testes, documentação,
   patch e demais arquivos pendentes não pertencem ao pacote de produção.
3. Preparar/revisar o patch no runtime do coletor e o workspace GTM; manter
   a coleta da LP desativada. Validar em ambiente de preview com serviços
   simulados. Publicação e testes em produção exigem autorização separada.
4. Publicar os dois HTMLs e a versão revisada do GTM em uma janela coordenada.
   Até ambos estarem disponíveis há risco de coleta parcial; excluir esse
   dia pelo corte de ativação. Confirmar os três caminhos e acesso direto.
5. Somente após aceitação, ativar `LP_V2_DESDE` no primeiro dia completo,
   validar uma coleta sem `--apply` e depois autorizar a gravação. Não usar
   contatos reais nem alterar o CRM durante o ensaio de aceitação.

Se falhar, desativar primeiro a coleta V2 da LP, restaurar os dois HTMLs
do backup e a versão anterior do GTM, e reverter o patch do coletor no runtime
correspondente. Preservar eventos já coletados; marcar o período parcial como
indisponível. Não apagar dados, estimar respostas ou reprocessar histórico
para disfarçar uma janela incompleta. Ads, Meta e Typeform não fazem parte
da alteração nem do rollback proposto.

## Referências

- [Google: camada de dados][datalayer].
- [Google: dimensões personalizadas GA4][dimensions].
- [Playwright: interceptação e simulação de rede][network].

[datalayer]: https://developers.google.com/tag-platform/tag-manager/datalayer
[dimensions]: https://support.google.com/analytics/answer/14240153?hl=pt-BR
[network]: https://playwright.dev/docs/network
