import { readFileSync } from 'node:fs';

// `?raw` gives an empty string here: Vitest stubs CSS imports. Read the file.
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const at = styles.indexOf(`\n${selector} {`);
  if (at === -1) throw new Error(`no rule for ${selector}`);
  const open = styles.indexOf('{', at);
  const close = styles.indexOf('}', open);
  return styles.slice(open + 1, close);
}

describe('the visually-hidden utility (#100)', () => {
  // Absolute positioning would place it at its static position with the page
  // as its containing block, since nothing above it is positioned. Inside a
  // list that scrolls inside itself — the fragments of a digest — the hidden
  // live region of a row then sits far down the document instead of being
  // clipped by the list, and the window itself gets a scrollbar. A fixed box
  // is outside the page's scrollable overflow, whatever is above it.
  it('is fixed, so it cannot escape a scrolling list and lengthen the page', () => {
    const declarations = rule('.visually-hidden');
    expect(declarations).toMatch(/position:\s*fixed/);
    expect(declarations).not.toMatch(/position:\s*absolute/);
  });

  it('is still a pixel, clipped, and out of the way', () => {
    const declarations = rule('.visually-hidden');
    expect(declarations).toMatch(/width:\s*1px/);
    expect(declarations).toMatch(/height:\s*1px/);
    expect(declarations).toMatch(/clip:\s*rect\(0 0 0 0\)/);
    expect(declarations).toMatch(/overflow:\s*hidden/);
  });
});

describe('the toolbar wraps by the buttons, not by the name (#494)', () => {
  // The row breaks lines by each item's flex base size, so the document block
  // must start from 0 (with a floor) for the name to be squeezed before the
  // buttons drop a row; and the ? must share a box with the actions or it is
  // left alone on the next row. Measured in Chrome and Firefox; jsdom has no
  // layout, so this only keeps the declarations from being lost.
  /** The declarations of the first rule for `selector` inside the media block that opens with `query`. */
  function inMedia(query: string, selector: string): string {
    const from = styles.indexOf(`@media ${query} {`);
    if (from === -1) throw new Error(`no media block ${query}`);
    const at = styles.indexOf(`\n  ${selector} {`, from);
    if (at === -1) throw new Error(`no ${selector} in ${query}`);
    const open = styles.indexOf('{', at);
    return styles.slice(open + 1, styles.indexOf('}', open));
  }

  it('starts the document block from nothing, with a floor, above the phone', () => {
    const declarations = inMedia('(min-width: 601px)', '.toolbar__doc');
    expect(declarations).toMatch(/flex:\s*1 1 0;/);
    expect(declarations).toMatch(/min-width:\s*4rem/);
  });

  it('lets the size and shape give way, with an ellipsis, before the name does', () => {
    const declarations = inMedia('(min-width: 601px)', '.toolbar__meta');
    expect(declarations).toMatch(/min-width:\s*0/);
    expect(declarations).toMatch(/overflow:\s*hidden/);
    expect(declarations).toMatch(/text-overflow:\s*ellipsis/);
    expect(Number(/flex-shrink:\s*(\d+)/.exec(declarations)?.[1])).toBeGreaterThan(1000);
  });

  it('puts the actions and the ? in one right-aligned box, which is no box on a phone', () => {
    expect(rule('.toolbar__end')).toMatch(/margin-left:\s*auto/);
    expect(inMedia('(max-width: 600px)', '.toolbar__end')).toMatch(/display:\s*contents/);
    expect(inMedia('(max-width: 600px)', '.toolbar__actions')).toMatch(/margin-left:\s*auto/);
  });
});

describe('the view switch menu (#495)', () => {
  // The toolbar renders the menu or the three-way control by VIEW_MENU_QUERY,
  // so the stylesheet may not hide one with the other's media query: a rule
  // on the query would bring back two copies of the control.
  it('has no stylesheet rule of its own on the 900 px it changes at', () => {
    expect(styles).not.toMatch(/@media[^{]*max-width:\s*899px/);
  });

  it('shows the drawing on its button below 900 px, inside the icon range', () => {
    expect(styles).toMatch(
      /@media \(min-width: 601px\) and \(max-width: 1160px\) \{\s*\.toolbar__icon/,
    );
  });
});
