import { Component, type ReactNode } from "react";

/**
 * A page that fails to draw says so, with a way out, instead of leaving a blank screen. `resetKey` (the page's address):
 * going somewhere else tries again. `activeBrew`: a kept brew that can't be shown would fail on every start, so offer to drop it.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; activeBrew?: boolean }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  componentDidUpdate(prev: { resetKey?: string }) { if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    let kept = false;
    try { kept = Boolean(this.props.activeBrew) && (localStorage.getItem("brewlab.activeBrew") ?? "null") !== "null"; } catch { /* no storage */ }
    return (
      <section className="card stack" role="alert" data-testid="page-error" style={{ margin: 16 }}>
        <h2>Something went wrong here</h2>
        <p>Brewlab couldn't show this page. Your saved data isn't affected.</p>
        <p className="muted small">{this.state.error.message}</p>
        <div className="row wrap">
          <button type="button" className="primary" onClick={() => location.reload()}>Reload</button>
          <button type="button" onClick={() => { location.hash = "#/brew/recipes"; if (!this.props.resetKey) location.reload(); }}>Go to Recipes</button>
          {kept && <button type="button" className="danger" onClick={() => {
            if (!confirm("Discard the brew that isn't saved yet?")) return;
            try { localStorage.removeItem("brewlab.activeBrew"); } catch { /* no storage */ }
            location.reload();
          }}>Discard the unsaved brew</button>}
        </div>
      </section>
    );
  }
}
