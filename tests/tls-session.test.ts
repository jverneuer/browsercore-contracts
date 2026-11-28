/**
 * Tests for the TLS session-resumption contracts (src/tls-session.ts).
 *
 * The module is TypeScript-only (two interfaces, no runtime), so the
 * primary proof is structural conformance the same way tls-engine.test.ts
 * does it: literals and mock implementations that must satisfy the
 * interfaces — a non-conforming literal fails to compile, and a stale
 * `@ts-expect-error` fails the build too, so every negative below is a
 * live mutation detector:
 *
 * - the required-fields-only ticket literal kills "someone adds a
 *   required field" (the literal stops compiling);
 * - the full ticket literal kills "someone removes a field" (excess
 *   property);
 * - the per-field readonly assignments kill "someone flips a readonly";
 * - the fake store kills behavioral mutations (get consuming, set
 *   first-wins, delete throwing, keys sharing a bucket).
 *
 * The ticket fixture mirrors what @browsercore/tls's NewSessionTicket
 * parser produces (opaque identity bytes, the derived PSK, the age-add
 * u32, the issuing suite, the receipt clock, the lifetime hint, the
 * early-data ceiling); the store fixture mirrors browsersmith's in-memory
 * Map store. The barrel check pins both types onto the public SDK
 * surface.
 */

import { describe, it, expect } from "vitest";
import type { TlsResumptionTicket, TlsSessionStore } from "../src/tls-session.js";
// Compile-time check: the resumption seam is part of the public SDK surface.
import type {
    TlsResumptionTicket as PublicTlsResumptionTicket,
    TlsSessionStore as PublicTlsSessionStore,
} from "../src/index.js";

// ===========================================================================
// Fixtures
// ===========================================================================

/** An AES-128/SHA-256 ticket with every field the parser produces. */
function buildTicket(): TlsResumptionTicket {
    return {
        ticket: new Uint8Array([0x01, 0x02, 0x03, 0x04]),
        psk: new Uint8Array(32),
        ticketAgeAdd: 773_094_113,
        cipherSuite: "TLS_AES_128_GCM_SHA256",
        receivedAt: 1_700_000_000_000,
        lifetimeSeconds: 172_800,
        maxEarlyDataSize: 0,
    };
}

/** The browsersmith-style store: a Map with newest-wins semantics. */
function createInMemoryStore(): TlsSessionStore {
    const tickets = new Map<string, TlsResumptionTicket>();
    return {
        get: (key: string): TlsResumptionTicket | undefined => tickets.get(key),
        set: (key: string, ticket: TlsResumptionTicket): void => {
            tickets.set(key, ticket);
        },
        delete: (key: string): void => {
            tickets.delete(key);
        },
    };
}

// ===========================================================================
// TlsResumptionTicket — shape proof
// ===========================================================================

