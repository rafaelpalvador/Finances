# Nexo Finanças (`v1.6.0`)

Aplicativo de controle financeiro pessoal **local-first** e **multi-moeda** (Europa, Portugal, Polônia e Brasil) com captura automática de notificações de compras no Android, leitura de fotos/PDFs de faturas item a item, leitor nativo de QR Code fiscal e Copiloto Financeiro com **Google Gemini**.

## Instalação no Android (Obtainium)

Adicione a URL do repositório diretamente no **Obtainium** para receber atualizações assinadas automaticamente:

```
https://github.com/rafaelpalvador/Finances
```

Ou baixe o APK assinado mais recente em [GitHub Releases](https://github.com/rafaelpalvador/Finances/releases/latest).

## Principais Recursos

- **Multi-Moeda Europeu & Global:** suporte nativo a `EUR`, `PLN`, `BRL`, `GBP`, `USD`, `CHF`, `CZK`, `HUF`, `SEK`, `DKK`, `NOK`, `CAD` e `JPY` com taxas ao vivo do Banco Central Europeu (BCE) e Carteira Multi-Moeda no Dashboard.
- **Captura Automática de Notificações Android (`PurchaseNotificationListener`):**
  - Allow-list configurável por banco (respeita inclusive desligar 100% dos bancos).
  - Fila persistente com `eventId` único e confirmação (`ackNotifications`) após persistência no IndexedDB — sem duplicações nem perda de dados.
  - Parser híbrido em PT/PL/EN + fallback opcional com Google Gemini e filtro anti-spam.
- **Scanner de Faturas, Fotos, PDFs & QR Code Fiscal:**
  - **Leitor nativo de QR Code Android (Google ML Kit Code Scanner com auto-zoom)** + fallback WebView/foto offline.
  - Parser 100% offline para **Portugal AT / e-Fatura** (NIF, loja, data, IVA, ATCUD e valor total exato), **Brasil SAT-CF-e / NFC-e / PIX EMV** e **Europa SEPA EPC**.
  - Upload da Galeria nativa, envio de **PDFs multipágina** e recebimento direto via menu *Compartilhar → Nexo Finanças*.
  - Reconciliação inteligente entre notificação bancária e fatura com ajuste atômico de diferença no saldo da conta.
- **Gestão Financeira Completa:**
  - Fluxo direto **+ Adicionar Dinheiro** (salário, transferências, depósitos, reembolsos).
  - Cálculo preciso de **compras parceladas** (separa valor total da compra da parcela mensal com arredondamento exato de centavos na última parcela).
  - **Inflação Pessoal & Duelo de Mercados**, **Livre para Gastar** (sem inflar com receitas pendentes), **Sankey de Fluxo de Caixa**, **Radar de Assinaturas** e migração segura de vínculos ao excluir contas.
- **Google AI (Gemini 4 & 3):**
  - Modelos atuais configuráveis (`gemini-3.5-flash-lite`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`) + sincronização ao vivo dos modelos disponíveis na sua chave.
  - Opção de anonimização aplicada ao Chat **e** ao fallback de Notificações (mascarando banco, final do cartão e documentos).
- **Privacidade & Segurança Local-First:**
  - `android:allowBackup="false"` (dados financeiros e filas de notificações nunca sobem para backup automático na nuvem).
  - Exportação JSON sem a chave da API Gemini e exportação CSV protegida contra *CSV Formula Injection*.

## Desenvolvimento & Testes

```bash
npm install
npm run lint       # Oxlint
npm test           # Suíte de testes automatizados (Vitest + fake-indexeddb)
npm run build      # TypeScript + Vite 8 (com code-splitting)
npm run cap:sync   # Sincroniza dist/ para o projeto Android Capacitor
```
