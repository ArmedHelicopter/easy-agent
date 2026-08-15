import { randomUUID } from "node:crypto";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import type { LoopTerminationReason } from "./agenticLoop.js";
import {
  loadPermissionSettings,
  type PermissionDecision,
  type PermissionMode,
  type PermissionRequest,
  type PermissionRuleSet,
  type PermissionSettings,
} from "../permissions/permissions.js";
import type { ToolContext } from "../tools/Tool.js";
import type { Usage } from "../types/message.js";
import { type SettingSource } from "../config/sources.js";
import { submitUserInput } from "./queryEngine/dispatch.js";
import type { TurnContext } from "./queryEngine/turnContext.js";

// Public types live in ./queryEngine/types.ts — imported for internal use and
// re-exported so existing `from "../core/queryEngine.js"` imports (UI hooks,
// components, headless, scripts) keep working unchanged.
import type {
  ResumeSessionInfo,
  MemoryPickerItem,
  PermissionRuleScope,
  PermissionRuleRow,
  PermissionsViewData,
  PluginAvailableRow,
  PluginComponentCounts,
  PluginComponentNames,
  PluginInstalledRow,
  PluginMarketplaceRow,
  PluginViewData,
  DiffFilePatch,
  DiffViewData,
  QueryEngineEvent,
  QueryEngineOptions,
  QueryEngineState,
} from "./queryEngine/types.js";
export type {
  ResumeSessionInfo,
  MemoryPickerItem,
  PermissionRuleScope,
  PermissionRuleRow,
  PermissionsViewData,
  PluginAvailableRow,
  PluginComponentCounts,
  PluginComponentNames,
  PluginInstalledRow,
  PluginMarketplaceRow,
  PluginViewData,
  DiffFilePatch,
  DiffViewData,
  QueryEngineEvent,
  QueryEngineOptions,
  QueryEngineState,
};
export type { PluginMutation } from "./queryEngine/commands/plugin.js";

// Pure, side-effect-free helpers live in ./queryEngine/helpers.ts.
import { createEmptyUsage } from "./queryEngine/helpers.js";

// Extracted slash-command handlers + the context seam they run against.
import type { CommandContext } from "./queryEngine/commands/context.js";
import {
  handleStatusCommand,
  handleContextCommand,
  handleDoctorCommand,
} from "./queryEngine/commands/diagnostics.js";
import { handleDiffCommand } from "./queryEngine/commands/diff.js";
import {
  handleCopyCommand,
  handleExportCommand,
  handleResumeCommand,
} from "./queryEngine/commands/sessionExport.js";
import {
  handlePermissionsCommand,
  buildPermissionsView,
  mutatePermissionRule as mutatePermissionRuleImpl,
} from "./queryEngine/commands/permissions.js";
import { handleMemoryCommand } from "./queryEngine/commands/memory.js";
import { handleConfigCommand, handleOutputStyleCommand } from "./queryEngine/commands/config.js";
import {
  handleSkillsCommand,
  handleAgentsCommand,
  handleHooksCommand,
  handleMcpCommand,
} from "./queryEngine/commands/registry.js";
import { handleRewindCommand } from "./queryEngine/commands/rewind.js";
import { handleModeCommand } from "./queryEngine/commands/mode.js";
import { handleTasksCommand } from "./queryEngine/commands/tasks.js";
import { handleUsageCommand } from "./queryEngine/commands/usage.js";
import { handleModelCommand } from "./queryEngine/commands/model.js";
import { handleCompactCommand } from "./queryEngine/commands/compact.js";
import { handleThinkCommand, handleEffortCommand } from "./queryEngine/commands/thinking.js";
import {
  handleHelpCommand,
  handleClearCommand,
  handleHistoryCommand,
} from "./queryEngine/commands/misc.js";
import {
  handlePluginCommand,
  mutatePlugin as mutatePluginImpl,
  previewPlugin as previewPluginImpl,
  type PluginMutation,
} from "./queryEngine/commands/plugin.js";
import type { PluginInstallPreview } from "../plugins/install.js";
import { buildPluginView } from "./queryEngine/commands/pluginView.js";

