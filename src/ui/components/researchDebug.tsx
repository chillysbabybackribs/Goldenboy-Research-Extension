import type { ReactNode } from "react";
import type { BrowserToolEvidence, BrowserToolPlan } from "../../core/browserTools";
import type { EvidenceGapReport } from "../../core/assistantRuntime/evidenceGapReport";
import type { SynthesisEvidencePacket } from "../../core/assistantRuntime/synthesisEvidence";

export type ResearchDebugSnapshot = {
  status: "completed" | "partial" | "failed";
  intent: string;
  evidenceStatus: string;
  searches: number;
  candidates: number;
  selectedSources: number;
  extracted: number;
  failed: number;
  inputTokensLabel: string;
  outputTokensLabel: string;
  latencyLabel: string;
  warnings: string[];
  sections: Array<{
    title: string;
    summary: string;
    body: ReactNode;
  }>;
};

export type ResearchDebugData = {
  intent?: string;
  plan: BrowserToolPlan;
  secondPassPlan?: BrowserToolPlan;
  gapReport: EvidenceGapReport;
  evidence: BrowserToolEvidence[];
  synthesisEvidencePacket: SynthesisEvidencePacket;
  diagnostics: string;
  totalLatencyMs?: number;
  approxInputTokens?: number;
  approxOutputTokens?: number;
};

export type CompactResearchSource = {
  title: string;
  domain: string;
  sourceType: string;
  date?: string;
  note: string;
};

export function buildCompactResearchSources(packet?: SynthesisEvidencePacket | null): CompactResearchSource[] {
  if (!packet?.extractedSources?.length) {
    return [];
  }

  return packet.extractedSources.map((source) => ({
    title: source.title?.trim() || source.domain || "Untitled source",
    domain: source.domain || inferDomainFromUrl(source.url) || "unknown",
    sourceType: source.sourceType || "unknown",
    date: formatSourceDate(source.publishedDate ?? source.modifiedDate ?? source.retrievedAt),
    note: source.compactNote || source.caveats?.[0] || "Evidence extracted from this page."
  }));
}

export function stripEvidenceSection(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const result: string[] = [];
  let skipping = false;
  let skipLevel = 0;

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const heading = headingMatch[2].toLowerCase();
      if (!skipping && level >= 2 && heading === "evidence used") {
        skipping = true;
        skipLevel = level;
        continue;
      }

      if (skipping && level <= skipLevel) {
        skipping = false;
      }
    }

    if (!skipping) {
      result.push(line);
    }
  }

  return result.join("\n").trim();
}

