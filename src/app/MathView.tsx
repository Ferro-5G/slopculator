import { Fragment, useMemo } from 'react';
import { BLOCK_LIST_MAX, typeset, type MathBox, type SheetNames, NO_NAMES } from '../ui/typeset';
import { composerRuns, splitRuns } from '../ui/composerline';

const DELIM: Record<string, string> = {
  '(': 'M8.5 1C3 22 3 78 8.5 99',
  ')': 'M1.5 1C7 22 7 78 1.5 99',
  '[': 'M8 1H3V99H8',
  ']': 'M2 1H7V99H2',
  '{': 'M9 1C5 1 5 4 5 10V40C5 46 3 50 1 50C3 50 5 54 5 60V90C5 96 5 99 9 99',
  '}': 'M1 1C5 1 5 4 5 10V40C5 46 7 50 9 50C7 50 5 54 5 60V90C5 96 5 99 1 99',
  '|': 'M5 1V99',
  '⟨': 'M8.5 1L2 50L8.5 99',
  '⟩': 'M1.5 1L8 50L1.5 99',
};
const RADICAL = 'M0 60L2.6 53L5.2 98.5L10 0.5';

function Stroke({ path, cls }: { path: string; cls: string }) {
  return (
    <span className={cls} aria-hidden="true">
      <svg viewBox="0 0 10 100" preserveAspectRatio="none">
        <path d={path} />
      </svg>
    </span>
  );
}

/** @param picked the place of the number being dragged, or picked with the arrow keys */
function renderBox(b: MathBox, key: number, picked: number | null): React.ReactNode {
  const draw = (boxes: MathBox[]) => boxes.map((box, k) => renderBox(box, k, picked));
  switch (b.t) {
    case 'run':
      if (b.at !== undefined) return <span key={key} className="m-run m-num m-drag" data-at={b.at} data-picked={b.at === picked ? '' : undefined}>{b.s}</span>;
      return <span key={key} className={`m-run m-${b.role}`}>{b.s}</span>;
    case 'sup':
      return (
        <span key={key} className="m-sup">
          {draw(b.base)}
          <span className="m-exp">{draw(b.exp)}</span>
        </span>
      );
    case 'sub':
      return (
        <span key={key} className="m-subs">
          {draw(b.base)}
          <span className="m-sub">{draw(b.sub)}</span>
        </span>
      );
    case 'frac':
      return (
        <span key={key} className="m-frac">
          <span className="m-numer">{draw(b.num)}</span>
          <span className="m-denom">{draw(b.den)}</span>
        </span>
      );
    case 'sqrt':
      return (
        <span key={key} className="m-sqrt">
          {b.index && <span className="m-index">{draw(b.index)}</span>}
          <Stroke path={RADICAL} cls="m-rad" />
          <span className="m-radicand">{draw(b.body)}</span>
        </span>
      );
    case 'fence':
      return (
        <span key={key} className={b.tall ? 'm-fence tall' : 'm-fence'}>
          {b.tall && DELIM[b.open] ? <Stroke path={DELIM[b.open]} cls="m-delim" /> : <span className="m-run m-punct">{b.open}</span>}
          <span className="m-fbody">{draw(b.body)}</span>
          {b.close && (b.tall && DELIM[b.close] ? <Stroke path={DELIM[b.close]} cls="m-delim" /> : <span className="m-run m-punct">{b.close}</span>)}
        </span>
      );
    case 'matrix': {
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      return (
        <span key={key} className="m-matrix">
          <Stroke path={DELIM['[']} cls="m-delim" />
          <span className="m-mgrid" style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}>
            {b.rows.flatMap((row, r) =>
              row.map((cell, c) => (
                <span key={`${r}-${c}`} className="m-mcell">{draw(cell)}</span>
              )),
            )}
          </span>
          <Stroke path={DELIM[']']} cls="m-delim" />
        </span>
      );
    }
    case 'cases':
      return (
        <span key={key} className="m-cases">
          <Stroke path={DELIM['{']} cls="m-delim" />
          <span className="m-cgrid">
            {b.rows.map((row, r) => (
              <Fragment key={r}>
                <span className="m-cval">{row.val ? draw(row.val) : ''}</span>
                <span className="m-ccond">{row.cond ? draw(row.cond) : 'otherwise'}</span>
              </Fragment>
            ))}
          </span>
        </span>
      );
  }
}

export function MathView({ src, names = NO_NAMES, numbers = false, picked = null, className }: {
  src: string;
  names?: SheetNames;
  /** Mark the numbers that can be dragged (useNumberDrag.ts). */
  numbers?: boolean;
  picked?: number | null;
  className?: string;
}) {
  // A typesetting failure falls back to the plain text rather than throwing during render.
  const boxes = useMemo(() => {
    try {
      return typeset(src, { names, listMax: BLOCK_LIST_MAX, numbers });
    } catch {
      return null;
    }
  }, [src, names, numbers]);
  if (!boxes) return <span className={`math-view math-plain ${className ?? ''}`}>{src}</span>;
  return <span className={`math-view ${className ?? ''}`}>{boxes.map((b, k) => renderBox(b, k, picked))}</span>;
}

export function ComposerMirror({ text, caret, names = NO_NAMES }: { text: string; caret: number; names?: SheetNames }) {
  const runs = composerRuns(text, names);
  const { before, after } = splitRuns(runs, caret);
  return (
    <div className="composer-mirror" aria-hidden="true">
      {before.map((r, i) => (
        <span key={`b-${i}`} className={`m-run m-${r.role}${r.raised ? ' m-raised' : ''}`}>{r.s}</span>
      ))}
      <span key={`${text.length}:${caret}`} className="composer-caret" />
      {after.map((r, i) => (
        <span key={`a-${i}`} className={`m-run m-${r.role}${r.raised ? ' m-raised' : ''}`}>{r.s}</span>
      ))}
    </div>
  );
}
