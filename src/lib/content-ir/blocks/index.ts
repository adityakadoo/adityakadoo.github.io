import { registerBlock } from '../registry';
import { calloutAdapter } from './callout';
import { clipAdapter } from './clip';
import { diagramAdapter } from './diagram';
import { interactiveAdapter } from './interactive';
import { mapAdapter } from './map';
import { mermaidAdapter } from './mermaid';
import { plotAdapter } from './plot';
import { sceneAdapter } from './scene';
import { derivationAdapter } from './derivation';
import { statAdapter } from './stat';

export function registerAllBlocks(): void {
  registerBlock(diagramAdapter);
  registerBlock(calloutAdapter);
  registerBlock(clipAdapter);
  registerBlock(plotAdapter);
  registerBlock(statAdapter);
  registerBlock(mermaidAdapter);
  registerBlock(mapAdapter);
  registerBlock(sceneAdapter);
  registerBlock(interactiveAdapter);
  registerBlock(derivationAdapter);
}

registerAllBlocks();
