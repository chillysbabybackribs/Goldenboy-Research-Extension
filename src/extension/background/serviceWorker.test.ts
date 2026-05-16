import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ScriptResponseMap = Record<string, unknown[]>;

type ChromeMockControls = {
  scriptCalls: string[];
  createCalls: Array<{ url: string; active: boolean }>;
  updateCalls: Array<{ tabId: number; url: string; active?: boolean }>;
  resetScriptResponses: (responses: ScriptResponseMap) => void;
};

type ChromeMockOptions = {
  executeInjectedScripts?: string[];
};

function createMockTab(overrides: Partial<chrome.tabs.Tab>): chrome.tabs.Tab {
  return {
    active: false,
    audible: false,
    autoDiscardable: true,
    discarded: false,
    favIconUrl: "",
    frozen: false,
    groupId: -1,
    height: 900,
    highlighted: false,
    id: 0,
    incognito: false,
    index: 0,
    mutedInfo: { muted: false },
    pinned: false,
    selected: false,
    status: "complete",
    title: "",
    url: "",
    width: 1440,
    windowId: 1,
    ...overrides
  } as chrome.tabs.Tab;
}

function installChromeMock(initialResponses: ScriptResponseMap = {}, options: ChromeMockOptions = {}): ChromeMockControls {
  const tabs = new Map<number, chrome.tabs.Tab>([
    [1, createMockTab({ id: 1, active: true, url: "https://active.example/", title: "Active" })],
    [2, createMockTab({ id: 2, active: true, url: "https://existing.example/", title: "Existing" })]
  ]);
  const onUpdatedListeners = new Set<(tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => void>();
  const scriptCalls: string[] = [];
  const createCalls: Array<{ url: string; active: boolean }> = [];
  const updateCalls: Array<{ tabId: number; url: string; active?: boolean }> = [];
  let nextTabId = 3;
  let scriptResponses: ScriptResponseMap = structuredClone(initialResponses);
  const executeInjectedScripts = new Set(options.executeInjectedScripts ?? []);

  function shiftScriptResult(
    preferredName: string
  ): {
    key: string;
    value: unknown;
  } {
    const preferredQueue = scriptResponses[preferredName] ?? [];
    if (preferredQueue.length > 0) {
      const value = preferredQueue.shift();
      scriptResponses[preferredName] = preferredQueue;
      return { key: preferredName, value };
    }

    if (preferredName === "inspectPageStructure") {
      return {
        key: preferredName,
        value: {
          title: "Mock page",
          url: "https://example.com/mock",
          finalUrl: "https://example.com/mock",
          readyState: "complete",
          textChars: 1200,
          headings: [],
          sectionCandidates: [],
          links: [],
          detectedBlockers: [],
          contentType: "article",
          extractionConfidence: "medium"
        }
      };
    }

    if (preferredName === "extractPageSnapshot") {
      return {
        key: preferredName,
        value: {
          title: "Mock page",
          url: "https://example.com/mock",
          text: "Mock page text with enough detail to satisfy extraction.",
          textChars: 1200,
          pageStructure: {
            title: "Mock page",
            url: "https://example.com/mock",
            finalUrl: "https://example.com/mock",
            readyState: "complete",
            textChars: 1200,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: [],
            contentType: "article",
            extractionConfidence: "medium"
          },
          metadata: {}
        }
      };
    }

    if (preferredName === "extractPageMetadata") {
      return { key: preferredName, value: {} };
    }

    if (preferredName === "extractRelevantSectionsFromPage") {
      return {
        key: preferredName,
        value: {
          title: "Mock page",
          url: "https://example.com/mock",
          text: "",
          textChars: 0,
          matchedSections: [],
          fallbackUsed: true,
          extractionConfidence: "low"
        }
      };
    }

    if (preferredName === "inspectPageTargetCandidates") {
      return {
        key: preferredName,
        value: []
      };
    }

    if (preferredName === "showTargetConfirmationOverlay") {
      return {
        key: preferredName,
        value: { selectedCandidateId: "target-1" }
      };
    }

    if (preferredName === "clearTargetConfirmationOverlay") {
      return {
        key: preferredName,
        value: true
      };
    }

    if (preferredName === "inspectVisualPageSnapshot") {
      return {
        key: preferredName,
        value: {
          title: "Mock visual page",
          url: "https://example.com/mock",
          viewport: {
            width: 1200,
            height: 900,
            devicePixelRatio: 1
          },
          dom: {
            elementCount: 0,
            elements: []
          }
        }
      };
    }

    if (preferredName === "showVisualElementSelectionOverlay") {
      return {
        key: preferredName,
        value: undefined
      };
    }

    return { key: preferredName, value: undefined };
  }

  vi.stubGlobal("chrome", {
    runtime: {
      lastError: undefined,
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() }
    },
    sidePanel: {
      setPanelBehavior: vi.fn().mockResolvedValue(undefined)
    },
    tabs: {
      onUpdated: {
        addListener: vi.fn((listener) => {
          onUpdatedListeners.add(listener);
        }),
        removeListener: vi.fn((listener) => {
          onUpdatedListeners.delete(listener);
        })
      },
      create: vi.fn((createProperties: chrome.tabs.CreateProperties, callback: (tab: chrome.tabs.Tab) => void) => {
        createCalls.push({
          url: String(createProperties.url),
          active: createProperties.active ?? true
        });
        const tab = createMockTab({
          id: nextTabId++,
          active: createProperties.active ?? true,
          status: "complete",
          url: createProperties.url,
          title: createProperties.url
        });
        tabs.set(tab.id as number, tab);
        callback(tab);
      }),
      update: vi.fn(
        (tabId: number, updateProperties: chrome.tabs.UpdateProperties, callback: (tab?: chrome.tabs.Tab) => void) => {
          const current = tabs.get(tabId) ?? createMockTab({ id: tabId });
          const tab = createMockTab({
            ...current,
            active: updateProperties.active ?? current.active ?? false,
            status: "complete",
            url: updateProperties.url ?? current.url,
            title: updateProperties.url ?? current.title
          });
          updateCalls.push({ tabId, url: tab.url ?? "", active: updateProperties.active });
          tabs.set(tabId, tab);
          callback(tab);
          onUpdatedListeners.forEach((listener) => listener(tabId, { status: "complete" }));
        }
      ),
      get: vi.fn((tabId: number, callback: (tab?: chrome.tabs.Tab) => void) => {
        callback(tabs.get(tabId));
      }),
      remove: vi.fn((_tabId: number, callback: () => void) => {
        callback();
      }),
      query: vi.fn((_queryInfo: chrome.tabs.QueryInfo, callback: (tabs: chrome.tabs.Tab[]) => void) => {
        callback([tabs.get(1) as chrome.tabs.Tab]);
      })
    },
    scripting: {
      executeScript: vi.fn(
        (
          details: chrome.scripting.ScriptInjection<unknown[], unknown>,
          callback: (results: chrome.scripting.InjectionResult<unknown>[]) => void
        ) => {
          const injectedFunction = "func" in details ? details.func : undefined;
          const funcSource = typeof injectedFunction === "function" ? injectedFunction.toString() : "";
          const funcName =
            typeof injectedFunction === "function" && injectedFunction.name
              ? injectedFunction.name
              : funcSource.includes("document.readyState")
                ? "inspectPageReadiness"
                : funcSource.includes('meta[name="description"]')
                  ? "extractPageText"
                  : funcSource.includes("extractSearchResults")
                    ? "extractSearchResults"
                    : funcSource.includes("knowledge-sidebar-visual-overlay")
                      ? "showVisualElementSelectionOverlay"
                      : funcSource.includes("inspectVisualPageSnapshot")
                        ? "inspectVisualPageSnapshot"
                        : "anonymous";
          if (executeInjectedScripts.has(funcName) && typeof injectedFunction === "function") {
            scriptCalls.push(funcName);
            const injectedArgs = "args" in details && Array.isArray(details.args) ? details.args : [];
            Promise.resolve(injectedFunction(...(injectedArgs as unknown[])))
              .then((result) => {
                callback([{ documentId: "mock-document", frameId: 0, result }]);
              })
              .catch(() => {
                callback([{ documentId: "mock-document", frameId: 0, result: undefined }]);
              });
            return;
          }

          const nextResult = shiftScriptResult(funcName);
          scriptCalls.push(nextResult.key);
          callback([{ documentId: "mock-document", frameId: 0, result: nextResult.value }]);
        }
      )
    }
  });

  return {
    scriptCalls,
    createCalls,
    updateCalls,
    resetScriptResponses(responses: ScriptResponseMap) {
      scriptResponses = structuredClone(responses);
    }
  };
}

class OverlayTestNode {}

Object.assign(OverlayTestNode, { TEXT_NODE: 3 });

class OverlayTestEvent {
  defaultPrevented = false;
  propagationStopped = false;
  immediatePropagationStopped = false;
  target?: OverlayTestNode;

  constructor(
    public readonly type: string,
    public readonly key = ""
  ) {}

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }

  stopImmediatePropagation() {
    this.immediatePropagationStopped = true;
    this.stopPropagation();
  }
}

class OverlayTestElement extends OverlayTestNode {
  id = "";
  tabIndex = 0;
  textContent = "";
  className = "";
  parentElement?: OverlayTestElement;
  readonly children: OverlayTestElement[] = [];
  readonly childNodes: OverlayTestNode[] = [];
  readonly style: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Array<(event: OverlayTestEvent) => void>>();
  private rect = { left: 0, top: 0, width: 100, height: 30 };

  constructor(public readonly tagName: string, private readonly owner: OverlayTestDocument) {
    super();
  }

  get innerText(): string {
    return [this.textContent, ...this.children.map((child) => child.innerText)].filter(Boolean).join("\n");
  }

  setRect(rect: { left: number; top: number; width: number; height: number }) {
    this.rect = rect;
  }

  appendChild(child: OverlayTestElement) {
    child.parentElement = this;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  remove() {
    if (!this.parentElement) {
      return;
    }
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) {
      this.parentElement.children.splice(index, 1);
    }
    this.parentElement = undefined;
  }

