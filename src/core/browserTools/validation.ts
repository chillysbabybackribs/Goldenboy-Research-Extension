import {
  BROWSER_TOOL_PLAN_VERSION,
  browserToolNames,
  type BrowserToolName,
  type BrowserToolPlan
} from "./types";

export type BrowserToolValidationIssue = {
  path: string;
  message: string;
};

export type BrowserToolPlanValidationResult =
  | {
      valid: true;
      plan: BrowserToolPlan;
      errors: [];
    }
  | {
      valid: false;
      errors: BrowserToolValidationIssue[];
    };

const maxQueryLength = 140;
const maxTextLength = 12000;
const maxTargetTerms = 24;
const maxTargetTermLength = 80;
const browserToolNameSet = new Set<string>(browserToolNames);
const forbiddenPlanFields = new Set(["answer", "finalAnswer", "conclusion", "recommendation", "ranking"]);
const planFields = new Set(["version", "reason", "calls"]);
const callFields = new Set(["id", "name", "input"]);
const inputFieldsByToolName: Record<BrowserToolName, Set<string>> = {
  browser_search: new Set(["query"]),
  browser_open_tab: new Set(["url", "active"]),
  browser_extract_page: new Set(["target", "tabId", "maxChars", "targetTerms", "readiness"]),
  browser_wait_for_page_ready: new Set(["tabId", "timeoutMs", "minTextChars", "stableMs"]),
  browser_navigate_tab: new Set(["tabId", "url"]),
  browser_close_tab: new Set(["tabId"])
};
const readinessFields = new Set(["timeoutMs", "minTextChars", "stableMs"]);

export function validateBrowserToolPlan(plan: unknown): BrowserToolPlanValidationResult {
  const errors: BrowserToolValidationIssue[] = [];

  if (!isRecord(plan)) {
    return {
      valid: false,
      errors: [{ path: "$", message: "BrowserToolPlan must be an object." }]
    };
  }

  errors.push(...findForbiddenPlanFields(plan, "$"));
  errors.push(...findUnknownFields(plan, "$", planFields, "BrowserToolPlan"));

  if (plan.version !== BROWSER_TOOL_PLAN_VERSION) {
    errors.push({
      path: "$.version",
      message: `version must be ${BROWSER_TOOL_PLAN_VERSION}.`
    });
  }

  if ("reason" in plan && typeof plan.reason !== "string") {
    errors.push({
      path: "$.reason",
      message: "reason must be a string when provided."
    });
  }

  if (!Array.isArray(plan.calls)) {
    errors.push({
      path: "$.calls",
      message: "calls must be an array."
    });
  } else {
    plan.calls.forEach((call, index) => {
      errors.push(...validateBrowserToolCall(call, `$.calls[${index}]`));
    });
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors
    };
  }

  return {
    valid: true,
    plan: plan as BrowserToolPlan,
    errors: []
  };
}

export function validateBrowserToolCall(call: unknown, path = "$"): BrowserToolValidationIssue[] {
  const errors: BrowserToolValidationIssue[] = [];

  if (!isRecord(call)) {
    return [{ path, message: "Browser tool call must be an object." }];
  }

  errors.push(...findUnknownFields(call, path, callFields, "browser tool call"));

  if (typeof call.id !== "string" || call.id.trim().length === 0) {
    errors.push({
      path: `${path}.id`,
      message: "id must be a non-empty string."
    });
  }

  if (!isBrowserToolName(call.name)) {
    errors.push({
      path: `${path}.name`,
      message: "name must be an allowlisted browser tool."
    });
    return errors;
  }

  if (!isRecord(call.input)) {
    errors.push({
      path: `${path}.input`,
      message: "input must be an object."
    });
    return errors;
  }

  errors.push(...findUnknownFields(call.input, `${path}.input`, inputFieldsByToolName[call.name], `${call.name} input`));

  switch (call.name) {
    case "browser_search":
      validateSearchInput(call.input, `${path}.input`, errors);
      break;
    case "browser_open_tab":
      validateOpenTabInput(call.input, `${path}.input`, errors);
      break;
    case "browser_extract_page":
      validateExtractPageInput(call.input, `${path}.input`, errors);
      break;
    case "browser_wait_for_page_ready":
      validateWaitForPageReadyInput(call.input, `${path}.input`, errors);
      break;
    case "browser_navigate_tab":
      validateNavigateTabInput(call.input, `${path}.input`, errors);
      break;
    case "browser_close_tab":
      validateCloseTabInput(call.input, `${path}.input`, errors);
      break;
  }

  return errors;
}

export function parseBrowserToolPlanJson(text: string): BrowserToolPlanValidationResult {
  const jsonText = extractJsonObject(text);
  if (!jsonText) {
    return {
      valid: false,
      errors: [{ path: "$", message: "No JSON object was found in the model response." }]
    };
  }

  try {
    return validateBrowserToolPlan(JSON.parse(jsonText));
  } catch {
    return {
      valid: false,
      errors: [{ path: "$", message: "Model response was not valid JSON." }]
    };
  }
}

export function isBrowserToolName(value: unknown): value is BrowserToolName {
  return typeof value === "string" && browserToolNameSet.has(value);
}

