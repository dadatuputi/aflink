// What may be kept of a search: its first 40 characters, or null when it may
// hold personal details (an @ sign, or six digits with no letter between
// them). Used by the page before it sends a search and by the
// worker before it stores one. Plain script text, like search-match.js.
(function (root) {
  "use strict";
  root.aflinkScrub = function (text) {
    text = String(text == null ? "" : text).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
    if (!text || /@/.test(text) || /\p{Nd}(?:[^\p{L}\p{Nd}]*\p{Nd}){5}/u.test(text)) return null;
    return text.slice(0, 40).trim();
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