export class QueryEngine {
  private messages: MessageParam[];
  private totalUsage: Usage;
  private readonly defaultModel: string;
  private sessionModelOverride: string | null = null;
  /**
   * Stage 23: one-shot model override for a single turn, set when a user
   * command's frontmatter declares `model:`. Cleared after the turn ends so
   * the next prompt reverts to the session/default model.
   */
  private turnModelOverride: string | null = null;
  private readonly toolContext: ToolContext;
  private currentPermissionMode: PermissionMode;
  private prePlanMode: PermissionMode | null = null;
  // Not readonly: `/config set` can rewrite permission rules / mode and call
  // reloadPermissionSettings() to apply them live (no restart needed).
  private permissionSettings?: PermissionSettings;
  private readonly sessionPermissionRules: PermissionRuleSet;
  private readonly onPermissionRequest?: (
    request: PermissionRequest,
  ) => Promise<PermissionDecision>;
  private abortController: AbortController | null = null;
  private usageAnchorIndex: number = -1;
  private lastCallUsage: Usage = { input_tokens: 0, output_tokens: 0 };
  private modeChangeCallback?: (mode: PermissionMode, previousMode: PermissionMode) => void;
  private needsPlanModeExitAttachment = false;
  /**
   * Stage 22: tracks whether SessionStart hooks have already fired
   * this process. The hook is a once-per-session boot signal — we
   * deliberately do NOT re-fire on /clear, because source treats
   * /clear as a different event type ("source: clear") that we don't
   * teach in this stage.
   */
  private sessionStartHooksFired = false;

  /**
   * Stage 26: the id of the current user turn. File-history snapshots bind to
   * this id (mirrors source's `messageId` on `fileHistoryMakeSnapshot`), and
   * `/rewind` resolves a target snapshot by walking these per-turn ids. The UI
   * layer calls `beginUserTurn()` right before persisting the user prompt so
   * the transcript entry and the snapshot share the same id; the auto-trigger
   * (background-agent) path lazily generates one inside `submitMessage`.
   */
  private currentMessageId: string | null = null;

  constructor(options: QueryEngineOptions) {
    this.messages = [...(options.initialMessages ?? [])];
    this.totalUsage = { ...(options.initialUsage ?? createEmptyUsage()) };
    this.usageAnchorIndex = this.messages.length > 0 ? this.messages.length - 1 : -1;
    this.defaultModel = options.model;
    this.toolContext = options.toolContext;
    this.currentPermissionMode = options.permissionMode ?? "default";
    this.permissionSettings = options.permissionSettings;
    this.sessionPermissionRules = options.sessionPermissionRules ?? { allow: [], deny: [] };
    this.onPermissionRequest = options.onPermissionRequest;
  }

  getPermissionMode(): PermissionMode {
    return this.currentPermissionMode;
  }

  /**
   * Re-read permission settings from disk and apply them to this live session.
   * Called by `/config set` so a permission-rule / mode change takes effect on
   * the next tool call without a restart. We do NOT clobber an explicit
   * in-session `/mode` choice: mode is only adopted from settings when the
   * session is still on the default and not currently in plan mode.
   */
  async reloadPermissionSettings(): Promise<void> {
    const next = await loadPermissionSettings(this.toolContext.cwd);
    this.permissionSettings = next;
    if (this.currentPermissionMode === "default" && this.prePlanMode === null) {
      this.currentPermissionMode = next.mode;
    }
    // Re-snapshot the `disableAllHooks` kill switch so toggling it via
    // `/config set` takes effect this session without a restart.
    const { refreshHookDisableFromSettings } = await import("../hooks/settings.js");
    await refreshHookDisableFromSettings(this.toolContext.cwd).catch(() => {});
  }

