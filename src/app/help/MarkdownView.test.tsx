// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './MarkdownView';

function renderMd(md: string) {
  return render(<Markdown markdown={md} onNavigate={() => undefined} onAnchor={() => undefined} />);
}

describe('Markdown links', () => {
  it('renders an https link as an anchor', () => {
    renderMd('[ok](https://example.org)');
    expect(screen.getByRole('link', { name: 'ok' }).getAttribute('href')).toBe(
      'https://example.org',
    );
  });

  it('renders unsafe schemes as plain text', () => {
    const { container } = renderMd(
      '[a](javascript:alert(1)) [b](JaVaScRiPt:x) [c](data:text/html,x)',
    );
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('a');
  });
});
