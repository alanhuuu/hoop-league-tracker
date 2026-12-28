import { getAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handler(request: Request) {
  try {
    return await getAuth().handler(request);
  } catch {
    // Keep credentials and database details out of responses and logs.
    return Response.json({ error: "Sign-in is temporarily unavailable. Please try again later." }, {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}

export { handler as GET, handler as POST };
