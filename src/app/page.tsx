import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { getCurrentUser } from "@/lib/auth/session";

export default async function HomePage() {
  const user = await getCurrentUser();

  return (
    <div className="min-h-screen">
      <Navbar user={user ? { id: user.id, username: user.username } : null} />
      <main className="mx-auto max-w-2xl px-4 py-12">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6">
          <h1 className="text-2xl font-bold tracking-tight">VoidNet</h1>
          {user ? (
            <p className="mt-2 text-sm text-zinc-300">
              Signed in as{" "}
              <span className="font-semibold text-zinc-100">
                @{user.username}
              </span>{" "}
              ({user.email}).
            </p>
          ) : (
            <p className="mt-2 text-sm text-zinc-400">
              Welcome to VoidNet.{" "}
              <Link href="/signup" className="text-zinc-100 hover:underline">
                Create an account
              </Link>{" "}
              or{" "}
              <Link href="/login" className="text-zinc-100 hover:underline">
                log in
              </Link>{" "}
              to get started.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
