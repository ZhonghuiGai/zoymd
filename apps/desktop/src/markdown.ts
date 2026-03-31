import { uiCopy } from './copy';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE_MAP[character]);
}

function sanitizeHref(rawHref: string): string | null {
  const href = rawHref.trim();
  if (!href) {
    return null;
  }

  if (
    href.startsWith('#') ||
    href.startsWith('/') ||
    href.startsWith('./') ||
    href.startsWith('../')
  ) {
    return href;
  }

  try {
    const url = new URL(href, 'https://zoymd.local');
    if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
      return href;
    }
  } catch {
    return null;
  }

  return null;
}

function renderInlineSegment(segment: string): string {
  let html = escapeHtml(segment);

  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, href: string) => {
    const safeHref = sanitizeHref(href);
    const safeLabel = escapeHtml(label);
    if (!safeHref) {
      return safeLabel;
    }

    return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer">${safeLabel}</a>`;
  });

  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  html = html.replace(/(^|[^_])_([^_]+)_(?!_)/g, '$1<em>$2</em>');

  return html;
}

function renderInline(markdown: string): string {
  const parts = markdown.split(/(`[^`]+`)/g);

  return parts
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }

      return renderInlineSegment(part);
    })
    .join('');
}

function renderParagraph(lines: string[]): string {
  return `<p>${lines.map((line) => renderInline(line)).join('<br />')}</p>`;
}

function renderList(type: 'ul' | 'ol', items: string[]): string {
  const content = items.map((item) => `<li>${renderInline(item)}</li>`).join('');
  return `<${type}>${content}</${type}>`;
}

function renderBlockquote(lines: string[]): string {
  const content = lines.map((line) => `<p>${renderInline(line)}</p>`).join('');
  return `<blockquote>${content}</blockquote>`;
}

function renderCodeBlock(lines: string[]): string {
  return `<pre><code>${escapeHtml(lines.join('\n'))}</code></pre>`;
}

export function renderMarkdown(markdown: string): string {
  const source = markdown.replace(/\r\n?/g, '\n').trim();
  if (!source) {
    return uiCopy.emptyPreviewHtml;
  }

  const lines = source.split('\n');
  const blocks: string[] = [];
  const paragraph: string[] = [];
  const blockquote: string[] = [];
  const codeBlock: string[] = [];
  const listItems: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let inCodeBlock = false;

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push(renderParagraph(paragraph));
      paragraph.length = 0;
    }
  };

  const flushBlockquote = (): void => {
    if (blockquote.length > 0) {
      blocks.push(renderBlockquote(blockquote));
      blockquote.length = 0;
    }
  };

  const flushList = (): void => {
    if (listType && listItems.length > 0) {
      blocks.push(renderList(listType, listItems));
      listItems.length = 0;
      listType = null;
    }
  };

  const flushAll = (): void => {
    flushParagraph();
    flushBlockquote();
    flushList();
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (inCodeBlock) {
        blocks.push(renderCodeBlock(codeBlock));
        codeBlock.length = 0;
        inCodeBlock = false;
      } else {
        flushAll();
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBlock.push(line);
      continue;
    }

    if (!trimmed) {
      flushAll();
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      flushAll();
      const level = headingMatch[1].length;
      blocks.push(`<h${level}>${renderInline(headingMatch[2].trim())}</h${level}>`);
      continue;
    }

    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      blocks.push('<hr />');
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      blockquote.push(quoteMatch[1]);
      continue;
    }

    const unorderedMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (unorderedMatch) {
      flushParagraph();
      flushBlockquote();
      if (listType && listType !== 'ul') {
        flushList();
      }
      listType = 'ul';
      listItems.push(unorderedMatch[1]);
      continue;
    }

    const orderedMatch = line.match(/^\s*\d+\.\s+(.*)$/);
    if (orderedMatch) {
      flushParagraph();
      flushBlockquote();
      if (listType && listType !== 'ol') {
        flushList();
      }
      listType = 'ol';
      listItems.push(orderedMatch[1]);
      continue;
    }

    flushBlockquote();
    flushList();
    paragraph.push(trimmed);
  }

  if (inCodeBlock && codeBlock.length > 0) {
    blocks.push(renderCodeBlock(codeBlock));
  }

  flushAll();
  return blocks.join('');
}
