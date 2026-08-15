/**
 * Type System for Scientific Tool Validity Domains & Preconditions (AI4S).
 *
 * Implements formal contracts (accepts, scale, requires_tag, requires_state, excludes)
 * and runtime artifact state tracking for deterministic method-validity checking.
 */

export interface ScaleBound {
  min?: number;
  max?: number;
  soft_min?: number;
  soft_max?: number;
  unit?: string;
  value?: number;
}

export interface ScientificPreconditions {
  contract_version?: string;
  category?: "docking" | "affinity_scoring" | "pocket_finding" | "dynamics" | "general" | string;
  accepts?: {
    ligand?: string[];
    receptor?: string[];
    [key: string]: string[] | undefined;
  };
  search_scope?: ("blind" | "pocket_targeted" | string)[];
  scale?: Record<string, number | ScaleBound>;
  requires_tag?: Record<string, Record<string, string[] | string>>;
  requires_state?: string[];
  excludes?: {
    binding_mode?: string[];
    search_scope?: string[];
    [key: string]: string[] | undefined;
  };
  confidence?: "annotated_from_docs" | "verified_by_experiment" | "community_contributed" | string;
  validated_against?: {
    tool_version?: string;
    forcefield?: string;
    [key: string]: string | undefined;
  };
}

export type PreconditionStatus = "verified" | "unverified" | "none";

export interface ArtifactDescriptor {
  id: string;
  kind: "structure" | "ligand" | "receptor" | "trajectory" | "table" | "report" | string;
  format: string;
  filePath?: string;
  tags?: Record<string, string | number | boolean>;
  atomCount?: number;
  rotatableBonds?: number;
  states?: string[];
  summary?: Record<string, unknown>;
}

export interface SessionScientificState {
  artifacts: Map<string, ArtifactDescriptor>;
  activeLigand?: ArtifactDescriptor;
  activeReceptor?: ArtifactDescriptor;
  bindingMode?:
    "noncovalent" | "covalent" | "metal_coordinated" | "macrocycle_flexible" | "peptide" | string;
  searchScope?: "blind" | "pocket_targeted" | string;
  taskCategory?: "docking" | "affinity_scoring" | "pocket_finding" | "dynamics" | string;
  pipelineStates: Set<string>;
  hasCommercialLicense?: boolean;
}

export interface TypeCheckResult {
  toolName: string;
  isValid: boolean;
  status: "valid" | "unverified" | "gated";
  rejectionReasons: string[];
  softWarnings: string[];
}

export interface ScientificVocabulary {
  version: string;
  modalities: {
    ligand: string[];
    receptor: string[];
  };
  provenance: string[];
  binding_modes: string[];
  search_scopes: string[];
  pipeline_states: string[];
  units: Record<string, string[]>;
}
