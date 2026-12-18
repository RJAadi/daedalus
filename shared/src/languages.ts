/**
 * Code block language definitions and fence string mapping.
 */

import type { LanguageId } from './types';

export interface Language {
  id: LanguageId;
  label: string;
  aliases: string[];
  defaultIndent?: 2;
}

/** All supported languages with their labels and aliases */
export const LANGUAGES: Language[] = [
  {
    id: 'shell',
    label: 'Shell',
    aliases: ['sh', 'bash', 'zsh'],
  },
  {
    id: 'powershell',
    label: 'PowerShell',
    aliases: ['ps1', 'pwsh'],
  },
  {
    id: 'json',
    label: 'JSON',
    aliases: [],
    defaultIndent: 2,
  },
  {
    id: 'yaml',
    label: 'YAML',
    aliases: ['yml'],
    defaultIndent: 2,
  },
  {
    id: 'python',
    label: 'Python',
    aliases: ['py'],
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    aliases: ['js'],
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    aliases: ['ts'],
  },
  {
    id: 'go',
    label: 'Go',
    aliases: ['golang'],
  },
  {
    id: 'sql',
    label: 'SQL',
    aliases: [],
  },
  {
    id: 'hcl',
    label: 'Terraform (HCL)',
    aliases: ['tf', 'terraform'],
  },
  {
    id: 'dockerfile',
    label: 'Dockerfile',
    aliases: ['docker'],
  },
  {
    id: 'xml',
    label: 'XML/HTML',
    aliases: ['html', 'svg'],
  },
  {
    id: 'markdown',
    label: 'Markdown',
    aliases: ['md'],
  },
  {
    id: 'plain',
    label: 'Plain text',
    aliases: ['text', 'txt'],
  },
];

/**
 * Map a fence info string (e.g., from a markdown code block) to a LanguageId.
 * @param info - The fence string (case-insensitive)
 * @returns The LanguageId, or null if unknown
 */
export function languageFromFence(info: string): LanguageId | null {
  const normalized = info.toLowerCase().trim();
  if (!normalized) return null;

  // Check exact id match first
  const exactMatch = LANGUAGES.find((lang) => lang.id === normalized);
  if (exactMatch) return exactMatch.id;

  // Check aliases
  const aliasMatch = LANGUAGES.find((lang) => lang.aliases.includes(normalized));
  if (aliasMatch) return aliasMatch.id;

  return null;
}
