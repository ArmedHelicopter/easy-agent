/**
 * permissionKeys.ts — the permission-prompt keyboard handler, extracted from
 * usePromptInput. Pure (no hooks): the parent owns `selectedPermissionIndex`
 * state and calls this only when a permission prompt owns the keyboard. It
 * always consumes the key — a permission dialog never lets input leak through.
 */

import type { Dispatch, SetStateAction } from "react";
import type { Key } from "ink";
import type { PermissionDecision } from "../../../permissions/permissions.js";

export interface PermissionKeyContext {
  isPlanExitPrompt: boolean;
  selectedPermissionIndex: number;
  setSelectedPermissionIndex: Dispatch<SetStateAction<number>>;
  onPermissionDecision: (decision: PermissionDecision) => boolean;
}

function choosePermissionOption(
  index: number,
  onPermissionDecision: (decision: PermissionDecision) => boolean,
): void {
  if (index === 0) onPermissionDecision("allow_once");
  else if (index === 1) onPermissionDecision("allow_always");
  else onPermissionDecision("deny");
}

export function handlePermissionKey(input: string, key: Key, ctx: PermissionKeyContext): boolean {
  const { isPlanExitPrompt, selectedPermissionIndex, setSelectedPermissionIndex, onPermissionDecision } =
    ctx;
  const normalized = input.toLowerCase();
  if (isPlanExitPrompt) {
    if (normalized === "y") {
      onPermissionDecision("allow_clear_context");
    } else if (normalized === "k") {
      onPermissionDecision("allow_once");
    } else if (normalized === "n") {
      onPermissionDecision("deny");
    }
  } else {
    if (key.escape) {
      onPermissionDecision("deny");
    } else if (key.upArrow) {
      setSelectedPermissionIndex((prev) => (prev <= 0 ? 2 : prev - 1));
    } else if (key.downArrow) {
      setSelectedPermissionIndex((prev) => (prev >= 2 ? 0 : prev + 1));
    } else if (key.return) {
      choosePermissionOption(selectedPermissionIndex, onPermissionDecision);
    } else if (normalized === "y" || normalized === "1") {
      onPermissionDecision("allow_once");
    } else if (normalized === "a" || normalized === "2") {
      onPermissionDecision("allow_always");
    } else if (normalized === "n" || normalized === "3") {
      onPermissionDecision("deny");
    }
  }
  return true;
}
