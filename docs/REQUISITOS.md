# Video Play — Requisitos funcionais e regras lógicas

> **Versão 1.0 — 2026-11-18.** O produto deixa de ser uma extensão de navegador e passa a ser um **app desktop nativo para Windows e macOS**.
> Este documento descreve **o que** o produto faz e **quais regras** ele segue, sem depender de plataforma.
> As decisões de arquitetura específicas de navegador em [PLANO-TECNICO.md](PLANO-TECNICO.md) (service worker, offscreen, OPFS, getDisplayMedia) **ficam obsoletas**. As regras lógicas daqui continuam valendo.
>
> Convenções: **RF** = requisito funcional · **RL** = regra lógica · **RNF** = requisito não funcional.
> **[MVP]** entra na primeira versão · **[Futuro]** vai para o roadmap · **[Proposta]** é um valor ou regra ainda não validado com o usuário: ajuste à vontade.

---

## 1. Visão e princípios

**Produto:** gravador de tela com editor de vídeo simples, para uso pessoal. Grava a tela (com troca de fonte durante a gravação), edita com cortes, textos, formas, blur e zoom, e exporta MP4.

| Princípio | Significado |
|---|---|
| **Local-first** | Captura, edição e exportação acontecem no computador. Nada vai para servidor. |
| **Privacidade** | Sem telemetria, sem analytics, sem rede. Gravações podem conter dados sensíveis. |
| **Não destrutivo** | A edição nunca altera a gravação original; o projeto guarda só instruções. |
| **WYSIWYG** | O preview do editor e o arquivo exportado usam a **mesma** função de renderização. |
| **Nunca perder gravação** | Um crash perde no máximo ~2 s do que estava sendo gravado. |

**Usuário:** uma única pessoa (o próprio dono), sem contas, login ou compartilhamento.

**Plataformas:** Windows 10/11 (principal) e macOS (secundária; versão mínima a definir, ver §11).

---

## 2. Glossário

| Termo | Definição |
|---|---|
| **Fonte** | O que está sendo capturado: uma tela (monitor) ou uma janela. |
| **Gravação** | Arquivo de vídeo bruto produzido por uma sessão de captura (`source.mp4` + metadados). |
| **Sessão** | Do "Gravar" ao "Parar". Pode ter várias pausas e trocas de fonte e gera **um único arquivo contínuo**. |
| **Tempo de gravação** | Tempo decorrido da sessão **descontadas as pausas** (é o tempo do arquivo). |
| **Projeto** | Edição não destrutiva sobre uma ou mais gravações (cortes, overlays, efeitos). |
| **Timeline** | Eixo de tempo do projeto (o tempo do vídeo final). |
| **Clip** | Trecho de uma gravação posicionado na timeline (`sourceIn` → tempo da fonte). |
| **Overlay** | Elemento visual com tempo de início e fim: texto, seta, retângulo, elipse. |
| **Efeito** | Transformação com tempo de início e fim: zoom, blur. |
| **Item** | Qualquer clip, overlay ou efeito na timeline. |
| **µs** | Microssegundos. Todo tempo interno é inteiro em µs. |

---

## 3. Requisitos funcionais

### 3.1 Seleção de fonte (RF-SRC)

| ID | Requisito | Escopo |
|---|---|---|
| RF-SRC-01 | O usuário escolhe a fonte numa lista com **miniatura e nome**: cada monitor (tela inteira) e cada janela visível. | MVP |
| RF-SRC-02 | A lista se atualiza enquanto está aberta (janelas abertas/fechadas, monitores conectados). | MVP |
| RF-SRC-03 | A janela do próprio app e seus controles **não** aparecem na lista de fontes. | MVP |
| RF-SRC-04 | O app lembra a última fonte usada e a pré-seleciona, se ainda existir. | MVP |
| RF-SRC-05 | Captura de **região** (retângulo arbitrário da tela). | Futuro |
| RF-SRC-06 | Webcam como fonte adicional (bolha/overlay, gravada em faixa separada). | Futuro |

> Nota: "aba de navegador" deixa de existir como fonte. Gravar o navegador = gravar a janela dele.

### 3.2 Áudio (RF-AUD)

