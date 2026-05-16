import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import {
  classifyAssistantIntent,
  clearTargetConfirmationOverlay,
  captureOriginalActiveTab,
  buildSelectionMemory,
  prepareActivePageTargetForResearch,
  resolveSelectionMemoryForPrompt,
  resolveTargetConfirmationReply,
  runHybridAssistantTurn,
  runVisualAssistantTurn,
  type ActivePageSelectionMemory,
  type ActivePageSelectedTarget,
  type BrowserTabContext,
  type StreamedAssistantResponse,
  type TargetConfirmationRequest
} from "../../core/assistantRuntime";
import type { ChatMessage } from "../../core/types";
import {
  WorkspaceRuntime,
  buildWorkspaceCommandPlan,
  loadWorkspaceRuntime,
  saveWorkspaceRuntimeState,
  saveResearchArtifactToWorkspace,
  saveImplementationPromptToWorkspace,
  saveVisualReferenceToWorkspace,
  selectWorkspaceFolder,
  summarizeResearchSources,
  type WorkspaceEntry,
  type WorkspaceStatus
} from "../../core/workspace";
import {
  addVisualReference,
  buildCodingAgentPrompt,
  buildImplementationPromptFromReference,
  buildVisualPromptContext,
  buildReferenceFromPacket,
  captureVisualContext,
  loadVisualReferences,
  matchLikelyComponentFiles,
  matchWorkspaceTokens,
  saveVisualReferences,
  selectVisualElement,
  type ComponentInspectionPacket,
  type ComponentInspectionSelectedScope,
  type ComponentSourceFileMatch,
  type UIReference,
  type VisualAncestorCandidateKind,
  type VisualContextIntent,
  type VisualContextPacket,
  type VisualScopeDensity,
  type VisualSelectedScope
} from "../../core/visualContext";
import {
  ResearchDebugPanel,
  ResearchSourceList,
  stripEvidenceSection,
  type ResearchDebugData
} from "./researchDebug";
import type { SynthesisEvidencePacket } from "../../core/assistantRuntime/synthesisEvidence";
import {
  anthropicModels,
  defaultSettings,
  getModelApiId,
  loadSettings,
  saveSettings,
  type SettingsState
} from "./appSettings";
import { createTypewriter } from "./typewriter";
import { WorkspaceStatusStrip, type WorkspaceNoticeState } from "./WorkspaceStatusStrip";
import {
  activePagePlusResearchPendingMessage,
  buildGeneratedPromptPath,
  buildSelectionMemoryPendingMessage,
  buildTargetConfirmationChatPrompt,
  codingPromptPendingMessage,
  getPendingMessageForPrompt,
  isPendingMessageContent,
  looksLikeCodingAgentPromptRequest,
  looksLikeWorkspaceSaveRequest,
  shouldSelectVisualTargetForPrompt,
  targetSelectionInstructionMessage,
  welcomeMessage
} from "./appIntent";

export { WorkspaceStatusStrip } from "./WorkspaceStatusStrip";

type ActiveView = "chat" | "settings";
type SaveState = "idle" | "saving" | "saved" | "error";

type PendingTargetConfirmation = {
  originalPrompt: string;
  request: TargetConfirmationRequest;
};

type VisualScopeChoice = {
  id: string;
  label: string;
  description: string;
  selectedScope: ComponentInspectionSelectedScope;
  visualKind: VisualAncestorCandidateKind;
  visualSource: VisualSelectedScope["source"];
  textPreview: string;
  boundingBox?: VisualSelectedScope["boundingBox"];
  selector?: string;
  confidence: VisualSelectedScope["confidence"];
  density: VisualScopeDensity;
};

type PendingVisualScopeRequest = {
  assistantMessageId: string;
  userRequest: string;
  packet: VisualContextPacket;
  choices: VisualScopeChoice[];
};

const markdownPlugins = [remarkGfm];
const htmlPlugins = [rehypeSanitize];

declare const __WORKSPACE_FEATURES_ENABLED__: boolean;
declare const __VISUAL_FEATURES_ENABLED__: boolean;

const workspaceFeaturesEnabled = __WORKSPACE_FEATURES_ENABLED__;
const visualFeaturesEnabled = __VISUAL_FEATURES_ENABLED__;

function createMessage(role: ChatMessage["role"], content: string): ChatMessage {
  return {
    id: `${role}-${crypto.randomUUID()}`,
    role,
    content,
    createdAt: Date.now()
  };
}

function formatAnthropicError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Something went wrong while talking to Claude.";
}

function formatWorkspaceError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Workspace operation failed.";
}

export function shouldOfferWorkspaceSaveForResponse(response: StreamedAssistantResponse): boolean {
  const packet = response.synthesisEvidencePacket;
  const hasExtractedEvidence = packet.summary.extractedSourceCount > 0;
  const hasDurableAnswer = stripEvidenceSection(response.markdown).trim().length >= 500;
  const saveWorthyIntent =
    response.intent === "browser_research" ||
    response.intent === "active_page_plus_research";

  return saveWorthyIntent && hasExtractedEvidence && hasDurableAnswer;
}

function shouldAttachResearchSources(response: StreamedAssistantResponse): boolean {
  return response.synthesisEvidencePacket.summary.extractedSourceCount > 0;
}

export function shouldShowWorkspaceSaveAction(message: ChatMessage): boolean {
  return Boolean(message.workspaceSaveCandidate && !message.workspaceArtifact && !isPendingMessageContent(message.content));
}

export function buildVisualScopeChoices(packet: VisualContextPacket): VisualScopeChoice[] {
  const inspection = packet.componentInspection;
  const target = packet.visualTarget ?? inspection?.target;
  if (!inspection || !target) {
    return [];
  }

  const choices: VisualScopeChoice[] = [{
    id: "exact",
    label: `Exact ${inspection.exactElement.tagName}`,
    description: compactScopeDescription(inspection.exactElement.text || target.label || target.kind),
    selectedScope: "exact_element",
    visualKind: target.kind,
    visualSource: "exact",
    textPreview: inspection.exactElement.text || target.visibleText,
    boundingBox: target.boundingBox,
    selector: inspection.exactElement.selector,
    confidence: "manual",
    density: densityForVisualScopeChoice("exact_element")
  }];

  for (const ancestor of inspection.ancestorGraph) {
    if (ancestor.depth === 0) {
      continue;
    }
    const mapped = mapAncestorToScopeChoice(ancestor);
    if (!mapped) {
      continue;
    }
    const duplicate = choices.some((choice) =>
      choice.selectedScope === mapped.selectedScope &&
      choice.visualKind === mapped.visualKind &&
      choice.selector === ancestor.selector
    );
    if (duplicate) {
      continue;
    }
    choices.push({
      id: `${mapped.selectedScope}-${ancestor.depth}`,
      label: mapped.label,
      description: compactScopeDescription(ancestor.textPreview || ancestor.selector || ancestor.tagName),
      selectedScope: mapped.selectedScope,
      visualKind: mapped.visualKind,
      visualSource: mapped.selectedScope === "page" ? "page" : "ancestor",
      textPreview: ancestor.textPreview,
      boundingBox: ancestor.boundingBox,
      selector: ancestor.selector,
      confidence: ancestor.confidence,
      density: densityForVisualScopeChoice(mapped.selectedScope)
    });
  }

  return choices.slice(0, 6);
}

