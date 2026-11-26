/**
 * Service worker: orquestrador. Não segura mídia (MV3 pode encerrá-lo a qualquer momento).
 * - Recebe a fonte escolhida (streamId) de uma página e a repassa ao offscreen.
 *   (O seletor não abre a partir do SW — spike S1; para atalhos, abrimos a janela picker.html.)
 * - Espelha o estado da gravação (chrome.storage.session) e atualiza o badge.
 * - Atalhos globais (chrome.commands).
 */
import type { BgRequest, OffscreenRequest, RecOptions, RecState, RecStats, StatusEvent } from '@/core/recording/protocol';
import { newRecordingId } from '@/core/storage/opfs';

type Mirror = { state: RecState; stats?: RecStats; wasPausedBeforeSwitch?: boolean; pickerWindowId?: number };
type Result = { ok: boolean; error?: string; [k: string]: unknown };

const OFFSCREEN_URL = 'offscreen.html';
const DEFAULT_OPTS: RecOptions = { mic: true, monitor: false };

export default defineBackground(() => {
  chrome.action.onClicked.addListener(() => {
    void chrome.tabs.create({ url: chrome.runtime.getURL('/spikes.html') });
  });

  chrome.runtime.onMessage.addListener((msg: BgRequest | StatusEvent, _sender, sendResponse) => {
    if (msg?.target === 'status') {
      void onStatus(msg);
      return false;
    }
    if (msg?.target !== 'bg') return false;
    handle(msg).then(sendResponse, (e) => sendResponse({ ok: false, error: errMsg(e) }));
    return true;
  });

  chrome.commands.onCommand.addListener(async (command) => {
    const { state } = await getMirror();
    try {
      if (command === 'toggle-recording') {
        if (state === 'idle') await handle({ target: 'bg', type: 'start', opts: await getOpts() });
        else if (state === 'recording' || state === 'paused') await handle({ target: 'bg', type: 'stop' });
      } else if (command === 'toggle-pause') {
        if (state === 'recording') await handle({ target: 'bg', type: 'pause' });
        else if (state === 'paused') await handle({ target: 'bg', type: 'resume' });
      } else if (command === 'switch-source') {
        if (state === 'recording' || state === 'paused') {
          await handle({ target: 'bg', type: 'switch-begin' });
          await openPicker('switch');
        }
      }
    } catch (e) {
      console.error('[bg] comando falhou', command, e);
    }
  });

  // Janela do seletor fechada sem escolher: desfaz o estado intermediário.
  chrome.windows.onRemoved.addListener(async (windowId) => {
    const m = await getMirror();
    if (m.pickerWindowId !== windowId) return;
    await setMirror({ ...m, pickerWindowId: undefined });
    if (m.state === 'starting') await handle({ target: 'bg', type: 'start-cancel' });
    if (m.state === 'switching') await handle({ target: 'bg', type: 'switch-end', pick: null });
  });

  // Se o SW reiniciar sem offscreen vivo, o estado espelhado está obsoleto.
  void (async () => {
    if (!(await chrome.offscreen.hasDocument())) await setMirror({ state: 'idle' });
    else await renderBadge(await getMirror());
  })();
});

