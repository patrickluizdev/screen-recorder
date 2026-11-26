# Plano técnico — Extensão Chrome de gravação de tela + editor de vídeo

> **⚠️ Arquitetura substituída (2026-11-18):** o produto passou a ser um app desktop (Windows/macOS), sem extensão de navegador. As partes específicas de navegador abaixo (service worker, offscreen, OPFS, getDisplayMedia/desktopCapture) estão obsoletas. Requisitos e regras lógicas vigentes: [REQUISITOS.md](REQUISITOS.md).

## Contexto

Ferramenta **pessoal** (extensão Chrome MV3 sem empacotar, sem Web Store) para gravar a tela e editar o vídeo sem sair do navegador. Tudo roda localmente: sem backend, sem telemetria, sem upload. O diretório `e:\Projetos\lider\video-play` está vazio (projeto greenfield).

### Requisitos fechados na descoberta

| Tema | Decisão |
|---|---|
| Plataforma | Chrome ≥ 130 · **Windows principal** · Mac secundário (no Mac, aceito sem áudio do sistema) |
| Captura | Tela, janela ou aba; **troca de fonte durante a gravação gerando um arquivo único contínuo** |
| Áudio | Microfone + áudio da aba + áudio do sistema, **mixados numa faixa única** na gravação |
| Qualidade | Gravações típicas de até 15 min, 1080p30 (~100–500 MB) |
| Controles | Popup + atalhos globais + badge com o tempo (nada aparece no vídeo) |
| Robustez | Pause/resume real; **recuperação após crash** |
| Editor MVP | Cortar/remover/dividir · texto com tempo e posição · seta/retângulo/círculo · blur em retângulo fixo com tempo · zoom manual por região com easing |
| Timeline | 1 faixa de vídeo + faixas de overlays/efeitos; modelo já preparado para multitrack |
| Export | Só MP4 H.264 + AAC |
| Persistência | Biblioteca local no OPFS; o export vai para Downloads/pasta escolhida |
| Stack | TypeScript + React |
| Fora do MVP | Webcam, efeitos de cursor/clique/tecla, auto-zoom, multitrack/importação, WebM/GIF, transições, velocidade |

---

## Arquitetura geral

```
┌──────────── Popup (React) ────────────┐      ┌──── Editor (aba chrome-extension://…/editor.html) ────┐
│ fonte · mic on/off · ● ❚❚ ▶ ■ · trocar│      │ Biblioteca · Player/Canvas · Timeline · Inspector     │
└───────────────┬───────────────────────┘      │ Workers: decode/thumbnail/export (WebCodecs+Mediabunny)│
                │ chrome.runtime messages      └───────────────────────▲────────────────────────────────┘
┌───────────────▼───────────────────────┐                              │ OPFS (recordings/, projects/)
│ Service Worker (orquestrador)          │                              │
│ máquina de estados · commands · badge  │                              │
│ desktopCapture.chooseDesktopMedia      │                              │
│ ciclo de vida do offscreen             │                              │
└───────────────┬───────────────────────┘                              │
                │ streamId + comandos                                   │
┌───────────────▼────────────────────────────────────────────────────────┴──┐
│ Offscreen Document (reasons: USER_MEDIA, DISPLAY_MEDIA, AUDIO_PLAYBACK)    │
│ getUserMedia(streamId) → VideoInput (trocável) ─┐                          │
│ mic + áudio aba/sistema → AudioContext mixer ───┤→ RecordingClock (pausas) │
│                                                 ▼                          │
│ Worker: compositor OffscreenCanvas 1920×1080 → VideoEncoder H.264 ─┐       │
│         AudioEncoder AAC ──────────────────────────────────────────┤→ fMP4 │
│         Mediabunny muxer → OPFS SyncAccessHandle (escrita contínua)│       │
└────────────────────────────────────────────────────────────────────────────┘
```

**Por que assim:** o Service Worker do MV3 não segura um `MediaStream` e pode morrer a qualquer momento. Por isso ele só orquestra e persiste o estado em `chrome.storage.session`. A mídia vive no Offscreen Document, que é invisível e não aparece na gravação. O trabalho pesado (compositor, encoder, escrita) fica num Worker dentro dele.

---

## 1. Captura

- **Um único caminho de captura:** `chrome.desktopCapture.chooseDesktopMedia(['screen','window','tab','audio'])`, chamado pelo SW, devolve um `streamId`. O offscreen consome esse id com `getUserMedia({video:{mandatory:{chromeMediaSource:'desktop', chromeMediaSourceId}}, audio:{…mesmo id…}})`. O mesmo picker atende tela, janela e aba.
  - Plano B, se o spike S1 falhar para abas: `chrome.tabCapture.getMediaStreamId` com `chromeMediaSource:'tab'`.
