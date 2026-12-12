// Cut text without leaving half an emoji at the end. A lone surrogate makes
// the Claude API reject the whole request as invalid JSON.
export function clip(s: string, max: number): string {
  return s.slice(0, max).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
}