| ID | Requisito | Escopo |
|---|---|---|
| RF-AUD-01 | Capturar o **microfone**, com escolha do dispositivo. Pode ser ligado/desligado antes de gravar. | MVP |
| RF-AUD-02 | Capturar o **áudio do sistema** (tudo o que toca no computador). Pode ser ligado/desligado antes de gravar. | MVP |
| RF-AUD-03 | Mic e sistema são **mixados numa única faixa** já na gravação (decisão do usuário). | MVP |
| RF-AUD-04 | Medidor de nível (VU) do mic e do sistema antes e durante a gravação. | MVP [Proposta] |
| RF-AUD-05 | Mic com cancelamento de eco, supressão de ruído e controle automático de ganho ligados por padrão. | MVP |
| RF-AUD-06 | Ajuste de ganho por fonte antes de gravar. | Futuro |
| RF-AUD-07 | Gravar mic e sistema em faixas separadas (editáveis). | Futuro |

### 3.3 Controle de gravação (RF-REC)

| ID | Requisito | Escopo |
|---|---|---|
| RF-REC-01 | **Gravar**: inicia a sessão com a fonte e as opções de áudio escolhidas. | MVP |
| RF-REC-02 | **Pausar** e **Continuar**: o trecho pausado não entra no arquivo. Pode repetir quantas vezes quiser. | MVP |
| RF-REC-03 | **Trocar fonte** durante a gravação, sem parar: abre a seleção, e a gravação continua **no mesmo arquivo** com a nova fonte. | MVP |
| RF-REC-04 | **Parar**: finaliza o arquivo e abre a gravação no editor. | MVP |
| RF-REC-05 | Controles disponíveis em: barra de controle flutuante, ícone na bandeja/barra de menus e **atalhos globais** (funcionam com o app sem foco). | MVP |
| RF-REC-06 | Atalhos padrão: Gravar/Parar `Alt+Shift+R`, Pausar/Continuar `Alt+Shift+P`, Trocar fonte `Alt+Shift+S` (no Mac, ⌥⇧). Configuráveis. | MVP |
| RF-REC-07 | Indicador permanente do estado e do tempo de gravação (bandeja/barra de menus e barra flutuante). | MVP |
| RF-REC-08 | A barra de controle, o seletor e os indicadores **nunca aparecem no vídeo** gravado. | MVP |
| RF-REC-09 | Se a fonte deixar de existir durante a gravação (janela fechada, monitor desconectado), a gravação **pausa** e o usuário é avisado para trocar a fonte ou parar. | MVP |
| RF-REC-10 | Estatísticas visíveis durante a gravação: tempo, tamanho em disco, frames descartados, alerta de sobrecarga. | MVP |
| RF-REC-11 | Contagem regressiva (3 s) antes de iniciar. | MVP [Proposta] |
| RF-REC-12 | Opção de mostrar ou ocultar o cursor do mouse no vídeo. | MVP [Proposta] |

### 3.4 Persistência da gravação e recuperação (RF-PER)

| ID | Requisito | Escopo |
|---|---|---|
| RF-PER-01 | A gravação é escrita em disco **continuamente** durante a captura, não só ao parar. | MVP |
| RF-PER-02 | Se o app ou o sistema travar ou fechar no meio, a gravação é **recuperável** até os últimos ~1–2 s. | MVP |
| RF-PER-03 | Ao abrir o app, gravações incompletas são detectadas e o app oferece recuperá-las ou descartá-las. | MVP |
| RF-PER-04 | Antes de gravar e durante a gravação, o app avisa se o espaço livre em disco estiver baixo e para com segurança se acabar. | MVP [Proposta: aviso < 2 GB, parada < 500 MB] |

### 3.5 Biblioteca (RF-LIB)

| ID | Requisito | Escopo |
|---|---|---|
| RF-LIB-01 | Lista de gravações e projetos, com miniatura, nome, data, duração e tamanho. | MVP |
| RF-LIB-02 | Abrir, renomear e apagar (com confirmação). Apagar uma gravação apaga também os arquivos dela. | MVP |
| RF-LIB-03 | Mostrar o espaço total ocupado. | MVP |
| RF-LIB-04 | Abrir a pasta da gravação no Explorer/Finder. | MVP |

### 3.6 Editor: player e timeline (RF-EDT)

