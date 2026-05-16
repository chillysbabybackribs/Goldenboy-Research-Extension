import type {
  UIReference,
  ComponentInspectionPacket,
  VisualAncestorCandidate,
  VisualContextIntent,
  VisualContextPacket,
  VisualElementSnapshot,
  VisualPromptContext,
  VisualScopeDensity,
  VisualSelectedScope,
  VisualSelectionTarget
} from "./types";

export const VISUAL_CONTEXT_SYSTEM_PROMPT = [
  "You are Knowledge Sidebar's visual UI intelligence layer.",
  "Use the supplied screenshot and VisualContextPacket for visible browser UI analysis.",
  "Stay focused on UI critique, layout/style/component specs, references, and implementation-ready notes.",
  "Do not claim to click, fill, submit, navigate, edit source files, or run terminal commands.",
  "Do not make broad coding-agent promises. Produce concise, practical notes a developer can use without opening a terminal."
].join("\n");

export function buildVisualContextEvidenceMessage(packet: VisualContextPacket): string {
  return [
    "Structured visual browser context for internal use:",
    JSON.stringify(stripScreenshotData(packet)),
    "",
    instructionForIntent(packet.intent),
    "Ground claims in visible screenshot details, selected element data, computed style hints, and page metadata.",
    packet.caveats.length > 0 ? `Caveats: ${packet.caveats.join(" ")}` : ""
  ].join("\n");
}

export function buildVisualPromptContext(input: {
  userRequest: string;
  packet: VisualContextPacket;
  workspace?: VisualPromptContext["workspace"];
}): VisualPromptContext {
  const activePageText = summarizeVisibleDomText(input.packet);
  const visualTarget =
    input.packet.visualTarget ??
    (input.packet.selectedElement ? visualTargetFromElementSnapshot(input.packet.selectedElement, input.packet) : undefined);
  const scopeDecision = chooseIntendedScope(visualTarget, input.userRequest);
  const componentInspection = input.packet.componentInspection
    ? withPromptWorkspaceMatches(input.packet.componentInspection, input.workspace)
    : undefined;

  return {
    userRequest: input.userRequest,
    pageTitle: input.packet.page.title,
    pageUrl: input.packet.page.url,
    activePageText,
    visualTarget,
    componentInspection,
    intendedScope: scopeDecision.scope,
    outputDensity: scopeDecision.scope?.density ?? "normal",
    workspace: input.workspace,
    caveats: [
      ...input.packet.caveats,
      visualTarget ? "" : "No manual visual target was selected; use the full visible page context as the implementation reference.",
      scopeDecision.caveat ?? "",
      input.workspace?.connected ? "" : "No workspace context was available; relevant local files are not identified."
    ].filter(Boolean)
  };
}

