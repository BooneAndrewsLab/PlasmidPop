import type { ViewMode } from '../state/editorStore';
import type { ToolbarIconName } from './ToolbarIcon';

/** The three views in the switch's order, with the drawing each is shown by. */
export const VIEWS: readonly { mode: ViewMode; label: string; icon: ToolbarIconName }[] = [
  { mode: 'sequence', label: 'Sequence', icon: 'viewSequence' },
  { mode: 'map', label: 'Map', icon: 'viewMap' },
  { mode: 'both', label: 'Both', icon: 'viewBoth' },
];
