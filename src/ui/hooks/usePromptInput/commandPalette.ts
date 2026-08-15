/**
 * commandPalette.ts — slash-command suggestion list + keyboard handling,
 * extracted from usePromptInput. Owns the filtered/ranked command list, the
 * auto-selected index, and the arrow/Tab/Enter routing. The `show*Selector`
 * booleans come from useSelectors so a live value selector suppresses the
 * command palette (they can't both own the keyboard at once).
 */

import { useCallback, useMemo, useState } from "react";
import type { Key } from "ink";
import type { CommandSuggestion } from "../../types.js";
import { getNestedCommandSuggestions } from "../../commandPalette.js";
import { BUILTIN_COMMANDS, MAX_SUGGESTIONS } from "./constants.js";

export interface CommandPaletteApi {
  showCommandSuggestions: boolean;
  commandSuggestions: CommandSuggestion[];
  /** Handle ↑/↓/Tab/Enter for the command list. Returns false to fall through. */
  handleKey: (input: string, key: Key) => boolean;
}

export function useCommandPalette(params: {
  inputValue: string;
  extraCommands: CommandSuggestion[] | undefined;
  showModeSelector: boolean;
  showTaskModeSelector: boolean;
  showThinkSelector: boolean;
  showEffortSelector: boolean;
  setInputValue: (next: string, cursorToEnd?: boolean) => void;
  handleSubmit: (text: string) => void;
}): CommandPaletteApi {
  const {
    inputValue,
    extraCommands,
    showModeSelector,
    showTaskModeSelector,
    showThinkSelector,
    showEffortSelector,
    setInputValue,
    handleSubmit,
  } = params;

  const [selectedCommandIndex, setSelectedCommandIndex] = useState(-1);

  const filteredCommands = useMemo(() => {
    if (!inputValue.startsWith("/")) {
      return [];
    }
    const nested = getNestedCommandSuggestions(inputValue);
    if (nested !== null) {
      return nested.slice(0, MAX_SUGGESTIONS);
    }
    // Once the user has typed an argument (`/model gpt`), stop suggesting —
    // they've committed to a command and are filling in its arguments.
    if (/\s/.test(inputValue.trim())) {
      return [];
    }
    // Built-ins first, then dynamic skill / user commands. De-dupe by name so
    // a project command that shadows a built-in doesn't appear twice.
    const seen = new Set<string>();
    const merged: CommandSuggestion[] = [];
    for (const cmd of [...BUILTIN_COMMANDS, ...(extraCommands ?? [])]) {
      if (seen.has(cmd.name)) continue;
      seen.add(cmd.name);
      merged.push(cmd);
    }
    // Query without the leading slash. Empty (`/`) → show everything.
    const query = inputValue.trim().slice(1).toLowerCase();
    if (!query) return merged.slice(0, MAX_SUGGESTIONS);

    // Rank by match quality: exact name → name-prefix → name-substring →
    // description-substring. Within a tier, shorter names sort first so the
    // closest command floats to the top (mirrors the source's Fuse ordering
    // without pulling in a fuzzy-search dependency).
    const ranked: { cmd: CommandSuggestion; score: number }[] = [];
    for (const cmd of merged) {
      const name = cmd.name.slice(1).toLowerCase();
      const desc = cmd.description.toLowerCase();
      let score: number;
      if (name === query) score = 0;
      else if (name.startsWith(query)) score = 1;
      else if (name.includes(query)) score = 2;
      else if (desc.includes(query)) score = 3;
      else continue;
      ranked.push({ cmd, score });
    }
    ranked.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.cmd.name.length !== b.cmd.name.length) return a.cmd.name.length - b.cmd.name.length;
      return a.cmd.name.localeCompare(b.cmd.name);
    });
    return ranked.map((r) => r.cmd).slice(0, MAX_SUGGESTIONS);
  }, [inputValue, extraCommands]);

  const showCommandSuggestions =
    filteredCommands.length > 0 &&
    !showModeSelector &&
    !showTaskModeSelector &&
    !showThinkSelector &&
    !showEffortSelector;

  const commandSuggestions: CommandSuggestion[] = useMemo(() => {
    if (!showCommandSuggestions) {
      setSelectedCommandIndex(-1);
      return [];
    }
    // Auto-select the first match so Enter/Tab work without arrowing first.
    const effective =
      selectedCommandIndex < 0 || selectedCommandIndex >= filteredCommands.length
        ? 0
        : selectedCommandIndex;
    return filteredCommands.map((item, i) => ({
      ...item,
      isSelected: i === effective,
    }));
  }, [showCommandSuggestions, filteredCommands, selectedCommandIndex]);

  const handleKey = useCallback(
    (input: string, key: Key): boolean => {
      if (!showCommandSuggestions) return false;

      // Command suggestions: arrows navigate (auto-selected at 0), Tab completes
      // the name (stay to add args), Enter runs the highlighted command — except
      // /mode and /tasks, which complete-then-open their dedicated selectors.
      const eff =
        selectedCommandIndex < 0 || selectedCommandIndex >= filteredCommands.length
          ? 0
          : selectedCommandIndex;
      if (key.upArrow) {
        setSelectedCommandIndex(eff <= 0 ? filteredCommands.length - 1 : eff - 1);
        return true;
      }
      if (key.downArrow) {
        setSelectedCommandIndex(eff >= filteredCommands.length - 1 ? 0 : eff + 1);
        return true;
      }
      if (key.tab) {
        const selected = filteredCommands[eff];
        if (selected) {
          setInputValue(selected.name + " ");
          setSelectedCommandIndex(-1);
          return true;
        }
      }
      if (key.return) {
        const selected = filteredCommands[eff];
        if (selected) {
          if (selected.name === "/mode" || selected.name === "/tasks") {
            // Complete to open the inline selector instead of running it bare.
            setInputValue(selected.name + " ");
          } else if (selected.completionOnly) {
            // Nested command group/action: reveal its next argument level.
            setInputValue(selected.name + " ");
          } else {
            // Run the highlighted command in one keystroke.
            handleSubmit(selected.name);
          }
          setSelectedCommandIndex(-1);
          return true;
        }
      }
      // fall through: printable keys / backspace edit the query and re-filter
      return false;
    },
    [showCommandSuggestions, selectedCommandIndex, filteredCommands, setInputValue, handleSubmit],
  );

  return { showCommandSuggestions, commandSuggestions, handleKey };
}