export function buildCodingAgentPrompt(context: VisualPromptContext): string {
  const target = context.visualTarget;
  const files = context.workspace?.likelyRelevantFiles ?? [];
  const visibleText = compactMultiline(context.activePageText || "(No readable visible text was captured.)", 1200);
  const inspection = context.componentInspection;

  return [
    "# Goal",
    "",
    context.userRequest.trim() || "Improve the visible UI using the browser context below.",
    "",
    "# Browser Context",
    "",
    `Page title: ${context.pageTitle || "(unknown)"}`,
    `Page URL: ${context.pageUrl || "(unknown)"}`,
    "",
    "Visible page text / UI signals:",
    "",
    visibleText,
    "",
    "# Selected Target",
    "",
    inspection
      ? formatInspectionSelectedTarget(inspection, context.intendedScope)
      : target
        ? formatSelectedTarget(target, context.intendedScope)
        : "No manual target was selected. Treat the full visible page as the target, and be conservative about component-specific claims.",
    "",
    "# Verified Facts",
    "",
    inspection ? formatVerifiedFacts(inspection) : "- No deterministic component inspection packet was available; rely only on visible page text and target metadata.",
    "",
    "# Visual/Layout Behavior",
    "",
    inspection ? formatVisualLayoutBehavior(inspection) : "- No computed style or layout inspection was available.",
    "",
    "# Ancestor Scope Options",
    "",
    inspection ? formatAncestorScopeOptions(inspection) : target?.ancestorCandidates?.length ? formatAncestorCandidates(target.ancestorCandidates) : "- No ancestor scope options were captured.",
    "",
    "# Token and Source Matches",
    "",
    inspection ? formatTokenAndSourceMatches(inspection) : "- No verified workspace token or source-file matches were available.",
    "",
    "# Inferred Interpretation",
    "",
    "- Treat component identity, design intent, and likely owning source files as interpretation unless they are explicitly listed as verified facts or workspace matches above.",
    "- Do not invent design-system token names. Use observed CSS values unless a real token match is listed.",
    "",
    "# Problems To Fix",
    "",
    "- Identify the highest-impact visual, layout, spacing, hierarchy, typography, responsive, or accessibility issues visible in the current UI.",
    "- Prioritize issues that can be verified from the browser context above.",
    "",
    "# Desired Changes",
    "",
    "- Implement a focused visual improvement that matches the user's request.",
    densityInstruction(context.outputDensity),
    "- Preserve the product intent and existing user flow.",
    "- Reuse existing components, styles, tokens, and layout conventions where practical.",
    inspection ? "- Base the implementation notes on the verified facts above; keep interpretation clearly labeled." : "",
    "",
    "# Rebuild/Prompt/Recommendation",
    "",
    "- Produce the requested implementation guidance using the verified DOM, style, layout, accessibility, and interaction evidence above.",
    "- If the selected target is a low-level element, avoid expanding to a full component rebuild unless the intended scope says to use a parent scope.",
    "",
    "# Relevant Local Files",
    "",
    files.length > 0
      ? files.map((file) => `- \`${file.path}\`: ${file.reason}`).join("\n")
      : "- No workspace file suggestions were available. Inspect the app's component, route, and style files before editing.",
    "",
    "# Constraints",
    "",
    "- Do not perform unrelated refactors.",
    "- Do not change backend behavior or data contracts unless the UI fix requires it.",
    "- Do not add autonomous agent behavior, terminal execution, or direct patching assumptions.",
    "- Keep changes scoped to the visible UI problem and likely owning files.",
    "",
    "# What Not To Change",
    "",
    "- Do not rewrite unrelated screens, routes, or shared primitives.",
    "- Do not remove existing accessibility labels, keyboard behavior, analytics hooks, or tests unless replacing them with equivalent behavior.",
    "- Do not introduce site-specific hardcoding based only on the reference URL.",
    "",
    "# Acceptance Criteria",
    "",
    "- The selected target or visible page area reflects the requested visual improvement.",
    "- Layout remains stable at common desktop and mobile widths.",
    "- Text does not overlap, clip unexpectedly, or overflow controls.",
    "- Existing functionality and navigation continue to work.",
    "- The implementation follows the repository's established styling and component patterns.",
    "",
    "# Verification",
    "",
    "- Run the existing relevant tests and build checks available in the repo.",
    "- Open the affected page locally and compare the updated UI against the browser context above.",
    "- Verify the selected target/full-page area at desktop and mobile viewport widths.",
    context.caveats.length > 0 ? "" : "",
    context.caveats.length > 0 ? "# Caveats" : "",
    context.caveats.length > 0 ? context.caveats.map((caveat) => `- ${caveat}`).join("\n") : ""
  ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function formatSelectedTarget(target: VisualSelectionTarget, intendedScope: VisualSelectedScope | undefined): string {
  const targetText = compactMultiline(target.visibleText || target.nearbyText || "(No target text captured.)", 900);
  const ancestors = formatAncestorCandidates(target.ancestorCandidates ?? []);
  return [
    "Exact selected element:",
    `Kind: ${target.kind}`,
    `Label: ${target.label || "(unlabeled)"}`,
    `Bounds: ${target.boundingBox.width}x${target.boundingBox.height} at (${target.boundingBox.x}, ${target.boundingBox.y})`,
    target.priceText ? `Price text: ${target.priceText}` : "",
    target.hrefs?.length ? `Links: ${target.hrefs.join(", ")}` : "",
    target.imageUrls?.length ? `Images: ${target.imageUrls.join(", ")}` : "",
    "",
    intendedScope
      ? [
          "Intended scope for implementation:",
          `Kind: ${intendedScope.kind}`,
          `Label: ${intendedScope.label || "(unlabeled)"}`,
          `Source: ${intendedScope.source}`,
          `Density: ${intendedScope.density}`,
          intendedScope.boundingBox
            ? `Bounds: ${intendedScope.boundingBox.width}x${intendedScope.boundingBox.height} at (${intendedScope.boundingBox.x}, ${intendedScope.boundingBox.y})`
            : "",
          intendedScope.selector ? `Selector hint: ${intendedScope.selector}` : "",
          `Reason: ${intendedScope.reason}`
        ].filter(Boolean).join("\n")
      : "",
    ancestors ? ["", "Ancestor scope candidates:", ancestors].join("\n") : "",
    "",
    "Target visible text:",
    "",
    targetText,
    "",
    target.nearbyText && target.nearbyText !== target.visibleText
      ? ["Nearby text:", "", compactMultiline(target.nearbyText, 700)].join("\n")
      : "",
    target.htmlSnippet ? ["HTML snippet:", "", "```html", target.htmlSnippet, "```"].join("\n") : ""
  ].filter(Boolean).join("\n");
}

function formatAncestorCandidates(candidates: VisualAncestorCandidate[]): string {
  return candidates
    .slice(0, 6)
    .map((candidate) => {
      const preview = compactMultiline(candidate.visibleTextPreview, 180);
      return [
        `- ${candidate.kind}: ${candidate.label || "(unlabeled)"}`,
        `bounds ${candidate.boundingBox.width}x${candidate.boundingBox.height} at (${candidate.boundingBox.x}, ${candidate.boundingBox.y})`,
        `confidence ${candidate.confidence}`,
        candidate.selector ? `selector ${candidate.selector}` : "",
        preview ? `text "${preview}"` : ""
      ].filter(Boolean).join("; ");
    })
    .join("\n");
}

function densityInstruction(density: VisualScopeDensity): string {
  if (density === "compact") {
    return "- Keep the spec compact: focus on the exact text, cell, button, image, or small element unless the user explicitly asks for a larger rebuild.";
  }
  if (density === "full") {
    return "- Use full detail for the selected section or page area: layout hierarchy, responsive behavior, states, accessibility, and acceptance criteria.";
  }
  return "- Use normal detail for the selected component, card, row, table, or local UI region: structure, key styles, states, and focused acceptance criteria.";
}

function formatInspectionSelectedTarget(inspection: ComponentInspectionPacket, intendedScope: VisualSelectedScope | undefined): string {
  return [
    `Exact element: <${inspection.exactElement.tagName}>`,
    inspection.exactElement.selector ? `Selector hint: ${inspection.exactElement.selector}` : "",
    `Semantic element: ${inspection.accessibility.semanticElement}`,
    `Selected scope: ${inspection.selectedScope ?? "exact_element"}`,
    intendedScope ? `Prompt scope: ${intendedScope.kind} (${intendedScope.source}, ${intendedScope.density})` : "",
    inspection.layout.tableContext
      ? [
          `Table context: row ${formatIndex(inspection.layout.tableContext.rowIndex)}, column ${formatIndex(inspection.layout.tableContext.columnIndex)}`,
          inspection.layout.tableContext.headerText ? `header "${inspection.layout.tableContext.headerText}"` : ""
        ].filter(Boolean).join("; ")
      : "",
    "",
    "Observed selected text:",
    compactMultiline(inspection.exactElement.text || inspection.target.visibleText || "(No visible selected text captured.)", 700)
  ].filter(Boolean).join("\n");
}

function formatVerifiedFacts(inspection: ComponentInspectionPacket): string {
  const child = inspection.exactElement.childSummary;
  const facts = [
    `- DOM tag: \`${inspection.exactElement.tagName}\`.`,
    inspection.exactElement.classList.length > 0 ? `- Class list: ${inspection.exactElement.classList.map((name) => `\`${name}\``).join(", ")}.` : "- Class list: none observed.",
    `- Text content: ${inspection.exactElement.text ? `"${compactMultiline(inspection.exactElement.text, 260)}"` : "none observed"}.`,
    `- Semantic element: ${inspection.accessibility.semanticElement}.`,
    inspection.accessibility.role ? `- ARIA/native role: ${inspection.accessibility.role}.` : "- ARIA role: none observed.",
    inspection.accessibility.name ? `- Accessible name: "${inspection.accessibility.name}".` : "- Accessible name: none observed from basic aria/text inspection.",
    `- Focusable: ${inspection.accessibility.focusable ? "yes" : "no"}.`,
    child
      ? `- Child summary: ${child.childElementCount} child element(s), ${child.textNodeCount} text node(s), svg=${child.hasSvg}, image=${child.hasImage}, link=${child.hasLink}, button=${child.hasButton}, input=${child.hasInput}.`
      : "",
    inspection.layout.tableContext
      ? `- Table facts: rowIndex=${formatIndex(inspection.layout.tableContext.rowIndex)}, columnIndex=${formatIndex(inspection.layout.tableContext.columnIndex)}, row cells=${inspection.layout.tableContext.rowCellCount ?? "unknown"}, table rows=${inspection.layout.tableContext.tableRowCount ?? "unknown"}, table columns=${inspection.layout.tableContext.tableColumnCount ?? "unknown"}${inspection.layout.tableContext.headerText ? `, header="${inspection.layout.tableContext.headerText}"` : ""}.`
      : "",
    inspection.exactElement.htmlSnippet ? ["- HTML snippet:", "```html", inspection.exactElement.htmlSnippet, "```"].join("\n") : ""
  ];
  return facts.filter(Boolean).join("\n");
}

function formatVisualLayoutBehavior(inspection: ComponentInspectionPacket): string {
  const style = inspection.computedStyles.target;
  return [
    `- Bounding box: ${inspection.layout.boundingBox.width}x${inspection.layout.boundingBox.height} at (${inspection.layout.boundingBox.x}, ${inspection.layout.boundingBox.y}) in a ${inspection.layout.viewport.width}x${inspection.layout.viewport.height} viewport.`,
    `- Display/position/box sizing: ${style.display}, ${style.position}, ${style.boxSizing}.`,
    `- Size from computed style: width ${style.width}, height ${style.height}.`,
    `- Margin: ${style.margin.top} ${style.margin.right} ${style.margin.bottom} ${style.margin.left}.`,
    `- Padding: ${style.padding.top} ${style.padding.right} ${style.padding.bottom} ${style.padding.left}.`,
    `- Border: ${style.border.topWidth}/${style.border.rightWidth}/${style.border.bottomWidth}/${style.border.leftWidth}, ${style.border.style}, ${style.border.color}, radius ${style.border.radius}.`,
    `- Background: color ${style.background.color}, image ${style.background.image}.`,
    `- Typography: ${style.typography.fontSize}/${style.typography.lineHeight}, weight ${style.typography.fontWeight}, color ${style.typography.color}, align ${style.typography.textAlign}.`,
    `- Layout values: flexDirection=${style.layout.flexDirection ?? "n/a"}, justifyContent=${style.layout.justifyContent ?? "n/a"}, alignItems=${style.layout.alignItems ?? "n/a"}, gap=${style.layout.gap ?? "n/a"}, gridColumns=${style.layout.gridTemplateColumns ?? "n/a"}.`,
    `- Effects/overflow/cursor: shadow ${style.effects.boxShadow}, opacity ${style.effects.opacity}, overflow ${style.overflow.x}/${style.overflow.y}, cursor ${style.cursor}.`,
    inspection.layout.nearestLayoutAncestor ? `- Nearest layout ancestor: ${inspection.layout.nearestLayoutAncestor.selector ?? "(unlabeled)"} uses ${inspection.layout.nearestLayoutAncestor.display}.` : "- Nearest layout ancestor: none identified.",
    `- Interaction facts: clickable=${inspection.interactions.clickable}, pointerCursor=${inspection.interactions.hasPointerCursor}, keyboardFocus=${inspection.interactions.hasKeyboardFocus}, inlineHandler=${inspection.interactions.hasInlineHandler}.`,
    inspection.cssRules.matchedRules.length > 0
      ? `- Accessible matched CSS rules: ${inspection.cssRules.matchedRules.length}.`
      : "- Accessible matched CSS rules: none captured.",
    inspection.interactions.matchingPseudoRules?.length
      ? `- Matching accessible pseudo rules: ${inspection.interactions.matchingPseudoRules.map((rule) => `${rule.pseudo} ${rule.selectorText}`).join("; ")}.`
      : "- Matching accessible pseudo rules: none found in accessible stylesheets."
  ].join("\n");
}

function formatAncestorScopeOptions(inspection: ComponentInspectionPacket): string {
  if (inspection.ancestorGraph.length === 0) {
    return "- No ancestor graph was captured.";
  }
  return inspection.ancestorGraph
    .map((ancestor) => [
      `- depth ${ancestor.depth}: ${ancestor.kind} <${ancestor.tagName}>`,
      ancestor.selector ? `selector ${ancestor.selector}` : "",
      `display ${ancestor.layoutDisplay ?? "unknown"}`,
      `bounds ${ancestor.boundingBox.width}x${ancestor.boundingBox.height} at (${ancestor.boundingBox.x}, ${ancestor.boundingBox.y})`,
      `confidence ${ancestor.confidence}`,
      ancestor.textPreview ? `text "${compactMultiline(ancestor.textPreview, 160)}"` : ""
    ].filter(Boolean).join("; "))
    .join("\n");
}

function formatTokenAndSourceMatches(inspection: ComponentInspectionPacket): string {
  const tokenMatches = inspection.workspaceMatches?.tokenMatches ?? [];
  const fileMatches = inspection.workspaceMatches?.likelyComponentFiles ?? [];
  return [
    tokenMatches.length > 0
      ? tokenMatches.map((match) => {
          if (match.confidence === "none") {
            return `- Token: observed ${match.observedProperty}=${match.observedValue}; no verified token match found.`;
          }
          return `- Token: observed ${match.observedProperty}=${match.observedValue}; matched ${match.matchedToken}=${match.tokenValue} in ${match.sourceFile} (${match.confidence}).`;
        }).join("\n")
      : "- Token matches: none checked or none found. Use observed CSS values, not invented token names.",
    fileMatches.length > 0
      ? fileMatches.map((match) => `- Source: \`${match.path}\` (${match.confidence}) ${match.reason}`).join("\n")
      : "- Source-file matches: none verified."
  ].join("\n");
}

