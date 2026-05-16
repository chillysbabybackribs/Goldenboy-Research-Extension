import { describe, expect, it } from "vitest";
import { buildCodingAgentPrompt, buildImplementationPromptFromReference, buildVisualPromptContext } from "./prompts";
import { buildReferenceFromPacket } from "./references";
import { matchLikelyComponentFiles, matchWorkspaceTokens } from "./workspaceMatching";
import type { ComponentInspectionPacket, ComputedStyleSnapshot, VisualContextPacket } from "./types";

const packet: VisualContextPacket = {
  id: "visual-1",
  capturedAt: "2026-05-15T12:00:00.000Z",
  intent: "extract_component_spec",
  page: {
    tabId: 1,
    url: "http://localhost:5173/",
    title: "Local app",
    viewport: {
      width: 1280,
      height: 800,
      devicePixelRatio: 1
    }
  },
  screenshot: {
    kind: "viewport",
    dataUrl: "data:image/png;base64,ZmFrZQ==",
    mediaType: "image/png",
    width: 1280,
    height: 800,
    capturedAt: "2026-05-15T12:00:00.000Z"
  },
  selectedElement: {
    id: "selected-1",
    tagName: "button",
    role: "button",
    label: "Save reference",
    selectorHint: "button.primary",
    text: "Save reference",
    boundingBox: {
      x: 32,
      y: 40,
      width: 150,
      height: 40
    },
    style: {
      color: "rgb(255, 255, 255)",
      backgroundColor: "rgb(16, 185, 129)",
      borderRadius: "8px"
    }
  },
  visualTarget: {
    id: "target-1",
    kind: "button",
    label: "Save reference",
    visibleText: "Save reference",
    nearbyText: "Toolbar Save reference",
    htmlSnippet: "<button class=\"primary\">Save reference</button>",
    attributes: {
      class: "primary"
    },
    boundingBox: {
      x: 32,
      y: 40,
      width: 150,
      height: 40
    },
    pageUrl: "http://localhost:5173/",
    pageTitle: "Local app",
    selectedAt: "2026-05-15T12:00:00.000Z",
    confidence: "manual"
  },
  dom: {
    elementCount: 1,
    elements: []
  },
  caveats: []
};

const computedStyle: ComputedStyleSnapshot = {
  display: "table-cell",
  position: "static",
  boxSizing: "border-box",
  width: "90px",
  height: "24px",
  margin: { top: "0px", right: "0px", bottom: "0px", left: "0px" },
  padding: { top: "6px", right: "12px", bottom: "6px", left: "12px" },
  border: {
    topWidth: "0px",
    rightWidth: "0px",
    bottomWidth: "1px",
    leftWidth: "0px",
    style: "solid",
    color: "rgb(50, 50, 50)",
    radius: "0px"
  },
  background: { color: "rgba(0, 0, 0, 0)", image: "none" },
  typography: {
    fontFamily: "Inter",
    fontSize: "13px",
    fontWeight: "400",
    lineHeight: "20px",
    letterSpacing: "normal",
    textAlign: "left",
    textTransform: "none",
    color: "rgb(195, 194, 183)"
  },
  layout: {
    flexDirection: undefined,
    justifyContent: undefined,
    alignItems: undefined,
    gap: undefined,
    gridTemplateColumns: undefined,
    gridTemplateRows: undefined,
    gridColumn: undefined,
    gridRow: undefined
  },
  effects: { boxShadow: "none", opacity: "1", transform: "none", filter: "none" },
  overflow: { x: "visible", y: "visible" },
  cursor: "auto",
  zIndex: "auto",
  whiteSpace: "normal"
};

