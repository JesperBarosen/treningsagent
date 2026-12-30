// What the app says about data, in Coach before the first message (components/data-step.tsx) and on
// /privacy. tests/privacy.test.tsx ties every sentence to the code that makes it true, or says why no
// code can: a new or changed sentence needs a row there.

export const STEP_TITLE = "Before you write";

export const STEP_SENTENCES = [
  "Claude is an AI made by Anthropic.",
  "It gets what you write here, with your training log, profile, plans, goals, breaks and notes.",
  "All of it is stored in a database at Supabase.",
  "To find research, the coach sends search words to Voyage AI and Europe PMC, and they can come from what you wrote.",
  "When the app fails, Sentry gets what failed and where in the code, never your words.",
  "The coach is not a doctor.",
  "To delete everything, ask the person who invited you.",
];

export const PARTS: { label: string; sentences: string[] }[] = [
  {
    label: "Who is responsible",
    sentences: ["The person who built this app and invited you is responsible for your data."],
  },
  {
    label: "What is stored, and where",
    sentences: [
      "Supabase handles the sign-in and keeps your email address and your password.",
      "A database at Supabase holds your sessions, plans, goals, profile, breaks and notes.",
      "It also holds your chats with the coach, the feedback you send, and your gyms, exercises and log forms.",
      "It keeps your week reviews, with the note for next week that you write.",
      "It counts how much you use the coach, and notes a few taps.",
      "The app runs on Vercel, so what you send passes through Vercel.",
      "Your phone or computer keeps your sign-in, copies of your chat and pages, a run that is not saved yet, and your settings.",
      "It also keeps the text of a plan that you paste to import, until you accept the plan or sign out.",
      "Sign out removes the chat and the copies, and a run that is not saved stays on the device for you.",
    ],
  },
  {
    label: "Who receives it",
    sentences: [
      "Claude, an AI made by Anthropic, gets what you write to the coach.",
      "When you import a plan, Claude gets the text that you paste, and nothing else about you.",
      "With it go your training log, profile, plans, goals, breaks and notes, as the coach needs them.",
      "Anthropic says that it deletes what it gets this way within 30 days, with exceptions for misuse and legal duties, and that it does not train its models on it by default.",
      "When the coach looks up research, Voyage AI gets the search words that it writes, and your weekly running distance and climbing grade if your profile has them.",
      "When the app's own library has too little, Europe PMC gets search words too.",
      "The search words can come from what you wrote.",
      "When the app fails, Sentry gets the kind of error, the place in the code, the page and the browser's name, never your words or your training.",
      "An error in your browser is sent from your device, so Sentry also sees your browser, its system and language, and its IP address, which the app asks it not to keep.",
      "When you send feedback, Sentry also gets a note that it came in, without its words.",
      "The person who runs the app can read what is in the database.",
    ],
  },
  {
    label: "How long it is kept",
    sentences: [
      "It is kept until you delete it or your account is deleted.",
      "In the app you can delete a session, a note or your chats.",
      "When your account is deleted, the rows that belong to it in the database go with it.",
      "Supabase may keep backups for some days after that.",
      "Anthropic, Voyage AI, Europe PMC, Vercel and Sentry keep what they get by their own rules.",
    ],
  },
  {
    label: "How to get it deleted",
    sentences: [
      "Ask the person who invited you.",
      "The app has no button for it.",
      "They delete your account and take your email address off the list of invited people.",
    ],
  },
];

export const CLOSING = "The coach is not a doctor, and what it says is not medical advice.";
