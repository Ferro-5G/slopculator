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

function tallBox(b: MathBox): boolean {
  return (
    b.t === 'frac' ||
    b.t === 'matrix' ||
    b.t === 'cases' ||
    (b.t === 'fence' && b.tall) ||
    (b.t === 'sqrt' && b.body.some(tallBox)) ||
    (b.t === 'sup' && b.base.some(tallBox))
  );
}

function Stroke({ path, cls }: { path: string; cls: string }) {
  return (
    <span className={cls} aria-hidden="true">
      <svg viewBox="0 0 10 100" preserveAspectRatio="none">
        <path d={path} />
      </svg>
    </span>
  );
}

function renderBox(b: MathBox, key: number): React.ReactNode {
  switch (b.t) {
    case 'run':
      return <span key={key} className={`m-run m-${b.role}`}>{b.s}</span>;
    case 'sup':
      return (
        <span key={key} className={b.base.some(tallBox) ? 'm-sup tall' : 'm-sup'}>
          {b.base.map(renderBox)}
          <span className="m-exp">{b.exp.map(renderBox)}</span>
        </span>
      );
    case 'sub':
      return (
        <span key={key} className="m-subs">
          {b.base.map(renderBox)}
          <span className="m-sub">{b.sub.map(renderBox)}</span>
        </span>
      );
    case 'frac':
      return (
        <span key={key} className="m-frac">
          <span className="m-numer">{b.num.map(renderBox)}</span>
          <span className="m-denom">{b.den.map(renderBox)}</span>
        </span>
      );
    case 'sqrt':
      return (
        <span key={key} className={b.index ? 'm-sqrt indexed' : 'm-sqrt'}>
          {b.index && <span className="m-index">{b.index.map(renderBox)}</span>}
          <Stroke path={RADICAL} cls="m-rad" />
          <span className="m-radicand">{b.body.map(renderBox)}</span>
        </span>
      );
    case 'fence':
      return (
        <span key={key} className={b.tall ? 'm-fence tall' : 'm-fence'}>
          {b.tall && DELIM[b.open] ? <Stroke path={DELIM[b.open]} cls="m-delim" /> : <span className="m-run m-punct">{b.open}</span>}
          <span className="m-fbody">{b.body.map(renderBox)}</span>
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
                <span key={`${r}-${c}`} className="m-mcell">{cell.map(renderBox)}</span>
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
                <span className="m-cval">{row.val ? row.val.map(renderBox) : ''}</span>
                <span className="m-ccond">{row.cond ? row.cond.map(renderBox) : 'otherwise'}</span>
              </Fragment>
            ))}
          </span>
        </span>
      );
  }
}

export function MathView({ src, names = NO_NAMES, className }: { src: string; names?: SheetNames; className?: string }) {
  // A typesetting failure falls back to the plain text rather than throwing during render.
  const boxes = useMemo(() => {
    try {
      return typeset(src, { names, listMax: BLOCK_LIST_MAX });
    } catch {
      return null;
    }
  }, [src, names]);
  if (!boxes) return <span className={`math-view math-plain ${className ?? ''}`}>{src}</span>;
  return <span className={`math-view ${className ?? ''}`}>{boxes.map(renderBox)}</span>;
}

export function ComposerMirror({ text, caret, names = NO_NAMES }: { text: string; caret: number; names?: SheetNames }) {
  const runs = composerRuns(text, names);
  const { before, after } = splitRuns(runs, caret);
  return (
    <div className="composer-mirror" aria-hidden="true">
      {before.map((r, i) => (
        <span key={`b-${i}`} className={`m-run m-${r.role}${r.raised ? ' m-raised' : ''}`}>{r.s}</span>
      ))}
      <span className="composer-caret" />
      {after.map((r, i) => (
        <span key={`a-${i}`} className={`m-run m-${r.role}${r.raised ? ' m-raised' : ''}`}>{r.s}</span>
      ))}
    </div>
  );
}