export function isAllowedHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validateSearchInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if (typeof input.query !== "string") {
    errors.push({
      path: `${path}.query`,
      message: "query must be a non-empty string."
    });
    return;
  }

  const query = input.query.trim();
  if (query.length === 0) {
    errors.push({
      path: `${path}.query`,
      message: "query must be a non-empty string."
    });
  } else if (query.length > maxQueryLength) {
    errors.push({
      path: `${path}.query`,
      message: `query must be ${maxQueryLength} characters or fewer.`
    });
  }

  if (/\r|\n/.test(input.query)) {
    errors.push({
      path: `${path}.query`,
      message: "query must be single-line text."
    });
  }
}

function validateOpenTabInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if (typeof input.url !== "string" || !isAllowedHttpUrl(input.url)) {
    errors.push({
      path: `${path}.url`,
      message: "url must be an http or https URL."
    });
  }

  if ("active" in input && typeof input.active !== "boolean") {
    errors.push({
      path: `${path}.active`,
      message: "active must be a boolean when provided."
    });
  }
}

function validateExtractPageInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if ("target" in input && input.target !== "active_tab") {
    errors.push({
      path: `${path}.target`,
      message: "target may only be active_tab."
    });
  }

  if ("tabId" in input && !isNonNegativeInteger(input.tabId)) {
    errors.push({
      path: `${path}.tabId`,
      message: "tabId must be a non-negative integer when provided."
    });
  }

  if ("maxChars" in input && (!isPositiveInteger(input.maxChars) || input.maxChars > maxTextLength)) {
    errors.push({
      path: `${path}.maxChars`,
      message: `maxChars must be a positive integer no greater than ${maxTextLength}.`
    });
  }

  if ("targetTerms" in input) {
    if (!Array.isArray(input.targetTerms)) {
      errors.push({
        path: `${path}.targetTerms`,
        message: "targetTerms must be an array of short strings when provided."
      });
    } else if (input.targetTerms.length > maxTargetTerms) {
      errors.push({
        path: `${path}.targetTerms`,
        message: `targetTerms must contain ${maxTargetTerms} terms or fewer.`
      });
    } else {
      input.targetTerms.forEach((term, index) => {
        if (typeof term !== "string" || term.trim().length === 0 || term.length > maxTargetTermLength || /\r|\n/.test(term)) {
          errors.push({
            path: `${path}.targetTerms[${index}]`,
            message: `targetTerms entries must be non-empty single-line strings no longer than ${maxTargetTermLength} characters.`
          });
        }
      });
    }
  }

  if ("readiness" in input) {
    if (!isRecord(input.readiness)) {
      errors.push({
        path: `${path}.readiness`,
        message: "readiness must be an object with timeoutMs/minTextChars/stableMs when provided."
      });
    } else {
      errors.push(...findUnknownFields(input.readiness, `${path}.readiness`, readinessFields, "readiness options"));
      validateReadinessOptions(input.readiness, `${path}.readiness`, errors);
    }
  }
}

function validateWaitForPageReadyInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if ("tabId" in input && !isNonNegativeInteger(input.tabId)) {
    errors.push({
      path: `${path}.tabId`,
      message: "tabId must be a non-negative integer when provided."
    });
  }

  validateReadinessOptions(input, path, errors);
}

function validateReadinessOptions(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if ("timeoutMs" in input && !isPositiveInteger(input.timeoutMs)) {
    errors.push({
      path: `${path}.timeoutMs`,
      message: "timeoutMs must be a positive integer when provided."
    });
  }

  if ("minTextChars" in input && !isPositiveInteger(input.minTextChars)) {
    errors.push({
      path: `${path}.minTextChars`,
      message: "minTextChars must be a positive integer when provided."
    });
  }

  if ("stableMs" in input && !isPositiveInteger(input.stableMs)) {
    errors.push({
      path: `${path}.stableMs`,
      message: "stableMs must be a positive integer when provided."
    });
  }
}

function validateNavigateTabInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if (!isNonNegativeInteger(input.tabId)) {
    errors.push({
      path: `${path}.tabId`,
      message: "tabId must be a non-negative integer."
    });
  }

  if (typeof input.url !== "string" || !isAllowedHttpUrl(input.url)) {
    errors.push({
      path: `${path}.url`,
      message: "url must be an http or https URL."
    });
  }
}

function validateCloseTabInput(
  input: Record<string, unknown>,
  path: string,
  errors: BrowserToolValidationIssue[]
) {
  if (!isNonNegativeInteger(input.tabId)) {
    errors.push({
      path: `${path}.tabId`,
      message: "tabId must be a non-negative integer."
    });
  }
}

function findForbiddenPlanFields(value: unknown, path: string): BrowserToolValidationIssue[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findForbiddenPlanFields(item, `${path}[${index}]`));
  }

  if (!isRecord(value)) {
    return [];
  }

  const errors: BrowserToolValidationIssue[] = [];
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    if (forbiddenPlanFields.has(key)) {
      errors.push({
        path: childPath,
        message: `${key} is not allowed in BrowserToolPlan.`
      });
    }
    errors.push(...findForbiddenPlanFields(child, childPath));
  }

  return errors;
}

function findUnknownFields(
  value: Record<string, unknown>,
  path: string,
  allowedFields: Set<string>,
  label: string
): BrowserToolValidationIssue[] {
  return Object.keys(value)
    .filter((key) => !allowedFields.has(key))
    .map((key) => ({
      path: `${path}.${key}`,
      message: `${key} is not allowed in ${label}.`
    }));
}

function extractJsonObject(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