function formatIndex(index: number | undefined): string {
  return typeof index === "number" && index >= 0 ? String(index) : "unknown";
}

export function buildImplementationPromptFromReference(reference: UIReference): string {
  const selected = reference.selectedElement;
  const packet: VisualContextPacket = {
    id: reference.id,
    capturedAt: reference.capturedAt,
    intent: "create_implementation_prompt",
    page: reference.page ?? {
      url: reference.sourceUrl,
      title: reference.title,
      viewport: {
        width: 0,
        height: 0,
        devicePixelRatio: 1
      }
    },
    selectedElement: selected,
    caveats: reference.notes ? [reference.notes] : []
  };
  return buildCodingAgentPrompt(buildVisualPromptContext({
    userRequest: `Rebuild or improve the referenced UI: ${reference.title}`,
    packet,
    workspace: {
      connected: false,
      likelyRelevantFiles: []
    }
  }));
}

export function buildReferenceMarkdown(reference: UIReference): string {
  return [
    `# ${reference.title}`,
    "",
    `Saved: ${new Date(reference.capturedAt).toLocaleString()}`,
    reference.sourceUrl ? `Source: ${reference.sourceUrl}` : "",
    "",
    "## Notes",
    "",
    reference.notes?.trim() || "- ",
    "",
    "## Visual Metadata",
    "",
    "```json",
    JSON.stringify(
      {
        id: reference.id,
        type: reference.type,
        page: reference.page,
        selectedElement: reference.selectedElement,
        tags: reference.tags
      },
      null,
      2
    ),
    "```"
  ].filter(Boolean).join("\n");
}

