// Public privacy page: the Chrome Web Store listing links here. Plain words,
// what's sent and when. The contact comes from PRIVACY_CONTACT (never in the repo).
export const dynamic = "force-dynamic";
export const metadata = { title: "Persona · Privacy" };

export default function Privacy() {
  const contact = process.env.PRIVACY_CONTACT?.trim();
  return (
    <main className="privacy">
      <h1>Privacy</h1>
      <p>Persona is a private memory for your AI tools. The Persona capture extension for Chrome sends things to your own Persona, and nowhere else.</p>

      <h2>What the extension sends</h2>
      <p>Only what you choose, only when you click, right-click or press its shortcut:</p>
      <ul>
        <li>The text you select, with the page&apos;s address and title.</li>
        <li>A page you save: its address, title and readable text, or a screenshot of it.</li>
        <li>A region screenshot you draw.</li>
        <li>A link or download you save (only if you turn on download prompts).</li>
        <li>In Gmail: the open email&apos;s subject and sender when you save it, never the thread. &quot;Learn from this&quot; sends the one sent email you&apos;re looking at. &quot;Check with Persona&quot; sends the draft to be checked; it isn&apos;t stored.</li>
      </ul>
      <p>The extension never reads pages in the background, never tracks browsing, and never runs code from anywhere else.</p>

      <h2>Where it goes</h2>
      <p>To the one Persona address you connect, with your own write-only capture key. The key can add things; it can&apos;t read anything back. Nothing is sold, shared with advertisers, or used for anything but your Persona.</p>

      <h2>What&apos;s never collected</h2>
      <p>Personal accounts and private chats. Passwords. Anything you didn&apos;t choose to save.</p>

      <h2>Keeping and deleting</h2>
      <p>Everything stays until you delete it in the vault. Deleting a workspace removes every item and every uploaded file and its text. Nothing is kept.</p>

      <h2>Contact</h2>
      <p>{contact ? <a href={contact.includes("@") && !contact.startsWith("mailto:") ? `mailto:${contact}` : contact}>{contact}</a> : "The person who set up your Persona."}</p>
    </main>
  );
}
