// Minimal inline SVG icon set — self-contained so the extension needs no CDN
// and works fully offline (Nano mode). Line style echoes the Tabler icons used
// in the mockups. All 24x24, stroke = currentColor.

const P = {
  leaf: '<path d="M5 21c.5-4.5 2.5-8 7-10"/><path d="M9 18c6.2 0 10.5-3 11-11 0-1-.5-2-2-2-8 0-13 3-13 9 0 2 1 4 4 4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  brain:
    '<path d="M9 5a3 3 0 0 0-3 3 3 3 0 0 0-1 5 3 3 0 0 0 4 3 2.5 2.5 0 0 0 3 0V5.5A2.5 2.5 0 0 0 9 5z"/><path d="M15 5a3 3 0 0 1 3 3 3 3 0 0 1 1 5 3 3 0 0 1-4 3 2.5 2.5 0 0 1-3 0"/>',
  settings:
    '<path d="M10.3 4.3a1.9 1.9 0 0 1 3.4 0l.3.7a1.9 1.9 0 0 0 2.3 1l.7-.2a1.9 1.9 0 0 1 2.4 2.4l-.2.7a1.9 1.9 0 0 0 1 2.3l.7.3a1.9 1.9 0 0 1 0 3.4l-.7.3a1.9 1.9 0 0 0-1 2.3l.2.7a1.9 1.9 0 0 1-2.4 2.4l-.7-.2a1.9 1.9 0 0 0-2.3 1l-.3.7a1.9 1.9 0 0 1-3.4 0l-.3-.7a1.9 1.9 0 0 0-2.3-1l-.7.2a1.9 1.9 0 0 1-2.4-2.4l.2-.7a1.9 1.9 0 0 0-1-2.3l-.7-.3a1.9 1.9 0 0 1 0-3.4l.7-.3a1.9 1.9 0 0 0 1-2.3l-.2-.7a1.9 1.9 0 0 1 2.4-2.4l.7.2a1.9 1.9 0 0 0 2.3-1z"/><circle cx="12" cy="12" r="2.5"/>',
  'mood-smile':
    '<circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M9 15a3.5 3.5 0 0 0 6 0"/>',
  'message-circle':
    '<path d="M4 18v-6a8 8 0 1 1 4 7l-4 1z"/><path d="M9.5 12h.01M12 12h.01M14.5 12h.01"/>',
  'shield-lock':
    '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><rect x="9.5" y="11" width="5" height="4" rx="1"/><path d="M12 11v-1a1.5 1.5 0 0 0-3 0"/>',
  heart: '<path d="M12 20l-7-7a4 4 0 0 1 7-4 4 4 0 0 1 7 4z"/>',
  microphone:
    '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 4l2 2M14 7l2 2"/>',
  edit: '<path d="M4 20h4l10-10-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M5 7h14M9 7V5h6v2M6 7l1 13h10l1-13"/>',
  'circle-check': '<circle cx="12" cy="12" r="9"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  sparkles:
    '<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z"/><path d="M18 15l.7 1.8L20.5 17.5l-1.8.7L18 20l-.7-1.8L15.5 17.5l1.8-.7z"/>',
  briefcase:
    '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12h18"/>',
  moon: '<path d="M18 15a7 7 0 0 1-9-9 7 7 0 1 0 9 9z"/>',
  download: '<path d="M12 4v10M8 11l4 4 4-4M5 19h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  'cloud-storm':
    '<path d="M6 11a4 4 0 1 1 1-7.9A5 5 0 0 1 17 6a4 4 0 0 1 0 8H7"/><path d="M12 14l-2 4h4l-2 4"/>',
  cloud: '<path d="M6 16a4 4 0 1 1 1-7.9A5 5 0 0 1 17 11a4 4 0 0 1 0 8H7a3 3 0 0 1-1-3z"/>',
  'cloud-fog':
    '<path d="M6 12a4 4 0 1 1 1-7.9A5 5 0 0 1 17 7a4 4 0 0 1 0 8H7"/><path d="M5 18h14M7 21h10"/>',
  'sun-low': '<circle cx="12" cy="14" r="4"/><path d="M12 5v2M5 14H3M21 14h-2M6 8L5 7M18 8l1-1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M6 6l1.5 1.5M16.5 16.5L18 18M6 18l1.5-1.5M16.5 7.5L18 6"/>',
  check: '<path d="M5 12l5 5 9-11"/>',
  users:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 6a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6"/>',
  bed: '<path d="M3 8v11M3 13h18v6M21 13v6M3 13V9a1 1 0 0 1 1-1h9a3 3 0 0 1 3 3v2"/>',
  expand: '<path d="M8 3H3v5M3 3l6 6M16 21h5v-5M21 21l-6-6"/>',
  collapse: '<path d="M9 3v5H4M9 8L3 2M15 21v-5h5M15 16l6 6"/>',
  circle: '<circle cx="12" cy="12" r="7"/>',
  'brand-google':
    '<path d="M20 12h-8v3h4.6a5 5 0 1 1-1.2-5.4"/><path d="M12 12v3"/>',
  note: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h5"/>',
  lifebuoy:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M6.3 6.3l2.9 2.9M14.8 14.8l2.9 2.9M17.7 6.3l-2.9 2.9M9.2 14.8l-2.9 2.9"/>',
  dots: '<circle cx="12" cy="5.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="18.5" r="1.3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
};

export function icon(name, { size = 18, cls = '' } = {}) {
  const body = P[name] || P.circle;
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
