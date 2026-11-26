import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Video Play',
    description: 'Gravação de tela e edição de vídeo 100% local.',
    minimum_chrome_version: '130',
    permissions: [
      'offscreen',
      'desktopCapture',
      'tabCapture',
      'storage',
      'unlimitedStorage',
      'downloads',
    ],
    action: { default_title: 'Video Play' },
    commands: {
      'toggle-recording': {
        suggested_key: { default: 'Alt+Shift+R' },
        description: 'Iniciar / parar gravação',
      },
      'toggle-pause': {
        suggested_key: { default: 'Alt+Shift+P' },
        description: 'Pausar / continuar gravação',
      },
      'switch-source': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Trocar fonte de captura',
      },
    },
  },
});