const inspectionPacket: ComponentInspectionPacket = {
  target: {
    ...packet.visualTarget!,
    kind: "text_block",
    label: "Standard",
    visibleText: "Standard",
    nearbyText: "2026-05-15 Standard Success",
    boundingBox: { x: 220, y: 180, width: 72, height: 24 }
  },
  selectedScope: "exact_element",
  exactElement: {
    tagName: "td",
    selector: "td.service-tier",
    text: "Standard",
    attributes: { class: "service-tier" },
    classList: ["service-tier"],
    htmlSnippet: "<td class=\"service-tier\">Standard</td>",
    childSummary: {
      childElementCount: 0,
      textNodeCount: 1,
      hasSvg: false,
      hasImage: false,
      hasLink: false,
      hasButton: false,
      hasInput: false
    }
  },
  ancestorGraph: [
    {
      depth: 0,
      kind: "cell",
      tagName: "td",
      selector: "td.service-tier",
      classList: ["service-tier"],
      textPreview: "Standard",
      boundingBox: { x: 220, y: 180, width: 72, height: 24 },
      layoutDisplay: "table-cell",
      confidence: "high"
    },
    {
      depth: 1,
      kind: "row",
      tagName: "tr",
      selector: "tr",
      classList: [],
      textPreview: "2026-05-15 Standard Success",
      boundingBox: { x: 40, y: 168, width: 720, height: 48 },
      layoutDisplay: "table-row",
      confidence: "high"
    },
    {
      depth: 2,
      kind: "table",
      tagName: "table",
      selector: "table.logs",
      classList: ["logs"],
      textPreview: "Timestamp Tier Status 2026-05-15 Standard Success",
      boundingBox: { x: 40, y: 120, width: 720, height: 360 },
      layoutDisplay: "table",
      confidence: "high"
    }
  ],
  computedStyles: { target: computedStyle },
  layout: {
    viewport: { width: 1280, height: 800 },
    boundingBox: { x: 220, y: 180, width: 72, height: 24 },
    parentDisplay: "table-row",
    nearestLayoutAncestor: { selector: "table.logs", display: "table", kind: "table" },
    siblingIndex: 1,
    siblingCount: 3,
    tableContext: {
      rowIndex: 1,
      columnIndex: 1,
      rowCellCount: 3,
      tableRowCount: 12,
      tableColumnCount: 3,
      headerText: "Service tier"
    }
  },
  accessibility: {
    focusable: false,
    aria: {},
    semanticElement: "table_cell"
  },
  interactions: {
    clickable: false,
    cursor: "auto",
    hasInlineHandler: false,
    hasPointerCursor: false,
    hasKeyboardFocus: false,
    caveats: ["Browser page scripts cannot reliably enumerate all event listeners without DevTools instrumentation."]
  },
  cssRules: {
    matchedRules: [],
    inaccessibleStylesheets: [],
    caveats: []
  },
  visual: {
    viewportScreenshotAvailable: true,
    targetCropAvailable: false,
    cropBounds: { x: 220, y: 180, width: 72, height: 24 }
  },
  confidence: {
    dom: "high",
    styles: "high",
    cssRules: "high",
    accessibility: "medium",
    interactions: "low",
    componentIdentity: "low",
    tokenMapping: "low"
  },
  caveats: ["Component identity and design intent are interpretations unless backed by DOM, CSS, or workspace matches."]
};

