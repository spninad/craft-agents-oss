import { describe, it, expect } from 'bun:test'
import { normalizeLatexDelimiters } from '../latex-delimiters'

describe('normalizeLatexDelimiters', () => {
  it('returns input unchanged when no delimiters present', () => {
    expect(normalizeLatexDelimiters('Hello world')).toBe('Hello world')
  })

  it('returns empty/falsy input unchanged', () => {
    expect(normalizeLatexDelimiters('')).toBe('')
  })

  it('converts inline \\(...\\) to $...$', () => {
    expect(normalizeLatexDelimiters('The formula is \\(E=mc^2\\) here.'))
      .toBe('The formula is $E=mc^2$ here.')
  })

  it('converts display \\[...\\] to $$...$$', () => {
    expect(normalizeLatexDelimiters('Display:\n\\[E=mc^2\\]\nend'))
      .toBe('Display:\n$$E=mc^2$$\nend')
  })

  it('handles multiline display math', () => {
    const input = '\\[\n\\sum_{i=1}^{n} x_i\n\\]'
    expect(normalizeLatexDelimiters(input)).toBe('$$\n\\sum_{i=1}^{n} x_i\n$$')
  })

  it('handles multiple inline math expressions in one line', () => {
    expect(normalizeLatexDelimiters('\\(a\\) and \\(b\\)')).toBe('$a$ and $b$')
  })

  it('preserves code block content with literal \\(', () => {
    const input = '```ts\nconst x = "\\(\\)"\n```\nText \\(math\\)'
    expect(normalizeLatexDelimiters(input)).toBe('```ts\nconst x = "\\(\\)"\n```\nText $math$')
  })

  it('preserves inline code content with literal \\(', () => {
    expect(normalizeLatexDelimiters('`\\(x\\)` and \\(y\\)')).toBe('`\\(x\\)` and $y$')
  })

  it('does not convert currency-like single dollar', () => {
    expect(normalizeLatexDelimiters('$100 and $200')).toBe('$100 and $200')
  })

  it('preserves existing $$...$$ delimiters', () => {
    expect(normalizeLatexDelimiters('$$E=mc^2$$')).toBe('$$E=mc^2$$')
  })

  it('preserves existing $...$ delimiters', () => {
    expect(normalizeLatexDelimiters('$E=mc^2$')).toBe('$E=mc^2$')
  })

  it('handles mixed inline and display math', () => {
    const input = 'Inline \\(x\\) and display \\[y\\]'
    expect(normalizeLatexDelimiters(input)).toBe('Inline $x$ and display $$y$$')
  })
})
