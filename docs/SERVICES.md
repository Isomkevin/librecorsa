# Overline Services protocol, version 1

**In the game:** Settings, Audio, Race engineer AI, **Overline Cloud**: type the server's address and press Connect.
An account is made there (no email, no password; its key stays in this browser). Your radio engineer and the Overlord
then use the server's frontier models, paid for in credits, which you can buy there with any way to pay the server
offers (cards, M-Pesa, mobile money). Whenever the server can't answer, or you're out of credits, the game answers in
its own words as it always has. A build can preset the address with `NEXT_PUBLIC_OVERLINE_CLOUD_URL`.

The client is `src/lib/services/overline-services.ts`; `scripts/verify/verify-services.ts` checks it against a
stand-in server. Overline Cloud, LESOM Dynamics Venture Studio's server, is a separate, proprietary program: it
contains none of the game's code and meets it only over this protocol, which anyone may implement.


How the game talks to a service that gives it frontier AI models and sells credits for them. Overline Cloud is one
implementation; the protocol is open, and anyone may run their own. The game treats every service as optional: when
one is unreachable, out of credits or failing, the game carries on with its local AI or its own words.

All requests and answers are JSON over HTTPS. A player's requests carry their account key:
`Authorization: Bearer ovk_...`. Errors are `{"error": {"code": "...", "message": "..."}}` with an HTTP status.

## Discovery

`GET /v1/capabilities` (no key)

```json
{
  "protocol": "overline-services/1",
  "service": "Overline Cloud",
  "chat": { "available": true, "purposes": ["default", "engineer", "overlord", "coach"], "maxOutputTokens": 1024 },
  "credits": {
    "starter": 100,
    "packs": [{ "id": "small", "label": "Small", "credits": 500, "prices": { "USD": 4.99, "KES": 650 }, "enabled": true }],
    "providers": [{ "id": "p_mpesa_...", "label": "M-Pesa", "type": "mpesa", "currencies": ["KES"], "needsPhone": true, "test": false }]
  }
}
```

A client checks `protocol` starts with `overline-services/1` before anything else.

## Accounts

- `POST /v1/accounts` `{"name": "optional, shown nowhere public"}` → `201 {"accountId", "key", "credits"}`. The key is
  shown once; the service keeps only its hash. No email, no password.
- `GET /v1/me` → `{"accountId", "name", "credits"}`
- `DELETE /v1/me` → `{"deleted": true}`: the account, its usage and its credits are gone.

## Chat

`POST /v1/chat`

```json
{ "purpose": "overlord", "messages": [{ "role": "system", "content": "..." }, { "role": "user", "content": "..." }], "maxTokens": 300, "temperature": 0.6 }
```

→ `{"text", "model", "provider", "usage": {"inputTokens", "outputTokens"}, "cost", "credits", "fellThrough"}`

- `purpose` picks the service's route for it (an unknown purpose uses `default`).
- At most 40 messages, 24,000 characters, `maxTokens` up to `maxOutputTokens`.
- `402 no_credits` before any model is asked when the account cannot cover the request's worst case; `502 all_failed`
  when every model routed for the purpose failed (nothing is charged); `503 no_model` when none is set up.

## Credits

- `POST /v1/checkout` `{"pack", "provider", "currency", "phone"?, "email"?}` →
  `201 {"reference", "status": "pending", "redirectUrl" | null, "instructions" | null, "amount", "currency", "credits", "provider"}`.
  Open `redirectUrl` for the player when there is one (a provider's checkout page), else show `instructions` (M-Pesa:
  "check your phone").
- `GET /v1/checkout/{reference}` → `{"reference", "status": "pending" | "credited" | "failed", "credits", "detail", "account"}`.
  Asking makes the service check with the provider (at most every few seconds); poll it while the player pays.

Credits are only ever added when the provider's own API confirms the payment, for the right amount in the right
currency, once. Providers' notifications only prompt that check.

## Commerce

Everything below is optional for a service, and a service in its research build (`capabilities.commerce.forSale`
false) sells nothing: `POST /v1/checkout`, `/v1/store/checkout` and `/v1/market/{id}/checkout` answer
`403 not_for_sale`, the store lists items without prices, and only free listings are taken.

