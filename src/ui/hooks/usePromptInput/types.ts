/**
 * types.ts — the suggestion shapes produced by the prompt-input selectors.
 * ModeSelector renders all of them structurally (see its `SelectorItem`), so
 * the only difference is the concrete `mode` type.
 */

import type { PermissionMode } from "../../../permissions/permissions.js";
import type { TaskMode } from "../../../state/taskModeStore.js";

export interface ModeSuggestion {
  key: string;
  mode: PermissionMode;
  description: string;
  isCurrent: boolean;
  isSelected: boolean;
}

export interface TaskModeSuggestion {
  key: string;
  mode: TaskMode;
  description: string;
  isCurrent: boolean;
  isSelected: boolean;
}

/** Generic value selector (think / effort) rendered by ModeSelector. */
export interface ValueSuggestion {
  key: string;
  mode: string;
  description: string;
  isCurrent: boolean;
  isSelected: boolean;
}