describe("TlsResumptionTicket", () => {
    it("compiles a ticket literal with only the required fields", () => {
        // No lifetimeSeconds: the optional lifetime hint is genuinely
        // optional (servers may send lifetime 0 / omit the hint). Adding a
        // REQUIRED field to the interface stops this literal compiling.
        const ticket: TlsResumptionTicket = {
            ticket: new Uint8Array([0x01, 0x02]),
            psk: new Uint8Array(32),
            ticketAgeAdd: 773_094_113,
            cipherSuite: "TLS_AES_256_GCM_SHA384",
            receivedAt: 1_700_000_000_000,
            maxEarlyDataSize: 0,
        };
        expect(ticket.cipherSuite).toBe("TLS_AES_256_GCM_SHA384");
    });

    it("compiles the full ticket literal the parser produces", () => {
        // Every field present, optional hint included. Removing a field
        // from the interface makes that field an excess property here.
        const ticket: TlsResumptionTicket = buildTicket();
        expect(ticket.lifetimeSeconds).toBe(172_800);
        expect(ticket.maxEarlyDataSize).toBe(0);
    });

    it("keeps the ticket bytes byte-exact (opaque echo, not decoded)", () => {
        const bytes = [0xde, 0xad, 0xbe, 0xef];
        const ticket: TlsResumptionTicket = { ...buildTicket(), ticket: new Uint8Array(bytes) };
        expect(Array.from(ticket.ticket)).toEqual(bytes);
    });

    it("a ticket without psk does not compile", () => {
        // @ts-expect-error — `psk` is required: without it neither the
        // binder nor the PSK key schedule can run (TS2741)
        const withoutPsk: TlsResumptionTicket = {
            ticket: new Uint8Array([0x01]),
            ticketAgeAdd: 773_094_113,
            cipherSuite: "TLS_AES_128_GCM_SHA256",
            receivedAt: 1_700_000_000_000,
            maxEarlyDataSize: 0,
        };
        expect(withoutPsk).toBeDefined();
    });

    it("a ticket without ticket does not compile", () => {
        // @ts-expect-error — `ticket` is required: the identity bytes are
        // what the PSK extension echoes (TS2741)
        const withoutTicket: TlsResumptionTicket = {
            psk: new Uint8Array(32),
            ticketAgeAdd: 773_094_113,
            cipherSuite: "TLS_AES_128_GCM_SHA256",
            receivedAt: 1_700_000_000_000,
            maxEarlyDataSize: 0,
        };
        expect(withoutTicket).toBeDefined();
    });

    it("a string ticketAgeAdd does not compile", () => {
        const stringAgeAdd: TlsResumptionTicket = {
            ...buildTicket(),
            // @ts-expect-error — the age addend is the wire's u32, a number
            // (TS2322)
            ticketAgeAdd: "773094113",
        };
        expect(stringAgeAdd).toBeDefined();
    });

    it("a cipherSuite outside the union does not compile", () => {
        const bogusSuite: TlsResumptionTicket = {
            ...buildTicket(),
            // @ts-expect-error — the suite comes from the canonical
            // CipherSuite union, never a bare string (TS2820 literal check)
            cipherSuite: "TLS_AES_999_GCM_SHA256",
        };
        expect(bogusSuite).toBeDefined();
    });

    it("an unknown field does not compile", () => {
        const withServerName: TlsResumptionTicket = {
            ...buildTicket(),
            // @ts-expect-error — no serverName on the record: the server
            // name is the store key, not a ticket property (TS2353 excess
            // property)
            serverName: "example.com",
        };
        expect(withServerName).toBeDefined();
    });

    it("an explicit lifetimeSeconds undefined does not compile", () => {
        // @ts-expect-error — exactOptionalPropertyTypes: absence (no hint)
        // and `undefined` are distinct; a hint present-but-undefined is a
        // malformed record (TS2375)
        const explicitUndefined: TlsResumptionTicket = {
            ...buildTicket(),
            lifetimeSeconds: undefined,
        };
        expect(explicitUndefined).toBeDefined();
    });

    it("every field is readonly", () => {
        const ticket: TlsResumptionTicket = buildTicket();
        // @ts-expect-error — readonly ticket (TS2540)
        ticket.ticket = new Uint8Array(1);
        // @ts-expect-error — readonly psk (TS2540)
        ticket.psk = new Uint8Array(1);
        // @ts-expect-error — readonly ticketAgeAdd (TS2540)
        ticket.ticketAgeAdd = 0;
        // @ts-expect-error — readonly cipherSuite (TS2540)
        ticket.cipherSuite = "TLS_AES_128_GCM_SHA256";
        // @ts-expect-error — readonly receivedAt (TS2540)
        ticket.receivedAt = 0;
        // @ts-expect-error — readonly lifetimeSeconds (TS2540)
        ticket.lifetimeSeconds = 60;
        // @ts-expect-error — readonly maxEarlyDataSize (TS2540)
        ticket.maxEarlyDataSize = 0;
        expect(Object.isFrozen(ticket)).toBe(false);
    });

    it("is on the public SDK surface (barrel re-export)", () => {
        // Compile-time check: src/index.ts exports the type, so tls and
        // browsersmith alias the canonical record without reaching into
        // the module file.
        const viaBarrel: PublicTlsResumptionTicket = buildTicket();
        expect(viaBarrel.receivedAt).toBe(1_700_000_000_000);
    });
});

// ===========================================================================
// TlsSessionStore — structural + behavioral proof
// ===========================================================================

