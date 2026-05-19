export type DaemonActionType = 'file_read' | 'file_write' | 'file_delete' | 'file_list' | 'exec_cmd' | 'dir_create' | 'dir_delete';

export type DaemonActionStatus = 'success' | 'error' | 'waiting_lock' | 'awaiting_approval' | 'timed_out';

export type LockStatus = 'free' | 'locked' | 'waiting';

export type RiskLevel = 'low' | 'medium' | 'high';

export interface DaemonActionRequest {
  actionId: string;
  action: DaemonActionType;
  agentId: string;
  details: Record<string, unknown>;
  timestamp: number;
}

export interface FileLockInfo {
  path: string;
  status: LockStatus;
  agentId: string;
  lockTime: string;
  expireTime: string;
}

export interface TimeoutErrorPayload {
  timeoutMs: number;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

export interface HighRiskMatch {
  pattern: string;
  riskLevel: RiskLevel;
  description: string;
}

export interface DaemonActionResult {
  actionId: string;
  status: DaemonActionStatus;
  result?: unknown;
  error?: string;
  lockInfo?: FileLockInfo;
  timeoutPayload?: TimeoutErrorPayload;
  highRiskMatch?: HighRiskMatch;
  logs?: string[];
  timestamp: number;
}

export interface FileReadDetails {
  path: string;
  encoding?: 'utf8' | 'base64';
}

export interface FileWriteDetails {
  path: string;
  content: string;
  mode?: number;
}

export interface FileDeleteDetails {
  path: string;
  recursive?: boolean;
}

export interface FileListDetails {
  path: string;
  recursive?: boolean;
}

export interface ExecCmdDetails {
  command: string;
  args?: string[];
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface DirCreateDetails {
  path: string;
  recursive?: boolean;
  mode?: number;
}

export interface DirDeleteDetails {
  path: string;
  recursive?: boolean;
}

export interface FileReadResult {
  path: string;
  content: string;
  size: number;
  encoding: string;
}

export interface FileWriteResult {
  path: string;
  size: number;
  mode: 'created' | 'overwritten';
  modifiedAt: string;
}

export interface FileListResult {
  path: string;
  files: Array<{
    name: string;
    type: 'file' | 'directory';
    size: number;
    modTime: number;
  }>;
  count: number;
}

export interface ExecCmdResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}
