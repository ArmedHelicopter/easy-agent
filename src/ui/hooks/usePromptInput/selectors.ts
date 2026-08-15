/**
 * selectors.ts — the four inline value selectors (/mode, /tasks, /think,
 * /effort), extracted from usePromptInput. They share one keyboard UX: arrows
 * move, Enter / number applies, Esc (where present) closes. `setSelectedModeIndex`
 * is re-exposed so the main hook's Shift+Tab handler can drive the mode list.
 */

import { useCallback, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Key } from "ink";
import type { TaskMode } from "../../../state/taskModeStore.js";
import { buildDefaultThinkingConfig, getSessionEffortLevel } from "../../../utils/thinking.js";
import {
  EFFORT_OPTIONS,
  MODE_OPTIONS,
  TASK_MODE_OPTIONS,
  THINK_OPTIONS,
} from "./constants.js";
import type { ModeSuggestion, TaskModeSuggestion, ValueSuggestion } from "./types.js";

export interface SelectorsApi {
  showModeSelector: boolean;
  showTaskModeSelector: boolean;
  showThinkSelector: boolean;
  showEffortSelector: boolean;
  modeSuggestions: ModeSuggestion[];
  taskModeSuggestions: TaskModeSuggestion[];
  thinkSuggestions: ValueSuggestion[];
  effortSuggestions: ValueSuggestion[];
  /** Exposed for the Shift+Tab handler in the parent (mode list advance). */
  setSelectedModeIndex: Dispatch<SetStateAction<number>>;
  /** Handle ↑/↓/Enter/Esc/number for whichever selector is open. */
  handleKey: (input: string, key: Key) => boolean;
}

