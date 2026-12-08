import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isSwitchedOff, SWITCHED_OFF_REWRITE } from "@/lib/switched-off";

// Only sub-pages like "/account/orders", "/account/settings" etc. are protected.
const PROTECTED_ROUTES = ["/account/", "/admin", "/host", "/checkout"];

// The proxy skips built assets and the files in public/. The image resizer (/_next/image)
// fetches the original file from the app itself without the visitor's age cookie, so an
// age-gated public/ file reaches it as a redirect and every resized image fails.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|images/|favicon\\.ico|robots\\.txt|site\\.webmanifest|apple-touch-icon\\.png|android-chrome-|favicon-).*)",
  ],
};

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const response = NextResponse.next();

  // Security headers (skip for API routes and static assets)
  if (!pathname.startsWith("/api/") && !pathname.startsWith("/_next/")) {
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-XSS-Protection", "1; mode=block");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), interest-cohort=()"
    );
  }

  // Switched-off features (src/lib/switched-off.ts) answer 404 before the age gate and the
  // login redirect, so visitors get "not found" rather than a sign-in prompt. (The 404 is
  // still recognisable as a switched-off path; that is fine, nothing behind it runs.)
  if (isSwitchedOff(pathname)) {
    if (pathname.toLowerCase().startsWith("/api/")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.rewrite(new URL(SWITCHED_OFF_REWRITE, request.url), {
      headers: response.headers,
    });
  }
  // A request for the rewrite target itself (seen with the standalone server after a
  // rewrite) must not go to the age gate or the login: no route exists there, so let it
  // render the 404 page. Folders starting with "_" are private, so no real page can match.
  if (pathname === SWITCHED_OFF_REWRITE) {
    return response;
  }

  // CORS for API routes
  if (pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin");
    // Each deployment trusts calo.one plus its own origin. Staging gets
    // staging.calo.one via NEXT_PUBLIC_BASE_URL, so production never grants
    // credentialed CORS to it.
    const allowedOrigins = ["https://calo.one", "https://www.calo.one"];
    if (process.env.NEXT_PUBLIC_BASE_URL) {
      allowedOrigins.push(process.env.NEXT_PUBLIC_BASE_URL);
    }
    if (process.env.NODE_ENV !== "production") {
      allowedOrigins.push("http://localhost:3000");
    }
    if (origin && allowedOrigins.includes(origin)) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      response.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      response.headers.set("Access-Control-Allow-Credentials", "true");
    }
    if (request.method === "OPTIONS") {
      return new NextResponse(null, { status: 200, headers: response.headers });
    }
    return response;
  }

  // Age gate verification
  const isVerified = request.cookies.has("calor_age_verified");
  const isAgeGatePage = pathname === "/age-gate";

  if (!isVerified && !isAgeGatePage) {
    const searchParams = new URLSearchParams();
    searchParams.set("callbackUrl", pathname + request.nextUrl.search);
    return NextResponse.redirect(
      new URL(`/age-gate?${searchParams.toString()}`, request.url)
    );
  }

  if (isVerified && isAgeGatePage) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  // Auth redirect for protected routes — send to /account (login form), not age-gate
  const isProtectedRoute = PROTECTED_ROUTES.some((route) => pathname.startsWith(route));
  if (isProtectedRoute) {
    const sessionCookie = request.cookies.get("calor_session");
    if (!sessionCookie?.value) {
      const loginUrl = new URL("/account", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  return response;
}
