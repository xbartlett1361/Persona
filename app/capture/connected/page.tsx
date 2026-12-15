// Where the phone comes back after Connect. Shows "Phone connected ✓" only
// once Persona has the shortcut's ping (asked with the one-time code).
import Connected from "./Connected";

export const dynamic = "force-dynamic";

export default async function ConnectedPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { c } = await searchParams;
  return <Connected code={c ?? ""} />;
}
