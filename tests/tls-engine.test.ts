/**
 * Tests for the TLS handshake engine contracts (src/tls-engine.ts).
 *
 * Everything in the module is TypeScript-only (interfaces + literal-union
 * types), so these tests verify structural conformance the same way
 * platform.test.ts does: mock implementations that satisfy the interfaces —
 * if a mock fails to conform, the assignment fails to compile. The context
 * mock deliberately mirrors quic's `QuicHandshakeContext` field-for-field
 * (the real consumer implementation), and the engine mock mirrors
 * @browsercore/tls's three exported operations. Since 0.2.8 the
 * `CertificateSignatureAlgorithm` union additionally gets type-level proof
 * tests: positive literals for every variant, `@ts-expect-error` negatives
 * for the shapes that must NOT compile, and a compile-enforced
 * exhaustiveness switch over `kind`.
 */

import { describe, it, expect, vi } from "vitest";
import type {
    AeadAlgorithm,
    AlertLevel,
    ApplicationTrafficSecrets,
    Certificate,
    CertificateSignatureAlgorithm,
    CipherSuite,
    ClientHelloConfig,
    HandshakePhase,
    KeyPair,
    ProtocolVersion,
    ServerHello,
    SignatureScheme,
    TlsHandshakeContext,
    TlsHandshakeEngine,
    TrafficSecrets,
} from "../src/tls-engine.js";
import type { CryptoProvider, Transport } from "../src/contracts.js";
import type { EcdhCurve, EcdhKeyPair, HashId, MLKEM768KeyPair, X25519KeyPair } from "../src/models.js";
// Compile-time check: the engine seam is part of the public SDK surface.
import type {
    CertificateSignatureAlgorithm as PublicCertificateSignatureAlgorithm,
    TlsHandshakeEngine as PublicTlsHandshakeEngine,
    TlsHandshakeContext as PublicTlsHandshakeContext,
} from "../src/index.js";

// ===========================================================================
// Mock builders
// ===========================================================================

/** Minimal CryptoProvider mock — every method returns zero-filled output. */
function createMockCryptoProvider(): CryptoProvider {
    const bytes = (n: number): Uint8Array => new Uint8Array(n);
    const pair = (len: number): X25519KeyPair => ({ publicKey: bytes(len), secretKey: bytes(len) });
    const ecdh = (curve: EcdhCurve): EcdhKeyPair => ({
        curve,
        publicKey: bytes(32),
        secretKey: bytes(32),
    });
    const kem: MLKEM768KeyPair = { publicKey: bytes(1184), secretKey: bytes(2400) };
    return {
        randomBytes: bytes,
        sha256: (data: Uint8Array): Uint8Array => bytes(data.length),
        sha384: (data: Uint8Array): Uint8Array => bytes(data.length),
        hkdf: (_h: HashId, _s: Uint8Array, _i: Uint8Array, _inf: Uint8Array, length: number) => bytes(length),
        hmac: (_h: HashId, _k: Uint8Array, data: Uint8Array) => bytes(data.length),
        aes128GcmEncrypt: (_k: Uint8Array, _n: Uint8Array, p: Uint8Array, _a: Uint8Array) => bytes(p.length),
        aes128GcmDecrypt: (_k: Uint8Array, _n: Uint8Array, c: Uint8Array, _a: Uint8Array) => bytes(c.length),
        aes256GcmEncrypt: (_k: Uint8Array, _n: Uint8Array, p: Uint8Array, _a: Uint8Array) => bytes(p.length),
        aes256GcmDecrypt: (_k: Uint8Array, _n: Uint8Array, c: Uint8Array, _a: Uint8Array) => bytes(c.length),
        aes128CcmEncrypt: (_k: Uint8Array, _n: Uint8Array, p: Uint8Array, _a: Uint8Array) => bytes(p.length),
        aes128CcmDecrypt: (_k: Uint8Array, _n: Uint8Array, c: Uint8Array, _a: Uint8Array) => bytes(c.length),
        chacha20Poly1305Encrypt: (_k: Uint8Array, _n: Uint8Array, p: Uint8Array, _a: Uint8Array) => bytes(p.length),
        chacha20Poly1305Decrypt: (_k: Uint8Array, _n: Uint8Array, c: Uint8Array, _a: Uint8Array) => bytes(c.length),
        x25519GenerateKeyPair: () => pair(32),
        x25519SharedSecret: () => bytes(32),
        ecdhGenerateKeyPair: ecdh,
        ecdhSharedSecret: (curve: EcdhCurve) => bytes(curve === "secp256r1" ? 32 : 48),
        verifySignature: () => true,
        aesEcbEncrypt: (_k: Uint8Array, block: Uint8Array) => bytes(block.length),
        mlkem768GenerateKeyPair: () => kem,
        mlkem768Decapsulate: () => bytes(32),
        x25519MLKEM768SharedSecret: () => bytes(64),
    };
}

