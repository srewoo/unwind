// A small, safe Markdown subset for replies: paragraphs, line breaks, bold,
// italic, inline code, lists, quotes. Everything is escaped first and only these
// tags are ever produced. Links stay as text on purpose: a model should not be
// able to put a clickable address in front of someone who is vulnerable.

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function inline(s) {
  return s
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*(?=\S)([^\n]+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])/g, '$1<em>$2</em>');
}

/** @param {string} text @returns {string} HTML */
export function markdown(text) {
  const html = [];
  /** @type {string[]} */
  let para = [];
  /** @type {{ tag: string, items: string[] } | null} */
  let list = null;
  const flush = () => {
    if (para.length) html.push(`<p>${para.join('<br>')}</p>`);
    if (list) html.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join('')}</${list.tag}>`);
    para = [];
    list = null;
  };
  for (const rawLine of esc(text).split('\n')) {
    const line = rawLine.trimEnd();
    const item = line.match(/^\s*(?:([-*•])|(\d{1,3})[.)])\s+(.*)$/);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const quote = line.match(/^&gt;\s?(.*)$/);
    if (!line.trim()) flush();
    else if (item) {
      const tag = item[1] ? 'ul' : 'ol';
      if (para.length || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] };
      list.items.push(inline(item[3]));
    } else if (heading) { flush(); html.push(`<p><strong>${inline(heading[1])}</strong></p>`); }
    else if (quote) { flush(); html.push(`<blockquote>${inline(quote[1])}</blockquote>`); }
    else {
      if (list) flush();
      para.push(inline(line));
    }
  }
  flush();
  return html.join('');
}