describe("TlsSessionStore", () => {
    it("is satisfied by an in-memory Map store", () => {
        // Compile-time check: the literal satisfies every method signature.
        const store: TlsSessionStore = createInMemoryStore();
        expect(store.get("example.com")).toBeUndefined();
    });

    it("get returns the stored ticket and does NOT consume it", () => {
        // Chrome pops single-use tickets at OFFER time, not at Lookup
        // (net:ssl_client_session_cache.cc:151-160): reading twice must
        // hand out the same ticket both times. Kills "get pops".
        const store: TlsSessionStore = createInMemoryStore();
        const ticket = buildTicket();
        store.set("example.com", ticket);
        expect(store.get("example.com")).toEqual(ticket);
        expect(store.get("example.com")).toEqual(ticket);
    });

    it("set replaces the stored ticket (newest wins)", () => {
        // Kills "first wins": exactly one ticket lives per key.
        const store: TlsSessionStore = createInMemoryStore();
        const first = buildTicket();
        const second = { ...buildTicket(), receivedAt: first.receivedAt + 1_000 };
        store.set("example.com", first);
        store.set("example.com", second);
        expect(store.get("example.com")).toEqual(second);
    });

    it("delete removes the ticket (the offer-time pop)", () => {
        const store: TlsSessionStore = createInMemoryStore();
        store.set("example.com", buildTicket());
        store.delete("example.com");
        expect(store.get("example.com")).toBeUndefined();
    });

    it("delete on an absent key is a no-op", () => {
        // The engine pops before checking the handshake outcome; the pop
        // must never throw on a key that raced away.
        const store: TlsSessionStore = createInMemoryStore();
        expect(() => store.delete("never-stored.example")).not.toThrow();
        expect(store.get("never-stored.example")).toBeUndefined();
    });

    it("keys are independent", () => {
        // Kills "one global bucket": the key is the partition (SNI, or a
        // caller-composed richer partition).
        const store: TlsSessionStore = createInMemoryStore();
        const a = { ...buildTicket(), cipherSuite: "TLS_AES_128_GCM_SHA256" as const };
        const b = { ...buildTicket(), cipherSuite: "TLS_CHACHA20_POLY1305_SHA256" as const };
        store.set("a.example", a);
        store.set("b.example", b);
        expect(store.get("a.example")).toEqual(a);
        expect(store.get("b.example")).toEqual(b);
        store.delete("a.example");
        expect(store.get("b.example")).toEqual(b);
    });

    it("a store without delete does not compile", () => {
        // @ts-expect-error — the offer-time pop is part of the contract;
        // without it a single-use ticket is handed out twice (TS2741)
        const noDelete: TlsSessionStore = {
            get: (_key: string) => undefined,
            set: (_key: string, _ticket: TlsResumptionTicket) => undefined,
        };
        expect(noDelete).toBeDefined();
    });

    it("a get returning null does not compile", () => {
        const nullGet: TlsSessionStore = {
            // @ts-expect-error — absence is `undefined`, never null (TS2322)
            get: (_key: string) => null,
            set: (_key: string, _ticket: TlsResumptionTicket) => undefined,
            delete: (_key: string) => undefined,
        };
        expect(nullGet).toBeDefined();
    });

    it("a set accepting a bare ticket string does not compile", () => {
        const stringTicket: TlsSessionStore = {
            get: (_key: string) => undefined,
            // @ts-expect-error — the stored value is the full record, not
            // an opaque string; a string cannot carry psk/ageAdd/suite
            // (TS2322)
            set: (_key: string, _ticket: string) => undefined,
            delete: (_key: string) => undefined,
        };
        expect(stringTicket).toBeDefined();
    });

    it("a store with an extra method does not compile", () => {
        const bigger: TlsSessionStore = {
            ...createInMemoryStore(),
            // @ts-expect-error — the seam is exactly get/set/delete;
            // anything more is an implementation detail leaking into the
            // contract (TS2353 excess property)
            clear: (): void => undefined,
        };
        expect(bigger).toBeDefined();
    });

    it("is on the public SDK surface (barrel re-export)", () => {
        const viaBarrel: PublicTlsSessionStore = createInMemoryStore();
        viaBarrel.set("example.com", buildTicket());
        expect(viaBarrel.get("example.com")?.cipherSuite).toBe("TLS_AES_128_GCM_SHA256");
    });
});
