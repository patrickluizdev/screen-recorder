/** App web: mesma UI e mesmo motor de gravação da extensão, rodando direto na página. */
import { WebController } from '@/ui/controllers';
import { mountSpikesApp } from '@/ui/spikes-app';

mountSpikesApp(document.getElementById('app')!, new WebController('/clapper.html'));
