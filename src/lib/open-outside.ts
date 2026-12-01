/**
 * Links that leave this app, handed to macOS rather than followed in the page.
 *
 * Following an `https://` or `slack://` href navigates whatever window is showing it, and in the
 * desktop shell that is the app's own: clicking a Slack row used to replace Second Brain with
 * Slack's web client. `open` lets the system route it instead -- `slack://` reaches the installed
 * app, where the message already is and where answering it is possible.
 *
 * Lifted out of the desk page because the noticed band needs the same thing for the same reason:
 * an insight that counts Slack messages should be able to show you them, and the only place they
 * exist is Slack.
 */

/** An href that is not a path into this app. */
export function external(href: string): boolean {
  return !href.startsWith("/");
}

export async function openOutside(href: string): Promise<void> {
  await fetch("/api/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: href }),
  });
}
