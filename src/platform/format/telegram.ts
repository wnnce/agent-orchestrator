export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function markdownToTelegramHtml(md: string): string {
  let out = escapeHtml(md);

  // Code and links are converted first and set aside, so the emphasis rules below do not
  // rewrite their contents (e.g. the underscores of a URL or a snake_case name).
  const kept: string[] = [];
  const keep = (html: string): string => `\uE000${kept.push(html) - 1}\uE001`;

  // Fenced code blocks ```lang\ncode``` -> <pre><code>code</code></pre>
  out = out.replace(/```(?:[a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/g, (_m, code: string) =>
    keep(`<pre><code>${code.trim()}</code></pre>`),
  );

  // Tables, which Telegram cannot show, become a monospace block without the delimiter row.
  out = out.replace(/(?:^\|.*\|[ \t]*(?:\n|$))+/gm, (table: string) => {
    const rows = table
      .trimEnd()
      .split("\n")
      .filter((row) => !/^\|[\s:|-]+\|$/.test(row.trim()));
    return keep(`<pre>${rows.join("\n")}</pre>`) + (table.endsWith("\n") ? "\n" : "");
  });

  // Inline code `code` -> <code>code</code>
  out = out.replace(/`([^`\n]+)`/g, (_m, code: string) => keep(`<code>${code}</code>`));

  // Links [text](url) -> <a href="url">text</a>
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, text: string, url: string) =>
    keep(`<a href="${url.replace(/"/g, "&quot;")}">${text}</a>`),
  );

  // Headings # Title, ## Title, ### Title -> <b>Title</b>
  out = out.replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>");

  // Blockquotes > quote -> <blockquote>quote</blockquote>
  out = out.replace(/^&gt;\s*(.+)$/gm, "<blockquote>$1</blockquote>");
  out = out.replace(/<\/blockquote>\n<blockquote>/g, "\n");

  // Strikethrough ~~text~~ -> <s>text</s>
  out = out.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");

  // Spoilers ||spoiler|| -> <tg-spoiler>spoiler</tg-spoiler>
  out = out.replace(/\|\|([^|\n]+)\|\|/g, "<tg-spoiler>$1</tg-spoiler>");

  // Bold **text** or __text__ -> <b>text</b>
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  out = out.replace(/__([^_\n]+)__/g, "<b>$1</b>");

  // Italic *text* or _text_ -> <i>text</i>
  out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, "<i>$1</i>");
  out = out.replace(/(?<!_)_([^_\n]+)_(?!_)/g, "<i>$1</i>");

  // Horizontal rule --- -> ──────────────
  out = out.replace(/^-{3,}$/gm, "──────────────");

  // Unordered lists - item or * item -> • item
  // Only spaces before the marker: `\s` would also take the blank line before the list.
  out = out.replace(/^[ \t]*[-*][ \t]+(.+)$/gm, "• $1");

  return out.replace(/\uE000(\d+)\uE001/g, (_m, index: string) => kept[Number(index)] ?? "");
}
