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
