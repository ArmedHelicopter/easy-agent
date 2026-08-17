/**
 * React Error Boundary component for terminal UI rendering crashes.
 */

import React from "react";
import { Box, Text } from "ink";

export interface ErrorBoundaryProps {
  children?: React.ReactNode;
  fallback?: (error: Error) => React.ReactNode;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(_error: Error, _errorInfo: React.ErrorInfo): void {
    // Render error is already captured in state via getDerivedStateFromError.
  }

  render(): React.ReactNode {
    if (this.state.hasError && this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback(this.state.error);
      }
      return (
        <Box flexDirection="column" borderColor="red" borderStyle="round" padding={1}>
          <Text color="red" bold>
            UI Render Error: {this.state.error.message}
          </Text>
          <Text color="gray">
            {this.state.error.stack?.split("\n").slice(0, 5).join("\n")}
          </Text>
        </Box>
      );
    }
    return this.props.children;
  }
}
