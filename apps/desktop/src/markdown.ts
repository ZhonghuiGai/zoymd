import { uiCopy } from './copy';
import { isMarkdownPath, resolveDocumentPath } from './paths';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

type TableAlignment = 'left' | 'center' | 'right' | null;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPE_MAP[character]);
}

function splitLinkDestination(rawTarget: string): string {
  return rawTarget.trim().replace(/\s+"[^"]*"$/, '');
}

function sanitizeExternalHref(rawHref: string): string | null {
  const href = splitLinkDestination(rawHref);
  if (!href) {
    return null;
  }

  if (href.startsWith('#')) {
    return href;
  }

  try {
    const url = new URL(href);
    if (['http:', 'https:', 'mailto:'].includes(url.protocol)) {
      return href;
    }
  } catch {
    return null;
  }

  return null;
}

function resolveImageSource(documentPath: string | null, rawTarget: string): {
  localPath: string | null;
  source: string | null;
} {
  const target = splitLinkDestination(rawTarget);
  if (!target) {
    return { localPath: null, source: null };
  }

  if (target.startsWith('data:') || target.startsWith('blob:')) {
    return { localPath: null, source: target };
  }

  return {
    localPath: resolveDocumentPath(documentPath, target),
    source: null
  };
}

function renderLink(label: string, rawHref: string, documentPath: string | null): string {
  const safeLabel = escapeHtml(label);
  const externalHref = sanitizeExternalHref(rawHref);
  if (externalHref) {
    return `<a href="${escapeHtml(externalHref)}" data-external-link="${escapeHtml(externalHref)}">${safeLabel}</a>`;
  }

  const resolvedPath = resolveDocumentPath(documentPath, rawHref);
  if (!resolvedPath) {
    return safeLabel;
  }

  if (isMarkdownPath(resolvedPath)) {
    return `<a href="#" data-document-link="${escapeHtml(resolvedPath)}">${safeLabel}</a>`;
  }

  return `<a href="${escapeHtml(resolvedPath)}">${safeLabel}</a>`;
}

function renderImage(alt: string, rawSrc: string, documentPath: string | null): string {
  const imageSource = resolveImageSource(documentPath, rawSrc);
  if (imageSource.source) {
    return `<img src="${escapeHtml(imageSource.source)}" alt="${escapeHtml(alt)}" decoding="sync" />`;
  }

  if (imageSource.localPath) {
    return `<img data-local-image="${escapeHtml(imageSource.localPath)}" alt="${escapeHtml(alt)}" decoding="sync" />`;
  }

  return escapeHtml(alt);
}

function renderInlineSegment(segment: string, documentPath: string | null): string {
  const tokens: string[] = [];
  const tokenizedSegment = segment
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt: string, src: string) => {
      const token = `@@TOKEN_${tokens.length}@@`;
      tokens.push(renderImage(alt, src, documentPath));
      return token;
    })
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, href: string) => {
      const token = `@@TOKEN_${tokens.length}@@`;
      tokens.push(renderLink(label, href, documentPath));
      return token;
    })
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_match, href: string) => {
      const externalHref = sanitizeExternalHref(href);
      if (!externalHref) {
        return href;
      }

      const token = `@@TOKEN_${tokens.length}@@`;
      tokens.push(
        `<a href="${escapeHtml(externalHref)}" data-external-link="${escapeHtml(externalHref)}">${escapeHtml(href)}</a>`
      );
      return token;
    });

  let html = escapeHtml(tokenizedSegment);
  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  html = html.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  html = html.replace(/(^|[^_])_([^_]+)_(?!_)/g, '$1<em>$2</em>');

  return html.replace(/@@TOKEN_(\d+)@@/g, (_match, index: string) => {
    return tokens[Number(index)] ?? '';
  });
}

