# Lacehouse

Online sneaker store (Prague). React + Vite frontend, Node.js + Express API, SQLite (built into Node).
Store rules: see `../SPEC.md`.

## Run

```bash
export PATH="$HOME/.local/node/bin:$PATH"
npm install
npm run dev
```

- Store: http://localhost:5173
- Staff panel: http://localhost:5173/staff

## Demo accounts (local test values only)

| Role  | Email                  | Password               |
|-------|------------------------|------------------------|
| Staff | staff@lacehouse.test   | lacehouse-demo-staff   |

## API keys

Keys are entered in **Staff panel → Settings**. They are written to `.env` (file mode 600, git-ignored)
and are never returned by the API or shown again in the UI.

## Test scenarios and rule tests (SPEC §13–17)

Dev tools are on in `npm run dev` (`DEV_TOOLS=true`). Staff see them at **Staff panel → Dev tools** (`/dev`).

```bash
npm run scenario -- list                 # all scenarios and the rules they cover
npm run scenario -- run B7               # fresh customer + data, prints password and a one-time "Log in as" link
npm run scenario -- check B7             # final-state checks for the latest run of B7
npm run scenario -- verify all           # setup + scripted actor + checks for every scenario
npm run scenario -- clock +29d           # also: +3bd, -2d, set 2027-01-15T10:00, reset
npm run scenario -- reset                # back to the initial catalog; removes all scenario data
npm test                                 # rule tests + every scenario, on an in-memory database
```

The store clock is global: run scenarios that set it one at a time.
Scenario customers have generated passwords (`s-<run>-…@lacehouse.test`); they are local test data.
