import { Figtree } from "next/font/google";

// One family for the whole app: Figtree, free, thin enough at 300 for the big
// numbers. The latin subset has æ, ø and å. The system font stands in while it
// loads and if it never does (--font-sans in globals.css).
export const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});