  /** Register a callback for when mode changes (used by UI layer). */
  onModeChange(callback: (mode: PermissionMode, previousMode: PermissionMode) => void): void {
    this.modeChangeCallback = callback;
  }

  private setPermissionMode(mode: PermissionMode): void {
    const previous = this.currentPermissionMode;
    if (mode === "plan" && previous !== "plan") {
      this.prePlanMode = previous;
      this.needsPlanModeExitAttachment = false;
    }
    if (mode !== "plan" && previous === "plan" && this.prePlanMode !== null) {
      this.currentPermissionMode = this.prePlanMode;
      this.prePlanMode = null;
      this.needsPlanModeExitAttachment = true;
    } else {
      this.currentPermissionMode = mode;
    }
    if (this.currentPermissionMode !== previous) {
      this.modeChangeCallback?.(this.currentPermissionMode, previous);
    }
  }

  private addSessionAllowRules(rules: string[]): void {
    for (const rule of rules) {
      if (!this.sessionPermissionRules.allow.includes(rule)) {
        this.sessionPermissionRules.allow.push(rule);
      }
    }
  }

  /**
   * Clear conversation history and prepare an "implement this plan" message.
   * Used after ExitPlanMode with the "clear context" option.
   */
  clearContextAndImplement(planContent: string, allowedPrompts?: string[]): string {
    this.messages = [];
    this.invalidateUsageAnchor();
    if (allowedPrompts) {
      this.addSessionAllowRules(allowedPrompts);
    }
    return `Implement the following plan:\n\n${planContent}`;
  }

  getState(): QueryEngineState {
    return {
      messages: [...this.messages],
      totalUsage: { ...this.totalUsage },
      model: this.getActiveModel(),
      modelSource: this.getModelSource(),
    };
  }

  /**
   * Stage 26: open a fresh user turn, generating the id that file-history
   * snapshots for this turn will bind to. Returns the id so the caller can
   * stamp it onto the persisted user-message transcript entry, keeping the
   * transcript and the snapshot in lockstep.
   */
  beginUserTurn(): string {
    this.currentMessageId = randomUUID();
    return this.currentMessageId;
  }

  /** Stage 26: id of the active user turn (null before the first turn). */
  getCurrentMessageId(): string | null {
    return this.currentMessageId;
  }

  interrupt(): boolean {
    if (!this.abortController) {
      return false;
    }
    this.abortController.abort();
    this.abortController = null;
    return true;
  }

  async *submitMessage(
    input: string,
  ): AsyncGenerator<QueryEngineEvent, { handled: boolean; reason?: LoopTerminationReason }> {
    return yield* submitUserInput(this.turnContext(), input);
  }

  private invalidateUsageAnchor(): void {
    this.usageAnchorIndex = -1;
    this.lastCallUsage = { input_tokens: 0, output_tokens: 0 };
  }

  private getActiveModel(): string {
    return this.turnModelOverride ?? this.sessionModelOverride ?? this.defaultModel;
  }

  private getModelSource(): "default" | "session" {
    return this.sessionModelOverride ? "session" : "default";
  }

