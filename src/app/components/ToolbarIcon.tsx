import type { ReactNode } from 'react';

/** Line drawings for the toolbar's buttons at the width where their words are dropped (#489). */
const PATHS = {
  file: 'M4 1.5h5l3 3v10H4zM9 1.5v3h3',
  format: 'M2 13 5.5 3 9 13M3.4 9.5h4.2M10.5 13V8.5a2 2 0 0 1 3.5-1.3M10.5 10.5h3.5',
  edits: 'M3 13l.5-3L11 2.5l2.5 2.5L6 12.5zM9.5 4l2.5 2.5',
  complement: 'M2 5.5h12M2 10.5h12M5 3v2.5M8 3v2.5M11 3v2.5M5 10.5V13M8 10.5V13M11 10.5V13',
  translations: 'M2 12.5 5 3.5l3 9M3 9.5h4M10 4h4M10 8h4M10 12h4',
  cutSites: 'M8 1.5v13M3.5 3.5l9 9M12.5 3.5l-9 9',
  // The three views (#495): lines of text, a ring with its origin tick, and the two side by side.
  viewSequence: 'M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h7',
  viewMap: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 1v3.5',
  viewBoth: 'M2 3h12v10H2zM7 3v10M9 6h3M9 8.5h3M9 11h3',
} as const;

export type ToolbarIconName = keyof typeof PATHS;

/**
 * A toolbar button's content: the words, and a drawing that stands in for
 * them where the toolbar is narrow (`.toolbar__label` and `.toolbar__icon`,
 * switched by one media query in styles.css). The button must carry its own
 * `aria-label`, since the hidden words leave it unnamed.
 */
export function ToolbarContent({
  icon,
  children,
}: {
  readonly icon: ToolbarIconName;
  readonly children: ReactNode;
}) {
  return (
    <>
      <svg className="toolbar__icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={PATHS[icon]} />
      </svg>
      <span className="toolbar__label">{children}</span>
    </>
  );
}
