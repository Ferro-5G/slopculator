import { Component, type ReactNode } from 'react';
import { errorText } from '../engine/errors';
import { downloadBlob, fileDate } from './download';
import { STORAGE_KEYS } from './store';

/**
 * What the page shows if drawing the sheet throws. Without it React takes the whole page down to a blank screen, and
 * since the sheet that caused it is the one saved, a reload would do the same again with no way out.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  /** Hands the saved sheet over as a file, then starts from a blank one. */
  private startOver = () => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.document);
      if (saved) downloadBlob(new Blob([saved], { type: 'application/json' }), `slopculator-recovered-${fileDate(true)}.json`);
      localStorage.removeItem(STORAGE_KEYS.document);
    } catch {
      // Storage is off: there is no saved sheet to hand over or to clear.
    }
    location.reload();
  };

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" data-app-crashed className="flex h-dvh w-full items-center justify-center p-6">
        <div className="flex max-w-[420px] flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h1 className="text-[16px] font-semibold">Slopculator couldn’t show this sheet</h1>
          <p className="text-[13px] text-[var(--muted-foreground)]">
            Reloading usually fixes it. If it doesn’t, start a blank sheet: this one downloads first as a file you can import later.
          </p>
          <p className="font-mono text-[11.5px] break-words text-[var(--muted-foreground)]">{errorText(this.state.error)}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => location.reload()} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent-foreground)] cursor-pointer">
              Reload
            </button>
            <button type="button" onClick={this.startOver} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium cursor-pointer">
              Download and start blank
            </button>
          </div>
        </div>
      </div>
    );
  }
}
