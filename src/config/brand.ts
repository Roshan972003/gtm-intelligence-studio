/** Branding is configurable (spec §18). Override via env; no code change needed. */
export const brand = {
  name: process.env.NEXT_PUBLIC_APP_NAME ?? "GTM Intelligence Studio",
  shortName: process.env.NEXT_PUBLIC_APP_SHORT_NAME ?? "GTM Studio",
  tagline: "Customer discovery & GTM intelligence",
};