- **Microfone:** uma página `onboarding.html` visível pede `getUserMedia({audio:true})` uma vez. Depois disso o offscreen herda a permissão da origem da extensão. Usar `echoCancellation`, `noiseSuppression` e `autoGainControl`.
- **Monitoramento local:** quando a captura de aba silencia o som para o usuário, reproduzir o áudio capturado via `AudioContext.destination`.

### Troca de fonte durante a gravação (arquivo único)

1. O usuário clica em "Trocar fonte" no popup ou usa o atalho. O SW manda **auto-pause** para o offscreen e o relógio de gravação congela.
2. O SW abre o picker de novo, recebe o novo `streamId` e o offscreen pega o novo stream.
3. O `VideoInput` troca a track de vídeo que alimenta o compositor. A track antiga só é parada depois que a nova entregar o primeiro frame.
4. Resume automático, com **keyframe forçado** no encoder.

- **Áudio independente do vídeo:** o stream que traz o áudio do sistema (uma captura de tela com "compartilhar áudio do sistema") é **mantido vivo** mesmo quando o vídeo passa a vir de uma janela. No Windows, captura de janela não traz áudio. Assim o áudio não some na troca. O mixer só troca a entrada de áudio quando a nova fonte traz áudio próprio (uma aba, por exemplo).
- **Normalização no compositor:** o canvas de saída é fixo em 1920×1080 e cada fonte entra em *letterbox/fit*. Resoluções diferentes entre fontes não quebram o encoder.

## 2. Pipeline de gravação, pause/resume e sincronismo

- **Sem MediaRecorder.** Pipeline WebCodecs:
  - Vídeo: `MediaStreamTrackProcessor` (vídeo) → `VideoFrame` → `drawImage` no OffscreenCanvas → novo `VideoFrame` com timestamp do `RecordingClock` → `VideoEncoder` (`avc1.640028`, `hardwareAcceleration:'prefer-hardware'`, ~4 Mbps VBR, keyframe a cada 2 s, `latencyMode:'realtime'`).
  - Áudio: mixer `AudioContext` → `MediaStreamAudioDestinationNode` → `MediaStreamTrackProcessor` (áudio) → `AudioData` → `AudioEncoder` (`mp4a.40.2`, 48 kHz, 128 kbps; fallback Opus se o spike S3 mostrar AAC indisponível; o export sempre gera AAC).
- **RecordingClock:** um relógio único (base `performance.now()`) para áudio e vídeo.
  - `t_saida = t_captura − totalPausado`.
  - Durante a pausa, frames e AudioData são descartados, não enfileirados.
  - No resume, o offset é recalculado e um keyframe é forçado.
  - Resultado: pause real, sem buracos, sem concatenação e com A/V no mesmo eixo.
- **Taxa de frames:** a captura de tela entrega frames só quando algo muda (VFR). O compositor reemite o último frame se passar mais de 1 s sem frame novo, para manter thumbnails e seek saudáveis. O MP4 com VFR é aceito.
- **Backpressure:** se `encoder.encodeQueueSize` passar do limite, descartar frames de vídeo, nunca áudio. Logar os descartes para diagnóstico.
- **Escrita contínua e recuperação:** o Mediabunny gera **MP4 fragmentado** (fragmento a cada ~1 s) gravado via `FileSystemSyncAccessHandle` no Worker em `recordings/{id}/source.mp4`. Um `recording.json` guarda estado `recording|paused|finalizing|done`. Ao abrir o editor, uma gravação com estado diferente de `done` é oferecida para recuperação. O fMP4 é legível até o último fragmento completo.
- **Encerrar:** flush dos encoders → finaliza o muxer → `done` → o SW abre o editor já com a gravação.

## 3. Editor (100% no navegador, sem ffmpeg.wasm)

**Princípio central:** uma única função pura `renderFrame(project, tTimeline, ctx2d)`, usada **tanto no preview quanto no export**. O que você vê é o que vai para o arquivo.

