/**
 * TLS session-resumption contracts — the ticket record and the ticket
 * store seam between `@browsercore/tls` (consumer) and browsersmith
 * (implementer).
 *
 * Why this module exists: PSK-based TLS 1.3 session resumption needs a
 * ticket store whose lifecycle crosses a package boundary. `@browsercore/tls`
 * consumes the store — it offers a valid stored ticket as the single PSK
 * identity (Chrome 140 wire rules) and writes every received
 * NewSessionTicket back — while browsersmith, the composition root, owns
 * the concrete store, the opt-in flag, and the default-off policy. Both
 * sides import these definitions from here (canonical-type rule,
 * code-standards §22; litmus test: "Could another package reasonably
 * import this type?"), so neither re-declares the shape and the two
 * sides cannot drift. This is the same seam pattern as
 * {@link ./tls-engine.js~TlsHandshakeEngine}: the implementing package
 * satisfies the interface, the consuming package depends on it, the
 * composition root injects it.
 *
 * Decisions this contract bakes in:
 *
 * - **The store key is the SNI serverName string.** That is all the TLS
 *   engine knows — the transport arrives already connected, carrying no
 *   proxy or privacy context. Chrome additionally partitions its cache by
 *   privacy mode, proxy chain, and network anonymization key
 *   (net:ssl_client_session_cache.h:44-62); a caller needing those
 *   partitions encodes them into its own key strings. The interface stays
 *   a plain `string`-keyed map.
 * - **Synchronous by design.** The store is consulted at ClientHello
 *   build time, inside the handshake, and Chrome's cache lookup is
 *   synchronous too (net:ssl_client_session_cache.cc `Lookup`). An async
 *   interface would force every handshake to await before it can offer,
 *   for no benefit: the shipped store is an in-memory Map, and a
 *   persistent store can warm its in-memory mirror so lookups stay sync.
 * - **Single-use pop lives in the caller, not the store.** Every TLS 1.3
 *   session is single-use (bssl:ssl_session.cc:955-957); Chrome removes
 *   the ticket atomically inside its cache at offer time, before the
 *   handshake outcome is known (`Entry::Pop`,
 *   net:ssl_client_session_cache.cc:151-160). This contract splits the
 *   read from the pop: `get` is side-effect-free so a caller can inspect
 *   the store without consuming — that inspectability, not Chrome parity
 *   (Chrome's Lookup pops), is the reason get is side-effect-free — and
 *   consumption is the explicit {@link TlsSessionStore.delete}, which
 *   carries the same-turn duty the split imposes (see `delete`).
 *
 * Pure data and signatures — no runtime, no node:* (design rule 2).
 * `CipherSuite` is imported from `./tls-engine.js` for the ticket's
 * PRF-hash guard; it stays exported from there, not re-exported here.
 */

import type { CipherSuite } from "./tls-engine.js";

// ===========================================================================
// TlsSessionStore — the store contract (implemented by browsersmith,
// consumed by @browsercore/tls)
// ===========================================================================

/**
 * `TlsSessionStore` — the cross-connection resumption ticket store.
 *
 * Browsersmith implements this (the shipped shape is an in-memory,
 * Chrome-like LRU cache) and the TLS engine consumes it: when a store is
 * present the engine offers a valid stored ticket as the single PSK
 * identity and writes received NewSessionTickets back; with no store the
 * ClientHello stays byte-identical to a non-resuming client. Exactly one
 * ticket lives per key (newest wins) — TLS 1.3 tickets are single-use,
 * so deeper per-key queues buy nothing; the engine pops at offer time
 * and fresh tickets repopulate after each handshake. Keys are opaque to
 * the contract: the engine keys by SNI serverName (see the module
 * header for why, and for how richer partitions compose into the key).
 */
export interface TlsSessionStore {
    /**
     * Newest outstanding ticket for `key`, or undefined. NOT consumed by
     * get — consumption is the explicit {@link TlsSessionStore.delete}
     * below, so a caller can inspect the store without side effects. A
     * caller that offers the ticket runs get and delete back-to-back in
     * the same synchronous turn (see delete for why that pairing is on
     * the caller).
     */
    get(key: string): TlsResumptionTicket | undefined;

    /**
     * Store/replaces the ticket for `key` (newest wins). The engine calls
     * this for every NewSessionTicket the server sends post-handshake.
     */
    set(key: string, ticket: TlsResumptionTicket): void;

