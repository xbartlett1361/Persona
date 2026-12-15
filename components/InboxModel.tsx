// The one model of where things go: Save → Inbox → Filed → Lessons.
// Shown only as the vault Inbox's empty state and behind "?" on /capture.
export function InboxModel() {
  return (
    <table className="model" data-testid="inbox-model">
      <tbody>
        <tr><th>Save</th><td>Anything you share lands in <b>Inbox</b>.</td></tr>
        <tr><th>Inbox</th><td>Persona suggests where it belongs. Tap <b>✓</b> to file it there.</td></tr>
        <tr><th>Filed</th><td>It&apos;s in that place (You, Team, or an account) and your AI can read it.</td></tr>
        <tr><th>Lessons</th><td>To learn from it, say <b>&quot;Process my notes&quot;</b> in Claude.</td></tr>
      </tbody>
    </table>
  );
}
