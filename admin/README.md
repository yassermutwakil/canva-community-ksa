# The admin portal

Open **https://canvacommunitysa.com/admin/** to change the website: events, and every
section of the page. Press **Save to the website** and the site updates by itself in
about a minute.

## First time only

The website lives in this GitHub repository, so the portal needs a GitHub token to save.

1. Open <https://github.com/settings/personal-access-tokens/new>.
2. Repository access: **Only select repositories**, then pick `canva-community-ksa`.
3. Permissions, Repository permissions: **Contents: Read and write**.
4. Generate the token, copy it, and paste it into the portal with the passcode you want.

After that, any phone or computer needs only the passcode.

## Good to know

- **Changing the passcode:** in the portal, `More` then *Change the key*.
- **Forgot the passcode, or the token expired:** on the sign-in page choose *Set up
  again* and paste a new token.
- **Going back:** `More` then *Earlier versions*. Every save is kept.
- **Pictures** you upload go into the `uploads` folder.

## How it works

There is no server. The portal runs in the browser and each save is a commit to
`data/site-data.json`; GitHub Pages then republishes the site.

The token is never stored as readable text. It is encrypted with the passcode in the
browser and only the encrypted copy is committed, as `admin/vault.json`. Deleting that
file just means setting up again. Because the file is public, the passcode is what
protects the site: a longer one is harder to guess.
