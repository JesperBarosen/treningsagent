import type { Metadata } from "next";
import { BigTitle } from "@/components/big-number";
import { FeedbackForm } from "@/components/feedback-form";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Send feedback" };

/** You → Send feedback, and in plain words where it goes. docs/architecture.md, "When something fails". */
export default function FeedbackPage() {
  return (
    <div className="mx-auto flex max-w-content flex-col gap-6 pb-12">
      <div>
        <PageHeader title="Send feedback" back="/you" />
        <div className="mt-3">
          <BigTitle as="p">What works, and what does not?</BigTitle>
        </div>
      </div>
      <FeedbackForm />
      <LineSection label="Who can read it">
        <p>
          Only the person who runs this app. Your message is saved with your account, and it is deleted when your account is.
          You get no answer here.
        </p>
      </LineSection>
      <LineSection label="What goes to Sentry">
        <p>
          Sentry is a service that sends an email when there is new feedback, or when the app fails. It never gets your
          message, your chat, your training, or who you are. For new feedback it gets only a random number.
        </p>
        <p className="mt-2">
          When the app fails, it gets the kind of error, the place in the code, the page, the version of the app, and a
          random number. An error in the browser is sent from your phone, so Sentry also sees your browser, the
          phone&apos;s system and language, and its IP address. The app asks Sentry not to keep the address.
        </p>
      </LineSection>
    </div>
  );
}
