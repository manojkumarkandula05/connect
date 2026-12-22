import { Component, type ReactNode } from 'react';

/** Keeps a crash in one screen from blanking the whole app: shows what happened and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; /** Changing this (e.g. opening another screen) clears the error. */ resetKey?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
  }
  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Problem title="This screen ran into a problem" onRetry={() => this.setState({ failed: false })} />;
  }
}

export function Problem({ title, detail, onRetry }: { title: string; detail?: string; onRetry: () => void }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-white p-8 text-center dark:bg-ink-950" role="alert">
      <div className="text-[18px] font-semibold">{title}</div>
      <p className="max-w-xs text-[14px] leading-relaxed muted">{detail ?? 'Your messages are safe on this device.'}</p>
      <div className="mt-3 flex gap-2">
        <button className="btn-primary" onClick={onRetry}>
          Try again
        </button>
        <button className="btn-ghost" onClick={() => location.reload()}>
          Reload app
        </button>
      </div>
    </div>
  );
}
