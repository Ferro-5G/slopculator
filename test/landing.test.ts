// The answers the landing page quotes (site/index.html), checked against the engine, and its other column against
// JavaScript's own floating point.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { functions, run } from './sheet';

const page = readFileSync(join(fileURLToPath(new URL('../', import.meta.url)), 'site/index.html'), 'utf8');
const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
const last = (lines: string[]) => run(lines).lines.at(-1)!;
/** An answer as a card shows it: a list is cut to fewer digits than a number, and has the longer minus sign. */
const shown = ({ value, result, pretty }: ReturnType<typeof last>) => typeof value === 'number' ? result : pretty;

describe('the landing page', () => {
  it('works its example out as the engine does', () => {
    const lines = [...page.matchAll(/<div class="line[^"]*">([\s\S]*?)<\/div>/g)].map(([, line]) => {
      const answer = /<(b|output)\b[^>]*data-value="\w+"[^>]*>([^<]*)<\/\1>/.exec(line)![2];
      const label = /<(label|span)\b[^>]*>([\s\S]*?)<\/\1>/.exec(line)![2];
      return { text: plain(label), answer };
    });
    expect(lines).toHaveLength(5);
    const texts = lines.map((l) => l.text);
    expect(run(texts).lines.map((l) => l.result)).toEqual(lines.map((l) => l.answer));
    const link = /class="open-sheet" href="app#([^"]*)"/.exec(page)![1];
    expect(link.split('&amp;').map((q) => decodeURIComponent(q.slice(2)))).toEqual(texts);
    // The graph's line passes through its point.
    expect(last([...texts, '1.08 * price * qty']).result).toBe(lines[4].answer);
  });

  it('quotes exact answers, and what floating point gives', () => {
    const rows = [...page.matchAll(/scope="row">([^<]*)<\/th><td role="cell">([^<]*)<\/td><td role="cell">([^<]*)</g)];
    expect(rows.length).toBeGreaterThan(0);
    const floating: Record<string, number> = {
      '0.1 + 0.2': 0.1 + 0.2, '1.1 * 1.1': 1.1 * 1.1, '0.1 + 0.2 - 0.3': 0.1 + 0.2 - 0.3, '10^20 + 1 - 10^20': 10 ** 20 + 1 - 10 ** 20,
    };
    for (const [, text, exact, float] of rows) {
      expect(last([text]).result, text).toBe(exact);
      expect(String(floating[text]), text).toBe(float);
    }
  });

  it('prints every digit of 100!', () => {
    const digits = /class="number-wall"[^>]*>(\d+)</.exec(page)![1];
    expect(digits).toHaveLength(158);
    expect(last(['100!']).result).toBe(digits);
  });

  it('shows examples that give what it says', () => {
    const examples = [...page.matchAll(/<dt>([^<]*)<\/dt><dd( class="says")?>([^<]*)<\/dd>/g)].filter(([, text]) => /\d/.test(text));
    expect(examples.length).toBeGreaterThan(0);
    for (const [, html, says, answer] of examples) {
      const line = last([plain(html)]);
      expect(line.error, html).toBeUndefined();
      if (says) expect(line.graphed, html).toBe(true);
      else expect(shown(line), html).toBe(answer);
    }
  });

  it('is right about how many functions there are, if it says', () => {
    for (const [, count] of page.matchAll(/\b(\d{3}) (?:built-in )?functions\b/g)) expect(Number(count)).toBe(functions().length);
  });
});
