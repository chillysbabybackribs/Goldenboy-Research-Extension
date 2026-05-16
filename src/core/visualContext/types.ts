export const VISUAL_CONTEXT_MESSAGE_TYPE = "knowledgeSidebar.visualContext";

export type VisualContextIntent =
  | "critique_ui"
  | "extract_component_spec"
  | "save_reference"
  | "compare_to_reference"
  | "create_implementation_prompt";

export type VisualBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type VisualComputedStyle = {
  display?: string;
  position?: string;
  color?: string;
  backgroundColor?: string;
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string;
  lineHeight?: string;
  letterSpacing?: string;
  textAlign?: string;
  padding?: string;
  margin?: string;
  border?: string;
  borderRadius?: string;
  boxShadow?: string;
  gap?: string;
  gridTemplateColumns?: string;
  flexDirection?: string;
  alignItems?: string;
  justifyContent?: string;
};

export type VisualElementSnapshot = {
  id: string;
  tagName: string;
  role?: string;
  label?: string;
  selectorHint: string;
  text?: string;
  boundingBox: VisualBox;
  style: VisualComputedStyle;
  children?: VisualElementSnapshot[];
};

export type VisualDomSnapshot = {
  elementCount: number;
  elements: VisualElementSnapshot[];
};

export type VisualScreenshot = {
  kind: "viewport" | "element_reference";
  dataUrl?: string;
  mediaType: "image/png" | "image/jpeg";
  width: number;
  height: number;
  capturedAt: string;
};

export type VisualSelectionTargetKind =
  | "element"
  | "section"
  | "component"
  | "card"
  | "pricing_plan"
  | "product_listing"
  | "table_row"
  | "button"
  | "image"
  | "text_block"
  | "unknown";

export type VisualAncestorCandidateKind =
  | VisualSelectionTargetKind
  | "table"
  | "main"
  | "article"
  | "form"
  | "list_item"
  | "dialog"
  | "nav"
  | "aside"
  | "page_area";

export type VisualScopeDensity = "compact" | "normal" | "full";

export type VisualAncestorCandidate = {
  kind: VisualAncestorCandidateKind;
  label: string;
  visibleTextPreview: string;
  boundingBox: VisualBox;
  selector?: string;
  confidence: "high" | "medium" | "low";
};

export type VisualSelectedScope = {
  source: "exact" | "ancestor" | "page";
  kind: VisualAncestorCandidateKind;
  label: string;
  visibleTextPreview: string;
  boundingBox?: VisualBox;
  selector?: string;
  confidence: "high" | "medium" | "low" | "manual";
  density: VisualScopeDensity;
  reason: string;
};

export type ComputedStyleSnapshot = {
  display: string;
  position: string;
  boxSizing: string;
  width: string;
  height: string;
  margin: {
    top: string;
    right: string;
    bottom: string;
    left: string;
  };
  padding: {
    top: string;
    right: string;
    bottom: string;
    left: string;
  };
  border: {
    topWidth: string;
    rightWidth: string;
    bottomWidth: string;
    leftWidth: string;
    style: string;
    color: string;
    radius: string;
  };
  background: {
    color: string;
    image: string;
  };
  typography: {
    fontFamily: string;
    fontSize: string;
    fontWeight: string;
    lineHeight: string;
    letterSpacing: string;
    textAlign: string;
    textTransform: string;
    color: string;
  };
  layout: {
    flexDirection?: string;
    justifyContent?: string;
    alignItems?: string;
    gap?: string;
    gridTemplateColumns?: string;
    gridTemplateRows?: string;
    gridColumn?: string;
    gridRow?: string;
  };
  effects: {
    boxShadow: string;
    opacity: string;
    transform: string;
    filter: string;
  };
  overflow: {
    x: string;
    y: string;
  };
  cursor: string;
  zIndex: string;
  whiteSpace: string;
};

export type ComponentInspectionSelectedScope =
  | "exact_element"
  | "parent_row"
  | "parent_card"
  | "parent_component"
  | "section"
  | "page";

export type ComponentTokenMatch = {
  observedProperty: string;
  observedValue: string;
  matchedToken?: string;
  tokenValue?: string;
  sourceFile?: string;
  confidence: "exact" | "near" | "none";
};

export type ComponentSourceFileMatch = {
  path: string;
  reason: string;
  confidence: "high" | "medium" | "low";
};

