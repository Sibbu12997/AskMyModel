// GENERATED from visual-shared/src/session-store.ts by visual-shared/sync.js. Do not edit here: edit the shared copy, then run "node visual-shared/sync.js".
"use strict";

// Keeping a viewer's sign-in when Power BI recreates the visual (Service build).
//
// Power BI destroys a visual when the viewer goes to another report page, and creates a new one when they come
// back. The visual keeps the random session id the server gave it in Power BI's local storage for visuals
// (storageV2Service, "LocalStorage" privilege in capabilities.json), so a page change doesn't ask for a new
// sign-in, and every Ask My Model visual of the viewer finds the one sign-in:
//  - only that session id: never a token, a password, a key, a server address or a report link. The server checks
//    the session on every call, only from the browser that signed in, and ends it after 12 hours idle, 24 hours in
//    all, a sign-out, an administrator's sign-out-all or a server restart (user-auth.js);
//  - filed under the visual's built-in server address (sessionKeyFor), and dropped when older than the server's
//    longest sign-in (24 hours), when the viewer signs out, and when the server says it is no longer valid.
// Power BI keeps this storage per visual type, per user and per environment (Desktop, Service) in the viewer's
// browser: nothing here reaches another user. Without it (switched off by the tenant's admin, or an older Power
// BI) a sign-in lasts until the visual is recreated.
//
// Ask My Model 1.24 (30 Oct 2026): nothing else is kept here any more. Server addresses (1.21-1.23) and Report
// links shared between visuals (1.22-1.23) were kept here, and this storage is not separate per report: another
// report opened in the same browser could pick them up. The server address is now built into the visual, and
// each visual has its own Report link. What those versions kept is deleted the first time a 1.24 visual runs
// (forgetRetired).

export interface KeyValueStore {
    get(key: string): PromiseLike<string>;
    set(key: string, data: string): PromiseLike<unknown>;
    remove(key: string): void;
    status?(): PromiseLike<number>;
}

export const SESSION_KEY = "askmymodel-signin";
export const storageKey = (conn: string): string => `${SESSION_KEY}:${conn}`;
export const SESSION_MAX_MS = 24 * 60 * 60 * 1000;
const SESSION_ID = /^[A-Za-z0-9_-]{16,128}$/;
// What visuals 1.21-1.23 kept here (server addresses, shared Report links): deleted, never read.
export const RETIRED_KEYS = ["askmymodel-connection", "askmymodel-server", "askmymodel-report-links"];

// A short fingerprint of the server address (FNV-1a, two rounds): tells a saved session's server apart. Not a
// secret and not a security check (the server does that).
function fingerprint(text: string): string {
    const fnv = (seed: number): string => {
        let h = seed >>> 0;
        for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
        return h.toString(16).padStart(8, "0");
    };
    return fnv(2166136261) + fnv(0x811c9dc5 ^ 0x5bd1e995);
}
// The key a sign-in is filed under: its server only.
export const sessionKeyFor = (server: string): string => `s-${fingerprint(`${server.trim().toLowerCase()}\n\u0000server`)}`;

// A Power BI report address (what Format > Report link takes): https://app.powerbi.com/groups/<id | me>/reports/<id>.
// The visual sends nothing else; the server checks it strictly too.
const GUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REPORT_LINK = new RegExp(`^https://app\\.(powerbi\\.com|fabric\\.microsoft\\.com)/groups/(me|${GUID})/reports/${GUID}(/[^\\s]*)?(\\?[^\\s]*)?$`, "i");
export const isReportLink = (v: string): boolean => v.length <= 500 && REPORT_LINK.test(v);

// The saved value for a session, and reading one back: the session id, or "" when it is missing, damaged,
// for another server, or too old.
export function makeSaved(conn: string, session: string, now: number): string {
    return JSON.stringify({ v: 1, conn, session, savedAt: now });
}
export function readSaved(raw: unknown, conn: string, now: number): string {
    if (typeof raw !== "string" || raw.length > 1000) return "";
    let v: { v?: unknown; conn?: unknown; session?: unknown; savedAt?: unknown };
    try { v = JSON.parse(raw) as typeof v; } catch { return ""; }
    if (!v || v.v !== 1 || v.conn !== conn || typeof v.session !== "string" || !SESSION_ID.test(v.session)) return "";
    const at = Number(v.savedAt);
    if (!Number.isFinite(at) || at > now + 60000 || now - at > SESSION_MAX_MS) return "";
    return v.session;
}

export class SessionStore {
    private readonly store: KeyValueStore | null;
    private readonly now: () => number;
    constructor(store: KeyValueStore | null | undefined, now: () => number = () => Date.now()) {
        this.store = store || null;
        this.now = now;
    }
    get available(): boolean { return this.store !== null; }

    private async allowed(timeoutMs: number): Promise<boolean> {
        const store = this.store;
        if (!store) return false;
        if (!store.status) return true;
        try { return await withTimeout(Promise.resolve(store.status()), timeoutMs) === 0; }   // PrivilegeStatus.Allowed
        catch { return false; }
    }
    private async read(key: string, timeoutMs: number): Promise<unknown> {
        try { return await withTimeout(Promise.resolve((this.store as KeyValueStore).get(key)), timeoutMs); }
        catch { return undefined; }             // nothing saved, or too slow
    }
    // The session saved for this server (conn = sessionKeyFor(server)), or "". Never throws; gives up after timeoutMs.
    public async load(conn: string, timeoutMs = 2000): Promise<string> {
        if (!(await this.allowed(timeoutMs))) return "";
        try {
            const raw = await this.read(storageKey(conn), timeoutMs);
            const found = readSaved(raw, conn, this.now());
            if (found) return found;
            if (raw !== undefined) this.clear(conn);   // damaged or too old: not kept
        } catch { /* nothing usable */ }
        return "";
    }
    public save(conn: string, session: string): void {
        if (!this.store || !SESSION_ID.test(session)) return;
        try { Promise.resolve(this.store.set(storageKey(conn), makeSaved(conn, session, this.now()))).then(undefined, () => undefined); } catch { /* not kept: sign in again next time */ }
    }
    public clear(conn: string): void {
        if (!this.store) return;
        try { this.store.remove(storageKey(conn)); } catch { /* nothing to remove */ }
    }
    // Deletes what visuals 1.21-1.23 kept here (server addresses, shared Report links): never read again.
    public forgetRetired(): void {
        if (!this.store) return;
        for (const k of RETIRED_KEYS) { try { this.store.remove(k); } catch { /* gone anyway */ } }
    }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), ms);
        p.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
    });
}
