/** How someone reaches whoever is responsible for the data. The repo is public, so the address is not in
 *  it: it comes from NEXT_PUBLIC_CONTACT_ADDRESS when the pages are built (docs/deploy.md, docs/ios-app.md). */
export const PLACEHOLDER = "[contact address: fill in before the invites]";
export const CONTACT_ADDRESS = process.env.NEXT_PUBLIC_CONTACT_ADDRESS?.trim() || PLACEHOLDER;
