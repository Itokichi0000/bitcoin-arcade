/**
 * Game-wide configuration.
 *
 * Everything here is safe to expose to the browser. Secrets (LNbits keys,
 * Redis credentials) never live in this file – they are read from server-only
 * environment variables in API routes (stage 2+).
 */
export type Locale = "ja" | "en";

export const gameConfig = {
  /** Working title. Change it here and it propagates to the UI, <title> and OGP image. */
  name: "Zappy Bitty",

  /** Short tagline shown under the title and inside the OGP image. */
  tagline: {
    ja: "タップで羽ばたけ！",
    en: "Tap to flap!",
  } satisfies Record<Locale, string>,

  /** Used for <meta name="description"> and OGP. */
  description: {
    ja: "bitty くんがローソク足チャートをくぐり抜けるワンタップ・ブラウザゲーム。",
    en: "A one-tap browser game where bitty flaps through candlestick charts.",
  } satisfies Record<Locale, string>,

  /** Creator credit shown in the footer, settings and the OGP image. */
  organization: {
    name: "Matthew",
    shortName: "Matthew",
    /** Leave empty until a link is wanted. */
    url: "",
  },

  /** Share-on-X settings. Hashtags are listed without the leading "#". */
  share: {
    /** The public game URL every share links to, wherever the player opened the game. */
    url: "https://zappybitty.vercel.app",
    hashtags: ["ZappyBitty", "Bitcoin"],
  },

  /** Default UI locale when the browser language is neither ja nor en. */
  fallbackLocale: "en" as Locale,
} as const;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Public site URL used for OGP images, share links and the LNbits webhook (server side).
 * On the production deployment Vercel's own production domain wins over a NEXT_PUBLIC_SITE_URL
 * that is another *.vercel.app address: a per-deployment URL there would pin link cards (and
 * webhooks) to that old deployment forever. A custom domain in NEXT_PUBLIC_SITE_URL is kept.
 */
export function getSiteUrl(): string {
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "") || "";
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (process.env.VERCEL_ENV === "production" && production) {
    const host = hostOf(fromEnv);
    if (host && !host.endsWith(".vercel.app")) return fromEnv;
    return `https://${production}`;
  }
  if (fromEnv && hostOf(fromEnv)) return fromEnv;
  const vercel = production ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}