- **Preview:** `<video>` escondido como fonte, com `requestVideoFrameCallback` → canvas visível → `renderFrame`. A reprodução mapeia tempo da timeline para tempo da fonte e pula os trechos removidos com seek.
- **Zoom:** transformação de câmera no `drawImage`, interpolando de 1× até o retângulo alvo com easing (in/out configuráveis).
- **Blur:** recorta a região, aplica `ctx.filter='blur(Npx)'` (ou pixelização por downscale/upscale) e redesenha por cima.
- **Overlays:** texto, seta, retângulo e elipse desenhados no canvas. A edição interativa (arrastar e redimensionar) usa handles DOM sobre o canvas, com coordenadas normalizadas.
- **Export (Worker):** demux da fonte com o Mediabunny → `VideoDecoder` dos intervalos mantidos → `renderFrame` no OffscreenCanvas → `VideoEncoder` H.264 → áudio: decode AAC, corte nos mesmos intervalos, re-encode AAC → MP4 final (não fragmentado, *faststart*) → `showSaveFilePicker` (ou `chrome.downloads`). Barra de progresso e cancelamento.
  - As fontes de texto são carregadas como `FontFace` também no Worker.
- **Thumbnails e waveform:** gerados em Worker, uma vez, e cacheados em `recordings/{id}/thumbs/`.

## 4. Modelo de projeto

Tudo o que tem tempo é um `TrackItem` numa `Track`. Assim a timeline trata seleção, arrasto, snap e corte de forma uniforme, em vez de ter coleções separadas (`TextElements`, `Effects`…).

```ts
type Micros = number;            // tempo inteiro em microssegundos (sem float drift)
type NRect = { x:number; y:number; w:number; h:number }; // normalizado 0..1
type Animatable<T> = T | Keyframe<T>[];   // MVP usa só T; keyframes entram depois sem migração

interface Project {
  id; schemaVersion: 1; name; createdAt; updatedAt;
  output: { width:1920; height:1080; fps:30 };
  assets: Asset[];               // gravações (futuro: imagens, músicas, vídeos importados)
  tracks: Track[];               // ordem = z-order
}
interface Asset { id; kind:'video'|'audio'|'image'; path:string /*OPFS*/; durationUs; width?; height?; hasAudio }
interface Track { id; kind:'video'|'overlay'|'effect'|'audio'; muted?; locked?; hidden?; items: TrackItem[] }

type TrackItem = Clip | TextItem | ShapeItem | ZoomItem | BlurItem;
interface Base { id; start:Micros; end:Micros }                       // posição na timeline
interface Clip extends Base { type:'clip'; assetId; sourceIn:Micros; speed:1; volume:number }
interface TextItem extends Base { type:'text'; rect:Animatable<NRect>; text; style:{font,size,color,bg,align,weight} }
interface ShapeItem extends Base { type:'arrow'|'rect'|'ellipse'; rect:Animatable<NRect>; style:{stroke,width,fill?} }
interface ZoomItem extends Base { type:'zoom'; target:NRect; easeInUs; easeOutUs }
interface BlurItem extends Base { type:'blur'; rect:Animatable<NRect>; mode:'blur'|'pixelate'; strength }
```

- **Cortes:** *dividir* parte um `Clip` em dois (ajusta `sourceIn`/`start`/`end`). *Remover* apaga um pedaço com ripple, ou seja, os itens seguintes recuam.
- **Undo/redo:** estado em Zustand + Immer; histórico por *patches* do Immer.
- **Persistência:** `projects/{id}/project.json` salvo com autosave (debounce de 1 s) e `schemaVersion` + migrações.

## 5. Armazenamento e privacidade

- **OPFS:** `recordings/{id}/{source.mp4, recording.json, thumbs/}` e `projects/{id}/project.json`. O índice da biblioteca é derivado do OPFS (ou cacheado em `chrome.storage.local`).
- Permissão `unlimitedStorage` + `navigator.storage.persist()`. Mostrar o espaço usado (`navigator.storage.estimate`) e um botão "apagar gravação".
- **Privacidade:** sem `host_permissions`, sem requests de rede, sem analytics. A CSP padrão do MV3 é mantida (com `wasm-unsafe-eval` só se algum dia entrar WASM). O OPFS não é criptografado pela extensão; a proteção em repouso depende do BitLocker/FileVault (documentar isso).

## 6. Manifest e permissões

`offscreen`, `desktopCapture`, `tabCapture` (plano B), `storage`, `unlimitedStorage`, `downloads`. `commands` para os atalhos: iniciar/parar, pausar/continuar, trocar fonte. Microfone via onboarding. Badge: `REC mm:ss`, `❚❚` e cor por estado.

## 7. Stack e estrutura

