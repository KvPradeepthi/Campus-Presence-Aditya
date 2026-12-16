import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './index';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'An unexpected rendering error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Campus Presence ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <div className="card p-6 text-center" role="alert">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-red-50 text-st-unavailable">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="text-[22px] font-semibold">Something went wrong</h2>
          <p className="mt-2 text-[14px] text-muted">{this.state.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="secondary" onClick={() => this.setState({ hasError: false, message: '' })}>
              <RotateCcw className="h-4 w-4" /> Try again
            </Button>
            <Button onClick={() => window.location.assign('/dashboard')}>Back to dashboard</Button>
          </div>
        </div>
      </div>
    );
  }
}
