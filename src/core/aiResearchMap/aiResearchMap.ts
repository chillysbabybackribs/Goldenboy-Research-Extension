import { researchProcesses } from "./researchProcesses";
import { sourceFamilies } from "./sourceFamilies";
import type { ResearchProcess, ResearchProcessId, SourceFamily, SourceFamilyId } from "./types";

type QuestionRule = {
  id: ResearchProcessId;
  patterns: RegExp[];
};

const questionRules: QuestionRule[] = [
  {
    id: "pricing_and_billing",
    patterns: [
      /\b(pric(e|ing)|cost|billing|bill|token cost|rate card|cache|cached|batch price|discount)\b/i
    ]
  },
  {
    id: "browser_ai_capability",
    patterns: [
      /\b(chrome|browser ai|built-?in ai|gemini nano|prompt api|summarizer api|origin trial|chromestatus)\b/i
    ]
  },
  {
    id: "model_comparison",
    patterns: [/\b(best|compare|comparison|which model|fastest|cheapest|model should|versus|vs\.?)\b/i]
  },
  {
    id: "implementation_debugging",
    patterns: [
      /\b(error|debug|debugging|failing|fails|failed|broken|bug|exception|stack trace|not working)\b/i
    ]
  },
  {
    id: "release_status",
    patterns: [/\b(release|released|launch|launched|deprecat|migration|available|availability|preview|beta)\b/i]
  },
  {
    id: "api_capability",
    patterns: [/\b(api|sdk|function calling|tool calling|structured output|json schema|parameter)\b/i]
  },
  {
    id: "agent_tooling",
    patterns: [/\b(agent|tool use|tool-use|workflow|function call|tools)\b/i]
  },
  {
    id: "coding_agent_evaluation",
    patterns: [/\b(coding agent|code agent|ide|swe-bench|pull request|repo task)\b/i]
  },
  {
    id: "open_source_local_model",
    patterns: [/\b(open source|open-source|local model|ollama|llama\.cpp|hugging face|quant|quantization)\b/i]
  },
  {
    id: "ai_infrastructure_selection",
    patterns: [/\b(infrastructure|inference provider|serve|serving|runtime|vector database|observability|evals)\b/i]
  },
  {
    id: "research_paper_context",
    patterns: [/\b(paper|arxiv|openreview|method|replication|study|research)\b/i]
  },
  {
    id: "field_intelligence",
    patterns: [
      /\b(field report|practitioner|community|reddit|hacker news|forum|real world|adoption)\b/i,
      /\bwhat are people (using|saying)\b/i,
      /\bwhat tools? are (people|teams|developers|creators) using\b/i,
      /\bis .+ still worth using\b/i,
      /\bmoving to something else\b/i,
      /\bwhat is working right now\b/i,
      /\bwhat'?s working right now\b/i
    ]
  }
];

export const aiResearchMap = {
  sourceFamilies,
  researchProcesses
} as const;

export function getAllSourceFamilies(): SourceFamily[] {
  return [...sourceFamilies];
}

export function getSourceFamily(id: SourceFamilyId): SourceFamily | undefined {
  return sourceFamilies.find((sourceFamily) => sourceFamily.id === id);
}

export function getAllResearchProcesses(): ResearchProcess[] {
  return [...researchProcesses];
}

export function getResearchProcess(id: ResearchProcessId): ResearchProcess | undefined {
  return researchProcesses.find((researchProcess) => researchProcess.id === id);
}

export function suggestProcessesForQuestion(question: string): ResearchProcess[] {
  const normalizedQuestion = question.trim();

  if (!normalizedQuestion) {
    return [];
  }

  const matchedIds = new Set<ResearchProcessId>();

  for (const rule of questionRules) {
    if (rule.patterns.some((pattern) => pattern.test(normalizedQuestion))) {
      matchedIds.add(rule.id);
    }
  }

  return researchProcesses.filter((process) => matchedIds.has(process.id));
}
