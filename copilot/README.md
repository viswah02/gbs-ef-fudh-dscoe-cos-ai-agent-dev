# CoS MCP for Copilot Studio and Teams

This is the backend-proxied design, not a new Snowflake-managed MCP server.
It reuses the existing `COS_AGENT` and semantic views. No SQL DDL, grants,
Power Platform resources, or live infrastructure are created by these files.

```mermaid
flowchart LR
  Teams --> Copilot[Copilot Studio]
  Copilot -->|Per-user OAuth token| MCP[CoS API /api/mcp/]
  MCP --> Identity[Validate API audience and delegated scope]
  Identity --> Scope[Resolve governed market entitlement]
  Scope --> Agent[COS_AGENT with immutable app_ntid]
  Agent --> Data[Snowflake semantic views and row-access policy]
  Data --> Agent
  Agent --> MCP
  MCP --> Copilot
```

## 1. Identity prerequisites

Ask the identity administrator to register/approve the CoS API and an OAuth
client for the Power Platform connector in the corporate Entra tenant:

- Expose a delegated API scope `cos.access`; use v2 access tokens for this API.
- Grant the connector client delegated permission to that scope and obtain consent.
- Register the redirect URI shown by the connector's Security page. Do not assume
  the old ASK Finance connector's redirect URI applies to this new connector.
- Verify an approved signed claim maps uniquely to the employee's NTID. The default
  `preferred_username` handling removes `@domain` and uppercases the prefix; verify
  that matches the Snowflake assignment directory. Do not use chat text or a tool
  parameter as authorization evidence.

Teams sign-in alone is insufficient: each tool call must carry a delegated access
token for the CoS API. App-only tokens and missing/wrong delegated scopes are rejected.
The MCP verifier reuses `EntraTokenValidator` to validate signature, issuer,
audience and expiration. SDK resource-URL checking is explicitly disabled because
the verifier validates the approved API audience, which may be an application ID
rather than the MCP HTTPS URL.

The browser can continue using `AUTH_PROVIDER=pingfederate`. MCP uses its separate
Entra bearer-token path, not a browser session cookie or Ping client secret.

## 2. Configure and deploy the backend

Keep MCP disabled until identity, network access, and Snowflake RLS are approved.
Example non-secret settings (replace all placeholders):

```dotenv
MCP_ENABLED=true
MCP_PUBLIC_URL=https://<COS_API_HOST>/api/mcp/
MCP_REQUIRED_SCOPE=cos.access
ENTRA_AUDIENCE=<COS_API_APP_ID>
ENTRA_ISSUER=https://login.microsoftonline.com/<TENANT_ID>/v2.0
ENTRA_JWKS_URI=https://login.microsoftonline.com/<TENANT_ID>/discovery/v2.0/keys
ENTRA_NTID_CLAIM=preferred_username
```

Use the actual `aud` value issued for the API, not the connector client's ID.
MCP requires the canonical HTTPS URL ending in `/api/mcp/`; don't omit the slash.
Configure the existing Snowflake key-pair credentials using the approved secret
manager. The PAT used for diagnostics is not used by the backend Agent client.
Pin an approved immutable `CORTEX_AGENT_VERSION`; do not switch to LIVE.

Docker Compose forwards these settings. CloudFormation exposes `McpEnabled`,
`McpRequiredScope`, `McpEntraAudience`, `McpEntraIssuer`, `McpEntraJwksUri`, and
`McpEntraNtidClaim`; the public URL is derived from `ApplicationHostname`.
Defaults leave MCP disabled. Restart/redeploy to apply settings and install the
updated backend requirements.

The tool endpoint is `https://<COS_API_HOST>/api/mcp/`. Protected-resource discovery
is at `https://<COS_API_HOST>/.well-known/oauth-protected-resource/api/mcp/`.
The reverse proxy forwards both. Keep approved corporate ingress restrictions:
Power Platform must have an approved network path to this HTTPS host. Obtain a
gateway/private-connectivity design where required; do not make a private API
public simply to get the connector working. Account for connector and proxy timeouts
when testing long Agent calls; this tool waits for the final shaped answer.

## 3. Import the Copilot Studio connector

1. Make a reviewed copy of `apiDefinition.swagger.json`; replace the example host,
   tenant ID, and API application ID. Never put tokens or client secrets in JSON.
2. In the approved Power Platform environment, create a custom connector from the
   OpenAPI definition. Preserve `x-ms-agentic-protocol: mcp-streamable-1.0`.
3. Configure OAuth 2.0 authorization-code authentication using the approved Entra
   client, v2 authorization/token endpoints and full delegated scope
   `api://<COS_API_APP_ID>/cos.access` (plus approved refresh scopes if required).
   Enter the client secret only into the connector's secure configuration UI.
4. Register its generated redirect URI, save, and create an end-user connection.
5. In Copilot Studio, add the custom connector as a Model Context Protocol tool.
   Use **end-user authentication**, not a maker-shared connection. Confirm discovery
   returns the single `cos-analysis` tool.

The tool's arguments use the existing bounded chat contract:

```json
{
  "request": {
    "message": "Show my authorized markets' CoS actual versus budget",
    "conversation_id": "optional-channel-conversation-id",
    "conversation": []
  }
}
```

Conversation history, when used, is a list of `{ "role": "user" | "assistant",
"message": "..." }` with at most 20 messages. `conversation_id` is only a
correlation identifier; it does not restore prior messages from server storage.
Only forward this user's conversation, never another user's transcript.

The response contains outcome (`answer`, `clarify`, `abstain`), summary, optional
table, source names, query IDs, conversation ID, and turn ID. It omits generated
SQL, internal reasoning and raw provider events. It reuses existing audit,
optional conversation logging and per-NTID rate limiting. No authorization
identity, role, or allowed-market inputs are exposed to the model.

Suggested Copilot instructions:

> Use cos-analysis for all Cost of Sales figures, comparisons and anomaly questions.
> Ask the tool rather than answering financial questions from general knowledge.
> Preserve its figures, units, period, and source references. If the outcome is
> clarify, ask the clarification question; if abstain or an error is returned, say
> the answer is unavailable and do not invent figures. Do not infer access from
> a requested market. Never request raw exports. Do not disclose tool internals.

## 4. Required acceptance checks before Teams publishing

- Missing/expired tokens, wrong issuer/audience/scope, and app-only tokens fail.
- A user with France entitlement cannot retrieve Argentina rows, including via
  prompt injection or follow-ups. A no-assignment user is denied before Agent execution.
- Verify in Snowflake that the attached row-access policies enforce the immutable
  `app_ntid` for all relevant facts/views; textual semantic-view instructions alone
  are not RLS. The bridge does not add policies or prove their live configuration.
- Use two accounts with different assignments to demonstrate separate identities
  and results, with no cross-user conversation state.
- Validate default close, named period, unit-cost clarification, finance/anomaly
  routing, timeouts, rate limits, denied requests, and traceability.
- Publish the Copilot Studio agent, enable the Microsoft Teams channel, and complete
  the organization's app sharing, approval and installation process. A successful
  maker test is not a substitute for end-user Teams testing.

Local verification (no live Snowflake/identity-provider calls):

```powershell
uv run --python 3.11 --with-requirements backend/requirements.txt -- python -m pytest -c backend/pyproject.toml backend/tests/test_mcp.py -q
```

This change provides the endpoint and connector template only. Approved OAuth app
registrations, key-pair setup, reachable hosting, live RLS validation, connector
creation and Teams publishing must be completed in their respective environments.