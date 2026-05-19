import type { DaemonActionType, HighRiskMatch, RiskLevel } from './daemonProtocol.js';

export interface HighRiskCheckResult {
  isHighRisk: boolean;
  match?: HighRiskMatch;
  suggestions?: string[];
}

export interface RiskRule {
  pattern: string;
  regex?: RegExp;
  riskLevel: RiskLevel;
  description: string;
  suggestions: string[];
}

export interface HighRiskInterceptorOptions {
  customRules?: RiskRule[];
  enableFileRules?: boolean;
  enableCommandRules?: boolean;
}

export class HighRiskInterceptor {
  private rules: RiskRule[];
  private enableFileRules: boolean;
  private enableCommandRules: boolean;

  constructor(options: HighRiskInterceptorOptions = {}) {
    this.enableFileRules = options.enableFileRules ?? true;
    this.enableCommandRules = options.enableCommandRules ?? true;
    this.rules = [
      ...this.buildDefaultCommandRules(),
      ...this.buildDefaultFileRules(),
      ...(options.customRules || []),
    ];
  }

  private buildDefaultCommandRules(): RiskRule[] {
    return [
      {
        pattern: 'git push --force',
        regex: /git\s+push\s+.*(-f|--force)/i,
        riskLevel: 'high',
        description: 'Force push can overwrite remote history irreversibly',
        suggestions: [
          'Use regular git push instead',
          'Consider creating a new branch instead of rewriting history',
          'Confirm with team members before force push'
        ],
      },
      {
        pattern: 'rm -rf /',
        regex: /rm\s+(-rf?|--recursive)\s+(\/|\.\.|\*)/i,
        riskLevel: 'high',
        description: 'Dangerous recursive deletion can cause data loss',
        suggestions: [
          'Double-check the path before deletion',
          'Use --dry-run or preview mode if available',
          'Consider backing up data before deletion'
        ],
      },
      {
        pattern: 'Windows delete force',
        regex: /(rmdir\s+\/s\s+\/q|del\s+\/s\s+\/q|rd\s+\/s\s+\/q)/i,
        riskLevel: 'high',
        description: 'Force recursive deletion on Windows',
        suggestions: [
          'Verify the target directory',
          'Consider using Windows Recycle Bin compatible tools'
        ],
      },
      {
        pattern: 'chmod 777',
        regex: /chmod\s+777/,
        riskLevel: 'medium',
        description: 'Overly permissive file permissions',
        suggestions: [
          'Use more restrictive permissions like 755 or 644',
          'Consider using ACLs for fine-grained control'
        ],
      },
      {
        pattern: 'sudo',
        regex: /^sudo\s+/,
        riskLevel: 'medium',
        description: 'Command requires elevated privileges',
        suggestions: [
          'Verify the command is necessary and safe',
          'Consider using least privilege principles'
        ],
      },
      {
        pattern: 'format command',
        regex: /format\s+[a-zA-Z]:|mkfs\.|diskpart/i,
        riskLevel: 'high',
        description: 'Disk formatting commands can cause data loss',
        suggestions: [
          'Backup all important data first',
          'Double-check the disk/partition identifier'
        ],
      },
      {
        pattern: 'system shutdown',
        regex: /(shutdown\s+(-s|-r)|reboot|halt|poweroff)/i,
        riskLevel: 'medium',
        description: 'System power management commands',
        suggestions: [
          'Verify this is the intended system',
          'Check for running processes that may be affected'
        ],
      },
      {
        pattern: 'SQL DROP/DELETE/TRUNCATE',
        regex: /(DROP\s+(TABLE|DATABASE|INDEX)|DELETE\s+FROM|TRUNCATE\s+(TABLE\s+)?[A-Za-z_])/i,
        riskLevel: 'high',
        description: 'Destructive SQL operations',
        suggestions: [
          'Backup the database first',
          'Use transaction and verify changes before commit',
          'Consider using soft delete instead of hard delete'
        ],
      },
      {
        pattern: 'npm publish',
        regex: /npm\s+publish/,
        riskLevel: 'medium',
        description: 'Publishing to package registry',
        suggestions: [
          'Verify package version and content',
          'Check for sensitive data in package files',
          'Consider using --dry-run first'
        ],
      },
      {
        pattern: 'docker run privileged',
        regex: /docker\s+run\s+.*--privileged/,
        riskLevel: 'high',
        description: 'Running container with elevated privileges',
        suggestions: [
          'Use specific capabilities instead of --privileged',
          'Consider using user namespace remapping'
        ],
      },
      {
        pattern: 'kubectl delete',
        regex: /kubectl\s+delete/,
        riskLevel: 'medium',
        description: 'Deleting Kubernetes resources',
        suggestions: [
          'Use kubectl get to verify resources first',
          'Consider using --dry-run=client'
        ],
      },
      {
        pattern: 'terraform apply',
        regex: /terraform\s+apply(?!\s+--dry-run)/,
        riskLevel: 'medium',
        description: 'Applying infrastructure changes',
        suggestions: [
          'Run terraform plan first and review changes',
          'Consider using -target for targeted changes'
        ],
      },
      {
        pattern: 'curl/wget download',
        regex: /(curl|wget)\s+.*https?:\/\//,
        riskLevel: 'low',
        description: 'Downloading content from network',
        suggestions: [
          'Verify the source URL is trusted',
          'Consider checksumming downloaded files'
        ],
      },
    ];
  }

