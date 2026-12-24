export function escapeMarkdownLinkText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\]/g, '\\]')
}

export function escapeMarkdownDestination(value: string): string {
  return value.replace(/ /g, '%20').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}