| ID | Requisito | Escopo |
|---|---|---|
| RF-EDT-01 | Player com play/pause, seek, avanço quadro a quadro e tempo atual/total. | MVP |
| RF-EDT-02 | Timeline com régua de tempo, zoom horizontal, playhead arrastável, miniaturas na faixa de vídeo e forma de onda do áudio. | MVP |
| RF-EDT-03 | Faixas: **1 faixa de vídeo** (gravação + cortes) e faixas de **overlays/efeitos** acima dela. O modelo de dados já suporta multitrack. | MVP |
| RF-EDT-04 | **Aparar** início/fim de um clip arrastando as bordas. | MVP |
| RF-EDT-05 | **Dividir** o clip no playhead. | MVP |
| RF-EDT-06 | **Remover** um trecho (seleção de intervalo ou clip) com fechamento automático do buraco (ripple). | MVP |
| RF-EDT-07 | Selecionar, mover (arrastar no tempo), redimensionar a duração e apagar itens. | MVP |
| RF-EDT-08 | Snap (ímã) ao playhead e às bordas de outros itens. | MVP |
| RF-EDT-09 | **Desfazer/refazer** ilimitado na sessão (Ctrl/⌘+Z, Ctrl/⌘+Shift+Z). | MVP |
| RF-EDT-10 | **Autosave** do projeto; nenhuma ação de "salvar" é necessária. | MVP |
| RF-EDT-11 | Atalhos do editor: Espaço (play/pause), S (dividir), Delete (apagar), ←/→ (quadro), Shift+←/→ (1 s). | MVP [Proposta] |
| RF-EDT-12 | Velocidade de clip (0,5×–4×), transições, várias faixas de vídeo, importar mídia externa. | Futuro |

### 3.7 Overlays: texto e formas (RF-OVL)

| ID | Requisito | Escopo |
|---|---|---|
| RF-OVL-01 | Adicionar **texto** no playhead, com duração padrão de 3 s [Proposta]. | MVP |
| RF-OVL-02 | Estilo do texto: fonte, tamanho, cor, peso, alinhamento, fundo (cor + opacidade + arredondamento). | MVP |
| RF-OVL-03 | Adicionar **seta**, **retângulo** e **elipse** (contorno: cor e espessura; preenchimento opcional). | MVP |
| RF-OVL-04 | Posicionar e redimensionar arrastando **sobre o vídeo** no player; editar o texto no próprio vídeo (duplo clique). | MVP |
| RF-OVL-05 | Definir início e fim pela timeline (arrastar) ou digitando os tempos no painel de propriedades. | MVP |
| RF-OVL-06 | A ordem de sobreposição segue a ordem das faixas. | MVP |
| RF-OVL-07 | Animação de entrada/saída (fade), keyframes de posição, callouts, legendas automáticas. | Futuro |

### 3.8 Efeitos: blur e zoom (RF-FX)

| ID | Requisito | Escopo |
|---|---|---|
| RF-FX-01 | **Blur** de uma região retangular **fixa** durante um intervalo, nos modos *desfoque* ou *pixelização*, com intensidade ajustável. | MVP |
| RF-FX-02 | **Zoom** manual: o usuário marca um retângulo-alvo e um intervalo; o vídeo aproxima suavemente até a área, mantém e volta. | MVP |
| RF-FX-03 | Duração das transições de entrada/saída do zoom ajustável. | MVP |
| RF-FX-04 | Blur com região em movimento (keyframes). | Futuro |
| RF-FX-05 | Zoom automático seguindo o cursor/cliques; destaque de cursor, efeitos de clique, teclas pressionadas. | Futuro (viável no desktop, ver §10) |

### 3.9 Exportação (RF-EXP)

| ID | Requisito | Escopo |
|---|---|---|
| RF-EXP-01 | Exportar o projeto como **MP4 (H.264 + AAC)**. Único formato do MVP. | MVP |
| RF-EXP-02 | O usuário escolhe nome e pasta de destino (padrão: pasta Vídeos/Movies). | MVP |
| RF-EXP-03 | Barra de progresso, tempo estimado e botão de cancelar. Cancelar não deixa arquivo parcial no destino. | MVP |
| RF-EXP-04 | Qualidade: preset único 1080p30 no MVP [Proposta: opções 720p/1080p e qualidade baixa/média/alta no futuro]. | MVP |
| RF-EXP-05 | Ao terminar: botões "Abrir arquivo" e "Mostrar na pasta". | MVP |
| RF-EXP-06 | Exportar só um intervalo; WebM/GIF; outras resoluções/FPS. | Futuro |

### 3.10 Configurações e permissões (RF-CFG)

| ID | Requisito | Escopo |
|---|---|---|
| RF-CFG-01 | Pasta onde ficam gravações e projetos (padrão a definir, ver §11). | MVP |
| RF-CFG-02 | Atalhos globais configuráveis. | MVP |
| RF-CFG-03 | Dispositivo de microfone padrão; áudio do sistema ligado/desligado por padrão. | MVP |
| RF-CFG-04 | Primeira execução: assistente que pede e verifica as permissões do sistema operacional (macOS: Gravação de Tela, Microfone) e explica o motivo de cada uma. | MVP |
| RF-CFG-05 | Se uma permissão for negada, o app mostra exatamente o que falta e como liberar (atalho para a tela de ajustes do SO). | MVP |

---

## 4. Regras lógicas