function instructionForIntent(intent: VisualContextIntent): string {
  switch (intent) {
    case "critique_ui":
      return "Write a UI critique covering hierarchy, layout, spacing, typography, color/contrast, component states, responsive risks, and the top fixes.";
    case "extract_component_spec":
      return "Extract an implementation-ready rebuild spec for the selected component. Include structure, layout, style tokens, content, states, accessibility, and acceptance criteria.";
    case "save_reference":
      return "Summarize the reference so it can be saved and reused later. Focus on why it is useful and what visual details should be preserved.";
    case "compare_to_reference":
      return "Compare the current UI to the supplied saved reference. Call out matches, differences, regressions, and concrete changes to close the gap.";
    case "create_implementation_prompt":
      return "Create a Cursor or Claude Code prompt from the reference. Include context, goals, visual requirements, constraints, and acceptance criteria.";
  }
}

function withPromptWorkspaceMatches(
  inspection: ComponentInspectionPacket,
  workspace: VisualPromptContext["workspace"] | undefined
): ComponentInspectionPacket {
  if (!workspace?.connected) {
    return inspection;
  }
  return {
    ...inspection,
    workspaceMatches: {
      likelyComponentFiles: workspace.likelyRelevantFiles ?? inspection.workspaceMatches?.likelyComponentFiles ?? [],
      tokenMatches: workspace.tokenMatches ?? inspection.workspaceMatches?.tokenMatches ?? []
    },
    confidence: {
      ...inspection.confidence,
      tokenMapping: workspace.tokenMatches?.some((match) => match.confidence === "exact") ? "high" : "low",
      componentIdentity: workspace.likelyRelevantFiles?.some((match) => match.confidence === "high") ? "medium" : inspection.confidence.componentIdentity
    }
  };
}

