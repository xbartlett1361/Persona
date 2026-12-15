// Capture helpers safe for the browser (no secrets, no storage).

// Show a key without giving it away: pcap_••••••Q_- (Copy buttons still copy all of it).
export const maskKey = (key: string) => (key.length > 8 ? `${key.slice(0, 5)}••••••${key.slice(-3)}` : "••••••");

// Connect: run the prebuilt shortcut once with the key; it comes back to `back`.
// shortcuts://x-callback-url/run-shortcut?name=Save%20to%20Persona&input=text&text=<key>&x-success=<site>/capture/connected
export function connectUrl(key: string, back: string): string {
  return `shortcuts://x-callback-url/run-shortcut?name=${encodeURIComponent("Save to Persona")}&input=text&text=${encodeURIComponent(key)}&x-success=${encodeURIComponent(back)}`;
}

// Where "Add to iPhone" / "Add to Mac" point: an iCloud link (IOS_SHORTCUT_URL) if
// the owner set one, else the signed file in /public once it exists.
export const SIGNED_PATH = "/capture/Save%20to%20Persona.shortcut";
