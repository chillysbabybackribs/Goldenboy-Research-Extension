import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  applyVisualScopeChoice,
  buildVisualScopeChoices,
  WorkspaceStatusStrip,
  shouldOfferWorkspaceSaveForResponse,
  shouldShowWorkspaceSaveAction
} from "./App";
import type { ComponentInspectionPacket, VisualContextPacket } from "../../core/visualContext";

describe("workspace UI", () => {
  it("shows disconnected workspace state", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceStatusStrip
        status={{ connected: false }}
        notice="Workspace disconnected"
        noticeState="idle"
        onConnect={vi.fn()}
      />
    );

    expect(markup).toContain("Workspace");
    expect(markup).toContain("Connect");
    expect(markup).not.toContain("Workspace disconnected");
  });

  it("shows connected workspace root name and change affordance", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceStatusStrip
        status={{ connected: true, rootName: "mv3.1" }}
        notice="Workspace connected: mv3.1"
        noticeState="connected"
        onConnect={vi.fn()}
      />
    );

    expect(markup).toContain("mv3.1");
    expect(markup).toContain("Change");
    expect(markup).not.toContain("Workspace connected: mv3.1");
  });

  it("offers manual workspace save only for durable researched answers", () => {
    const researchedResponse = {
      intent: "browser_research",
      markdown: `${"Useful researched answer. ".repeat(30)}`,
      synthesisEvidencePacket: {
        summary: {
          extractedSourceCount: 1,
          searchCandidateCount: 3,
          failedExtractionCount: 0,
          evidenceStatus: "sufficient",
          payloadStats: {
            rawEvidenceChars: 1000,
            compactEvidenceChars: 400,
            extractedTextChars: 800
          }
        },
        extractedSources: []
      }
    };

    const directResponse = {
      ...researchedResponse,
      intent: "direct_answer",
      synthesisEvidencePacket: {
        ...researchedResponse.synthesisEvidencePacket,
        summary: {
          ...researchedResponse.synthesisEvidencePacket.summary,
          extractedSourceCount: 0,
          evidenceStatus: "none"
        }
      }
    };

    expect(shouldOfferWorkspaceSaveForResponse(researchedResponse as never)).toBe(true);
    expect(shouldOfferWorkspaceSaveForResponse(directResponse as never)).toBe(false);
  });

  it("hides the save action when a message is not marked as a workspace artifact candidate", () => {
    expect(shouldShowWorkspaceSaveAction({
      id: "assistant-1",
      role: "assistant",
      content: "The connected workspace root is `mv3.1`.",
      createdAt: Date.now(),
      researchSources: {}
    })).toBe(false);

    expect(shouldShowWorkspaceSaveAction({
      id: "assistant-2",
      role: "assistant",
      content: "Long researched answer",
      createdAt: Date.now(),
      researchSources: {},
      workspaceSaveCandidate: true
    })).toBe(true);
  });

  it("builds scope picker choices from a component inspection ancestor graph", () => {
    const choices = buildVisualScopeChoices(buildScopePacket());

    expect(choices.map((choice) => choice.label)).toEqual([
      "Exact td",
      "Parent row",
      "Full table",
      "Section"
    ]);
    expect(choices.map((choice) => choice.density)).toEqual([
      "compact",
      "normal",
      "normal",
      "full"
    ]);
  });

  it("applies selected scope choices back into the prompt packet", () => {
    const packet = buildScopePacket();
    const tableChoice = buildVisualScopeChoices(packet).find((choice) => choice.label === "Full table");
    expect(tableChoice).toBeTruthy();

    const updated = applyVisualScopeChoice(packet, tableChoice!);

    expect(updated.componentInspection?.selectedScope).toBe("parent_component");
    expect(updated.visualTarget?.selectedScope).toMatchObject({
      source: "ancestor",
      kind: "table",
      label: "Full table",
      density: "normal",
      reason: expect.stringContaining("post-selection scope picker")
    });
  });
});

function buildScopePacket(): VisualContextPacket {
  const target = {
    id: "target-1",
    kind: "text_block" as const,
    label: "Standard",
    visibleText: "Standard",
    nearbyText: "2026-05-15 Standard Success",
    boundingBox: { x: 220, y: 180, width: 72, height: 24 },
    pageUrl: "http://localhost:5173/logs",
    pageTitle: "Logs",
    selectedAt: "2026-05-15T12:00:00.000Z",
    confidence: "manual" as const
  };
  const inspection: ComponentInspectionPacket = {
    target,
    selectedScope: "exact_element",
    exactElement: {
      tagName: "td",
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
        classList: ["logs"],
        textPreview: "Timestamp Tier Status 2026-05-15 Standard Success",
        boundingBox: { x: 40, y: 120, width: 720, height: 360 },
        layoutDisplay: "table",
        confidence: "high"
      },
      {
        depth: 3,
        kind: "section",
        tagName: "section",
        classList: ["logs-page"],
        textPreview: "Logs Timestamp Tier Status",
        boundingBox: { x: 0, y: 0, width: 1024, height: 720 },
        layoutDisplay: "block",
        confidence: "medium"
      }
    ],
    computedStyles: {
      target: {
        display: "table-cell",
        position: "static",
        boxSizing: "border-box",
        width: "72px",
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
        background: { color: "transparent", image: "none" },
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
        layout: {},
        effects: { boxShadow: "none", opacity: "1", transform: "none", filter: "none" },
        overflow: { x: "visible", y: "visible" },
        cursor: "auto",
        zIndex: "auto",
        whiteSpace: "normal"
      }
    },
    layout: {
      viewport: { width: 1024, height: 720 },
      boundingBox: { x: 220, y: 180, width: 72, height: 24 }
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
      caveats: []
    },
    cssRules: {
      matchedRules: [],
      inaccessibleStylesheets: [],
      caveats: []
    },
    visual: {
      viewportScreenshotAvailable: true,
      targetCropAvailable: false
    },
    confidence: {
      dom: "high",
      styles: "high",
      cssRules: "high",
      accessibility: "medium",
      interactions: "low",
      componentIdentity: "medium",
      tokenMapping: "low"
    },
    caveats: []
  };

  return {
    id: "visual-1",
    capturedAt: "2026-05-15T12:00:00.000Z",
    intent: "create_implementation_prompt",
    page: {
      url: "http://localhost:5173/logs",
      title: "Logs",
      viewport: {
        width: 1024,
        height: 720,
        devicePixelRatio: 1
      }
    },
    visualTarget: target,
    componentInspection: inspection,
    caveats: []
  };
}
