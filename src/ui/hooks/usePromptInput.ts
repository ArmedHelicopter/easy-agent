import { useEffect, useState } from "react";
import { useInput } from "ink";
import type { PermissionDecision } from "../../permissions/permissions.js";
import type { TaskMode } from "../../state/taskModeStore.js";
import type { CommandSuggestion } from "../types.js";
import { useTextInput } from "./useTextInput.js";
import { parsePastedImagePath } from "../../tools/imageUtils.js";
import { isLargePaste, MODE_OPTIONS } from "./usePromptInput/constants.js";
import { usePasteState, usePasteAndImage } from "./usePromptInput/pasteAndImage.js";
import { useQueue } from "./usePromptInput/queue.js";
import { useFileSuggestions } from "./usePromptInput/fileSuggestions.js";
import { useSelectors } from "./usePromptInput/selectors.js";
import { useCommandPalette } from "./usePromptInput/commandPalette.js";
import { handlePermissionKey } from "./usePromptInput/permissionKeys.js";

export type { ModeSuggestion, TaskModeSuggestion } from "./usePromptInput/types.js";

interface UsePromptInputOptions {
  isLoading: boolean;
  hasPermissionPrompt: boolean;
  /** True while an AskUserQuestion dialog owns the keyboard. */
  hasQuestionPrompt?: boolean;
  /** True while the Ctrl+O transcript overlay owns the keyboard. */
  hasTranscript?: boolean;
  /**
   * True while a slash-command result panel is pinned. Blocks all typing;
   * only Esc (→ `onDismissCommandPanel`) is honored.
   */
  hasCommandPanel?: boolean;
  /** Dismiss the command result panel (Esc). */
  onDismissCommandPanel?: () => void;
  /**
   * True while the `/resume` session picker overlay owns the keyboard
   * (useResumePicker handles ↑↓/Enter/Esc). We swallow everything else so a
   * keystroke — notably a bare digit used to pick a row — can't leak into the
   * hidden prompt buffer and get sent to the model.
   */
  hasResumePicker?: boolean;
  isPlanExitPrompt: boolean;
  permissionMode: string;
  taskMode: TaskMode;
  /**
   * Extra `/` commands to merge into the suggestion list. Used for the
   * skill-registered commands (`/<skill-name>`) so the user sees them
   * alongside built-ins like /help, /skills, /mcp. The caller computes
   * this from the live skill registry on every render so newly-loaded
   * skills appear without restarting the suggestion machinery.
   */
  extraCommands?: CommandSuggestion[];
  /** Working directory used to resolve `@` file-reference typeahead. */
  cwd?: string;
  onSubmit: (text: string) => Promise<unknown> | unknown;
  onExit: () => void;
  onInterrupt: () => boolean;
  onPermissionDecision: (decision: PermissionDecision) => boolean;
  /** Ctrl+O — open the full-screen verbose transcript overlay. */
  onToggleTranscript: () => void;
  /** Surface a transient notice (e.g. clipboard-image paste result). */
  onNotice?: (notice: { tone: "info" | "error"; title: string; body: string }) => void;
}

