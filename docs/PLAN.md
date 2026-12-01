# Implementation Plan (v1)

## Drizzle Database Schema (SQLite)

Defined in `src/db/schema.ts` using `drizzle-orm/sqlite-core`:

1. **`users`**
   - `id`: `text` (PK, UUID)
   - `username`: `text` (`NOT NULL`, case-insensitive `UNIQUE` via unique index on `lower(username)`)
   - `email`: `text` (`NOT NULL`, `UNIQUE`, stored trimmed & lowercased)
   - `passwordHash`: `text("password_hash")` (`NOT NULL`)
   - `createdAt`: `integer("created_at", { mode: "timestamp_ms" })` (`NOT NULL`)

2. **`sessions`**
   - `id`: `text` (PK, SHA-256 hash of the raw 32-byte random session token; raw token stored only in cookie)
   - `userId`: `text("user_id")` (`NOT NULL`, FK → `users.id`, `ON DELETE CASCADE`)
   - `expiresAt`: `integer("expires_at", { mode: "timestamp_ms" })` (`NOT NULL`)
   - `createdAt`: `integer("created_at", { mode: "timestamp_ms" })` (`NOT NULL`)
   - Index on `userId`

3. **`posts`**
   - `id`: `text` (PK, UUID)
   - `authorId`: `text("author_id")` (`NOT NULL`, FK → `users.id`, `ON DELETE CASCADE`)
   - `content`: `text` (`NOT NULL`, validated ≤ 280 chars via Zod)
   - `createdAt`: `integer("created_at", { mode: "timestamp_ms" })` (`NOT NULL`)
   - Index on `createdAt` (for chronological feed queries) and `authorId`

4. **`likes`**
   - `userId`: `text("user_id")` (`NOT NULL`, FK → `users.id`, `ON DELETE CASCADE`)
   - `postId`: `text("post_id")` (`NOT NULL`, FK → `posts.id`, `ON DELETE CASCADE`)
   - `createdAt`: `integer("created_at", { mode: "timestamp_ms" })` (`NOT NULL`)
   - Composite primary key on `(userId, postId)` (prevents duplicate likes)
   - Index on `postId` (for like count aggregation)

---

## Implementation Milestones

### Milestone 1: Project Scaffold + DB Schema
Set up Next.js (App Router, strict TypeScript), Tailwind CSS, Vitest, Zod, and SQLite via Drizzle ORM.

