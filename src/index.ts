/**
 * @browsercore/contracts — the public SDK surface for the browsercore stack.
 *
 * This package contains every type that defines how BrowserCore components
 * communicate with each other. It is implementation-independent: no `node:crypto`,
 * `node:net`, `Buffer`, curl, OpenSSL, ngtcp2, or any runtime builtin.
 *
 * Litmus test: "Could another package reasonably import this type?"
 * If yes → belongs here. If only one protocol touches it → stays in that package.
 *
 * Architecture — every interface here is injected through `Platform`:
 *
 *   @browsercore/contracts (this package — defines the contracts)
 *           ▲
 *           │ (depend on, never import from)
 *    ┌──────┼─────────────┐
 *    │      │             │
 *    ▼      ▼             ▼
 *   tls    http2       transport
 *    │       │             │
 *    └───────┴─────────────┘
 *            ▼
 *   browsersmith (composition root — builds & threads Platform)
 */

// ===========================================================================
// Contracts — interfaces that define the API
// ===========================================================================

export type {
    // Provider contracts
    CryptoProvider,
    CompressionProvider,
    Transport,
    DatagramTransport,
    UdpSocketFactory,
    // Client contracts
    CookieJar,
    // Cross-cutting
    PacketCallback,
    PacketInspectionOptions,
} from "./contracts.js";

// ===========================================================================
// Models — shared data structures
// ===========================================================================

export type {
    // Identifiers
    ProfileId,
    RegisteredProfileId,
    // Browser profile
    BrowserProfile,
    TlsProfile,
    Http1Profile,
    Http2Profile,
    HpackProfile,
    Http2PriorityFrame,
    // HTTP messages
    Request,
    Response,
    FetchOptions,
    FetchResponse,
    // Headers
    Headers,
    // Cookies
    Cookie,
    // Crypto types
    HashId,
    EcdhCurve,
    X25519KeyPair,
    MLKEM768KeyPair,
    EcdhKeyPair,
    // Transport types
    UdpAddress,
    TransportState,
    CloseReason,
    DatagramCloseReason,
    TlsState,
    // Compression
    ContentEncoding,
} from "./models.js";

// IANA TLS parameter registries — canonical wire code tables.
export {
    CIPHER_GREASE_PLACEHOLDER,
    CIPHER_SUITE_CODES,
    NAMED_GROUP_CODES,
    SIGNATURE_SCHEME_CODES,
    VERSION_CODES,
} from "./models.js";

// ===========================================================================
// TcpTransport — platform-agnostic TCP + DNS contracts
// ===========================================================================

export type {
    ConnectOptions,
    Socket,
    Net,
    DnsResolver,
    IPAddress,
    Network,
} from "./tcp-transport.js";

// ===========================================================================
// TLS engine — the quic↔tls handshake seam (no-hard-wires)
// ===========================================================================

export type {
    // Canonical TLS wire-level types (aliases arrive with @browsercore/tls)
    AeadAlgorithm,
    CipherSuite,
    NamedGroup,
    SignatureScheme,
    // Canonical since 0.2.8; tls 0.4.19–0.6.3 imported and re-exported it
    // from here, while tls 0.6.4+ declares its own superset SignatureScheme
    // union (jverneuer/browsercore-tls#133) — the follow-up is for tls to
    // import the canonical union again once both carry the same names
    // (jverneuer/browsercore-contracts#35)
    CertificateSignatureAlgorithm,
    ProtocolVersion,
    // Handshake data shapes
    ClientHelloConfig,
    ServerHello,
    Certificate,
    KeyPair,
    TrafficSecrets,
    ApplicationTrafficSecrets,
    HandshakePhase,
    AlertLevel,
    // The engine seam
    TlsHandshakeContext,
    TlsHandshakeEngine,
} from "./tls-engine.js";

// ===========================================================================
// TLS session resumption — the tls↔browsersmith ticket store seam
// ===========================================================================

export type {
    TlsResumptionTicket,
    TlsSessionStore,
} from "./tls-session.js";

// ===========================================================================
// Config — canonical configuration types (aliases arrive next wave)
// ===========================================================================

export type {
    ProxyScheme,
    ProxyConfig,
    ProxyTarget,
    ProxyCredentials,
    CookieJarConsumer,
} from "./config.js";

// ===========================================================================
// Events — platform-agnostic event contracts
// ===========================================================================

export type {
    EventProvider,
    TypedEventEmitter,
} from "./events.js";

// ===========================================================================
// Telemetry — logging, tracing, metrics
// ===========================================================================

export type {
    Logger,
    Span,
    Tracer,
    Metrics,
    Telemetry,
} from "./telemetry.js";

// ===========================================================================
// Time — clock and scheduler
// ===========================================================================

export type {
    Clock,
    TimerHandle,
    Deadline,
    Scheduler,
    Time,
} from "./time.js";

/** Duration static factories — `Duration.seconds(5)`, `Duration.milliseconds(250)`. */
export { Duration } from "./time.js";

// ===========================================================================
// Platform — composition root
// ===========================================================================

export type {
    Compression,
    Crypto,
    Platform,
    PlatformOptions,
    Trust,
} from "./platform.js";

// The former Options layer (TlsOptions/Http1Options/…/FetchClientOptions) and
// the Protocol Connection Contracts (TlsConnection/Http1Connection/…
// /QuicConnection/QuicStream/FetchClient) were removed: zero consumers
// repo-wide, every consumer binds implementation-local types
// (replaceability audit 2026-11-16).
