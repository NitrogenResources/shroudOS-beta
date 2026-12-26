import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { StudioApp } from '../blockbench clone/src/StudioApp.tsx';

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen bg-[#0d0f13] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#14171e] border border-rose-500/40 rounded-lg p-5 space-y-2">
            <h1 className="text-sm font-semibold text-rose-300">Reality Forge failed to render</h1>
            <pre className="text-xs font-mono text-slate-300 whitespace-pre-wrap break-words">
              {this.state.error.message}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <StudioApp />
    </ErrorBoundary>
  </StrictMode>
);