  /**
   * Build the CommandContext handed to extracted slash-command handlers.
   * Arrow functions capture `this` so handlers read live engine state at call
   * time; cwd/sessionId/defaultModel are effectively immutable for the session.
   */
  private commandContext(): CommandContext {
    return {
      cwd: this.toolContext.cwd,
      sessionId: this.toolContext.sessionId,
      defaultModel: this.defaultModel,
      getMessages: () => this.messages,
      getTotalUsage: () => this.totalUsage,
      getActiveModel: () => this.getActiveModel(),
      getModelSource: () => this.getModelSource(),
      getPermissionMode: () => this.currentPermissionMode,
      getPrePlanMode: () => this.prePlanMode,
      applyRestoredSession: (messages, totalUsage) => {
        this.messages = [...messages];
        this.totalUsage = { ...totalUsage };
        this.usageAnchorIndex = this.messages.length > 0 ? this.messages.length - 1 : -1;
        this.lastCallUsage = { input_tokens: 0, output_tokens: 0 };
        this.currentMessageId = null;
        // A resumed session is a fresh boot for the SessionStart hook semantics.
        this.sessionStartHooksFired = false;
      },
      getPermissionSettings: () => this.permissionSettings,
      getSessionPermissionRules: () => this.sessionPermissionRules,
      reloadPermissionSettings: () => this.reloadPermissionSettings(),
      setPermissionMode: (mode) => this.setPermissionMode(mode),
      getSessionModelOverride: () => this.sessionModelOverride,
      setSessionModelOverride: (model) => {
        this.sessionModelOverride = model;
      },
      getLastCallUsage: () => this.lastCallUsage,
      getUsageAnchorIndex: () => this.usageAnchorIndex,
      setMessages: (messages) => {
        this.messages = [...messages];
      },
      invalidateUsageAnchor: () => this.invalidateUsageAnchor(),
    };
  }

  /**
   * Build the TurnContext handed to the extracted turn pipeline
   * (`dispatch.ts` + `turnPipeline.ts`). Arrow functions capture `this` so the
   * pipeline reads/writes live engine state at call time.
   */
  private turnContext(): TurnContext {
    return {
      cwd: this.toolContext.cwd,
      sessionId: this.toolContext.sessionId,
      beginUserTurn: () => this.beginUserTurn(),
      getCurrentMessageId: () => this.currentMessageId,
      getSessionStartHooksFired: () => this.sessionStartHooksFired,
      setSessionStartHooksFired: (fired) => {
        this.sessionStartHooksFired = fired;
      },
      setTurnModelOverride: (model) => {
        this.turnModelOverride = model;
      },
      getMessages: () => this.messages,
      setMessages: (messages) => {
        this.messages = [...messages];
      },
      getTotalUsage: () => this.totalUsage,
      setTotalUsage: (usage) => {
        this.totalUsage = usage;
      },
      getLastCallUsage: () => this.lastCallUsage,
      setLastCallUsage: (usage) => {
        this.lastCallUsage = usage;
      },
      getUsageAnchorIndex: () => this.usageAnchorIndex,
      setUsageAnchorIndex: (index) => {
        this.usageAnchorIndex = index;
      },
      invalidateUsageAnchor: () => this.invalidateUsageAnchor(),
      getActiveModel: () => this.getActiveModel(),
      getPermissionMode: () => this.currentPermissionMode,
      setPermissionMode: (mode) => this.setPermissionMode(mode),
      addSessionAllowRules: (rules) => this.addSessionAllowRules(rules),
      getPermissionSettings: () => this.permissionSettings,
      getSessionPermissionRules: () => this.sessionPermissionRules,
      getOnPermissionRequest: () => this.onPermissionRequest,
      getToolContext: () => this.toolContext,
      getNeedsPlanModeExitAttachment: () => this.needsPlanModeExitAttachment,
      setNeedsPlanModeExitAttachment: (needed) => {
        this.needsPlanModeExitAttachment = needed;
      },
      setAbortController: (controller) => {
        this.abortController = controller;
      },
      runCommand: (command) => this.handleCommand(command),
    };
  }