/** Minimal Transport mock (the handshake's byte-stream carrier). */
function createMockTransport(): Transport {
    return {
        id: "mock-stream-0",
        state: { state: "open" },
        write: vi.fn().mockResolvedValue(undefined),
        read: vi.fn().mockResolvedValue(new Uint8Array(0)),
        close: vi.fn().mockResolvedValue(undefined),
        on: vi.fn(),
        once: vi.fn(),
        off: vi.fn(),
        removeListener: vi.fn(),
        emit: vi.fn().mockReturnValue(true),
        listenerCount: vi.fn().mockReturnValue(0),
        removeAllListeners: vi.fn(),
    };
}

/**
 * A consumer-side context mock mirroring quic's `QuicHandshakeContext`
 * field-for-field — QUIC never advertises compress_certificate, so
 * `compression` stays undefined; sendAlert is a no-op (QUIC signals errors
 * via CONNECTION_CLOSE).
 */
function createMockContext(): TlsHandshakeContext {
    return {
        transport: createMockTransport(),
        crypto: createMockCryptoProvider(),
        compression: undefined,
        readBuffer: new Uint8Array(0),
        transcript: [],
        cipherSuite: "TLS_AES_128_GCM_SHA256",
        aead: "AES-128-GCM",
        hash: "SHA-256",
        serverHello: undefined as unknown as ServerHello,
        clientHsTraffic: { key: new Uint8Array(16), iv: new Uint8Array(12) },
        serverHsTraffic: { key: new Uint8Array(16), iv: new Uint8Array(12) },
        clientHsTrafficSecret: new Uint8Array(32),
        serverHsTrafficSecret: new Uint8Array(32),
        masterSecret: new Uint8Array(32),
        clientAppSecret: new Uint8Array(0),
        serverAppSecret: new Uint8Array(0),
        clientHsSeq: 0,
        serverHsSeq: 0,
        hsTrafficReady: false,
        alpnProtocol: undefined,
        peerCertificate: undefined,
        currentPhase: "init",
        onDebug: undefined,
        sendAlert: vi.fn().mockResolvedValue(undefined),
    };
}

/** A TLS 1.3, Chrome-shaped ClientHello config exercising the typed unions. */
const config: ClientHelloConfig = {
    cipherSuites: ["TLS_AES_128_GCM_SHA256", "TLS_AES_256_GCM_SHA384"],
    extensionOrder: [51, 43, 45],
    keyShareGroups: ["X25519MLKEM768", "x25519"],
    signatureAlgorithms: ["rsa_pss_rsae_sha256", "ecdsa_secp256r1_sha256"],
    supportedVersions: [{ name: "TLS 1.3", wire: 0x0304 }],
    serverName: "example.com",
    alpnProtocols: ["h3"],
    grease: true,
};

/**
 * The ML-DSA schemes Chrome 158 leads with (draft-ietf-tls-mldsa-06 §3
 * Table 1: mldsa44/65/87 = 0x0904/0x0905/0x0906). Compile-time pin only —
 * contracts has no runtime scheme registry, so membership is proven by
 * assignability to `SignatureScheme`.
 */
