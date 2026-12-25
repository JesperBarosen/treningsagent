import type { Metadata } from "next";
import { SignInFormFromUrl } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  // Prerendered; ?error=link (a failed magic link) is read in the browser.
  return <SignInFormFromUrl />;
}
