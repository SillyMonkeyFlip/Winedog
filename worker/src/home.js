// The protected homepage content.
// This HTML only leaves the server after someone has logged in, so anything
// private belongs here, not in the GitHub files.
// `account.role` is "Normal" or "Special" if you later want to show different things.

export function homeHtml(account) {
  const dev = account.admin
    ? `<a class="dev-link" href="/dev/"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m8 9-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12"/></svg>Dev panel</a>`
    : '';
  return `${dev}
    <section class="clock-wrap">
      <div class="clock" id="clock">--:--:--</div>
      <div class="date" id="date"></div>
    </section>
  `;
}