const mlDsaSchemes: readonly SignatureScheme[] = ["mldsa44", "mldsa65", "mldsa87"];

/** A chrome-158-shaped offer carrying the ML-DSA schemes first. */
const mlDsaConfig: ClientHelloConfig = {
    ...config,
    signatureAlgorithms: [...mlDsaSchemes, ...config.signatureAlgorithms],
};

/**
 * Full Certificate fixture, parameterized by the signature-algorithm union —
 * one place builds the shape so the variant proofs below each exercise
 * exactly the union member under test, never fixture drift.
 */
function buildLeaf(signatureAlgorithm: CertificateSignatureAlgorithm): Certificate {
    return {
        tbsBytes: new Uint8Array(8),
        subjectPublicKeyInfo: new Uint8Array(8),
        subjectAltNames: ["example.com"],
        commonName: "example.com",
        notBefore: 1_600_000_000,
        notAfter: 1_900_000_000,
        keyUsageDigitalSignature: true,
        keyUsageKeyEncipherment: false,
        signatureAlgorithm,
        signatureValue: new Uint8Array(16),
        issuer: "CN=Test Root",
        isCa: false,
        selfSigned: false,
    };
}

/** The tls operation set, mocked: runHandshake / generateKeyShares / cipherSuiteToAead. */
function createMockEngine(): TlsHandshakeEngine {
    const secrets: ApplicationTrafficSecrets = {
        client: { key: new Uint8Array(16), iv: new Uint8Array(12) },
        server: { key: new Uint8Array(16), iv: new Uint8Array(12) },
    };
    return {
        runHandshake: vi.fn().mockImplementation(async (ctx: TlsHandshakeContext) => {
            ctx.currentPhase = "application";
            ctx.hsTrafficReady = true;
            ctx.alpnProtocol = "h3";
            return secrets;
        }),
        generateKeyShares: vi.fn().mockImplementation(async (groups: readonly string[]) =>
            groups.map((group): KeyPair => ({
                algorithm: group as KeyPair["algorithm"],
                privateKey: new Uint8Array(32),
                publicKey: new Uint8Array(32),
            })),
        ),
        // The exhaustive tls mapping (the only suites TLS 1.3 can negotiate).
        cipherSuiteToAead: (cipherSuite: CipherSuite): AeadAlgorithm => {
            switch (cipherSuite) {
                case "TLS_AES_128_GCM_SHA256":
                    return "AES-128-GCM";
                case "TLS_AES_128_CCM_SHA256":
                    return "AES-128-CCM";
                case "TLS_AES_256_GCM_SHA384":
                    return "AES-256-GCM";
                case "TLS_CHACHA20_POLY1305_SHA256":
                    return "CHACHA20-POLY1305";
                default:
                    throw new Error(`non-AEAD suite passed to cipherSuiteToAead: ${cipherSuite}`);
            }
        },
    };
}

// ===========================================================================
// TlsHandshakeContext — the consumer-side SPI
// ===========================================================================

