import { describe, expect, it, vi } from 'vitest';
import { isSameSheet, loadInitialDoc, makeExprRow, normalizeWebDoc, parseWebSheet, sameRows, saveDocToStorage, STORAGE_KEYS } from '../src/app/store';
import { evaluateDocument, MAX_SHEET_ROWS } from '../src/engine/document';
import { cleanBody, sheetAsText, sheetStore, tableAsCsv, type DocRow } from '../src/ui/document';
import { expressionLink, readLinkQueries } from '../src/ui/links';
import { fileStem } from '../src/app/download';
import { formatShortcut, shortcutFor, shortcuts, workspaceChord } from '../src/app/shortcuts';
import { wholeAwareRange } from '../src/ui/slider';

describe('sheet I/O', () => {
  it('round-trips supported document fields and strips unsafe or damaged input', () => {
    const doc = normalizeWebDoc({
      rows: [
        { id: 'slider', text: 'a = 2', color: 3, hidden: true, slider: { min: -6, max: 12, step: 0.5 }, open: true },
        { id: 'shade', text: 'normaldist(0,1)', dist: { cdf: true, min: '-1', max: '2' }, color: 4 },
        { id: 'table', kind: 'table', columns: [{ header: 'n', cells: ['1', '2'] }], hidden: true, color: 5 },
      ],
      settings: { deg: false, complex: true, lineNames: true },
      display: { places: 2, exact: true, percent: true, fullDigits: false, fullInput: true },
      ui: { mode: 'light', contrast: true, pureBlack: false, color: 'violet', graph: true, view: 'graph' },
    });
    expect(parseWebSheet('\uFEFF \n' + JSON.stringify(doc))?.doc).toEqual(doc);
    const dirty = parseWebSheet(`{
      "__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},
      "rows":[{"id":"x","text":"a = 2","color":1e99,"slider":{"min":-1e308,"max":1e308,"step":1}},
        {"id":"x","text":"2"},{"id":"  ","kind":"table","columns":[false,{"header":"x","cells":[5,null,{},1e999]},{"cells":"broken"}]},
        {"kind":"table","columns":5},{"kind":"expr","text":5}],
      "display":{"places":-1},"ui":{"mode":"constructor","contrast":"yes","graphBlock":{"x":0,"y":0,"w":-1,"h":100}}
    }`)?.doc;
    expect(dirty?.rows.map(({ id }) => id)).toEqual(['x', expect.any(String), expect.any(String)]);
    expect(new Set(dirty?.rows.map(({ id }) => id)).size).toBe(3);
    expect(dirty?.rows[0]).toEqual({ kind: 'expr', id: 'x', color: 0, text: 'a = 2' });
    expect(dirty?.rows[2]).toMatchObject({ kind: 'table', columns: [{ header: 'x', cells: ['5', '', '', ''] }, { header: '', cells: [] }] });
    expect(dirty?.ui).toEqual({});
    expect(dirty?.display.places).toBeNull();
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('repairs IDs without taking a later ID which will be truncated', () => {
    const later = 'x'.repeat(128);
    const generate = vi.fn().mockReturnValueOnce(later).mockReturnValueOnce('fresh');
    const { rows } = cleanBody({
      rows: [{ text: '1' }, { id: later + 'suffix', text: '2' }],
    }, generate, () => ({ kind: 'expr', id: 'blank', text: '', color: 0 }));
    expect(rows.map((r) => r.id)).toEqual(['fresh', later]);
    expect(parseWebSheet('[]')).toBeNull();
    expect(parseWebSheet(' \uFEFF ')).toBeNull();
  });

  it('counts readable rows toward the limit in a mixed-version sheet', () => {
    const doc = parseWebSheet(JSON.stringify({
      app: 'slopculator',
      version: 9,
      future: { metadata: 1 },
      rows: [
        { text: 'a = 2', slider: { min: 8, max: 1, step: 0 }, futureStyle: 'wide' },
        ...Array(MAX_SHEET_ROWS).fill({ kind: 'future' }),
        { kind: 'table', columns: [null, { header: 'x', cells: [3, null, 'a+1'] }] },
        { text: '42' },
      ],
    }))?.doc;
    expect(doc?.rows).toEqual([
      { id: expect.any(String), color: 0, kind: 'expr', text: 'a = 2' },
      { id: expect.any(String), color: MAX_SHEET_ROWS + 1, kind: 'table', columns: [{ header: 'x', cells: ['3', '', 'a+1'] }] },
      { id: expect.any(String), color: MAX_SHEET_ROWS + 2, kind: 'expr', text: '42' },
    ]);
    expect(parseWebSheet(JSON.stringify({ rows: Array(MAX_SHEET_ROWS + 1).fill({ text: '1' }) }))?.doc.rows)
      .toHaveLength(MAX_SHEET_ROWS);
  });

  it('copies answers by row ID when evaluation filters out empty lines', () => {
    const doc = normalizeWebDoc({ rows: [{ text: '2+2' }, { text: '' }, { text: '6*7' }, { text: '' }] });
    const results = evaluateDocument(doc.rows.filter((r) => r.kind === 'expr' && r.text), doc.settings);
    expect(sheetAsText(doc.rows, results, doc.display)).toBe('1. 2+2  -> 4\n2. \n3. 6*7  -> 42');
  });

  it('keeps raw, computed and blank data cells and escapes table delimiters', () => {
    const doc = normalizeWebDoc({ rows: [
      { kind: 'table', columns: [
        { header: 'n', cells: ['1+1', '', '3', ''] },
        { header: 'n^2', cells: [] },
        { header: 'notes', cells: ['"one,two"', '', 'a\r\nb\tc'] },
        { header: 'Title, "B"', cells: [] },
      ] },
      { text: 'y = x', hidden: true }, { text: '1/0' },
    ], display: { places: 2 } });
    const results = evaluateDocument(doc.rows, doc.settings);
    const table = doc.rows[0];
    if (table.kind !== 'table') throw new Error('Missing table fixture');
    expect(tableAsCsv(table, results[0])).toBe('n,n^2,notes,"Title, ""B"""\r\n1+1,4,"""one,two""",\r\n,,,\r\n3,9,"a\r\nb\tc",\r\n');
    expect(sheetAsText(doc.rows, results, doc.display)).toMatch(/1\+1\t4\.00\t"one,two"\t\n\t\t\t\n3\t9\.00\ta b c\t\n2\. y = x\n3\. 1\/0  -> error:/);
    expect(tableAsCsv({ ...table, columns: [{ header: '', cells: [] }] }, undefined)).toBe('\r\n');
  });

  it('generates links the importer can read and explains when source cannot fit', () => {
    const base = 'https://example.test/app?theme=light#old';
    const row = (text: string) => ({ kind: 'expr' as const, id: 'line', text });
    const lines = ['a = 2', 'a+2', '# & + % ? # ñ'];
    const link = expressionLink(lines.map(row), base);
    expect(link).toHaveProperty('url');
    if ('message' in link) throw new Error(link.message);
    const parsed = new URL(link.url);
    expect(parsed.search).toBe('?theme=light');
    expect(readLinkQueries(parsed.hash)).toEqual({ lines, malformed: 0, oversized: false });
    for (const rows of [[row(' ')], [row('x'.repeat(1001))], Array(51).fill(row('1')), [row('a=1'), row('a=2')],
      [row('\ud800')], [{ kind: 'table' as const, id: 'table', columns: [] }]]) {
      expect(expressionLink(rows)).toHaveProperty('message');
    }
  });

  it('keeps download filenames within platform limits', () => {
    expect(fileStem('...')).toBe('slopculator');
    expect(fileStem(' A/B?C ')).toBe('A-B-C');
    expect(Buffer.byteLength(fileStem('🧮'.repeat(100)) + '-2026-12-07-01-02-03.json')).toBeLessThan(255);
  });

  it('matches displayed shortcuts with physical Option keys and ignores AltGraph and composition', () => {
    expect(formatShortcut(shortcuts.json.keys, true)).toBe('Cmd+Option+Shift+E');
    expect(formatShortcut(shortcuts.json.keys, false)).toBe('Ctrl+Alt+Shift+E');
    const options = { key: '´', code: 'KeyE', altKey: true, shiftKey: true, metaKey: true, ctrlKey: false, isComposing: false, defaultPrevented: false, getModifierState: () => false };
    expect(shortcutFor(workspaceChord(options)!)).toBe('json');
    expect(shortcutFor('/')).toBe('find');
    expect(workspaceChord({ ...options, getModifierState: (key) => key === 'AltGraph' })).toBeUndefined();
    expect(workspaceChord({ ...options, isComposing: true })).toBeUndefined();
  });

  it('keeps a document and its current name in the same write, with a legacy fallback', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    };
    vi.stubGlobal('localStorage', storage);
    try {
      const source = normalizeWebDoc({ rows: [{ text: '6*7' }] });
      storage.setItem(STORAGE_KEYS.document, JSON.stringify(source));
      storage.setItem(STORAGE_KEYS.current, 'Old name');
      expect(loadInitialDoc()).toEqual({ doc: source, sheetName: 'Old name', restored: true });
      expect(saveDocToStorage(source, 'New name')).toBe(true);
      expect(loadInitialDoc()).toEqual({ doc: source, sheetName: 'New name', restored: true });
      expect(saveDocToStorage(source, null)).toBe(true);
      expect(loadInitialDoc()).toEqual({ doc: source, sheetName: null, restored: true });
      const library = sheetStore(storage, STORAGE_KEYS.sessions, normalizeWebDoc);
      storage.setItem(STORAGE_KEYS.sessions, JSON.stringify([{ name: 'Broken', doc: [] }, { name: 'New', doc: source }]));
      expect(library.load().map((s) => s.name)).toEqual(['New']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the saved library when a read fails and backs up damaged lists on the next write', () => {
    const key = STORAGE_KEYS.sessions;
    const data = new Map<string, string>([[key, '{damaged']]);
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, value: string) => { data.set(k, value); },
      removeItem: (k: string) => { data.delete(k); },
    };
    const source = normalizeWebDoc({ rows: [{ text: '42' }] });
    const unreadable = sheetStore({ ...storage, getItem: () => { throw new Error('Disabled'); } }, key, normalizeWebDoc);
    expect(unreadable.load()).toEqual([]);
    expect(() => unreadable.write('New', source)).toThrow();
    expect(data.get(key)).toBe('{damaged');
    const library = sheetStore(storage, key, normalizeWebDoc);
    expect(library.load()).toEqual([]);
    expect(data.size).toBe(1);
    expect(library.write('New', source)).toEqual([expect.objectContaining({ name: 'New', doc: source })]);
    expect([...data.entries()].some(([k, v]) => k.startsWith(key + ':damaged:') && v === '{damaged')).toBe(true);
  });

  it('restores a deleted sheet in order without rewriting unrelated raw library entries', () => {
    const key = STORAGE_KEYS.sessions;
    const legacy = { name: 'Legacy', doc: { version: 1, rows: [{ text: '6*7' }] } };
    const future = { name: 'Future', doc: { version: 9, rows: [{ kind: 'future', formula: '123' }] } };
    const current = { name: 'Current', doc: { rows: [{ text: '3' }], future: true } };
    const data = new Map<string, string>([[key, JSON.stringify([legacy, future, current, null])]]);
    const library = sheetStore({
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, v); },
      removeItem: (k) => { data.delete(k); },
    }, key, normalizeWebDoc);
    const removed = library.load()[0];
    library.remove(removed.name);
    expect(library.insert(removed, 0).map(({ name }) => name)).toEqual(['Legacy', 'Current']);
    expect(JSON.parse(data.get(key)!)).toEqual([future, removed, current, null]);
    library.write('Legacy', removed.doc);
    expect(JSON.parse(data.get(key)!).slice(1)).toEqual([future, current, null]);
  });

  it('uses the latest saved list for each tab and never recreates a removed sheet on autosave', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    };
    const first = sheetStore(storage, 'sheets', normalizeWebDoc);
    const second = sheetStore(storage, 'sheets', normalizeWebDoc);
    const a = normalizeWebDoc({ rows: [{ id: 'a', text: '2+2' }] });
    const b = normalizeWebDoc({ rows: [{ id: 'b', text: '3+3' }] });
    expect(second.load()).toEqual([]);
    first.write('A', a);
    second.write('B', b);
    first.update('First', a, 'A');
    second.update('Second', b, 'B');
    expect(first.load().map(({ name, doc }) => {
      const row = doc.rows[0];
      return [name, row.kind === 'expr' && row.text];
    }))
      .toEqual([['Second', '3+3'], ['First', '2+2']]);
    first.remove('Second');
    second.write('First copy', a);
    expect(second.update('Second', b)).toBeNull();
    expect(second.update('Renamed again', b, 'B')).toBeNull();
    expect(first.load().map(({ name }) => name)).toEqual(['First copy', 'First']);
  });

  it('gives a subnormal slider a usable step and range', () => {
    const range = wholeAwareRange(Number.MIN_VALUE);
    expect(range.step).toBeGreaterThan(0);
    expect(Number.isFinite((range.max - range.min) / range.step)).toBe(true);
  });

  it('caches sheetStore loads by raw storage string and skips re-normalizing untouched sheets', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
      removeItem: (key: string) => { data.delete(key); },
    };
    const docs = Array.from({ length: 10 }, (_, i) => ({
      name: `S${i}`,
      savedAt: 1000 + i,
      doc: normalizeWebDoc({ rows: [{ id: `r${i}`, text: `${i}+1` }] }),
    }));
    data.set('sheets', JSON.stringify(docs));
    const normalize = vi.fn((raw: unknown) => normalizeWebDoc(raw));
    const store = sheetStore(storage, 'sheets', normalize);

    // updateExisting on an unloaded store skips normalizing unrelated sheets.
    expect(store.updateExisting('S0', normalizeWebDoc({ rows: [{ id: 'r0', text: '99' }] }))).toBe(true);
    expect(normalize).toHaveBeenCalledTimes(0);

    // First load normalizes all 10; repeated loads hit the raw-string cache.
    expect(store.load()).toHaveLength(10);
    expect(normalize).toHaveBeenCalledTimes(10);
    expect(store.load()).toHaveLength(10);
    expect(normalize).toHaveBeenCalledTimes(10);

    // Writing 1 sheet normalizes only that 1 sheet; removing normalizes 0.
    store.write('S1', normalizeWebDoc({ rows: [{ id: 'r1', text: '200' }] }));
    expect(normalize).toHaveBeenCalledTimes(11);
    store.remove('S2');
    expect(normalize).toHaveBeenCalledTimes(11);
    expect(store.load()).toHaveLength(9);
    expect(normalize).toHaveBeenCalledTimes(11);

    // External storage updates invalidate the cache.
    data.set('sheets', JSON.stringify([docs[0]]));
    expect(store.load().map((s) => s.name)).toEqual(['S0']);
    expect(normalize).toHaveBeenCalledTimes(12);
  });

  it('compares row lists structurally without JSON serialization', () => {
    const a: DocRow[] = [
      { id: 'r1', kind: 'expr', text: 'x = 2', color: 0, slider: { min: 0, max: 10, step: 1 } },
      { id: 't1', kind: 'table', color: 1, columns: [{ header: 'n', cells: ['1', '2'] }] },
    ];
    const clone = JSON.parse(JSON.stringify(a)) as DocRow[];
    expect(sameRows(a, clone)).toBe(true);
    expect(sameRows(a, [clone[0]])).toBe(false);
    expect(sameRows(a, [{ ...clone[0], text: 'x = 3' } as DocRow, clone[1]])).toBe(false);
    expect(sameRows(a, [clone[0], { ...clone[1], columns: [{ header: 'n', cells: ['1', '3'] }] } as DocRow])).toBe(false);
  });
});

describe("whether another tab's sheet is the one open here", () => {
  const [a, b, c] = ['1', '2', '3'].map((text) => makeExprRow(text));
  const example = makeExprRow('bill = 80', 0, { example: true }), blank = makeExprRow('');
  it.each<[string, DocRow[], DocRow[], boolean, boolean]>([
    ['a line was added', [a], [a, b], true, true],
    ['a line was changed', [a, b], [a, { ...b, text: '20' } as DocRow], true, true],
    ['a line was removed', [a, b], [a], true, false],
    ['it is another sheet', [a, b], [c], false, false],
    ['it is a new, empty sheet', [a], [blank], false, false],
    ['there is nothing here to keep', [blank], [a], true, true],
    ['there is only the example here', [example], [a], true, true],
  ])('%s', (_, mine, theirs, unnamed, named) => {
    expect(isSameSheet(mine, theirs, false)).toBe(unnamed);
    expect(isSameSheet(mine, theirs, true)).toBe(named);
  });
});
