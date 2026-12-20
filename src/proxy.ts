import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { CSP_HEADER, contentSecurityPolicy } from "@/lib/csp";

// Pages anyone may open without being signed in
const PUBLIC_PATHS = ["/login", "/signup", "/forgot-password", "/auth/confirm", "/engagement"];

// Routes that only administrators may open
const ADMIN_ONLY_PATHS = ["/team", "/packages", "/audit-page", "/settings", "/proposals", "/setup", "/plan", "/organisation"];

// Routes that need a specific module (same as the sidebar)
const MODULE_PATHS: { base: string; module: string }[] = [
  { base: "/clients", module: "leads" },
  { base: "/leads", module: "leads" },
  { base: "/quotations", module: "quotations" },
  { base: "/client-discussions", module: "discussions" },
  { base: "/month-close", module: "tasks" },
  { base: "/tasks", module: "tasks" },
  { base: "/calendar", module: "calendar" },
  { base: "/time-tracking", module: "time_tracking" },
  { base: "/documents", module: "documents" },
  { base: "/invoices", module: "invoices" },
  { base: "/inbox", module: "dashboard" },
];

// Routes for reviewers and administrators
const REVIEWER_PATHS = ["/reviewer-queue"];

// Support Inbox: Duesk support team
const SUPPORT_PATHS = ["/support"];

// Owner Console: Duesk owner only
const OWNER_PATHS = ["/owner"];

// The Duesk staff workspace (Oddlambda) only has these pages
const PLATFORM_ORG_SLUG = "oddlambda";
const PLATFORM_PATHS = ["/owner", "/support", "/chat", "/reset-password", "/security", "/verify"];

// Same default as the root layout, for people with no modules saved
const DEFAULT_STAFF_MODULES = ["leads", "tasks", "time_tracking"];

// Set by /auth/confirm after a verified password-reset link
const RECOVERY_COOKIE = "ft_pw_recovery";

type Access = {
  org_id?: string;
  org_slug?: string | null;
  role?: string | null;
  is_reviewer?: boolean | null;
  is_support_agent?: boolean | null;
  is_platform_owner?: boolean | null;
  module_access?: unknown;
} | null;

function matchesPath(pathname: string, base: string) {
  return pathname === base || pathname.startsWith(base + "/");
}

export async function proxy(request: NextRequest) {
  // A fresh nonce per request; Next reads it from the request's policy header and puts it on its own scripts
  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce);
  const result = await guard(request, nonce, csp);
  result.headers.set(CSP_HEADER, csp);
  return result;
}

async function guard(request: NextRequest, nonce: string, csp: string) {
  function forward() {
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    headers.set("x-pathname", request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  }

  // The standalone walkthrough contains only fictional records. Never open an auth client here.
  if (request.nextUrl.pathname === "/preview") return forward();

  // The client portal has its own sign-in (an email link), separate from staff accounts
  if (matchesPath(request.nextUrl.pathname, "/portal")) return forward();

  // A new Vercel preview may not inherit any production environment variables.
  // Keep private routes closed and take visitors to the isolated walkthrough.
  if (process.env.VERCEL_ENV === "preview" &&
      (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return NextResponse.redirect(new URL("/preview", request.url));
  }

  let response = forward();

  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = forward();
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // Redirect while preserving any refreshed session cookies
  function redirectTo(url: URL) {
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    return redirect;
  }

  function redirectToPath(path: string) {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    return redirectTo(url);
  }

  // IMPORTANT: getUser() validates the token with Supabase Auth and refreshes the session
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isLoginPage = pathname.startsWith("/login") || matchesPath(pathname, "/signup");
  const isPublic = PUBLIC_PATHS.some((base) => matchesPath(pathname, base));

  // RULE 1: Not logged in? Go to the login page (and come back afterwards).
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("redirect", pathname + search);
    return redirectTo(url);
  }

  // RULE 2: Already logged in? Skip the login page.
  if (user && isLoginPage) return redirectToPath("/");

  // RULE 3: /reset-password only works right after a verified reset link
  if (user && matchesPath(pathname, "/reset-password")) {
    if (request.cookies.get(RECOVERY_COOKIE)?.value !== user.id) return redirectToPath("/");
  }

  // RULE 3b: Two-step sign-in. A person who has set it up enters their code before anything else opens.
  if (user && !isPublic) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const needsCode = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";
    if (needsCode && !matchesPath(pathname, "/verify")) {
      const url = request.nextUrl.clone();
      url.pathname = "/verify";
      url.search = "";
      if (pathname !== "/") url.searchParams.set("redirect", pathname + search);
      return redirectTo(url);
    }
    if (matchesPath(pathname, "/verify")) return needsCode ? response : redirectToPath("/");
  }

  // RULE 4: Role, module and workspace checks (current firm)
  if (user && !isPublic) {
    const { data: accessData } = await supabase.rpc("my_access");
    const access = accessData as Access;
    const active = !!access?.org_id;

    // New signup that hasn't created its firm yet: finish on /welcome
    if (!active && !matchesPath(pathname, "/welcome")) {
      const { data: signupState } = await supabase.rpc("my_signup_state");
      if (!(signupState as { has_membership?: boolean } | null)?.has_membership) return redirectToPath("/welcome");
    }

    // Duesk staff workspace: keep owner/support on their console pages
    const platformHome = active && access!.org_slug === PLATFORM_ORG_SLUG;
    const platformLanding = platformHome
      ? access!.is_platform_owner
        ? "/owner"
        : access!.is_support_agent
          ? "/support"
          : null
      : null;
    const homePath = platformLanding || "/";

    if (platformLanding && !PLATFORM_PATHS.some((base) => matchesPath(pathname, base))) {
      return redirectToPath(platformLanding);
    }

    // The firm requires two-step sign-in of administrators, and this one hasn't set it up yet
    if (active && access!.role === "admin" && !matchesPath(pathname, "/security")) {
      const { data: sec } = await supabase.rpc("my_security");
      const s = sec as { firm_requires_for_admins?: boolean; session_verified?: boolean } | null;
      if (s?.firm_requires_for_admins && !s.session_verified) {
        const url = request.nextUrl.clone();
        url.pathname = "/security";
        url.search = "?required=1";
        return redirectTo(url);
      }
    }

    const adminPath = ADMIN_ONLY_PATHS.some((base) => matchesPath(pathname, base));
    const reviewerPath = REVIEWER_PATHS.some((base) => matchesPath(pathname, base));
    const modulePath = MODULE_PATHS.find((m) => matchesPath(pathname, m.base));
    const supportPath = SUPPORT_PATHS.some((base) => matchesPath(pathname, base));
    const ownerPath = OWNER_PATHS.some((base) => matchesPath(pathname, base));

    if (adminPath || reviewerPath || modulePath || supportPath || ownerPath) {
      const isAdmin = active && access!.role === "admin";
      let allowed = false;

      if (ownerPath) {
        allowed = active && !!access!.is_platform_owner;
      } else if (supportPath) {
        allowed = active && !!access!.is_support_agent;
      } else if (adminPath) {
        allowed = isAdmin;
      } else if (reviewerPath) {
        allowed = isAdmin || (active && (access!.role === "reviewer" || !!access!.is_reviewer));
      } else if (modulePath) {
        const modules: string[] = Array.isArray(access?.module_access)
          ? (access!.module_access as string[])
          : DEFAULT_STAFF_MODULES;
        allowed = isAdmin || (active && modules.includes(modulePath.module));
      }

      if (!allowed && pathname !== homePath) return redirectToPath(homePath);
    }
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|api|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)"],
};