  contains(node: OverlayTestNode): boolean {
    if (node === this) {
      return true;
    }
    return this.children.some((child) => child.contains(node));
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    }
    if (name === "class") {
      this.className = value;
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  get href() {
    return this.attributes.get("href") ?? "";
  }

  get src() {
    return this.attributes.get("src") ?? "";
  }

  get currentSrc() {
    return this.src;
  }

  get outerHTML() {
    const attrs = Array.from(this.attributes.entries()).map(([name, value]) => ` ${name}="${value}"`).join("");
    return `<${this.tagName.toLowerCase()}${attrs}>${this.innerText}</${this.tagName.toLowerCase()}>`;
  }

  getBoundingClientRect() {
    return {
      ...this.rect,
      x: this.rect.left,
      y: this.rect.top,
      right: this.rect.left + this.rect.width,
      bottom: this.rect.top + this.rect.height
    };
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.matchesOne(part.trim()));
  }

  closest(selector: string): OverlayTestElement | null {
    let current: OverlayTestElement | undefined = this;
    while (current) {
      if (current.matches(selector)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): OverlayTestElement[] {
    return collectOverlayDescendants(this).filter((element) => element.matches(selector));
  }

  querySelector(selector: string): OverlayTestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, listener: (event: OverlayTestEvent) => void) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatchEvent(event: OverlayTestEvent) {
    event.target = event.target ?? this;
    this.owner.dispatchDocumentListeners(event);
    if (!event.propagationStopped) {
      for (const listener of this.listeners.get(event.type) ?? []) {
        listener(event);
        if (event.immediatePropagationStopped) {
          break;
        }
      }
    }
    return !event.defaultPrevented;
  }

  focus() {
    this.owner.activeElement = this;
  }

  private matchesOne(selector: string): boolean {
    const tag = this.tagName.toLowerCase();
    const role = this.getAttribute("role") ?? "";
    const className = this.className.toLowerCase();
    if (!selector) {
      return false;
    }
    if (selector.startsWith("#")) {
      return this.id === selector.slice(1);
    }
    if (selector.startsWith(".")) {
      return this.className.split(/\s+/).includes(selector.slice(1));
    }
    const tagClassMatch = selector.match(/^([a-z][a-z0-9]*)\.([A-Za-z][\w-]+)$/i);
    if (tagClassMatch) {
      return tag === tagClassMatch[1]?.toLowerCase() && this.className.split(/\s+/).includes(tagClassMatch[2] ?? "");
    }
    const attrMatch = selector.match(/^([a-z][a-z0-9]*)?\[([^=\]]+)="([^"]+)"\]$/i);
    if (attrMatch) {
      const selectorTag = attrMatch[1]?.toLowerCase();
      return (!selectorTag || selectorTag === tag) && this.getAttribute(attrMatch[2] ?? "") === attrMatch[3];
    }
    if (selector === tag || (/^[a-z][a-z0-9]*$/i.test(selector) && selector.toLowerCase() === tag)) {
      return true;
    }
    if (selector === "a[href]") {
      return tag === "a" && Boolean(this.href);
    }
    if (selector === "img[src]") {
      return tag === "img" && Boolean(this.src);
    }
    if (selector === "[role='heading']") {
      return role === "heading";
    }
    if (selector === "[role='row']") {
      return role === "row";
    }
    if (selector === "[role='cell']") {
      return role === "cell";
    }
    if (selector === "[role='rowheader']") {
      return role === "rowheader";
    }
    if (selector === "[role='listitem']") {
      return role === "listitem";
    }
    if (selector.includes("class*='")) {
      const match = selector.match(/class\*='([^']+)'/);
      return match ? className.includes(match[1] ?? "") : false;
    }
    if (selector === "h1" || selector === "h2" || selector === "h3" || selector === "h4" || selector === "td" || selector === "th" || selector === "tr" || selector === "article" || selector === "section" || selector === "li" || selector === "img") {
      return selector === tag;
    }
    return false;
  }
}

class OverlayTestDocument {
  title = "Overlay test page";
  readonly documentElement = new OverlayTestElement("html", this);
  readonly body = new OverlayTestElement("body", this);
  activeElement?: OverlayTestElement;
  readonly listeners = new Map<string, Array<(event: OverlayTestEvent) => void>>();

  constructor() {
    this.documentElement.setRect({ left: 0, top: 0, width: 1200, height: 900 });
    this.body.setRect({ left: 0, top: 0, width: 1200, height: 900 });
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string) {
    return new OverlayTestElement(tagName, this);
  }

  getElementById(id: string) {
    return this.find((element) => element.id === id);
  }

  querySelectorAll(selector: string): OverlayTestElement[] {
    return this.body.querySelectorAll(selector);
  }

  querySelector(selector: string): OverlayTestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, listener: (event: OverlayTestEvent) => void) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: OverlayTestEvent) => void) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((candidate) => candidate !== listener)
    );
  }

  listenerCount(type: string) {
    return this.listeners.get(type)?.length ?? 0;
  }

  dispatchDocumentListeners(event: OverlayTestEvent) {
    for (const listener of this.listeners.get(event.type) ?? []) {
      listener(event);
      if (event.propagationStopped || event.immediatePropagationStopped) {
        break;
      }
    }
  }

  find(predicate: (element: OverlayTestElement) => boolean): OverlayTestElement | undefined {
    const visit = (element: OverlayTestElement): OverlayTestElement | undefined => {
      if (predicate(element)) {
        return element;
      }
      for (const child of element.children) {
        const match = visit(child);
        if (match) {
          return match;
        }
      }
      return undefined;
    };

    return visit(this.documentElement);
  }
}

function collectOverlayDescendants(root: OverlayTestElement): OverlayTestElement[] {
  return root.children.flatMap((child) => [child, ...collectOverlayDescendants(child)]);
}

function installOverlayDom() {
  const document = new OverlayTestDocument();
  const windowListeners = new Map<string, Array<(event: OverlayTestEvent) => void>>();
  const window = {
    innerWidth: 1200,
    innerHeight: 900,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener(type: string, listener: (event: OverlayTestEvent) => void) {
      const listeners = windowListeners.get(type) ?? [];
      listeners.push(listener);
      windowListeners.set(type, listeners);
    },
    removeEventListener(type: string, listener: (event: OverlayTestEvent) => void) {
      windowListeners.set(
        type,
        (windowListeners.get(type) ?? []).filter((candidate) => candidate !== listener)
      );
    }
  };
  const underlyingButton = document.createElement("button");
  underlyingButton.id = "underlying-button";
  underlyingButton.setRect({ left: 20, top: 20, width: 120, height: 40 });
  document.body.appendChild(underlyingButton);

  vi.stubGlobal("Node", OverlayTestNode);
  vi.stubGlobal("Element", OverlayTestElement);
  vi.stubGlobal("HTMLElement", OverlayTestElement);
  vi.stubGlobal("HTMLAnchorElement", OverlayTestElement);
  vi.stubGlobal("HTMLImageElement", OverlayTestElement);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("location", { href: "https://example.com/results" });
  vi.stubGlobal("getComputedStyle", (element: OverlayTestElement) => element.style);

  return {
    document,
    window: window as typeof window & { __knowledgeSidebarTargetOverlay?: unknown },
    underlyingButton,
    findOverlay() {
      return document.getElementById("knowledge-sidebar-target-overlay");
    },
    findHighlight() {
      return document.getElementById("knowledge-sidebar-target-hover-highlight");
    },
    findVisualOverlay() {
      return document.getElementById("knowledge-sidebar-visual-overlay");
    },
    findVisualHighlight() {
      return document.getElementById("knowledge-sidebar-visual-highlight");
    },
    dispatchWindowEvent(event: OverlayTestEvent) {
      for (const listener of windowListeners.get(event.type) ?? []) {
        listener(event);
      }
    }
  };
}

function targetConfirmationRequest() {
  return {
    prompt: "Which one?",
    reason: "Multiple candidates.",
    candidates: [
      {
        id: "target-2",
        kind: "product",
        label: "$209.99 - HP 14 inch Intel N150",
        text: "$209.99 HP 14 inch Intel N150",
        price: "$209.99",
        title: "HP 14 inch Intel N150",
        nearbyText: "HP 14 inch Intel N150 $209.99",
        confidence: "high",
        boundingBox: { x: 10, y: 20, width: 240, height: 120 }
      }
    ]
  };
}

function manualTargetRequest() {
  return {
    prompt: "Click the product, price, plan, or row you want me to check. Press Esc to cancel.",
    reason: "Manual selection.",
    candidates: []
  };
}

function appendOverlayElement(
  document: OverlayTestDocument,
  parent: OverlayTestElement,
  tagName: string,
  text: string,
  rect: { left: number; top: number; width: number; height: number },
  attributes: Record<string, string> = {}
) {
  const element = document.createElement(tagName);
  element.textContent = text;
  element.setRect(rect);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  parent.appendChild(element);
  return element;
}

async function selectVisualOverlayTarget(dom: ReturnType<typeof installOverlayDom>, target: OverlayTestElement) {
  installChromeMock({}, { executeInjectedScripts: ["inspectVisualPageSnapshot", "showVisualElementSelectionOverlay"] });
  await import("./serviceWorker");
  const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0];
  const sendResponse = vi.fn();
  registeredListener?.(
    {
      type: "knowledgeSidebar.visualContext",
      action: "select_visual_element",
      intent: "create_implementation_prompt",
      includeScreenshot: false,
      timeoutMs: 10000
    },
    {} as chrome.runtime.MessageSender,
    sendResponse
  );

  await vi.waitFor(() => expect(dom.findVisualOverlay()).toBeTruthy());
  const hover = new OverlayTestEvent("mousemove");
  hover.target = target;
  target.dispatchEvent(hover);

  const click = new OverlayTestEvent("click");
  click.target = target;
  target.dispatchEvent(click);

  await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
  return sendResponse.mock.calls[0]?.[0];
}

class CandidateTestNode {
  static readonly TEXT_NODE = 3;
  readonly nodeType: number = 1;
  textContent = "";
}

class CandidateTestTextNode extends CandidateTestNode {
  override readonly nodeType: number = CandidateTestNode.TEXT_NODE;

  constructor(text: string) {
    super();
    this.textContent = text;
  }
}

type CandidateRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

class CandidateTestElement extends CandidateTestNode {
  id = "";
  className = "";
  parentElement: CandidateTestElement | null = null;
  readonly children: CandidateTestElement[] = [];
  readonly childNodes: CandidateTestNode[] = [];
  readonly attributes = new Map<string, string>();
  style = {
    display: "block",
    visibility: "visible",
    opacity: "1"
  };

