/**
 * Janela auxiliar aberta pelo service worker (atalhos de teclado): o seletor do desktopCapture
 * precisa de uma página para ancorar. Escolhe a fonte, envia ao SW e fecha.
 */
import { pickDesktopSource } from '@/core/recording/capture';
import type { BgRequest, RecOptions } from '@/core/recording/protocol';

const action = new URLSearchParams(location.search).get('action');
const send = (msg: BgRequest) => chrome.runtime.sendMessage(msg);

(async () => {
  const pick = await pickDesktopSource();
  try {
    if (action === 'start') {
      if (pick) {
        const { opts } = await chrome.storage.local.get('opts');
        await send({ target: 'bg', type: 'start', opts: { mic: true, monitor: false, ...(opts as Partial<RecOptions>) }, pick });
      } else {
        await send({ target: 'bg', type: 'start-cancel' });
      }
    } else if (action === 'switch') {
      await send({ target: 'bg', type: 'switch-end', pick });
    }
  } catch (e) {
    document.getElementById('msg')!.textContent = `Erro: ${e instanceof Error ? e.message : String(e)}`;
    return;
  }
  window.close();
})();
