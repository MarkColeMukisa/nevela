// By relative path, not "@shared/…": an app that made tsconfig.json its own still builds.
import { brand } from "../../../packages/shared/brand";
import type { ThemeName } from "./theme";

/**
 * What the site says about itself: the home page, the sign-in screens' side panels and
 * the page titles read from here. Edit freely. The name and tagline are the brand's, in
 * packages/shared/brand.ts, which the phone app reads too: change them there.
 */
export const site = {
  name: brand.name,
  tagline: brand.tagline,
  description: "Nevela keeps your team, your customers and your data in one place, and it's live on the edge in every region.",
  /**
   * The look of the whole app: sign-in screens, dashboard, admin and home page.
   * One of: mono, default, coral, amber, sky, emerald, aurola, atlas, aurora, pulse,
   * checker (lib/theme.ts says what each looks like). FLARE_THEME (shell or .env)
   * overrides it when the app is built or run with `flare dev`.
   */
  theme: "mono" as ThemeName,
  /** How the dashboard behaves. */
  dashboard: {
    /**
     * Where a record is created and edited: in a dialog over the list ("modal", the
     * default, which keeps the list, its filters and your place in it), or on its own
     * page ("page", better for long forms).
     */
    forms: "sheet" as "sheet" | "page",
  },
  /** The small pill above the home page headline; set to null to hide it. */
  announcement: null as { label: string; text: string; href: string } | null,
  /** The home page's feature grid (icon names from lucide.dev). */
  features: [
    { icon: "zap", title: "Fast everywhere", description: "Served from the edge in every region, so pages load in milliseconds wherever your customers are." },
    { icon: "shield-check", title: "Secure by default", description: "Passkeys, two-factor sign-in, roles and rate limits, switched on from day one." },
    { icon: "layout-dashboard", title: "One place for your data", description: "Every record your team keeps, with search, filters and an admin built in." },
    { icon: "users", title: "Built for teams", description: "Invite your team, give each person the right access, and see who changed what." },
    { icon: "plug", title: "Connects to your tools", description: "A documented API for every record, ready for your scripts and integrations." },
    { icon: "credit-card", title: "Billing when you need it", description: "Plans, checkout and invoices through Stripe, without building a billing system." },
  ],
  /** The home page's logo strip, with a link where there is one. These are apps built with Nevela: put your own customers here, or empty it to hide the strip. */
  customers: [
    { name: "Kian Rover", href: "https://kianrover.com" },
    { name: "IKIPS", href: "https://ikips.laravel.cloud" },
    { name: "Rotus Imeir" },
  ] as { name: string; href?: string }[],
  /** Shown beside the sign-up form. */
  highlights: [
    "Set up in minutes, with nothing to install",
    "Secure sign-in with passkeys and two-factor",
    "Your data stays yours: export it any time",
  ],
  /**
   * The quote on the home page, and on the sign-in screen of themes with a quote panel.
   * It starts as Nevela's own, from the person who made it: put one of yours here.
   */
  testimonial: {
    quote: "One place to change it. That was the whole idea.",
    author: "MarkCole MUKISA",
    role: "Creator of Nevela Framework",
  },
  links: {
    terms: "/terms",
    privacy: "/privacy",
    support: "mailto:support@example.com",
    /** The home page footer's "Docs". */
    docs: "https://nevela-docs.vercel.app",
  },
};
