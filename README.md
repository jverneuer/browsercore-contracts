# @browsercore/contracts

[![npm version](https://img.shields.io/npm/v/@browsercore/contracts)](https://www.npmjs.com/package/@browsercore/contracts)
[![CI](https://img.shields.io/github/actions/workflow/status/jverneuer/browsercore-contracts/ci.yml?label=ci)](https://github.com/jverneuer/browsercore-contracts/actions/workflows/ci.yml)

The canonical interface package for the browsercore stack. Every protocol
package, runtime adapter, and consumer depends on these contracts; they define
how components communicate without coupling them to each other. This package
is the canonical single definition for `Transport`, `CryptoProvider`, and
`CompressionProvider`: `@browsercore/transport` re-exports `Transport`,
`@browsercore/crypto` re-exports `CryptoProvider`, and
`@browsercore/compression` declares its own structural copy. It also holds
the `Platform` service contracts for events, time, telemetry, and network.

Every `Platform` bundle is optional, so capabilities are resolved rather than
faked. `Network.udp` is a factory (`UdpSocketFactory`), `Clock` is the time
contract, and `TlsHandshakeEngine` is the seam that lets quic drive a TLS
handshake without importing `@browsercore/tls`. The `ProxyConfig` family,
`ProfileId`, and `CookieJarConsumer` have their canonical homes here too.
`CertificateSignatureAlgorithm` and `Certificate.selfSigned` live here as
well; `@browsercore/tls` imports and re-exports them from this package, so
there is one `Certificate` definition instead of a second one beside the
engine contract. Surfaces that deliberately stay package-local (the full
`CookieJar`, for example) say so at each definition.

## Why this package exists

**No drift between packages.** Without a shared contracts package, every
`@browsercore/*` package would define its own version of `Transport`,
`BrowserProfile`, `FetchClient`, etc. When one package changes a shape, the
others silently break at runtime. Centralizing every cross-package interface
here turns that into a compile error the moment any package diverges.

**Alternative implementations welcome.** The contracts define exactly what a
component must satisfy, nothing more. To write a different transport,
implement `Transport`. For a different crypto backend, implement
`CryptoProvider` (synchronous; WebCrypto cannot satisfy it, see
[docs/design-decisions.md](docs/design-decisions.md) for why that is
deliberate and what an async future would cost). For a different runtime
(Bun, Deno, Workers), implement the `Platform` service interfaces. The
contracts are the spec; the packages are the reference implementations.

**Implementation-independent.** No `node:crypto`, `node:net`, `Buffer`, or
any runtime details leak into these types. They are portable TypeScript
interfaces and plain data.

## Install

```sh
npm install @browsercore/contracts
```

## Usage

### Importing types (compile-time only)

```ts
import type { Net, DnsResolver, Transport, BrowserProfile } from "@browsercore/contracts";
```

Type imports are erased at compile time, so they cost nothing at runtime.

### Importing wire code tables (runtime)

```ts
import { CIPHER_SUITE_CODES, NAMED_GROUP_CODES } from "@browsercore/contracts";

const aes128 = CIPHER_SUITE_CODES["TLS_AES_128_GCM_SHA256"]; // 0x1301
const x25519 = NAMED_GROUP_CODES["x25519"];                  // 0x001d
```

### Implementing an alternative package

```ts
import type { Transport, TransportState, CloseReason } from "@browsercore/contracts";

class MyCustomTransport implements Transport {
    // Implement the interface and the rest of the stack works unchanged
}
```

## Architecture

```
@browsercore/contracts (this package: interfaces, services, models)
         ▲
         │
  ┌──────┼─────────────────────────────┐
  │      │                             │
  ▼      ▼                             ▼
transport   tls   http1   http2   http3   quic   fetch   crypto   compression
  │         │      │       │       │       │       │        │         │
  └─────────┴──────┴───────┴───────┴───────┴───────┴────────┴─────────┘
                                    ▼
                           browsersmith (composition root, builds Platform)
```

Dependency direction is strictly upward; contracts is the root dependency.
Protocol packages import no `node:*` builtins; runtime capabilities arrive
through the injected `Platform`, which `browsersmith` (the composition root)
builds and threads down through options (network, crypto, compression,
events, telemetry, time, trust).

## What's inside

| Module | Purpose | Key exports |
|---|---|---|
| **Contracts** | Canonical provider interfaces, the single definitions the implementing packages re-export | `CryptoProvider`, `CompressionProvider`, `Transport`, `DatagramTransport`, `UdpSocketFactory`, `CookieJar`, `PacketCallback` |
| **Platform** | The composition root + per-service bundles, **every bundle optional** | `Platform`, `PlatformOptions`, `Network`, `Crypto`, `Compression`, `Trust` |
| **Events** | Structural emitter interface (a method surface, **not** EventTarget-backed) injected via `Platform.events` | `EventProvider`, `TypedEventEmitter<T>` |
| **Time** | The canonical Clock (wall + monotonic + sleep + timers) and the Duration/Scheduler helpers | `Clock`, `TimerHandle`, `Time`, `Duration`, `Scheduler`, `Deadline` |
| **TLS Engine** | The quic↔tls handshake seam; protocol packages never import each other | `TlsHandshakeEngine`, `TlsHandshakeContext`, `ClientHelloConfig`, `ServerHello`, `Certificate`, `CertificateSignatureAlgorithm`, `CipherSuite`, `NamedGroup`, `SignatureScheme`, `AeadAlgorithm`, `ProtocolVersion`, `KeyPair`, `TrafficSecrets`, `ApplicationTrafficSecrets`, `HandshakePhase`, `AlertLevel` |
| **TLS Session** | The tls↔browsersmith resumption seam: one ticket record per NewSessionTicket and the string-keyed (SNI) ticket store browsersmith implements and tls consumes; sync by design, and `get` never consumes, so the caller pops via `delete` | `TlsSessionStore`, `TlsResumptionTicket` |
| **Config** | Canonical configuration types | `ProxyConfig`, `ProxyScheme`, `ProxyTarget`, `ProxyCredentials`, `CookieJarConsumer` |
| **Telemetry** | OTel-aligned observability | `Logger`, `Tracer`, `Span`, `Metrics`, `Telemetry` |
| **Models** | Shared data structures that cross package boundaries | `BrowserProfile`, `TlsProfile`, `Http1Profile`, `Http2Profile`, `ProfileId`, `Request`, `Response`, `Headers`, `Cookie`, `TransportState`, `CloseReason`, `ContentEncoding` |
| **Net** | Platform-agnostic TCP + DNS contracts for runtime portability (`DnsResolver.lookupAll?`, an optional single dual-family lookup) | `Net`, `DnsResolver`, `Socket`, `ConnectOptions`, `IPAddress` |
| **IANA Tables** | Canonical TLS wire code lookup tables (single source of truth) | `CIPHER_SUITE_CODES`, `NAMED_GROUP_CODES`, `SIGNATURE_SCHEME_CODES`, `VERSION_CODES`, `CIPHER_GREASE_PLACEHOLDER` |

This package defines no protocol connection contracts (`TlsConnection`,
`Http1Connection`, `Http2Connection`, `Http3Connection`, `QuicConnection`,
`QuicStream`, `FetchClient`) and no options layer (`TlsOptions` …
`FetchClientOptions`): every consumer binds the implementation-local types
exported by the protocol packages themselves. `Transport` and
`CryptoProvider` here are the canonical single definitions, re-exported by
`@browsercore/transport` and `@browsercore/crypto` respectively.

## Platform semantics

**Every `Platform` bundle is optional** (`network?`, `crypto?`,
`compression?`, `events?`, `telemetry?`, `time?`, `trust?`), and every `Network`
member is optional (`tcp?`, `dns?`, `udp?`). A platform carries exactly the
capabilities its runtime has; nothing has to be faked. The contract is:

- **Consumers resolve what they use and throw typed errors naming the
  missing capability.** With optional bundles the guarantee is expressed
  by omitting the field, and consumers write
  `platform.network?.tcp ?? throw missingCapability("platform.network.tcp")`.
- **Implementers may provide everything**: an implementation providing
  more than a consumer requires (e.g. `browsersmith`'s `createPlatform()`)
  always satisfies the interface. Optionality removes the obligation to
  fake capabilities, never the permission to supply them.

**UDP is a factory, not an instance.** `Network.udp` is a
`UdpSocketFactory`: `connect(address)` returns a per-connection
`DatagramTransport`. Sockets bind at connection time, per connection, and
UDP-less runtimes (Cloudflare Workers) omit the capability instead of
dead-binding a socket.

**`trust` carries the runtime's root store.** `Trust.rootStore()` returns
the DER trust anchors the runtime offers its own TLS stack (Node's bundled
Mozilla store plus `NODE_EXTRA_CA_CERTS`). It is the runtime's own root
program, not Chrome's root program; certificate verification policy lives
in `@browsercore/tls`, which receives the anchors as plain bytes.

**`Clock` is the time contract.** `now()` (wall, epoch ms),
`monotonic()` (monotonic ms; never `Date.now()` deltas for deadline math),
`sleep(ms)`, `setTimeout(ms, fn)` / `clearTimeout(handle)` with
`TimerHandle` an opaque `object` (not `NodeJS.Timeout`; runtime timer
tokens must not leak into published declarations). `Time` is the
`Platform` bundle name aliasing `Clock`; `Duration`/`Scheduler`/
`Deadline` serve duration-composed scheduling.

**`TlsHandshakeEngine` is the quic↔tls seam.** Protocol packages never
import each other (the no-hard-wires invariant); this interface,
`runHandshake` / `generateKeyShares` / `cipherSuiteToAead` plus the pure
handshake data types, is what `@browsercore/tls` implements and the
composition root injects into quic.

**`Certificate.signatureAlgorithm` is a discriminated union.** Parsing
never throws on a structurally valid certificate:
`CertificateSignatureAlgorithm` records the outcome, either
`{ kind: "supported", scheme }` when the OID maps to a scheme the
engine can verify, or `{ kind: "rejected", reason: "sha1" | "md5" |
"pss-parameters" | "unknown", oid }`, naming the policy reason and the
dotted-arc OID when policy declines it. Acceptance is the engine's decision,
not the parser's. This matches Chrome, which parses SHA-1-signed roots but
refuses to rely on them. `Certificate.selfSigned` is true when the subject
DN bytes equal the issuer DN bytes. Consumers switch on
`peerCertificate.signatureAlgorithm.kind`: `"supported"` reads `.scheme`;
`"rejected"` surfaces `.reason`/`.oid` instead of a thrown error:

```ts
import type { Certificate } from "@browsercore/contracts";

/** `kind` narrows the union; the exhaustive switch needs no default arm. */
function describeIssuerSignature(certificate: Certificate): string {
    switch (certificate.signatureAlgorithm.kind) {
        case "supported":
            return `signed with ${certificate.signatureAlgorithm.scheme}`;
        case "rejected":
            return `refusing ${certificate.signatureAlgorithm.reason} (${certificate.signatureAlgorithm.oid})`;
    }
}
```

**Canonical config homes.** `ProxyConfig`/`ProxyScheme`/`ProxyTarget`/
`ProxyCredentials` (verbatim from `@browsercore/proxy`), `ProfileId` (the
ten built-in registry ids), and `CookieJarConsumer` (the minimal jar surface
fetch actually calls; `@browsercore/cookies`' full jar satisfies it
structurally) are defined here as canonical.

Further rationale (why the sync crypto/compression contracts are deliberate,
why WebCrypto/CompressionStream are not valid backends, and what an async
future would cost) lives in
[docs/design-decisions.md](docs/design-decisions.md).

## Design rules

1. **If a type crosses a package boundary, it lives here.** Litmus test:
   *"Could someone build an alternative package against it?"* If yes →
   contracts. If only one package uses it → stays in that package.

2. **No runtime behavior.** Only TypeScript types and `const` data tables.
   No classes with logic, no functions with side effects.

3. **No Node built-ins.** Types reference only portable primitives:
   `string`, `number`, `Uint8Array`, `Promise`, `IterableIterator`.

4. **Branded types live in the implementing packages.** Opaque ID brands
   (`TransportId` in transport, `ConnectionId` in quic, `CryptoSessionId` in
   crypto) are defined per-package and stay assignable to the plain
   `string`/`number` fields here. Contracts itself ships plain aliases:
   `ProfileId` is a plain `string`, not a brand.

5. **Discriminated unions for state.** `TransportState`, `CloseReason`,
   `TlsState` model every valid state explicitly, invalid combinations
   are unrepresentable.

## Zero overhead

All type exports are erased by the TypeScript compiler. The only runtime
exports are the IANA wire code tables (plus the `CIPHER_GREASE_PLACEHOLDER`
constant) and the `Duration` factory, plain
`const` objects with no dependencies, no side effects.

## Contributing

Contributions are welcome: bug reports, reproductions, docs and code alike. Start with [CONTRIBUTING.md](CONTRIBUTING.md); the full guide lives in the [browsersmith repo](https://github.com/jverneuer/browsersmith/blob/main/CONTRIBUTING.md). First timer? Check the [`good first issue`](https://github.com/jverneuer/browsercore-contracts/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) label. Security issues: [SECURITY.md](SECURITY.md), never a public issue.
