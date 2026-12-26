import Link from "next/link";
import { CheckIcon, XIcon } from "lucide-react";
import { TestimonialByline } from "@/components/testimonial-byline";
import { site } from "@/lib/site";
import { authLayout } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface ShellProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  /** Links under the form ("No account? Sign up"). */
  footer?: React.ReactNode;
  /** Sign-up screens get the highlights panel in the default theme. */
  page?: "sign-in" | "sign-up" | "flow";
}

/**
 * The app's mark: its initial on the brand colour. Swap in your logo here. It links
 * home unless `link={false}` (inside another link, where a nested <a> isn't valid HTML).
 */
export function BrandMark({ className, link = true }: { className?: string; link?: boolean }) {
  const mark = (
    <span className="grid size-9 place-items-center rounded-[calc(var(--radius)+2px)] bg-brand text-lg font-bold text-brand-foreground [background-image:var(--brand-gradient,none)]">
      {site.name.charAt(0).toUpperCase()}
    </span>
  );
  if (!link) return <span className={cn("inline-flex items-center gap-2.5", className)}>{mark}</span>;
  return (
    <Link href="/" aria-label={`${site.name} home`} className={cn("inline-flex items-center gap-2.5", className)}>
      {mark}
    </Link>
  );
}

function Wordmark({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("text-xl font-bold tracking-tight text-foreground", className)}>
      {site.name}
    </Link>
  );
}

function Legal({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs leading-5 text-foreground-muted", className)}>
      By continuing, you agree to the{" "}
      <Link href={site.links.terms} className="underline underline-offset-2 hover:text-foreground">
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link href={site.links.privacy} className="underline underline-offset-2 hover:text-foreground">
        Privacy Policy
      </Link>
      .
    </p>
  );
}

function Heading({ title, subtitle, align = "center", size = "text-2xl" }: { title: string; subtitle?: string; align?: "center" | "left"; size?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", align === "center" && "items-center text-center")}>
      <h1 className={cn(size, "leading-tight text-foreground text-balance")}>{title}</h1>
      {subtitle && <p className="text-sm text-foreground-muted">{subtitle}</p>}
    </div>
  );
}

