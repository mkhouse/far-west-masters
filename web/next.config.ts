import type { NextConfig } from "next";

// Everything comes from this site: there is nothing else to load. Enforced in production.
// Development only logs, because its tools need things production does not.
const production = process.env.NODE_ENV === "production";
const policy = [
  "default-src 'self'",
  // Next puts its own scripts inline. Development also needs eval.
  `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  // Nobody may put these pages in a frame: a hidden frame can trick an officer into
  // pressing Send. Nothing embeds them today; an embed of the results on
  // farwestmasters.org would need an exception here.
  {
    key: "Content-Security-Policy",
    value: `frame-ancestors 'none'${production ? `; ${policy}` : ""}`,
  },
  { key: "X-Frame-Options", value: "DENY" },
  ...(production ? [] : [{ key: "Content-Security-Policy-Report-Only", value: policy }]),
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },

  // The scoring engine is a workspace package that ships raw TypeScript rather
  // than a build step, so Next has to compile it alongside the app. This keeps
  // one copy of the scoring logic: the same code the parity harness verifies
  // against 18 seasons of published results is the code that runs in the app.
  transpilePackages: ["@fwm/results-engine"],

  // The published race schedule is kept in the repository, under
  // archive/<season>/schedule/, and the importer reads it from there.
  //
  // Without this it works locally and fails in production, silently and only for
  // whoever tries to import a schedule. Vercel's Root Directory is `web`, so
  // everything above it is present at build time — which is why `npm install
  // --prefix=..` works — but only files Next traces are shipped to the serverless
  // function that actually runs. Nothing statically imports these HTML files, so
  // nothing traces them, so at runtime the directory is simply not there.
  outputFileTracingIncludes: {
    "/admin/schedule": ["../archive/**/schedule/*.html"],
  },

  async redirects() {
    return [
      // "/messaging" is what people type. Cheaper to accept it than to correct
      // everyone, and it covers deeper paths too.
      {
        source: "/messaging",
        destination: "/messages",
        permanent: false,
      },
      {
        source: "/messaging/:path*",
        destination: "/messages/:path*",
        permanent: false,
      },

      // For now the app IS the messaging console, so the root should go there
      // rather than to a placeholder. Anyone not signed in is passed on to
      // sign-in by the proxy, which is the right landing place today.
      //
      // DELIBERATELY TEMPORARY (307, not 308). When the public results browser
      // lands, "/" becomes a public page and this goes away. A permanent
      // redirect would be cached by every browser that ever followed it, and
      // undoing that is not something you can do from the server.
      //
      // `missing` keeps this out of the way of sign-in: a magic-link code often
      // arrives at "/" (Supabase redirects to the project Site URL when the
      // requested callback is not allow-listed), and redirecting it onward buries
      // the code somewhere that cannot use it. The proxy also rescues this case;
      // both exist because a broken sign-in is not a failure worth being clever
      // about.
      {
        source: "/",
        destination: "/messages",
        permanent: false,
        missing: [
          { type: "query", key: "code" },
          // Not on the opt-in host, where "/" IS the form.
          //
          // This condition is load-bearing and was missing until the hostname was
          // finally set up. next.config redirects run BEFORE the proxy, so without
          // it this rule fires first and sends a member arriving at the root of
          // fwm-messaging-optin.mkinthehouse.com to the officer sign-in — and the
          // proxy's rewrite to the form never runs at all.
          //
          // The pattern mirrors isOptInHost() in lib/opt-in-host.ts: the first label
          // ends with "optin". The two must stay in step; a test cannot see this
          // file, so changing one means changing the other.
          { type: "host", value: "[^.]*optin\\..*" },
          // Not on the results host, where "/" IS the results. Same reason, and the
          // same warning: this mirrors RESULTS_HOST in lib/hosts.ts.
          { type: "host", value: "(fwm-results|results)\\..*" },
        ],
      },
    ];
  },
};

export default nextConfig;
