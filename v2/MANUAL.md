# GSiS V2 staff manual

The workspace links to /v2/manual/. A school session can read each chapter, including Admin instructions. This route grants no module role. The home session, exact school domain, no store responses and direct asset restrictions apply to every manual file. Keep the Worker first setting. Staff should sign out on shared devices.

The manual uses ten sections and 87 chapters. Press / to search by task, screen, keyword or role. Follow chapter links, use browser history and enlarge screenshots to see the markers. Toggle the labels to inspect the original. The school image set contains 33 live crops from 31 December 2026 and a masked owner capture of concurrent editing. The graphics fallback is the actual response from the remote browser. A successful 3D render remains a separate hardware check.

## Build and verify

1. Edit public/manual/school.js or operations.js. Keep topic IDs stable. Wire new chapters and search terms in chapters.js. Keep pictures.js captions and marker coordinates in sync with each crop.
2. Keep the WebP images in private school storage. Use the 31 December 2026 lineup capture for `roster-duty.webp`. Check that Add duty period, Review coverage and Daily dates appear in that order. Restore only the reviewed names into public/manual/images before running npm run build. The generated image list is empty on GitHub by design. No staff records, images, generated list, private preview, session material or credentials belong in Git.
3. To recreate the image pack from the approved private HTML, use the packed JSON data element. Decode only the named local image data entries into the private image folder. Review their contents. For a packaged static release, run node scripts/deploy-build.mjs with the images in place, retain the matching public build identifier and recalculate the asset manifest.
4. Run the route, Google session and browser tests. In the school release verify home, signed out manual, ordinary staff, direct image denial, phone navigation and chapter links. Compare image names with the pack and check that no requests for images are missing.
5. To create the private single file copy run node scripts/build-manual.mjs /absolute/private/location/manual.html from v2. This copy has no authentication and works from a file with networking disabled. Anyone holding the file can read it. Do not host the copy publicly or put it inside the asset directory.

## Release safety

The manual is read only. Its rollback removes the workspace link and manual route together. For a whole Worker rollback, inspect PAL overrides and indexed Roster reports first. A previous reader may need data restored into a compatible form. Preserve the current access lists and all receipts. See [Roster](ROSTER-UI.md) and [Deploy](README.md). No school writer transfer, destructive migration or message campaign is required to release this code.
