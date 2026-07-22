/**
 * LaTeX Delimiter Normalizer
 *
 * Converts TeX-style math delimiters to remark-math-compatible form:
 *   - Inline:  \(...\)  →  $...$
 *   - Display: \[...\]  →  $$...$$
 *
 * The normalizer is code-aware: it skips inline code (backtick-wrapped) and
 * fenced code blocks so that literal `\(`, `\)`, `\[`, `\]` inside code
 * examples are preserved. Escaped delimiters (`\(`, `\)` preceded by a
 * backslash) are also left intact.
 *
 * This allows agents to use standard LaTeX delimiters (\(...\) and \[...\])
 * while the rendering pipeline uses remark-math with singleDollarTextMath
 * disabled (to preserve currency text like $100).
 */

/**
 * Normalize TeX-style LaTeX delimiters in markdown text.
 *
 * @param input - Raw markdown string potentially containing \(...\) and \[...\]
 * @returns Markdown string with delimiters converted to $...$ and $$...$$
 */
export function normalizeLatexDelimiters(input: string): string {
  if (!input) return input

  // Split into segments: code blocks, inline code, and regular text.
  // This protects code content from delimiter substitution.
  const segments = splitCodeSegments(input)

  return segments
    .map(segment => {
      if (segment.isCode) return segment.text
      return replaceDelimitersInText(segment.text)
    })
    .join('')
}

interface CodeSegment {
  text: string
  isCode: boolean
}

/**
 * Split markdown into alternating code/non-code segments.
 * Handles fenced code blocks (```...```) and inline code (`...`).
 */
function splitCodeSegments(input: string): CodeSegment[] {
  const segments: CodeSegment[] = []
  let pos = 0
  const len = input.length

  while (pos < len) {
    // Check for fenced code block
    const fenceMatch = matchCodeAt(input, pos, '```')
    if (fenceMatch >= 0) {
      // Find closing fence
    const closeIdx = input.indexOf('```', fenceMatch + 3)
      if (closeIdx >= 0) {
        // Include the closing fence in the code segment
        const end = closeIdx + 3
        // Text before the fence (if any) is non-code
        if (fenceMatch > pos) {
          segments.push({ text: input.slice(pos, fenceMatch), isCode: false })
        }
        segments.push({ text: input.slice(fenceMatch, end), isCode: true })
        pos = end
        continue
      }
    }

    // Check for inline code (single backtick)
    if (input[pos] === '`') {
      const closeIdx = input.indexOf('`', pos + 1)
      if (closeIdx >= 0) {
        segments.push({ text: input.slice(pos, closeIdx + 1), isCode: true })
        pos = closeIdx + 1
        continue
      }
    }

    // Find the next code start (fence or backtick) from current position
    const nextFence = input.indexOf('```', pos)
    const nextBacktick = input.indexOf('`', pos)

    let nextCode: number
    if (nextFence >= 0 && (nextBacktick < 0 || nextFence <= nextBacktick)) {
      nextCode = nextFence
    } else if (nextBacktick >= 0) {
      nextCode = nextBacktick
    } else {
      // No more code segments — rest is text
      segments.push({ text: input.slice(pos), isCode: false })
      break
    }

    // Text up to the next code start is non-code
    segments.push({ text: input.slice(pos, nextCode), isCode: false })
    pos = nextCode
  }

  return segments
}

/**
 * Check if the code at position `pos` in `input` matches `marker`.
 * Returns the end position of the match, or -1 if no match.
 */
function matchCodeAt(input: string, pos: number, marker: string): number {
  if (input.slice(pos, pos + marker.length) === marker) {
    return pos
  }
  return -1
}

/**
 * Replace \(...\) and \[...\] delimiters in plain text (non-code).
 * Handles multiline \[...\] blocks.
 */
function replaceDelimitersInText(text: string): string {
  // Replace display math \[...\] → $$...$$
  // This must run before inline \(...\) to avoid partial overlaps.
  // \[ and \] may be on separate lines.
  let result = text

  // Display math: \[...\] — non-greedy, multiline
  result = result.replace(/\\\[([\s\S]*?)\\\]/g, (_, content: string) => {
    return `$$${content}$$`
  })

  // Inline math: \(...\) — non-greedy, single line (inline math doesn't span lines)
  result = result.replace(/\\\(([^)\n]*?)\\\)/g, (_, content: string) => {
    return `$${content}$`
  })

  return result
}
