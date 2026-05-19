import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ActionExecutor } from '../src/actionExecutor.js';
import { tmpdir } from 'os';
import { join } from 'path';
import { mkdir, writeFile, readFile, rm, access } from 'fs/promises';
import type { DaemonActionRequest } from '../src/daemonProtocol.js';

describe('ActionExecutor', () => {
  let executor: ActionExecutor;
  let testWorkspace: string;

  beforeEach(async () => {
    testWorkspace = join(tmpdir(), `crewden-test-${Date.now()}`);
    await mkdir(testWorkspace, { recursive: true });
    executor = new ActionExecutor({
      workspaceBase: testWorkspace,
      enableRiskCheck: false,
    });
  });

  afterEach(async () => {
    executor.cleanup();
    try {
      await rm(testWorkspace, { recursive: true, force: true });
    } catch (err) {
      // Ignore cleanup errors
    }
  });

  describe('File operations', () => {
    it('should execute file_read action', async () => {
      const testFile = join(testWorkspace, 'test.txt');
      await writeFile(testFile, 'Hello, World!');

      const request: DaemonActionRequest = {
        actionId: 'test-001',
        action: 'file_read',
        agentId: 'agent-1',
        details: { path: 'test.txt' },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');
      expect(result.result).toBeDefined();
      const fileResult = result.result as { content: string; size: number };
      expect(fileResult.content).toBe('Hello, World!');
      expect(fileResult.size).toBe(13);
    });

    it('should execute file_write action', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-002',
        action: 'file_write',
        agentId: 'agent-1',
        details: {
          path: 'new-file.txt',
          content: 'This is a test file'
        },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');

      const writtenContent = await readFile(join(testWorkspace, 'new-file.txt'), 'utf8');
      expect(writtenContent).toBe('This is a test file');
    });

    it('should return waiting_lock when file is locked by another agent', async () => {
      const lockManager = executor.getLockManager();
      lockManager.acquireLock(join(testWorkspace, 'locked-file.txt'), 'agent-2');

      const request: DaemonActionRequest = {
        actionId: 'test-003',
        action: 'file_write',
        agentId: 'agent-1',
        details: {
          path: 'locked-file.txt',
          content: 'Trying to write'
        },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('waiting_lock');
      expect(result.lockInfo).toBeDefined();
      expect(result.lockInfo?.agentId).toBe('agent-2');
    });

    it('should execute file_delete action', async () => {
      const testFile = join(testWorkspace, 'to-delete.txt');
      await writeFile(testFile, 'delete me');

      const request: DaemonActionRequest = {
        actionId: 'test-004',
        action: 'file_delete',
        agentId: 'agent-1',
        details: { path: 'to-delete.txt' },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');

      let exists = true;
      try {
        await access(testFile);
      } catch {
        exists = false;
      }
      expect(exists).toBe(false);
    });

    it('should execute file_list action', async () => {
      await writeFile(join(testWorkspace, 'file1.txt'), 'content1');
      await writeFile(join(testWorkspace, 'file2.txt'), 'content2');
      await mkdir(join(testWorkspace, 'subdir'));

      const request: DaemonActionRequest = {
        actionId: 'test-005',
        action: 'file_list',
        agentId: 'agent-1',
        details: { path: '.' },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');
      const listResult = result.result as { files: Array<{ name: string; type: string }>; count: number };
      expect(listResult.count).toBeGreaterThanOrEqual(3);
      expect(listResult.files.map(f => f.name)).toContain('file1.txt');
      expect(listResult.files.map(f => f.name)).toContain('file2.txt');
      expect(listResult.files.map(f => f.name)).toContain('subdir');
    });

    it('should execute dir_create action', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-006',
        action: 'dir_create',
        agentId: 'agent-1',
        details: { path: 'new-subdir' },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');

      let exists = false;
      try {
        await access(join(testWorkspace, 'new-subdir'));
        exists = true;
      } catch {
        // not found
      }
      expect(exists).toBe(true);
    });

    it('should reject path traversal attempts', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-007',
        action: 'file_read',
        agentId: 'agent-1',
        details: { path: '../../../etc/passwd' },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('error');
      expect(result.error).toContain('Path traversal');
    });
  });

  describe('Command execution', () => {
    it('should execute simple command', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-cmd-001',
        action: 'exec_cmd',
        agentId: 'agent-1',
        details: {
          command: process.platform === 'win32' ? 'cmd' : 'echo',
          args: process.platform === 'win32' ? ['/c', 'echo hello'] : ['hello'],
          timeoutMs: 5000,
        },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('success');
      const cmdResult = result.result as { stdout: string; exitCode: number };
      expect(cmdResult.exitCode).toBe(0);
    });

    it('should handle command timeout', async () => {
      const isWindows = process.platform === 'win32';
      const request: DaemonActionRequest = {
        actionId: 'test-cmd-002',
        action: 'exec_cmd',
        agentId: 'agent-1',
        details: {
          command: isWindows ? 'ping' : 'sleep',
          args: isWindows ? ['127.0.0.1', '-n', '10'] : ['10'],
          timeoutMs: 100,
        },
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('timed_out');
      expect(result.timeoutPayload).toBeDefined();
      expect(result.timeoutPayload?.timeoutMs).toBe(100);
    });
  });

  describe('High risk action detection', () => {
    let executorWithRisk: ActionExecutor;

    beforeEach(() => {
      executorWithRisk = new ActionExecutor({
        workspaceBase: testWorkspace,
        enableRiskCheck: true,
      });
    });

    it('should detect high risk file_write action', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-risk-001',
        action: 'file_write',
        agentId: 'agent-1',
        details: {
          path: '/etc/passwd',
          content: 'test'
        },
        timestamp: Date.now(),
      };

      const result = await executorWithRisk.execute(request);

      expect(result.status).toBe('awaiting_approval');
      expect(result.highRiskMatch).toBeDefined();
    });

    it('should detect high risk exec_cmd action', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-risk-002',
        action: 'exec_cmd',
        agentId: 'agent-1',
        details: {
          command: 'git',
          args: ['push', '--force', 'origin', 'main']
        },
        timestamp: Date.now(),
      };

      const result = await executorWithRisk.execute(request);

      expect(result.status).toBe('awaiting_approval');
      expect(result.highRiskMatch).toBeDefined();
    });

    it('should allow safe actions', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-risk-003',
        action: 'file_write',
        agentId: 'agent-1',
        details: {
          path: 'safe-file.txt',
          content: 'safe content'
        },
        timestamp: Date.now(),
      };

      const result = await executorWithRisk.execute(request);

      expect(result.status).not.toBe('awaiting_approval');
    });
  });

  describe('Concurrent lock scenario', () => {
    it('should handle concurrent file write attempts', async () => {
      const lockManager = executor.getLockManager();

      const request1: DaemonActionRequest = {
        actionId: 'test-concurrent-001',
        action: 'file_write',
        agentId: 'agent-1',
        details: {
          path: 'concurrent-file.txt',
          content: 'Content from agent 1'
        },
        timestamp: Date.now(),
      };

      const result1 = await executor.execute(request1);
      expect(result1.status).toBe('success');

      const request2: DaemonActionRequest = {
        actionId: 'test-concurrent-002',
        action: 'file_write',
        agentId: 'agent-2',
        details: {
          path: 'concurrent-file.txt',
          content: 'Content from agent 2'
        },
        timestamp: Date.now(),
      };

      lockManager.acquireLock(join(testWorkspace, 'concurrent-file.txt'), 'agent-3');

      const result2 = await executor.execute(request2);
      expect(result2.status).toBe('waiting_lock');
    });
  });

  describe('Error handling', () => {
    it('should return error for unknown action type', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-error-001',
        action: 'unknown_action' as any,
        agentId: 'agent-1',
        details: {},
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('error');
      expect(result.error).toContain('Unknown action type');
    });

    it('should return error for missing required fields', async () => {
      const request: DaemonActionRequest = {
        actionId: 'test-error-002',
        action: 'file_write',
        agentId: 'agent-1',
        details: {},
        timestamp: Date.now(),
      };

      const result = await executor.execute(request);

      expect(result.status).toBe('error');
      expect(result.error).toContain('Missing required');
    });
  });
});
