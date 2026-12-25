export const shortcuts = {
  find: { label: 'Find functions, commands and examples', keys: 'K', alternate: '/' },
  sheets: { label: 'Open Sheets & Examples', keys: 'Alt+O' },
  save: { label: 'Save sheet', keys: 'S', alternate: 'Alt+S' },
  history: { label: 'Open History', keys: 'Alt+Y' },
  keypad: { label: 'Show or hide the keypad', keys: 'Alt+Shift+K' },
  newSheet: { label: 'New sheet', keys: 'Alt+Shift+N' },
  clear: { label: 'Clear sheet', keys: 'Alt+Backspace' },
  undo: { label: 'Undo', keys: 'Z' },
  redo: { label: 'Redo', keys: 'Shift+Z' },
  json: { label: 'Export JSON', keys: 'Alt+Shift+E' },
  print: { label: 'Print or save as PDF', keys: 'P' },
} as const;

type Shortcut = keyof typeof shortcuts;
const chords = new Map(
  (Object.keys(shortcuts) as Shortcut[]).flatMap((id) => {
    const shortcut = shortcuts[id];
    const keys = 'alternate' in shortcut ? [shortcut.keys, shortcut.alternate] : [shortcut.keys];
    return keys.map((key) => [key.toLowerCase(), id] as const);
  }),
);

type ShortcutEvent = Pick<KeyboardEvent, 'defaultPrevented' | 'isComposing' | 'getModifierState' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'code' | 'key'>;

export function workspaceChord(e: ShortcutEvent): string | undefined {
  if (e.defaultPrevented || e.isComposing || e.getModifierState('AltGraph') || !(e.metaKey || e.ctrlKey)) return;
  // Option modifies the reported letter on Mac, and non-Latin layouts report non-ASCII letters for Ctrl chords.
  const useCode = e.code.startsWith('Key') && (e.altKey || !/^[\x20-\x7e]$/.test(e.key));
  const key = useCode ? e.code.slice(3) : e.key;
  return `${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key.toLowerCase()}`;
}

export const shortcutFor = (chord: string): Shortcut | undefined => chords.get(chord);
export const formatShortcut = (keys: string, apple: boolean) =>
  `${apple ? 'Cmd' : 'Ctrl'}+${apple ? keys.replace('Alt+', 'Option+') : keys}`;
export const shortcutAria = (keys: string) => `Control+${keys} Meta+${keys}`;