describe("TlsHandshakeContext", () => {
    it("is satisfied by a quic-style consumer implementation", () => {
        const ctx = createMockContext();
        // Compile-time check: the literal above satisfies every field. Runtime
        // spot-checks of the SPI data surface the engine mutates.
        expect(ctx.cipherSuite).toBe("TLS_AES_128_GCM_SHA256");
        expect(ctx.currentPhase).toBe("init");
        expect(ctx.compression).toBeUndefined();
        expect(typeof ctx.sendAlert).toBe("function");
    });

    it("accepts a richer peerCertificate structurally (tls's ValidatedCertificate pattern)", () => {
        // tls's driver writes a ValidatedCertificate (Certificate plus chain
        // validation bookkeeping) into peerCertificate — a strict superset
        // must remain assignable to the contract's Certificate field.
        const leaf: Certificate = {
            tbsBytes: new Uint8Array(8),
            subjectPublicKeyInfo: new Uint8Array(8),
            subjectAltNames: ["example.com"],
            commonName: "example.com",
            notBefore: 1_600_000_000,
            notAfter: 1_900_000_000,
            keyUsageDigitalSignature: true,
            keyUsageKeyEncipherment: false,
            signatureAlgorithm: { kind: "supported", scheme: "rsa_pss_rsae_sha256" },
            signatureValue: new Uint8Array(16),
            issuer: "CN=Test Root",
            isCa: false,
            selfSigned: false,
        };
        const richer = { ...leaf, chainVerified: true, hostnameMatched: true };
        const ctx = createMockContext();
        ctx.peerCertificate = richer;
        expect(ctx.peerCertificate.commonName).toBe("example.com");
    });

    it("satisfies the public SDK surface type", () => {
        const ctx: PublicTlsHandshakeContext = createMockContext();
        expect(ctx.currentPhase).toBe("init");
    });
});

// ===========================================================================
// TlsHandshakeEngine — the injected engine (quic's call shape)
// ===========================================================================

describe("TlsHandshakeEngine", () => {
    it("runHandshake receives the quic call shape and mutates the context", async () => {
        const engine = createMockEngine();
        const ctx = createMockContext();
        const keyShares = (groups: readonly string[]): Promise<KeyPair[]> =>
            engine.generateKeyShares(groups, ctx.crypto);

        const secrets = await engine.runHandshake(
            ctx,
            config,
            "example.com",
            [new Uint8Array(0)],
            keyShares,
            1_700_000_000,
        );

        expect(engine.runHandshake).toHaveBeenCalledTimes(1);
        expect(ctx.currentPhase).toBe("application");
        expect(ctx.hsTrafficReady).toBe(true);
        expect(ctx.alpnProtocol).toBe("h3");
        expect(secrets.client.key).toHaveLength(16);
    });

    it("runHandshake accepts a config whose signatureAlgorithms include the ML-DSA schemes", async () => {
        // Compile-time pin: `mlDsaConfig` must be assignable to the
        // `ClientHelloConfig` parameter of `TlsHandshakeEngine.runHandshake`.
        // contracts has no runtime scheme registry, so there is nothing to
        // assert about the names at runtime beyond them crossing as data.
        const engine = createMockEngine();
        const ctx = createMockContext();

        const secrets = await engine.runHandshake(
            ctx,
            mlDsaConfig,
            "example.com",
            [new Uint8Array(0)],
            (groups): Promise<KeyPair[]> => engine.generateKeyShares(groups, ctx.crypto),
            1_700_000_000,
        );

        expect(engine.runHandshake).toHaveBeenCalledWith(
            ctx,
            mlDsaConfig,
            "example.com",
            [new Uint8Array(0)],
            expect.any(Function),
            1_700_000_000,
        );
        expect(mlDsaConfig.signatureAlgorithms).toContain("mldsa44");
        expect(mlDsaConfig.signatureAlgorithms).toContain("mldsa65");
        expect(mlDsaConfig.signatureAlgorithms).toContain("mldsa87");
        expect(ctx.currentPhase).toBe("application");
        expect(secrets.client.key).toHaveLength(16);
    });

    it("generateKeyShares is callable through quic's wrapper idiom", async () => {
        const engine = createMockEngine();
        const crypto = createMockCryptoProvider();
        const shares = await engine.generateKeyShares(["x25519", "X25519MLKEM768"], crypto);
        expect(shares).toHaveLength(2);
        expect(shares[0]?.algorithm).toBe("x25519");
        expect(engine.generateKeyShares).toHaveBeenCalledWith(
            ["x25519", "X25519MLKEM768"],
            crypto,
        );
    });

    it("cipherSuiteToAead maps all four negotiable TLS 1.3 suites", () => {
        const engine = createMockEngine();
        expect(engine.cipherSuiteToAead("TLS_AES_128_GCM_SHA256")).toBe("AES-128-GCM");
        expect(engine.cipherSuiteToAead("TLS_AES_128_CCM_SHA256")).toBe("AES-128-CCM");
        expect(engine.cipherSuiteToAead("TLS_AES_256_GCM_SHA384")).toBe("AES-256-GCM");
        expect(engine.cipherSuiteToAead("TLS_CHACHA20_POLY1305_SHA256")).toBe("CHACHA20-POLY1305");
    });

    it("satisfies the public SDK surface type", () => {
        const engine: PublicTlsHandshakeEngine = createMockEngine();
        expect(typeof engine.runHandshake).toBe("function");
    });
});

