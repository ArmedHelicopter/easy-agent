import React from "react";
import { useStdout } from "ink";

export interface StdoutDimensions {
  columns: number;
  rows: number;
}

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;

/**
 * Hook providing live terminal dimensions (columns and rows).
 * Subscribes to terminal `"resize"` events on both Ink's stdout and process.stdout
 * so that layout bounds, transcript overlay, and text wrapping update dynamically.
 */
export function useStdoutDimensions(): StdoutDimensions {
  const { stdout } = useStdout();

  const getDimensions = React.useCallback((): StdoutDimensions => {
    const cols = stdout?.columns ?? process.stdout?.columns ?? DEFAULT_COLUMNS;
    const rows = stdout?.rows ?? process.stdout?.rows ?? DEFAULT_ROWS;
    return {
      columns: cols > 0 ? cols : DEFAULT_COLUMNS,
      rows: rows > 0 ? rows : DEFAULT_ROWS,
    };
  }, [stdout]);

  const [dimensions, setDimensions] = React.useState<StdoutDimensions>(getDimensions);

  React.useEffect(() => {
    function handleResize(): void {
      setDimensions(getDimensions());
    }

    // Sync on mount / stdout stream change
    handleResize();

    const target = stdout ?? process.stdout;
    if (target && typeof target.on === "function") {
      target.on("resize", handleResize);
    }

    if (process.stdout && target !== process.stdout && typeof process.stdout.on === "function") {
      process.stdout.on("resize", handleResize);
    }

    return () => {
      if (target && typeof target.off === "function") {
        target.off("resize", handleResize);
      } else if (target && "removeListener" in target && typeof target.removeListener === "function") {
        target.removeListener("resize", handleResize);
      }

      if (process.stdout && target !== process.stdout) {
        if (typeof process.stdout.off === "function") {
          process.stdout.off("resize", handleResize);
        } else if (typeof process.stdout.removeListener === "function") {
          process.stdout.removeListener("resize", handleResize);
        }
      }
    };

  }, [stdout, getDimensions]);

  return dimensions;
}