- **WXT** (framework de extensão sobre Vite, com HMR, MV3 e entrypoints) + React 18 + TypeScript strict + Zustand/Immer + Tailwind.
- **Mediabunny** para mux/demux de MP4 e fMP4.
- **Vitest** para lógica pura (modelo, clock, cortes, `renderFrame` com canvas em teste); **Playwright** com extensão carregada para fluxos.

```
src/
  entrypoints/  background.ts · popup/ · offscreen/ · editor/ · onboarding/
  core/
    recording/  clock.ts · video-input.ts · audio-mixer.ts · compositor.worker.ts · writer.ts · state-machine.ts
    media/      mux.ts · demux.ts · decode.ts · encode-config.ts
    project/    schema.ts · ops.ts (split/remove/ripple) · migrations.ts · store.ts
    render/     renderFrame.ts · zoom.ts · blur.ts · overlays.ts
    export/     export.worker.ts
    storage/    opfs.ts · library.ts
  ui/           timeline/ · player/ · inspector/ · library/
```

---

## Roadmap

### Fase 0: Spikes de risco (antes de tudo)
| # | Validar | Critério |
|---|---|---|
| S1 | `chooseDesktopMedia` → streamId consumido **no offscreen** para tela, janela e aba, com áudio do sistema no Windows | stream de vídeo + áudio OK |
| S2 | Microfone no offscreen depois da permissão concedida no onboarding | áudio do mic chega no mixer |
| S3 | `VideoEncoder.isConfigSupported` H.264 com hardware + `AudioEncoder` AAC no Chrome/Windows | os dois suportados |
| S4 | fMP4 do Mediabunny → OPFS SyncAccessHandle; matar a aba no meio e reabrir | arquivo tocável até o último fragmento |
| S5 | Troca de fonte com resoluções diferentes + manter vivo o stream de áudio do sistema | sem glitch e sem perder áudio |
| S6 | 15 min com 5 pausas, medindo o drift A/V | drift < 1 frame (33 ms) |

### Fase 1: Gravação
SW + máquina de estados, popup, offscreen, pipeline completo, pause/resume, troca de fonte, atalhos/badge, recuperação.

### Fase 2: Biblioteca + player + cortes + export
Abrir gravação, preview via `renderFrame`, timeline com faixa de vídeo, dividir/remover/aparar, undo/redo, autosave, **export MP4 já funcionando**. O pipeline é validado de ponta a ponta cedo.

### Fase 3: Overlays
Texto e formas: criação, arrasto/redimensionamento no canvas, faixas de overlay na timeline e inspector de estilo.

### Fase 4: Efeitos
Blur/pixelate em retângulo fixo e zoom manual com easing, no preview e no export.

### Pós-MVP (em ordem sugerida)
Webcam como track separada → keyframes (blur e texto em movimento) → cliques e teclas em abas via content script → velocidade/speed ramp → importar imagem/música e multitrack → auto-zoom pelo cursor → legendas automáticas com Whisper local (WASM/WebGPU) → WebM/GIF → app nativo (cursor e áudio do sistema no Mac).

---

## Riscos principais
1. **S1 falhar no offscreen:** usar uma aba "recorder" fixada como contêiner de mídia. Isso muda só o host; o pipeline continua igual.
2. **AAC indisponível no WebCodecs:** gravar em Opus (o MP4 aceita) e sempre exportar AAC. Se nem isso der, usar um encoder AAC em WASM só no export.
3. **Eco no mic com áudio do sistema:** recomendar fone; `echoCancellation` ajuda apenas em parte.
4. **Frames descartados com CPU alta:** o encoder por hardware mitiga. Mostrar um indicador de descarte no popup.

## Verificação
- **Unitário (Vitest):** `RecordingClock` (offsets de pausa), `ops.ts` (split/remove/ripple preservando `sourceIn`), mapeamento timeline→fonte, `renderFrame` (interpolação do zoom, recorte do blur), migrações de schema.
- **Spikes S1–S6** com critérios objetivos (tabela acima).
- **E2E manual no Windows:** gravar 15 min trocando tela → janela → aba, com 5 pausas, mic e áudio do sistema → matar o Chrome no meio de uma 2ª gravação e recuperar → editar com 3 cortes, 2 textos, 1 seta, 1 blur e 1 zoom → exportar → abrir o MP4 no player do Windows, no VLC e no WhatsApp Web, conferindo duração, sincronismo labial e overlays nos tempos certos.
- **Métricas:** tempo de export de 15 min de 1080p menor que o tempo real; memória do editor < 1 GB com um vídeo de 500 MB.