// ===========================================================================
// Wire-level data shapes
// ===========================================================================

describe("TLS wire-level data shapes", () => {
    it("ServerHello carries the negotiated suite and authoritative version", () => {
        const serverHello: ServerHello = {
            protocolVersion: 0x0303,
            random: new Uint8Array(32),
            sessionId: new Uint8Array(32),
            cipherSuite: "TLS_AES_256_GCM_SHA384",
            compressionMethod: 0,
            selectedVersion: { name: "TLS 1.3", wire: 0x0304 },
            extensions: new Uint8Array(0),
        };
        expect(serverHello.selectedVersion.name).toBe("TLS 1.3");
        const version: ProtocolVersion = serverHello.selectedVersion;
        expect(version.wire).toBe(0x0304);
    });

    it("TrafficSecrets / ApplicationTrafficSecrets are pure key+iv data", () => {
        const oneWay: TrafficSecrets = { key: new Uint8Array(32), iv: new Uint8Array(12) };
        const both: ApplicationTrafficSecrets = { client: oneWay, server: oneWay };
        expect(both.client.key).toHaveLength(32);
    });

    it("HandshakePhase and AlertLevel cover the engine's error surface", () => {
        const phases: readonly HandshakePhase[] = [
            "init", "client_hello", "server_hello", "key_exchange",
            "encrypted_extensions", "certificate", "certificate_verify",
            "finished", "client_finished", "application",
        ];
        expect(phases).toHaveLength(10);
        const levels: readonly AlertLevel[] = ["warning", "fatal"];
        expect(levels).toHaveLength(2);
    });
});

// ===========================================================================
// CertificateSignatureAlgorithm — the 0.2.8 signature-algorithm union
// ===========================================================================

