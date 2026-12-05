/**
 * Lazily inject a Google Fonts stylesheet once per page.
 * Keeps delivery/sign fonts off the critical admin login path.
 */
export function loadGoogleFonts(id: string, href: string): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(id)) return;
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

/** Cormorant + Montserrat used by public delivery / sign pages */
export const PUBLIC_PAGE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400&family=Montserrat:wght@300;400;500;600&display=swap";

export function loadPublicPageFonts(): void {
  loadGoogleFonts("jd-public-page-fonts", PUBLIC_PAGE_FONTS_HREF);
}