describe("visual context references", () => {
  it("builds a saved UI reference from a packet", () => {
    const reference = buildReferenceFromPacket(packet, "Useful button reference.");

    expect(reference.type).toBe("element");
    expect(reference.title).toBe("Save reference");
    expect(reference.sourceUrl).toBe("http://localhost:5173/");
    expect(reference.thumbnailDataUrl).toBe("data:image/png;base64,ZmFrZQ==");
    expect(reference.tags).toEqual(["element", "button"]);
  });

  it("builds an implementation prompt from a reference", () => {
    const reference = buildReferenceFromPacket(packet);
    const prompt = buildImplementationPromptFromReference(reference);

    expect(prompt).toContain("# Goal");
    expect(prompt).toContain("# Browser Context");
    expect(prompt).toContain("# Selected Target");
    expect(prompt).toContain("# Acceptance Criteria");
  });

  it("builds a VisualPromptContext with a manual target", () => {
    const context = buildVisualPromptContext({
      userRequest: "Write a Codex prompt for this component.",
      packet,
      workspace: {
        connected: true,
        rootName: "project",
        likelyRelevantFiles: [{ path: "src/App.tsx", reason: "Likely route file.", confidence: "high" }]
      }
    });

    expect(context.visualTarget).toMatchObject({
      id: "target-1",
      kind: "button",
      confidence: "manual"
    });
    expect(context.workspace?.likelyRelevantFiles).toEqual([{ path: "src/App.tsx", reason: "Likely route file.", confidence: "high" }]);
  });

  it("auto-expands tiny exact targets to the nearest meaningful ancestor for component-level prompts", () => {
    const context = buildVisualPromptContext({
      userRequest: "Write a Codex prompt to audit this component.",
      packet: {
        ...packet,
        visualTarget: {
          ...packet.visualTarget!,
          kind: "text_block",
          label: "Standard",
          visibleText: "Standard",
          nearbyText: "2026-05-15 Standard Success",
          boundingBox: { x: 220, y: 180, width: 72, height: 24 },
          ancestorCandidates: [
            {
              kind: "table_row",
              label: "Log row",
              visibleTextPreview: "2026-05-15 Standard Success",
              boundingBox: { x: 40, y: 168, width: 720, height: 48 },
              selector: "tr",
              confidence: "high"
            },
            {
              kind: "table",
              label: "Logs table",
              visibleTextPreview: "Timestamp Tier Status 2026-05-15 Standard Success",
              boundingBox: { x: 40, y: 120, width: 720, height: 360 },
              selector: "table.logs",
              confidence: "medium"
            }
          ]
        }
      }
    });

    expect(context.intendedScope).toMatchObject({
      source: "ancestor",
      kind: "table_row",
      density: "normal"
    });
    expect(context.outputDensity).toBe("normal");
    expect(context.caveats.join(" ")).toContain("nearest meaningful ancestor scope");

    const prompt = buildCodingAgentPrompt(context);
    expect(prompt).toContain("Exact selected element:");
    expect(prompt).toContain("Intended scope for implementation:");
    expect(prompt).toContain("Ancestor scope candidates:");
    expect(prompt).toContain("Density: normal");
  });

  it("keeps exact low-level targets compact when the request does not imply a larger scope", () => {
    const context = buildVisualPromptContext({
      userRequest: "Describe this exact label.",
      packet: {
        ...packet,
        visualTarget: {
          ...packet.visualTarget!,
          kind: "text_block",
          label: "Standard",
          visibleText: "Standard",
          nearbyText: "2026-05-15 Standard Success",
          boundingBox: { x: 220, y: 180, width: 72, height: 24 },
          ancestorCandidates: [
            {
              kind: "table_row",
              label: "Log row",
              visibleTextPreview: "2026-05-15 Standard Success",
              boundingBox: { x: 40, y: 168, width: 720, height: 48 },
              confidence: "high"
            }
          ]
        }
      }
    });

    expect(context.intendedScope).toMatchObject({
      source: "exact",
      kind: "text_block",
      density: "compact"
    });
    expect(context.outputDensity).toBe("compact");
  });

  it("builds a coding-agent prompt with all required sections and selected target details", () => {
    const context = buildVisualPromptContext({
      userRequest: "Write a Claude Code prompt to fix this UI.",
      packet,
      workspace: {
        connected: true,
        rootName: "project",
        likelyRelevantFiles: [{ path: "src/App.tsx", reason: "Likely route file.", confidence: "high" }]
      }
    });
    const prompt = buildCodingAgentPrompt(context);

    for (const section of [
      "# Goal",
      "# Browser Context",
      "# Selected Target",
      "# Problems To Fix",
      "# Desired Changes",
      "# Relevant Local Files",
      "# Constraints",
      "# What Not To Change",
      "# Acceptance Criteria",
      "# Verification"
    ]) {
      expect(prompt).toContain(section);
    }
    expect(prompt).toContain("Kind: button");
    expect(prompt).toContain("Save reference");
    expect(prompt).toContain("src/App.tsx");
  });

  it("builds coding-agent prompts from ComponentInspectionPacket with verified facts separated from interpretation", () => {
    const context = buildVisualPromptContext({
      userRequest: "Write a Codex prompt to audit this component.",
      packet: {
        ...packet,
        visualTarget: inspectionPacket.target,
        componentInspection: inspectionPacket
      },
      workspace: {
        connected: false,
        likelyRelevantFiles: []
      }
    });
    const prompt = buildCodingAgentPrompt(context);

    for (const section of [
      "# Verified Facts",
      "# Visual/Layout Behavior",
      "# Ancestor Scope Options",
      "# Token and Source Matches",
      "# Inferred Interpretation",
      "# Rebuild/Prompt/Recommendation"
    ]) {
      expect(prompt).toContain(section);
    }
    expect(prompt).toContain("DOM tag: `td`");
    expect(prompt).toContain("Semantic element: table_cell");
    expect(prompt).toContain("Display/position/box sizing: table-cell");
    expect(prompt).toContain("Token matches: none checked or none found");
    expect(prompt).toContain("Do not invent design-system token names");
  });

  it("does not invent token names when no workspace token match exists", () => {
    const matches = matchWorkspaceTokens(inspectionPacket, [
      { path: "src/styles/variables.css", content: ":root { --surface: rgb(20, 20, 20); }" }
    ]);

    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        observedProperty: "typography.color",
        observedValue: "rgb(195, 194, 183)",
        confidence: "none"
      })
    ]));
    expect(matches.some((match) => match.matchedToken === "color.text-300")).toBe(false);
  });

  it("matches token names only from actual workspace token files", () => {
    const matches = matchWorkspaceTokens(inspectionPacket, [
      { path: "src/styles/variables.css", content: ":root { --tier-text: rgb(195, 194, 183); --cell-padding: 6px; }" }
    ]);

    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        observedProperty: "typography.color",
        observedValue: "rgb(195, 194, 183)",
        matchedToken: "--tier-text",
        sourceFile: "src/styles/variables.css",
        confidence: "exact"
      })
    ]));
  });

  it("matches likely component files from bounded provided workspace file contents", () => {
    const matches = matchLikelyComponentFiles(inspectionPacket, [
      { path: "src/components/LogsTable.tsx", content: "export function LogsTable(){ return <td className=\"service-tier\">Standard</td>; }" },
      { path: "README.md", content: "Standard" }
    ]);

    expect(matches).toEqual([
      expect.objectContaining({
        path: "src/components/LogsTable.tsx",
        confidence: "high"
      })
    ]);
  });

  it("adds fallback caveats when no target or workspace is available", () => {
    const prompt = buildCodingAgentPrompt(buildVisualPromptContext({
      userRequest: "Make a prompt to improve this page.",
      packet: {
        ...packet,
        selectedElement: undefined,
        visualTarget: undefined
      }
    }));

    expect(prompt).toContain("No manual target was selected");
    expect(prompt).toContain("No workspace context was available");
  });
});
