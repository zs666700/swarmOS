import { spawn, ChildProcess } from 'child_process';
import type { TimeoutErrorPayload, ExecCmdResult } from './daemonProtocol.js';

export interface CommandExecutionOptions {
  command: string;
  args?: string[];
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface TimeoutControllerOptions {
  defaultTimeoutMs?: number;
  killSignal?: NodeJS.Signals;
}

export class CommandTimeoutController {
  private defaultTimeoutMs: number;
  private killSignal: NodeJS.Signals;

  constructor(options: TimeoutControllerOptions = {}) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60000;
    this.killSignal = options.killSignal ?? 'SIGTERM';
  }

  async executeWithTimeout(options: CommandExecutionOptions): Promise<ExecCmdResult> {
    const { command, args, cwd, timeoutMs, env } = options;
    const actualTimeout = timeoutMs ?? this.defaultTimeoutMs;
    const startTime = Date.now();

    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let exitCode: number | null = null;
      let timedOut = false;

      const proc = spawn(command, args || [], {
        cwd,
        env: env || process.env as Record<string, string>,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill(this.killSignal);

        const timeoutPayload: TimeoutErrorPayload = {
          timeoutMs: actualTimeout,
          stdout,
          stderr,
          exitCode,
        };

        const error = Object.assign(
          new Error(`Command execution timed out after ${actualTimeout}ms`),
          {
            timeoutPayload,
            isTimeout: true
          }
        );

        setTimeout(() => {
          reject(error);
        }, 100);
      }, actualTimeout);

      proc.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      proc.on('close', (code) => {
        clearTimeout(timer);

        if (timedOut) {
          return;
        }

        exitCode = code;

        const durationMs = Date.now() - startTime;

        const result: ExecCmdResult = {
          stdout,
          stderr,
          exitCode: code ?? 0,
          durationMs,
        };

        resolve(result);
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  createTimeoutError(stdout: string = '', stderr: string = '', timeoutMs: number): Error & { timeoutPayload: TimeoutErrorPayload } {
    const payload: TimeoutErrorPayload = {
      timeoutMs,
      stdout,
      stderr,
      exitCode: null,
    };

    return Object.assign(
      new Error(`Command execution timed out after ${timeoutMs}ms`),
      {
        timeoutPayload: payload,
      }
    );
  }

  isTimeoutError(err: unknown): err is Error & { timeoutPayload: TimeoutErrorPayload } {
    if (typeof err !== 'object' || err === null) {
      return false;
    }
    const obj = err as { timeoutPayload?: unknown };
    return obj?.timeoutPayload !== undefined;
  }

  killProcess(proc: ChildProcess, signal?: NodeJS.Signals): void {
    if (proc && !proc.killed) {
      proc.kill(signal ?? this.killSignal);
    }
  }

  isProcessRunning(proc: ChildProcess): boolean {
    return proc !== null && proc.exitCode === null && proc.signalCode === null;
  }
}
