# Video Play

Gravação de tela e edição de vídeo, 100% local. Roda de dois jeitos, com o mesmo núcleo:

- **Extensão Chrome (MV3)**: produto principal, com atalhos globais, badge e gravação sem aba aberta.
- **App web**: uma página comum (localhost), útil para usar e testar sem instalar a extensão.

Plano técnico completo: [docs/PLANO-TECNICO.md](docs/PLANO-TECNICO.md).

## Desenvolvimento

```bash
npm install
npm test           # testes unitários (Vitest)
npm run compile    # checagem de tipos
```

### App web (sem extensão)

```bash
npm run dev:web    # http://localhost:5173
```

Abra `http://localhost:5173` no Chrome. Para uso como "app", clique em **Instalar** (ícone na barra de endereço). Ele abre numa janela própria.

Diferenças em relação à extensão:

- A aba/janela do app **precisa ficar aberta** durante a gravação, e não grave a própria aba do app.
- Os atalhos Alt+Shift+R/P/S só funcionam com o app em foco.
- As gravações ficam no armazenamento do `localhost:5173`, separadas das da extensão.

`npm run build:web` gera uma versão estática em `dist-web/` (`npm run preview:web` para servi-la).

### Extensão

```bash
npm run build      # gera .output/chrome-mv3
```

Carregar no Chrome: `chrome://extensions` → ativar **Modo do desenvolvedor** → **Carregar sem compactação** → selecionar `.output/chrome-mv3`.
Depois de cada `npm run build`, clique em ↻ na extensão.

## Arquitetura do núcleo

| Arquivo | Papel |
|---|---|
| [src/core/recording/engine.ts](src/core/recording/engine.ts) | `RecorderEngine`: streams, mix de áudio, troca de fonte (independe de chrome.*) |
| [src/core/recording/recorder.worker.ts](src/core/recording/recorder.worker.ts) | compositor 1920×1080, encoders H.264/AAC, MP4 fragmentado no OPFS |
| [src/core/recording/capture.ts](src/core/recording/capture.ts) | captura: `desktopCapture` (extensão) ou `getDisplayMedia` (web) |
| [src/ui/controllers.ts](src/ui/controllers.ts) | `ExtensionController` (via service worker/offscreen) e `WebController` (engine na página) |
| [src/ui/spikes-app.ts](src/ui/spikes-app.ts) | UI da Fase 0, compartilhada |

## Fase 0: spikes de risco

Na extensão, clique no ícone para abrir a página **Spikes**. No app web, a página inicial é a mesma.

| # | Como testar | Passa se |
|---|---|---|
| **S2** | *Conceder microfone* → permitir. | `permissão: granted`; na gravação, `microfone OK` e `mic: sim` |
| **S3** | *Verificar suporte*. | H.264 e AAC-LC suportados (hardware é desejável, não obrigatório) |
| **S1** | *● Gravar* → no seletor escolha **Tela inteira** com **Compartilhar áudio do sistema** → grave ~20 s com som tocando → *■ Parar*. Repita com **Janela** e com **Guia**. | `captura OK … áudio: sim` (tela/guia); o arquivo toca com som em ▶ |
| **S5** | Gravando, clique *⇄ Trocar fonte* e alterne Tela → Janela → Guia, com resoluções diferentes. | Um único arquivo, sem frame da fonte antiga depois da troca; o áudio do sistema continua ao ir para uma Janela |
| **S4** | Inicie uma gravação, espere ~15 s e encerre o Chrome à força (Gerenciador de Tarefas). Reabra a página → *Atualizar lista*. | A gravação aparece com estado ≠ `done` e toca até os últimos ~1–2 s |
| **S6** | *Abrir claquete* → *Iniciar claquete*. Grave **Tela inteira** + áudio do sistema, **microfone desligado**, por 15 min com 5 pausas. Pare e clique em **S6** na gravação. | `variação (máx−mín) ≤ 33 ms` e drift próximo de 0 ms/min |

Durante a gravação, a tabela de estatísticas mostra frames codificados/repetidos/descartados, drift e resyncs do áudio. Anote esses números com o resultado de cada spike.

### Resultados até agora (Windows, 2026-11-18)

- **S1 (1ª tentativa):** o seletor não abre quando chamado pelo service worker (retorna vazio na hora). **Corrigido:** agora a página escolhe a fonte e repassa o `streamId`; nos atalhos, o SW abre a janela `picker.html`. Precisa ser retestado.
- **S2:** OK.
- **S3:** H.264 **só por software** (sem encoder de hardware exposto); AAC OK. O gravador usa H.264 por software automaticamente. Acompanhe a métrica "encodes lentos".
