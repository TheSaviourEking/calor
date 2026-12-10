import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isSwitchedOff, SWITCHED_OFF_REWRITE } from "@/lib/switched-off";
import { isIndexable } from "@/lib/seo/site";
import { robotsHeaderFor } from "@/lib/seo/route-policy";
import { safeInternalPath } from "@/lib/safe-redirect";

// Only sub-pages like "/account/orders", "/account/settings" etc. are protected.
// Checkout is open to guests (founder, 2026-12-10): an email is enough to buy.
const PROTECTED_ROUTES = ["/account/", "/admin", "/host"];

const AGE_GATE_PATH = "/age-gate";

// The proxy skips built assets and the files in public/ (spec 5.3: they get no
// X-Robots-Tag from here, accepted). The image resizer (/_next/image) fetches the original
// file from the app itself, so keeping public/ out of the proxy keeps that fetch plain.
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|images/|favicon\\.ico|robots\\.txt|site\\.webmanifest|apple-touch-icon\\.png|android-chrome-|favicon-).*)",
  ],
};

/**
 * Where an old /age-gate link should land (spec 4.7): its callbackUrl or returnTo when that
 * is a path on this site, otherwise home. A target that is the gate itself also goes home.
 */
function ageGateTarget(request: NextRequest): URL {
  const params = request.nextUrl.searchParams;
  const target = new URL(
    // `||`, not `??`: an empty callbackUrl ("?callbackUrl=&returnTo=/x") still falls back.
    safeInternalPath(params.get("callbackUrl") || params.get("returnTo")),
    request.url
  );
  return target.pathname === AGE_GATE_PATH ? new URL("/", request.url) : target;
}

// Every response the proxy produces carries the route's X-Robots-Tag (spec 5.3).
export function proxy(request: NextRequest) {
  const robots = robotsHeaderFor(
    request.nextUrl.pathname,
    isIndexable(request.headers.get("host"))
  );
  const res = respond(request);
  if (robots) res.headers.set("X-Robots-Tag", robots);
  return res;
}

function respond(request: NextRequest): NextResponse {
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

  // Switched-off features (src/lib/switched-off.ts) answer 404 before the login redirect,
  // so visitors get "not found" rather than a sign-in prompt. (The 404 is still
  // recognisable as a switched-off path; that is fine, nothing behind it runs.)
  if (isSwitchedOff(pathname)) {
    if (pathname.toLowerCase().startsWith("/api/")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.rewrite(new URL(SWITCHED_OFF_REWRITE, request.url), {
      headers: response.headers,
    });
  }
  // A request for the rewrite target itself (seen with the standalone server after a
  // rewrite) must not go to the login: no route exists there, so let it render the 404
  // page. Folders starting with "_" are private, so no real page can match.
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

  // The age wall is gone (pages are readable; the age line asks instead). Old gate links,
  // with or without the age cookie, go permanently to the page they were for.
  if (pathname === AGE_GATE_PATH) {
    return NextResponse.redirect(ageGateTarget(request), 308);
  }

  // Auth redirect for protected routes — send to /account (login form)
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