Estas regras foram desenhadas e, em parte, implementadas e testadas no protótipo (`src/core/recording/clock.ts`, `audio-timeline.ts`, `src/core/analysis/onsets.ts`). Os testes unitários desses arquivos servem de especificação executável.

### 4.1 Relógio da gravação (RL-CLK)

- **RL-CLK-01:** existe **um único relógio** por sessão, compartilhado por vídeo e áudio. Unidade: µs inteiros, base monotônica do SO.
- **RL-CLK-02:** `tempoDeGravação(t) = t − início − totalPausado`.
- **RL-CLK-03:** na pausa, o relógio **congela** no instante da pausa. No resume, `totalPausado += agora − instanteDaPausa`.
- **RL-CLK-04:** pause em estado já pausado e resume em estado já gravando são ignorados (idempotentes).
- **RL-CLK-05:** depois do stop, o relógio fica congelado. Chamar stop pausado equivale a resume + stop sem tempo adicional.
- **RL-CLK-06:** um instante de chegada anterior à pausa continua sendo convertido corretamente (dados em trânsito não "pulam").

### 4.2 Vídeo (RL-VID)

- **RL-VID-01: resolução de saída fixa** durante toda a sessão: **1920×1080**. Cada frame da fonte é **encaixado com letterbox** (escala uniforme `min(1920/w, 1080/h)`, centralizado, barras pretas). Trocar para uma fonte de outra resolução **nunca** altera o tamanho do arquivo.
- **RL-VID-02: taxa máxima de 30 fps.** Frames que chegam a menos de `0,8 × 33,3 ms` do último frame codificado são descartados.
- **RL-VID-03: VFR com preenchimento.** A captura de tela pode entregar frames só quando algo muda. Se passar **> 1 s** sem frame novo, o último quadro é **reemitido** (verificação a cada 250 ms) para que seek e miniaturas funcionem.
- **RL-VID-04:** o timestamp de cada frame é o tempo de gravação **no instante de chegada**, forçado a ser **estritamente crescente** (mínimo 1 ms após o anterior).
- **RL-VID-05: keyframe** forçado no início, a cada **2 s**, a cada **resume** e a cada **troca de fonte**.
- **RL-VID-06: durante a pausa**, os frames recebidos **não** são codificados, mas **atualizam o quadro composto**. Assim o primeiro frame após o resume já mostra a fonte atual, e nunca um resto da fonte antiga.
- **RL-VID-07: sobrecarga:** quando o encoder não acompanha, descartam-se **frames de vídeo, nunca áudio**. Codificações mais lentas que um intervalo de frame são contadas e mostradas como alerta.
- **RL-VID-08:** encoder preferencial: H.264 por **hardware**. Se indisponível, **software**, automaticamente. Só se nenhum H.264 estiver disponível usar outro codec suportado no contêiner MP4 e avisar. *(O spike S3 mostrou que a máquina do usuário pode não expor H.264 por hardware no navegador; no desktop, testar Media Foundation/VideoToolbox.)*
- **RL-VID-09:** parâmetros padrão: H.264 High, **~4 Mbps VBR**, 30 fps, perfil adequado a conteúdo de tela (nitidez de texto).

### 4.3 Áudio (RL-AUD)

- **RL-AUD-01:** formato da gravação: **48 kHz, estéreo, AAC-LC 128 kbps**. Se o AAC estiver indisponível na gravação, usar Opus no MP4; a **exportação é sempre AAC**.
- **RL-AUD-02: faixa contínua:** a faixa de áudio existe e é contínua do início ao fim mesmo sem nenhuma fonte de som (silêncio digital). Nunca há trechos sem áudio no arquivo.
- **RL-AUD-03: timestamps por contagem de amostras:** dentro de um trecho contínuo, `ts = âncora + amostrasDesdeÂncora / taxa`. O jitter de chegada não afeta o áudio.
- **RL-AUD-04: âncora:** no start e em cada resume, `âncora = max(tempoDeGravação(chegada) − duraçãoDoBloco, fimDoÚltimoBloco, 0)`. Nunca há sobreposição nem timestamp negativo.
- **RL-AUD-05: correção de deriva:** se `|fimDoBloco − tempoDeGravação(chegada)| > 80 ms`, re-ancorar (resync) e contar o evento. Deriva atual, deriva máxima e número de resyncs ficam nas estatísticas.
- **RL-AUD-06:** durante a pausa, o áudio recebido é descartado.
- **RL-AUD-07: continuidade na troca de fonte:** o áudio do sistema é **independente** da fonte de vídeo. Trocar de tela para janela (ou entre janelas) **não interrompe** o áudio do sistema nem o microfone.

