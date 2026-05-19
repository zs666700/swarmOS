import { normalize, resolve, sep } from 'path';
import type { LockStatus } from './daemonProtocol.js';

export interface FileLockRecord {
  path: string;
  status: LockStatus;
  agentId: string;
  lockTime: string;
  expireTime: string;
  createdAt: number;
}

export interface LockAcquireResult {
  acquired: boolean;
  holderAgentId?: string;
}

export interface LockReleaseListener {
  (path: string, holderAgentId: string): void;
}

const DEFAULT_LOCK_EXPIRE_MS = 5 * 60 * 1000;

export class FileLockManager {
  private locks: Map<string, FileLockRecord>;
  private lockListeners: Set<LockReleaseListener>;
  private defaultExpireMs: number;

  constructor(defaultExpireMs: number = DEFAULT_LOCK_EXPIRE_MS) {
    this.locks = new Map();
    this.lockListeners = new Set();
    this.defaultExpireMs = defaultExpireMs;
  }

  acquireLock(path: string, agentId: string, expireMs?: number): LockAcquireResult {
    const normalizedPath = this.normalizePath(path);

    const existing = this.locks.get(normalizedPath);

    if (existing) {
      if (existing.status === 'locked') {
        if (this.isLockExpired(existing)) {
          this.releaseLockInternal(normalizedPath);
        } else {
          return {
            acquired: false,
            holderAgentId: existing.agentId,
          };
        }
      }
    }

    const now = Date.now();
    const record: FileLockRecord = {
      path: normalizedPath,
      status: 'locked',
      agentId,
      lockTime: new Date(now).toISOString(),
      expireTime: new Date(now + (expireMs ?? this.defaultExpireMs)).toISOString(),
      createdAt: now,
    };

    this.locks.set(normalizedPath, record);
    console.log(`[FileLockManager] Lock acquired: path=${normalizedPath}, agent=${agentId}`);

    return { acquired: true };
  }

  releaseLock(path: string): boolean {
    const normalizedPath = this.normalizePath(path);
    return this.releaseLockInternal(normalizedPath);
  }

  private releaseLockInternal(normalizedPath: string): boolean {
    const lock = this.locks.get(normalizedPath);
    if (lock) {
      const holderAgentId = lock.agentId;
      this.locks.delete(normalizedPath);
      console.log(`[FileLockManager] Lock released: path=${normalizedPath}, agent=${holderAgentId}`);
      this.notifyLockReleaseListeners(normalizedPath, holderAgentId);
      return true;
    }
    return false;
  }

  releaseAllLocksForAgent(agentId: string): number {
    let released = 0;
    const pathsToRelease: string[] = [];

    for (const [path, lock] of this.locks) {
      if (lock.agentId === agentId) {
        pathsToRelease.push(path);
      }
    }

    for (const path of pathsToRelease) {
      if (this.releaseLockInternal(path)) {
        released++;
      }
    }

    if (released > 0) {
      console.log(`[FileLockManager] Released ${released} locks for agent ${agentId}`);
    }
    return released;
  }

  getLockStatus(path: string): FileLockRecord | null {
    const normalizedPath = this.normalizePath(path);
    const lock = this.locks.get(normalizedPath);

    if (!lock) {
      return null;
    }

    if (this.isLockExpired(lock)) {
      this.releaseLockInternal(normalizedPath);
      return null;
    }

    return { ...lock };
  }

  isPathLocked(path: string): boolean {
    const status = this.getLockStatus(path);
    return status?.status === 'locked';
  }

  isLockOwnedBy(path: string, agentId: string): boolean {
    const status = this.getLockStatus(path);
    return status?.status === 'locked' && status.agentId === agentId;
  }

  getAllLocks(): FileLockRecord[] {
    const result: FileLockRecord[] = [];

    for (const [path, lock] of this.locks) {
      if (this.isLockExpired(lock)) {
        this.releaseLockInternal(path);
        continue;
      }
      result.push({ ...lock });
    }

    return result;
  }

  getAgentLocks(agentId: string): FileLockRecord[] {
    return this.getAllLocks().filter(lock => lock.agentId === agentId);
  }

  onLockRelease(listener: LockReleaseListener): () => void {
    this.lockListeners.add(listener);
    return () => {
      this.lockListeners.delete(listener);
    };
  }

  private notifyLockReleaseListeners(path: string, holderAgentId: string): void {
    for (const listener of this.lockListeners) {
      try {
        listener(path, holderAgentId);
      } catch (err) {
        console.error(`[FileLockManager] Listener error for path ${path}:`, err);
      }
    }
  }

  private isLockExpired(lock: FileLockRecord): boolean {
    return Date.now() > new Date(lock.expireTime).getTime();
  }

  private normalizePath(path: string): string {
    return normalize(path).toLowerCase();
  }

  cleanup(): void {
    const count = this.locks.size;
    this.locks.clear();
    this.lockListeners.clear();
    console.log(`[FileLockManager] Cleanup completed, released ${count} locks`);
  }

  get lockCount(): number {
    return this.getAllLocks().length;
  }
}