async function handle(msg: BgRequest): Promise<Result> {
  const mirror = await getMirror();
  switch (msg.type) {
    case 'get-status':
      return { ok: true, ...mirror };

    case 'start': {
      if (mirror.state !== 'idle' && mirror.state !== 'starting') {
        throw new Error(`gravação já em andamento (${mirror.state})`);
      }
      await chrome.storage.local.set({ opts: msg.opts });
      if (!msg.pick) {
        // Atalho: a escolha da fonte acontece na janela picker.html, que reenvia "start" com o pick.
        await setMirror({ state: 'starting' });
        await openPicker('start');
        return { ok: true, pending: true };
      }
      await setMirror({ ...mirror, state: 'starting' });
      try {
        await ensureOffscreen();
        const recordingId = newRecordingId();
        const res = await toOffscreen({ target: 'offscreen', type: 'start', recordingId, ...msg.pick, opts: msg.opts });
        if (!res.ok) await setMirror({ state: 'idle' });
        return { ...res, recordingId };
      } catch (e) {
        await setMirror({ state: 'idle' });
        throw e;
      }
    }

    case 'start-cancel':
      if (mirror.state === 'starting') await setMirror({ state: 'idle' });
      return { ok: true };

    case 'pause':
      return toOffscreen({ target: 'offscreen', type: 'pause' });

    case 'resume':
      return toOffscreen({ target: 'offscreen', type: 'resume' });

    case 'switch-begin': {
      if (mirror.state !== 'recording' && mirror.state !== 'paused') throw new Error('nenhuma gravação ativa');
      const wasPaused = mirror.state === 'paused';
      // Auto-pause durante o seletor: nada do "meio da troca" entra no vídeo.
      if (!wasPaused) await toOffscreen({ target: 'offscreen', type: 'pause' });
      await setMirror({ ...(await getMirror()), state: 'switching', wasPausedBeforeSwitch: wasPaused });
      return { ok: true };
    }

    case 'switch-end': {
      if (mirror.state !== 'switching') return { ok: false, error: 'nenhuma troca em andamento' };
      let res: Result = { ok: true, cancelled: !msg.pick };
      try {
        if (msg.pick) res = await toOffscreen({ target: 'offscreen', type: 'switch', ...msg.pick });
      } finally {
        await setMirror({ ...(await getMirror()), state: 'paused' });
        if (!mirror.wasPausedBeforeSwitch) await toOffscreen({ target: 'offscreen', type: 'resume' });
      }
      return res;
    }

    case 'stop': {
      const res = await toOffscreen({ target: 'offscreen', type: 'stop' });
      await chrome.offscreen.closeDocument().catch(() => undefined);
      await setMirror({ state: 'idle', stats: res.stats as RecStats | undefined });
      return res;
    }
  }
}

async function openPicker(action: 'start' | 'switch'): Promise<void> {
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL(`/picker.html?action=${action}`),
    type: 'popup',
    width: 460,
    height: 220,
    focused: true,
  });
  await setMirror({ ...(await getMirror()), pickerWindowId: win?.id });
}

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA, chrome.offscreen.Reason.DISPLAY_MEDIA],
    justification: 'Captura e codificação da gravação de tela.',
  });
}

async function toOffscreen(msg: OffscreenRequest): Promise<Result> {
  const res = (await chrome.runtime.sendMessage(msg)) as Result | undefined;
  if (res && !res.ok) console.warn('[bg] offscreen respondeu erro', msg.type, res.error);
  return res ?? { ok: false, error: 'offscreen não respondeu' };
}

async function onStatus(ev: StatusEvent): Promise<void> {
  if (ev.type !== 'state') return;
  const mirror = await getMirror();
  // Durante a troca o offscreen reporta "paused"; o badge mostra "switching".
  const state = mirror.state === 'switching' && ev.state === 'paused' ? 'switching' : ev.state;
  await setMirror({ ...mirror, state, stats: ev.stats ?? mirror.stats });
}

async function getMirror(): Promise<Mirror> {
  const { rec } = await chrome.storage.session.get('rec');
  return (rec as Mirror | undefined) ?? { state: 'idle' };
}

async function setMirror(m: Mirror): Promise<void> {
  await chrome.storage.session.set({ rec: m });
  await renderBadge(m);
}

async function getOpts(): Promise<RecOptions> {
  const { opts } = await chrome.storage.local.get('opts');
  return { ...DEFAULT_OPTS, ...(opts as Partial<RecOptions> | undefined) };
}

async function renderBadge(m: Mirror): Promise<void> {
  const fmt = (ms = 0) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const map: Record<RecState, { text: string; color: string }> = {
    idle: { text: '', color: '#000' },
    starting: { text: '…', color: '#6b7280' },
    recording: { text: fmt(m.stats?.elapsedMs), color: '#dc2626' },
    paused: { text: '❚❚', color: '#d97706' },
    switching: { text: '⇄', color: '#2563eb' },
    stopping: { text: '■', color: '#6b7280' },
  };
  const b = map[m.state];
  await chrome.action.setBadgeText({ text: b.text });
  await chrome.action.setBadgeBackgroundColor({ color: b.color });
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
