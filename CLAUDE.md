# Notes for Claude

## After every code change: put the new installers on Google Drive

The owner wants the newest installers in their Google Drive every time the code changes.

1. Run the tests (`npm test`), commit, and push to `main` on `puberty-ux/Clinix`.
2. Wait for the "build" workflow run for that commit to finish green (`gh run list -R puberty-ux/Clinix -L 3`, then `gh run watch <id>`).
3. Download the 12 installers into a new, empty folder, for example
   `gh run download <id> -R puberty-ux/Clinix -D /home/claude/installers/<version>`.
   GitHub serves these from `*.blob.core.windows.net`. If the session's network rules block that host, stop and tell the owner; do not try other routes.
4. In Google Drive, use the Drive connector:
   - Find the folder named `clinical database` with the subfolders `Windows 10-11` and `Windows 7-8`. Create any that are missing.
   - Upload each `.exe`. Files ending in `-Win7.exe` go to `Windows 7-8`; all others go to `Windows 10-11`. Use the binary MIME type and no conversion.
   - Put a `VERSION.txt` file in `clinical database` that gives the version and the commit.
   - When all new files are in place, trash the old installers.
5. Tell the owner the version that is now in Drive.

The GitHub workflow can also do this by itself (`scripts/drive-upload.js`, see `docs/GOOGLE-DRIVE-SETUP.md`). Use only one of the two routes. Each route makes its own `clinical database` folder, because each one can see only the files it created.

## Working rules
- Commits go to `origin` (= puberty-ux/Clinix). `old-account` is the previous repository; never push there.
- Tests: `npm test` runs both suites. The UI audit is `scripts/ui_audit.py`.
- Never touch real clinic data; use a temporary data folder for demos.