`GET /v1/capabilities` adds:

```json
"commerce": {
  "forSale": true,
  "licenceKey": "<Ed25519 public key, 32 bytes, base64url>",
  "store": "/v1/store",
  "market": { "listings": "/v1/market", "catalogue": "/v1/market/catalogue.json", "kinds": ["car", "circuit", "livery", "challenge", "mixed"], "maxBytes": 67108864, "creatorShare": { "none": 0.8, "creator": 0.85, "studio": 0.88 } },
  "sponsors": "/v1/sponsors",
  "generators": { "endpoint": "/v1/generate", "tools": ["circuit", "livery", "campaign"], "perDay": { "none": 5, "creator": 50, "studio": 300 } }
}
```

### Store and licences

- `GET /v1/store` (key optional) → `{"forSale", "skus": [{"id", "kind": "pack" | "plan", "label", "description", "prices", "grants", "owned"}], "plan", "providers"}`
- `POST /v1/store/checkout` `{"sku", "provider", "currency", "phone"?, "email"?}` → as `POST /v1/checkout`; poll
  `GET /v1/checkout/{reference}` the same way. Content is granted, not credits (a plan may add credits too).
- `GET /v1/me/licence` → `{"licence": "<payload>.<signature>", "publicKey", "items": [{"id", "exp"?}]}`. The payload
  (base64url JSON) is `{"v": 1, "service", "account", "items", "issued", "until"}`; the signature is Ed25519 over the
  payload's bytes. A client checks it against a key it pinned (or the service's `licenceKey`), keeps it, and fetches a
  fresh one after `until`; offline it keeps trusting the last good one.
- `GET /v1/licence-key` → `{"publicKey", "alg": "Ed25519"}`

### Marketplace

- `GET /v1/market?kind=&q=` (key optional) → `{"listings": [{"id", "packageId", "kind", "title", "description", "version", "license", "creator", "prices", "paid", "owned", "bytes", "counts", "downloads", "updated"}]}`
- `GET /v1/market/catalogue.json` → a mod catalogue (the game's format 1) of the live free listings.
- `GET /v1/me/catalogue` → `{"url"}`: this account's own catalogue, which adds the paid listings it owns; its links
  work without the account key, so the game's mod panel reads it like any catalogue.
- `POST /v1/market` `{"packageId", "kind", "title", "description"?, "version", "license", "contentHash", "prices"?, "rights": {"ownWork" | "licensed": true, "statement", "sources"?}, "provenance"?, "checks"?}` → `201 {"id", "status": "awaiting", "upload"}`.
  The same package id again is a new version (back to review).
- `PUT /v1/market/{id}/file` (body: the package's zip) → `{"status": "pending", "sha256", "bytes", "counts"}`. Its
  `mod.json` must name the listing's package and version.
- `GET /v1/market/{id}/file` → the zip: free and live for anyone; paid to its owner and creator (`402 not_owned` otherwise).
- `POST /v1/market/{id}/checkout` → as the store's checkout.
- `POST /v1/market/{id}/report` `{"reason", "contact"?}` (no key) → `201`: a rights holder's report, answered within 48 hours.
- `GET /v1/me/listings`, `GET /v1/me/earnings` → a creator's listings (with review status and notes) and earnings.

### Sponsors

- `GET /v1/sponsors?region=KE` → `{"slots": [{"id", "kind", "sponsor", "text", "image", "link", "colours", "ends"}]}`: the slots running now.
- `POST /v1/sponsors/reach` `{"counts": {"<slot id>": 12}}` (no key) → counted per slot and day. Send nothing that
  identifies a player.

### Generators

`POST /v1/generate` `{"tool": "circuit" | "livery" | "campaign", "prompt"}` → `{"tool", "result", "model", "cost", "credits", "left"}`.
`result` is checked data: a circuit is a track generator spec (`seed`, `lengthM`, `widthM`, `corners`, `character`,
`direction`, `elevationM`, `name`, `story`), a livery a GT3 livery (`pattern`, colours, invented sponsor names), a
campaign an Overlord campaign (`title`, `intro`, 3 to 6 `events`). `429 allowance` past the day's allowance;
`502 bad_output` when the model's answer could not be used (nothing is counted against the allowance).
