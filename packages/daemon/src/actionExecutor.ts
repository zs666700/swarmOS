import { readFile, writeFile, readdir, mkdir, rm, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { spawn, ChildProcess } from 'child_process';
import { resolve, normalize, isAbsolute, dirname, sep } from 'path';
import type {
  DaemonActionRequest,
  DaemonActionResult,
  DaemonActionType,
  FileReadDetails,
  FileWriteDetails,
  FileDeleteDetails,
  FileListDetails,
  ExecCmdDetails,
  DirCreateDetails,
  DirDeleteDetails,
  FileReadResult,
  FileWriteResult,
  FileListResult,
  ExecCmdResult,
} from './daemonProtocol.js';

import { FileLockManager } from './fileLockManager.js';
import { CommandTimeoutController } from './commandTimeout.js';
import { HighRiskInterceptor } from './highRiskInterceptor.js';

export interface ActionExecutorOptions {
  workspaceBase?: string;
  defaultTimeoutMs?: number;
  enableRiskCheck?: boolean;
}

export type LockAcquireResult = {
  success: boolean;
  lockPath?: string;
  holderAgentId?: string;
};

export class ActionExecutor {
  private workspaceBase: string;
  private lockManager: FileLockManager;
  private timeoutController: CommandTimeoutController;
  private highRiskInterceptor: HighRiskInterceptor;
  private defaultTimeoutMs: number;
  private enableRiskCheck: boolean;

  constructor(options: ActionExecutorOptions = {}) {
    this.workspaceBase = options.workspaceBase ?? process.cwd();
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60000;
    this.enableRiskCheck = options.enableRiskCheck ?? true;
    this.lockManager = new FileLockManager();
    this.timeoutController = new CommandTimeoutController();
    this.highRiskInterceptor = new HighRiskInterceptor();
  }

  async execute(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const startTime = Date.now();
    const logs: string[] = [];

    const baseResult: Partial<DaemonActionResult> = {
      actionId: request.actionId,
      timestamp: startTime,
      logs,
    };

    try {
      logs.push(`[ActionExecutor] Executing action: ${request.action} for agent: ${request.agentId}`);

      if (this.enableRiskCheck) {
        const riskCheck = this.highRiskInterceptor.checkAction(request.action, request.details);
        if (riskCheck.isHighRisk) {
          logs.push(`[ActionExecutor] High risk action detected: ${riskCheck.match?.description}`);
          return {
            ...baseResult,
            status: 'awaiting_approval',
            highRiskMatch: riskCheck.match,
            error: 'High risk action requires approval',
          } as DaemonActionResult;
        }
      }

      let result: DaemonActionResult;

      switch (request.action) {
        case 'file_read':
          result = await this.handleFileRead(request);
          break;
        case 'file_write':
          result = await this.handleFileWrite(request);
          break;
        case 'file_delete':
          result = await this.handleFileDelete(request);
          break;
        case 'file_list':
          result = await this.handleFileList(request);
          break;
        case 'exec_cmd':
          result = await this.handleExecCmd(request);
          break;
        case 'dir_create':
          result = await this.handleDirCreate(request);
          break;
        case 'dir_delete':
          result = await this.handleDirDelete(request);
          break;
        default:
          result = {
            ...baseResult,
            status: 'error',
            error: `Unknown action type: ${request.action}`,
          } as DaemonActionResult;
      }

      result.logs = [...(result.logs || []), ...logs];
      return result;

    } catch (err) {
      logs.push(`[ActionExecutor] Error executing action: ${err instanceof Error ? err.message : String(err)}`);
      return {
        ...baseResult,
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      } as DaemonActionResult;
    }
  }

  private async handleFileRead(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as FileReadDetails;
    if (!details.path) {
      return this.buildErrorResult(request.actionId, 'Missing required field: path');
    }

    const fullPath = this.resolveSafePath(details.path);
    const encoding = details.encoding ?? 'utf8';

    const content = await readFile(fullPath, encoding);

    const result: FileReadResult = {
      path: details.path,
      content,
      size: Buffer.byteLength(content, encoding as BufferEncoding),
      encoding,
    };

    return {
      actionId: request.actionId,
      status: 'success',
      result,
      timestamp: Date.now(),
      logs: [`[FileRead] Read file: ${details.path}, size: ${result.size}`],
    };
  }

  private async handleFileWrite(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as FileWriteDetails;
    if (!details.path || details.content === undefined) {
      return this.buildErrorResult(request.actionId, 'Missing required fields: path and content');
    }

    const fullPath = this.resolveSafePath(details.path);

    const lockResult = this.lockManager.acquireLock(fullPath, request.agentId);

    if (!lockResult.acquired) {
      const lockInfo = this.lockManager.getLockStatus(fullPath);
      return {
        actionId: request.actionId,
        status: 'waiting_lock',
        lockInfo: lockInfo ? {
          path: fullPath,
          status: 'locked',
          agentId: lockInfo.agentId,
          lockTime: lockInfo.lockTime,
          expireTime: lockInfo.expireTime,
        } : undefined,
        error: 'File is locked by another agent',
        timestamp: Date.now(),
        logs: [`[FileWrite] Lock wait: ${details.path}`],
      };
    }

    try {
      const mode = details.mode ?? 0o644;
      const existed = existsSync(fullPath);
      const dir = dirname(fullPath);
      await mkdir(dir, { recursive: true });
      await writeFile(fullPath, details.content, { mode });
      const stats = await stat(fullPath);

      this.lockManager.releaseLock(fullPath);

      const result: FileWriteResult = {
        path: details.path,
        size: Buffer.byteLength(details.content),
        mode: existed ? 'overwritten' : 'created',
        modifiedAt: stats.mtime.toISOString(),
      };

      return {
        actionId: request.actionId,
        status: 'success',
        result,
        timestamp: Date.now(),
        logs: [`[FileWrite] Wrote file: ${details.path}, mode: ${result.mode}`],
      };
    } catch (err) {
      this.lockManager.releaseLock(fullPath);
      throw err;
    }
  }

  private async handleFileDelete(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as FileDeleteDetails;
    if (!details.path) {
      return this.buildErrorResult(request.actionId, 'Missing required field: path');
    }

    const fullPath = this.resolveSafePath(details.path);

    const lockResult = this.lockManager.acquireLock(fullPath, request.agentId);

    if (!lockResult.acquired) {
      const lockInfo = this.lockManager.getLockStatus(fullPath);
      return {
        actionId: request.actionId,
        status: 'waiting_lock',
        lockInfo: lockInfo ? {
          path: fullPath,
          status: 'locked',
          agentId: lockInfo.agentId,
          lockTime: lockInfo.lockTime,
          expireTime: lockInfo.expireTime,
        } : undefined,
        error: 'File is locked by another agent',
        timestamp: Date.now(),
      };
    }

    try {
      await rm(fullPath, { recursive: details.recursive ?? false, force: true });
      this.lockManager.releaseLock(fullPath);

      return {
        actionId: request.actionId,
        status: 'success',
        result: { path: details.path, deleted: true },
        timestamp: Date.now(),
        logs: [`[FileDelete] Deleted file: ${details.path}`],
      };
    } catch (err) {
      this.lockManager.releaseLock(fullPath);
      throw err;
    }
  }

  private async handleFileList(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as FileListDetails;
    const relPath = details.path ?? '.';
    const fullPath = this.resolveSafePath(relPath);

    const entries = await readdir(fullPath, { withFileTypes: true });

    const files = [];

    for (const entry of entries) {
      const entryFullPath = resolve(fullPath, entry.name);
      const stats = await stat(entryFullPath);

      files.push({
        name: entry.name,
        type: (entry.isDirectory() ? 'directory' : 'file') as 'file' | 'directory',
        size: stats.size,
        modTime: stats.mtime.getTime(),
      });
    }

    const result: FileListResult = {
      path: relPath,
      files,
      count: files.length,
    };

    return {
      actionId: request.actionId,
      status: 'success',
      result,
      timestamp: Date.now(),
      logs: [`[FileList] Listed directory: ${relPath}, ${result.count} entries`],
    };
  }

  private async handleExecCmd(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as ExecCmdDetails;
    if (!details.command) {
      return this.buildErrorResult(request.actionId, 'Missing required field: command');
    }

    const timeoutMs = details.timeoutMs ?? this.defaultTimeoutMs;
    const cwd = details.cwd ? this.resolveSafePath(details.cwd) : this.workspaceBase;

    try {
      const result = await this.timeoutController.executeWithTimeout({
        command: details.command,
        args: details.args,
        cwd,
        timeoutMs,
        env: { ...(process.env as Record<string, string>), ...details.env },
      });

      return {
        actionId: request.actionId,
        status: 'success',
        result: result,
        timestamp: Date.now(),
        logs: [`[ExecCmd] Command executed: ${details.command}, exit code: ${result.exitCode}`],
      };
    } catch (err) {
      if (this.timeoutController.isTimeoutError(err)) {
        const timeoutErr = err as { timeoutPayload: import('./daemonProtocol.js').TimeoutErrorPayload };
        return {
          actionId: request.actionId,
          status: 'timed_out',
          timeoutPayload: timeoutErr.timeoutPayload,
          error: `Command execution timed out after ${timeoutMs}ms`,
          timestamp: Date.now(),
          logs: [`[ExecCmd] Command timed out: ${details.command}`],
        };
      }
      throw err;
    }
  }

  private async handleDirCreate(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as DirCreateDetails;
    if (!details.path) {
      return this.buildErrorResult(request.actionId, 'Missing required field: path');
    }

    const fullPath = this.resolveSafePath(details.path);
    const mode = details.mode ?? 0o755;

    await mkdir(fullPath, { recursive: details.recursive ?? true, mode });

    return {
      actionId: request.actionId,
      status: 'success',
      result: { path: details.path, created: true },
      timestamp: Date.now(),
      logs: [`[DirCreate] Created directory: ${details.path}`],
    };
  }

  private async handleDirDelete(request: DaemonActionRequest): Promise<DaemonActionResult> {
    const details = request.details as unknown as DirDeleteDetails;
    if (!details.path) {
      return this.buildErrorResult(request.actionId, 'Missing required field: path');
    }

    const fullPath = this.resolveSafePath(details.path);

    const lockResult = this.lockManager.acquireLock(fullPath, request.agentId);

    if (!lockResult.acquired) {
      const lockInfo = this.lockManager.getLockStatus(fullPath);
      return {
        actionId: request.actionId,
        status: 'waiting_lock',
        lockInfo: lockInfo ? {
          path: fullPath,
          status: 'locked',
          agentId: lockInfo.agentId,
          lockTime: lockInfo.lockTime,
          expireTime: lockInfo.expireTime,
        } : undefined,
        error: 'Directory is locked by another agent',
        timestamp: Date.now(),
      };
    }

    try {
      await rm(fullPath, { recursive: details.recursive ?? false, force: true });
      this.lockManager.releaseLock(fullPath);

      return {
        actionId: request.actionId,
        status: 'success',
        result: { path: details.path, deleted: true },
        timestamp: Date.now(),
        logs: [`[DirDelete] Deleted directory: ${details.path}`],
      };
    } catch (err) {
      this.lockManager.releaseLock(fullPath);
      throw err;
    }
  }

  private resolveSafePath(relPath: string): string {
    const safePath = normalize(relPath || '.');
    if (isAbsolute(relPath) || safePath === '..' || safePath.startsWith(`..${sep}`) || safePath.includes(`${sep}..${sep}`)) {
      throw Object.assign(new Error('Path traversal is not allowed'), { status: 403 });
    }

    const resolved = resolve(this.workspaceBase, safePath);
    if (!resolved.startsWith(this.workspaceBase)) {
      throw Object.assign(new Error('Path traversal is not allowed'), { status: 403 });
    }

    return resolved;
  }

  private buildErrorResult(actionId: string, error: string): DaemonActionResult {
    return {
      actionId,
      status: 'error',
      error,
      timestamp: Date.now(),
      logs: [`[ActionExecutor] ${error}`],
    };
  }

  getLockManager(): FileLockManager {
    return this.lockManager;
  }

  getTimeoutController(): CommandTimeoutController {
    return this.timeoutController;
  }

  getHighRiskInterceptor(): HighRiskInterceptor {
    return this.highRiskInterceptor;
  }

  cleanup(): void {
    this.lockManager.cleanup();
  }
}
