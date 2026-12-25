/**
 * The link an email carries: the frontend's page, which may have a query of its own, and the
 * token it sends back. One place builds it for every email (#437 J49).
 */
export const emailLink = (page: string, rawToken: string): string =>
  `${page}${page.includes("?") ? "&" : "?"}token=${encodeURIComponent(rawToken)}`;
