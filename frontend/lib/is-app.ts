/** Whether this is the build for the iPhone app ("npm run build:ios", docs/ios-app.md). Fixed when it
 *  is built, so no page of the website loads what stands behind it. */
export const IS_APP = process.env.NEXT_PUBLIC_APP === "ios";