### 4.4 Troca de fonte (RL-SWT)

Sequência obrigatória:

1. Gravando: **pausar automaticamente** (estado `switching`). O relógio congela.
2. Mostrar o seletor de fonte.
3. Se o usuário **cancelar**: manter a fonte atual.
4. Se escolher uma nova fonte: iniciar a captura nova; **só depois** de ela entregar o primeiro frame, encerrar a captura antiga.
5. Forçar keyframe (RL-VID-05).
6. Se a gravação estava rodando antes da troca, **retomar automaticamente**. Se estava pausada, continuar pausada.

- **RL-SWT-01:** nada do intervalo da troca (seletor aberto, transição) entra no vídeo.
- **RL-SWT-02:** o resultado é **um único arquivo contínuo**, sem concatenação posterior.

### 4.5 Máquina de estados da gravação (RL-STM)

Estados: `idle` · `starting` · `recording` · `paused` · `switching` · `stopping`.

| De | Evento | Para | Observação |
|---|---|---|---|
| idle | Gravar (fonte escolhida) | starting | prepara captura, encoders e arquivo |
| starting | pronto | recording | relógio inicia |
| starting | erro / cancelado | idle | nada é gravado; arquivo removido se vazio |
| recording | Pausar | paused | |
| paused | Continuar | recording | keyframe + re-âncora do áudio |
| recording / paused | Trocar fonte | switching | auto-pause (RL-SWT) |
| switching | fonte escolhida / cancelado | recording ou paused | volta ao estado anterior à troca |
| recording | fonte encerrada | paused | aviso ao usuário (RF-REC-09) |
| recording / paused | Parar | stopping | flush e finalização |
| stopping | finalizado | idle | abre no editor |
| qualquer | erro fatal | idle | arquivo marcado `failed`; o que já foi gravado fica recuperável |

- **RL-STM-01:** só existe **uma sessão** por vez. "Gravar" em estado ≠ `idle` é rejeitado.
- **RL-STM-02:** comandos inválidos para o estado atual são ignorados sem erro (ex.: Pausar em `paused`).

### 4.6 Arquivo da gravação e recuperação (RL-FIL)

- **RL-FIL-01: estrutura em disco** por gravação: `recordings/{id}/source.mp4` e `recordings/{id}/recording.json` (+ `thumbs/` no futuro).
- **RL-FIL-02: ID** = `AAAAMMDD-HHMMSS-xxxx` (data/hora local + 4 caracteres aleatórios). Ordena cronologicamente por nome.
- **RL-FIL-03:** `source.mp4` é **MP4 fragmentado**, com fragmentos de **~1 s**. Cada fragmento completo é tocável sem os seguintes.
- **RL-FIL-04: flush** do arquivo para o disco a cada **≤ 500 ms**.
- **RL-FIL-05:** `recording.json` guarda `{ id, state, createdAt, updatedAt, durationMs, bytes, videoCodec, audioCodec, stats }`, atualizado a cada mudança de estado e a cada **2 s**.
- **RL-FIL-06:** `state` ∈ `recording | paused | finalizing | done | failed`.
- **RL-FIL-07: recuperação:** ao iniciar o app, toda gravação com `state ≠ done` é candidata. Recuperar = ler o fMP4 até o último fragmento íntegro, opcionalmente regravar como MP4 normal, e marcar `done`. A duração real vem do arquivo, não do `recording.json`.
- **RL-FIL-08:** a gravação original **nunca** é modificada pelo editor (RL-PRJ).

### 4.7 Modelo do projeto (RL-PRJ)

Tudo o que tem tempo é um **item numa faixa**. Faixas e itens são tratados de forma uniforme (seleção, arrasto, snap, corte).

```ts
type Micros = number;                     // inteiro, µs
type NRect = { x: number; y: number; w: number; h: number }; // normalizado 0..1 em relação ao quadro de saída
type Animatable<T> = T | Keyframe<T>[];   // MVP usa só T; keyframes entram depois sem migração

Project { id, schemaVersion, name, createdAt, updatedAt,
          output: { width: 1920, height: 1080, fps: 30 },
          assets: Asset[], tracks: Track[] }           // ordem das tracks = ordem de sobreposição
Asset   { id, kind: 'video'|'audio'|'image', path, durationUs, width?, height?, hasAudio }
Track   { id, kind: 'video'|'overlay'|'effect'|'audio', muted?, locked?, hidden?, items: Item[] }

Item base  { id, start: Micros, end: Micros }          // posição na timeline, intervalo [start, end)
Clip       { type:'clip', assetId, sourceIn: Micros, speed: 1, volume: number }
TextItem   { type:'text', rect: Animatable<NRect>, text, style:{font,size,color,bg,align,weight} }
ShapeItem  { type:'arrow'|'rect'|'ellipse', rect: Animatable<NRect>, style:{stroke,width,fill?} }
ZoomItem   { type:'zoom', target: NRect, easeInUs, easeOutUs }
BlurItem   { type:'blur', rect: Animatable<NRect>, mode:'blur'|'pixelate', strength }
```

