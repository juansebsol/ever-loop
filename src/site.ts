/**
 * EverLoop runs on the owner's computer, or as a website that runs in their
 * browser (`office/web`). Almost nothing differs. What does, asks here.
 */

/** The address of the website, such as https://everloop.example. On a computer there is none. */
export const siteOf = (): string | undefined => process.env.EVERLOOP_SITE;

/** Where Google sends the owner back to on a website. They enter it at Google, for their key. */
export const returnTo = (site: string): string => `${site}/google`;
