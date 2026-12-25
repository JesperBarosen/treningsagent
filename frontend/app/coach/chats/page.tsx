import type { Metadata } from "next";
import { PastChatsView } from "./past-chats-view";

export const metadata: Metadata = { title: "Past chats" };

export default function PastChatsPage() {
  return <PastChatsView />;
}
