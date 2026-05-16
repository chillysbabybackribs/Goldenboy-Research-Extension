import { describe, expect, it } from "vitest";
import {
  decideTargetConfirmation,
  isTargetDependentActivePageResearchPrompt,
  resolveTargetConfirmationReply,
  type PageTargetCandidate
} from "./pageTargets";

function candidate(overrides: Partial<PageTargetCandidate>): PageTargetCandidate {
  return {
    id: "target-1",
    kind: "product",
    label: "$197.00 - Lenovo IdeaPad Slim 3 Chromebook",
    text: "$197.00 Lenovo IdeaPad Slim 3 Chromebook",
    price: "$197.00",
    title: "Lenovo IdeaPad Slim 3 Chromebook",
    nearbyText: "Lenovo IdeaPad Slim 3 Chromebook $197.00 4GB RAM 64GB storage",
    confidence: "high",
    boundingBox: {
      x: 10,
      y: 20,
      width: 240,
      height: 120
    },
    ...overrides
  };
}

describe("active page target confirmation", () => {
  it("recognizes target-dependent judgment prompts", () => {
    expect(isTargetDependentActivePageResearchPrompt("is this pricing good?")).toBe(true);
    expect(isTargetDependentActivePageResearchPrompt("is this good pricing?")).toBe(true);
    expect(isTargetDependentActivePageResearchPrompt("is this a good price?")).toBe(true);
    expect(isTargetDependentActivePageResearchPrompt("can I get this cheaper elsewhere?")).toBe(true);
    expect(isTargetDependentActivePageResearchPrompt("summarize this")).toBe(false);
    expect(isTargetDependentActivePageResearchPrompt("what are the best laptops right now?")).toBe(false);
  });

  it("creates a confirmation request for multiple visible price candidates", () => {
    const decision = decideTargetConfirmation("is this pricing good?", [
      candidate({ id: "target-1", price: "$197.00", title: "Lenovo IdeaPad Slim 3 Chromebook" }),
      candidate({
        id: "target-2",
        price: "$209.99",
        title: "HP 14 inch Intel N150",
        label: "$209.99 - HP 14 inch Intel N150",
        boundingBox: { x: 10, y: 180, width: 240, height: 120 }
      })
    ]);

    expect(decision.kind).toBe("confirm");
    if (decision.kind === "confirm") {
      expect(decision.request.prompt).toMatch(/multiple prices\/products/i);
      expect(decision.request.candidates).toHaveLength(2);
      expect(decision.request.guessedCandidateId).toBe("target-1");
    }
  });

  it("asks for explicit confirmation even with one high-confidence target", () => {
    const decision = decideTargetConfirmation("is this a good deal?", [
      candidate({ id: "target-1", price: "$549.99", title: "Lenovo IdeaPad Slim 3 Snapdragon X" })
    ]);

    expect(decision.kind).toBe("confirm");
    if (decision.kind === "confirm") {
      expect(decision.request.candidates).toHaveLength(1);
      expect(decision.request.guessedCandidateId).toBe("target-1");
      expect(decision.request.prompt).toMatch(/select it/i);
    }
  });

  it("falls back safely when no candidates are present", () => {
    expect(decideTargetConfirmation("is this worth it?", []).kind).toBe("none");
  });

  it("does not trigger confirmation for page-only or broad research prompts", () => {
    expect(decideTargetConfirmation("summarize this", [candidate({})]).kind).toBe("skip");
    expect(decideTargetConfirmation("best laptops under $500", [candidate({})]).kind).toBe("skip");
  });

  it("resolves text replies for guessed, price, ordinal, ambiguous, and cancel cases", () => {
    const request = {
      prompt: "Which one?",
      guessedCandidateId: "target-1",
      reason: "Multiple candidates.",
      candidates: [
        candidate({ id: "target-1", price: "$197.00", title: "Lenovo IdeaPad Slim 3 Chromebook" }),
        candidate({
          id: "target-2",
          price: "$209.99",
          title: "HP 14 inch Intel N150",
          label: "$209.99 - HP 14 inch Intel N150",
          boundingBox: { x: 10, y: 180, width: 240, height: 120 }
        })
      ]
    };

    expect(resolveTargetConfirmationReply("yes", request)).toMatchObject({ status: "selected", candidate: { price: "$197.00" } });
    expect(resolveTargetConfirmationReply("the $209.99 one", request)).toMatchObject({ status: "selected", candidate: { price: "$209.99" } });
    expect(resolveTargetConfirmationReply("the second one", request)).toMatchObject({ status: "selected", candidate: { price: "$209.99" } });
    expect(resolveTargetConfirmationReply("the laptop one", request).status).toBe("ambiguous");
    expect(resolveTargetConfirmationReply("cancel", request).status).toBe("cancelled");
  });

  it("uses a free-text target when visual detection produced no candidates", () => {
    const request = {
      prompt: "Which product or price should I check?",
      reason: "No visible target candidates were detected.",
      candidates: []
    };

    expect(resolveTargetConfirmationReply("the $197 Lenovo Chromebook", request)).toMatchObject({
      status: "selected",
      candidate: {
        text: "the $197 Lenovo Chromebook"
      }
    });
    expect(resolveTargetConfirmationReply("yes", request)).toMatchObject({
      status: "ambiguous"
    });
  });
});
