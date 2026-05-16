import { describe, expect, it } from "vitest";
import {
  buildSelectionMemory,
  formatSelectionMemoryLabel,
  resolveSelectionMemoryForPrompt
} from "./selectionMemory";

const memory = buildSelectionMemory({
  selectedAt: 1710000000000,
  fallbackTab: {
    tabId: 1,
    url: "https://shop.example.com/laptop",
    title: "Laptop deal"
  },
  selectedTarget: {
    kind: "product",
    title: "Lenovo IdeaPad Slim 3 Chromebook",
    price: "$197.00",
    text: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage"
  }
});
const now = 1710000000000;

describe("selection memory", () => {
  it("reuses short follow-up prompts about the selected target", () => {
    expect(resolveSelectionMemoryForPrompt("what about reviews?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "reuse"
    });

    expect(resolveSelectionMemoryForPrompt("can I get it cheaper?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "reuse"
    });
  });

  it("does not reuse memory for unrelated prompts", () => {
    expect(resolveSelectionMemoryForPrompt("write a thank you email", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "ignore"
    });
  });

  it("clears memory when the user asks for a new target", () => {
    expect(resolveSelectionMemoryForPrompt("new item, is this a good deal?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "clear"
    });

    expect(resolveSelectionMemoryForPrompt("different one, is this better?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "clear"
    });
  });

  it("clears memory when the active page materially changes", () => {
    expect(resolveSelectionMemoryForPrompt("what about reviews?", memory, {
      tabId: 1,
      url: "https://shop.example.com/other-laptop"
    }, {
      now
    })).toMatchObject({
      status: "clear"
    });
  });

  it("allows URL hash, query order, and tracking-only changes", () => {
    const queryMemory = buildSelectionMemory({
      selectedAt: 1710000000000,
      fallbackTab: {
        tabId: 1,
        url: "https://shop.example.com/laptop?sku=123&utm_source=newsletter&color=blue",
        title: "Laptop deal"
      },
      selectedTarget: memory.selectedTarget
    });

    expect(resolveSelectionMemoryForPrompt("what about reviews?", queryMemory, {
      tabId: 1,
      url: "https://shop.example.com/laptop?color=blue&sku=123#guts"
    }, {
      now
    })).toMatchObject({
      status: "reuse"
    });
  });

  it("clears memory after the session selection is too old", () => {
    expect(resolveSelectionMemoryForPrompt("what about reviews?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now: now + 3 * 60 * 60 * 1000
    })).toMatchObject({
      status: "clear"
    });
  });

  it("does not reuse when the follow-up names a different target", () => {
    expect(resolveSelectionMemoryForPrompt("what about reviews for MacBook Air?", memory, {
      tabId: 1,
      url: "https://shop.example.com/laptop"
    }, {
      now
    })).toMatchObject({
      status: "ignore"
    });
  });

  it("formats a concise reuse label", () => {
    expect(formatSelectionMemoryLabel(memory)).toBe("$197.00 - Lenovo IdeaPad Slim 3 Chromebook");
  });
});