export type ComponentInspectionPacket = {
  target: VisualSelectionTarget;
  selectedScope?: ComponentInspectionSelectedScope;
  exactElement: {
    tagName: string;
    selector?: string;
    text: string;
    attributes: Record<string, string>;
    classList: string[];
    htmlSnippet: string;
    childSummary?: {
      childElementCount: number;
      textNodeCount: number;
      hasSvg: boolean;
      hasImage: boolean;
      hasLink: boolean;
      hasButton: boolean;
      hasInput: boolean;
    };
  };
  ancestorGraph: Array<{
    depth: number;
    kind:
      | "cell"
      | "row"
      | "table"
      | "card"
      | "section"
      | "layout"
      | "nav"
      | "form"
      | "dialog"
      | "main"
      | "list_item"
      | "unknown";
    tagName: string;
    selector?: string;
    classList: string[];
    role?: string;
    label?: string;
    textPreview: string;
    boundingBox: VisualBox;
    layoutDisplay?: string;
    confidence: "high" | "medium" | "low";
  }>;
  computedStyles: {
    target: ComputedStyleSnapshot;
    ancestors?: Array<{
      selector?: string;
      kind?: string;
      styles: Partial<ComputedStyleSnapshot>;
    }>;
  };
  layout: {
    viewport: { width: number; height: number };
    boundingBox: VisualBox;
    offsetParent?: string;
    parentDisplay?: string;
    nearestLayoutAncestor?: {
      selector?: string;
      display: string;
      kind: "flex" | "grid" | "table" | "block" | "inline" | "unknown";
    };
    siblingIndex?: number;
    siblingCount?: number;
    tableContext?: {
      rowIndex?: number;
      columnIndex?: number;
      rowCellCount?: number;
      tableRowCount?: number;
      tableColumnCount?: number;
      headerText?: string;
    };
  };
  accessibility: {
    role?: string;
    name?: string;
    focusable: boolean;
    tabIndex?: number;
    aria: Record<string, string>;
    semanticElement:
      | "button"
      | "link"
      | "input"
      | "select"
      | "textarea"
      | "table_cell"
      | "table_row"
      | "heading"
      | "image"
      | "text"
      | "generic";
  };
  interactions: {
    clickable: boolean;
    href?: string;
    cursor: string;
    hasInlineHandler: boolean;
    hasPointerCursor: boolean;
    hasKeyboardFocus: boolean;
    possibleEventListeners?: string[];
    matchingPseudoRules?: Array<{
      pseudo: ":hover" | ":focus" | ":active" | ":disabled";
      selectorText: string;
      cssText: string;
      sourceHref?: string;
    }>;
    caveats: string[];
  };
  cssRules: {
    matchedRules: Array<{
      selectorText: string;
      cssText: string;
      sourceHref?: string;
      mediaText?: string;
      specificityEstimate?: string;
    }>;
    inaccessibleStylesheets: string[];
    caveats: string[];
  };
  visual: {
    viewportScreenshotAvailable: boolean;
    targetCropAvailable: boolean;
    cropBounds?: VisualBox;
  };
  workspaceMatches?: {
    likelyComponentFiles: ComponentSourceFileMatch[];
    tokenMatches: ComponentTokenMatch[];
  };
  confidence: {
    dom: "high" | "medium" | "low";
    styles: "high" | "medium" | "low";
    cssRules: "high" | "medium" | "low";
    accessibility: "high" | "medium" | "low";
    interactions: "high" | "medium" | "low";
    componentIdentity: "high" | "medium" | "low";
    tokenMapping: "high" | "medium" | "low";
  };
  caveats: string[];
};

export type VisualSelectionTarget = {
  id: string;
  kind: VisualSelectionTargetKind;
  label: string;
  visibleText: string;
  nearbyText: string;
  htmlSnippet?: string;
  attributes?: Record<string, string>;
  hrefs?: string[];
  imageUrls?: string[];
  priceText?: string;
  boundingBox: VisualBox;
  screenshotCrop?: {
    dataUrl?: string;
    width: number;
    height: number;
  };
  ancestorCandidates?: VisualAncestorCandidate[];
  selectedScope?: VisualSelectedScope;
  pageUrl: string;
  pageTitle: string;
  selectedAt: string;
  confidence: "manual";
};

export type VisualPageContext = {
  tabId?: number;
  windowId?: number;
  url?: string;
  title?: string;
  viewport: {
    width: number;
    height: number;
    devicePixelRatio: number;
  };
};

export type VisualContextPacket = {
  id: string;
  capturedAt: string;
  intent: VisualContextIntent;
  page: VisualPageContext;
  screenshot?: VisualScreenshot;
  selectedElement?: VisualElementSnapshot;
  visualTarget?: VisualSelectionTarget;
  componentInspection?: ComponentInspectionPacket;
  dom?: VisualDomSnapshot;
  references?: UIReference[];
  caveats: string[];
};

export type UIReference = {
  id: string;
  type: "page" | "element" | "image" | "note";
  title: string;
  sourceUrl?: string;
  capturedAt: string;
  thumbnailDataUrl?: string;
  imageWorkspacePath?: string;
  metadataWorkspacePath?: string;
  page?: VisualPageContext;
  selectedElement?: VisualElementSnapshot;
  notes?: string;
  tags?: string[];
};

export type VisualContextRuntimeRequest =
  | {
      type: typeof VISUAL_CONTEXT_MESSAGE_TYPE;
      action: "capture_visual_context";
      intent: VisualContextIntent;
      includeScreenshot?: boolean;
      references?: UIReference[];
    }
  | {
      type: typeof VISUAL_CONTEXT_MESSAGE_TYPE;
      action: "select_visual_element";
      intent: VisualContextIntent;
      includeScreenshot?: boolean;
      timeoutMs?: number;
      references?: UIReference[];
    };

export type VisualContextRuntimeResponse =
  | {
      ok: true;
      packet: VisualContextPacket;
    }
  | {
      ok: false;
      error: string;
    };

export type VisualPromptContext = {
  userRequest: string;
  pageTitle?: string;
  pageUrl?: string;
  activePageText?: string;
  visualTarget?: VisualSelectionTarget;
  componentInspection?: ComponentInspectionPacket;
  intendedScope?: VisualSelectedScope;
  outputDensity: VisualScopeDensity;
  workspace?: {
    connected: boolean;
    rootName?: string;
    likelyRelevantFiles?: ComponentSourceFileMatch[];
    tokenMatches?: ComponentTokenMatch[];
  };
  caveats: string[];
};