export function useSelectors(params: {
  inputValue: string;
  setInputValue: (next: string, cursorToEnd?: boolean) => void;
  onSubmit: (text: string) => Promise<unknown> | unknown;
  permissionMode: string;
  taskMode: TaskMode;
}): SelectorsApi {
  const { inputValue, setInputValue, onSubmit, permissionMode, taskMode } = params;

  const [selectedModeIndex, setSelectedModeIndex] = useState(-1);
  const [selectedTaskModeIndex, setSelectedTaskModeIndex] = useState(-1);
  const [selectedThinkIndex, setSelectedThinkIndex] = useState(-1);
  const [selectedEffortIndex, setSelectedEffortIndex] = useState(-1);

  const showModeSelector = useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    const show = trimmed === "/mode" || trimmed === "/mode ";
    if (!show) {
      setSelectedModeIndex(-1);
    }
    return show;
  }, [inputValue]);

  const showTaskModeSelector = useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    const show = trimmed === "/tasks" || trimmed === "/tasks ";
    if (!show) {
      setSelectedTaskModeIndex(-1);
    }
    return show;
  }, [inputValue]);

  const showThinkSelector = useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    const show = trimmed === "/think" || trimmed === "/think ";
    if (!show) {
      setSelectedThinkIndex(-1);
    }
    return show;
  }, [inputValue]);

  const showEffortSelector = useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    const show = trimmed === "/effort" || trimmed === "/effort ";
    if (!show) {
      setSelectedEffortIndex(-1);
    }
    return show;
  }, [inputValue]);

  const handleKey = useCallback(
    (input: string, key: Key): boolean => {
      // Mode selector: arrow keys + Enter + number shortcuts. Esc closes it and
      // clears the "/mode " buffer so Shift+Tab → Esc leaves no stray text.
      if (showModeSelector) {
        if (key.escape) {
          setInputValue("");
          setSelectedModeIndex(-1);
          return true;
        }
        if (key.upArrow) {
          setSelectedModeIndex((prev) => (prev <= 0 ? MODE_OPTIONS.length - 1 : prev - 1));
          return true;
        }
        if (key.downArrow) {
          setSelectedModeIndex((prev) => (prev >= MODE_OPTIONS.length - 1 ? 0 : prev + 1));
          return true;
        }
        if (key.return && selectedModeIndex >= 0) {
          const selected = MODE_OPTIONS[selectedModeIndex];
          if (selected) {
            setInputValue("");
            setSelectedModeIndex(-1);
            void onSubmit(`/mode ${selected.mode}`);
            return true;
          }
        }
        if (input === "1" || input === "2" || input === "3") {
          const idx = Number(input) - 1;
          const selected = MODE_OPTIONS[idx];
          if (selected) {
            setInputValue("");
            setSelectedModeIndex(-1);
            void onSubmit(`/mode ${selected.mode}`);
            return true;
          }
        }
      }

      // Task-system selector: same UX as the permission-mode one, just two
      // options. Typing `1` or `2` submits directly so the user can flip
      // systems in two keystrokes (`/tasks` → `1`).
      if (showTaskModeSelector) {
        if (key.upArrow) {
          setSelectedTaskModeIndex((prev) =>
            prev <= 0 ? TASK_MODE_OPTIONS.length - 1 : prev - 1,
          );
          return true;
        }
        if (key.downArrow) {
          setSelectedTaskModeIndex((prev) =>
            prev >= TASK_MODE_OPTIONS.length - 1 ? 0 : prev + 1,
          );
          return true;
        }
        if (key.return && selectedTaskModeIndex >= 0) {
          const selected = TASK_MODE_OPTIONS[selectedTaskModeIndex];
          if (selected) {
            setInputValue("");
            setSelectedTaskModeIndex(-1);
            void onSubmit(`/tasks ${selected.mode}`);
            return true;
          }
        }
        if (input === "1" || input === "2") {
          const idx = Number(input) - 1;
          const selected = TASK_MODE_OPTIONS[idx];
          if (selected) {
            setInputValue("");
            setSelectedTaskModeIndex(-1);
            void onSubmit(`/tasks ${selected.mode}`);
            return true;
          }
        }
      }

      // Extended-thinking selector: same arrow/Enter/number UX as /mode.
      if (showThinkSelector) {
        if (key.escape) {
          setInputValue("");
          setSelectedThinkIndex(-1);
          return true;
        }
        if (key.upArrow) {
          setSelectedThinkIndex((prev) => (prev <= 0 ? THINK_OPTIONS.length - 1 : prev - 1));
          return true;
        }
        if (key.downArrow) {
          setSelectedThinkIndex((prev) => (prev >= THINK_OPTIONS.length - 1 ? 0 : prev + 1));
          return true;
        }
        if (key.return && selectedThinkIndex >= 0) {
          const selected = THINK_OPTIONS[selectedThinkIndex];
          if (selected) {
            setInputValue("");
            setSelectedThinkIndex(-1);
            void onSubmit(`/think ${selected.value}`);
            return true;
          }
        }
        if (input === "1" || input === "2") {
          const selected = THINK_OPTIONS[Number(input) - 1];
          if (selected) {
            setInputValue("");
            setSelectedThinkIndex(-1);
            void onSubmit(`/think ${selected.value}`);
            return true;
          }
        }
      }

      // Reasoning-effort selector: arrow/Enter/number UX; 5 options (1-5).
      if (showEffortSelector) {
        if (key.escape) {
          setInputValue("");
          setSelectedEffortIndex(-1);
          return true;
        }
        if (key.upArrow) {
          setSelectedEffortIndex((prev) => (prev <= 0 ? EFFORT_OPTIONS.length - 1 : prev - 1));
          return true;
        }
        if (key.downArrow) {
          setSelectedEffortIndex((prev) => (prev >= EFFORT_OPTIONS.length - 1 ? 0 : prev + 1));
          return true;
        }
        if (key.return && selectedEffortIndex >= 0) {
          const selected = EFFORT_OPTIONS[selectedEffortIndex];
          if (selected) {
            setInputValue("");
            setSelectedEffortIndex(-1);
            void onSubmit(`/effort ${selected.value}`);
            return true;
          }
        }
        if (/^[1-5]$/.test(input)) {
          const selected = EFFORT_OPTIONS[Number(input) - 1];
          if (selected) {
            setInputValue("");
            setSelectedEffortIndex(-1);
            void onSubmit(`/effort ${selected.value}`);
            return true;
          }
        }
      }

      // No selector consumed the key — fall through to the next handler.
      return false;
    },
    [
      showModeSelector,
      showTaskModeSelector,
      showThinkSelector,
      showEffortSelector,
      selectedModeIndex,
      selectedTaskModeIndex,
      selectedThinkIndex,
      selectedEffortIndex,
      setInputValue,
      onSubmit,
    ],
  );

  const modeSuggestions = useMemo(() => {
    if (!showModeSelector) return [];
    return MODE_OPTIONS.map((opt, i) => ({
      key: String(i + 1),
      mode: opt.mode,
      description: opt.description,
      isCurrent: opt.mode === permissionMode,
      isSelected: i === selectedModeIndex,
    }));
  }, [showModeSelector, permissionMode, selectedModeIndex]);

  const taskModeSuggestions = useMemo(() => {
    if (!showTaskModeSelector) return [];
    return TASK_MODE_OPTIONS.map((opt, i) => ({
      key: String(i + 1),
      mode: opt.mode,
      description: opt.description,
      isCurrent: opt.mode === taskMode,
      isSelected: i === selectedTaskModeIndex,
    }));
  }, [showTaskModeSelector, taskMode, selectedTaskModeIndex]);

  const thinkSuggestions = useMemo(() => {
    if (!showThinkSelector) return [];
    const currentOn = buildDefaultThinkingConfig().type !== "disabled";
    return THINK_OPTIONS.map((opt, i) => ({
      key: String(i + 1),
      mode: opt.value,
      description: opt.description,
      isCurrent: (opt.value === "on") === currentOn,
      isSelected: i === selectedThinkIndex,
    }));
  }, [showThinkSelector, selectedThinkIndex]);

  const effortSuggestions = useMemo(() => {
    if (!showEffortSelector) return [];
    const current = getSessionEffortLevel();
    return EFFORT_OPTIONS.map((opt, i) => ({
      key: String(i + 1),
      mode: opt.value,
      description: opt.description,
      isCurrent: opt.value === "auto" ? current === undefined : opt.value === current,
      isSelected: i === selectedEffortIndex,
    }));
  }, [showEffortSelector, selectedEffortIndex]);

  return {
    showModeSelector,
    showTaskModeSelector,
    showThinkSelector,
    showEffortSelector,
    modeSuggestions,
    taskModeSuggestions,
    thinkSuggestions,
    effortSuggestions,
    setSelectedModeIndex,
    handleKey,
  };
}