describe("CertificateSignatureAlgorithm", () => {
    /**
     * The `rejected` variant, named for readability in the fixtures below.
     * `Extract` keeps the alias welded to the real union member instead of
     * duplicating its shape by hand.
     */
    type RejectedAlgorithm = Extract<CertificateSignatureAlgorithm, { kind: "rejected" }>;

    it("compiles a Certificate literal for a supported signature algorithm", () => {
        const leaf: Certificate = buildLeaf({ kind: "supported", scheme: "ecdsa_secp521r1_sha512" });
        expect(leaf.signatureAlgorithm.kind).toBe("supported");
        if (leaf.signatureAlgorithm.kind === "supported") {
            expect(leaf.signatureAlgorithm.scheme).toBe("ecdsa_secp521r1_sha512");
        }
        expect(leaf.selfSigned).toBe(false);
    });

    it("compiles a Certificate literal for every rejected reason", () => {
        // All four policy reasons, each with a real dotted-arc OID: SHA-1 RSA,
        // MD5 RSA, RSA-PSS (parameters declined), and an OID with no mapping.
        const rejected: readonly RejectedAlgorithm[] = [
            { kind: "rejected", reason: "sha1", oid: "1.2.840.113549.1.1.5" },
            { kind: "rejected", reason: "md5", oid: "1.2.840.113549.1.1.4" },
            { kind: "rejected", reason: "pss-parameters", oid: "1.2.840.113549.1.1.10" },
            { kind: "rejected", reason: "unknown", oid: "1.3.6.1.4.1.99999.1" },
        ];
        for (const algorithm of rejected) {
            const leaf: Certificate = buildLeaf(algorithm);
            expect(leaf.signatureAlgorithm).toEqual(algorithm);
        }
    });

    it("a rejected entry without oid does not compile", () => {
        // @ts-expect-error — `oid` is required on `rejected`; as a function
        // argument the whole literal fails (TS2345), not TS2741
        const withoutOid: Certificate = buildLeaf({
            kind: "rejected",
            reason: "sha1",
        });
        expect(withoutOid).toBeDefined();
    });

    it("a supported entry carrying reason does not compile", () => {
        const withReason: Certificate = buildLeaf({
            kind: "supported",
            scheme: "rsa_pkcs1_sha256",
            // @ts-expect-error — `reason` only exists on `rejected` (TS2353)
            reason: "sha1",
        });
        expect(withReason).toBeDefined();
    });

    it("a reason outside the union does not compile", () => {
        const wrongReason: Certificate = buildLeaf({
            kind: "rejected",
            oid: "1.2.840.113549.1.1.11",
            // @ts-expect-error — TS2820 literal check with "did you mean" hint
            reason: "sha512",
        });
        expect(wrongReason).toBeDefined();
    });

    it("a Certificate literal without selfSigned does not compile", () => {
        // @ts-expect-error — `selfSigned` is required since 0.2.8 (TS2741)
        const missingSelfSigned: Certificate = {
            tbsBytes: new Uint8Array(8),
            subjectPublicKeyInfo: new Uint8Array(8),
            subjectAltNames: ["example.com"],
            commonName: "example.com",
            notBefore: 1_600_000_000,
            notAfter: 1_900_000_000,
            keyUsageDigitalSignature: true,
            keyUsageKeyEncipherment: false,
            signatureAlgorithm: { kind: "supported", scheme: "rsa_pss_rsae_sha256" },
            signatureValue: new Uint8Array(16),
            issuer: "CN=Test Root",
            isCa: false,
        };
        expect(missingSelfSigned).toBeDefined();
    });

    it("the old signatureScheme field does not compile", () => {
        const legacy: Certificate = {
            ...buildLeaf({ kind: "supported", scheme: "rsa_pss_rsae_sha256" }),
            // @ts-expect-error — signatureScheme was replaced by the
            // signatureAlgorithm union in 0.2.8 (TS2353 excess property)
            signatureScheme: "rsa_pss_rsae_sha256",
        };
        expect(legacy).toBeDefined();
    });

    it("switching over kind is exhaustively checkable at compile time", () => {
        // No `default` arm: with strictNullChecks the declared `string` return
        // makes a missing `kind` member a build error (TS2366, function lacks
        // ending return statement) — adding a variant forces every consumer
        // switch to handle it. This repo has no assertNever helper; the
        // declared-return-type switch is the compile-enforced equivalent.
        const describeAlgorithm = (algorithm: CertificateSignatureAlgorithm): string => {
            switch (algorithm.kind) {
                case "supported":
                    return `scheme:${algorithm.scheme}`;
                case "rejected":
                    return `rejected:${algorithm.reason}(${algorithm.oid})`;
            }
        };
        expect(describeAlgorithm({ kind: "supported", scheme: "ed25519" })).toBe("scheme:ed25519");
        expect(
            describeAlgorithm({ kind: "rejected", reason: "sha1", oid: "1.2.840.113549.1.1.5" }),
        ).toBe("rejected:sha1(1.2.840.113549.1.1.5)");
    });

    it("the union is on the public SDK surface (barrel re-export)", () => {
        // Compile-time check: src/index.ts exports the type, so implementing
        // packages can alias the canonical union without reaching into the
        // module file.
        const viaBarrel: PublicCertificateSignatureAlgorithm = {
            kind: "rejected",
            reason: "pss-parameters",
            oid: "1.2.840.113549.1.1.10",
        };
        expect(viaBarrel.reason).toBe("pss-parameters");
    });
});