export function buildResearchDebugSnapshot(data: ResearchDebugData): ResearchDebugSnapshot {
  const packet = data.synthesisEvidencePacket;
  const sourceRows = buildCompactResearchSources(packet);
  const evidenceStatus = data.gapReport.evidenceStatus;
  const status: ResearchDebugSnapshot["status"] =
    evidenceStatus === "failed" ? "failed" : evidenceStatus === "sufficient" ? "completed" : "partial";
  const searches = data.evidence.filter((entry) => entry.toolName === "browser_search").length;
  const candidates = packet.summary.searchCandidateCount;
  const selectedSources = packet.summary.extractedSourceCount;
  const extracted = packet.summary.extractedSourceCount;
  const failed = packet.summary.failedExtractionCount;
  const warnings = buildDebugWarnings(data);

  return {
    status,
    intent: data.intent ?? "unknown",
    evidenceStatus,
    searches,
    candidates,
    selectedSources,
    extracted,
    failed,
    inputTokensLabel: formatApproxTokens(data.approxInputTokens),
    outputTokensLabel: formatApproxTokens(data.approxOutputTokens),
    latencyLabel: formatLatency(data.totalLatencyMs),
    warnings,
    sections: [
      {
        title: "Planning",
        summary: `${data.plan.calls.length} calls${data.plan.reason ? ` · ${compactText(data.plan.reason, 64)}` : ""}`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">
              {data.plan.calls.length === 0 ? "No browser calls were planned." : `First-pass plan: ${data.plan.calls.length} call${data.plan.calls.length === 1 ? "" : "s"}.`}
            </p>
            {data.plan.reason ? <p className="research-debug-line">Reason: {data.plan.reason}</p> : null}
            <p className="research-debug-line">
              Calls: {data.plan.calls.map((call) => call.name).join(", ") || "none"}
            </p>
            {data.secondPassPlan ? (
              <p className="research-debug-line">
                Second pass: {data.secondPassPlan.calls.length} call{data.secondPassPlan.calls.length === 1 ? "" : "s"}
              </p>
            ) : null}
          </div>
        )
      },
      {
        title: "Search",
        summary: `${searches} queries · ${candidates} candidates`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">Search queries: {searches}</p>
            <p className="research-debug-line">Candidates retained: {candidates}</p>
            <p className="research-debug-line">Queries were compacted from existing runtime evidence only.</p>
          </div>
        )
      },
      {
        title: "Candidate selection",
        summary: `${selectedSources} selected sources${sourceRows.length > 0 ? ` · ${sourceRows[0]?.sourceType ?? "mixed"}` : ""}`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">Selected sources: {selectedSources}</p>
            {sourceRows.length > 0 ? (
              <ul className="research-debug-list">
                {sourceRows.slice(0, 4).map((source) => (
                  <li key={`${source.domain}-${source.title}`}>
                    <strong>{source.title}</strong>
                    <span>
                      {source.domain} · {source.sourceType}
                      {source.date ? ` · ${source.date}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="research-debug-line">No extracted sources were available for selection.</p>
            )}
          </div>
        )
      },
      {
        title: "Extraction",
        summary: `${extracted} extracted · ${failed} failed`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">Extracted pages: {extracted}</p>
            <p className="research-debug-line">Failed extractions: {failed}</p>
            {data.gapReport.failedExtractions.length > 0 ? (
              <ul className="research-debug-list">
                {data.gapReport.failedExtractions.slice(0, 3).map((failure, index) => (
                  <li key={`${failure.url ?? failure.reason ?? index}`}>
                    <strong>{failure.domain ?? failure.url ?? "Unknown source"}</strong>
                    <span>{failure.reason ?? failure.stage ?? "Extraction failed."}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )
      },
      {
        title: "Evidence compaction",
        summary: `${formatCompactChars(packet.summary.payloadStats.rawEvidenceChars)} → ${formatCompactChars(packet.summary.payloadStats.compactEvidenceChars)}`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">
              Raw evidence: {formatCompactChars(packet.summary.payloadStats.rawEvidenceChars)}
            </p>
            <p className="research-debug-line">
              Compact packet: {formatCompactChars(packet.summary.payloadStats.compactEvidenceChars)}
            </p>
            <p className="research-debug-line">
              Extracted text: {formatCompactChars(packet.summary.payloadStats.extractedTextChars)}
            </p>
          </div>
        )
      },
    {
      title: "Synthesis",
      summary: `${evidenceStatus} · ${formatApproxTokens(data.approxOutputTokens)} output`,
        body: (
          <div className="research-debug-section__content">
            <p className="research-debug-line">Evidence status: {evidenceStatus}</p>
            <p className="research-debug-line">Approx input tokens: {formatApproxTokens(data.approxInputTokens)}</p>
            <p className="research-debug-line">Approx output tokens: {formatApproxTokens(data.approxOutputTokens)}</p>
            <p className="research-debug-line">Latency: {formatLatency(data.totalLatencyMs)}</p>
          </div>
        )
      },
      {
        title: "Raw details",
        summary: "Plan JSON, packet JSON, and diagnostics",
        body: (
          <div className="research-debug-section__content">
            <pre className="research-debug-pre">{JSON.stringify(data.plan, null, 2)}</pre>
            {data.secondPassPlan ? <pre className="research-debug-pre">{JSON.stringify(data.secondPassPlan, null, 2)}</pre> : null}
            <pre className="research-debug-pre">{JSON.stringify(data.synthesisEvidencePacket, null, 2)}</pre>
            <pre className="research-debug-pre">{JSON.stringify(data.gapReport, null, 2)}</pre>
            <pre className="research-debug-pre">{data.diagnostics}</pre>
          </div>
        )
      }
    ]
  };
}

export function ResearchSourceList({ packet }: { packet?: SynthesisEvidencePacket | null }) {
  const sources = buildCompactResearchSources(packet);
  if (sources.length === 0) {
    return null;
  }

  return (
    <details className="research-source-list">
      <summary>
        <span>Sources used · {sources.length}</span>
        <span className="research-source-list__hint">expand</span>
      </summary>
      <ul className="research-source-list__items">
        {sources.map((source) => (
          <li className="research-source-list__item" key={`${source.domain}-${source.title}`}>
            <div className="research-source-list__title-row">
              <strong>{source.title}</strong>
              <span>{source.domain}</span>
            </div>
            <div className="research-source-list__meta">
              <span>{source.sourceType}</span>
              {source.date ? <span>{source.date}</span> : null}
            </div>
            <p className="research-source-list__note">{source.note}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ResearchDebugPanel({
  data,
  copyState,
  diagnostics,
  onCopyDiagnostics
}: {
  data?: ResearchDebugData | null;
  copyState: "idle" | "copied" | "error";
  diagnostics: string;
  onCopyDiagnostics: () => void;
}) {
  if (!data) {
    return (
      <fieldset className="settings-group diagnostics-group">
        <legend>Extraction diagnostics</legend>
        <p className="diagnostics-help">Run a chat request to populate the compact pipeline summary.</p>
        <div className="diagnostics-empty">No diagnostics captured yet. Run a chat request first.</div>
        <div className="diagnostics-actions">
          <span className="save-status">Waiting for run</span>
          <button type="button" disabled>
            Copy report
          </button>
        </div>
      </fieldset>
    );
  }

  const snapshot = buildResearchDebugSnapshot(data);

  return (
    <fieldset className="settings-group diagnostics-group">
      <legend>Extraction diagnostics</legend>
      <p className="diagnostics-help">
        Compact pipeline view first, with detailed planning, search, extraction, and raw evidence hidden behind
        expandable sections.
      </p>

      <div className="research-debug-summary">
        <div className="research-debug-summary__title">Pipeline</div>
        <dl className="research-debug-metrics">
          <Metric label="Status" value={snapshot.status} />
          <Metric label="Intent" value={snapshot.intent} />
          <Metric label="Evidence" value={snapshot.evidenceStatus} />
          <Metric label="Searches" value={String(snapshot.searches)} />
          <Metric label="Candidates" value={String(snapshot.candidates)} />
          <Metric label="Selected sources" value={String(snapshot.selectedSources)} />
          <Metric label="Extracted" value={String(snapshot.extracted)} />
          <Metric label="Failed" value={String(snapshot.failed)} />
          <Metric label="Input tokens" value={snapshot.inputTokensLabel} />
          <Metric label="Output tokens" value={snapshot.outputTokensLabel} />
          <Metric label="Latency" value={snapshot.latencyLabel} />
          <Metric label="Warnings" value={String(snapshot.warnings.length)} />
        </dl>

        {snapshot.warnings.length > 0 ? (
          <ul className="research-debug-warnings">
            {snapshot.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="research-debug-sections">
        {snapshot.sections.map((section) => (
          <details className="research-debug-section" key={section.title}>
            <summary>
              <span>{section.title}</span>
              <span className="research-debug-section__summary">{section.summary}</span>
            </summary>
            {section.body}
          </details>
        ))}
      </div>

      <div className="diagnostics-actions">
        <span
          className={`save-status save-status--${
            copyState === "error" ? "error" : copyState === "copied" ? "saved" : "idle"
          }`}
        >
          {copyState === "copied" && "Copied"}
          {copyState === "error" && "Copy failed"}
          {copyState === "idle" && "Ready to copy"}
        </span>
        <button type="button" onClick={onCopyDiagnostics}>
          Copy report
        </button>
      </div>

      <details className="research-debug-section research-debug-section--raw">
        <summary>
          <span>Raw details</span>
          <span className="research-debug-section__summary">diagnostics text</span>
        </summary>
        <pre className="research-debug-pre">{diagnostics}</pre>
      </details>
    </fieldset>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="research-debug-metric">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function buildDebugWarnings(data: ResearchDebugData): string[] {
  const warnings: string[] = [];
  const packet = data.synthesisEvidencePacket;
  const sourceTypes = packet.extractedSources.map((source) => source.sourceType.toLowerCase());
  const sourceCount = packet.summary.extractedSourceCount;
  const vendorCount = sourceTypes.filter((sourceType) =>
    sourceType.includes("vendor") || sourceType.includes("official") || sourceType.includes("comparison")
  ).length;
  const communityCount = sourceTypes.filter((sourceType) => sourceType.includes("community") || sourceType.includes("review")).length;
  const missingDates = packet.extractedSources.filter((source) => !source.publishedDate && !source.modifiedDate && !source.retrievedAt).length;
  const compactedChars = packet.summary.payloadStats.rawEvidenceChars - packet.summary.payloadStats.compactEvidenceChars;

  if (packet.summary.searchCandidateCount > 0 && sourceCount === 0) {
    warnings.push("Only search candidates available; no extracted pages.");
  }
  if (packet.summary.failedExtractionCount > 0) {
    warnings.push(`${packet.summary.failedExtractionCount} selected page${packet.summary.failedExtractionCount === 1 ? "" : "s"} failed extraction.`);
  }
  if (sourceCount > 0 && vendorCount / sourceCount > 0.5) {
    warnings.push("Source mix is vendor-heavy.");
  }
  if (sourceCount > 0 && communityCount / sourceCount > 0.5) {
    warnings.push("Evidence is mostly community/anecdotal.");
  }
  if (missingDates > 0) {
    warnings.push(`${missingDates} source${missingDates === 1 ? "" : "s"} lacked dates.`);
  }
  if (compactedChars > 2000) {
    warnings.push(`Large evidence payload compacted from ${formatCompactChars(packet.summary.payloadStats.rawEvidenceChars)} to ${formatCompactChars(packet.summary.payloadStats.compactEvidenceChars)}.`);
  }
  return warnings.slice(0, 5);
}

function formatApproxTokens(value?: number): string {
  if (value === undefined) {
    return "n/a";
  }

  return `~${formatCompactNumber(value)} tokens`;
}

function formatLatency(value?: number): string {
  if (value === undefined) {
    return "n/a";
  }

  return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`;
}

function formatCompactChars(value: number): string {
  return `${formatCompactNumber(value)} chars`;
}

function formatCompactNumber(value: number): string {
  if (value < 1000) {
    return String(value);
  }

  if (value < 10000) {
    return `${(value / 1000).toFixed(1)}k`;
  }

  return `${Math.round(value / 1000)}k`;
}

function formatSourceDate(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }

  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, year, month] = isoMatch;
    const parsedMonth = Number(month) - 1;
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(Number(year), parsedMonth, 1)));
  }

  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  }).format(new Date(parsed));
}

function inferDomainFromUrl(url?: string): string {
  if (!url) {
    return "";
  }

  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function compactText(value: string, maxChars: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }

  return `${normalized.slice(0, maxChars - 1).trimEnd()}…`;
}
