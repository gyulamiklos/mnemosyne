/**
 * The one icon set: outline, 1.75 px on a 20 px box. Icons are decoration for the reader;
 * the control around them carries the name (IconButton takes it as `label`).
 */
const PATHS = {
  // the tabs
  scan: 'M3 7V4.5A1.5 1.5 0 014.5 3H7M13 3h2.5A1.5 1.5 0 0117 4.5V7M17 13v2.5a1.5 1.5 0 01-1.5 1.5H13M7 17H4.5A1.5 1.5 0 013 15.5V13M3 10h14',
  faces: 'M10 10.5a3.25 3.25 0 100-6.5 3.25 3.25 0 000 6.5zM4 17c.4-3 2.8-4.5 6-4.5s5.6 1.5 6 4.5',
  photo: 'M4 3.5h12A1.5 1.5 0 0117.5 5v10a1.5 1.5 0 01-1.5 1.5H4A1.5 1.5 0 012.5 15V5A1.5 1.5 0 014 3.5zM2.5 13.5l4-4 3.5 3.5 2.5-2.5 5 4.5M12.75 7.5h.01',
  calendar: 'M4.5 4.5h11A1.5 1.5 0 0117 6v9.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 15.5V6a1.5 1.5 0 011.5-1.5zM3 8.5h14M6.75 2.5v3.5M13.25 2.5v3.5',
  tree: 'M7.5 2.5h5v4h-5zM2.5 13.5h5v4h-5zM12.5 13.5h5v4h-5zM10 6.5V10M5 13.5V10h10v3.5',
  document: 'M11.5 2.5H6A1.5 1.5 0 004.5 4v12A1.5 1.5 0 006 17.5h8a1.5 1.5 0 001.5-1.5V6.5zM11.5 2.5v4h4M7.5 10.5h5M7.5 13.5h5',
  network: 'M4.5 12.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zM15.5 6.75a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zM15.5 17.75a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zM6.5 9l7-3.5M6.5 11l7 3.5',
  // actions
  search: 'M9 15A6 6 0 109 3a6 6 0 000 12zM17 17l-3.7-3.7',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  close: 'M5 5l10 10M15 5L5 15',
  check: 'M4 10.5l4 4 8-9',
  edit: 'M12.5 4.5l3 3M4 16l.75-3.25 8.5-8.5a1.4 1.4 0 012 0l.5.5a1.4 1.4 0 010 2l-8.5 8.5z',
  trash: 'M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 10.6a1.5 1.5 0 001.5 1.4h5.4a1.5 1.5 0 001.5-1.4L15 5.5M8.25 9v5M11.75 9v5',
  download: 'M10 3v9.5M6 8.75l4 4 4-4M3.5 14v1.5A1.5 1.5 0 005 17h10a1.5 1.5 0 001.5-1.5V14',
  upload: 'M10 12.5V3M6 6.75l4-4 4 4M3.5 14v1.5A1.5 1.5 0 005 17h10a1.5 1.5 0 001.5-1.5V14',
  share: 'M5 12.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zM15 7a2.25 2.25 0 100-4.5A2.25 2.25 0 0015 7zM15 17.5A2.25 2.25 0 1015 13a2.25 2.25 0 000 4.5zM7 9l6-3M7 11l6 3',
  refresh: 'M16.5 8A7 7 0 004 6.5L3 8M3 4v4h4M3.5 12a7 7 0 0012.5 1.5l1-1.5M17 16v-4h-4',
  filter: 'M3 4.5h14l-5.5 6.5v5L8.5 17.5V11z',
  text: 'M3.5 5h13M3.5 10h13M3.5 15h8',
  split: 'M10 17v-6L4.5 5.5M10 11l5.5-5.5M4.5 9V5.5H8M12 5.5h3.5V9',
  sparkle: 'M8.5 3l1.5 4.5L14.5 9 10 10.5 8.5 15 7 10.5 2.5 9 7 7.5zM15.5 12.5l.7 2.1 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z',
  merge: 'M3.5 6.5h12M12.5 3.5l3 3-3 3M16.5 13.5h-12M7.5 10.5l-3 3 3 3',
  pin: 'M7.5 3h5l-.75 5 3 2.5v1.5h-9.5v-1.5l3-2.5zM10 12v5',
  // arrows
  'chevron-down': 'M5 7.5l5 5 5-5',
  'chevron-up': 'M5 12.5l5-5 5 5',
  'chevron-right': 'M7.5 5l5 5-5 5',
  'chevron-left': 'M12.5 5l-5 5 5 5',
  first: 'M14.5 5l-5 5 5 5M5.5 5v10',
  last: 'M5.5 5l5 5-5 5M14.5 5v10',
  // views
  list: 'M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01',
  grid: 'M3 3.5h8v6H3zM13.5 3.5H17v6h-3.5zM3 12h3.5v5H3zM9 12h8v5H9z',
  sidebar: 'M4 3.5h12A1.5 1.5 0 0117.5 5v10a1.5 1.5 0 01-1.5 1.5H4A1.5 1.5 0 012.5 15V5A1.5 1.5 0 014 3.5zM7.5 3.5v13',
  expand: 'M11.5 3.5h5v5M16.5 3.5l-5.5 5.5M8.5 16.5h-5v-5M3.5 16.5L9 11',
  chart: 'M3.5 16.5h13M6 13.5v-4M10 13.5v-9M14 13.5v-6',
  // things and states
  star: 'M10 3l2.1 4.4 4.9.65-3.55 3.4.85 4.8L10 13.95l-4.3 2.3.85-4.8L3 8.05l4.9-.65z',
  folder: 'M2.5 6A1.5 1.5 0 014 4.5h3.5l2 2H16A1.5 1.5 0 0117.5 8v6.5A1.5 1.5 0 0116 16H4a1.5 1.5 0 01-1.5-1.5z',
  people: 'M7.5 9.5a2.75 2.75 0 100-5.5 2.75 2.75 0 000 5.5zM2.5 16c.3-2.7 2.2-4.25 5-4.25s4.7 1.55 5 4.25M12.75 4.25a2.75 2.75 0 010 5M14.5 12c1.7.6 2.75 1.95 3 4',
  copy: 'M8.5 7H15a1.5 1.5 0 011.5 1.5V15a1.5 1.5 0 01-1.5 1.5H8.5A1.5 1.5 0 017 15V8.5A1.5 1.5 0 018.5 7zM4.5 13A1.5 1.5 0 013.5 11.5V5A1.5 1.5 0 015 3.5h6.5A1.5 1.5 0 0113 4.5',
  lock: 'M5.5 9h9A1.5 1.5 0 0116 10.5v5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 014 15.5v-5A1.5 1.5 0 015.5 9zM6.75 9V6.25a3.25 3.25 0 016.5 0V9',
  'lock-open': 'M5.5 9h9A1.5 1.5 0 0116 10.5v5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 014 15.5v-5A1.5 1.5 0 015.5 9zM6.75 9V6.25a3.25 3.25 0 016.4-.75',
  settings: 'M3 6h7M14.5 6H17M3 14h2.5M10 14h7M12.25 8.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5zM7.75 16.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5z',
  info: 'M10 17a7 7 0 100-14 7 7 0 000 14zM10 9.5v4M10 6.5h.01',
  warning: 'M10 3.5l7.25 12.75H2.75zM10 8.5v3.5M10 14.25h.01',
  home: 'M3 9l7-6 7 6v7a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 013 16zM8 17.5v-5h4v5',
  target: 'M10 14.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3',
  sun: 'M10 13.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM10 1.75v1.5M10 16.75v1.5M1.75 10h1.5M16.75 10h1.5M4.2 4.2l1 1M14.8 14.8l1 1M15.8 4.2l-1 1M5.2 14.8l-1 1',
  moon: 'M16.75 11.6A7 7 0 118.4 3.25a5.6 5.6 0 008.35 8.35z',
  power: 'M10 3v6.5M6 5.25a6.5 6.5 0 108 0',
  'photo-off': 'M6.5 3.5H16A1.5 1.5 0 0117.5 5v9.5M15.5 16.5H4A1.5 1.5 0 012.5 15V5.5M2.5 13.5l4-4 3.5 3.5M3 3l14 14',
} as const

export type IconName = keyof typeof PATHS
export const ICON_NAMES = Object.keys(PATHS) as IconName[]

export function Icon({ name, className = 'w-4 h-4' }: { name: IconName; className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

export function Spinner({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={`shrink-0 animate-spin ${className}`} viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" opacity="0.25" />
      <path d="M17 10a7 7 0 00-7-7" />
    </svg>
  )
}