function chooseIntendedScope(
  target: VisualSelectionTarget | undefined,
  userRequest: string
): { scope?: VisualSelectedScope; caveat?: string } {
  if (!target) {
    return {
      scope: {
        source: "page",
        kind: "page_area",
        label: "Full visible page",
        visibleTextPreview: "",
        confidence: "low",
        density: "full",
        reason: "No exact manual target was selected, so the full visible page is the implementation reference."
      }
    };
  }

  const exactScope = target.selectedScope ?? exactScopeFromTarget(target);
  if (!shouldAutoExpandScope(target, userRequest)) {
    return { scope: exactScope };
  }

  const ancestor = nearestMeaningfulScopeCandidate(target.ancestorCandidates ?? []);
  if (!ancestor) {
    return { scope: exactScope };
  }

  const scope: VisualSelectedScope = {
    source: "ancestor",
    kind: ancestor.kind,
    label: ancestor.label,
    visibleTextPreview: ancestor.visibleTextPreview,
    boundingBox: ancestor.boundingBox,
    selector: ancestor.selector,
    confidence: ancestor.confidence,
    density: densityForScopeKind(ancestor.kind),
    reason: `Auto-expanded from the exact ${target.kind} to the nearest meaningful ${ancestor.kind} because the request implies a component, spec, audit, or UI-level change.`
  };

  return {
    scope,
    caveat: `The exact selected element was small or low-level, so the prompt uses the nearest meaningful ancestor scope: ${ancestor.label || ancestor.kind}. The exact element remains included.`
  };
}