export function usePromptInput({
  isLoading,
  hasPermissionPrompt,
  hasQuestionPrompt,
  hasTranscript,
  hasCommandPanel,
  onDismissCommandPanel,
  hasResumePicker,
  isPlanExitPrompt,
  permissionMode,
  taskMode,
  extraCommands,
  cwd,
  onSubmit,
  onExit,
  onInterrupt,
  onPermissionDecision,
  onToggleTranscript,
  onNotice,
}: UsePromptInputOptions) {
  // Permission-prompt highlight. Owned here (not in a sub-hook) because the
  // reset effect + returned value below both read/write it.
  const [selectedPermissionIndex, setSelectedPermissionIndex] = useState(0);

  // Paste registry + expandPastes. Must precede useQueue/useTextInput: the
  // submit path splices stashed paste blobs back in before the message leaves.
  const paste = usePasteState();

  // Prompt history + the run-time submit queue (see queue.ts).
  const { queued, handleSubmit, onHistoryPrev, onHistoryNext, clearInputRef } = useQueue({
    onSubmit,
    expandPastes: paste.expandPastes,
    pasteMapRef: paste.pasteMapRef,
    isLoading,
  });

  // The line editor. Created after useQueue because it takes handleSubmit as
  // its Enter handler; bridge the editor's `clear` back to the submit path.
  const textInput = useTextInput({ onHistoryPrev, onHistoryNext, onSubmit: handleSubmit });
  clearInputRef.current = textInput.clear;
  const inputValue = textInput.value;
  const setInputValue = textInput.setValue;
  const cursorPos = textInput.cursor;

  // Bracketed-paste channel + clipboard/image helpers (see pasteAndImage.ts).
  const { grabClipboardImage, attachImageFromPath, handleLargePaste } = usePasteAndImage({
    inputValue,
    cursorPos,
    setValueAndCursor: textInput.setValueAndCursor,
    pasteMapRef: paste.pasteMapRef,
    pasteCounterRef: paste.pasteCounterRef,
    clipboardBusyRef: paste.clipboardBusyRef,
    onNotice,
    hasCommandPanel,
    hasTranscript,
    hasPermissionPrompt,
    hasQuestionPrompt,
    hasResumePicker,
  });

  // `@` file-reference typeahead (see fileSuggestions.ts).
  const {
    fileSuggestions,
    handleKey: handleFileSuggestionKey,
  } = useFileSuggestions({
    inputValue,
    cursorPos,
    cwd,
    setValueAndCursor: textInput.setValueAndCursor,
  });

  // Value selectors (/mode, /tasks, /think, /effort) — see selectors.ts.
  const selectors = useSelectors({ inputValue, setInputValue, onSubmit, permissionMode, taskMode });

  // Slash-command palette — see commandPalette.ts.
  const commandPalette = useCommandPalette({
    inputValue,
    extraCommands,
    showModeSelector: selectors.showModeSelector,
    showTaskModeSelector: selectors.showTaskModeSelector,
    showThinkSelector: selectors.showThinkSelector,
    showEffortSelector: selectors.showEffortSelector,
    setInputValue,
    handleSubmit,
  });

  // Reset the permission highlight whenever the prompt closes.
  useEffect(() => {
    if (!hasPermissionPrompt && selectedPermissionIndex !== 0) {
      setSelectedPermissionIndex(0);
    }
  }, [hasPermissionPrompt, selectedPermissionIndex]);

  // ── Main keyboard routing ────────────────────────────────────────────
  // Everything above this point is the composition of sub-hooks; this handler
  // is the single place that decides, per keystroke, who owns it.
  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      onInterrupt();
      return;
    }
    if (key.ctrl && input === "d") {
      onExit();
      return;
    }
    // A slash-command result panel owns the screen: typing is suppressed and
    // only Esc dismisses it (mirrors Claude's local-jsx commands hiding the
    // prompt input). Sits before everything else so no keystroke leaks through.
    if (hasCommandPanel) {
      if (key.escape) onDismissCommandPanel?.();
      return;
    }
    // The /resume picker owns the keyboard (useResumePicker). Swallow all keys
    // here so a row-selecting digit or Enter never reaches the prompt buffer.
    if (hasResumePicker) {
      return;
    }
    // Esc interrupts the running turn (Claude's "esc to interrupt"). Only while
    // loading and when no overlay owns the keyboard — those handle Esc first.
    if (key.escape && isLoading && !hasPermissionPrompt && !hasQuestionPrompt && !hasTranscript) {
      onInterrupt();
      return;
    }

    // The transcript overlay owns the keyboard (scroll + close) — useTranscript
    // handles everything, so swallow input here to avoid double-handling Ctrl+O.
    if (hasTranscript) {
      return;
    }
    // Ctrl+O opens the full-screen transcript. Works in any state. Ink delivers
    // Ctrl+O as input "o" with the ctrl modifier; \x0f is the raw fallback.
    if ((key.ctrl && input === "o") || input === "\x0f") {
      onToggleTranscript();
      return;
    }

    // Ctrl+V grabs a clipboard *image* explicitly. This is the cross-terminal
    // fallback: Cmd+V is preferred (handled by the bracketed-paste channel
    // above), but terminals that don't forward Cmd+V — or users on a keyboard
    // without it — get the same behavior here. Ink delivers Ctrl+V as "v"+ctrl
    // or the raw \x16 byte.
    if ((key.ctrl && input === "v") || input === "\x16") {
      grabClipboardImage(cursorPos, inputValue);
      return;
    }

    // An AskUserQuestion dialog owns the keyboard — useQuestionPrompt handles
    // arrows / Enter / Esc. Swallow everything else here so typing doesn't
    // leak into the (hidden) prompt buffer behind the dialog.
    if (hasQuestionPrompt) {
      return;
    }

    // Shift+Tab opens the permission-mode selector (the same keyboard-navigable
    // list `/mode` shows). Ink parses Shift+Tab (CSI "\x1b[Z") as key.tab +
    // key.shift. We deliberately DON'T submit `/mode <x>` directly: that emits a
    // blocking command panel that swallows the next keypress. Opening the
    // selector instead lets the user keep pressing Shift+Tab (or ↑/↓) to move
    // the highlight, then Enter / number to apply.
    if (key.tab && key.shift && !isLoading && !hasPermissionPrompt) {
      const currentIdx = MODE_OPTIONS.findIndex((o) => o.mode === permissionMode);
      const base = currentIdx < 0 ? 0 : currentIdx;
      if (selectors.showModeSelector) {
        // Already open: advance the highlight so repeated Shift+Tab cycles.
        selectors.setSelectedModeIndex((prev) => {
          const from = prev < 0 ? base : prev;
          return (from + 1) % MODE_OPTIONS.length;
        });
      } else {
        // Open it (mirrors typing "/mode ") and pre-highlight the next mode.
        setInputValue("/mode ");
        selectors.setSelectedModeIndex((base + 1) % MODE_OPTIONS.length);
      }
      return;
    }

    if (hasPermissionPrompt) {
      handlePermissionKey(input, key, {
        isPlanExitPrompt,
        selectedPermissionIndex,
        setSelectedPermissionIndex,
        onPermissionDecision,
      });
      return;
    }

    // Pasted image path → `@path` token. On macOS, Cmd+V is handled by the
    // terminal as "paste"; copying an image *file* (Finder) then Cmd+V pastes
    // its path here. We convert a lone existing image path into an attachment
    // reference so it rides the same pipeline as a typed `@image.png`. A paste
    // arrives as a multi-char `input` chunk (not a single keystroke).
    if (input && input.length > 1 && !key.ctrl && !key.meta) {
      const imgPath = parsePastedImagePath(input);
      if (imgPath) {
        attachImageFromPath(imgPath, cursorPos, inputValue);
        return;
      }
    }

    // Large paste → reference placeholder (works whether or not a turn runs).
    // Keeps a pasted 500-line log from flooding the input box; the real text is
    // spliced back at submit time.
    if (input && !key.ctrl && !key.meta && isLargePaste(input)) {
      handleLargePaste(input);
      return;
    }

    // While a turn runs, still allow editing + Enter — but route straight to
    // the line editor (Enter enqueues via handleSubmit). Skip the palettes so
    // arrow keys don't fight a half-relevant suggestion list mid-turn.
    if (isLoading) {
      textInput.handleKey(input, key);
      return;
    }

    // `@` file typeahead: arrows to move, Enter/Tab to accept, Esc to dismiss.
    // Takes priority over the line editor so ↑↓ navigate the list instead of
    // jumping history. Typing keeps flowing to the editor (filters the list).
    if (handleFileSuggestionKey(input, key)) return;

    // Command palette: arrows navigate, Tab completes, Enter runs.
    if (commandPalette.handleKey(input, key)) return;

    // Value selectors (/mode, /tasks, /think, /effort).
    if (selectors.handleKey(input, key)) return;

    // No palette / selector claimed the key — hand it to the line editor
    // (cursor movement, word/line kills, multi-line, history, submit).
    textInput.handleKey(input, key);
  });

  return {
    inputValue,
    cursor: textInput.cursor,
    setInputValue,
    commandSuggestions: commandPalette.commandSuggestions,
    modeSuggestions: selectors.modeSuggestions,
    taskModeSuggestions: selectors.taskModeSuggestions,
    thinkSuggestions: selectors.thinkSuggestions,
    effortSuggestions: selectors.effortSuggestions,
    fileSuggestions,
    selectedPermissionIndex,
    queued,
  };
}
