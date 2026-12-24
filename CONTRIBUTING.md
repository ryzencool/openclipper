# Contributing

[README.md](README.md) shows how to add a website, and [AGENTS.md](AGENTS.md)
has the reference: every field, the script context, how tests work.

## What a reader may do

A reader runs on people's phones, with their network. These rules are not
negotiable in review:

- **Read only the link the user shared.** Requests go to that site, for that
  page and what it is made of: its API, its next page, its pictures' addresses.
  No other page of the user's, and no third party. (One exception today: X shows
  articles only to its own app, so `x_article` asks api.fxtwitter.com. A new one
  needs the maintainers' agreement first.)
- **No way around a login, a paywall or a captcha.** Read what any visitor sees
  without an account. When the site says no, return `{ reason: 'login' }` or
  `{ reason: 'blocked' }`. No account cookies or keys, borrowed or your own;
  a cookie the site hands to every visitor may go back to that site.
- **Collect nothing.** No analytics, no identifiers, no reports to anyone.
- **Source people can read.** No minified or generated code, no code fetched at
  run time, no `eval`.
- **Be gentle.** As few requests as the note needs, and no retry loops.

## What a pull request holds

- One site, or one fix.
- An offline test for each kind of link the site reads. Its page is **made up**:
  the structure of the real one, none of its words, pictures, names or ids.
- At most two real links in `links`, for the daily check: public, by someone who
  wouldn't mind, likely to stay. Take out sharing parameters (`utm_…`, tokens);
  they can lead back to you.
- `npm run validate`, `npm run typecheck` and `npm test` pass.
- In the description, the note `npm run try` gave for a real link, shortened.

Prefer rules; say in the first lines of a `site.ts` why they don't do. A new
dependency needs a reason, an exact version and an entry in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Reviewing

Read the code before running it. Then:

1. Every address it asks for: whose is it, and what is sent?
2. `patterns`: only pages the site can read. Anything else is taken away from
   the app's generic reader.
3. The fixtures hold no one's real content.
4. `npm run try` on a link of your own choosing.

A site that broke and nobody can mend is removed: the app's generic reader is
better than one that fails.

## Releasing

For maintainers, on an up-to-date `main`:

1. `npm run release -- patch` (or `minor`). It raises the version, writes
   `manifest.json` and `nsh.json`, which the plugin registry reads, and commits
   and tags them. Nothing else should change these two files.
2. `git push --follow-tags`. The **Release** workflow tests, builds, signs and
   releases the plugin, as other atomd plugins do.
3. In atomd, run `mobile/scripts/sync-web-clip.sh` to renew the copy inside the
   app.