function renderInline(markdown: string, documentPath: string | null): string {
  const parts = markdown.split(/(`[^`]+`)/g);

  return parts
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }

      return renderInlineSegment(part, documentPath);
    })
    .join('');
}

function renderParagraph(lines: string[], documentPath: string | null): string {
  return `<p>${lines.map((line) => renderInline(line, documentPath)).join('<br />')}</p>`;
}

function renderList(type: 'ul' | 'ol', items: string[], documentPath: string | null): string {
  const content = items.map((item) => `<li>${renderInline(item, documentPath)}</li>`).join('');
  return `<${type}>${content}</${type}>`;
}

function renderBlockquote(lines: string[], documentPath: string | null): string {
  const content = lines.map((line) => `<p>${renderInline(line, documentPath)}</p>`).join('');
  return `<blockquote>${content}</blockquote>`;
}

function renderCodeBlock(lines: string[]): string {
  return `<pre><code>${escapeHtml(lines.join('\n'))}</code></pre>`;
}

function parseTableCells(line: string): string[] {
  let normalized = line.trim();
  if (normalized.startsWith('|')) {
    normalized = normalized.slice(1);
  }
  if (normalized.endsWith('|')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized.split('|').map((cell) => cell.trim());
}

function isTableDelimiterLine(line: string): boolean {
  const cells = parseTableCells(line);
  return cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isTableBlock(headerLine: string, delimiterLine: string | undefined): boolean {
  if (!delimiterLine || !headerLine.includes('|')) {
    return false;
  }

  const headerCells = parseTableCells(headerLine);
  const delimiterCells = parseTableCells(delimiterLine);

  return (
    headerCells.length > 1 &&
    headerCells.length === delimiterCells.length &&
    isTableDelimiterLine(delimiterLine)
  );
}

function tableAlignment(cell: string): TableAlignment {
  const trimmed = cell.trim();
  if (trimmed.startsWith(':') && trimmed.endsWith(':')) {
    return 'center';
  }

  if (trimmed.endsWith(':')) {
    return 'right';
  }

  if (trimmed.startsWith(':')) {
    return 'left';
  }

  return null;
}

function alignmentAttribute(alignment: TableAlignment): string {
  return alignment ? ` style="text-align: ${alignment};"` : '';
}

function renderTable(
  headerLine: string,
  delimiterLine: string,
  bodyLines: string[],
  documentPath: string | null
): string {
  const headers = parseTableCells(headerLine);
  const alignments = parseTableCells(delimiterLine).map(tableAlignment);
  const headerHtml = headers
    .map((cell, index) => `<th${alignmentAttribute(alignments[index] ?? null)}>${renderInline(cell, documentPath)}</th>`)
    .join('');

  const bodyHtml = bodyLines
    .map((line) => {
      const cells = parseTableCells(line);
      const rowHtml = headers
        .map((_, index) => {
          const content = cells[index] ?? '';
          return `<td${alignmentAttribute(alignments[index] ?? null)}>${renderInline(content, documentPath)}</td>`;
        })
        .join('');

      return `<tr>${rowHtml}</tr>`;
    })
    .join('');

  return `<table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
}

export function renderMarkdown(markdown: string, documentPath: string | null = null): string {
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
      blocks.push(renderParagraph(paragraph, documentPath));
      paragraph.length = 0;
    }
  };

  const flushBlockquote = (): void => {
    if (blockquote.length > 0) {
      blocks.push(renderBlockquote(blockquote, documentPath));
      blockquote.length = 0;
    }
  };

  const flushList = (): void => {
    if (listType && listItems.length > 0) {
      blocks.push(renderList(listType, listItems, documentPath));
      listItems.length = 0;
      listType = null;
    }
  };

  const flushAll = (): void => {
    flushParagraph();
    flushBlockquote();
    flushList();
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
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

    if (isTableBlock(line, lines[index + 1])) {
      flushAll();
      const delimiterLine = lines[index + 1];
      const bodyLines: string[] = [];
      index += 1;

      while (index + 1 < lines.length) {
        const nextLine = lines[index + 1];
        if (!nextLine.trim() || !nextLine.includes('|')) {
          break;
        }

        bodyLines.push(nextLine);
        index += 1;
      }

      blocks.push(renderTable(line, delimiterLine, bodyLines, documentPath));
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
      blocks.push(`<h${level}>${renderInline(headingMatch[2].trim(), documentPath)}</h${level}>`);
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