  private buildDefaultFileRules(): RiskRule[] {
    return [
      {
        pattern: '/etc/ system config',
        regex: /\/etc\//,
        riskLevel: 'high',
        description: 'Modifying system configuration files',
        suggestions: [
          'Backup files before modification',
          'Use sudoedit or appropriate tools',
          'Test changes in a non-production environment'
        ],
      },
      {
        pattern: 'Windows system32',
        regex: /[\\/]system32[\\/]/i,
        riskLevel: 'high',
        description: 'Modifying Windows system files',
        suggestions: [
          'Use Windows built-in tools for system configuration',
          'Create a system restore point before changes'
        ],
      },
      {
        pattern: 'SSH keys',
        regex: /\.ssh[\\/](id_rsa|id_ed25519|known_hosts)/,
        riskLevel: 'high',
        description: 'Accessing or modifying SSH keys',
        suggestions: [
          'Never share or commit private keys',
          'Verify the operation is intentional'
        ],
      },
      {
        pattern: '.env files',
        regex: /\.env(\.|$)/,
        riskLevel: 'medium',
        description: 'Modifying environment files with secrets',
        suggestions: [
          'Never commit .env files to version control',
          'Use secret management solutions for production'
        ],
      },
      {
        pattern: 'package manager config',
        regex: /(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.toml|go\.mod)/,
        riskLevel: 'low',
        description: 'Modifying dependency files',
        suggestions: [
          'Run dependency audits after changes',
          'Verify license compatibility'
        ],
      },
    ];
  }

  checkAction(action: DaemonActionType, details: Record<string, unknown>): HighRiskCheckResult {
    let combined: string;
    
    if (action === 'exec_cmd') {
      const command = (details.command as string) || '';
      const args = (details.args as string[]) || [];
      combined = `${command} ${args.join(' ')}`.toLowerCase();
    } else {
      const detailsStr = typeof details === 'string' ? details : JSON.stringify(details);
      const detailsLower = detailsStr.toLowerCase();
      combined = `${action} ${detailsLower}`;
    }

    const applicableRules = this.filterApplicableRules(action);

    for (const rule of applicableRules) {
      if (this.matchesRule(rule, combined, action, details)) {
        return {
          isHighRisk: true,
          match: {
            pattern: rule.pattern,
            riskLevel: rule.riskLevel,
            description: rule.description,
          },
          suggestions: rule.suggestions,
        };
      }
    }

    return { isHighRisk: false };
  }

  private filterApplicableRules(action: DaemonActionType): RiskRule[] {
    const commandActions: DaemonActionType[] = ['exec_cmd'];
    const fileActions: DaemonActionType[] = ['file_write', 'file_delete', 'dir_delete'];

    const fileRulePatterns: string[] = ['/etc/', 'system32', '.ssh/', '.env', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'Cargo.toml', 'go.mod'];
    const isFileRule = (rule: RiskRule): boolean => {
      const pattern = rule.pattern.toLowerCase();
      let matchesPattern = false;
      for (const p of fileRulePatterns) {
        if (pattern.includes(p.toLowerCase())) {
          matchesPattern = true;
          break;
        }
      }
      return matchesPattern ||
        (rule.regex?.source.includes('etc') ?? false) ||
        (rule.regex?.source.includes('system32') ?? false) ||
        (rule.regex?.source.includes('\\.ssh') ?? false) ||
        (rule.regex?.source.includes('\\.env') ?? false);
    };

    return this.rules.filter(rule => {
      const isFileRuleFlag = isFileRule(rule);
      
      if (commandActions.includes(action) && isFileRuleFlag && !rule.pattern.toLowerCase().includes('command')) {
        return false;
      }
      if (fileActions.includes(action) && !isFileRuleFlag) {
        return false;
      }
      return true;
    });
  }

  private matchesRule(
    rule: RiskRule,
    combined: string,
    action: DaemonActionType,
    details: Record<string, unknown>
  ): boolean {
    if (rule.regex && rule.regex.test(combined)) {
      return true;
    }

    if (action === 'file_write' || action === 'file_delete' || action === 'dir_delete') {
      const path = (details.path as string)?.toLowerCase() || '';
      if (rule.regex?.test(path)) {
        return true;
      }
    }

    if (action === 'exec_cmd') {
      const command = (details.command as string)?.toLowerCase() || '';
      if (rule.regex?.test(command)) {
        return true;
      }
    }

    return false;
  }

  checkFileOperation(path: string, operation: 'read' | 'write' | 'delete'): HighRiskCheckResult {
    const pathLower = path.toLowerCase();

    for (const rule of this.rules) {
      if (rule.regex?.test(pathLower)) {
        return {
          isHighRisk: true,
          match: {
            pattern: rule.pattern,
            riskLevel: rule.riskLevel,
            description: `${operation.toUpperCase()} operation: ${rule.description}`,
          },
          suggestions: rule.suggestions,
        };
      }
    }

    return { isHighRisk: false };
  }

  checkCommand(command: string, args?: string[]): HighRiskCheckResult {
    const fullCommand = `${command} ${args?.join(' ') || ''}`.toLowerCase();

    for (const rule of this.rules) {
      if (rule.regex?.test(fullCommand)) {
        return {
          isHighRisk: true,
          match: {
            pattern: rule.pattern,
            riskLevel: rule.riskLevel,
            description: rule.description,
          },
          suggestions: rule.suggestions,
        };
      }
    }

    return { isHighRisk: false };
  }

  addCustomRule(rule: RiskRule): void {
    this.rules.push(rule);
  }

  removeRule(pattern: string): boolean {
    const index = this.rules.findIndex(r => r.pattern === pattern);
    if (index !== -1) {
      this.rules.splice(index, 1);
      return true;
    }
    return false;
  }

  getAllRules(): RiskRule[] {
    return [...this.rules];
  }

  getRulesByRiskLevel(level: RiskLevel): RiskRule[] {
    return this.rules.filter(r => r.riskLevel === level);
  }
}
