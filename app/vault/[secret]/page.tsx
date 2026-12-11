// The vault page: /vault/YOUR_SECRET. Wrong secret = 404.
import { notFound } from "next/navigation";
import { isValidSecret } from "@/lib/store";
import { DEFAULT_USERS } from "@/lib/seed";
import VaultView from "./VaultView";

export const dynamic = "force-dynamic";

export default async function VaultPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  if (!isValidSecret(secret)) notFound();
  return <VaultView secret={secret} defaultUsers={DEFAULT_USERS} />;
}
