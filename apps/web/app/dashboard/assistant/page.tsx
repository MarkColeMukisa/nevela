import { redirect } from "next/navigation";

/** The assistant moved under AI (0.54); links to where it was still arrive, conversation and all. */
export default async function OldAssistantPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { c } = await searchParams;
  redirect(c ? `/dashboard/ai/assistant?c=${encodeURIComponent(c)}` : "/dashboard/ai/assistant");
}
