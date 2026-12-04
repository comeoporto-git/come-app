import DOMPurify from "dompurify";

/**
 * Sanitizer for AI-drafted email HTML shown/edited in the app.
 * Drafts are built from client emails, so anything that could run code must go.
 * DOMPurify needs a DOM: in the browser it sanitizes; on the server it returns ""
 * (callers render the HTML only after mount — never unsanitized).
 */
export function sanitizeHtml(html: string): string {
  if (typeof window === "undefined" || !DOMPurify.isSupported) return "";
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "option"],
  });
}