  constructor(
    public readonly tagName: string,
    private ownText: string,
    private rect: CandidateRect
  ) {
    super();
    this.tagName = tagName.toUpperCase();
    if (ownText) {
      this.childNodes.push(new CandidateTestTextNode(ownText));
    }
  }

  get innerText(): string {
    return [this.ownText, ...this.children.map((child) => child.innerText)].filter(Boolean).join("\n");
  }

  // @ts-expect-error Test DOM shim intentionally models Element textContent as an accessor.
  override get textContent() {
    return this.innerText;
  }

  override set textContent(value: string) {
    this.ownText = value;
    this.childNodes.splice(0, this.childNodes.length, new CandidateTestTextNode(value));
  }

  get href() {
    return this.attributes.get("href") ?? "";
  }

  appendChild(child: CandidateTestElement) {
    child.parentElement = this;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    if (name === "id") {
      this.id = value;
    }
    if (name === "class") {
      this.className = value;
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(node: CandidateTestNode): boolean {
    if (node === this) {
      return true;
    }
    return this.children.some((child) => child.contains(node));
  }

  getBoundingClientRect() {
    return {
      ...this.rect,
      x: this.rect.left,
      y: this.rect.top,
      right: this.rect.left + this.rect.width,
      bottom: this.rect.top + this.rect.height
    };
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => matchesCandidateSelector(this, part.trim()));
  }

  closest(selector: string): CandidateTestElement | null {
    let current: CandidateTestElement | null = this;
    while (current) {
      if (current.matches(selector)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): CandidateTestElement[] {
    const descendants = collectCandidateDescendants(this);
    if (selector.trim() === "body *") {
      return descendants;
    }
    return descendants.filter((element) => element.matches(selector));
  }

  querySelector(selector: string): CandidateTestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class CandidateTestDocument {
  title = "Test page";
  readyState = "complete";
  readonly documentElement = new CandidateTestElement("html", "", { left: 0, top: 0, width: 1200, height: 900 });
  readonly body = new CandidateTestElement("body", "", { left: 0, top: 0, width: 1200, height: 900 });

  constructor() {
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string, text = "", rect: CandidateRect = { left: 0, top: 0, width: 10, height: 10 }) {
    return new CandidateTestElement(tagName, text, rect);
  }

  querySelectorAll(selector: string): CandidateTestElement[] {
    return this.body.querySelectorAll(selector);
  }

  querySelector(selector: string): CandidateTestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  elementFromPoint(x: number, y: number): CandidateTestElement | null {
    return [this.body, ...collectCandidateDescendants(this.body)]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      })
      .at(-1) ?? null;
  }
}

function collectCandidateDescendants(root: CandidateTestElement): CandidateTestElement[] {
  return root.children.flatMap((child) => [child, ...collectCandidateDescendants(child)]);
}

function matchesCandidateSelector(element: CandidateTestElement, selector: string): boolean {
  const tag = element.tagName.toLowerCase();
  const role = element.getAttribute("role") ?? "";
  const className = String(element.className).toLowerCase();
  const testId = element.getAttribute("data-testid")?.toLowerCase() ?? "";
  const ariaLabel = element.getAttribute("aria-label")?.toLowerCase() ?? "";

  if (!selector) {
    return false;
  }
  if (selector === "*" || selector === tag) {
    return true;
  }
  if (/^[a-z][a-z0-9]*$/i.test(selector)) {
    return selector.toLowerCase() === tag;
  }
  if (selector === "a[href]") {
    return tag === "a" && Boolean(element.getAttribute("href"));
  }
  if (selector === "[role='listitem']") {
    return role === "listitem";
  }
  if (selector === "[role='row']") {
    return role === "row";
  }
  if (selector === "[role='heading']") {
    return role === "heading";
  }
  if (selector === "[role='cell']") {
    return role === "cell";
  }
  if (selector === "[role='rowheader']") {
    return role === "rowheader";
  }
  if (/^h[1-6]$/i.test(selector)) {
    return selector.toLowerCase() === tag;
  }
  if (selector === "td" || selector === "th" || selector === "tr" || selector === "li" || selector === "article" || selector === "img" || selector === "picture") {
    return selector === tag;
  }
  if (selector.includes("data-testid*='product'")) {
    return testId.includes("product");
  }
  if (selector.includes("data-testid*='card'")) {
    return testId.includes("card");
  }
  if (selector.includes("class*='product'")) {
    return className.includes("product");
  }
  if (selector.includes("class*='card'")) {
    return className.includes("card");
  }
  if (selector.includes("class*='plan'")) {
    return className.includes("plan");
  }
  if (selector.includes("class*='pricing'")) {
    return className.includes("pricing");
  }
  if (selector.includes("class*='listing'")) {
    return className.includes("listing");
  }
  if (selector.includes("class*='rating'")) {
    return className.includes("rating");
  }
  if (selector.includes("class*='review'")) {
    return className.includes("review");
  }
  if (selector.includes("aria-label*='rating'")) {
    return ariaLabel.includes("rating");
  }
  return false;
}

function appendCandidateElement(
  parent: CandidateTestElement,
  tagName: string,
  text: string,
  rect: CandidateRect,
  attributes: Record<string, string> = {}
) {
  const element = new CandidateTestElement(tagName, text, rect);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  parent.appendChild(element);
  return element;
}

function installCandidateDom() {
  const document = new CandidateTestDocument();
  const window = {
    innerWidth: 1200,
    innerHeight: 900
  };

  vi.stubGlobal("Node", CandidateTestNode);
  vi.stubGlobal("Element", CandidateTestElement);
  vi.stubGlobal("HTMLElement", CandidateTestElement);
  vi.stubGlobal("HTMLAnchorElement", CandidateTestElement);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("location", { href: "https://example.com/results" });
  vi.stubGlobal("getComputedStyle", (element: CandidateTestElement) => element.style);

  return document;
}

describe("service worker browser tools", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns readiness metadata for browser_wait_for_page_ready", async () => {
    installChromeMock({
      inspectPageReadiness: [
        {
          title: "Loaded page",
          url: "https://example.com/article",
          readyState: "complete",
          textChars: 900,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Loaded page",
          url: "https://example.com/article",
          readyState: "complete",
          textChars: 900,
          hasText: true,
          meetsMinText: true
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "wait-1",
      name: "browser_wait_for_page_ready",
      input: {
        tabId: 1,
        timeoutMs: 5000,
        minTextChars: 300,
        stableMs: 200
      }
    });

    expect(evidence.ok).toBe(true);
    expect(evidence.tabId).toBe(1);
    expect(evidence.url).toBe("https://example.com/article");
    expect(evidence.readyState).toBe("complete");
    expect(evidence.textChars).toBe(900);
    expect(typeof evidence.waitedMs).toBe("number");
  });

  it("inspects visible target candidates outside the BrowserToolPlan schema", async () => {
    const chromeMock = installChromeMock({
      inspectPageTargetCandidates: [
        [
          {
            id: "target-1",
            kind: "product",
            label: "$197.00 - Lenovo IdeaPad Slim 3 Chromebook",
            text: "$197.00 Lenovo IdeaPad Slim 3 Chromebook",
            price: "$197.00",
            title: "Lenovo IdeaPad Slim 3 Chromebook",
            nearbyText: "Lenovo IdeaPad Slim 3 Chromebook $197.00",
            confidence: "high",
            boundingBox: { x: 10, y: 20, width: 240, height: 120 }
          }
        ]
      ]
    });
    const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0] ?? listener;
    const sendResponse = vi.fn();

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "inspect_active_page_targets"
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalled();
    });

    expect(chromeMock.scriptCalls).toContain("inspectPageTargetCandidates");
    expect(sendResponse).toHaveBeenCalledWith({
      ok: true,
      candidates: [
        expect.objectContaining({
          id: "target-1",
          price: "$197.00"
        })
      ]
    });
  });

  it("detects high-quality product, pricing, listing, and table targets while filtering weak prices", async () => {
    const document = installCandidateDom();
    const shoppingCard = appendCandidateElement(document.body, "article", "", { left: 20, top: 20, width: 300, height: 180 }, { class: "product-card" });
    appendCandidateElement(shoppingCard, "span", "Sponsored", { left: 30, top: 28, width: 90, height: 18 });
    appendCandidateElement(shoppingCard, "a", "Lenovo IdeaPad Slim 3 Chromebook", { left: 30, top: 52, width: 230, height: 36 }, { href: "https://store.example/lenovo" });
    appendCandidateElement(shoppingCard, "span", "Save $50", { left: 30, top: 92, width: 80, height: 20 });
    appendCandidateElement(shoppingCard, "span", "$197.00", { left: 30, top: 118, width: 90, height: 24 });

    const pricingCard = appendCandidateElement(document.body, "section", "", { left: 350, top: 20, width: 260, height: 220 }, { class: "pricing-card" });
    appendCandidateElement(pricingCard, "h3", "Pro", { left: 370, top: 40, width: 80, height: 28 });
    appendCandidateElement(pricingCard, "span", "$29/mo", { left: 370, top: 86, width: 90, height: 28 });
    appendCandidateElement(pricingCard, "button", "Choose plan", { left: 370, top: 140, width: 120, height: 32 });

    const listing = appendCandidateElement(document.body, "li", "", { left: 20, top: 250, width: 330, height: 170 }, { class: "listing-card" });
    appendCandidateElement(listing, "a", "Acer Aspire Go 15 Laptop", { left: 40, top: 270, width: 220, height: 36 }, { href: "https://store.example/acer" });
    appendCandidateElement(listing, "span", "$199.00", { left: 40, top: 320, width: 90, height: 22 });
    appendCandidateElement(listing, "span", "$199.00", { left: 45, top: 346, width: 90, height: 22 });

    const table = appendCandidateElement(document.body, "table", "", { left: 20, top: 460, width: 1120, height: 140 });
    const row = appendCandidateElement(table, "tr", "", { left: 20, top: 480, width: 1100, height: 52 });
    appendCandidateElement(row, "td", "Annual license", { left: 30, top: 488, width: 300, height: 28 });
    appendCandidateElement(row, "td", "$249.00", { left: 980, top: 488, width: 90, height: 28 });

    const coveredCard = appendCandidateElement(document.body, "article", "", { left: 650, top: 20, width: 260, height: 170 }, { class: "product-card" });
    appendCandidateElement(coveredCard, "h3", "Covered laptop", { left: 670, top: 44, width: 180, height: 30 });
    appendCandidateElement(coveredCard, "span", "$999.00", { left: 670, top: 92, width: 90, height: 24 });
    appendCandidateElement(document.body, "div", "blocking overlay", { left: 650, top: 20, width: 260, height: 170 });

    const weakCard = appendCandidateElement(document.body, "article", "", { left: 650, top: 250, width: 240, height: 150 }, { class: "product-card" });
    appendCandidateElement(weakCard, "button", "Shop now", { left: 670, top: 270, width: 100, height: 32 });
    appendCandidateElement(weakCard, "span", "$10.00", { left: 670, top: 320, width: 90, height: 22 });

    installChromeMock({}, { executeInjectedScripts: ["inspectPageTargetCandidates"] });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const sendResponse = vi.fn();

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "inspect_active_page_targets"
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );

    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalled();
    });

    const response = sendResponse.mock.calls[0]?.[0] as { ok: true; candidates: Array<{ title?: string; price?: string; kind: string; confidence: string; nearbyText: string }> };
    expect(response.ok).toBe(true);
    expect(response.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Lenovo IdeaPad Slim 3 Chromebook",
          price: "$197.00",
          confidence: "medium"
        }),
        expect.objectContaining({
          title: "Pro",
          price: "$29/mo",
          kind: "pricing_plan",
          confidence: "high"
        }),
        expect.objectContaining({
          title: "Acer Aspire Go 15 Laptop",
          price: "$199.00"
        }),
        expect.objectContaining({
          title: "Annual license",
          price: "$249.00",
          kind: "table_row"
        })
      ])
    );
    expect(response.candidates.filter((candidate) => candidate.title === "Acer Aspire Go 15 Laptop")).toHaveLength(1);
    expect(response.candidates.some((candidate) => candidate.price === "$50")).toBe(false);
    expect(response.candidates.some((candidate) => candidate.title === "Covered laptop")).toBe(false);
    expect(response.candidates.some((candidate) => candidate.title === "Shop now")).toBe(false);
    expect(response.candidates.find((candidate) => candidate.title === "Lenovo IdeaPad Slim 3 Chromebook")?.nearbyText).toContain("Sponsored");
  });

  it("shows a read-only target overlay and returns the selected candidate id", async () => {
    const chromeMock = installChromeMock({
      showTargetConfirmationOverlay: [{ selectedCandidateId: "target-2" }]
    });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const sendResponse = vi.fn();

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "confirm_active_page_target",
        request: {
          prompt: "Which one?",
          reason: "Multiple candidates.",
          candidates: [
            {
              id: "target-2",
              kind: "product",
              label: "$209.99 - HP 14 inch Intel N150",
              text: "$209.99 HP 14 inch Intel N150",
              price: "$209.99",
              title: "HP 14 inch Intel N150",
              nearbyText: "HP 14 inch Intel N150 $209.99",
              confidence: "high",
              boundingBox: { x: 10, y: 20, width: 240, height: 120 }
            }
          ]
        }
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalled();
    });

    expect(chromeMock.scriptCalls).toContain("showTargetConfirmationOverlay");
    expect(sendResponse).toHaveBeenCalledWith({
      ok: true,
      selectedCandidateId: "target-2",
      cancelled: undefined
    });
  });

  it("clears a pending target overlay, removes listeners, and resolves cancellation safely", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay", "clearTargetConfirmationOverlay"] });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const confirmResponse = vi.fn();
    const clearResponse = vi.fn();
    let underlyingClicks = 0;
    dom.underlyingButton.addEventListener("click", () => {
      underlyingClicks += 1;
    });

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "confirm_active_page_target",
        request: targetConfirmationRequest(),
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      confirmResponse
    );

    await vi.waitFor(() => {
      expect(dom.findOverlay()).toBeTruthy();
    });
    expect(dom.document.activeElement).toBe(dom.findOverlay());
    expect(dom.findOverlay()?.children).toHaveLength(0);
    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("click"));
    expect(underlyingClicks).toBe(0);

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "clear_target_overlay"
      },
      {} as chrome.runtime.MessageSender,
      clearResponse
    );

    await vi.waitFor(() => {
      expect(confirmResponse).toHaveBeenCalledWith({
        ok: true,
        selectedCandidateId: undefined,
        cancelled: true
      });
      expect(clearResponse).toHaveBeenCalledWith({ ok: true });
    });

    expect(dom.findOverlay()).toBeUndefined();
    expect(dom.window.__knowledgeSidebarTargetOverlay).toBeUndefined();
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);

    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("click"));
    expect(underlyingClicks).toBe(1);
  });

  it("cancels on Escape and suppresses Enter and Space from underlying page controls", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay"] });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const sendResponse = vi.fn();
    let underlyingKeydowns = 0;
    dom.underlyingButton.addEventListener("keydown", () => {
      underlyingKeydowns += 1;
    });

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "confirm_active_page_target",
        request: targetConfirmationRequest(),
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );

    await vi.waitFor(() => {
      expect(dom.findOverlay()).toBeTruthy();
    });
    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("keydown", "Enter"));
    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("keydown", " "));
    expect(underlyingKeydowns).toBe(0);

    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("keydown", "Escape"));
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        ok: true,
        selectedCandidateId: undefined,
        cancelled: true
      });
    });

    expect(dom.document.listenerCount("keydown")).toBe(0);
    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("keydown", "Enter"));
    expect(underlyingKeydowns).toBe(1);
  });

  it("manually highlights a parent product card, returns selected target data, and does not click the page", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay", "clearTargetConfirmationOverlay"] });
    const card = appendOverlayElement(dom.document, dom.document.body, "article", "", { left: 40, top: 80, width: 320, height: 180 }, { class: "product-card" });
    appendOverlayElement(dom.document, card, "a", "Lenovo IdeaPad Slim 3 Chromebook", { left: 60, top: 100, width: 230, height: 36 }, { href: "https://store.example/lenovo" });
    const price = appendOverlayElement(dom.document, card, "span", "$197.00", { left: 60, top: 150, width: 90, height: 24 });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const confirmResponse = vi.fn();
    const clearResponseOne = vi.fn();
    const clearResponseTwo = vi.fn();
    let underlyingClicks = 0;
    price.addEventListener("click", () => {
      underlyingClicks += 1;
    });

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "confirm_active_page_target",
        request: manualTargetRequest(),
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      confirmResponse
    );

    await vi.waitFor(() => {
      expect(dom.findHighlight()).toBeTruthy();
    });
    const hover = new OverlayTestEvent("mousemove");
    hover.target = price;
    price.dispatchEvent(hover);

    const highlight = dom.findHighlight();
    expect(highlight?.style.display).toBe("block");
    expect(highlight?.style.left).toBe("40px");
    expect(highlight?.style.top).toBe("80px");
    expect(highlight?.style.width).toBe("320px");

    const click = new OverlayTestEvent("click");
    click.target = price;
    price.dispatchEvent(click);

    await vi.waitFor(() => {
      expect(confirmResponse).toHaveBeenCalled();
    });

    const response = confirmResponse.mock.calls[0]?.[0] as { ok: true; selectedTarget: { title?: string; price?: string; url?: string; nearbyText: string; boundingBox: { x: number; y: number; width: number } } };
    expect(response.selectedTarget).toEqual(expect.objectContaining({
      title: "Lenovo IdeaPad Slim 3 Chromebook",
      price: "$197.00",
      url: "https://store.example/lenovo",
      boundingBox: expect.objectContaining({ x: 40, y: 80, width: 320 })
    }));
    expect(response.selectedTarget.nearbyText).toContain("Lenovo IdeaPad Slim 3 Chromebook");
    expect(underlyingClicks).toBe(0);
    expect(dom.findOverlay()).toBeUndefined();
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);

    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "clear_target_overlay"
      },
      {} as chrome.runtime.MessageSender,
      clearResponseOne
    );
    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "clear_target_overlay"
      },
      {} as chrome.runtime.MessageSender,
      clearResponseTwo
    );

    await vi.waitFor(() => {
      expect(clearResponseOne).toHaveBeenCalledWith({ ok: true });
      expect(clearResponseTwo).toHaveBeenCalledWith({ ok: true });
    });
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);
  });

  it("manually selects SaaS pricing cards, table rows, and generic sections with useful context", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay"] });
    const pricingCard = appendOverlayElement(dom.document, dom.document.body, "section", "", { left: 40, top: 80, width: 260, height: 180 }, { class: "pricing-card" });
    appendOverlayElement(dom.document, pricingCard, "h3", "Pro", { left: 60, top: 100, width: 100, height: 30 });
    const planPrice = appendOverlayElement(dom.document, pricingCard, "span", "$29/mo", { left: 60, top: 150, width: 90, height: 24 });

    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const pricingResponse = vi.fn();
    registeredListener?.(
      {
        type: "knowledgeSidebar.targetConfirmation",
        action: "confirm_active_page_target",
        request: manualTargetRequest(),
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      pricingResponse
    );
    await vi.waitFor(() => expect(dom.findOverlay()).toBeTruthy());
    const pricingHover = new OverlayTestEvent("mousemove");
    pricingHover.target = planPrice;
    planPrice.dispatchEvent(pricingHover);
    const pricingClick = new OverlayTestEvent("click");
    pricingClick.target = planPrice;
    planPrice.dispatchEvent(pricingClick);
    await vi.waitFor(() => expect(pricingResponse).toHaveBeenCalled());
    expect(pricingResponse.mock.calls[0]?.[0].selectedTarget).toEqual(expect.objectContaining({
      kind: "pricing_plan",
      title: "Pro",
      price: "$29/mo"
    }));

    const domTwo = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay"] });
    const row = appendOverlayElement(domTwo.document, domTwo.document.body, "tr", "", { left: 20, top: 240, width: 1100, height: 52 });
    appendOverlayElement(domTwo.document, row, "td", "Annual license", { left: 30, top: 250, width: 250, height: 28 });
    const rowPrice = appendOverlayElement(domTwo.document, row, "td", "$249.00", { left: 980, top: 250, width: 90, height: 28 });
    vi.resetModules();
    await import("./serviceWorker");
    const rowListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0];
    const rowResponse = vi.fn();
    rowListener?.({ type: "knowledgeSidebar.targetConfirmation", action: "confirm_active_page_target", request: manualTargetRequest(), timeoutMs: 10000 }, {} as chrome.runtime.MessageSender, rowResponse);
    await vi.waitFor(() => expect(domTwo.findOverlay()).toBeTruthy());
    const rowHover = new OverlayTestEvent("mousemove");
    rowHover.target = rowPrice;
    rowPrice.dispatchEvent(rowHover);
    const rowClick = new OverlayTestEvent("click");
    rowClick.target = rowPrice;
    rowPrice.dispatchEvent(rowClick);
    await vi.waitFor(() => expect(rowResponse).toHaveBeenCalled());
    expect(rowResponse.mock.calls[0]?.[0].selectedTarget).toEqual(expect.objectContaining({
      kind: "table_row",
      title: "Annual license",
      price: "$249.00"
    }));

    const domThree = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay"] });
    const section = appendOverlayElement(domThree.document, domThree.document.body, "article", "Detailed warranty terms and return policy for this product", { left: 40, top: 360, width: 360, height: 120 });
    vi.resetModules();
    await import("./serviceWorker");
    const sectionListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls.at(-1)?.[0];
    const sectionResponse = vi.fn();
    sectionListener?.({ type: "knowledgeSidebar.targetConfirmation", action: "confirm_active_page_target", request: manualTargetRequest(), timeoutMs: 10000 }, {} as chrome.runtime.MessageSender, sectionResponse);
    await vi.waitFor(() => expect(domThree.findOverlay()).toBeTruthy());
    const sectionHover = new OverlayTestEvent("mousemove");
    sectionHover.target = section;
    section.dispatchEvent(sectionHover);
    const sectionClick = new OverlayTestEvent("click");
    sectionClick.target = section;
    section.dispatchEvent(sectionClick);
    await vi.waitFor(() => expect(sectionResponse).toHaveBeenCalled());
    expect(sectionResponse.mock.calls[0]?.[0].selectedTarget).toEqual(expect.objectContaining({
      kind: "section",
      nearbyText: expect.stringContaining("Detailed warranty terms")
    }));
  });

  it("repositions the manual hover highlight on scroll", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["showTargetConfirmationOverlay"] });
    const card = appendOverlayElement(dom.document, dom.document.body, "article", "", { left: 40, top: 300, width: 300, height: 140 }, { class: "product-card" });
    const price = appendOverlayElement(dom.document, card, "span", "$88.00", { left: 60, top: 340, width: 90, height: 24 });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    registeredListener?.({ type: "knowledgeSidebar.targetConfirmation", action: "confirm_active_page_target", request: manualTargetRequest(), timeoutMs: 10000 }, {} as chrome.runtime.MessageSender, vi.fn());
    await vi.waitFor(() => expect(dom.findOverlay()).toBeTruthy());
    const hover = new OverlayTestEvent("mousemove");
    hover.target = price;
    price.dispatchEvent(hover);
    expect(dom.findHighlight()?.style.top).toBe("300px");

    card.setRect({ left: 40, top: 180, width: 300, height: 140 });
    price.setRect({ left: 60, top: 220, width: 90, height: 24 });
    dom.document.dispatchDocumentListeners(new OverlayTestEvent("scroll"));
    expect(dom.findHighlight()?.style.top).toBe("180px");
  });

  it("returns a generalized visual selection target and prevents the underlying click", async () => {
    const dom = installOverlayDom();
    const card = appendOverlayElement(dom.document, dom.document.body, "section", "Pro plan $29/mo Choose plan", { left: 50, top: 90, width: 280, height: 180 }, { class: "pricing-card", "data-testid": "plan-card" });
    appendOverlayElement(dom.document, card, "a", "Plan details", { left: 70, top: 120, width: 120, height: 28 }, { href: "https://example.com/pro" });
    const button = appendOverlayElement(dom.document, card, "button", "Choose plan", { left: 70, top: 190, width: 130, height: 36 });
    button.style.display = "inline-flex";
    button.style.cursor = "pointer";
    button.style.backgroundColor = "rgb(16, 185, 129)";
    button.style.color = "rgb(255, 255, 255)";
    let underlyingClicks = 0;
    button.addEventListener("click", () => {
      underlyingClicks += 1;
    });

    installChromeMock({}, { executeInjectedScripts: ["inspectVisualPageSnapshot", "showVisualElementSelectionOverlay"] });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const sendResponse = vi.fn();
    registeredListener?.(
      {
        type: "knowledgeSidebar.visualContext",
        action: "select_visual_element",
        intent: "create_implementation_prompt",
        includeScreenshot: false,
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );

    await vi.waitFor(() => expect(dom.findVisualOverlay()).toBeTruthy());
    const hover = new OverlayTestEvent("mousemove");
    hover.target = button;
    button.dispatchEvent(hover);
    expect(dom.findVisualHighlight()?.style.display).toBe("block");

    const click = new OverlayTestEvent("click");
    click.target = button;
    button.dispatchEvent(click);

    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
    const response = sendResponse.mock.calls[0]?.[0];
    expect(response).toMatchObject({
      ok: true,
      packet: {
        visualTarget: {
          confidence: "manual",
          kind: "button",
          pageUrl: "https://example.com/results",
          pageTitle: "Overlay test page",
          boundingBox: { x: 70, y: 190, width: 130, height: 36 },
          selectedScope: {
            source: "exact",
            kind: "button",
            density: "compact"
          }
        }
      }
    });
    expect(response.packet.visualTarget.visibleText).toContain("Choose plan");
    expect(response.packet.visualTarget.ancestorCandidates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: "pricing_plan",
        boundingBox: { x: 50, y: 90, width: 280, height: 180 },
        selector: "section[data-testid=\"plan-card\"]"
      })
    ]));
    expect(response.packet.componentInspection).toMatchObject({
      selectedScope: "exact_element",
      exactElement: {
        tagName: "button",
        text: "Choose plan",
        classList: []
      },
      computedStyles: {
        target: {
          display: "inline-flex",
          cursor: "pointer",
          background: {
            color: "rgb(16, 185, 129)"
          },
          typography: {
            color: "rgb(255, 255, 255)"
          }
        }
      },
      accessibility: {
        semanticElement: "button",
        focusable: true
      },
      interactions: {
        clickable: true,
        hasPointerCursor: true
      }
    });
    expect(response.packet.componentInspection.ancestorGraph).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "card", tagName: "section" })
    ]));
    expect(underlyingClicks).toBe(0);
    expect(dom.findVisualOverlay()).toBeUndefined();
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);
  });

  it.each([
    {
      name: "table cell",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const table = appendOverlayElement(dom.document, dom.document.body, "table", "", { left: 30, top: 80, width: 720, height: 240 }, { class: "logs-table" });
        const row = appendOverlayElement(dom.document, table, "tr", "", { left: 30, top: 128, width: 720, height: 44 });
        appendOverlayElement(dom.document, row, "td", "2026-05-15", { left: 48, top: 138, width: 120, height: 24 });
        const target = appendOverlayElement(dom.document, row, "td", "Standard", { left: 200, top: 138, width: 90, height: 24 });
        target.style.display = "table-cell";
        target.style.paddingTop = "6px";
        target.style.paddingRight = "12px";
        target.style.color = "rgb(195, 194, 183)";
        appendOverlayElement(dom.document, row, "td", "Success", { left: 330, top: 138, width: 100, height: 24 });
        return { target, exactKind: "text_block", ancestorKinds: ["table_row", "table"] };
      }
    },
    {
      name: "table row",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const table = appendOverlayElement(dom.document, dom.document.body, "table", "", { left: 30, top: 80, width: 720, height: 240 }, { class: "logs-table" });
        const row = appendOverlayElement(dom.document, table, "tr", "", { left: 30, top: 128, width: 720, height: 44 });
        appendOverlayElement(dom.document, row, "td", "Standard", { left: 200, top: 138, width: 90, height: 24 });
        return { target: row, exactKind: "table_row", ancestorKinds: ["table"] };
      }
    },
    {
      name: "card child text",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const card = appendOverlayElement(dom.document, dom.document.body, "div", "", { left: 60, top: 100, width: 320, height: 180 }, { class: "summary-card" });
        const target = appendOverlayElement(dom.document, card, "span", "Revenue trend", { left: 84, top: 124, width: 130, height: 24 });
        return { target, exactKind: "text_block", ancestorKinds: ["card"] };
      }
    },
    {
      name: "button inside card",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const card = appendOverlayElement(dom.document, dom.document.body, "div", "", { left: 60, top: 100, width: 320, height: 180 }, { class: "summary-card" });
        const target = appendOverlayElement(dom.document, card, "button", "Retry sync", { left: 84, top: 210, width: 120, height: 36 });
        return { target, exactKind: "button", ancestorKinds: ["card"] };
      }
    },
    {
      name: "span inside button",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const card = appendOverlayElement(dom.document, dom.document.body, "div", "", { left: 60, top: 100, width: 320, height: 180 }, { class: "summary-card" });
        const button = appendOverlayElement(dom.document, card, "button", "", { left: 84, top: 210, width: 120, height: 36 });
        const target = appendOverlayElement(dom.document, button, "span", "Retry", { left: 94, top: 218, width: 48, height: 20 });
        return { target, exactKind: "text_block", ancestorKinds: ["card"] };
      }
    },
    {
      name: "image inside section",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const section = appendOverlayElement(dom.document, dom.document.body, "section", "Hero reference", { left: 40, top: 80, width: 820, height: 360 }, { class: "hero-section" });
        const target = appendOverlayElement(dom.document, section, "img", "", { left: 70, top: 120, width: 420, height: 220 }, { src: "/hero.png", alt: "Dashboard preview" });
        return { target, exactKind: "image", ancestorKinds: ["section"] };
      }
    },
    {
      name: "sparse div layout",
      build(dom: ReturnType<typeof installOverlayDom>) {
        const layout = appendOverlayElement(dom.document, dom.document.body, "div", "", { left: 20, top: 70, width: 920, height: 420 }, { class: "workspace-layout" });
        const target = appendOverlayElement(dom.document, layout, "span", "Empty state", { left: 80, top: 130, width: 110, height: 24 });
        return { target, exactKind: "text_block", ancestorKinds: ["page_area"] };
      }
    }
  ])("captures ancestor scope candidates when selecting $name", async ({ build }) => {
    const dom = installOverlayDom();
    const { target, exactKind, ancestorKinds } = build(dom);
    const response = await selectVisualOverlayTarget(dom, target);

    expect(response).toMatchObject({
      ok: true,
      packet: {
        visualTarget: {
          kind: exactKind,
          boundingBox: {
            x: target.getBoundingClientRect().x,
            y: target.getBoundingClientRect().y,
            width: target.getBoundingClientRect().width,
            height: target.getBoundingClientRect().height
          },
          selectedScope: {
            source: "exact",
            kind: exactKind
          }
        }
      }
    });
    for (const ancestorKind of ancestorKinds) {
      expect(response.packet.visualTarget.ancestorCandidates).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: ancestorKind })
      ]));
    }
    expect(response.packet.componentInspection).toMatchObject({
      target: expect.objectContaining({ kind: exactKind }),
      exactElement: expect.objectContaining({
        tagName: target.tagName.toLowerCase(),
        text: expect.any(String),
        attributes: expect.any(Object),
        childSummary: expect.any(Object)
      }),
      layout: expect.objectContaining({
        boundingBox: expect.objectContaining({
          width: target.getBoundingClientRect().width,
          height: target.getBoundingClientRect().height
        })
      }),
      accessibility: expect.objectContaining({
        semanticElement: expect.any(String)
      }),
      interactions: expect.objectContaining({
        caveats: expect.arrayContaining([expect.stringContaining("event listeners")])
      })
    });
    for (const ancestorKind of ancestorKinds) {
      expect(response.packet.componentInspection.ancestorGraph).toEqual(expect.arrayContaining([
        expect.objectContaining({
          kind: ancestorKind === "table_row" ? "row" : ancestorKind === "page_area" ? "layout" : ancestorKind
        })
      ]));
    }
    expect(dom.findVisualOverlay()).toBeUndefined();
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);
  });

  it("records accessible CSS rules and inaccessible stylesheet caveats during component inspection", async () => {
    const dom = installOverlayDom();
    const target = appendOverlayElement(dom.document, dom.document.body, "span", "Standard", { left: 80, top: 120, width: 90, height: 24 }, { class: "service-tier" });
    target.style.display = "inline";
    Object.defineProperty(dom.document, "styleSheets", {
      value: [
        {
          href: "https://example.com/app.css",
          cssRules: [
            {
              selectorText: ".service-tier",
              cssText: ".service-tier { color: rgb(195, 194, 183); }"
            },
            {
              selectorText: ".service-tier:hover",
              cssText: ".service-tier:hover { color: white; }"
            }
          ]
        },
        {
          href: "https://cdn.example.com/blocked.css",
          get cssRules() {
            throw new Error("SecurityError");
          }
        }
      ],
      configurable: true
    });

    const response = await selectVisualOverlayTarget(dom, target);

    expect(response.packet.componentInspection.cssRules.matchedRules).toEqual(expect.arrayContaining([
      expect.objectContaining({
        selectorText: ".service-tier",
        sourceHref: "https://example.com/app.css"
      })
    ]));
    expect(response.packet.componentInspection.interactions.matchingPseudoRules).toEqual(expect.arrayContaining([
      expect.objectContaining({
        pseudo: ":hover",
        selectorText: ".service-tier:hover"
      })
    ]));
    expect(response.packet.componentInspection.cssRules.inaccessibleStylesheets).toContain("https://cdn.example.com/blocked.css");
    expect(response.packet.componentInspection.caveats.join(" ")).toContain("inaccessible");
  });

  it("cleans up the generalized visual selection overlay on Escape", async () => {
    const dom = installOverlayDom();
    installChromeMock({}, { executeInjectedScripts: ["inspectVisualPageSnapshot", "showVisualElementSelectionOverlay"] });
    await import("./serviceWorker");
    const registeredListener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]?.[0];
    const sendResponse = vi.fn();
    registeredListener?.(
      {
        type: "knowledgeSidebar.visualContext",
        action: "select_visual_element",
        intent: "create_implementation_prompt",
        includeScreenshot: false,
        timeoutMs: 10000
      },
      {} as chrome.runtime.MessageSender,
      sendResponse
    );

    await vi.waitFor(() => expect(dom.findVisualOverlay()).toBeTruthy());
    dom.underlyingButton.dispatchEvent(new OverlayTestEvent("keydown", "Escape"));
    await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());

    expect(sendResponse.mock.calls[0]?.[0].packet.visualTarget).toBeUndefined();
    expect(sendResponse.mock.calls[0]?.[0].packet.caveats).toContain("No selected element was captured.");
    expect(dom.findVisualOverlay()).toBeUndefined();
    expect(dom.document.listenerCount("click")).toBe(0);
    expect(dom.document.listenerCount("keydown")).toBe(0);
  });

  it("waits for page readiness before extracting", async () => {
    const chromeMock = installChromeMock({
      inspectPageReadiness: [
        {
          title: "Ready page",
          url: "https://example.com/ready",
          readyState: "complete",
          textChars: 1200,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Ready page",
          url: "https://example.com/ready",
          readyState: "complete",
          textChars: 1200,
          hasText: true,
          meetsMinText: true
        }
      ],
      extractPageSnapshot: [
        {
          title: "Ready page",
          url: "https://example.com/ready",
          text: "x".repeat(1200),
          textChars: 1200,
          pageStructure: {
            title: "Ready page",
            url: "https://example.com/ready",
            finalUrl: "https://example.com/ready",
            readyState: "complete",
            textChars: 1200,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: [],
            contentType: "article",
            extractionConfidence: "medium"
          },
          metadata: {}
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-1",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 1500 }
    });
    expect(chromeMock.scriptCalls.slice(0, 2)).toEqual([
      "inspectPageReadiness",
      "inspectPageReadiness"
    ]);
    expect(chromeMock.scriptCalls).toEqual(
      expect.arrayContaining([
        "extractPageSnapshot",
        "extractRelevantSectionsFromPage"
      ])
    );
    expect(evidence.ok).toBe(true);
    expect(evidence.textChars).toBe(1200);
  });

  it("does not let a sparse semantic root hide richer loaded body text", async () => {
    const document = installCandidateDom();
    document.title = "Sparse shell article";
    appendCandidateElement(
      document.body,
      "main",
      "Blog loading shell with tiny content",
      { left: 0, top: 0, width: 900, height: 120 }
    );
    const bodyArticleText = [
      "Loaded article opening: security questionnaire automation reduces manual response work. ".repeat(16),
      "Loaded article middle: teams reuse approved answers, evidence, and review workflows. ".repeat(16),
      "Loaded article ending: governance and audit readiness improve when evidence stays current. ".repeat(16)
    ].join(" ");
    appendCandidateElement(
      document.body,
      "div",
      bodyArticleText,
      { left: 0, top: 140, width: 900, height: 4200 }
    );

    installChromeMock(
      {},
      { executeInjectedScripts: ["inspectPageReadiness", "extractPageSnapshot", "extractRelevantSectionsFromPage"] }
    );

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-sparse-shell",
      name: "browser_extract_page",
      input: {
        tabId: 1,
        maxChars: 5000,
        targetTerms: ["summarize this page"]
      }
    });

    expect(evidence.ok).toBe(true);
    expect(evidence.textChars).toBeGreaterThan(bodyArticleText.length);
    expect(evidence.pageStructure?.textChars).toBeGreaterThan(bodyArticleText.length);
    expect(evidence.text).toContain("Loaded article opening");
    expect(evidence.matchedSections?.map((section) => section.text).join("\n")).toContain("Loaded article ending");
    expect(evidence.reason).toBeUndefined();
  });

  it("opens background tabs without stealing focus when requested", async () => {
    const chromeMock = installChromeMock();

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "open-background",
      name: "browser_open_tab",
      input: {
        url: "https://example.com/background",
        active: false
      }
    });

    expect(chromeMock.createCalls).toContainEqual({
      url: "https://example.com/background",
      active: false
    });
    expect(evidence.summary).toMatch(/background browser tab/i);
  });

  it("navigates existing tabs without forcing them active", async () => {
    const chromeMock = installChromeMock();

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "navigate-background",
      name: "browser_navigate_tab",
      input: {
        tabId: 1,
        url: "https://example.com/navigated"
      }
    });

    expect(chromeMock.updateCalls).toContainEqual({
      tabId: 1,
      url: "https://example.com/navigated",
      active: undefined
    });
    expect(evidence.ok).toBe(true);
    expect(evidence.url).toBe("https://example.com/navigated");
  });

  it("honors extract-level readiness overrides for thin but usable pages", async () => {
    const thinReadinessSnapshot = {
      title: "Thin page",
      url: "https://example.com/thin",
      readyState: "complete",
      textChars: 180,
      hasText: true,
      meetsMinText: true
    };

    installChromeMock({
      inspectPageReadiness: Array.from({ length: 6 }, () => ({ ...thinReadinessSnapshot })),
      extractPageSnapshot: [
        {
          title: "Thin page",
          url: "https://example.com/thin",
          text: "Useful text.".repeat(15),
          textChars: 180,
          pageStructure: {
            title: "Thin page",
            url: "https://example.com/thin",
            finalUrl: "https://example.com/thin",
            readyState: "complete",
            textChars: 180,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: [],
            contentType: "article",
            extractionConfidence: "medium"
          },
          metadata: {}
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-thin",
      name: "browser_extract_page",
      input: {
        tabId: 1,
        maxChars: 400,
        readiness: {
          minTextChars: 120,
          timeoutMs: 15000,
          stableMs: 500
        }
      }
    });

    expect(evidence.ok).toBe(true);
    expect(evidence.minTextChars).toBe(120);
    expect(evidence.textChars).toBe(180);
  });

  it("fails fast on removed placeholder pages and skips targeted section extraction", async () => {
    const removedReadinessSnapshot = {
      title: "[Removed by moderator]",
      url: "https://reddit.com/r/example/comments/abc123/removed",
      readyState: "complete",
      textChars: 180,
      hasText: true,
      meetsMinText: false,
      textPreview: "Sorry, this post has been removed by the moderators.",
      detectedBlockers: ["removed_or_deleted"],
      lowValueReason: "Page stabilized on removed or deleted placeholder content."
    };

    const chromeMock = installChromeMock({
      inspectPageReadiness: Array.from({ length: 6 }, () => ({ ...removedReadinessSnapshot })),
      extractPageSnapshot: [
        {
          title: "[Removed by moderator]",
          url: "https://reddit.com/r/example/comments/abc123/removed",
          text: "Sorry, this post has been removed by the moderators.",
          textChars: 54,
          pageStructure: {
            title: "[Removed by moderator]",
            url: "https://reddit.com/r/example/comments/abc123/removed",
            finalUrl: "https://reddit.com/r/example/comments/abc123/removed",
            readyState: "complete",
            textChars: 54,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: ["removed_or_deleted"],
            contentType: "forum",
            extractionConfidence: "low"
          },
          metadata: {}
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-removed",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 600 }
    });

    expect(evidence.ok).toBe(false);
    expect(evidence.reason).toMatch(/removed or deleted placeholder content/i);
    expect(chromeMock.scriptCalls.filter((name) => name === "inspectPageReadiness").length).toBeGreaterThanOrEqual(2);
    expect(chromeMock.scriptCalls).not.toContain("extractRelevantSectionsFromPage");
  });

  it("fails fast on cookie walls with thin visible text", async () => {
    const cookieReadinessSnapshot = {
      title: "Cookie gate",
      url: "https://example.com/cookie-gate",
      readyState: "complete",
      textChars: 160,
      hasText: true,
      meetsMinText: false,
      textPreview: "Accept all cookies to continue reading this page.",
      detectedBlockers: ["cookie_or_consent_wall"]
    };

    const chromeMock = installChromeMock({
      inspectPageReadiness: Array.from({ length: 6 }, () => ({ ...cookieReadinessSnapshot })),
      extractPageSnapshot: [
        {
          title: "Cookie gate",
          url: "https://example.com/cookie-gate",
          text: "Accept all cookies to continue reading this page.",
          textChars: 49,
          pageStructure: {
            title: "Cookie gate",
            url: "https://example.com/cookie-gate",
            finalUrl: "https://example.com/cookie-gate",
            readyState: "complete",
            textChars: 49,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: ["cookie_or_consent_wall"],
            contentType: "marketing",
            extractionConfidence: "low"
          },
          metadata: {}
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-cookie",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 600 }
    });

    expect(evidence.ok).toBe(false);
    expect(evidence.reason).toMatch(/cookie or consent wall/i);
    expect(chromeMock.scriptCalls.filter((name) => name === "inspectPageReadiness").length).toBeGreaterThanOrEqual(2);
    expect(chromeMock.scriptCalls).not.toContain("extractRelevantSectionsFromPage");
  });

  it("adds page structure, metadata, classification, and relevant sections to extraction evidence", async () => {
    installChromeMock({
      inspectPageReadiness: [
        {
          title: "Docs page",
          url: "https://docs.example.com/reference",
          readyState: "complete",
          textChars: 1600,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Docs page",
          url: "https://docs.example.com/reference",
          readyState: "complete",
          textChars: 1600,
          hasText: true,
          meetsMinText: true
        }
      ],
      extractPageSnapshot: [
        {
          title: "Docs page",
          url: "https://docs.example.com/reference",
          textChars: 1600,
          text: "Raw page intro. Structured outputs are supported with documented limitations. ".repeat(12),
          pageStructure: {
            title: "Docs page",
            url: "https://docs.example.com/reference",
            finalUrl: "https://docs.example.com/reference",
            readyState: "complete",
            textChars: 1600,
            headings: [{ level: 1, text: "API reference" }],
            sectionCandidates: [
              {
                index: 0,
                heading: "Structured outputs",
                selectorHint: "section#structured-outputs",
                textChars: 900,
                preview: "Structured output behavior and limitations."
              }
            ],
            links: [{ text: "Pricing", url: "https://docs.example.com/pricing" }],
            detectedBlockers: [],
            contentType: "docs",
            extractionConfidence: "high"
          },
          metadata: {
            canonicalUrl: "https://docs.example.com/reference",
            title: "Docs page",
            description: "Reference docs.",
            publishedDate: "2026-04-10",
            modifiedDate: "2026-04-12",
            author: "Docs Team",
            siteName: "Example Docs",
            ogType: "article"
          }
        }
      ],
      extractRelevantSectionsFromPage: [
        {
          title: "Docs page",
          url: "https://docs.example.com/reference",
          matchedSections: [
            {
              heading: "Structured outputs",
              matchedTerms: ["structured outputs", "limitations"],
              text: "Structured outputs are supported, but schema limitations still apply.",
              textChars: 66
            }
          ],
          fallbackUsed: false,
          extractionConfidence: "high"
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-rich",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 1500, targetTerms: ["structured outputs", "limitations"] }
    });

    expect(evidence.pageStructure?.headings).toEqual([{ level: 1, text: "API reference" }]);
    expect(evidence.metadata?.publishedDate).toBe("2026-04-10");
    expect(evidence.sourceClassification?.sourceType).toBe("official_docs");
    expect(evidence.matchedSections?.[0]?.heading).toBe("Structured outputs");
    expect(evidence.fallbackUsed).toBe(false);
    expect(evidence.contentType).toBe("docs");
    expect(evidence.extractionConfidence).toBe("high");
  });

  it("samples sections across long pages for generic active-page transformations", async () => {
    const document = installCandidateDom();
    document.title = "Long guide";

    const headings = Array.from({ length: 9 }, (_, index) => `Checklist section ${index + 1}`);
    headings.forEach((heading, index) => {
      const section = appendCandidateElement(
        document.body,
        "section",
        "",
        { left: 0, top: index * 600, width: 900, height: 500 }
      );
      appendCandidateElement(section, "h2", heading, { left: 20, top: index * 600 + 20, width: 300, height: 30 });
      appendCandidateElement(
        section,
        "p",
        `Detailed guidance for ${heading}. `.repeat(12),
        { left: 20, top: index * 600 + 70, width: 760, height: 220 }
      );
    });

    installChromeMock(
      {
        inspectPageReadiness: [
          {
            title: "Long guide",
            url: "https://example.com/long-guide",
            readyState: "complete",
            textChars: 4000,
            hasText: true,
            meetsMinText: true
          },
          {
            title: "Long guide",
            url: "https://example.com/long-guide",
            readyState: "complete",
            textChars: 4000,
            hasText: true,
            meetsMinText: true
          }
        ],
        extractPageSnapshot: [
          {
            title: "Long guide",
            url: "https://example.com/long-guide",
            textChars: 4000,
            text: "Long guide snapshot",
            pageStructure: {
              title: "Long guide",
              url: "https://example.com/long-guide",
              finalUrl: "https://example.com/long-guide",
              readyState: "complete",
              textChars: 4000,
              headings: headings.map((text) => ({ level: 2, text })),
              sectionCandidates: [],
              links: [],
              detectedBlockers: [],
              contentType: "article",
              extractionConfidence: "high"
            },
            metadata: {}
          }
        ]
      },
      { executeInjectedScripts: ["extractRelevantSectionsFromPage"] }
    );

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-checklist",
      name: "browser_extract_page",
      input: {
        tabId: 1,
        maxChars: 5000,
        targetTerms: ["turn this page into a checklist"]
      }
    });

    const matchedTexts = evidence.matchedSections?.map((section) => section.text) ?? [];
    expect(evidence.fallbackUsed).toBe(true);
    expect(matchedTexts.length).toBeGreaterThan(3);
    expect(matchedTexts[0]).toContain("Checklist section 1");
    expect(matchedTexts.join("\n")).toContain("Checklist section 6");
    expect(matchedTexts.at(-1)).toContain("Checklist section 9");
  });

  it("treats page-about prompts as generic whole-page overview requests", async () => {
    const document = installCandidateDom();
    document.title = "Long article";

    const headings = Array.from({ length: 9 }, (_, index) => `Article section ${index + 1}`);
    headings.forEach((heading, index) => {
      const section = appendCandidateElement(
        document.body,
        "section",
        "",
        { left: 0, top: index * 600, width: 900, height: 500 }
      );
      appendCandidateElement(section, "h2", heading, { left: 20, top: index * 600 + 20, width: 300, height: 30 });
      appendCandidateElement(
        section,
        "p",
        `Detailed article context for ${heading}. `.repeat(12),
        { left: 20, top: index * 600 + 70, width: 760, height: 220 }
      );
    });

    installChromeMock(
      {
        inspectPageReadiness: [
          {
            title: "Long article",
            url: "https://example.com/long-article",
            readyState: "complete",
            textChars: 4000,
            hasText: true,
            meetsMinText: true
          },
          {
            title: "Long article",
            url: "https://example.com/long-article",
            readyState: "complete",
            textChars: 4000,
            hasText: true,
            meetsMinText: true
          }
        ],
        extractPageSnapshot: [
          {
            title: "Long article",
            url: "https://example.com/long-article",
            textChars: 4000,
            text: "Long article snapshot",
            pageStructure: {
              title: "Long article",
              url: "https://example.com/long-article",
              finalUrl: "https://example.com/long-article",
              readyState: "complete",
              textChars: 4000,
              headings: headings.map((text) => ({ level: 2, text })),
              sectionCandidates: [],
              links: [],
              detectedBlockers: [],
              contentType: "article",
              extractionConfidence: "high"
            },
            metadata: {}
          }
        ]
      },
      { executeInjectedScripts: ["extractRelevantSectionsFromPage"] }
    );

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-overview",
      name: "browser_extract_page",
      input: {
        tabId: 1,
        maxChars: 5000,
        targetTerms: ["what is this page about?"]
      }
    });

    const matchedTexts = evidence.matchedSections?.map((section) => section.text) ?? [];
    expect(evidence.fallbackUsed).toBe(true);
    expect(matchedTexts.length).toBeGreaterThan(3);
    expect(matchedTexts[0]).toContain("Article section 1");
    expect(matchedTexts.join("\n")).toContain("Article section 6");
    expect(matchedTexts.at(-1)).toContain("Article section 9");
  });

  it("chunks one-piece long article text for generic active-page overview prompts", async () => {
    const document = installCandidateDom();
    document.title = "Single long article";

    const articleText = [
      "Opening marker: the article starts by defining the overall problem. ".repeat(20),
      "Middle marker: the article then explains implementation tradeoffs and process details. ".repeat(20),
      "Late conclusion marker: the article ends with final recommendations and next steps. ".repeat(20)
    ].join(" ");
    appendCandidateElement(
      document.body,
      "article",
      articleText,
      { left: 0, top: 0, width: 900, height: 6400 }
    );

    installChromeMock(
      {
        inspectPageReadiness: [
          {
            title: "Single long article",
            url: "https://example.com/single-long-article",
            readyState: "complete",
            textChars: articleText.length,
            hasText: true,
            meetsMinText: true
          },
          {
            title: "Single long article",
            url: "https://example.com/single-long-article",
            readyState: "complete",
            textChars: articleText.length,
            hasText: true,
            meetsMinText: true
          }
        ],
        extractPageSnapshot: [
          {
            title: "Single long article",
            url: "https://example.com/single-long-article",
            textChars: articleText.length,
            text: "Single long article snapshot",
            pageStructure: {
              title: "Single long article",
              url: "https://example.com/single-long-article",
              finalUrl: "https://example.com/single-long-article",
              readyState: "complete",
              textChars: articleText.length,
              headings: [],
              sectionCandidates: [],
              links: [],
              detectedBlockers: [],
              contentType: "article",
              extractionConfidence: "high"
            },
            metadata: {}
          }
        ]
      },
      { executeInjectedScripts: ["extractRelevantSectionsFromPage"] }
    );

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-long-overview",
      name: "browser_extract_page",
      input: {
        tabId: 1,
        maxChars: 5000,
        targetTerms: ["what is this page about?"]
      }
    });

    const matchedTexts = evidence.matchedSections?.map((section) => section.text).join("\n") ?? "";
    expect(evidence.fallbackUsed).toBe(true);
    expect(evidence.matchedSections?.length).toBeGreaterThan(3);
    expect(matchedTexts).toContain("Opening marker");
    expect(matchedTexts).toContain("Middle marker");
    expect(matchedTexts).toContain("Late conclusion marker");
    expect(evidence.text?.length).toBeLessThan(articleText.length);
  });

  it("propagates blocker and fallback signals when targeted sections do not match", async () => {
    installChromeMock({
      inspectPageReadiness: [
        {
          title: "Login required",
          url: "https://example.com/private",
          readyState: "complete",
          textChars: 700,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Login required",
          url: "https://example.com/private",
          readyState: "complete",
          textChars: 700,
          hasText: true,
          meetsMinText: true
        }
      ],
      extractPageSnapshot: [
        {
          title: "Login required",
          url: "https://example.com/private",
          textChars: 64,
          text: "Sign in to continue. This sparse page has no useful public evidence.",
          pageStructure: {
            title: "Login required",
            url: "https://example.com/private",
            finalUrl: "https://example.com/private",
            readyState: "complete",
            textChars: 700,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: ["login_wall"],
            contentType: "login",
            extractionConfidence: "low"
          },
          metadata: {}
        }
      ],
      extractRelevantSectionsFromPage: [
        {
          title: "Login required",
          url: "https://example.com/private",
          matchedSections: [],
          fallbackUsed: true,
          extractionConfidence: "low"
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-blocked",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 1000, targetTerms: ["pricing"] }
    });

    expect(evidence.ok).toBe(false);
    expect(evidence.contentType).toBe("login");
    expect(evidence.detectedBlockers).toContain("login_wall");
    expect(evidence.fallbackUsed).toBe(true);
    expect(evidence.extractionConfidence).toBe("low");
  });

  it("normalizes tabId 0 to the active tab for extraction and navigation", async () => {
    installChromeMock({
      inspectPageReadiness: [
        {
          title: "Active page",
          url: "https://active.example/",
          readyState: "complete",
          textChars: 1200,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Active page",
          url: "https://active.example/",
          readyState: "complete",
          textChars: 1200,
          hasText: true,
          meetsMinText: true
        }
      ],
      extractPageSnapshot: [
        {
          title: "Active page",
          url: "https://active.example/",
          text: "x".repeat(1200),
          textChars: 1200,
          pageStructure: {
            title: "Active page",
            url: "https://active.example/",
            finalUrl: "https://active.example/",
            readyState: "complete",
            textChars: 1200,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: [],
            contentType: "article",
            extractionConfidence: "medium"
          },
          metadata: {}
        }
      ]
    });

    const chrome = await import("./serviceWorker");

    const extractEvidence = await chrome.executeBrowserTool({
      id: "extract-zero",
      name: "browser_extract_page",
      input: { tabId: 0, maxChars: 1200 }
    });
    const navigateEvidence = await chrome.executeBrowserTool({
      id: "navigate-zero",
      name: "browser_navigate_tab",
      input: { tabId: 0, url: "https://navigate-zero.example/" }
    });

    expect(extractEvidence.tabId).toBe(1);
    expect(navigateEvidence.tabId).toBe(1);
    expect(navigateEvidence.url).toBe("https://navigate-zero.example/");
  });

  it("normalizes tabId 0 to the active tab for close", async () => {
    installChromeMock({});
    const chrome = await import("./serviceWorker");

    const evidence = await chrome.executeBrowserTool({
      id: "close-zero",
      name: "browser_close_tab",
      input: { tabId: 0 }
    });

    expect(evidence.tabId).toBe(1);
    expect(evidence.ok).toBe(true);
  });

  it("reports thin extraction evidence clearly", async () => {
    installChromeMock({
      inspectPageReadiness: [
        {
          title: "Sparse page",
          url: "https://example.com/sparse",
          readyState: "complete",
          textChars: 700,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Sparse page",
          url: "https://example.com/sparse",
          readyState: "complete",
          textChars: 700,
          hasText: true,
          meetsMinText: true
        },
        {
          title: "Sparse page",
          url: "https://example.com/sparse",
          readyState: "complete",
          textChars: 700,
          hasText: true,
          meetsMinText: true
        }
      ],
      extractPageSnapshot: [
        {
          title: "Sparse page",
          url: "https://example.com/sparse",
          text: "tiny",
          textChars: 4,
          pageStructure: {
            title: "Sparse page",
            url: "https://example.com/sparse",
            finalUrl: "https://example.com/sparse",
            readyState: "complete",
            textChars: 700,
            headings: [],
            sectionCandidates: [],
            links: [],
            detectedBlockers: [],
            contentType: "article",
            extractionConfidence: "low"
          },
          metadata: {}
        }
      ]
    });

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "extract-2",
      name: "browser_extract_page",
      input: { tabId: 1, maxChars: 100 }
    });

    expect(evidence.ok).toBe(false);
    expect(evidence.summary).toMatch(/thin or unready evidence/i);
    expect(evidence.reason).toMatch(/below 400 characters/i);
    expect(evidence.text).toBe("tiny");
  });

  it("returns structured hidden search candidates from browser_search", async () => {
    const chromeMock = installChromeMock();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      text: async () => `
        <html>
          <body>
            <a href="/url?q=https%3A%2F%2Fopenai.com%2Fapi%2Fpricing&amp;sa=U">
              <h3>OpenAI API Pricing</h3>
            </a>
            <div class="VwiC3b">Pricing and billing details.</div>
            <a href="https://www.anthropic.com/pricing">
              <h3>Anthropic Pricing</h3>
            </a>
            <span class="aCOpRe">Token prices.</span>
          </body>
        </html>
      `
    }) as Response);
    vi.stubGlobal("fetch", fetchMock);

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "search-1",
      name: "browser_search",
      input: { query: "pricing API" }
    });

    expect(evidence.ok).toBe(true);
    expect(evidence.searchResults).toMatchObject([
      {
        title: "OpenAI API Pricing",
        url: "https://openai.com/api/pricing",
        snippet: "Pricing and billing details.",
        rank: 1,
        domain: "openai.com"
      },
      {
        title: "Anthropic Pricing",
        url: "https://anthropic.com/pricing",
        snippet: "Token prices.",
        rank: 2,
        domain: "anthropic.com"
      }
    ]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("https://www.google.com/search?");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("q=pricing+API");
    expect(chromeMock.createCalls).toEqual([]);
    expect(chromeMock.scriptCalls).toEqual([]);
  });

  it("filters Google Search Help topic links out of structured search candidates", async () => {
    installChromeMock();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => `
        <html>
          <body>
            <a href="https://support.google.com/websearch?topic=337886">
              <span>Google Search Help</span>
            </a>
            <a href="https://support.google.com/websearch/answer/134479?hl=en">
              <h3>Google Search Help result-shaped link</h3>
            </a>
            <a href="/url?q=https%3A%2F%2Fbuffer.com%2Flibrary%2Fyoutube-shorts%2F&amp;sa=U">
              <h3>YouTube Shorts strategy guide</h3>
            </a>
            <a href="https://example.com/not-organic-nav">
              <span>Navigation link without result heading</span>
            </a>
            <div class="VwiC3b">Creator strategy and scheduling advice.</div>
          </body>
        </html>
      `
    }) as Response));

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "search-shorts",
      name: "browser_search",
      input: { query: "YouTube Shorts automation tools grow channel" }
    });

    expect(evidence.searchResults).toMatchObject([
      {
        title: "YouTube Shorts strategy guide",
        url: "https://buffer.com/library/youtube-shorts",
        domain: "buffer.com"
      }
    ]);
    expect(evidence.searchResults?.some((candidate) => candidate.url.includes("support.google.com/websearch"))).toBe(false);
    expect(evidence.searchResults?.some((candidate) => candidate.url.includes("not-organic-nav"))).toBe(false);
  });

  it("uses hidden SERP tab fallback when background search collection finds no candidates", async () => {
    const chromeMock = installChromeMock({
      extractSearchResults: [
        [
          {
            title: "Fallback pricing result",
            url: "https://example.com/pricing",
            snippet: "Pricing collected from rendered search results.",
            rank: 1
          }
        ]
      ]
    });
    vi.stubGlobal("fetch", vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        text: async () => "<html><body><a href='https://support.google.com/websearch'>Google Search Help</a></body></html>"
      } as Response;
    }));

    const { executeBrowserTool } = await import("./serviceWorker");
    const evidence = await executeBrowserTool({
      id: "search-1",
      name: "browser_search",
      input: { query: "pricing API" }
    });

    expect(evidence.ok).toBe(true);
    expect(evidence.searchResults).toMatchObject([
      {
        title: "Fallback pricing result",
        url: "https://example.com/pricing",
        snippet: "Pricing collected from rendered search results.",
        rank: 1,
        domain: "example.com"
      }
    ]);
    expect(evidence.reason).toMatch(/hidden SERP tab fallback/i);
    expect(chromeMock.createCalls).toEqual([
      {
        url: "https://www.google.com/search?q=pricing+API&num=12&hl=en&pws=0",
        active: false
      }
    ]);
    expect(chromeMock.scriptCalls).toEqual(["extractSearchResults"]);
  });
});
