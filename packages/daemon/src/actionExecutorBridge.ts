import { ActionExecutor } from './actionExecutor.js';
import type { DaemonActionRequest, DaemonActionResult } from './daemonProtocol.js';

export interface ActionCallback {
  (result: DaemonActionResult): void;
}

export type ActionStatusCallback = (
  agentId: string,
  status: 'waiting_lock' | 'awaiting_approval' | 'timed_out' | 'success' | 'error',
  details?: Record<string, unknown>
) => void;

export class ActionExecutorBridge {
  private executor: ActionExecutor;
  private pendingActions: Map<string, { request: DaemonActionRequest; callback: ActionCallback }>;
  private onActionStatus?: ActionStatusCallback;

  constructor(workspaceBase?: string, onActionStatus?: ActionStatusCallback) {
    this.executor = new ActionExecutor({ workspaceBase });
    this.pendingActions = new Map();
    this.onActionStatus = onActionStatus;

    const lockManager = this.executor.getLockManager();
    lockManager.onLockRelease((path, holderAgentId) => {
      this.notifyLockRelease(path, holderAgentId);
    });
  }

  async executeAction(request: DaemonActionRequest, callback: ActionCallback): Promise<void> {
    this.pendingActions.set(request.actionId, { request, callback });

    try {
      const result = await this.executor.execute(request);

      if (this.onActionStatus && result.status) {
        const details: Record<string, unknown> = {};
        if (result.lockInfo) details.lockInfo = result.lockInfo;
        if (result.highRiskMatch) details.highRiskMatch = result.highRiskMatch;
        if (result.timeoutPayload) details.timeoutPayload = result.timeoutPayload;
        this.onActionStatus(request.agentId, result.status, details);
      }

      callback(result);
      this.pendingActions.delete(request.actionId);
    } catch (err) {
      const errorResult: DaemonActionResult = {
        actionId: request.actionId,
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
        timestamp: Date.now(),
      };

      if (this.onActionStatus) {
        this.onActionStatus(request.agentId, 'error', { error: errorResult.error });
      }

      callback(errorResult);
      this.pendingActions.delete(request.actionId);
    }
  }

  private notifyLockRelease(path: string, holderAgentId: string): void {
    console.log(`[ActionExecutorBridge] Lock released: ${path}, holder: ${holderAgentId}`);
  }

  getActionExecutor(): ActionExecutor {
    return this.executor;
  }

  getPendingAction(actionId: string): DaemonActionRequest | undefined {
    return this.pendingActions.get(actionId)?.request;
  }

  listPendingActions(): DaemonActionRequest[] {
    return Array.from(this.pendingActions.values()).map(item => item.request);
  }

  cancelAction(actionId: string): boolean {
    return this.pendingActions.delete(actionId);
  }

  cleanup(): void {
    this.executor.cleanup();
    this.pendingActions.clear();
  }
}
