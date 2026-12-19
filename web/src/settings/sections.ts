/** The Settings sections, in the order the sheet's rail lists them. */

export type SectionId = 'appearance' | 'editor' | 'security' | 'backup' | 'trash' | 'about';

export interface Section {
  id: SectionId;
  label: string;
  icon: string;
}

export const SECTIONS: Section[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'editor', label: 'Editor', icon: 'edit_note' },
  { id: 'security', label: 'Security', icon: 'lock' },
  { id: 'backup', label: 'Backup & restore', icon: 'backup' },
  { id: 'trash', label: 'Trash', icon: 'delete' },
  { id: 'about', label: 'About', icon: 'info' },
];

/** The section an id names; one it doesn't know opens the first. */
export function sectionFor(id: string): Section {
  return SECTIONS.find((s) => s.id === id) ?? SECTIONS[0];
}
