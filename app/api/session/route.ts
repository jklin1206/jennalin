import { NextResponse } from "next/server";
import { createSession, destroySession, verifyOwner } from "@/lib/auth";

export const runtime = "nodejs";

/** Sign in. */
export async function POST(request: Request) {
  let email = "";
  let password = "";

  try {
    const body = await request.json();
    email = typeof body?.email === "string" ? body.email : "";
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ error: "Malformed request." }, { status: 400 });
  }

  if (!email || !password) {
    return NextResponse.json(
      { error: "Enter your email and password." },
      { status: 400 },
    );
  }

  if (!(await verifyOwner(email, password))) {
    // Deliberately does not say which field was wrong.
    return NextResponse.json(
      { error: "That email and password do not match." },
      { status: 401 },
    );
  }

  await createSession(email);
  return NextResponse.json({ ok: true });
}

/** Sign out. */
export async function DELETE() {
  await destroySession();
  return NextResponse.json({ ok: true });
}