- **RL-PRJ-01:** todos os tempos em **µs inteiros**; todas as posições e tamanhos **normalizados (0..1)** em relação ao quadro de saída. O projeto independe da resolução.
- **RL-PRJ-02:** um item está visível em `t` se `start ≤ t < end`. Invariante: `end − start ≥ 100 ms` [Proposta].
- **RL-PRJ-03: mapeamento tempo:** para o clip que contém `t`, `tempoFonte = sourceIn + (t − start) × speed` (speed = 1 no MVP).
- **RL-PRJ-04:** na faixa de vídeo, clips **não se sobrepõem** e não há buracos (ripple mantém contiguidade). A duração do projeto é o `end` do último clip.
- **RL-PRJ-05:** o projeto tem `schemaVersion`; abrir uma versão antiga aplica migrações em sequência. Uma versão mais nova que o app abre só para leitura, com aviso.
- **RL-PRJ-06: autosave** com debounce de **1 s** após cada alteração, com escrita atômica (arquivo temporário + rename) para nunca corromper o projeto.

### 4.8 Operações de edição (RL-OPS)

- **RL-OPS-01: dividir** o clip `C` em `t`, com `C.start < t < C.end`: gera `A = {start: C.start, end: t, sourceIn: C.sourceIn}` e `B = {start: t, end: C.end, sourceIn: C.sourceIn + (t − C.start)}`. O conteúdo exibido não muda.
- **RL-OPS-02: aparar** a borda esquerda em `Δ`: `start += Δ`, `sourceIn += Δ`. A borda direita muda só `end`. Limites: `sourceIn ≥ 0` e `sourceIn + (end − start) ≤ duração do asset`.
- **RL-OPS-03: remover o intervalo `[a, b)`** com ripple:
  - clips: as partes dentro de `[a, b)` são removidas (dividindo em `a` e `b` se preciso); tudo com `start ≥ b` recua `b − a`.
  - overlays/efeitos [Proposta]: os inteiramente dentro de `[a, b)` são apagados; os parcialmente sobrepostos são **encurtados**; os depois de `b` **recuam** `b − a`; os que cobrem `[a, b)` inteiro encolhem `b − a`.
- **RL-OPS-04:** mover itens de overlay/efeito no tempo não afeta outros itens. Overlays podem se sobrepor entre si.
- **RL-OPS-05: snap** a ≤ 8 px de distância na escala atual da timeline [Proposta].
- **RL-OPS-06: desfazer/refazer:** cada ação do usuário é **uma** entrada no histórico (um arrasto inteiro = uma entrada, não uma por movimento). O histórico vale para a sessão do editor.

### 4.9 Renderização (RL-RND)

- **RL-RND-01:** existe **uma única função** `renderFrame(projeto, t) → quadro`, usada **igualmente** no preview e na exportação.
- **RL-RND-02: ordem de composição** em cada `t`:
  1. Quadro da fonte (RL-PRJ-03).
  2. Transformação de **zoom**, que afeta o vídeo e também o **blur** (o blur acompanha o conteúdo).
  3. **Blur**.
  4. **Overlays** (texto/formas), que **não** são afetados pelo zoom (ficam fixos na tela), na ordem das faixas.
- **RL-RND-03: zoom:**
  - O alvo é ajustado para a proporção 16:9 (expandido em torno do centro e limitado ao quadro). Zoom máximo de 4× [Proposta].
  - Entrada: em `[start, start + easeIn)`, interpola o retângulo visível de "quadro inteiro" até o alvo com `easeInOutCubic`.
  - Mantém o alvo até `end − easeOut`; depois interpola de volta até o quadro inteiro em `end`.
  - Padrão: `easeIn = easeOut = 400 ms` [Proposta]. Zooms sobrepostos não são permitidos [Proposta].
- **RL-RND-04: blur:** aplicado só dentro de `rect`. No modo *pixelate*, o tamanho do bloco é proporcional à intensidade. Bordas nítidas no MVP.
- **RL-RND-05:** texto renderizado com a mesma fonte no preview e no export (fontes empacotadas com o app, sem depender das fontes do sistema).

