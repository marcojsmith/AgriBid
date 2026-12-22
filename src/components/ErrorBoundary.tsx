/**
 * React Error Boundary for catching unhandled component errors.
 *
 * This component wraps the application and displays a fallback UI
 * when an unhandled error occurs, while also reporting the error
 * to the backend for GitHub issue creation.
 */

import { Component, type ErrorInfo, type ReactNode } from "react";

import { scheduleStaleChunkReload } from "@/lib/chunkReload";
import { reportErrorAsync } from "@/lib/error-reporter";
import { ReloadPending } from "@/components/ReloadPending";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
  /** An automatic reload is waiting to run. */
  reloadPending?: boolean;
}

/**
 * Root-level error boundary to catch unhandled React errors.
 */
export class ErrorBoundary extends Component<Props, State> {
  private cancelReload: (() => void) | null = null;

  /**
   * Initialize the error boundary with no error state.
   *
   * @param props - Component props
   */
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  /**
   * Update state when an error is caught.
   *
   * @param error - The error that was thrown
   * @returns New state object
   */
  static getDerivedStateFromError(error: unknown): State {
    let errorMessage: string;
    if (error instanceof Error) {
      errorMessage = error.message;
    } else if (typeof error === "string") {
      errorMessage = error;
    } else {
      try {
        errorMessage = JSON.stringify(error);
      } catch {
        errorMessage = "An unexpected error occurred";
      }
    }
    return {
      hasError: true,
      errorMessage: errorMessage || "An unexpected error occurred",
    };
  }

  /**
   * Log error info after an error is caught.
   *
   * @param error - The error that was thrown
   * @param errorInfo - Component stack trace information
   */
  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const report = () => {
      reportErrorAsync(error, {
        additionalInfo: {
          componentStack: errorInfo.componentStack ?? "No component stack",
        },
      });
    };
    this.cancelReload?.();
    this.cancelReload = scheduleStaleChunkReload(error, () => {
      this.setState({ reloadPending: false });
      report();
    });
    if (this.cancelReload) this.setState({ reloadPending: true });
    else report();
  }

  /** Cancel a waiting reload. */
  componentWillUnmount(): void {
    this.cancelReload?.();
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleGoBack = (): void => {
    window.history.back();
  };

  /**
   * Render the component or fallback UI.
   *
   * @returns The component tree or error fallback
   */
  render(): ReactNode {
    if (this.state.reloadPending) return <ReloadPending />;
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center bg-muted p-4"
          role="alert"
        >
          <div className="max-w-md w-full bg-card shadow-lg rounded-md p-8 text-center">
            <div className="mb-6">
              <div className="mx-auto flex items-center justify-center h-12 w-12 rounded-full bg-destructive/10">
                <svg
                  aria-hidden="true"
                  className="h-6 w-6 text-destructive"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>
            </div>

            <h1 className="text-2xl font-bold text-foreground mb-2">
              Something went wrong
            </h1>

            <p className="text-muted-foreground mb-4">
              We&apos;re sorry for the inconvenience. The error has been
              automatically reported and we&apos;ll look into it.
            </p>

            <div className="mb-4 p-3 bg-muted border border-border rounded-md">
              <p className="text-sm text-foreground">
                Error has been logged for investigation
              </p>
            </div>

            <button
              type="button"
              onClick={this.handleReload}
              className="w-full px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors font-medium mb-2"
            >
              Reload Page
            </button>

            <button
              type="button"
              onClick={this.handleGoBack}
              className="w-full px-4 py-2 bg-secondary text-secondary-foreground rounded-md hover:bg-secondary/80 transition-colors font-medium"
            >
              Go Back
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
