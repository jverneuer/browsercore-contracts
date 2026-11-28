/**
 * Tests for the TCP + DNS contracts exported from @browsercore/contracts.
 *
 * DnsResolver is a TypeScript interface erased at compile time, so these tests
 * verify structural conformance the same way platform.test.ts does: mock
 * implementations are assigned to (or `satisfies`) the interface — a shape
 * error fails `tsc`, so the type-level gates are the compile itself. The
 * optional `lookupAll` member (0.2.9) must stay optional: an implementer that
 * provides only `lookup` remains a valid DnsResolver, and one that also
 * provides `lookupAll` widens the surface without breaking anyone.
 */

import { describe, it, expect } from "vitest";
import type { DnsResolver, IPAddress } from "../src/tcp-transport.js";

// ===========================================================================
// Mock builders
// ===========================================================================

/** The classic shape: per-family lookups only — must remain valid (type-level). */
const lookupOnlyResolver = {
    lookup(_hostname: string, _family: 4 | 6): Promise<readonly IPAddress[]> {
        return Promise.resolve([{ address: "192.0.2.10", family: 4 }]);
    },
} satisfies DnsResolver;

/** The widened shape: also enumerates every address in one call (type-level). */
const lookupAllResolver = {
    lookup(_hostname: string, _family: 4 | 6): Promise<readonly IPAddress[]> {
        return Promise.resolve([{ address: "192.0.2.10", family: 4 }]);
    },
    lookupAll(_hostname: string): Promise<readonly IPAddress[]> {
        return Promise.resolve([
            { address: "2001:db8::1", family: 6 },
            { address: "192.0.2.10", family: 4 },
        ]);
    },
} satisfies DnsResolver;

// ===========================================================================
// Type-level: optionality of lookupAll
// ===========================================================================

describe("DnsResolver.lookupAll (optional, 0.2.9)", () => {
    it("an object with only lookup still satisfies the interface", () => {
        // The assignment is the assertion: if lookupAll were required, this
        // would stop compiling and the whole typecheck gate would fail.
        const resolver: DnsResolver = lookupOnlyResolver;
        expect(resolver.lookupAll).toBeUndefined();
    });

    it("an object with lookup and lookupAll satisfies the interface", () => {
        const resolver: DnsResolver = lookupAllResolver;
        expect(resolver.lookupAll).toBeDefined();
    });

    // ===========================================================================
    // Runtime: a fake resolver exercising the optional member
    // ===========================================================================

    it("a fake resolver's lookupAll returns every address in resolver order", async () => {
        const fake: DnsResolver = {
            lookup: (_hostname, family) =>
                Promise.resolve(
                    family === 6
                        ? [{ address: "2001:db8::1", family: 6 }]
                        : [{ address: "192.0.2.10", family: 4 }],
                ),
            lookupAll: (hostname) => {
                expect(hostname).toBe("example.com");
                return Promise.resolve([
                    { address: "2001:db8::1", family: 6 },
                    { address: "2001:db8::2", family: 6 },
                    { address: "192.0.2.10", family: 4 },
                    { address: "192.0.2.11", family: 4 },
                ]);
            },
        };

        // Callers detect the capability before use (optional member).
        if (fake.lookupAll) {
            const all = await fake.lookupAll("example.com");
            expect(all.map((a) => a.address)).toEqual([
                "2001:db8::1",
                "2001:db8::2",
                "192.0.2.10",
                "192.0.2.11",
            ]);
            expect(all.map((a) => a.family)).toEqual([6, 6, 4, 4]);
        } else {
            throw new Error("lookupAll must be present on a resolver that declares it");
        }
    });
});
