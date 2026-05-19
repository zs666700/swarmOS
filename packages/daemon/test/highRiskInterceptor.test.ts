import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { HighRiskInterceptor } from '../src/highRiskInterceptor.js';

describe('HighRiskInterceptor', () => {
  let interceptor: HighRiskInterceptor;

  beforeEach(() => {
    interceptor = new HighRiskInterceptor();
  });

  describe('Command rules', () => {
    it('should detect git push --force as high risk', () => {
      const result = interceptor.checkCommand('git', ['push', '--force', 'origin', 'main']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect rm -rf / as high risk', () => {
      const result = interceptor.checkCommand('rm', ['-rf', '/']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect chmod 777 as medium risk', () => {
      const result = interceptor.checkCommand('chmod', ['777', '/some/path']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect sudo as medium risk', () => {
      const result = interceptor.checkCommand('sudo', ['apt-get', 'install', 'package']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect SQL DROP TABLE as high risk', () => {
      const result = interceptor.checkCommand('mysql', ['-e', 'DROP TABLE users']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect SQL DELETE FROM as high risk', () => {
      const result = interceptor.checkCommand('psql', ['-c', 'DELETE FROM users WHERE id=1']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect npm publish as medium risk', () => {
      const result = interceptor.checkCommand('npm', ['publish']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect docker run --privileged as high risk', () => {
      const result = interceptor.checkCommand('docker', ['run', '--privileged', 'ubuntu']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect kubectl delete as medium risk', () => {
      const result = interceptor.checkCommand('kubectl', ['delete', 'pod', 'my-pod']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect terraform apply as medium risk', () => {
      const result = interceptor.checkCommand('terraform', ['apply']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect curl download as low risk', () => {
      const result = interceptor.checkCommand('curl', ['https://example.com/file.sh', '-o', 'file.sh']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('low');
    });

    it('should detect wget download as low risk', () => {
      const result = interceptor.checkCommand('wget', ['https://example.com/file.sh']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('low');
    });

    it('should allow safe commands', () => {
      const result = interceptor.checkCommand('ls', ['-la']);
      expect(result.isHighRisk).toBe(false);
    });

    it('should allow git status', () => {
      const result = interceptor.checkCommand('git', ['status']);
      expect(result.isHighRisk).toBe(false);
    });
  });

  describe('File operation rules', () => {
    it('should detect /etc/ path as high risk', () => {
      const result = interceptor.checkFileOperation('/etc/passwd', 'write');
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect Windows system32 as high risk', () => {
      const result = interceptor.checkFileOperation('C:\\Windows\\System32\\config\\sam', 'write');
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect SSH private key path as high risk', () => {
      const result = interceptor.checkFileOperation('/home/user/.ssh/id_rsa', 'write');
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('high');
    });

    it('should detect .env file as medium risk', () => {
      const result = interceptor.checkFileOperation('/project/.env', 'write');
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('medium');
    });

    it('should detect package-lock.json as low risk', () => {
      const result = interceptor.checkFileOperation('/project/package-lock.json', 'write');
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.riskLevel).toBe('low');
    });

    it('should allow regular project files', () => {
      const result = interceptor.checkFileOperation('/project/src/index.ts', 'write');
      expect(result.isHighRisk).toBe(false);
    });
  });

  describe('Action-based checks', () => {
    it('should detect high risk file_write action', () => {
      const result = interceptor.checkAction('file_write', {
        path: '/etc/passwd',
        content: 'test'
      });
      expect(result.isHighRisk).toBe(true);
    });

    it('should detect high risk exec_cmd action', () => {
      const result = interceptor.checkAction('exec_cmd', {
        command: 'git',
        args: ['push', '--force', 'origin', 'main']
      });
      expect(result.isHighRisk).toBe(true);
    });

    it('should allow safe file_read action', () => {
      const result = interceptor.checkAction('file_read', {
        path: '/project/src/index.ts'
      });
      expect(result.isHighRisk).toBe(false);
    });

    it('should allow safe exec_cmd action', () => {
      const result = interceptor.checkAction('exec_cmd', {
        command: 'npm',
        args: ['install']
      });
      expect(result.isHighRisk).toBe(false);
    });
  });

  describe('Custom rules', () => {
    it('should add and check custom rules', () => {
      interceptor.addCustomRule({
        pattern: 'custom dangerous command',
        regex: /dangerous/,
        riskLevel: 'high',
        description: 'This is a dangerous custom command',
        suggestions: ['Do not use this command']
      });

      const result = interceptor.checkCommand('dangerous', ['operation']);
      expect(result.isHighRisk).toBe(true);
      expect(result.match?.pattern).toBe('custom dangerous command');
    });

    it('should remove existing rules', () => {
      const before = interceptor.checkCommand('git', ['push', '--force']);
      expect(before.isHighRisk).toBe(true);

      const removed = interceptor.removeRule('git push --force');
      expect(removed).toBe(true);

      const after = interceptor.checkCommand('git', ['push', '--force']);
      expect(after.isHighRisk).toBe(false);
    });

    it('should get rules by risk level', () => {
      const highRules = interceptor.getRulesByRiskLevel('high');
      expect(highRules.length).toBeGreaterThan(0);

      const mediumRules = interceptor.getRulesByRiskLevel('medium');
      expect(mediumRules.length).toBeGreaterThan(0);

      const lowRules = interceptor.getRulesByRiskLevel('low');
      expect(lowRules.length).toBeGreaterThan(0);
    });
  });

  describe('Suggestions', () => {
    it('should provide suggestions for detected risks', () => {
      const result = interceptor.checkCommand('git', ['push', '--force']);
      expect(result.isHighRisk).toBe(true);
      expect(result.suggestions?.length).toBeGreaterThan(0);
      expect(result.suggestions?.some(s => s.includes('regular git push'))).toBe(true);
    });
  });
});
