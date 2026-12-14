// The Mac's Downloads-folder prompt, as a shell script for an Automator Folder
// Action (no app to install). Shown on the capture page with the capture key
// filled in. It asks "Save NAME to Persona?" (Save / Add note / Skip) for each
// new PDF, DOCX or MD, uploads with curl, and shows Persona's answer as a
// notification. Runs in zsh (Automator's default) and bash.
export const DOWNLOAD_TYPES = ["pdf", "docx", "md"];

export function downloadsScript(endpoint: string, key: string): string {
  return `# Persona: ask to save new PDF, DOCX and MD downloads.
KEY='${key.replace(/'/g, "")}'
URL='${endpoint.replace(/'/g, "")}?reply=text'
for f in "$@"; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  case "$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')" in
    *.pdf|*.docx|*.md) ;;
    *) continue ;;
  esac
  choice=$(osascript - "$name" <<'APPLESCRIPT'
on run argv
  set r to display dialog ("Save " & item 1 of argv & " to Persona?") buttons {"Skip", "Add note", "Save"} default button "Save" with title "Persona" giving up after 120
  if gave up of r then return "Skip"
  return button returned of r
end run
APPLESCRIPT
  )
  [ "$choice" = "Save" ] || [ "$choice" = "Add note" ] || continue
  note=""
  if [ "$choice" = "Add note" ]; then
    note=$(osascript <<'APPLESCRIPT'
text returned of (display dialog "Note (optional). A line like \\"to: Sparcle\\" picks where it goes." default answer "" with title "Persona")
APPLESCRIPT
    ) || continue
  fi
  msg=$(curl -sS -m 120 -H "Authorization: Bearer $KEY" -F "file=@\\"$f\\"" --form-string "note=$note" --form-string "source=mac-downloads" "$URL" 2>&1) || msg="Not saved: couldn't reach Persona. $msg"
  osascript - "$msg" <<'APPLESCRIPT'
on run argv
  display notification (item 1 of argv) with title "Persona"
end run
APPLESCRIPT
done
`;
}
