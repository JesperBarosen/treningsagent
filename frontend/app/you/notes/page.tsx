import type { Metadata } from "next";
import { NotesView } from "./notes-view";

export const metadata: Metadata = { title: "What the coach remembers" };

export default function NotesPage() {
  return <NotesView />;
}
