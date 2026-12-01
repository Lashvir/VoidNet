import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DatabaseConnection } from "./index";
import * as schema from "./schema";

const MIGRATIONS_FOLDER = path.resolve(process.cwd(), "drizzle");

describe("SQLite Drizzle schema", () => {
  let conn: DatabaseConnection;

  beforeEach(() => {
    conn = createDb(":memory:");
    migrate(conn.db, { migrationsFolder: MIGRATIONS_FOLDER });
  });

  afterEach(() => {
    conn.sqlite.close();
  });

  it("enables foreign_keys pragma on in-memory DB and WAL mode on file-backed DB", () => {
    const fk = conn.sqlite.pragma("foreign_keys", { simple: true });
    expect(fk).toBe(1);

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidnet-db-"));
    const tempDbPath = path.join(tempDir, "test.db");
    const fileConn = createDb(`file:${tempDbPath}`);
    try {
      const fileFk = fileConn.sqlite.pragma("foreign_keys", { simple: true });
      const journalMode = fileConn.sqlite.pragma("journal_mode", {
        simple: true,
      });
      expect(fileFk).toBe(1);
      expect(String(journalMode).toLowerCase()).toBe("wal");
    } finally {
      fileConn.sqlite.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("enforces unique email and case-insensitive unique username on users", () => {
    const now = new Date();
    conn.db
      .insert(schema.users)
      .values({
        id: "user-1",
        username: "Alice_01",
        email: "alice@example.com",
        passwordHash: "salt:hash",
        createdAt: now,
      })
      .run();

    // Duplicate email
    expect(() =>
      conn.db
        .insert(schema.users)
        .values({
          id: "user-2",
          username: "Bob_02",
          email: "alice@example.com",
          passwordHash: "salt:hash",
          createdAt: now,
        })
        .run(),
    ).toThrow();

    // Case-insensitive duplicate username
    expect(() =>
      conn.db
        .insert(schema.users)
        .values({
          id: "user-3",
          username: "alice_01",
          email: "alice2@example.com",
          passwordHash: "salt:hash",
          createdAt: now,
        })
        .run(),
    ).toThrow();
  });

  it("enforces foreign keys and cascades deletes on sessions and posts", () => {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 3_600_000);

    // Foreign key rejection for non-existent user
    expect(() =>
      conn.db
        .insert(schema.sessions)
        .values({
          id: "hashed-token-1",
          userId: "missing-user",
          expiresAt,
          createdAt: now,
        })
        .run(),
    ).toThrow();

    expect(() =>
      conn.db
        .insert(schema.posts)
        .values({
          id: "post-orphan",
          authorId: "missing-user",
          content: "Orphan post",
          createdAt: now,
        })
        .run(),
    ).toThrow();

    // Valid user + session + post
    conn.db
      .insert(schema.users)
      .values({
        id: "user-1",
        username: "alice",
        email: "alice@example.com",
        passwordHash: "salt:hash",
        createdAt: now,
      })
      .run();

    conn.db
      .insert(schema.sessions)
      .values({
        id: "hashed-token-1",
        userId: "user-1",
        expiresAt,
        createdAt: now,
      })
      .run();

    conn.db
      .insert(schema.posts)
      .values({
        id: "post-1",
        authorId: "user-1",
        content: "Hello VoidNet!",
        createdAt: now,
      })
      .run();

    // Deleting user cascades to sessions and posts
    conn.db.delete(schema.users).where(eq(schema.users.id, "user-1")).run();

    const remainingSessions = conn.db.select().from(schema.sessions).all();
    const remainingPosts = conn.db.select().from(schema.posts).all();
    expect(remainingSessions).toHaveLength(0);
    expect(remainingPosts).toHaveLength(0);
  });

  it("enforces composite primary key and foreign key cascades on likes", () => {
    const now = new Date();

    conn.db
      .insert(schema.users)
      .values({
        id: "user-1",
        username: "alice",
        email: "alice@example.com",
        passwordHash: "salt:hash",
        createdAt: now,
      })
      .run();

    conn.db
      .insert(schema.posts)
      .values({
        id: "post-1",
        authorId: "user-1",
        content: "Likeable post",
        createdAt: now,
      })
      .run();

    // Rejects like for non-existent post
    expect(() =>
      conn.db
        .insert(schema.likes)
        .values({
          userId: "user-1",
          postId: "missing-post",
          createdAt: now,
        })
        .run(),
    ).toThrow();

    // Valid like
    conn.db
      .insert(schema.likes)
      .values({
        userId: "user-1",
        postId: "post-1",
        createdAt: now,
      })
      .run();

    // Duplicate (userId, postId) rejected by composite primary key
    expect(() =>
      conn.db
        .insert(schema.likes)
        .values({
          userId: "user-1",
          postId: "post-1",
          createdAt: now,
        })
        .run(),
    ).toThrow();

    // Deleting post cascades to likes
    conn.db.delete(schema.posts).where(eq(schema.posts.id, "post-1")).run();
    const remainingLikes = conn.db.select().from(schema.likes).all();
    expect(remainingLikes).toHaveLength(0);
  });
});
