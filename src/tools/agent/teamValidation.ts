import type { ToolContext } from "../Tool.js";
import { isAgentTeamsEnabled } from "../../utils/agentTeamsEnabled.js";
import { getActiveTeam } from "../../state/teamContext.js";
import {
  formatAgentId,
  TEAM_LEAD_NAME,
} from "../../utils/teamHelpers.js";

export interface TeammateIdentity {
  agentId: string;
  agentName: string;
  teamName: string;
}

export interface TeamValidationResult {
  error?: string;
  teammateIdentity?: TeammateIdentity;
}

export function validateTeamInvariants(args: {
  name?: string;
  team_name?: string;
  context: ToolContext;
  run_in_background?: boolean;
}): TeamValidationResult {
  const { name, team_name, context, run_in_background } = args;

  if (!name && !team_name) {
    return {};
  }

  if (!isAgentTeamsEnabled()) {
    return {
      error:
        "Error: Agent Teams feature is not enabled. Drop `name` / `team_name`, or restart with --agent-teams (or set EASY_AGENT_TEAMS=1).",
    };
  }

  if (!name || !team_name) {
    return {
      error:
        "Error: `name` and `team_name` must both be set (or both omitted). A named teammate without a team has no inbox; a team_name without a name has no member to register.",
    };
  }

  if (name === TEAM_LEAD_NAME) {
    return {
      error: `Error: "${TEAM_LEAD_NAME}" is reserved for the team lead — pick a different teammate name.`,
    };
  }

  const active = getActiveTeam();
  if (!active) {
    return {
      error:
        "Error: no team is currently active. Call TeamCreate before spawning a named teammate.",
    };
  }

  if (active.teamName !== team_name) {
    return {
      error: `Error: team_name "${team_name}" does not match the active team "${active.teamName}".`,
    };
  }

  if (
    (
      context as ToolContext & {
        teammateIdentity?: { teamName: string };
      }
    ).teammateIdentity
  ) {
    return {
      error:
        "Error: teammates cannot spawn nested teammates. Use plain `Agent({ subagent_type, prompt })` for one-shot delegation, or ask the team lead to spawn a new teammate.",
    };
  }

  if (run_in_background === false) {
    return {
      error:
        "Error: named teammates must run in the background (`run_in_background: true`). A foreground teammate would block the lead's loop and be unreachable by SendMessage anyway.",
    };
  }

  return {
    teammateIdentity: {
      agentId: formatAgentId(name, team_name),
      agentName: name,
      teamName: team_name,
    },
  };
}
