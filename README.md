# Nexo Finanças

Aplicativo pessoal de finanças **100% local-first** (React + TypeScript + Vite + PWA + Capacitor Android + IndexedDB), reunindo as melhores funcionalidades dos principais apps pagos de finanças pessoais com espaço dedicado para **Google AI (Gemini)**.

## Funcionalidades Principais

- **Captura de Notificações de Compras (Android Nativo + Simulador Web):**
  - Serviço nativo Android (`PurchaseNotificationListener` + `NotificationCapturePlugin`) com **allow-list** por aplicativo bancário brasileiro (Nubank, Itaú, Inter, C6, Mercado Pago, Bradesco, Santander, PicPay).
  - Motor híbrido: **Regex BR local + filtro anti-spam + detecção de duplicidade** com **fallback automático para o Google Gemini** caso o banco altere o texto da notificação.
- **Scanner de Notas Fiscais (NF-e / NFC-e / Cupom) Item a Item:**
  - Upload de foto / câmera com extração linha a linha via **Google Gemini Vision** (estabelecimento, CNPJ, data real da emissão, quantidade, unidade `UN/KG/L/PCT`, valor unitário, desconto e categoria de cada item) + leitor/colagem de chave QR Code NFC-e.
  - **Reconciliação Automática (Notificação ↔ Nota Fiscal):** detecta compras já capturadas via notificação e anexa os produtos da nota sem duplicar o gasto.
  - **Split Automático por Categoria:** divide automaticamente uma mesma nota de supermercado entre *Alimentação*, *Casa & Limpeza*, *Pet*, *Saúde*, etc.
- **Inflação Pessoal & Duelo de Mercados:**
  - Calcula a inflação real do seu carrinho com base nos itens extraídos das NFs, acompanha evolução de preço por produto e mostra em qual mercado cada item saiu mais barato.
- **Dashboard Premium & Gestão Brasileira:**
  - Indicador **"Livre para Gastar"** (mensal e por dia, já descontando contas fixas e meta de poupança).
  - Fila **"Para Revisar"** em 1 toque (correções ensinam novas regras de categorização).
  - Gráfico interativo de **Fluxo de Caixa Sankey**.
  - **Cartões de Crédito BR** com limite, fechamento/vencimento e projeção de compras parceladas nos próximos meses + **Radar de Assinaturas** com alertas de reajuste.
- **Central Google AI (Gemini):**
  - Espaço dedicado para inserir sua **API Key do Google AI Studio** (salva apenas no IndexedDB local), escolher o modelo por tarefa (`gemini-2.5-flash` / `gemini-2.5-pro`), testar conexão e conversar com o **Copiloto Financeiro** sobre seus dados reais.

## Como Executar Localmente

```bash
npm install
npm run dev
```

## Gerar App Android (Capacitor)

O projeto Android já está configurado na pasta `android/` com `PurchaseNotificationListener.java` e `NotificationCapturePlugin.java` registrados no `MainActivity.java` e `AndroidManifest.xml`.

```bash
npm run cap:sync
npm run cap:open
```

No Android Studio, conecte seu celular Android (ou emulador), clique em **Run**, abra a aba **Notificações** no app e toque em **Conceder Acesso às Notificações**.