export function applyVisualScopeChoice(packet: VisualContextPacket, choice: VisualScopeChoice): VisualContextPacket {
  if (!packet.componentInspection || !packet.visualTarget) {
    return packet;
  }

  const selectedScope: VisualSelectedScope = {
    source: choice.visualSource,
    kind: choice.visualKind,
    label: choice.label,
    visibleTextPreview: choice.textPreview,
    boundingBox: choice.boundingBox,
    selector: choice.selector,
    confidence: choice.confidence,
    density: choice.density,
    reason: `User selected "${choice.label}" in the post-selection scope picker.`
  };

  return {
    ...packet,
    visualTarget: {
      ...packet.visualTarget,
      selectedScope
    },
    componentInspection: {
      ...packet.componentInspection,
      selectedScope: choice.selectedScope,
      target: {
        ...packet.componentInspection.target,
        selectedScope
      }
    }
  };
}

function mapAncestorToScopeChoice(
  ancestor: ComponentInspectionPacket["ancestorGraph"][number]
): Pick<VisualScopeChoice, "label" | "selectedScope" | "visualKind"> | undefined {
  switch (ancestor.kind) {
    case "row":
      return { label: "Parent row", selectedScope: "parent_row", visualKind: "table_row" };
    case "card":
      return { label: "Parent card", selectedScope: "parent_card", visualKind: "card" };
    case "table":
      return { label: "Full table", selectedScope: "parent_component", visualKind: "table" };
    case "form":
      return { label: "Parent form", selectedScope: "parent_component", visualKind: "form" };
    case "dialog":
      return { label: "Parent dialog", selectedScope: "parent_component", visualKind: "dialog" };
    case "list_item":
      return { label: "List item", selectedScope: "parent_component", visualKind: "list_item" };
    case "section":
      return { label: "Section", selectedScope: "section", visualKind: "section" };
    case "main":
      return { label: "Main page area", selectedScope: "page", visualKind: "main" };
    case "nav":
      return { label: "Navigation", selectedScope: "parent_component", visualKind: "nav" };
    case "layout":
      return { label: "Layout region", selectedScope: "parent_component", visualKind: "page_area" };
    default:
      return undefined;
  }
}

function densityForVisualScopeChoice(scope: ComponentInspectionSelectedScope): VisualScopeDensity {
  if (scope === "section" || scope === "page") {
    return "full";
  }
  if (scope === "exact_element") {
    return "compact";
  }
  return "normal";
}

function compactScopeDescription(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length <= 96 ? normalized : `${normalized.slice(0, 93).trim()}...`;
}

function MarkdownMessage({ content }: { content: string }) {
  return (
    <ReactMarkdown
      components={{
        a: ({ children, ...props }) => (
          <a {...props} rel="noreferrer" target="_blank">
            {children}
          </a>
        )
      }}
      rehypePlugins={htmlPlugins}
      remarkPlugins={markdownPlugins}
      skipHtml
    >
      {content}
    </ReactMarkdown>
  );
}

