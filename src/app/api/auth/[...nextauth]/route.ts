import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { getAuthOptions } from "@/server/auth/auth-options";

let cachedHandler: ReturnType<typeof NextAuth> | undefined;

function getHandler(): ReturnType<typeof NextAuth> {
  cachedHandler ??= NextAuth(getAuthOptions());
  return cachedHandler;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ nextauth: string[] }> },
) {
  return getHandler()(request, context);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ nextauth: string[] }> },
) {
  return getHandler()(request, context);
}
