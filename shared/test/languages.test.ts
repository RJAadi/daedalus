import { describe, it, expect } from 'vitest';
import { LANGUAGES, languageFromFence } from '../src/languages';

describe('LANGUAGES', () => {
  it('has the correct labels', () => {
    const labels = LANGUAGES.map((l) => l.label);
    expect(labels).toEqual([
      'Shell',
      'PowerShell',
      'JSON',
      'YAML',
      'Python',
      'JavaScript',
      'TypeScript',
      'Go',
      'SQL',
      'Terraform (HCL)',
      'Dockerfile',
      'XML/HTML',
      'Markdown',
      'Plain text',
    ]);
  });

  it('has the correct language ids', () => {
    const ids = LANGUAGES.map((l) => l.id);
    expect(ids).toEqual([
      'shell',
      'powershell',
      'json',
      'yaml',
      'python',
      'javascript',
      'typescript',
      'go',
      'sql',
      'hcl',
      'dockerfile',
      'xml',
      'markdown',
      'plain',
    ]);
  });
});

describe('languageFromFence', () => {
  it('maps sh/bash/zsh → shell', () => {
    expect(languageFromFence('sh')).toBe('shell');
    expect(languageFromFence('bash')).toBe('shell');
    expect(languageFromFence('zsh')).toBe('shell');
  });

  it('maps ps1/pwsh → powershell', () => {
    expect(languageFromFence('ps1')).toBe('powershell');
    expect(languageFromFence('pwsh')).toBe('powershell');
  });

  it('maps yml → yaml', () => {
    expect(languageFromFence('yml')).toBe('yaml');
  });

  it('maps tf/terraform → hcl', () => {
    expect(languageFromFence('tf')).toBe('hcl');
    expect(languageFromFence('terraform')).toBe('hcl');
  });

  it('maps html/svg → xml', () => {
    expect(languageFromFence('html')).toBe('xml');
    expect(languageFromFence('svg')).toBe('xml');
  });

  it('maps txt → plain', () => {
    expect(languageFromFence('txt')).toBe('plain');
  });

  it('returns null for unknown', () => {
    expect(languageFromFence('unknown')).toBe(null);
    expect(languageFromFence('foobar')).toBe(null);
    expect(languageFromFence('')).toBe(null);
  });

  it('is case-insensitive', () => {
    expect(languageFromFence('PYTHON')).toBe('python');
    expect(languageFromFence('JavaScript')).toBe('javascript');
    expect(languageFromFence('Go')).toBe('go');
  });

  it('handles exact language id matches', () => {
    expect(languageFromFence('shell')).toBe('shell');
    expect(languageFromFence('python')).toBe('python');
    expect(languageFromFence('javascript')).toBe('javascript');
    expect(languageFromFence('typescript')).toBe('typescript');
    expect(languageFromFence('go')).toBe('go');
    expect(languageFromFence('sql')).toBe('sql');
    expect(languageFromFence('hcl')).toBe('hcl');
    expect(languageFromFence('json')).toBe('json');
    expect(languageFromFence('yaml')).toBe('yaml');
    expect(languageFromFence('markdown')).toBe('markdown');
  });
});
