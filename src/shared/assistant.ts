/**
 * Models drift into Markdown even when asked for plain text, and search tools add inline citations:
 * drop citations (the pages are listed as sources), keep link labels, and remove emphasis and heading
 * marks so they don't show as symbols.
 */
export function plainText(text: string): string {
  return text
    .replace(/[ \t]*\(\s*\[[^\]\n]*\]\([^)\s]*\)(?:\s*,\s*\[[^\]\n]*\]\([^)\s]*\))*\s*\)/g, "")
    .replace(/\[([^\]\n]+)\]\((?:https?:[^)\s]*)\)/g, "$1")
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => a ?? b)
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*+]\s+/gm, "$1- ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+([.,;:])/g, "$1");
}