function Highlights() {
  return (
    <div className="flex max-w-md flex-col gap-8">
      <h2 className="text-3xl leading-tight text-balance">
        {site.name}, <span className="text-link">{site.tagline.toLowerCase()}</span>.
      </h2>
      <ul className="flex flex-col gap-4">
        {site.highlights.map((item) => (
          <li key={item} className="flex items-start gap-3 text-[15px] text-foreground-muted">
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand/15 text-link">
              <CheckIcon className="size-3.5" strokeWidth={3} />
            </span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Testimonial({ large = false }: { large?: boolean }) {
  return (
    <figure className="flex max-w-lg flex-col gap-6">
      <blockquote className={cn("leading-snug text-foreground text-balance", large ? "text-3xl" : "text-xl")}>
        <span aria-hidden="true" className="mb-2 block font-serif text-6xl leading-none text-foreground-muted/40">
          &ldquo;
        </span>
        {site.testimonial.quote}
      </blockquote>
      <figcaption>
        <TestimonialByline />
      </figcaption>
    </figure>
  );
}

/** The form column's mark and name, for the split screens' narrow-window header. */
function NameMark({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("flex items-center gap-2.5 text-xl font-bold tracking-tight", className)}>
      <BrandMark link={false} />
      {site.name}
    </Link>
  );
}

/**
 * Bar widths, in units of 2px, for checker's barcode: uneven on purpose, so it reads as a
 * scan strip rather than stripes. From the Larex point of sale's sign-in screen.
 */
const BARCODE = [
  3, 1, 1, 2, 4, 1, 3, 1, 1, 5, 2, 1, 1, 3, 2, 4, 1, 1, 2, 3, 1, 5, 1, 2, 3,
  1, 1, 4, 2, 1, 3, 1, 2, 1, 4, 1, 1, 3, 2, 5, 1, 2, 1, 3, 1, 1, 4, 2, 3, 1,
];

/**
 * The frame around every sign-in screen. The active theme (lib/theme.ts) picks one of
 * ten layouts; the form inside is the same everywhere.
 */
export function AuthShell({ title, subtitle, children, footer, page = "flow" }: ShellProps) {
  const form = (
    <div className="flex w-full flex-col gap-5">
      {children}
      {footer && <div className="text-center text-sm text-foreground-muted">{footer}</div>}
    </div>
  );

  switch (authLayout) {
    // Coral: a big rounded card floating over a soft, blurred glimpse of the app.
    case "modal":
      return (
        <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-surface-muted p-4">
          <div aria-hidden="true" className="absolute inset-0 grid grid-cols-2 gap-6 p-8 opacity-60 blur-[2px] sm:grid-cols-4">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="flex flex-col gap-3">
                <div className="aspect-[4/3] rounded-2xl bg-gradient-to-br from-brand/25 via-brand/10 to-surface" />
                <div className="h-3 w-3/4 rounded bg-border" />
                <div className="h-3 w-1/2 rounded bg-border" />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-foreground/35" aria-hidden="true" />
          <div className="relative w-full max-w-[560px] rounded-[28px] bg-surface px-6 py-10 shadow-2xl sm:px-12">
            <Link href="/" aria-label="Close" className="absolute top-5 right-5 grid size-9 place-items-center rounded-full text-foreground hover:bg-surface-muted">
              <XIcon className="size-5" />
            </Link>
            <div className="mb-7 flex flex-col items-center gap-4">
              <BrandMark />
              <Heading title={title} subtitle={subtitle} size="text-[28px]" />
            </div>
            {form}
          </div>
        </main>
      );

    // Amber: wordmark on top, a plain bordered box, footer links under a rule.
    case "boxed":
      return (
        <main className="flex min-h-dvh flex-col items-center bg-surface">
          <div className="flex w-full flex-col items-center px-4 pt-6">
            <Wordmark className="mb-4" />
            <div className="w-full max-w-[400px] rounded-lg border border-border px-6 py-7 sm:px-8">
              <h1 className="mb-5 text-[28px] leading-tight">{title}</h1>
              {form}
              <Legal className="mt-5" />
            </div>
          </div>
          <footer className="mt-10 flex w-full flex-col items-center gap-2 border-t border-border py-6 text-xs">
            <nav className="flex gap-4">
              <Link className="text-link hover:underline" href={site.links.terms}>Conditions of use</Link>
              <Link className="text-link hover:underline" href={site.links.privacy}>Privacy notice</Link>
              <a className="text-link hover:underline" href={site.links.support}>Help</a>
            </nav>
            <p className="text-foreground-muted">© {new Date().getFullYear()} {site.name}</p>
          </footer>
        </main>
      );

    // Sky: a top bar and a bold, left-aligned heading; social sign-in first.
    case "banner":
      return (
        <main className="min-h-dvh bg-surface">
          <header className="flex items-center justify-between px-6 py-5">
            <BrandMark />
            <a href={site.links.support} className="rounded-[var(--button-radius)] border border-border px-4 py-2 text-sm font-medium hover:bg-surface-muted">
              Support
            </a>
          </header>
          <div className="mx-auto flex w-full max-w-[560px] flex-col gap-8 px-6 pt-6 pb-16">
            <Heading title={title} subtitle={subtitle ?? site.tagline} align="left" size="text-4xl" />
            {form}
            <Legal />
          </div>
        </main>
      );

    // Mono: a fine grid with a soft glow behind the form, a showcase panel beside it.
    case "showcase":
      return (
        <main className="grid min-h-dvh lg:grid-cols-[1.25fr_1fr]">
          <section className="relative flex flex-col items-center overflow-hidden px-6 py-8">
            <div
              aria-hidden="true"
              className="absolute inset-0 [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:72px_72px] [mask-image:radial-gradient(ellipse_at_top,black_20%,transparent_70%)]"
            />
            <div aria-hidden="true" className="absolute -top-40 left-1/2 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-[conic-gradient(from_90deg,#fde68a,#f9a8d4,#a5b4fc,#99f6e4,#fde68a)] opacity-25 blur-3xl" />
            <Wordmark className="relative text-2xl" />
            <div className="relative my-auto flex w-full max-w-[420px] flex-col gap-7 py-12">
              <Heading title={title} subtitle={subtitle} size="text-2xl" />
              {form}
            </div>
            <Legal className="relative max-w-[420px] text-center" />
          </section>
          <aside className="hidden flex-col justify-center gap-10 border-l border-border bg-surface-muted p-12 lg:flex">
            <figure className="flex flex-col gap-6 rounded-2xl bg-gradient-to-br from-foreground to-foreground/80 p-8 text-background shadow-xl">
              <blockquote className="text-2xl leading-snug font-semibold text-balance">&ldquo;{site.testimonial.quote}&rdquo;</blockquote>
              <figcaption>
                <TestimonialByline inverse />
              </figcaption>
            </figure>
            <ul className="grid grid-cols-1 gap-3">
              {site.highlights.map((item) => (
                <li key={item} className="flex items-center gap-3 text-sm text-foreground-muted">
                  <CheckIcon className="size-4 text-foreground" />
                  {item}
                </li>
              ))}
            </ul>
          </aside>
        </main>
      );

    // Emerald: the form in a narrow column, a customer quote filling the rest.
    case "quote":
      return (
        <main className="grid min-h-dvh lg:grid-cols-[minmax(0,560px)_1fr]">
          <section className="flex flex-col px-8 py-8 sm:px-16">
            <Link href="/" className="flex items-center gap-2 text-xl font-semibold">
              <span className="grid size-7 place-items-center rounded-md bg-brand text-sm font-bold text-brand-foreground">{site.name.charAt(0).toUpperCase()}</span>
              {site.name}
            </Link>
            <div className="my-auto flex w-full max-w-[400px] flex-col gap-7 py-12">
              <Heading title={title} subtitle={subtitle} align="left" size="text-[32px]" />
              {form}
            </div>
            <Legal className="max-w-[400px] text-center" />
          </section>
          <aside className="hidden items-center justify-center border-l border-border bg-surface-muted p-16 lg:flex">
            <Testimonial large />
          </aside>
        </main>
      );

    // Aurola and Atlas (Grit): a coloured panel with the name and tagline, the form on the page beside it.
    case "split":
      return (
        <main className="flex min-h-dvh">
          <aside className="hidden flex-col justify-between bg-hero p-12 text-hero-foreground lg:flex lg:w-1/2">
            <Link href="/" className="flex items-center gap-2.5 text-2xl font-bold">
              <span className="grid size-8 place-items-center rounded-[calc(var(--radius)+2px)] bg-brand text-base font-bold text-brand-foreground">
                {site.name.charAt(0).toUpperCase()}
              </span>
              {site.name}
            </Link>
            <div className="flex max-w-md flex-col gap-4">
              <h2 className="text-4xl leading-tight text-balance">{site.tagline}</h2>
              <p className="text-lg text-hero-muted">{site.description}</p>
            </div>
            <p className="text-sm text-hero-muted">© {new Date().getFullYear()} {site.name}</p>
          </aside>
          <section className="flex flex-1 flex-col items-center px-6 py-12">
            <div className="my-auto flex w-full max-w-md flex-col gap-8">
              <NameMark className="justify-center lg:hidden" />
              <Heading title={title} subtitle={subtitle} align="left" />
              {form}
            </div>
            <Legal className="max-w-md text-center" />
          </section>
        </main>
      );

    // Aurora (Grit): one card lifted off a soft grey wash.
    case "card":
      return (
        <main className="relative grid min-h-dvh place-items-center bg-hero px-4 py-12 text-foreground">
          <div
            aria-hidden="true"
            className="absolute inset-0 [background:radial-gradient(60%_60%_at_30%_20%,color-mix(in_oklab,var(--hero-accent)_13%,transparent),transparent_60%),radial-gradient(50%_50%_at_80%_80%,color-mix(in_oklab,var(--brand)_10%,transparent),transparent_60%)]"
          />
          <div className="relative flex w-full max-w-md flex-col gap-6 rounded-2xl border border-border bg-surface p-8 shadow-xl">
            <div className="flex flex-col items-center gap-3">
              <BrandMark />
              <Heading title={title} subtitle={subtitle} />
            </div>
            {form}
            <Legal className="text-center" />
          </div>
        </main>
      );

    // Pulse (Grit): the form on the left, a deep-blue panel with the tagline on the right.
    case "hero":
      return (
        <main className="flex min-h-dvh">
          <section className="flex flex-1 flex-col px-6 py-10 lg:px-12">
            <Link href="/" className="flex items-center gap-2 text-xl font-bold">
              <span className="grid size-7 place-items-center rounded bg-hero-accent text-sm font-bold text-[#0f0f0f]">{site.name.charAt(0).toUpperCase()}</span>
              {site.name}
            </Link>
            <div className="mx-auto my-auto flex w-full max-w-md flex-col gap-8 py-12">
              <Heading title={title} subtitle={subtitle} align="left" size="text-3xl" />
              {form}
            </div>
            <Legal className="mx-auto max-w-md text-center" />
          </section>
          <aside className="hidden items-center justify-center bg-hero p-12 text-hero-foreground lg:flex lg:w-1/2">
            <div className="flex max-w-md flex-col items-center gap-4 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-hero-accent text-3xl font-bold text-[#0f0f0f]">
                {site.name.charAt(0).toUpperCase()}
              </span>
              <h2 className="text-2xl text-balance">{site.tagline}</h2>
              <p className="text-sm text-hero-muted">{site.description}</p>
            </div>
          </aside>
        </main>
      );

    // Checker (Larex point of sale): a black panel with a barcode bleeding off the top, the
    // highlights as cards, a receipt's tear-line over the footer; the form on white beside it.
    case "receipt":
      return (
        <main className="flex min-h-dvh flex-col lg:h-dvh lg:flex-row lg:overflow-hidden">
          <aside className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-neutral-950 via-black to-neutral-900 p-12 text-hero-foreground lg:flex lg:w-[42%]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 flex h-44 items-start gap-1.5 overflow-hidden opacity-[0.07] [mask-image:linear-gradient(to_bottom,white,transparent)]"
            >
              {BARCODE.map((width, index) => (
                <span key={index} className="h-full shrink-0 bg-white" style={{ width: `${width * 2}px` }} />
              ))}
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute -end-24 bottom-1/4 size-80 rounded-full bg-white/10 blur-[100px]" />
            <Link href="/" aria-label={`${site.name} home`} className="relative z-10 grid size-11 place-items-center rounded-xl bg-white text-lg font-bold text-black">
              {site.name.charAt(0).toUpperCase()}
            </Link>
            <div className="relative z-10 my-auto flex max-w-md flex-col gap-8">
              <div>
                <h2 className="text-4xl leading-tight text-balance">{site.tagline}</h2>
                <p className="mt-4 text-sm leading-relaxed text-hero-muted">{site.description}</p>
              </div>
              <ul className="flex flex-col gap-4 pt-4">
                {site.highlights.slice(0, 3).map((item) => (
                  <li key={item} className="flex items-start gap-4 rounded-xl border border-white/10 bg-white/5 p-4 backdrop-blur-md transition-all duration-300 hover:scale-[1.02] hover:bg-white/10">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white/10">
                      <CheckIcon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="self-center text-sm text-white/80">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative z-10">
              <div aria-hidden="true" className="mb-6 h-px w-full [background-image:repeating-linear-gradient(to_right,rgb(255_255_255/0.25)_0_4px,transparent_4px_10px)]" />
              <div className="flex items-center justify-between text-xs text-white/40">
                <span>© {new Date().getFullYear()} {site.name}</span>
                <span className="flex gap-3">
                  <Link href={site.links.privacy} className="transition-colors hover:text-white">Privacy Policy</Link>
                  <Link href={site.links.terms} className="transition-colors hover:text-white">Terms of Service</Link>
                </span>
              </div>
            </div>
          </aside>
          <section className="flex flex-1 flex-col items-center px-6 py-12 lg:h-dvh lg:overflow-y-auto lg:px-16">
            <div className="my-auto flex w-full max-w-md flex-col gap-6">
              <NameMark className="mb-2 lg:hidden" />
              <Heading title={title} subtitle={subtitle} align="left" size="text-xl" />
              {form}
            </div>
          </section>
        </main>
      );

    // Default: centred and quiet; sign-up adds the highlights panel.
    default:
      if (page === "sign-up") {
        return (
          <main className="grid min-h-dvh lg:grid-cols-2">
            <section className="flex flex-col items-center bg-surface-muted px-6 py-10">
              <div className="my-auto flex w-full max-w-[400px] flex-col gap-8">
                <div className="flex flex-col items-center gap-5">
                  <BrandMark />
                  <Heading title={title} subtitle={subtitle} />
                </div>
                {form}
              </div>
              <Legal className="max-w-[400px] text-center" />
            </section>
            <aside className="hidden items-center justify-center p-16 lg:flex">
              <Highlights />
            </aside>
          </main>
        );
      }
      return (
        <main className="flex min-h-dvh flex-col items-center px-6 py-10">
          <div className="my-auto flex w-full max-w-[400px] flex-col gap-8">
            <div className="flex flex-col items-center gap-5">
              <BrandMark />
              <Heading title={title} subtitle={subtitle} />
            </div>
            {form}
          </div>
          <Legal className="max-w-[400px] text-center" />
        </main>
      );
  }
}