function exactScopeFromTarget(target: VisualSelectionTarget): VisualSelectedScope {
  return {
    source: "exact",
    kind: target.kind,
    label: target.label || "Exact selected element",
    visibleTextPreview: compactMultiline(target.visibleText || target.nearbyText || "", 520),
    boundingBox: target.boundingBox,
    confidence: "manual",
    density: densityForScopeKind(target.kind),
    reason: "Using the exact manually selected element."
  };
}

function shouldAutoExpandScope(target: VisualSelectionTarget, userRequest: string): boolean {
  if (!requestImpliesComponentOrAuditScope(userRequest)) {
    return false;
  }
  if (target.ancestorCandidates?.length === 0) {
    return false;
  }
  const area = target.boundingBox.width * target.boundingBox.height;
  const textLength = (target.visibleText || target.nearbyText || "").trim().length;
  return ["element", "text_block", "button", "image", "unknown"].includes(target.kind) || area < 2800 || textLength < 32;
}

function requestImpliesComponentOrAuditScope(userRequest: string): boolean {
  return /\b(component|card|section|row|table|spec|rebuild|audit|critique|improve|fix|layout|ui|page|prompt|cursor|codex|claude)\b/i.test(userRequest);
}

function nearestMeaningfulScopeCandidate(candidates: VisualAncestorCandidate[]): VisualAncestorCandidate | undefined {
  const preferredKinds = new Set([
    "table_row",
    "card",
    "component",
    "pricing_plan",
    "product_listing",
    "list_item",
    "form",
    "dialog",
    "table",
    "section",
    "article",
    "main",
    "page_area"
  ]);
  return candidates.find((candidate) => preferredKinds.has(candidate.kind));
}