  private async *handleCommand(
    command: string,
  ): AsyncGenerator<QueryEngineEvent, { handled: boolean }> {
    const [name, ...args] = command.slice(1).split(/\s+/).filter(Boolean);

    switch (name) {
      case "help":
        return yield* handleHelpCommand();
      case "config":
        return yield* handleConfigCommand(this.commandContext(), args);
      case "mcp":
        return yield* handleMcpCommand(args);
      case "plugin":
      case "plugins":
        return yield* handlePluginCommand(this.commandContext(), args);
      case "marketplace":
        // Shorthand for `/plugin marketplace ...` (plan §35.6 alias).
        return yield* handlePluginCommand(this.commandContext(), ["marketplace", ...args]);
      case "reload-plugins":
        return yield* handlePluginCommand(this.commandContext(), ["reload"]);
      case "output-style":
      case "output_style":
        return yield* handleOutputStyleCommand(args);
      case "skills":
        return yield* handleSkillsCommand(this.commandContext(), args);
      case "agents":
        return yield* handleAgentsCommand();
      case "hooks":
      case "hook":
        return yield* handleHooksCommand(this.commandContext());
      case "mode":
        return yield* handleModeCommand(this.commandContext(), args);
      case "tasks":
        return yield* handleTasksCommand(this.commandContext(), args);
      case "clear":
        return yield* handleClearCommand(this.commandContext());
      case "cost":
        return yield* handleUsageCommand(this.commandContext());
      case "model":
        return yield* handleModelCommand(this.commandContext(), args);
      case "history":
        return yield* handleHistoryCommand(this.commandContext());
      case "compact":
        return yield* handleCompactCommand(this.commandContext(), args);
      case "rewind":
      case "checkpoint":
        return yield* handleRewindCommand(this.commandContext(), args);
      case "status":
        return yield* handleStatusCommand(this.commandContext());
      case "context":
        return yield* handleContextCommand(this.commandContext());
      case "doctor":
        return yield* handleDoctorCommand(this.commandContext());
      case "copy":
        return yield* handleCopyCommand(this.commandContext(), args);
      case "export":
        return yield* handleExportCommand(this.commandContext(), args);
      case "resume":
      case "continue":
        return yield* handleResumeCommand(this.commandContext(), args);
      case "diff":
        return yield* handleDiffCommand(this.commandContext(), args);
      case "permissions":
      case "allowed-tools":
      case "allowed_tools":
        return yield* handlePermissionsCommand(this.commandContext(), args);
      case "memory":
        return yield* handleMemoryCommand(this.commandContext(), args);
      case "think":
        return yield* handleThinkCommand(this.commandContext(), args);
      case "effort":
        return yield* handleEffortCommand(args);
      default:
        yield {
          type: "command",
          kind: "error",
          message: `Unknown command: /${name}. Try /help.`,
        };
        return { handled: true };
    }
  }

  /**
   * Build the structured allow/deny rule list for the `/permissions` overlay.
   * Public because the UI overlay calls it directly; the implementation lives
   * in ./queryEngine/commands/permissions.ts.
   */
  async getPermissionsView(): Promise<PermissionsViewData> {
    return buildPermissionsView(this.commandContext());
  }

  /**
   * Apply a single allow/deny rule change from the interactive `/permissions`
   * overlay, then hot-reload permission settings and return the fresh view.
   * `scope` must be a persisted layer — "session" rules aren't editable here.
   */
  async mutatePermissionRule(
    op: "allow" | "deny" | "remove",
    rule: string,
    scope: SettingSource,
  ): Promise<PermissionsViewData> {
    return mutatePermissionRuleImpl(this.commandContext(), op, rule, scope);
  }

  /**
   * Apply one action from the interactive `/plugin` manager, reconcile the live
   * registries, and return the refreshed view so the overlay stays in sync.
   */
  async mutatePlugin(action: PluginMutation): Promise<PluginViewData> {
    return mutatePluginImpl(this.commandContext(), action);
  }

  /** Validate and describe a plugin package without changing any state. */
  async previewPlugin(pluginId: string): Promise<PluginInstallPreview> {
    return previewPluginImpl(pluginId);
  }

  /** Rebuild the `/plugin` manager snapshot without changing anything. */
  async refreshPluginView(): Promise<PluginViewData> {
    return buildPluginView(this.commandContext().cwd);
  }
}
