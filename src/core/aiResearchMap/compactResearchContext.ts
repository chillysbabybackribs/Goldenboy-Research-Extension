import { getSourceFamily, suggestProcessesForQuestion } from "./aiResearchMap";
import type { FreshnessNeed, ResearchProcessId, SourceFamilyId, TrustType } from "./types";

const maxExampleDomains = 3;
const maxQueryHints = 3;

export type CompactResearchContext = {
  matchedProcesses: Array<{
    id: ResearchProcessId;
    label: string;
    requiredEvidence: string[];
    suggestedSourceFamilies: SourceFamilyId[];
    completionSignals: string[];
    avoidClaimingWithoutEvidence: string[];
  }>;
  sourceFamilies: Array<{
    id: SourceFamilyId;
    label: string;
    trustType: TrustType;
    freshnessNeed: FreshnessNeed;
    exampleDomains: string[];
    queryHints: string[];
  }>;
};

export function buildCompactResearchContext(userPrompt: string): CompactResearchContext {
  const matchedProcesses = suggestProcessesForQuestion(userPrompt);

  if (matchedProcesses.length === 0) {
    return {
      matchedProcesses: [],
      sourceFamilies: []
    };
  }

  const sourceFamilyIds = Array.from(
    new Set(matchedProcesses.flatMap((process) => process.suggestedSourceFamilies))
  );

  return {
    matchedProcesses: matchedProcesses.map((process) => ({
      id: process.id,
      label: process.label,
      requiredEvidence: [...process.requiredEvidence],
      suggestedSourceFamilies: [...process.suggestedSourceFamilies],
      completionSignals: [...process.completionSignals],
      avoidClaimingWithoutEvidence: [...process.avoidClaimingWithoutEvidence]
    })),
    sourceFamilies: sourceFamilyIds.flatMap((sourceFamilyId) => {
      const sourceFamily = getSourceFamily(sourceFamilyId);

      if (!sourceFamily) {
        return [];
      }

      return [
        {
          id: sourceFamily.id,
          label: sourceFamily.label,
          trustType: sourceFamily.trustType,
          freshnessNeed: sourceFamily.freshnessNeed,
          exampleDomains: sourceFamily.exampleDomains.slice(0, maxExampleDomains),
          queryHints: sourceFamily.queryHints.slice(0, maxQueryHints)
        }
      ];
    })
  };
}
