# Contributing — Development environment setup

This repository contains a FastAPI backend and React/Vite frontend for a governed
Cost of Sales analytics application.

## Required tool versions

| Tool    | Version | Why |
|---------|---------|-----|
| Python  | **3.11** (pinned in [`.python-version`](.python-version)) | Matches the production runtime (`python:3.11-slim` in [backend/Dockerfile](backend/Dockerfile)) and the ruff target (`py311`). Do not use 3.12+. |
| Node.js | 20.x    | Matches the frontend build image (`node:20-alpine`). |

> The whole project targets **Python 3.11** to stay aligned with the client's MEET AI
> reference architecture. A newer minor (3.12/3.13) can pull in wheels/behaviour that
> differ from the container — always create the virtual environment on 3.11.

## Backend — Python virtual environment

The virtual environment lives in `.venv/` at the repo root and is git-ignored.

### 1. Make sure Python 3.11 is available

```powershell
py -0p            # list installed interpreters; you should see a 3.11 entry
```

If 3.11 is missing, install it (user scope):

```powershell
winget install --id Python.Python.3.11 -e --source winget
```

### 2. Create the virtual environment (from the repo root)

```powershell
py -3.11 -m venv .venv
```

macOS / Linux:

```bash
python3.11 -m venv .venv
```

### 3. Activate it

```powershell
.\.venv\Scripts\Activate.ps1      # PowerShell
# .\.venv\Scripts\activate.bat    # cmd.exe
# source .venv/bin/activate       # macOS / Linux
```

### 4. Install backend dependencies

```powershell
python -m pip install -r backend/requirements.txt
```

> Windows note: if `pip` ever reports `WinError 32 ... file is being used by another
> process` while upgrading itself, repair it with `python -m ensurepip --upgrade` and
> avoid running `pip install --upgrade pip` in the same shell that is using pip.

### 5. Verify

```powershell
cd backend
python -m pytest        # expect: 1 passed
python -m ruff check .  # expect: All checks passed!
```

### Run the backend

```powershell
cd backend
uvicorn app.main:app --reload --port 8000
```

## VS Code

Select the interpreter `.venv/Scripts/python.exe` (Command Palette →
"Python: Select Interpreter") so tests, linting, and IntelliSense use this
environment.

## Frontend

```powershell
cd frontend
npm install
npm run dev     # http://localhost:5173
npm test        # vitest
npm run lint    # tsc --noEmit
```

## Environment variables

Obtain environment values from the approved deployment or development secret-management
process. Keep local `.env` files, private keys, tokens, and connection profiles outside
the repository. Never enable authentication bypasses, service-account impersonation, or
mutable agent versions in a shared or deployed environment.

Run the backend and frontend with the approved identity provider and a server-configured
Snowflake connection. The browser must never provide identity, market, role, or
entitlement values as authorization evidence.
