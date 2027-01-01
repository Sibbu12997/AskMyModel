// GENERATED from visual-shared/src/share.ts by visual-shared/sync.js. Do not edit here: edit the shared copy, then run "node visual-shared/sync.js".
"use strict";

// Copy and email for one answer. Everything is built here in the visual from what is already on
// screen (the answer text and the loaded list rows); nothing extra is asked of Ask My Model and
// nothing is sent anywhere until the user clicks.

// ------------------------------------------------------------------ copy
// The Power BI sandbox may block the clipboard API, so the old copy command is tried first (it works
// inside the click), then the clipboard API. False = the caller selects the text so Ctrl+C works.
export async function copyText(text: string): Promise<boolean> {
    const before = document.activeElement as HTMLElement | null;
    try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "0";
        area.style.left = "0";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        before?.focus?.({ preventScroll: true });   // (the keyboard goes on where it was)
        if (ok) return true;
    } catch { /* try the clipboard API */ }
    try {
        if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch { /* blocked here */ }
    return false;
}

// ------------------------------------------------------------------ email
// Visuals may only open https links (no mailto), so a new email opens in Outlook on the web with the
// question and answer filled in; the user picks who to send it to and presses Send.
const MAX_EMAIL_URL = 7000;
// at most n letters, never half of one (an emoji cut in two can't be put in a link)
const cut = (text: string, n: number): string => text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");
export function outlookComposeUrl(subject: string, body: string): string {
    const base = `https://outlook.office.com/mail/deeplink/compose?subject=${encodeURIComponent(cut(subject, 150))}&body=`;
    const tail = "\n…(shortened: the full answer is in the report)";
    let url = base + encodeURIComponent(body);
    if (url.length <= MAX_EMAIL_URL) return url;
    // drop whole lines from the end until the link fits
    const lines = body.split("\n");
    while (lines.length > 1) {
        lines.pop();
        url = base + encodeURIComponent(lines.join("\n") + tail);
        if (url.length <= MAX_EMAIL_URL) return url;
    }
    let text = lines[0] || "";
    while (text.length > 1 && (base + encodeURIComponent(text + tail)).length > MAX_EMAIL_URL) text = cut(text, Math.floor(text.length * 0.8));
    return base + encodeURIComponent(text + tail);
}
