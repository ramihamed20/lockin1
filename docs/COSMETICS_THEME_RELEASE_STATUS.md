# Three-stage theme checkpoint

Base 630d14635b6a1161d8f30388ebe1a9bd85ec95d8, including the unrelated Starmo merge.

1. Versioned theme release schema and server validation of six palette roles
   and seven contrast pairs. Service retains prior releases.
2. Test-only superuser publication endpoint with actor provenance, product
   row lock, expected-version conflict (409), and draft-to-active transition.
   Published catalog exposes latest release; retired themes only to owners.
3. Paginated server-backed preview through existing session API client at
   /#/store?preview=published-themes in development and E2E builds only.
   Invalid palette data is rejected; no fallback to fabricated server data.

Previous PostgreSQL run 47964166821 had 24 passing and one failing test:
strict equipment payload validation raised a list-shaped error inside
Serializer.to_internal_value. This patch uses a field-shaped error.
The existing regression test remains in place.

No global theme activation, admin visual studio, equipment UI, checkout,
financial changes, real published products, or Staging runtime enablement.
New tests require CI evidence. Release history is append-only through the
service, not database-trigger immutable. Full semantic tokens, cross-device
equipment revision, account-retention policy and browser validation remain.