### 4.10 Exportação (RL-EXP)

- **RL-EXP-01: saída:** MP4, H.264 + AAC-LC 48 kHz estéreo, 1920×1080, **30 fps constantes**, *faststart* (metadados no início).
- **RL-EXP-02:** cada quadro de saída em `t = n / 30` é produzido por `renderFrame`.
- **RL-EXP-03: áudio** cortado nos mesmos pontos do vídeo, com **fade de 10 ms** em cada ponto de corte para evitar estalos [Proposta].
- **RL-EXP-04:** escrever num arquivo temporário e só renomear para o destino quando concluir. Cancelar ou falhar apaga o temporário.
- **RL-EXP-05:** a duração exportada é igual à duração do projeto (± 1 quadro).

---

## 5. Requisitos não funcionais

| ID | Requisito |
|---|---|
| RNF-01 | **Duração típica:** até 15 min por gravação, 1080p30 (~100–500 MB). Deve funcionar também para 1 h+. |
| RNF-02 | **Sincronismo A/V:** variação do offset áudio−vídeo ≤ **33 ms** (1 quadro) ao longo de 15 min com 5 pausas. Drift ≈ 0 ms/min. |
| RNF-03 | **Perda máxima em crash:** ≤ 2 s de gravação. |
| RNF-04 | **Captura sem perdas perceptíveis:** em máquina comum, < 1% de frames descartados a 1080p30. |
| RNF-05 | **Exportação:** 15 min de 1080p em **menos que o tempo real** com encoder de hardware. Com software, informar a estimativa. |
| RNF-06 | **Memória:** editor < 1 GB de RAM com gravação de 500 MB (nunca carregar o vídeo inteiro na memória). |
| RNF-07 | **Editor responsivo:** seek com resposta < 200 ms; scrub na timeline fluido. |
| RNF-08 | **Privacidade:** nenhuma conexão de rede, telemetria ou analytics. Nada sai da máquina. Se houver auto-update no futuro, ele baixa o app e não envia dados. |
| RNF-09 | **Segurança em repouso:** arquivos não são criptografados pelo app; a proteção depende da criptografia de disco do SO (BitLocker/FileVault). Documentar isso para o usuário. |
| RNF-10 | **Integridade:** nenhuma operação corrompe a gravação original ou o projeto (escritas atômicas, original somente leitura). |
| RNF-11 | **Idioma:** interface em português (pt-BR). |
| RNF-12 | **Instalação:** instalador para Windows e app para macOS (assinatura/notarização a definir). |

---

## 6. Critérios de aceite (testes de validação)

Herdados dos spikes S1–S6, reescritos para o desktop:

| # | Cenário | Passa se |
|---|---|---|
| A1 | Gravar 20 s de **tela inteira**, de **uma janela** e de **outro monitor**, com som tocando e mic ligado. | Vídeo nítido; áudio do sistema e voz presentes; controles do app ausentes do vídeo. |
| A2 | Gravando, trocar Tela → Janela A → Janela B (resoluções diferentes) e voltar. | Um arquivo; nenhum quadro da fonte antiga após a troca; áudio do sistema contínuo. |
| A3 | Fechar a janela gravada durante a gravação. | Gravação pausa e o app avisa; dá para trocar a fonte e continuar. |
| A4 | Matar o processo do app no meio de uma gravação de 30 s e reabrir. | O app oferece recuperação; o arquivo toca até os últimos ≤ 2 s. |
| A5 | **Claquete:** página/vídeo que pisca branco + bipe 1 kHz/100 ms a cada 2 s. Gravar 15 min com 5 pausas, mic desligado, e analisar (detecção de flashes por luminância e de bipes por RMS em janelas de 5 ms, pareamento ±0,5 s). | Variação do offset ≤ 33 ms; drift ≈ 0. |
| A6 | Editar: 3 cortes, 2 textos, 1 seta, 1 blur e 1 zoom; exportar. | O export toca no player do SO, no VLC e no WhatsApp; overlays nos tempos certos; o preview bate com o export; sincronismo labial correto. |
| A7 | Fechar o app no meio da edição e reabrir. | Projeto intacto até a última alteração (≤ 1 s). |
| A8 | Exportar e cancelar no meio. | Nenhum arquivo parcial no destino. |

> O protótipo web/extensão já tem a claquete e o analisador ([src/entrypoints/clapper](../src/entrypoints/clapper), [src/core/analysis](../src/core/analysis)). A lógica de detecção e pareamento ([onsets.ts](../src/core/analysis/onsets.ts)) pode ser portada como está.

---

## 7. Fora do MVP (roadmap sugerido)

