/**
 * OnePrompt Markdown Module
 *
 * Pure functions for markdown rendering and AI response cleaning.
 * No side-effects, no state dependencies.
 *
 * @module @core/markdown
 */

// Logger alias
const logger = window.OnePromptLogger || console;

// Fenced blocks (closing fence may be missing if truncated) and inline code
const CODE_PATTERN = /(^[^\S\n]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[^\S\n]*\2[`~]*[^\S\n]*$|$(?![\s\S]))|`[^`\n]+`)/gm;

// OpenAI citation markers, e.g. "citeturn0search1turn0news2"
const CITATION_PATTERN = /[\uE000-\uF8FF]*(?:cite[\uE000-\uF8FF]*)?turn\d+[a-z]+\d+[\uE000-\uF8FF]*/gi;

/**
 * Apply a text transformation to everything except code, which must stay untouched
 * @param {string} text
 * @param {(prose: string) => string} transform
 * @returns {string}
 */
function mapOutsideCode(text, transform) {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(CODE_PATTERN)) {
    result += transform(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return result + transform(text.slice(last));
}

function removeArtifacts(prose) {
  return prose
    .replace(CITATION_PATTERN, '')
    // Remaining OpenAI internal special tokens (Unicode Private Use Area)
    .replace(/[\uE000-\uF8FF]/g, '')
    // Function call XML from Grok reasoning models
    .replace(/<function_calls>[\s\S]*?<\/function_calls>/gi, '')
    .replace(/<invoke[^>]*>[\s\S]*?<\/invoke>/gi, '')
    .replace(/<parameters[^>]*>[\s\S]*?<\/parameters>/gi, '')
    // Repeated spaces inside a line; line indentation is markdown syntax (nested lists)
    .replace(/(\S)[^\S\n]{2,}(?=\S)/g, '$1 ');
}

/**
 * Clean AI response artifacts (citation markers, function call XML, etc.)
 * @param {string} text - Raw AI response text
 * @returns {string} Cleaned text
 */
export function cleanAIResponseText(text) {
  if (!text) return '';

  let cleaned = text;

  // Remove markdown code block wrapper when ChatGPT wraps its response in ```markdown
  // This unwraps the content so it renders as actual markdown instead of as code
  // Pattern: optional short intro + ```markdown\n...content...\n``` (closing ``` may be missing if truncated)
  const markdownBlockPattern = /^(.*?)\n*```(?:markdown|md)\n([\s\S]+?)(?:```\s*)?$/;
  const match = cleaned.match(markdownBlockPattern);
  if (match) {
    const intro = match[1].trim();
    const content = match[2];
    // Only unwrap if intro is short (a simple phrase, not substantial content)
    if (intro.length < 150) {
      cleaned = intro ? intro + '\n\n' + content : content;
    }
  }

  return mapOutsideCode(cleaned, removeArtifacts).trim();
}

// Fix Gemini/Grok formatting issues
function fixMarkdownSpacing(prose) {
  return prose
    // 1. Insert newline before ANY heading # that doesn't have one (Grok issue)
    .replace(/([^\n#])(#{1,6}\s+[A-Z0-9])/g, '$1\n\n$2')
    // 2. Insert newline after punctuation before headings
    .replace(/([.!?])\s*(#{1,6}\s)/g, '$1\n\n$2')
    // 3. Insert newline after punctuation before bold titles
    .replace(/([.!?])\s*(\*\*[^*]+:\*\*)/g, '$1\n\n$2')
    // 4. Bold text followed by single newline should have double newline
    .replace(/(\*\*[^*]+\*\*)\n(?!\n)/g, '$1\n\n')
    // 5. Headings followed by single newline should have double newline
    .replace(/(#{1,6}\s+[^\n]+)\n(?!\n)/g, '$1\n\n');
}

/**
 * Render markdown text to sanitized HTML
 * Uses marked.js + DOMPurify (loaded globally in index.html)
 * @param {string} text - Markdown text to render
 * @returns {string} Sanitized HTML
 */
export function renderMarkdown(text) {
  if (!text) return '';

  // First, clean AI-specific artifacts
  let cleanedText = cleanAIResponseText(text);

  cleanedText = mapOutsideCode(cleanedText, fixMarkdownSpacing);

  // Check if marked is available
  if (typeof marked !== 'undefined') {
    marked.setOptions({
      breaks: true,
      gfm: true
    });

    const rawHtml = marked.parse(cleanedText);

    // CRITICAL: Sanitize HTML to prevent XSS attacks
    if (typeof DOMPurify === 'undefined') {
      logger.error('[OnePrompt] CRITICAL: DOMPurify not loaded - refusing to render unsafe HTML');
      // Fallback: escape HTML to prevent XSS
      return rawHtml.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    // No form controls or image maps: clicking them could submit or navigate
    return DOMPurify.sanitize(rawHtml, {
      FORBID_TAGS: ['form', 'button', 'input', 'textarea', 'select', 'option', 'area', 'map'],
      FORBID_ATTR: ['formaction']
    });
  }

  // Fallback: return text with basic formatting
  return cleanedText.replace(/\n/g, '<br>');
}

/**
 * Re-clean all existing API message bubbles in the DOM
 * Call this when switching sessions or when old messages need updating
 */
export function reCleanApiMessages() {
  document.querySelectorAll('.api-message.assistant.markdown-content').forEach(bubble => {
    const text = bubble.textContent || bubble.innerText;

    if (text && (/turn\d+[a-z]+\d+/i.test(text) || /[\uE000-\uF8FF]/.test(text))) {
      const cleanedHtml = renderMarkdown(text);
      bubble.innerHTML = cleanedHtml;

      // Re-attach link handlers
      bubble.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const href = link.getAttribute('href');
          if (href && (href.startsWith('http://') || href.startsWith('https://'))) {
            window.electronAPI.openExternal(href);
          }
        });
        link.style.color = 'inherit';
        link.style.textDecoration = 'underline';
        link.style.cursor = 'pointer';
      });
    }
  });
}

// Also export as default object for backward compatibility
export default {
  cleanAIResponseText,
  renderMarkdown,
  reCleanApiMessages
};
