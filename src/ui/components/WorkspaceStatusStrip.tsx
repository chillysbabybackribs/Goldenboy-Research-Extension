import type { WorkspaceStatus } from "../../core/workspace";

export type WorkspaceNoticeState = "idle" | "connecting" | "connected" | "saving" | "saved" | "error";

export function WorkspaceStatusStrip({
  status,
  noticeState,
  disabled,
  onConnect
}: {
  status: WorkspaceStatus;
  notice: string;
  noticeState: WorkspaceNoticeState;
  disabled?: boolean;
  onConnect: () => void;
}) {
  return (
    <div className={`workspace-strip workspace-strip--${noticeState}`}>
      <div>
        <strong>{status.connected ? status.rootName ?? "Workspace" : "Workspace"}</strong>
      </div>
      <button type="button" onClick={onConnect} disabled={disabled}>
        {status.connected ? "Change" : "Connect"}
      </button>
    </div>
  );
}