- **Key Dependencies (confirm before installing):** `next`, `react`, `react-dom`, `tailwindcss`, `drizzle-orm`, `better-sqlite3`, `zod`, plus dev deps `typescript`, `vitest`, `drizzle-kit`, `@types/better-sqlite3`, `eslint`.
- **Files:**
  - `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `drizzle.config.ts`
  - `.gitignore` (explicitly ignores `.env*`, `*.db`, `*.db-wal`, `*.db-shm`, `.next/`)
  - `.env.example` (`DATABASE_URL=file:./voidnet.db`)
  - `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx` (minimal shell)
  - `src/db/index.ts` (SQLite connection with `PRAGMA foreign_keys = ON` and `PRAGMA journal_mode = WAL`, cached on `globalThis` in dev, configurable DB path for in-memory/test SQLite)
  - `src/db/schema.ts` (`users`, `sessions`, `posts`, `likes`)
  - `src/db/schema.test.ts` (verifies schema creation, foreign keys, case-insensitive username uniqueness, and unique/composite constraints on an in-memory SQLite DB)
- **Done when:** `npm run dev` boots, Drizzle pushes/migrates schema cleanly, `npx tsc --noEmit` and `npm test` pass.

---

### Milestone 2: Authentication
Email/password sign up, log in, log out, and session resolution with hashed passwords (`node:crypto` `scrypt` + `timingSafeEqual`) and `HttpOnly`, `SameSite=Lax` cookies.

- **Files:**
  - `src/lib/auth/password.ts` (salted `scrypt` hashing & constant-time verification)
  - `src/lib/auth/session.ts` (generate raw 32-byte random token for HTTP-only cookie, store/lookup SHA-256 hash in `sessions.id`, create/validate/revoke DB sessions, set/clear cookie, `getCurrentUser()` helper)
  - `src/lib/security/origin.ts` (`Origin` vs `Host` check helper for mutating API routes)
  - `src/lib/validation/auth.ts` (Zod schemas for signup: `username` 3–20 chars `[A-Za-z0-9_]` with case-insensitive uniqueness, `email` trimmed & lowercased, `password`; login: `email` trimmed & lowercased, `password`)
  - `src/app/api/auth/signup/route.ts` (`POST`)
  - `src/app/api/auth/login/route.ts` (`POST`)
  - `src/app/api/auth/logout/route.ts` (`POST`)
  - `src/app/api/auth/me/route.ts` (`GET`)
  - `src/app/(auth)/signup/page.tsx`, `src/app/(auth)/login/page.tsx`
  - `src/components/Navbar.tsx` (shows auth links or current username + logout button)
  - `src/lib/auth/auth.test.ts` (unit/integration tests for password hashing, SHA-256 session token storage, Zod validation & email/username normalization, signup duplicate handling, login, session expiry, logout, and `Origin` vs `Host` rejection)
- **Done when:** Users can sign up, log in, stay authenticated across reloads, and log out; `npx tsc --noEmit` and `npm test` pass.

---

### Milestone 3: Posts
Authenticated post creation (1–280 chars) and owner-only deletion.

- **Files:**
  - `src/lib/validation/posts.ts` (Zod schema enforcing trimmed non-empty content, max 280 characters)
  - `src/app/api/posts/route.ts` (`POST` — requires auth, validates with Zod, inserts post)
  - `src/app/api/posts/[id]/route.ts` (`DELETE` — requires auth, verifies `post.authorId === currentUser.id`, returns `403`/`404` otherwise)
  - `src/components/PostComposer.tsx` (textarea with 280-char counter, validation feedback, submit state)
  - `src/app/api/posts/posts.test.ts` (tests unauthenticated rejection `401`, >280 char rejection `400`, creation `201`, owner delete `200`, and non-owner delete rejection `403`)
- **Done when:** Authenticated users can create posts and delete only their own; `npx tsc --noEmit` and `npm test` pass.

---

### Milestone 4: Feed & Likes
Reverse-chronological feed displaying author username, timestamp, like count, delete action (for own posts), and like/unlike toggle.

- **Files:**
  - `src/lib/feed.ts` (query helper joining `posts` + `users` + aggregated `likes` count and `likedByMe` flag, ordered by `createdAt DESC`, capped at 50 posts)
  - `src/app/api/feed/route.ts` (`GET` — returns up to 50 chronological posts with author username, timestamp, likeCount, likedByMe)
  - `src/app/api/posts/[id]/like/route.ts` (`POST` to like, `DELETE` to unlike — requires auth, idempotent, returns `404` when liking a non-existent post)
  - `src/components/PostCard.tsx` (renders author `@username`, formatted timestamp, content, like button + count, owner-only delete button)
  - `src/components/Feed.tsx` (client container coordinating composer, feed list, optimistic/refreshed like & delete actions)
  - `src/app/page.tsx` (updated to render `Navbar`, `PostComposer` when logged in, and `Feed`)
  - `src/lib/feed.test.ts` (tests chronological ordering, 50-post cap, author username projection without leaking email/passwordHash, 404 on liking non-existent post, like/unlike idempotency, and accurate like counts)
- **Done when:** Feed renders chronologically with working like counts and owner delete; `npx tsc --noEmit` and `npm test` pass.

---

### Milestone 5: Security Audit & Hardening
Verify all security invariants before v1 sign-off.

- **Files:**
  - `src/lib/security.test.ts` (regression suite covering auth bypass attempts, cross-user post deletion, `Origin` vs `Host` enforcement on all mutating routes, Zod payload fuzzing/oversized inputs, session cookie flags, SHA-256 hashed session token storage, and verifying `passwordHash`/`email` are never exposed in public API responses)
  - `next.config.ts` (add basic security headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`)
  - Targeted fixes in any API route or auth helper if issues are found
- **Audit Checklist:**
  - Every mutating route (`POST`/`DELETE`) enforces authentication, ownership checks, and `Origin` vs `Host` validation.
  - Every request body/param is validated with Zod before DB access.
  - Session cookies hold raw 32-byte random tokens while only SHA-256 hashes are stored in `sessions.id`; cookies use `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, and `secure: process.env.NODE_ENV === "production"`.
  - Passwords use per-user random salt + `scrypt` + `timingSafeEqual`; login returns generic invalid-credential errors to prevent account enumeration.
  - No `.env` or `.db` files tracked in git (`git status` check).
- **Done when:** Audit checklist passes, `npx tsc --noEmit`, `npm run lint`, and `npm test` all pass cleanly.
