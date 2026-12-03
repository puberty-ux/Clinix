# Automatic upload of the installers to Google Drive (one-time setup)

After this setup, every new version that is built on GitHub is put in your Google Drive automatically:

```
My Drive / clinical database /
            Windows 10-11 /   Clinic-Admin-Setup-x.y.z.exe … (6 installers) + VERSION.txt
            Windows 7-8 /     Clinic-Admin-Setup-x.y.z-Win7.exe … (6 installers) + VERSION.txt
```

The old version goes to the Drive **trash** (you can restore it from there for 30 days) only after the new one has
fully arrived. The upload program gets the smallest access Google offers (`drive.file`): it can only see and change
the folders and files **it created itself** — nothing else in your Drive.

You need about 10 minutes, once. Use the same Google account whose Drive should receive the files.

## 1. A Google Cloud project with the Drive API

1. Open <https://console.cloud.google.com/> and sign in.
2. At the top, open the project list → **New project** → name it `Clinix uploader` → **Create**, then select it.
3. Menu → **APIs & Services → Library** → search **Google Drive API** → **Enable**.

## 2. The sign-in screen ("OAuth consent screen" / "Google Auth Platform")

1. Menu → **APIs & Services → OAuth consent screen** (newer screens call it **Google Auth Platform**) → **Get started**.
2. App name `Clinix uploader`, your e-mail as support e-mail → User type / audience **External** → finish.
3. **Data access / Scopes** → **Add or remove scopes** → tick `.../auth/drive.file` → **Update** → **Save**.
4. **Audience** → **Publish app** (status **In production**). This is important: in "Testing" status Google stops the
   access after 7 days. `drive.file` does not need Google's review, so publishing is immediate.

## 3. A client for the upload program

1. **Clients** (or **Credentials → Create credentials → OAuth client ID**).
2. Application type **Web application**, name `Clinix uploader`.
3. Under **Authorized redirect URIs** add exactly: `https://developers.google.com/oauthplayground`
4. **Create** → copy the **Client ID** and **Client secret** (keep this window open).

## 4. Allow the upload once (gives the "refresh token")

1. Open <https://developers.google.com/oauthplayground>.
2. Click the ⚙ gear (top right) → tick **Use your own OAuth credentials** → paste the Client ID and Client secret.
3. On the left, in **Input your own scopes**, type `https://www.googleapis.com/auth/drive.file` → **Authorize APIs**.
4. Choose your Google account. Google may say the app is unverified → **Advanced → Go to Clinix uploader** → **Allow**.
5. Click **Exchange authorization code for tokens** → copy the **Refresh token**.

## 5. Give the three values to GitHub

1. Open <https://github.com/puberty-ux/Clinix/settings/secrets/actions> → **New repository secret**, three times:

| Name | Value |
|---|---|
| `GDRIVE_CLIENT_ID` | the Client ID |
| `GDRIVE_CLIENT_SECRET` | the Client secret |
| `GDRIVE_REFRESH_TOKEN` | the Refresh token |

2. Open <https://github.com/puberty-ux/Clinix/actions/workflows/build.yml> → **Run workflow** → **Run**.
   After about 10 minutes the folder **clinical database** appears in your Drive with both sub-folders.

From now on every new version replaces the files by itself. Never paste these three values anywhere else; anyone
who has them can put files in your Drive (but cannot see your other files).

## If something goes wrong

* The **drive** step of the build shows the reason in red. "Google sign-in failed" means one of the three secrets is
  wrong or the access was removed — repeat step 4 and update `GDRIVE_REFRESH_TOKEN`.
* To stop the uploads, delete the three secrets (the builds keep working; the Drive step is then skipped).
* Please do not create a folder called *clinical database* by hand: the upload program cannot see folders it did not
  create, so it would make a second one next to it.