export function App() {
  const [settings, setSettings] = useState<SettingsState>(defaultSettings);
  const [activeView, setActiveView] = useState<ActiveView>("settings");
  const [messages, setMessages] = useState<ChatMessage[]>([
    createMessage("assistant", welcomeMessage)
  ]);
  const [draft, setDraft] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [isSending, setIsSending] = useState(false);
  const [latestDiagnostics, setLatestDiagnostics] = useState("");
  const [latestResearchDebug, setLatestResearchDebug] = useState<ResearchDebugData | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [copiedPromptMessageId, setCopiedPromptMessageId] = useState<string | null>(null);
  const [pendingTargetConfirmation, setPendingTargetConfirmation] = useState<PendingTargetConfirmation | null>(null);
  const [pendingVisualScopeRequest, setPendingVisualScopeRequest] = useState<PendingVisualScopeRequest | null>(null);
  const [targetSelectionMessageId, setTargetSelectionMessageId] = useState<string | null>(null);
  const [isCancellingTargetSelection, setIsCancellingTargetSelection] = useState(false);
  const [selectionMemory, setSelectionMemory] = useState<ActivePageSelectionMemory | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatus>({ connected: false });
  const [workspaceNotice, setWorkspaceNotice] = useState("Workspace disconnected");
  const [workspaceNoticeState, setWorkspaceNoticeState] = useState<WorkspaceNoticeState>("idle");
  const [workspaceOperationMessageId, setWorkspaceOperationMessageId] = useState<string | null>(null);
  const [visualReferences, setVisualReferences] = useState<UIReference[]>([]);
  const [activeReferenceId, setActiveReferenceId] = useState<string | null>(null);
  const [visualOperation, setVisualOperation] = useState<VisualContextIntent | "saving_reference" | "saving_prompt" | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const workspaceRuntimeRef = useRef(new WorkspaceRuntime());

  const selectedModel = useMemo(
    () => anthropicModels.find((model) => model.id === settings.model) ?? anthropicModels[0],
    [settings.model]
  );
  const canSave = !isLoading && saveState !== "saving";
  const canSend = draft.trim().length > 0 && !isSending;

  useEffect(() => {
    let isMounted = true;

    loadSettings()
      .then((loadedSettings) => {
        if (isMounted) {
          setSettings(loadedSettings);
          setActiveView(loadedSettings.apiKey ? "chat" : "settings");
        }
      })
      .catch(() => {
        if (isMounted) {
          setSaveState("error");
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });

    if (workspaceFeaturesEnabled) {
      loadWorkspaceRuntime()
        .then((runtime) => {
          if (!isMounted) {
            return;
          }
          workspaceRuntimeRef.current = runtime;
          const status = runtime.status();
          setWorkspaceStatus(status);
          setWorkspaceNotice(status.connected ? `Workspace: ${status.rootName ?? "selected folder"}` : "Workspace disconnected");
          setWorkspaceNoticeState(status.connected ? "connected" : "idle");
        })
        .catch(() => {
          if (isMounted) {
            setWorkspaceStatus({ connected: false });
            setWorkspaceNotice("Workspace storage unavailable");
            setWorkspaceNoticeState("error");
          }
        });
    }

    if (visualFeaturesEnabled) {
      loadVisualReferences()
        .then((references) => {
          if (isMounted) {
            setVisualReferences(references);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const messageList = messageListRef.current;
    if (messageList) {
      messageList.scrollTop = messageList.scrollHeight;
    }
  }, [messages]);

  async function runAssistantRequest(input: {
    requestMessages: ChatMessage[];
    assistantMessageId: string;
    pendingMessage: string;
    selectedTarget?: ActivePageSelectedTarget;
    selectedTargetSource?: "manual" | "memory";
    selectionTab?: BrowserTabContext;
  }) {
    let hasStartedAnswer = false;
    const typewriter = createTypewriter((typedText) => {
      setMessages((current) =>
        current.map((message) =>
          message.id === input.assistantMessageId ? { ...message, content: typedText || input.pendingMessage } : message
        )
      );
    });

    try {
      const response = await runHybridAssistantTurn(
        {
          apiKey: settings.apiKey,
          modelApiId: getModelApiId(settings.model)
        },
        input.requestMessages,
        (textDelta) => {
          hasStartedAnswer = true;
          typewriter.enqueue(textDelta);
        },
        {
          selectedTarget: input.selectedTarget,
          selectedTargetSource: input.selectedTargetSource,
      workspaceContext: buildWorkspaceContextForAssistant(),
          onStatus: (status) => {
            if (hasStartedAnswer) {
              return;
            }
            setMessages((current) =>
              current.map((message) =>
                message.id === input.assistantMessageId && message.content !== status
                  ? { ...message, content: status }
                  : message
              )
            );
          }
        }
      );
      if (input.selectedTarget && input.selectedTargetSource !== "memory") {
        setSelectionMemory(buildSelectionMemory({
          selectedTarget: input.selectedTarget,
          activePagePacket: response.activePageEvidencePacket,
          researchSeed: response.activePageResearchSeed,
          fallbackTab: input.selectionTab
        }));
      }
      setLatestDiagnostics(response.diagnostics);
      setLatestResearchDebug({
        intent: response.intent,
        plan: response.plan,
        secondPassPlan: response.secondPassPlan,
        gapReport: response.gapReport,
        evidence: response.evidence,
        synthesisEvidencePacket: response.synthesisEvidencePacket,
        diagnostics: response.diagnostics,
        totalLatencyMs: response.totalLatencyMs,
        approxInputTokens: response.approxInputTokens,
        approxOutputTokens: response.approxOutputTokens
      });
      setCopyState("idle");
      await typewriter.finish(response.markdown);
      const displaySources = shouldAttachResearchSources(response)
        ? response.synthesisEvidencePacket
        : undefined;
      const workspaceSaveCandidate = workspaceFeaturesEnabled && shouldOfferWorkspaceSaveForResponse(response);
      setMessages((current) =>
        current.map((message) =>
          message.id === input.assistantMessageId
            ? {
                ...message,
                researchSources: displaySources,
                workspaceSaveCandidate
              }
            : message
        )
      );
    } catch (error) {
      typewriter.stop();
      setMessages((current) =>
        current.map((message) =>
          message.id === input.assistantMessageId
            ? { ...message, content: formatAnthropicError(error) }
            : message
        )
      );
    }
  }

  async function runVisualRequest(input: {
    intent: VisualContextIntent;
    prompt: string;
    selectElement?: boolean;
    references?: UIReference[];
    saveReferenceAfterCapture?: boolean;
  }) {
    if (!settings.apiKey.trim() && !input.saveReferenceAfterCapture) {
      setActiveView("settings");
      setSaveState("idle");
      return;
    }
    if (isSending || visualOperation) {
      return;
    }

    const userMessage = createMessage("user", input.prompt);
    const assistantMessage = createMessage("assistant", input.selectElement ? "Select the UI element to inspect." : "Capturing visible UI context.");
    const typewriter = createTypewriter((typedText) => {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantMessage.id ? { ...message, content: typedText || "Analyzing visible UI." } : message
        )
      );
    });

    setMessages((current) => [...current, userMessage, assistantMessage]);
    setIsSending(true);
    setVisualOperation(input.intent);

    try {
      const packet = input.selectElement
        ? await selectVisualElement({
            intent: input.intent,
            includeScreenshot: true,
            references: input.references
          })
        : await captureVisualContext({
            intent: input.intent,
            includeScreenshot: true,
            references: input.references
          });

      if (input.saveReferenceAfterCapture) {
        const reference = buildReferenceFromPacket(packet);
        const nextReferences = addVisualReference(visualReferences, reference);
        setVisualReferences(nextReferences);
        setActiveReferenceId(reference.id);
        await saveVisualReferences(nextReferences);
        const savedPath = workspaceStatus.connected
          ? await saveVisualReferenceToWorkspace(workspaceRuntimeRef.current, reference)
              .then(async (artifact) => {
                await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
                setWorkspaceStatus(workspaceRuntimeRef.current.status());
                return artifact.path;
              })
              .catch((error) => {
                setWorkspaceNotice(formatWorkspaceError(error));
                setWorkspaceNoticeState("error");
                return undefined;
              })
          : undefined;
        await typewriter.finish(
          savedPath
            ? `Saved visual reference \`${reference.title}\` to the drawer and \`${savedPath}\`.`
            : `Saved visual reference \`${reference.title}\` to the drawer.`
        );
        return;
      }

      const response = await runVisualAssistantTurn(
        {
          apiKey: settings.apiKey,
          modelApiId: getModelApiId(settings.model)
        },
        packet,
        input.prompt,
        (textDelta: string) => typewriter.enqueue(textDelta)
      );
      setLatestDiagnostics(response.diagnostics);
      setCopyState("idle");
      await typewriter.finish(response.markdown);
    } catch (error) {
      typewriter.stop();
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantMessage.id
            ? { ...message, content: formatAnthropicError(error) }
            : message
        )
      );
    } finally {
      setIsSending(false);
      setVisualOperation(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  async function runCodingAgentPromptRequest(userRequest: string) {
    if (isSending || visualOperation) {
      return;
    }

    const userMessage = createMessage("user", userRequest);
    const assistantMessage = createMessage("assistant", codingPromptPendingMessage);
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setDraft("");
    setIsSending(true);
    setVisualOperation("create_implementation_prompt");
    setCopiedPromptMessageId(null);

    try {
      const shouldSelectTarget = shouldSelectVisualTargetForPrompt(userRequest);
      const packet = shouldSelectTarget
        ? await selectVisualElement({
            intent: "create_implementation_prompt",
            includeScreenshot: true
          })
        : await captureVisualContext({
            intent: "create_implementation_prompt",
            includeScreenshot: true
          });
      const scopeChoices = shouldSelectTarget ? buildVisualScopeChoices(packet) : [];
      if (scopeChoices.length > 1) {
        setPendingVisualScopeRequest({
          assistantMessageId: assistantMessage.id,
          userRequest,
          packet,
          choices: scopeChoices
        });
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantMessage.id
              ? {
                  ...message,
                  content: "Choose the scope for this implementation prompt. The exact clicked element is preserved, and the parent options come from deterministic DOM inspection."
                }
              : message
          )
        );
        return;
      }
      const workspace = await buildPromptWorkspaceContext(packet.componentInspection);
      const context = buildVisualPromptContext({
        userRequest,
        packet,
        workspace
      });
      const prompt = buildCodingAgentPrompt(context);
      setLatestDiagnostics([
        "# Visual Prompt Context",
        "",
        "```json",
        JSON.stringify(
          {
            ...context,
            visualTarget: context.visualTarget
              ? {
                  ...context.visualTarget,
                  screenshotCrop: context.visualTarget.screenshotCrop?.dataUrl
                    ? { ...context.visualTarget.screenshotCrop, dataUrl: "[omitted]" }
                    : context.visualTarget.screenshotCrop
                }
              : undefined
          },
          null,
          2
        ),
        "```"
      ].join("\n"));
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantMessage.id
            ? {
                ...message,
                content: prompt,
                generatedPrompt: true,
                workspaceSaveCandidate: workspace?.connected === true
              }
            : message
        )
      );
    } catch (error) {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantMessage.id
            ? { ...message, content: formatAnthropicError(error) }
            : message
        )
      );
    } finally {
      setIsSending(false);
      setVisualOperation(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  async function handleVisualScopeChoice(choiceId: string) {
    const pending = pendingVisualScopeRequest;
    if (!pending || isSending || visualOperation) {
      return;
    }
    const choice = pending.choices.find((candidate) => candidate.id === choiceId);
    if (!choice) {
      return;
    }

    const packet = applyVisualScopeChoice(pending.packet, choice);
    setPendingVisualScopeRequest(null);
    setIsSending(true);
    setVisualOperation("create_implementation_prompt");
    setMessages((current) =>
      current.map((message) =>
        message.id === pending.assistantMessageId
          ? { ...message, content: `Generating prompt for scope: ${choice.label}.` }
          : message
      )
    );

    try {
      const workspace = await buildPromptWorkspaceContext(packet.componentInspection);
      const context = buildVisualPromptContext({
        userRequest: pending.userRequest,
        packet,
        workspace
      });
      const prompt = buildCodingAgentPrompt(context);
      setLatestDiagnostics([
        "# Visual Prompt Context",
        "",
        "```json",
        JSON.stringify(
          {
            ...context,
            visualTarget: context.visualTarget
              ? {
                  ...context.visualTarget,
                  screenshotCrop: context.visualTarget.screenshotCrop?.dataUrl
                    ? { ...context.visualTarget.screenshotCrop, dataUrl: "[omitted]" }
                    : context.visualTarget.screenshotCrop
                }
              : undefined
          },
          null,
          2
        ),
        "```"
      ].join("\n"));
      setMessages((current) =>
        current.map((message) =>
          message.id === pending.assistantMessageId
            ? {
                ...message,
                content: prompt,
                generatedPrompt: true,
                workspaceSaveCandidate: workspace?.connected === true
              }
            : message
        )
      );
    } catch (error) {
      setMessages((current) =>
        current.map((message) =>
          message.id === pending.assistantMessageId
            ? { ...message, content: formatAnthropicError(error) }
            : message
        )
      );
    } finally {
      setIsSending(false);
      setVisualOperation(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  async function buildPromptWorkspaceContext(inspection?: ComponentInspectionPacket) {
    const state = workspaceRuntimeRef.current.getState();
    if (!state.status.connected) {
      return {
        connected: false,
        rootName: state.status.rootName,
        likelyRelevantFiles: []
      };
    }

    return {
      connected: true,
      rootName: state.status.rootName,
      ...await detectLikelyRelevantFiles(inspection)
    };
  }

  async function detectLikelyRelevantFiles(inspection?: ComponentInspectionPacket): Promise<{
    likelyRelevantFiles: ComponentSourceFileMatch[];
    tokenMatches: ReturnType<typeof matchWorkspaceTokens>;
  }> {
    const priorityDirs = new Set(["src", "app", "pages", "components", "ui", "styles", "css", "public"]);
    const priorityFilePattern = /^(package\.json|vite\.config\.[jt]s|next\.config\.[cm]?[jt]s|tailwind\.config\.[cm]?[jt]s|postcss\.config\.[cm]?[jt]s|tsconfig\.json)$/i;
    const entries: WorkspaceEntry[] = [];

    async function list(path = "") {
      const evidence = await workspaceRuntimeRef.current.execute({
        id: `list-${path || "root"}`,
        name: "workspace_list",
        input: { path }
      });
      entries.push(...(evidence.entries ?? []));
    }

    await list().catch(() => undefined);
    const shallowDirs = entries
      .filter((entry) => entry.kind === "directory" && priorityDirs.has(entry.name.toLowerCase()))
      .slice(0, 8);
    for (const dir of shallowDirs) {
      await list(dir.path).catch(() => undefined);
    }

    const suggestions: ComponentSourceFileMatch[] = entries
      .filter((entry) => entry.kind === "file")
      .flatMap<ComponentSourceFileMatch>((entry) => {
        const lowerPath = entry.path.toLowerCase();
        const inPriorityDir = /^(src|app|pages|components|ui|styles|css|public)\//i.test(entry.path);
        const likelyComponent = /\.(tsx|jsx|vue|svelte)$/i.test(entry.name) && /component|card|button|page|layout|view|screen|modal|panel|section|index|app/i.test(entry.name);
        const likelyStyle = /\.(css|scss|sass|less)$/i.test(entry.name) || lowerPath.includes("style") || lowerPath.includes("global");
        const config = priorityFilePattern.test(entry.name);
        if (config) {
          return [{ path: entry.path, reason: "Project or styling configuration file.", confidence: "medium" as const }];
        }
        if (inPriorityDir && likelyComponent) {
          return [{ path: entry.path, reason: "Likely UI component, route, or layout file.", confidence: "high" as const }];
        }
        if (inPriorityDir && likelyStyle) {
          return [{ path: entry.path, reason: "Likely stylesheet or global UI style file.", confidence: "medium" as const }];
        }
        return [];
      });

    const seen = new Set<string>();
    const boundedSuggestions = suggestions.filter((item) => {
      if (seen.has(item.path)) {
        return false;
      }
      seen.add(item.path);
      return true;
    }).slice(0, 12);

    if (!inspection) {
      return {
        likelyRelevantFiles: boundedSuggestions,
        tokenMatches: []
      };
    }

    const tokenCandidatePattern = /(^|\/)(tailwind\.config|theme|tokens?|variables|globals?|design-system|colors?|spacing?)[^/]*\.(css|scss|sass|less|js|cjs|mjs|ts|tsx|json)$/i;
    const filesToRead = Array.from(new Set([
      ...boundedSuggestions.map((entry) => entry.path),
      ...entries.filter((entry) => entry.kind === "file" && tokenCandidatePattern.test(entry.path)).map((entry) => entry.path)
    ])).slice(0, 16);
    const fileContents = await Promise.all(filesToRead.map(async (path) => {
      const evidence = await workspaceRuntimeRef.current.execute({
        id: `read-visual-context-${path}`,
        name: "workspace_read_file",
        input: { path }
      }).catch(() => undefined);
      const content = evidence?.content ?? "";
      return content.length <= 180000 ? { path, content } : undefined;
    }));
    const readableFiles = fileContents.filter((file): file is { path: string; content: string } => Boolean(file));
    const contentMatches = matchLikelyComponentFiles(inspection, readableFiles);
    const tokenMatches = matchWorkspaceTokens(inspection, readableFiles);
    const merged = [...contentMatches, ...boundedSuggestions];
    const fileSeen = new Set<string>();
    return {
      likelyRelevantFiles: merged.filter((item) => {
        if (fileSeen.has(item.path)) {
          return false;
        }
        fileSeen.add(item.path);
        return true;
      }).slice(0, 12),
      tokenMatches
    };
  }

  async function handleChatSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = draft.trim();
    if (!content || isSending) {
      return;
    }

    if (pendingTargetConfirmation) {
      await handleTargetConfirmationReply(content, pendingTargetConfirmation);
      return;
    }

    if (visualFeaturesEnabled && looksLikeCodingAgentPromptRequest(content)) {
      await runCodingAgentPromptRequest(content);
      return;
    }

    if (workspaceFeaturesEnabled && (await handleWorkspaceFollowUp(content))) {
      return;
    }

    if (!settings.apiKey.trim()) {
      setActiveView("settings");
      setSaveState("idle");
      return;
    }

    const intentDecision = classifyAssistantIntent(content);
    const currentTab =
      selectionMemory || intentDecision.intent === "active_page_plus_research"
        ? await captureOriginalActiveTab().catch(() => undefined)
        : undefined;
    const memoryDecision = resolveSelectionMemoryForPrompt(content, selectionMemory, currentTab);
    if (memoryDecision.status === "clear") {
      setSelectionMemory(null);
    }

    const userMessage = createMessage("user", content);
    const pendingMessage =
      memoryDecision.status === "reuse" ? buildSelectionMemoryPendingMessage() : getPendingMessageForPrompt(content);
    const assistantMessage = createMessage("assistant", pendingMessage);
    const nextMessages = [
      ...messages,
      userMessage,
      assistantMessage
    ];
    const requestMessages = [
      ...messages.filter((message) => message.content !== welcomeMessage && !isPendingMessageContent(message.content)),
      userMessage
    ];

    setMessages(nextMessages);
    setDraft("");
    setIsSending(true);
    requestAnimationFrame(() => inputRef.current?.focus());

    try {
      let selectedTarget: ActivePageSelectedTarget | undefined;
      let selectedTargetSource: "manual" | "memory" | undefined;
      let selectionTab = currentTab;

      if (memoryDecision.status === "reuse") {
        selectedTarget = memoryDecision.memory.selectedTarget;
        selectedTargetSource = "memory";
      } else if (intentDecision.intent === "active_page_plus_research") {
        setTargetSelectionMessageId(assistantMessage.id);
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantMessage.id
              ? { ...message, content: targetSelectionInstructionMessage }
              : message
          )
        );

        let preflight;
        try {
          preflight = await prepareActivePageTargetForResearch(content);
        } finally {
          setTargetSelectionMessageId(null);
          setIsCancellingTargetSelection(false);
        }

        if (preflight.status === "needs_text_confirmation") {
          setPendingTargetConfirmation({
            originalPrompt: content,
            request: preflight.request
          });
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantMessage.id
                ? { ...message, content: buildTargetConfirmationChatPrompt(preflight.request) }
                : message
            )
          );
          return;
        }
        if (preflight.status === "cancelled") {
          setMessages((current) =>
            current.map((message) =>
              message.id === assistantMessage.id ? { ...message, content: "Okay, I cancelled target selection." } : message
            )
          );
          return;
        }
        selectedTarget = preflight.selectedTarget;
        selectedTargetSource = selectedTarget ? "manual" : undefined;
        if (selectedTarget) {
          setSelectionMemory(buildSelectionMemory({
            selectedTarget,
            fallbackTab: selectionTab
          }));
        }
        setMessages((current) =>
          current.map((message) =>
            message.id === assistantMessage.id ? { ...message, content: pendingMessage } : message
          )
        );
      }

      await runAssistantRequest({
        requestMessages: selectedTarget ? [userMessage] : requestMessages,
        assistantMessageId: assistantMessage.id,
        pendingMessage,
        selectedTarget,
        selectedTargetSource,
        selectionTab
      });
    } finally {
      setIsSending(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  async function handleCancelTargetSelection() {
    if (!targetSelectionMessageId || isCancellingTargetSelection) {
      return;
    }

    setIsCancellingTargetSelection(true);
    setMessages((current) =>
      current.map((message) =>
        message.id === targetSelectionMessageId
          ? { ...message, content: "Cancelling target selection..." }
          : message
      )
    );
    await clearTargetConfirmationOverlay();
  }

  async function handleTargetConfirmationReply(content: string, pending: PendingTargetConfirmation) {
    if (!settings.apiKey.trim()) {
      setActiveView("settings");
      setSaveState("idle");
      return;
    }

    const resolution = resolveTargetConfirmationReply(content, pending.request);
    const userMessage = createMessage("user", content);

    if (resolution.status === "cancelled") {
      setPendingTargetConfirmation(null);
      setMessages((current) => [
        ...current,
        userMessage,
        createMessage("assistant", "Okay, I cancelled target selection.")
      ]);
      setDraft("");
      return;
    }

    if (resolution.status === "ambiguous") {
      setMessages((current) => [
        ...current,
        userMessage,
        createMessage("assistant", resolution.prompt)
      ]);
      setDraft("");
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }

    const pendingMessage = activePagePlusResearchPendingMessage;
    const assistantMessage = createMessage("assistant", pendingMessage);
    const requestMessages = [createMessage("user", pending.originalPrompt)];
    const selectionTab = await captureOriginalActiveTab().catch(() => undefined);

    setPendingTargetConfirmation(null);
    setSelectionMemory(buildSelectionMemory({
      selectedTarget: resolution.candidate,
      fallbackTab: selectionTab
    }));
    setMessages((current) => [...current, userMessage, assistantMessage]);
    setDraft("");
    setIsSending(true);
    requestAnimationFrame(() => inputRef.current?.focus());

    try {
      await runAssistantRequest({
        requestMessages,
        assistantMessageId: assistantMessage.id,
        pendingMessage,
        selectedTarget: resolution.candidate,
        selectedTargetSource: "manual",
        selectionTab
      });
    } finally {
      setIsSending(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  async function handleSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canSave) {
      return;
    }

    setSaveState("saving");

    try {
      await saveSettings({
        apiKey: settings.apiKey.trim(),
        model: settings.model
      });
      setSettings((current) => ({ ...current, apiKey: current.apiKey.trim() }));
      setSaveState("saved");
      setActiveView(settings.apiKey.trim() ? "chat" : "settings");
    } catch {
      setSaveState("error");
    }
  }

  async function handleWorkspaceConnect() {
    setWorkspaceNoticeState("connecting");
    setWorkspaceNotice("Selecting workspace folder");

    try {
      const handle = await selectWorkspaceFolder();
      const status = workspaceRuntimeRef.current.connect(handle);
      await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
      setWorkspaceStatus(status);
      setWorkspaceNotice(`Workspace connected: ${status.rootName ?? "selected folder"}`);
      setWorkspaceNoticeState("connected");
    } catch (error) {
      setWorkspaceStatus(workspaceRuntimeRef.current.status());
      setWorkspaceNotice(formatWorkspaceError(error));
      setWorkspaceNoticeState("error");
    }
  }

  async function handleSaveResearchArtifact(message: ChatMessage): Promise<string | undefined> {
    if (!workspaceStatus.connected || workspaceOperationMessageId) {
      setWorkspaceNotice(workspaceStatus.connected ? "Workspace operation already running" : "Connect a workspace folder first");
      setWorkspaceNoticeState("error");
      return undefined;
    }

    const prompt = findPromptForAssistantMessage(message.id) ?? "Browser research";
    const sourcesSummary = summarizeResearchSources(message.researchSources);

    setWorkspaceOperationMessageId(message.id);
    setWorkspaceNoticeState("saving");
    setWorkspaceNotice("Saving research report");

    try {
      const artifact = await saveResearchArtifactToWorkspace(workspaceRuntimeRef.current, {
        prompt,
        answer: stripEvidenceSection(message.content),
        sourcesSummary
      });
      await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
      setWorkspaceStatus(workspaceRuntimeRef.current.status());
      setWorkspaceNotice(`Saved ${artifact.path}`);
      setWorkspaceNoticeState("saved");
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === message.id
            ? { ...currentMessage, workspaceArtifact: { path: artifact.path, savedAt: artifact.savedAt } }
            : currentMessage
        )
      );
      return artifact.path;
    } catch (error) {
      setWorkspaceNotice(formatWorkspaceError(error));
      setWorkspaceNoticeState("error");
      return undefined;
    } finally {
      setWorkspaceOperationMessageId(null);
    }
  }

  async function handleCopyGeneratedPrompt(message: ChatMessage) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedPromptMessageId(message.id);
    } catch {
      setCopiedPromptMessageId(null);
      setWorkspaceNotice("Copy failed");
      setWorkspaceNoticeState("error");
    }
  }

  async function handleSaveGeneratedPromptToWorkspace(message: ChatMessage): Promise<string | undefined> {
    if (!workspaceStatus.connected || workspaceOperationMessageId) {
      setWorkspaceNotice(workspaceStatus.connected ? "Workspace operation already running" : "Connect a workspace folder first");
      setWorkspaceNoticeState("error");
      return undefined;
    }

    const path = buildGeneratedPromptPath();
    setWorkspaceOperationMessageId(message.id);
    setWorkspaceNoticeState("saving");
    setWorkspaceNotice("Saving implementation prompt");

    try {
      await workspaceRuntimeRef.current.execute({
        id: "create-ai-prompts-folder",
        name: "workspace_create_folder",
        input: { path: "ai-prompts" }
      });
      await workspaceRuntimeRef.current.execute({
        id: "write-generated-prompt",
        name: "workspace_write_file",
        input: {
          path,
          content: message.content,
          overwrite: false
        }
      });
      await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
      setWorkspaceStatus(workspaceRuntimeRef.current.status());
      setWorkspaceNotice(`Saved ${path}`);
      setWorkspaceNoticeState("saved");
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === message.id
            ? { ...currentMessage, workspaceArtifact: { path, savedAt: Date.now() } }
            : currentMessage
        )
      );
      return path;
    } catch (error) {
      setWorkspaceNotice(formatWorkspaceError(error));
      setWorkspaceNoticeState("error");
      return undefined;
    } finally {
      setWorkspaceOperationMessageId(null);
    }
  }

  async function handleWorkspaceFollowUp(content: string): Promise<boolean> {
    const command = buildWorkspaceCommandPlan(content, workspaceRuntimeRef.current.getState());
    if (command) {
      const userMessage = createMessage("user", content);
      setMessages((current) => [...current, userMessage]);
      setDraft("");

      if (!workspaceStatus.connected) {
        setMessages((current) => [...current, createMessage("assistant", "Connect a workspace folder first, then I can run that file operation.")]);
        setWorkspaceNotice("Connect a workspace folder first");
        setWorkspaceNoticeState("error");
        return true;
      }

      setIsSending(true);
      setWorkspaceNotice(command.pendingNotice);
      setWorkspaceNoticeState("saving");
      try {
        const evidence = await workspaceRuntimeRef.current.executePlan(command.plan);
        const failed = evidence.find((entry) => !entry.ok);
        if (failed) {
          throw new Error(failed.error ?? "Workspace operation failed.");
        }
        if (command.artifact) {
          workspaceRuntimeRef.current.setLastArtifact(command.artifact);
          await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
        }
        const reply = command.describeEvidence(evidence);
        setWorkspaceNotice(reply.replace(/\s+/g, " ").slice(0, 140));
        setWorkspaceNoticeState("saved");
        setMessages((current) => [...current, createMessage("assistant", reply)]);
      } catch (error) {
        const message = formatWorkspaceError(error);
        setWorkspaceNotice(message);
        setWorkspaceNoticeState("error");
        setMessages((current) => [...current, createMessage("assistant", message)]);
      } finally {
        setIsSending(false);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
      return true;
    }

    if (looksLikeWorkspaceSaveRequest(content)) {
      const lastResearchMessage = findLastResearchAssistantMessage();
      if (!lastResearchMessage) {
        return false;
      }

      setMessages((current) => [...current, createMessage("user", content)]);
      setDraft("");
      setIsSending(true);
      try {
        const savedPath = await handleSaveResearchArtifact(lastResearchMessage);
        setMessages((current) => [
          ...current,
          createMessage(
            "assistant",
            savedPath ? `Saved to \`${savedPath}\`.` : "I could not save that to the workspace."
          )
        ]);
      } finally {
        setIsSending(false);
        requestAnimationFrame(() => inputRef.current?.focus());
      }
      return true;
    }
    return false;
  }

  async function handleSaveReferenceToWorkspace(reference: UIReference) {
    if (!workspaceStatus.connected || visualOperation) {
      setWorkspaceNotice(workspaceStatus.connected ? "Visual operation already running" : "Connect a workspace folder first");
      setWorkspaceNoticeState("error");
      return;
    }

    setVisualOperation("saving_reference");
    setWorkspaceNoticeState("saving");
    setWorkspaceNotice("Saving visual reference");
    try {
      const artifact = await saveVisualReferenceToWorkspace(workspaceRuntimeRef.current, reference);
      await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
      setWorkspaceStatus(workspaceRuntimeRef.current.status());
      setWorkspaceNotice(`Saved ${artifact.path}`);
      setWorkspaceNoticeState("saved");
    } catch (error) {
      setWorkspaceNotice(formatWorkspaceError(error));
      setWorkspaceNoticeState("error");
    } finally {
      setVisualOperation(null);
    }
  }

  async function handleCreatePromptFromReference(reference: UIReference) {
    const content = buildImplementationPromptFromReference(reference);
    setMessages((current) => [
      ...current,
      createMessage("user", `Create a Cursor/Claude Code prompt from "${reference.title}"`),
      createMessage("assistant", content)
    ]);

    if (!workspaceStatus.connected || visualOperation) {
      return;
    }

    setVisualOperation("saving_prompt");
    setWorkspaceNoticeState("saving");
    setWorkspaceNotice("Saving implementation prompt");
    try {
      const artifact = await saveImplementationPromptToWorkspace(workspaceRuntimeRef.current, reference);
      await saveWorkspaceRuntimeState(workspaceRuntimeRef.current);
      setWorkspaceStatus(workspaceRuntimeRef.current.status());
      setWorkspaceNotice(`Saved ${artifact.path}`);
      setWorkspaceNoticeState("saved");
    } catch (error) {
      setWorkspaceNotice(formatWorkspaceError(error));
      setWorkspaceNoticeState("error");
    } finally {
      setVisualOperation(null);
    }
  }

  function findPromptForAssistantMessage(messageId: string): string | undefined {
    const messageIndex = messages.findIndex((message) => message.id === messageId);
    for (let index = messageIndex - 1; index >= 0; index -= 1) {
      const candidate = messages[index];
      if (candidate?.role === "user") {
        return candidate.content;
      }
    }
    return undefined;
  }

  function findLastResearchAssistantMessage(): ChatMessage | undefined {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role === "assistant" && message.researchSources && !isPendingMessageContent(message.content)) {
        return message;
      }
    }
    return undefined;
  }

  function buildWorkspaceContextForAssistant() {
    if (!workspaceFeaturesEnabled) {
      return undefined;
    }

    const state = workspaceRuntimeRef.current.getState();
    return {
      connected: state.status.connected,
      rootName: state.status.rootName,
      lastArtifactPath: state.lastArtifact?.path
    };
  }

  function handleClearChat() {
    if (isSending) {
      return;
    }

    setMessages([createMessage("assistant", welcomeMessage)]);
    setDraft("");
    setPendingTargetConfirmation(null);
    setSelectionMemory(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  async function handleCopyDiagnostics() {
    if (!latestDiagnostics) {
      return;
    }

    try {
      await navigator.clipboard.writeText(latestDiagnostics);
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
  }

  return (
    <main className="app-shell">
      <section className="sidebar-frame" aria-label={`Knowledge sidebar ${activeView}`}>
        <header className="sidebar-header">
          <div className="brand-cluster">
            <span className="status-light" aria-hidden="true" />
              <div>
              <h1>AI Search Assistant</h1>
              <p>{activeView === "settings" ? "Anthropic settings" : selectedModel.label}</p>
            </div>
          </div>
          <div className="header-actions">
            {activeView === "chat" && (
              <button
                className="header-action header-action--quiet"
                type="button"
                onClick={handleClearChat}
                disabled={isSending}
              >
                Clear
              </button>
            )}
            <button
              className="header-action"
              type="button"
              onClick={() => setActiveView((current) => (current === "settings" ? "chat" : "settings"))}
            >
              {activeView === "settings" ? "Chat" : "Settings"}
            </button>
          </div>
        </header>

        {activeView === "chat" ? (
          <>
            {workspaceFeaturesEnabled && (
              <WorkspaceStatusStrip
                status={workspaceStatus}
                notice={workspaceNotice}
                noticeState={workspaceNoticeState}
                disabled={workspaceNoticeState === "connecting" || isSending}
                onConnect={() => {
                  void handleWorkspaceConnect();
                }}
              />
            )}
            {visualFeaturesEnabled && (
              <div className="visual-tools" aria-label="Visual UI tools">
                <div className="visual-tools__actions">
                  <button
                    type="button"
                    disabled={isSending || Boolean(visualOperation)}
                    onClick={() => {
                      void runVisualRequest({
                        intent: "critique_ui",
                        prompt: "Critique this UI using the visible browser screen."
                      });
                    }}
                  >
                    Critique UI
                  </button>
                  <button
                    type="button"
                    disabled={isSending || Boolean(visualOperation)}
                    onClick={() => {
                      void runVisualRequest({
                        intent: "extract_component_spec",
                        prompt: "Extract the selected UI component into a rebuild spec.",
                        selectElement: true
                      });
                    }}
                  >
                    Select component
                  </button>
                  <button
                    type="button"
                    disabled={isSending || Boolean(visualOperation)}
                    onClick={() => {
                      void runCodingAgentPromptRequest("Write a coding-agent prompt to improve this component.");
                    }}
                  >
                    Create prompt
                  </button>
                  <button
                    type="button"
                    disabled={isSending || Boolean(visualOperation)}
                    onClick={() => {
                      void runVisualRequest({
                        intent: "save_reference",
                        prompt: "Save this visible UI as a design reference.",
                        saveReferenceAfterCapture: true
                      });
                    }}
                  >
                    Save reference
                  </button>
                </div>
                {visualReferences.length > 0 && (
                  <div className="visual-references">
                    {visualReferences.slice(0, 4).map((reference) => (
                      <div
                        className={`visual-reference ${reference.id === activeReferenceId ? "visual-reference--active" : ""}`}
                        key={reference.id}
                      >
                        {reference.thumbnailDataUrl && (
                          <img alt="" src={reference.thumbnailDataUrl} />
                        )}
                        <div>
                          <strong>{reference.title}</strong>
                          <span>{reference.type}</span>
                        </div>
                        <button
                          type="button"
                          disabled={isSending || Boolean(visualOperation)}
                          onClick={() => {
                            setActiveReferenceId(reference.id);
                            void runVisualRequest({
                              intent: "compare_to_reference",
                              prompt: `Compare my current localhost UI to the saved reference "${reference.title}".`,
                              references: [reference]
                            });
                          }}
                        >
                          Compare
                        </button>
                        <button
                          type="button"
                          disabled={isSending || Boolean(visualOperation)}
                          onClick={() => {
                            setActiveReferenceId(reference.id);
                            void handleCreatePromptFromReference(reference);
                          }}
                        >
                          Prompt
                        </button>
                        <button
                          type="button"
                          disabled={!workspaceStatus.connected || Boolean(visualOperation)}
                          onClick={() => {
                            setActiveReferenceId(reference.id);
                            void handleSaveReferenceToWorkspace(reference);
                          }}
                        >
                          Save
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="message-list" ref={messageListRef} aria-live="polite">
              {messages.map((message) => (
                <article className={`message message--${message.role}`} key={message.id}>
                  {message.role === "assistant" ? (
                    <>
                      {message.generatedPrompt ? (
                        <pre className="generated-prompt-block">
                          <code>{message.content}</code>
                        </pre>
                      ) : (
                        <div className="markdown-body">
                          <MarkdownMessage
                            content={
                              message.researchSources
                                ? stripEvidenceSection(message.content)
                                : message.content
                            }
                          />
                        </div>
                      )}
                      <ResearchSourceList packet={message.researchSources as SynthesisEvidencePacket} />
                      {workspaceFeaturesEnabled && message.generatedPrompt && !isPendingMessageContent(message.content) && (
                        <div className="workspace-artifact-actions">
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopyGeneratedPrompt(message);
                            }}
                          >
                            {copiedPromptMessageId === message.id ? "Copied" : "Copy"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleSaveGeneratedPromptToWorkspace(message);
                            }}
                            disabled={!workspaceStatus.connected || workspaceOperationMessageId === message.id}
                          >
                            {workspaceOperationMessageId === message.id ? "Saving" : "Save to workspace"}
                          </button>
                          {message.workspaceArtifact && (
                            <span>Saved {message.workspaceArtifact.path}</span>
                          )}
                        </div>
                      )}
                      {workspaceFeaturesEnabled && !message.generatedPrompt && (shouldShowWorkspaceSaveAction(message) || message.workspaceArtifact) && (
                        <div className="workspace-artifact-actions">
                          {shouldShowWorkspaceSaveAction(message) && (
                            <button
                              type="button"
                              onClick={() => {
                                void handleSaveResearchArtifact(message);
                              }}
                              disabled={!workspaceStatus.connected || workspaceOperationMessageId === message.id}
                            >
                              {workspaceOperationMessageId === message.id ? "Saving" : "Save to workspace"}
                            </button>
                          )}
                          {message.workspaceArtifact && (
                            <span>Saved {message.workspaceArtifact.path}</span>
                          )}
                        </div>
                      )}
                      {message.id === targetSelectionMessageId && (
                        <button
                          className="target-selection-cancel"
                          type="button"
                          onClick={() => {
                            void handleCancelTargetSelection();
                          }}
                          disabled={isCancellingTargetSelection}
                        >
                          {isCancellingTargetSelection ? "Cancelling..." : "Cancel selection"}
                        </button>
                      )}
                      {pendingVisualScopeRequest?.assistantMessageId === message.id && (
                        <div className="visual-scope-picker" aria-label="Choose visual scope">
                          {pendingVisualScopeRequest.choices.map((choice) => (
                            <button
                              key={choice.id}
                              type="button"
                              onClick={() => {
                                void handleVisualScopeChoice(choice.id);
                              }}
                              disabled={isSending || Boolean(visualOperation)}
                            >
                              <strong>{choice.label}</strong>
                              <span>{choice.description || choice.selectedScope}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <p>{message.content}</p>
                  )}
                </article>
              ))}
            </div>

            <form className="composer" onSubmit={handleChatSubmit}>
              <label className="sr-only" htmlFor="chat-input">
                Message
              </label>
              <textarea
                id="chat-input"
                ref={inputRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask a question, search the web, or ask about this page..."
                rows={3}
                readOnly={isSending}
              />
              <button type="submit" disabled={!canSend}>
                {isSending ? "Wait" : "Send"}
              </button>
            </form>
          </>
        ) : (
          <form className="settings-panel" onSubmit={handleSettingsSubmit}>
            <fieldset className="settings-group" disabled={isLoading || saveState === "saving"}>
              <legend>Provider</legend>
              <div className="provider-row">
                <span className="provider-mark">A</span>
                <div>
                  <strong>Anthropic</strong>
                  <span>Active</span>
                </div>
              </div>
            </fieldset>

            <fieldset className="settings-group" disabled={isLoading || saveState === "saving"}>
              <legend>API key</legend>
              <label className="sr-only" htmlFor="anthropic-api-key">
                Anthropic API key
              </label>
              <input
                id="anthropic-api-key"
                autoComplete="off"
                placeholder="sk-ant-..."
                spellCheck={false}
                type="password"
                value={settings.apiKey}
                onChange={(event) => {
                  setSettings((current) => ({ ...current, apiKey: event.target.value }));
                  setSaveState("idle");
                }}
              />
            </fieldset>

            <fieldset className="settings-group" disabled={isLoading || saveState === "saving"}>
              <legend>Model</legend>
              <div className="model-options" role="radiogroup" aria-label="Anthropic model">
                {anthropicModels.map((model) => (
                  <label className="model-option" key={model.id}>
                    <input
                      checked={settings.model === model.id}
                      name="anthropic-model"
                      type="radio"
                      value={model.id}
                      onChange={() => {
                        setSettings((current) => ({ ...current, model: model.id }));
                        setSaveState("idle");
                      }}
                    />
                    <span>
                      <strong>{model.label}</strong>
                      <small>{model.tone}</small>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <footer className="settings-actions">
              <span className={`save-status save-status--${saveState}`} aria-live="polite">
                {isLoading && "Loading"}
                {!isLoading && saveState === "idle" && "Ready"}
                {saveState === "saving" && "Saving"}
                {saveState === "saved" && "Saved"}
                {saveState === "error" && "Save failed"}
              </span>
              <button type="submit" disabled={!canSave}>
                Save
              </button>
            </footer>

            <ResearchDebugPanel
              copyState={copyState}
              data={latestResearchDebug}
              diagnostics={latestDiagnostics}
              onCopyDiagnostics={handleCopyDiagnostics}
            />
          </form>
        )}
      </section>
    </main>
  );
}
