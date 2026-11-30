# AGENTS.md

## Project Overview
A small microblogging social media app built to practice spec-driven agentic engineering.

## Tech Stack
- Framework: Next.js (App Router) with strict TypeScript
- Styling: Tailwind CSS
- Database: SQLite (local file) via Drizzle ORM
- Validation: Zod for all API inputs and form payloads
- Testing: Vitest for unit/integration tests

## Commands
- Dev server: `npm run dev`
- Type check: `npx tsc --noEmit`
- Lint: `npm run lint`
- Tests: `npm test`

## Engineering Rules
- Keep changes tightly scoped to the requested milestone in `docs/PLAN.md`.
- Never skip authentication or ownership checks on mutating routes (users may only delete their own posts).
- Validate all request bodies with Zod before touching the database.
- Never commit `.env` files, API keys, or local `.db` files.
- Always run `npx tsc --noEmit` and `npm test` before marking a task complete.
- Ask before installing new third-party dependencies or running destructive commands.
