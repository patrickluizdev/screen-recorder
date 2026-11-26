import { ExtensionController } from '@/ui/controllers';
import { mountSpikesApp } from '@/ui/spikes-app';

mountSpikesApp(document.getElementById('app')!, new ExtensionController());
