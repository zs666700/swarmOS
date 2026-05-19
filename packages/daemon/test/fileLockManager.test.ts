import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FileLockManager } from '../src/fileLockManager.js';

describe('FileLockManager', () => {
  let lockManager: FileLockManager;

  beforeEach(() => {
    lockManager = new FileLockManager();
  });

  afterEach(() => {
    lockManager.cleanup();
  });

  it('should acquire lock for a file', () => {
    const result = lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    expect(result.acquired).toBe(true);
  });

  it('should reject second agent trying to acquire same lock', () => {
    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    const result = lockManager.acquireLock('/test/path/file.txt', 'agent-2');
    expect(result.acquired).toBe(false);
    expect(result.holderAgentId).toBe('agent-1');
  });

  it('should release lock', () => {
    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    const released = lockManager.releaseLock('/test/path/file.txt');
    expect(released).toBe(true);

    const result = lockManager.acquireLock('/test/path/file.txt', 'agent-2');
    expect(result.acquired).toBe(true);
  });

  it('should get lock status', () => {
    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    const status = lockManager.getLockStatus('/test/path/file.txt');
    expect(status).not.toBeNull();
    expect(status?.agentId).toBe('agent-1');
    expect(status?.status).toBe('locked');
  });

  it('should check if path is locked', () => {
    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    expect(lockManager.isPathLocked('/test/path/file.txt')).toBe(true);
    expect(lockManager.isPathLocked('/test/path/other.txt')).toBe(false);
  });

  it('should check if lock is owned by agent', () => {
    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    expect(lockManager.isLockOwnedBy('/test/path/file.txt', 'agent-1')).toBe(true);
    expect(lockManager.isLockOwnedBy('/test/path/file.txt', 'agent-2')).toBe(false);
  });

  it('should get all locks', () => {
    lockManager.acquireLock('/test/path/file1.txt', 'agent-1');
    lockManager.acquireLock('/test/path/file2.txt', 'agent-2');

    const locks = lockManager.getAllLocks();
    expect(locks).toHaveLength(2);
    expect(locks.map(l => l.agentId)).toContain('agent-1');
    expect(locks.map(l => l.agentId)).toContain('agent-2');
  });

  it('should get agent-specific locks', () => {
    lockManager.acquireLock('/test/path/file1.txt', 'agent-1');
    lockManager.acquireLock('/test/path/file2.txt', 'agent-2');
    lockManager.acquireLock('/test/path/file3.txt', 'agent-1');

    const agent1Locks = lockManager.getAgentLocks('agent-1');
    expect(agent1Locks).toHaveLength(2);

    const agent2Locks = lockManager.getAgentLocks('agent-2');
    expect(agent2Locks).toHaveLength(1);
  });

  it('should release all locks for specific agent', () => {
    lockManager.acquireLock('/test/path/file1.txt', 'agent-1');
    lockManager.acquireLock('/test/path/file2.txt', 'agent-1');
    lockManager.acquireLock('/test/path/file3.txt', 'agent-2');

    const released = lockManager.releaseAllLocksForAgent('agent-1');
    expect(released).toBe(2);

    expect(lockManager.getAgentLocks('agent-1')).toHaveLength(0);
    expect(lockManager.getAgentLocks('agent-2')).toHaveLength(1);
  });

  it('should notify on lock release', async () => {
    let releasedPath: string | undefined;
    let releasedHolder: string | undefined;

    lockManager.onLockRelease((path, holderAgentId) => {
      releasedPath = path;
      releasedHolder = holderAgentId;
    });

    lockManager.acquireLock('/test/path/file.txt', 'agent-1');
    lockManager.releaseLock('/test/path/file.txt');

    expect(releasedPath).toBeDefined();
    expect(releasedHolder).toBe('agent-1');
  });

  it('should handle path normalization', () => {
    lockManager.acquireLock('/TEST/PATH/FILE.TXT', 'agent-1');

    const status = lockManager.getLockStatus('/test/path/file.txt');
    expect(status).not.toBeNull();
  });

  it('should cleanup all locks', () => {
    lockManager.acquireLock('/test/path/file1.txt', 'agent-1');
    lockManager.acquireLock('/test/path/file2.txt', 'agent-2');

    lockManager.cleanup();

    expect(lockManager.lockCount).toBe(0);
  });
});