1. Webcam como faixa separada (bolha).
2. Destaque de cursor, efeitos de clique e teclas pressionadas *(agora viável: ver §10)*.
3. Zoom automático seguindo o cursor.
4. Keyframes (blur e texto em movimento), animações de entrada/saída.
5. Áudio em faixas separadas (mic × sistema) e ajuste de volume por trecho.
6. Velocidade de clip, transições, várias faixas de vídeo, importar mídia.
7. Legendas automáticas com transcrição local.
8. Captura de região; exportar intervalo; WebM/GIF; outras resoluções/FPS.

---

## 8. O que a mudança para desktop altera

| Tema | No navegador (descartado) | No desktop (novo requisito/oportunidade) |
|---|---|---|
| Seletor de fonte | Seletor nativo do Chrome | **O app desenha o próprio seletor** com miniaturas (RF-SRC-01..03) |
| Áudio do sistema | Só Windows + tela inteira; Mac sem suporte | **Windows e macOS**, independente da fonte de vídeo (RL-AUD-07) |
| Controles fora do vídeo | Popup/badge da extensão | **Excluir as janelas do app da captura** (RF-REC-08) |
| Atalhos globais | `chrome.commands` | Atalhos globais do SO (RF-REC-05/06) |
| Permissões | Prompt do navegador | macOS: Gravação de Tela + Microfone (+ Acessibilidade para teclas no futuro); Windows: microfone (RF-CFG-04/05) |
| Armazenamento | OPFS (cota do navegador, ~2 GB observados) | **Pasta no disco**, visível no Explorer/Finder (RF-CFG-01, RF-LIB-04) |
| Encoder | WebCodecs; H.264 só por software na máquina do usuário | Encoders do SO (Media Foundation / VideoToolbox) ou FFmpeg, com fallback (RL-VID-08) |
| Cursor/cliques/teclas | Impossível fora de abas | **Viável** (hooks de entrada do SO); ver roadmap |
| Gravação sem janela | Offscreen document | Processo do app em segundo plano + ícone na bandeja |

---

## 9. Reaproveitamento do protótipo

| Arquivo | Reaproveitável como |
|---|---|
| [clock.ts](../src/core/recording/clock.ts) + teste | Especificação e código de RL-CLK (direto se a stack for TypeScript) |
| [audio-timeline.ts](../src/core/recording/audio-timeline.ts) + teste | RL-AUD-03..05 e RL-VID-04 |
| [onsets.ts](../src/core/analysis/onsets.ts) + teste | Analisador de sincronismo do critério A5 |
| [recorder.worker.ts](../src/core/recording/recorder.worker.ts) | Referência do pipeline (letterbox, repetição de frame, keyframes, pausa) |
| [engine.ts](../src/core/recording/engine.ts) | Referência da troca de fonte com áudio contínuo |
| [opfs.ts](../src/core/storage/opfs.ts) | Formato de `recording.json` e ID (RL-FIL) |

---

## 10. Riscos conhecidos

1. **Encoder por hardware indisponível** (S3): o encode por software a 1080p30 consome bastante CPU. Mitigação: fallback automático + alerta de sobrecarga + medir no hardware do usuário.
2. **Eco** do mic com áudio do sistema em alto-falantes: recomendar fone; o cancelamento de eco ajuda só em parte.
3. **Permissões no macOS** exigem reiniciar o app depois de concedidas (Gravação de Tela). O assistente precisa lidar com isso.
4. **Assinatura e notarização** no macOS (e SmartScreen no Windows) afetam a instalação, mesmo para uso pessoal.

---

## 11. Decisões pendentes para a versão desktop

| # | Decisão | Opções / observação |
|---|---|---|
| D1 | **Stack** | Ex.: Electron (reusa TS/React e o código do protótipo), Tauri (Rust + web UI, mais leve), nativo por plataforma. Não decidido. |
| D2 | **Prioridade do macOS** | Paridade total com Windows ou secundário? Versão mínima (ex.: macOS 13+ para áudio do sistema via ScreenCaptureKit). |
| D3 | **Pasta padrão** de gravações/projetos | Ex.: `Vídeos/Video Play` (Windows) e `Movies/Video Play` (macOS). |
| D4 | **Recursos que viraram viáveis** | Destaque de cursor/cliques/teclas e áudio em faixas separadas: continuam fora do MVP ou entram? |
| D5 | **Valores [Proposta]** deste documento | Contagem regressiva, ocultar cursor, duração padrão do texto, easing do zoom, regras de ripple de overlays, fade nos cortes, limites de disco. |
| D6 | **Distribuição** | Instalação manual vs. instalador assinado; auto-update. |