    /**
     * Remove the ticket for `key` (no-op if absent) — the offer-time pop.
     * The engine deletes when it hands a ticket out, before the handshake
     * outcome is known. The pop enforces single use only when delete runs
     * back-to-back with the get that read the ticket, in the same
     * synchronous turn: nothing in this interface pairs the two calls,
     * so an `await` between them lets a second connection read the same
     * single-use ticket and offer it twice (Chrome stays correct by
     * popping inside its lookup — `Entry::Pop`,
     * net:ssl_client_session_cache.cc:151-160).
     */
    delete(key: string): void;
}

// ===========================================================================
// TlsResumptionTicket — one stored NewSessionTicket (pure data)
// ===========================================================================

/**
 * `TlsResumptionTicket` — one TLS 1.3 NewSessionTicket, canonicalized as
 * the record the store keeps and the engine resumes from. The canonical
 * home of the shape `@browsercore/tls` declares locally as
 * `ResumptionTicket` (tls aliases the contracts type and keeps its old
 * name as a deprecated alias — the same rename-free adoption contracts
 * performed for `CertificateSignatureAlgorithm`), with the server's
 * lifetime hint added. Its fields are exactly the wire record's
 * resumption-relevant data (RFC 8446 §4.2.11/§4.6.1/§7.5). Deliberately
 * absent: the ticket nonce (consumed at PSK-derivation time
 * `HKDF-Expand-Label(resumption_master_secret, "resumption", nonce, …)`,
 * never retained), the ALPN (freely renegotiated on a resumed connection
 * without early data, so resumption must not pin it), and the server
 * name (it is the store key, not a property of the record).
 */
export interface TlsResumptionTicket {
    /**
     * The opaque ticket identity bytes from the NewSessionTicket message.
     * The client echoes them verbatim as the single PSK identity when it
     * offers resumption (RFC 8446 §4.2.11) — opaque to the client, they
     * are the server's sole lookup key.
     */
    readonly ticket: Uint8Array;
    /**
     * The resumption pre-shared secret, derived as
     * `HKDF-Expand-Label(resumption_master_secret, "resumption",
     * ticket_nonce, Hash.length)` (RFC 8446 §7.5). The binder computation
     * and the PSK key schedule consume it; it never crosses the wire.
     * The record carries a live bearer secret: treat the whole record as
     * sensitive — it is never logged, serialized, or persisted outside
     * process memory.
     */
    readonly psk: Uint8Array;
    /**
     * The server's u32 age-obfuscation addend from the NewSessionTicket.
     * `obfuscated_ticket_age = (now - receivedAt) + ticketAgeAdd` (mod
     * 2^32) is what the client places in the PSK identity, hiding the
     * ticket's true age from observers (RFC 8446 §4.2.11).
     */
    readonly ticketAgeAdd: number;
    /**
     * The cipher suite of the handshake that issued the ticket. The PSK
     * derives from this suite's hash, so resumption is offered only while
     * the offered suite's PRF hash matches it — the guard that drops the
     * PSK from the second ClientHello when a HelloRetryRequest selects a
     * different hash (bssl:extensions.cc:1883-1889).
     */
    readonly cipherSuite: CipherSuite;
    /**
     * Epoch milliseconds at which the client received the ticket,
     * stamped by the producer from its injected wall clock
     * (code-standards §22), never from a bare `Date.now()`. Age and
     * expiry math (`receivedAt + lifetime`) anchor on this value, and
     * the one-second future wiggle (a back-dated ticket is rejected) is
     * measured against it (net:ssl_client_session_cache.cc:126-137).
     */
    readonly receivedAt: number;
    /**
     * Server-advertised ticket lifetime in seconds, from the
     * NewSessionTicket's mandatory `lifetime` field (RFC 8446 §4.6.1);
     * `0` means the ticket never resumes. The field is optional here as
     * a type-move only — records written by `@browsercore/tls` under its
     * pre-contracts `ResumptionTicket` alias predate this field — not
     * because the wire allows omission: consumers treat undefined as no
     * server hint and apply their own default window (2 days, Chrome's
     * `session_psk_dhe_timeout`).
     */
    readonly lifetimeSeconds?: number;
    /**
     * The `max_early_data_size` in bytes that the ticket's `early_data`
     * extension advertised, 0 when absent. Informational only — the
     * client never offers 0-RTT — so this records the server's ceiling
     * without the client ever using it.
     */
    readonly maxEarlyDataSize: number;
}
