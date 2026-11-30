# Backend — Pfizer CoS Agent

FastAPI backend orchestrating Snowflake Cortex Analyst for the CoS PoC.

## Setup

Requires **Python 3.11** (see [../CONTRIBUTING.md](../CONTRIBUTING.md) for the full
environment guide). From the repo root:

```powershell
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
```

Obtain runtime configuration through the approved environment or secret-management
process. Do not commit `.env` files, private keys, tokens, or connection profiles.

### Snowflake identity modes

The backend supports Snowflake key-pair JWT authentication and other configured identity modes.
Set the `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_USER`, `SNOWFLAKE_WAREHOUSE`,
`SNOWFLAKE_DATABASE`, `SNOWFLAKE_SCHEMA`, `SNOWFLAKE_ROLE`, and
`SNOWFLAKE_PRIVATE_KEY_PATH` variables. Set `SNOWFLAKE_PRIVATE_KEY_PASSPHRASE` only
when the private key is encrypted. Keep the private key outside the repository and do
not commit `.env`. This service account is the runtime identity for user-visible Cortex
Agent calls as well as deployment, administration, and non-user background work.
Private keys must remain outside the repository and be injected through the approved secret-management process.

In a deployed environment, inject runtime secrets through the approved secret manager.
The service must receive private-key material in memory where supported, must not write
secrets to the container filesystem, and must not log credentials.

User-visible requests must validate the configured identity-provider token, derive identity
server-side, and invoke the Cortex Agent while asserting that identity as an immutable
session attribute so the Snowflake row-access policy resolves the caller's markets.
The Agent REST client uses a fresh key-pair JWT with token type `KEYPAIR_JWT`; connector
session tokens are non-transient and cannot carry per-request variables. The browser never
sends identity or authorization evidence supplied by the user.

### Identity-provider token validation

Protected API routes require a token from the configured identity provider. Set issuer,
audience, signing-key, and identity-claim settings to the values approved for the target
environment. The backend validates signatures and key rotation before deriving identity.

### Cortex Agent configuration

Set the Cortex Agent database, schema, name, and version through server-side deployment
configuration. User-facing deployments must target an immutable approved version. The
browser cannot select an agent, alias, or version. The backend sends bounded conversation
context with each request and does not persist chat state server-side.

## Run

```powershell
uvicorn app.main:app --reload --port 8000
```

## Test and lint

```powershell
pytest
ruff check .
```

## Structure

```
app/
  api/          Route handlers
  services/     Cortex Analyst client, anomaly detection
  models/       Pydantic schemas
  auth/         Microsoft Entra ID JWT validation and server-side NTID derivation
  guardrails/   Input/output filtering
  config.py     Settings from environment
  main.py       App entrypoint
tests/          pytest
```