function densityForScopeKind(kind: VisualSelectedScope["kind"]): VisualScopeDensity {
  if (kind === "section" || kind === "main" || kind === "article" || kind === "page_area") {
    return "full";
  }
  if (kind === "button" || kind === "image" || kind === "text_block" || kind === "element" || kind === "unknown") {
    return "compact";
  }
  return "normal";
}

function stripScreenshotData(packet: VisualContextPacket): VisualContextPacket {
  return {
    ...packet,
    screenshot: packet.screenshot
      ? {
          ...packet.screenshot,
          dataUrl: packet.screenshot.dataUrl ? `[${packet.screenshot.mediaType} screenshot omitted from JSON; attached separately]` : undefined
        }
      : undefined,
    references: packet.references?.map((reference) => ({
      ...reference,
      thumbnailDataUrl: reference.thumbnailDataUrl ? "[thumbnail omitted]" : undefined
    }))
  };
}

function summarizeVisibleDomText(packet: VisualContextPacket): string | undefined {
  const targetText = packet.visualTarget?.visibleText || packet.visualTarget?.nearbyText || packet.selectedElement?.label || packet.selectedElement?.text;
  const domText = (packet.dom?.elements ?? [])
    .flatMap((element) => [
      element.label,
      element.text,
      ...(element.children ?? []).flatMap((child) => [child.label, child.text])
    ])
    .filter((text): text is string => Boolean(text?.trim()))
    .join("\n");
  return compactMultiline([targetText, domText].filter(Boolean).join("\n"), 1600) || undefined;
}

function visualTargetFromElementSnapshot(
  element: VisualElementSnapshot,
  packet: VisualContextPacket
): VisualSelectionTarget {
  const kind = inferTargetKindFromSnapshot(element);
  const label = element.label || element.text || element.selectorHint || "Selected element";
  const visibleText = element.label || element.text || "";
  const nearbyText = [element.label, element.text, ...(element.children ?? []).map((child) => child.label || child.text)]
    .filter(Boolean)
    .join(" ");
  return {
    id: element.id,
    kind,
    label,
    visibleText,
    nearbyText,
    boundingBox: element.boundingBox,
    selectedScope: {
      source: "exact",
      kind,
      label,
      visibleTextPreview: compactMultiline(visibleText || nearbyText, 520),
      boundingBox: element.boundingBox,
      confidence: "manual",
      density: densityForScopeKind(kind),
      reason: "Using the captured selected element snapshot."
    },
    pageUrl: packet.page.url || "",
    pageTitle: packet.page.title || "",
    selectedAt: packet.capturedAt,
    confidence: "manual"
  };
}

function inferTargetKindFromSnapshot(element: VisualElementSnapshot): VisualSelectionTarget["kind"] {
  const tag = element.tagName.toLowerCase();
  const role = element.role?.toLowerCase() ?? "";
  const text = [element.selectorHint, element.label, element.text].join(" ").toLowerCase();
  if (tag === "button" || role === "button") {
    return "button";
  }
  if (tag === "img" || text.includes("image")) {
    return "image";
  }
  if (tag === "tr" || role === "row") {
    return "table_row";
  }
  if (/\b(card|tile|panel)\b/.test(text)) {
    return "card";
  }
  if (/\b(component|modal|dialog|toolbar)\b/.test(text)) {
    return "component";
  }
  if (/\b(section|article|main)\b/.test(tag)) {
    return "section";
  }
  return element.text || element.label ? "text_block" : "element";
}

function compactMultiline(text: string, maxChars: number): string {
  const normalized = text
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((line, index, lines) => lines.indexOf(line) === index)
    .join("\n");
  return normalized.length <= maxChars ? normalized : `${normalized.slice(0, maxChars - 3).trim()}...`;
}
