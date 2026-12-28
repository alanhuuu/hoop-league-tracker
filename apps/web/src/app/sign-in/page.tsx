import { SignInForm } from "@/components/sign-in-form";
import { parseSavedPlayerId } from "@/lib/saved-players";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ save?: string }> }) {
  const params = await searchParams;
  return <SignInForm savePlayerId={typeof params.save === "string" ? parseSavedPlayerId(params.save) : null} />;
}
