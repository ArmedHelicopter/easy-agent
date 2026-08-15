/**
 * bootstrap.ts — session initialization / restore, extracted from
 * useAgentSession. Builds the QueryEngine once permission settings are loaded
 * (or restores a prior session), wires the permission-request bridge and the
 * mode-change callback, and publishes the engine via `engineRef`. Behavior is
 * unchanged from the pre-split hook.
 */

import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { QueryEngine } from "../../../core/queryEngine.js";
import {
  loadPermissionSettings,
  type PermissionDecision,
  type PermissionMode,
  type PermissionRequest,
  type PermissionRuleSet,
  type PermissionSettings,
} from "../../../permissions/permissions.js";
import type { ToolContext } from "../../../tools/Tool.js";
import { loadSettingsDiagnostics } from "../../../utils/settings.js";
import { readPlan, getPlanFilePath } from "../../../context/plans.js";
import {
  initSessionStorage,
  restoreSession,
  type FileHistorySnapshotRecord,
} from "../../../session/storage.js";
import { configureFileHistory, restoreFileHistorySnapshots } from "../../../session/fileHistory.js";
import { modeChangeNotice } from "./notices.js";
import type { PermissionPromptState, SystemNotice, UsageSummary } from "../../types.js";

export interface SessionBootstrapParams {
  model: string;
  permissionMode: PermissionMode | undefined;
  shouldResume: boolean | undefined;
  resumeSessionId: string | null | undefined;
  permissionSettings: PermissionSettings | null;
  toolContext: ToolContext;
  sessionIdRef: MutableRefObject<string>;
  sessionRulesRef: MutableRefObject<PermissionRuleSet>;
  engineRef: MutableRefObject<QueryEngine | null>;
  permissionResolverRef: MutableRefObject<((decision: PermissionDecision) => void) | null>;
  setMessages: Dispatch<SetStateAction<MessageParam[]>>;
  setTotalUsage: Dispatch<SetStateAction<UsageSummary | null>>;
  setSystemNotice: Dispatch<SetStateAction<SystemNotice | null>>;
  setCurrentModel: Dispatch<SetStateAction<string>>;
  setActivePermissionMode: Dispatch<SetStateAction<string>>;
  setSpinnerLabel: Dispatch<SetStateAction<string>>;
  setPermissionPrompt: Dispatch<SetStateAction<PermissionPromptState | null>>;
}

export function useSessionBootstrap({
  model,
  permissionMode,
  shouldResume,
  resumeSessionId,
  permissionSettings,
  toolContext,
  sessionIdRef,
  sessionRulesRef,
  engineRef,
  permissionResolverRef,
  setMessages,
  setTotalUsage,
  setSystemNotice,
  setCurrentModel,
  setActivePermissionMode,
  setSpinnerLabel,
  setPermissionPrompt,
}: SessionBootstrapParams): void {
  useEffect(() => {
    if (!permissionSettings) return;

    let cancelled = false;

    const initialize = async () => {
      try {
        let initialMessages: MessageParam[] = [];
        let initialUsage = { input_tokens: 0, output_tokens: 0 };
        let restoredFileHistory: FileHistorySnapshotRecord[] = [];

        if (shouldResume) {
          const restored = await restoreSession(toolContext.cwd, resumeSessionId ?? undefined);
          if (cancelled) return;
          sessionIdRef.current = restored.summary.sessionId;
          initialMessages = restored.messages;
          initialUsage = restored.summary.totalUsage;
          restoredFileHistory = restored.fileHistorySnapshots;
          setMessages(restored.messages);
          setTotalUsage({
            input: restored.summary.totalUsage.input_tokens,
            output: restored.summary.totalUsage.output_tokens,
          });
          setSystemNotice({
            tone: "info",
            title: "Session restored",
            body: `Resumed session ${restored.summary.sessionId} with ${restored.summary.messageCount} messages.`,
          });
        } else {
          const startedAt = new Date().toISOString();
          await initSessionStorage({
            sessionId: sessionIdRef.current,
            cwd: toolContext.cwd,
            startedAt,
            updatedAt: startedAt,
            model,
          });
        }

        // Stage 26: bind file-history to this session (reads the
        // checkpointingEnabled setting + sets the backup dir / cwd), then
        // fold any persisted snapshots back in so /rewind survives --resume.
        await configureFileHistory(toolContext.cwd, sessionIdRef.current);
        if (restoredFileHistory.length > 0) {
          restoreFileHistorySnapshots(restoredFileHistory);
        }

        const engine = new QueryEngine({
          model,
          toolContext,
          initialMessages,
          initialUsage,
          permissionMode: permissionMode ?? permissionSettings.mode,
          permissionSettings,
          sessionPermissionRules: sessionRulesRef.current,
          onPermissionRequest: async (request: PermissionRequest) => {
            const isPlanExit = request.toolName === "ExitPlanMode";
            setSpinnerLabel(isPlanExit ? "Waiting for plan approval" : "Waiting for permission");

            let planContent: string | undefined;
            let planFilePath: string | undefined;
            if (isPlanExit) {
              planContent = (await readPlan()) ?? undefined;
              planFilePath = getPlanFilePath();
            }

            setPermissionPrompt({
              toolName: request.toolName,
              summary: request.summary,
              risk: request.risk,
              ruleHint: request.ruleHint,
              input: request.input,
              isPlanExit,
              planContent,
              planFilePath,
            });
            return new Promise<PermissionDecision>((resolve) => {
              permissionResolverRef.current = resolve;
            });
          },
        });
        engine.onModeChange((newMode, _previousMode) => {
          setActivePermissionMode(newMode);
          setSystemNotice(modeChangeNotice(newMode));
        });
        engineRef.current = engine;
        setCurrentModel(model);
      } catch (error: unknown) {
        if (cancelled) return;
        setSystemNotice({
          tone: "error",
          title: "Session restore error",
          body: error instanceof Error ? error.message : String(error),
        });
      }
    };

    void initialize();

    return () => {
      cancelled = true;
    };
    // The setters and refs below are stable across renders; only the values
    // listed here should retrigger initialization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, permissionMode, permissionSettings, resumeSessionId, shouldResume, toolContext]);
}

export interface PermissionSettingsLoadParams {
  setPermissionSettings: Dispatch<SetStateAction<PermissionSettings | null>>;
  setSystemNotice: Dispatch<SetStateAction<SystemNotice | null>>;
}

/**
 * Load permission settings + settings diagnostics once on mount. Bootstrap
 * waits for `permissionSettings` to be set before constructing the engine.
 */
export function usePermissionSettingsLoad({
  setPermissionSettings,
  setSystemNotice,
}: PermissionSettingsLoadParams): void {
  useEffect(() => {
    const cwd = process.cwd();
    void loadPermissionSettings(cwd)
      .then(setPermissionSettings)
      .catch((error: unknown) => {
        setSystemNotice({
          tone: "error",
          title: "Permission settings error",
          body: error instanceof Error ? error.message : String(error),
        });
      });
    // A malformed settings.json degrades to "ignored" rather than crashing the
    // CLI — surface a single non-fatal notice so the user knows their config
    // isn't being applied and where to fix it.
    void loadSettingsDiagnostics(cwd)
      .then((errors) => {
        if (errors.length === 0) return;
        setSystemNotice({
          tone: "error",
          title: "Some settings were ignored",
          body: [
            ...errors,
            "",
            "Fix the file(s) above; the rest of your config still applies.",
          ].join("\n"),
        });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
